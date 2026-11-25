import { profile } from "../../app/state";
import { isNative } from "../../platform/runtime";
import { micConstraints } from "../../data/prefs";
import { t } from "../../i18n/index";
import { previewRingtone, setToneDevices, stopTones } from "../../services/tones";
import { el, sheet, toast } from "../dom";
import { applyAudioOutputs, prefs, setPrefs } from "./preferences";

export async function audioSheet() {
  const md = navigator.mediaDevices;
  let devices: MediaDeviceInfo[] = (await md?.enumerateDevices?.().catch(() => [])) ?? [];
  // Sans autorisation micro, les noms des périphériques sont vides : on la demande une fois
  if (devices.some((d) => d.kind === "audioinput" && !d.label)) {
    try {
      const st = await md.getUserMedia({ audio: true });
      st.getTracks().forEach((x) => x.stop());
      devices = await md.enumerateDevices();
    } catch {
      /* refusé : on garde « Par défaut » */
    }
  }
  const a = { ...prefs.audio };
  const form = el("div", "audio-form");
  const select = (label: string, kind: MediaDeviceKind, value: string, onChange: (v: string) => void) => {
    const list = devices.filter((d) => d.kind === kind && d.deviceId !== "default" && d.deviceId !== "communications");
    const lab = el("label", undefined, label);
    const sel = el("select");
    sel.append(new Option(t("Par défaut du système"), ""));
    list.forEach((d, i) => sel.append(new Option(d.label || `${label} ${i + 1}`, d.deviceId)));
    sel.value = list.some((d) => d.deviceId === value) ? value : "";
    sel.addEventListener("change", () => onChange(sel.value));
    lab.append(sel);
    form.append(lab);
    return sel;
  };
  // Niveau du micro en direct
  const meter = el("div", "meter");
  const bar = el("span");
  meter.append(bar);
  let stopMeter = () => {};
  const startMeter = async () => {
    stopMeter();
    try {
      const st = await md.getUserMedia({ audio: micConstraints(a) });
      const ac = new AudioContext();
      const an = ac.createAnalyser();
      an.fftSize = 512;
      ac.createMediaStreamSource(st).connect(an);
      const buf = new Uint8Array(an.fftSize);
      let raf = 0;
      const tick = () => {
        an.getByteTimeDomainData(buf);
        let peak = 0;
        for (const v of buf) peak = Math.max(peak, Math.abs(v - 128));
        bar.style.width = `${Math.min(100, (peak / 128) * 160)}%`;
        raf = requestAnimationFrame(tick);
      };
      tick();
      stopMeter = () => {
        cancelAnimationFrame(raf);
        st.getTracks().forEach((x) => x.stop());
        void ac.close().catch(() => {});
      };
    } catch {
      bar.style.width = "0";
    }
  };
  if (devices.some((d) => d.kind === "audioinput")) {
    select("Micro", "audioinput", a.micId, (v) => {
      a.micId = v;
      void startMeter();
    });
    form.append(meter);
  }
  const outputs = "setSinkId" in HTMLMediaElement.prototype && devices.some((d) => d.kind === "audiooutput");
  if (outputs) {
    select("Haut-parleur / casque (appels)", "audiooutput", a.speakerId, (v) => (a.speakerId = v));
    select("Sonnerie", "audiooutput", a.ringerId, (v) => (a.ringerId = v));
    const test = el("button", "secondary", "Tester la sonnerie");
    test.type = "button";
    test.addEventListener("click", () => {
      setToneDevices({ ringer: a.ringerId, speaker: a.speakerId });
      previewRingtone(profile.ringtone);
    });
    form.append(test);
  } else if (isNative) {
    form.append(
      el(
        "p",
        "sheet-note",
        "Sur téléphone, utilise le bouton Haut-parleur pendant l'appel ; Bluetooth et écouteurs sont choisis par le système.",
      ),
    );
  }
  const toggle = (label: string, key: "echoCancellation" | "noiseSuppression" | "autoGainControl") => {
    const lab = el("label", "check");
    const cb = el("input");
    cb.type = "checkbox";
    cb.checked = a[key];
    cb.addEventListener("change", () => {
      a[key] = cb.checked;
      void startMeter();
    });
    lab.append(cb, document.createTextNode(` ${t(label)}`));
    form.append(lab);
  };
  toggle("Annulation d'écho", "echoCancellation");
  toggle("Réduction du bruit", "noiseSuppression");
  toggle("Réglage automatique du volume du micro", "autoGainControl");
  form.append(el("p", "sheet-note", "Les changements s'appliquent au prochain appel."));
  void startMeter();
  const ok = await sheet({ title: "Audio", body: form, ok: "Enregistrer" });
  stopMeter();
  stopTones();
  if (ok) {
    setPrefs({ audio: a });
    toast("Réglages audio enregistrés");
  } else applyAudioOutputs();
}
