import { logout } from "../../app/accounts";
import { myName, profile, setAddingAccount, settings } from "../../app/state";
import { isNative } from "../../platform/runtime";
import { paintAvatar } from "../../data/profile";
import { isComplete } from "../../data/settings";
import { linkBase, makeInlineLink } from "../../services/provisioning";
import { qrDataUrl } from "../../services/qr";
import { $, el, sheet, toast } from "../dom";
import { fillForm } from "./manual";
import { showPanel } from "./panels";

/** Carte « Mon compte » + titre des choix selon qu'un compte existe déjà. */
export function renderAccount() {
  const has = isComplete(settings);
  $("#account-card").hidden = !has;
  $("#choices-title").textContent = has ? "Ajouter un autre compte" : "Ajouter un compte";
  if (!has) return;
  const name = myName() || `Extension ${settings.username}`;
  paintAvatar($("#acc-avatar"), myName(), profile.photo);
  $("#acc-name").textContent = name;
  $("#acc-sip").textContent = `${settings.username}@${settings.domain}`;
  $("#acc-badge").hidden = !settings.locked;
  $<HTMLButtonElement>("#acc-edit").hidden = settings.locked;
  $("#refresh-prov").hidden = !settings.provisioningUrl;
  let src = "";
  if (settings.provisioningUrl) {
    try {
      src = `Configuré à distance par ${new URL(settings.provisioningUrl).host}`;
    } catch {
      /* ignore */
    }
  } else if (settings.locked) src = "Compte géré par votre fournisseur";
  $("#acc-source").textContent = src;
}

export function initAccountCard() {
  $("#acc-edit").addEventListener("click", () => {
    setAddingAccount(false);
    fillForm(settings);
    showPanel("manual");
  });

  $("#reset-account").addEventListener("click", () => void logout());

  // Code QR du compte, pour configurer un autre appareil
  $("#show-qr").addEventListener("click", async () => {
    if (!isComplete(settings)) return;
    const wrap = el("div", "qr-wrap");
    const img = el("img", "qr-img");
    img.alt = "Code QR de configuration";
    const note = el("p", "muted small");
    wrap.append(img, note);

    // Compte provisionné par URL : on partage l'URL (aucun secret dans le QR)
    let withPass = false;
    const render = async () => {
      const text = settings.provisioningUrl
        ? `bztelecom-config:${settings.provisioningUrl}`
        : makeInlineLink(settings, withPass, linkBase(isNative));
      img.src = await qrDataUrl(text);
      note.textContent = settings.provisioningUrl
        ? "Scanne ce code avec l'app Bz Direct sur l'autre appareil."
        : withPass
          ? "⚠️ Ce code contient le mot de passe : ne le montre qu'à la bonne personne."
          : "Sans mot de passe : il faudra le saisir sur l'autre appareil.";
    };
    if (!settings.provisioningUrl && !settings.locked) {
      const lab = el("label", "check");
      const cb = el("input");
      cb.type = "checkbox";
      cb.addEventListener("change", () => {
        withPass = cb.checked;
        void render();
      });
      lab.append(cb, document.createTextNode(" Inclure le mot de passe"));
      wrap.append(lab);
    }
    try {
      await render();
    } catch {
      toast("Impossible de générer le code QR");
      return;
    }
    await sheet({ title: `Extension ${settings.username}`, body: wrap, ok: "Fermer", cancel: false });
  });
}
