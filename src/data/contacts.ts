// Contacts et annuaire.
// - Contacts personnels : enregistrés sur l'appareil (ajout, modification, suppression)
// - Annuaire de l'entreprise : fourni par le provisioning (clé « directory »), en lecture seule
// Les extensions internes peuvent afficher un voyant d'occupation (BLF).

export interface Contact {
  id: string;
  name: string;
  number: string;
  blf: boolean; // surveiller l'état de cette extension
  source: "local" | "pbx";
}

const LOCAL_KEY = "pbxphone.contacts";
const DIR_KEY = "pbxphone.directory";

function read(key: string): Contact[] {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as Contact[]) : [];
  } catch {
    return [];
  }
}

function write(key: string, list: Contact[]) {
  try {
    localStorage.setItem(key, JSON.stringify(list));
  } catch {
    /* stockage plein */
  }
}

/** Les numéros courts (2 à 6 chiffres) sont des extensions internes : BLF activé par défaut. */
export const isExtension = (n: string) => /^\d{2,6}$/.test(n.trim());

/** Numéro comparable : chiffres et * # + seulement, sans l'indicatif 1 nord-américain. */
export function normalize(n: string) {
  const d = n.replace(/[^\d*#+]/g, "").replace(/^\+?1(?=\d{10}$)/, "");
  return d;
}

export function allContacts(): Contact[] {
  const merged = [...read(DIR_KEY), ...read(LOCAL_KEY)];
  return merged.sort((a, b) => a.name.localeCompare(b.name, "fr", { sensitivity: "base" }));
}

export function findContact(number: string): Contact | undefined {
  const n = normalize(number);
  if (!n) return undefined;
  return allContacts().find((c) => normalize(c.number) === n);
}

export function contactName(number: string): string | undefined {
  return findContact(number)?.name;
}

export function saveContact(c: Omit<Contact, "id" | "source"> & { id?: string }): Contact {
  const list = read(LOCAL_KEY);
  const contact: Contact = {
    id: c.id ?? `l${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    name: c.name.trim() || c.number.trim(),
    number: c.number.trim(),
    blf: c.blf,
    source: "local",
  };
  const i = list.findIndex((x) => x.id === contact.id);
  if (i >= 0) list[i] = contact;
  else list.push(contact);
  write(LOCAL_KEY, list);
  return contact;
}

export function deleteContact(id: string) {
  write(
    LOCAL_KEY,
    read(LOCAL_KEY).filter((c) => c.id !== id),
  );
}

/** Annuaire reçu du provisioning : [{ name, number }] */
export function setDirectory(entries: { name?: string; number?: string; ext?: string }[]) {
  const list: Contact[] = entries
    .map((e, i) => {
      const number = String(e.number ?? e.ext ?? "").trim();
      return {
        id: `d${i}`,
        name: String(e.name ?? number).trim(),
        number,
        blf: isExtension(number),
        source: "pbx" as const,
      };
    })
    .filter((c) => c.number);
  write(DIR_KEY, list);
}

/** Extensions à surveiller (voyants BLF) */
export function blfTargets(): string[] {
  return [
    ...new Set(
      allContacts()
        .filter((c) => c.blf && isExtension(c.number))
        .map((c) => c.number.trim()),
    ),
  ];
}

/** Ajoute des contacts importés (fichier, téléphone) ; ignore les numéros déjà présents. */
export function importContacts(items: { name: string; number: string }[]): { added: number; skipped: number } {
  const list = read(LOCAL_KEY);
  const known = new Set(allContacts().map((c) => normalize(c.number)));
  let added = 0;
  let skipped = 0;
  for (const it of items) {
    const n = normalize(it.number);
    if (!n || known.has(n)) {
      skipped++;
      continue;
    }
    known.add(n);
    list.push({
      id: `l${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}${added}`,
      name: it.name.trim() || it.number.trim(),
      number: it.number.trim(),
      blf: isExtension(it.number),
      source: "local",
    });
    added++;
  }
  write(LOCAL_KEY, list);
  return { added, skipped };
}
