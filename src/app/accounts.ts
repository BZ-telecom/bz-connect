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
import { applyAccountFeatures, managedSignOut } from "../ui/settings/managed";
import { fillForm } from "../ui/settings/manual";
import { closeAddAccount, openAddAccount, showPanel } from "../ui/settings/panels";
import { connect } from "./connection";
import { wake } from "./native";
import { addingAccount, phone, profile, setAddingAccount, setSettings, settings } from "./state";

/** Enregistre le nouveau compte, se connecte et revient au clavier. */
export async function activate(next: Settings, message?: string) {
  const previous = isComplete(settings) ? settings : undefined;
  await phone.disconnect();
  const asNew = addingAccount && !!previous;
  // Nouveau compte : l'ancien reste enregistré, mais ne doit plus réveiller cet appareil
  if (asNew && previous) await wake?.unregisterDevice(previous);
  // Un nouveau compte démarre « Disponible », sans ne pas déranger ni renvoi
  setSettings(asNew ? { ...next, dnd: false, presence: "available", forward: emptySettings().forward } : next);
  saveSettings(settings, { asNew });
  setAddingAccount(false);
  closeAddAccount(); // la fenêtre « Ajouter un compte » se ferme dès que le compte est enregistré
  phone.dnd = settings.dnd;
  fillForm(settings);
  renderIdentity();
  applyAccountFeatures();
  refreshKeys();
  if ("Notification" in window && Notification.permission === "default") void Notification.requestPermission();
  await connect();
  void wake?.registerDevice(true);
  showPanel("choices");
  if (message) toast(message);
  if (phone.regState === "registered" || phone.regState === "connecting") showView("keypad");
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
