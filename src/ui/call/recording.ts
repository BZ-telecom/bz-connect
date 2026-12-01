import { phone } from "../../app/state";
import { isNative } from "../../platform/runtime";
import { locale } from "../../i18n/index";
import {
  deleteRecording,
  getRecording,
  isRecording,
  recordingFileName,
  recordingStartedAt,
} from "../../services/recorder";
import { $, el, sheet, toast } from "../dom";
import { fmtDuration } from "../format";

export function renderRecording() {
  const c = phone.call;
  const on = !!c && isRecording(c.id);
  $("#rec-indicator").hidden = !on;
  if (on && c) {
    const sec = Math.floor((Date.now() - (recordingStartedAt(c.id) ?? Date.now())) / 1000);
    $("#rec-time").textContent = `REC ${fmtDuration(sec)}`;
  }
}

async function shareOrDownload(blob: Blob, name: string) {
  const file = new File([blob], name, { type: blob.type });
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
  if (isNative && nav.canShare?.({ files: [file] })) {
    await navigator.share({ files: [file], title: name }).catch(() => {});
    return;
  }
  const url = URL.createObjectURL(blob);
  const a = el("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export async function recordingSheet(id: string) {
  const r = await getRecording(id).catch(() => undefined);
  if (!r) return toast("Enregistrement introuvable (supprimé ?)");
  const url = URL.createObjectURL(r.blob);
  const body = el("div");
  const audio = el("audio", "rec-player");
  audio.controls = true;
  audio.src = url;
  const meta = el("p", "muted small", `${new Date(r.at).toLocaleString(locale())} · ${fmtDuration(r.duration)}`);
  const row = el("div", "row");
  const dl = el("button", "secondary", isNative ? "Partager / enregistrer" : "Télécharger");
  dl.type = "button";
  dl.addEventListener("click", () => void shareOrDownload(r.blob, recordingFileName(r)));
  const del = el("button", "link danger", "Supprimer");
  del.type = "button";
  del.addEventListener("click", async () => {
    await deleteRecording(id);
    toast("Enregistrement supprimé");
    $<HTMLButtonElement>("#sheet-ok").click();
  });
  row.append(dl, del);
  body.append(audio, meta, row);
  const who = el("span", undefined, r.name || r.number);
  await sheet({ title: `Enregistrement · ${who.textContent}`, body, ok: "Fermer", cancel: false });
  audio.pause();
  URL.revokeObjectURL(url);
}

// Le bouton « Enregistrer » a été retiré de l'écran d'appel. Les enregistrements déjà
// faits restent consultables depuis Historique (recordingSheet).
export function initRecording() {
  window.setInterval(() => phone.call && renderRecording(), 1000);
}
