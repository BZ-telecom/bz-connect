import { myName, profile, settings, verifyingAccount } from "../app/state";
import { paintAvatar } from "../data/profile";
import { isComplete } from "../data/settings";
import { RINGTONES } from "../services/tones";
import { $ } from "./dom";
import { currentPresence, renderLine, statusLabel } from "./settings/line";
import { placeLoginForm } from "./settings/panels";

export function renderIdentity() {
  // Identifiants en cours de vérification : on n'ouvre pas l'app avant la réponse du PBX
  if (verifyingAccount) return;
  const has = isComplete(settings);
  // Aucun compte : écran de connexion seul ; avec un compte : boutons Déconnexion, Mon poste…
  document.body.classList.toggle("no-account", !has);
  placeLoginForm(!has);
  renderLine();
  $("#my-identity").textContent = has ? `${myName() || "Extension"} · ${settings.username}` : "Aucun compte configuré";
  // Bas de la barre latérale (grands écrans) : statut, puis compte (clic = changer de compte)
  $("#side-account").hidden = !has;
  if (has) {
    $("#side-status").textContent = statusLabel(currentPresence());
    $("#side-status-dot").dataset.presence = currentPresence();
    $("#side-name").textContent = myName() || `Extension ${settings.username}`;
    $("#side-ext").textContent = `Poste ${settings.username}`;
    $("#side-switch").title = `${settings.username}@${settings.domain} — changer de compte`;
  }
  // Entrée « Profil et sonneries »
  paintAvatar($("#pe-avatar"), myName(), profile.photo);
  const tone = RINGTONES.find((r) => r.id === profile.ringtone)?.label ?? "";
  $("#pe-summary").textContent = `${myName() || "Nom, photo de profil"} · Sonnerie ${tone}`;
}
