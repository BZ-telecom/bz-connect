import { isNative } from "../../platform/runtime";
import { setNativeSpeaker } from "../../platform/wake";
import { $, el, sheet, toast } from "../dom";

export let speakerOn = false;

// Mobile (app) : bascule écouteur ↔ haut-parleur (code natif).
// Ordinateur (navigateur, PWA, app de bureau) : choix du périphérique de sortie (setSinkId).
// Navigateur mobile : non pilotable par une page web (le système choisit), le bouton est masqué.
const remoteAudio = $<HTMLAudioElement>("#remote-audio");

const canPickOutput = "setSinkId" in HTMLMediaElement.prototype && !matchMedia("(pointer: coarse)").matches;

export async function setSpeaker(on: boolean) {
  if (speakerOn === on && !on) return;
  speakerOn = on;
  if (isNative) await setNativeSpeaker(on);
  $("#btn-speaker").classList.toggle("on", on);
}

export function initAudioOutput() {
  if (isNative) {
    $("#btn-speaker").hidden = false;
  } else if (canPickOutput) {
    $("#btn-speaker").hidden = false;
    $("#btn-speaker-label").textContent = "Sortie audio";
  }

  $("#btn-speaker").addEventListener("click", async () => {
    if (isNative) {
      await setSpeaker(!speakerOn);
      return;
    }
    // Ordinateur : liste des sorties audio
    const devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "audiooutput");
    if (devices.length < 2) {
      toast("Une seule sortie audio disponible sur cet ordinateur");
      return;
    }
    const current = (remoteAudio as HTMLAudioElement & { sinkId?: string }).sinkId || "default";
    const list = el("div", "ringtones");
    let chosen = current;
    for (const d of devices) {
      const row = el("div", "ringtone");
      row.classList.toggle("selected", d.deviceId === current);
      const text = el("div", "ringtone-text");
      text.append(el("strong", undefined, d.label || "Sortie audio"));
      row.append(el("span", "radio-dot"), text);
      row.addEventListener("click", () => {
        chosen = d.deviceId;
        list.querySelectorAll(".ringtone").forEach((r) => r.classList.toggle("selected", r === row));
      });
      list.append(row);
    }
    if (!(await sheet({ title: "Sortie audio de l'appel", body: list, ok: "Utiliser" }))) return;
    try {
      await (remoteAudio as HTMLAudioElement & { setSinkId(id: string): Promise<void> }).setSinkId(chosen);
      toast("Sortie audio changée");
    } catch {
      toast("Impossible de changer la sortie audio");
    }
  });
}
