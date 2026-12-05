// Coffre des secrets sur iOS, Android et PWA (lot A1 de docs/Changements-app-securite.md).
//
// Sur ordinateur, l'app Electron a déjà son coffre (safeStorage, electron/preload.cjs) : rien à faire ici.
// Ailleurs, les secrets des comptes (mot de passe SIP, HA1, jeton push, jeton du Compte géré) ne
// doivent plus être écrits en clair dans localStorage.
//
// data/settings.ts lit les réglages de façon synchrone dès le chargement de l'app : tous les secrets
// sont donc chargés en mémoire AVANT le démarrage (src/main.ts), puis chaque changement part en
// arrière-plan vers le coffre du système :
//   - iOS : Trousseau (Keychain), méthodes secretLoad / secretSave du plugin natif BzCall
//   - Android : Android Keystore (clé AES non exportable), mêmes méthodes du plugin BzCall
//   - sinon (PWA, ou plugin natif pas encore intégré) : clé AES-256 non exportable dans IndexedDB
// localStorage ne garde plus qu'une référence opaque (« enc:v1:ref:<uuid> »).
//
// Le coffre est exposé sous globalThis.bzVault, avec les mêmes noms de méthodes que celui d'Electron
// (sealSecret / openSecret) : data/settings.ts n'a pas besoin de l'importer.
//
// Ne touche ni à la connexion SIP ni au format des adresses : seul le stockage des secrets change.

import { BzCallNative } from "./bzcall";

const REF = "ref:";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const INIT_TIMEOUT_MS = 4000;

type Items = Record<string, string>;

interface Backend {
  name: "natif" | "navigateur";
  load(): Promise<Items>;
  save(items: Items): Promise<void>;
  /** Efface le contenu (migration vers un autre coffre) */
  clear?(): Promise<void>;
}

export interface SecretVault {
  sealSecret(value: string): string;
  openSecret(sealed: string): string;
  /** Ne garde que les références encore utilisées par les réglages (les autres sont effacées) */
  retainSecrets(inUse: string[]): void;
  backend: string;
}

let items: Items = {};
let backend: Backend | undefined;
let writing: Promise<void> = Promise.resolve();

function parseItems(raw: string): Items {
  if (!raw) return {};
  const o = JSON.parse(raw) as unknown;
  const out: Items = {};
  if (o && typeof o === "object" && !Array.isArray(o))
    for (const [k, v] of Object.entries(o as Record<string, unknown>)) if (UUID.test(k) && typeof v === "string") out[k] = v;
  return out;
}

/** Écrit tout le coffre, dans l'ordre des changements (jamais deux écritures en même temps). */
function persist() {
  const target = backend;
  if (!target) return;
  const snapshot = { ...items };
  writing = writing
    .then(() => target.save(snapshot))
    .catch((e: unknown) => console.warn(`Coffre des secrets (${target.name}) : écriture impossible — ${(e as Error)?.message ?? e}`));
}

// ---- Coffre natif (iOS : Trousseau ; Android : Keystore), voir native/ios et native/android

interface NativeVault {
  secretLoad(): Promise<{ data?: string }>;
  secretSave(o: { data: string }): Promise<void>;
}

function nativeBackend(): Backend | undefined {
  const cap = (globalThis as { Capacitor?: { isNativePlatform?(): boolean } }).Capacitor;
  if (!cap?.isNativePlatform?.()) return undefined;
  const p = BzCallNative as unknown as NativeVault;
  return {
    name: "natif",
    load: async () => parseItems((await p.secretLoad())?.data ?? ""),
    save: async (all) => {
      await p.secretSave({ data: JSON.stringify(all) });
    },
  };
}

// ---- Coffre du navigateur : clé AES-GCM non exportable gardée dans IndexedDB

const DB = "bzconnect-vault";
const STORE = "kv";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error ?? new Error("IndexedDB indisponible"));
  });
}

async function idb<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = run(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error ?? new Error("IndexedDB : transaction refusée"));
      tx.onabort = () => reject(tx.error ?? new Error("IndexedDB : transaction annulée"));
    });
  } finally {
    db.close();
  }
}

function webBackend(): Backend | undefined {
  const subtle = globalThis.crypto?.subtle;
  if (!globalThis.indexedDB || !subtle) return undefined;
  let key: CryptoKey | undefined;
  const getKey = async (): Promise<CryptoKey> => {
    if (key) return key;
    const kept = (await idb("readonly", (s) => s.get("key"))) as CryptoKey | undefined;
    if (kept) return (key = kept);
    // Non exportable : le JavaScript peut s'en servir, mais personne ne peut en lire la valeur
    const created = await subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
    await idb("readwrite", (s) => s.put(created, "key"));
    return (key = created);
  };
  return {
    name: "navigateur",
    async load() {
      const blob = (await idb("readonly", (s) => s.get("blob"))) as { iv: BufferSource; data: ArrayBuffer } | undefined;
      if (!blob) return {};
      const plain = await subtle.decrypt({ name: "AES-GCM", iv: blob.iv }, await getKey(), blob.data);
      return parseItems(new TextDecoder().decode(plain));
    },
    async save(all) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const data = await subtle.encrypt({ name: "AES-GCM", iv }, await getKey(), new TextEncoder().encode(JSON.stringify(all)));
      await idb("readwrite", (s) => s.put({ iv, data }, "blob"));
    },
    async clear() {
      await idb("readwrite", (s) => s.delete("blob"));
    },
  };
}

// ---- Coffre exposé à data/settings.ts

const vault: SecretVault = {
  get backend() {
    return backend?.name ?? "aucun";
  },
  sealSecret(value: string): string {
    if (!value) return "";
    // Même valeur déjà gardée : même référence (pas de doublon à chaque enregistrement)
    const known = Object.keys(items).find((id) => items[id] === value);
    if (known) return REF + known;
    const id = crypto.randomUUID().toLowerCase();
    items[id] = value;
    persist();
    return REF + id;
  },
  openSecret(sealed: string): string {
    if (!sealed?.startsWith(REF)) return "";
    return items[sealed.slice(REF.length)] ?? "";
  },
  retainSecrets(inUse: string[]) {
    const keep = new Set(inUse.filter((s) => s.startsWith(REF)).map((s) => s.slice(REF.length)));
    let changed = false;
    for (const id of Object.keys(items))
      if (!keep.has(id)) {
        delete items[id];
        changed = true;
      }
    if (changed) persist();
  },
};

async function tryLoad(b: Backend | undefined): Promise<Items | undefined> {
  if (!b) return undefined;
  try {
    return await b.load();
  } catch {
    return undefined;
  }
}

/**
 * Charge le coffre avant le démarrage de l'app. Ne lève jamais d'erreur : sans coffre utilisable,
 * l'app démarre comme avant (secrets dans le stockage de l'app) et le signale dans la console.
 */
export async function initSecretVault(): Promise<void> {
  const g = globalThis as { bzDesktop?: { sealSecret?: unknown }; bzVault?: SecretVault };
  if (g.bzDesktop?.sealSecret || g.bzVault) return; // ordinateur : coffre Electron déjà là
  let abandoned = false; // délai dépassé : l'app a démarré sans coffre, on ne l'active plus en cours de route
  const work = (async () => {
    const native = nativeBackend();
    const web = webBackend();
    let loaded = await tryLoad(native);
    if (!loaded && native) {
      await new Promise((r) => setTimeout(r, 300)); // une seconde chance (démarrage du pont natif)
      loaded = await tryLoad(native);
    }
    if (loaded && native) {
      backend = native;
      items = loaded;
      // Secrets gardés auparavant dans le coffre du navigateur (plugin natif ajouté depuis) : on les reprend
      const fromWeb = await tryLoad(web);
      if (fromWeb && Object.keys(fromWeb).length) {
        let added = false;
        for (const [id, v] of Object.entries(fromWeb))
          if (!(id in items)) {
            items[id] = v;
            added = true;
          }
        if (added) persist();
        void writing.then(() => web?.clear?.()).catch(() => {});
      }
    } else {
      const fromWeb = await tryLoad(web);
      if (!fromWeb) throw new Error("aucun coffre utilisable");
      backend = web;
      items = fromWeb;
    }
    if (abandoned) {
      backend = undefined;
      return;
    }
    g.bzVault = vault;
  })();
  try {
    await Promise.race([
      work,
      new Promise((_, reject) => setTimeout(() => reject(new Error("délai dépassé")), INIT_TIMEOUT_MS)),
    ]);
  } catch (e) {
    abandoned = true;
    console.warn(`Coffre des secrets indisponible : ${(e as Error).message}`);
  }
}
