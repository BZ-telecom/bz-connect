import { paintAvatar } from "../data/profile";
import {
  accountLabel,
  activeAccountId,
  clearSettings,
  emptySettings,
  isComplete,
  listAccounts,
  loadSettings,
  saveSettings,
  setActiveAccount,
  type Settings,
} from "../data/settings";
import { stopRecording } from "../services/recorder";
import { $, el, sheet, toast } from "../ui/dom";
import { renderIdentity } from "../ui/identity";
import { refreshKeys } from "../ui/keys";
import { showView } from "../ui/navigation";
import { renderLine } from "../ui/settings/line";
import { applyAccountFeatures, discardManagedActivation, finishManagedActivation, managedSignOut } from "../ui/settings/managed";
import { fillForm } from "../ui/settings/manual";
import { closeAddAccount, openAddAccount, showPanel } from "../ui/settings/panels";
import { connect, lastRegDetail } from "./connection";
import { wake } from "./native";
import { addingAccount, phone, profile, setAddingAccount, setSettings, setVerifyingAccount, settings } from "./state";

/** Attend la réponse du PBX après une connexion : enregistré, ou refusé / injoignable. */
function waitRegOutcome(timeoutMs = 15000): Promise<{ ok: boolean; detail: string }> {
  const start = Date.now();
  return new Promise((resolve) => {
    const tick = () => {
      const st = phone.regState;
      if (st === "registered") return resolve({ ok: true, detail: "" });
      if (st === "error") return resolve({ ok: false, detail: lastRegDetail || "Connexion refusée par le PBX" });
      // « offline » juste après connect() : l'adresse SIP n'a même pas pu être construite
      if (st === "offline") return resolve({ ok: false, detail: lastRegDetail || "Adresse SIP invalide : vérifie l'extension et le serveur" });
      if (Date.now() - start > timeoutMs)
        return resolve({ ok: false, detail: "Le PBX ne répond pas : vérifie le serveur, le port et la connexion internet" });
      window.setTimeout(tick, 150);
    };
    tick();
  });
}

/**
 * Connexion à un compte : on n'entre dans l'app que si le PBX accepte les identifiants.
 * 1. Essai d'enregistrement SIP avec les nouveaux identifiants, sans rien enregistrer.
 * 2. Refus (401/403/404), PBX injoignable ou sans réponse : message d'erreur, rien n'est gardé,
 *    l'écran de connexion reste affiché et l'ancien compte (s'il y en a un) se reconnecte.
 * 3. Accepté : le compte est enregistré et l'app s'ouvre sur le clavier.
 * Renvoie true si le compte est actif.
 */
export async function activate(next: Settings, message?: string): Promise<boolean> {
  if (phone.allCalls.length) {
    discardManagedActivation(next);
    toast("Termine l'appel en cours d'abord");
    return false;
  }
  const before = settings;
  const previous = isComplete(settings) ? settings : undefined;
  const asNew = addingAccount && !!previous;
  // Un nouveau compte démarre « Disponible », sans ne pas déranger ni renvoi
  const candidate = asNew ? { ...next, dnd: false, presence: "available" as const, forward: emptySettings().forward } : next;

  // 1. Vérification des identifiants auprès du PBX
  toast("Vérification des identifiants…", 16000);
  setVerifyingAccount(true);
  let outcome: { ok: boolean; detail: string };
  try {
    await phone.disconnect();
    setSettings(candidate);
    phone.dnd = candidate.dnd;
    await connect();
    outcome = await waitRegOutcome();
  } catch {
    // Ne jamais inspecter l'objet jeté ici : un getter ou même `throw null`
    // ne doit pas interrompre le retour arrière du compte précédent.
    outcome = { ok: false, detail: "Connexion SIP interrompue" };
  } finally {
    setVerifyingAccount(false);
  }
  if (!outcome.ok) {
    discardManagedActivation(candidate);
    // 2. Refus ou exception : restaurer l'ancien compte même si la déconnexion échoue.
    try { await phone.disconnect(); } catch { /* la restauration locale reste obligatoire */ }
    setSettings(before);
    phone.dnd = before.dnd;
    renderIdentity();
    if (previous) {
      try { await connect(); }
      catch { toast("Ancien compte restauré; connexion SIP à réessayer", 9000); }
    }
    toast(`Connexion refusée — ${outcome.detail}`, 9000);
    return false;
  }

  // 3. Accepté : l'ancien compte reste enregistré, mais ne doit plus réveiller cet appareil
  if (asNew && previous) await wake?.unregisterDevice(previous);
  saveSettings(settings, { asNew });
  setAddingAccount(false);
  closeAddAccount(); // la fenêtre « Ajouter un compte » se ferme dès que le compte est enregistré
  phone.dnd = settings.dnd;
  fillForm(settings);
  renderIdentity();
  applyAccountFeatures();
  finishManagedActivation(settings);
  refreshKeys();
  if ("Notification" in window && Notification.permission === "default") void Notification.requestPermission();
  void wake?.registerDevice(true);
  showPanel("choices");
  toast(message ?? "Connecté");
  showView("keypad");
  return true;
}

async function switchAccount(id: string) {
  if (id === activeAccountId()) return;
  if (phone.allCalls.length) return toast("Termine l'appel en cours d'abord");
  const old = settings;
  await phone.disconnect();
  if (isComplete(old)) await wake?.unregisterDevice(old);
  setActiveAccount(id);
  setSettings(loadSettings() ?? emptySettings());
  phone.dnd = settings.dnd;
  fillForm(settings);
  renderIdentity();
  applyAccountFeatures();
  refreshKeys();
  renderLine();
  await connect();
  void wake?.registerDevice(true);
  toast(`Compte actif : ${accountLabel(settings)}`);
}

export async function accountsSheet() {
  const list = el("div", "sheet-list");
  let action: { kind: "switch"; id: string } | { kind: "add" } | undefined;
  const activeId = activeAccountId();
  for (const a of listAccounts()) {
    const b = el("button", `acc-opt ${a.id === activeId ? "active" : ""}`);
    b.type = "button";
    const av = el("span", "avatar side-avatar");
    paintAvatar(av, a.settings.displayName || a.settings.username, a.id === activeId ? profile.photo : "");
    const txt = el("span", "acc-opt-text");
    const nm = el("strong", undefined, a.settings.displayName || `Extension ${a.settings.username}`);
    nm.dataset.noI18n = "";
    txt.append(nm, el("small", undefined, accountLabel(a.settings)));
    b.append(av, txt);
    if (a.id === activeId) b.append(el("span", "check-mark", "✓"));
    b.addEventListener("click", () => {
      action = { kind: "switch", id: a.id };
      $<HTMLButtonElement>("#sheet-ok").click();
    });
    list.append(b);
  }
  const add = el("button", "secondary wide", "+ Ajouter un compte");
  add.type = "button";
  add.addEventListener("click", () => {
    action = { kind: "add" };
    $<HTMLButtonElement>("#sheet-ok").click();
  });
  list.append(add);
  list.append(el("p", "sheet-note", "Un seul compte est connecté à la fois : c'est lui qui reçoit les appels."));
  await sheet({ title: "Comptes", body: list, ok: "Fermer", cancel: false });
  if (action?.kind === "switch") await switchAccount(action.id);
  // Tout l'ajout (choix de la méthode + formulaire) se fait dans une fenêtre, sans passer par Réglages
  else if (action?.kind === "add") openAddAccount();
}

/** Déconnexion : l'app se déconnecte du PBX et oublie ce compte sur cet appareil. */
export async function logout() {
  if (!isComplete(settings)) return;
  const label = accountLabel(settings);
  const ok = await sheet({
    title: "Déconnexion",
    body: `Te déconnecter de ${label} ? Tu ne recevras plus ses appels sur cet appareil et le compte sera retiré de l'app (tu pourras le reconfigurer plus tard).`,
    ok: "Déconnexion",
  });
  if (!ok) return;
  for (const c of phone.allCalls) stopRecording(c.id);
  for (const c of phone.allCalls) await phone.hangup(c.id).catch(() => {});
  await wake?.unregisterDevice(settings); // plus de réveil par push pour ce compte
  await managedSignOut(settings); // Compte géré : fermer la session sur le serveur
  await phone.disconnect();
  const next = clearSettings();
  setSettings(next ?? emptySettings());
  phone.dnd = settings.dnd;
  fillForm(settings);
  renderIdentity();
  applyAccountFeatures();
  refreshKeys();
  renderLine();
  if (next && isComplete(next)) {
    await connect();
    void wake?.registerDevice(true);
    toast(`Déconnecté de ${label} — compte actif : ${accountLabel(next)}`);
  } else {
    showView("settings");
    showPanel("choices");
    toast(`Déconnecté de ${label}`);
  }
}
