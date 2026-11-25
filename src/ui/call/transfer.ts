import { phone } from "../../app/state";
import { loadPrefs, withAreaCode } from "../../data/prefs";
import { $, toast } from "../dom";
import { setResumeAfterEnd } from "./screen";

// Comme pour un appel : l'indicatif régional est ajouté aux numéros à 7 chiffres
const transferTarget = () => withAreaCode($<HTMLInputElement>("#transfer-number").value.trim(), loadPrefs().areaCode);

export function initTransfer() {
  $("#btn-transfer").addEventListener("click", () => {
    const f = $("#transfer-panel");
    f.hidden = !f.hidden;
    $("#incall-keypad").hidden = true;
    $("#dtmf-echo").hidden = true;
    $("#btn-keys").classList.remove("on");
    if (!f.hidden) $<HTMLInputElement>("#transfer-number").focus();
  });

  $("#transfer-blind").addEventListener("click", async () => {
    const n = transferTarget();
    if (!n) return;
    try {
      await phone.blindTransfer(n);
      toast(`Transfert vers ${n}…`);
    } catch (err) {
      toast((err as Error).message);
    }
  });

  $("#transfer-consult").addEventListener("click", async () => {
    const n = transferTarget();
    if (!n) return;
    try {
      $("#transfer-panel").hidden = true;
      await phone.startConsultTransfer(n);
      $<HTMLInputElement>("#transfer-number").value = "";
    } catch (err) {
      toast((err as Error).message);
    }
  });

  $("#transfer-number").addEventListener("keydown", (e) => {
    if ((e as KeyboardEvent).key === "Enter") $("#transfer-consult").click();
  });

  $("#transfer-finish").addEventListener("click", async () => {
    try {
      await phone.completeConsultTransfer();
      toast("Appel transféré");
    } catch (err) {
      toast((err as Error).message);
    }
  });

  $("#transfer-cancel").addEventListener("click", async () => {
    const c = phone.call;
    if (!c?.transferOf) return;
    setResumeAfterEnd(c.transferOf);
    await phone.hangup(c.id).catch(() => {});
  });
}
