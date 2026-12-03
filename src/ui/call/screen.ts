import { logActivity } from "../../services/activity";
import { wake } from "../../app/native";
import { phone, settings } from "../../app/state";
import { desktop, type MiniCallState } from "../../platform/runtime";
import { accountLabel, addHistory, isComplete, type HistoryEntry } from "../../data/settings";
import { t } from "../../i18n/index";
import { stopRecording } from "../../services/recorder";
import {
  dtmfFeedback,
  startRingback,
  startRingtone,
  startWaitingTone,
  stopTones,
  unlockAudio,
} from "../../services/tones";
import { applyModuleVisibility } from "../../modules/registry";
import { closeWebPushNotifications } from "../../services/webpush";
import type { CallEnd } from "../../sip/phone";
import { buildKeypad, ensureMicrophone, numberInput } from "../dialer";
import { $, el, toast } from "../dom";
import { displayName, initials, statusText } from "../format";
import { addMissedCall, renderHistory } from "../history";
import { showView } from "../navigation";
import { takePendingAnswer } from "../webpush";
import { setSpeaker, speakerOn } from "./audio-output";
import { initMissedNotifications, notifyMissed } from "./missed";
import { closeNotification, notifyIncoming } from "./notification";
import { renderRecording } from "./recording";
import { setVoiceMeter } from "./voice-meter";

let timer: number | undefined;

let silentRing = false; // l'écran d'appel du système sonne déjà

const screen = $("#call-screen");

let minimized = false; // écran d'appel réduit (pour composer un 2e numéro, consulter les contacts…)

let resumeAfterEnd: string | undefined; // appel à reprendre quand la consultation se termine
export function setResumeAfterEnd(value: string | undefined) {
  resumeAfterEnd = value;
}

// Touches composées pendant chaque appel : propres à l'appel, oubliées quand il se termine
const dtmfDigits = new Map<string, string>();

/** Envoie une touche DTMF dans l'appel en cours et l'affiche au-dessus du clavier. */
export function sendDtmfKey(key: string) {
  const c = phone.call;
  if (!c) return;
  dtmfFeedback(key);
  phone.sendDtmf(key);
  const digits = (dtmfDigits.get(c.id) ?? "") + key;
  dtmfDigits.set(c.id, digits);
  $("#dtmf-echo").textContent = digits;
}

/** Affiche l'écran d'appel à partir de l'état de tous les appels. */
function renderCalls() {
  const c = phone.call;
  const others = phone.otherCalls;
  window.clearInterval(timer);
  for (const id of dtmfDigits.keys()) if (!phone.allCalls.some((x) => x.id === id)) dtmfDigits.delete(id);
  $("#dtmf-echo").textContent = c ? (dtmfDigits.get(c.id) ?? "") : "";
  if (!c) {
    $("#call-bar").hidden = true;
    setVoiceMeter(false);
    desktop?.setCallState?.(null);
    return;
  }
  screen.hidden = minimized;
  $("#call-bar").hidden = !minimized;

  $("#call-initials").textContent = initials(c);
  $("#call-name").textContent = displayName(c);
  $("#call-number").textContent = displayName(c) !== c.remote ? c.remote : "";
  if (phone.inConference) {
    const members = phone.allCalls.filter((x) => phone.conferenceIds.includes(x.id));
    $("#call-name").textContent = members.map(displayName).join(" + ");
    $("#call-number").textContent = t("Conférence à 3");
  }

  const ringingIn = c.direction === "in" && c.state === "ringing";
  const active = c.state === "active";
  $("#btn-answer").hidden = !ringingIn;
  $("#incall-controls").hidden = !active;
  // Égaliseur de voix : appel en cours, pas en attente (il anime aussi la mini-fenêtre de bureau)
  setVoiceMeter(active && !c.held);
  $("#btn-mute").classList.toggle("on", c.muted);
  renderRecording();
  $("#btn-hold").classList.toggle("on", c.held);
  $("#btn-speaker").classList.toggle("on", speakerOn);
  const inConf = phone.inConference;
  $("#btn-add").hidden = phone.allCalls.length >= 2;
  $("#btn-swap").hidden = inConf || !others.some((o) => o.state === "active");
  $("#btn-conference").hidden = inConf || !others.some((o) => o.state === "active");
  $("#btn-park").hidden = inConf || !!c.transferOf;
  $("#btn-hold").hidden = inConf;
  $("#btn-transfer").hidden = inConf;
  $("#btn-minimize").hidden = ringingIn;
  if (!active) {
    $("#incall-keypad").hidden = true;
    $("#transfer-panel").hidden = true;
    $("#dtmf-echo").hidden = true;
  }

  // Autres appels : en attente (avec « Reprendre »)
  const box = $("#other-calls");
  box.replaceChildren(
    ...(phone.inConference ? phone.allCalls.filter((x) => phone.conferenceIds.includes(x.id)) : others)
      .filter((o) => !(o.direction === "in" && o.state === "ringing"))
      .map((o) => {
        const inConfMember = phone.inConference;
        const chip = el("div", inConfMember ? "other-call conf-member" : "other-call");
        const txt = el("div", "other-call-text");
        txt.append(
          el("strong", undefined, displayName(o)),
          el("small", undefined, inConfMember ? "En conférence" : statusText(o)),
        );
        chip.append(txt);
        if (inConfMember) {
          // Retirer un participant : l'autre reste en ligne
          const b = el("button", "secondary", "Retirer");
          b.type = "button";
          b.addEventListener("click", () => void phone.hangup(o.id).catch((e) => toast((e as Error).message)));
          chip.append(b);
        } else if (o.state === "active") {
          const b = el("button", "secondary", "Reprendre");
          b.type = "button";
          b.addEventListener("click", () => void phone.swap(o.id).catch((e) => toast((e as Error).message)));
          chip.append(b);
        }
        return chip;
      }),
  );

  // Double appel : 2e appel entrant
  const waitingIn = others.find((o) => o.direction === "in" && o.state === "ringing");
  $("#waiting-call").hidden = !waitingIn;
  if (waitingIn) $("#waiting-name").textContent = displayName(waitingIn);

  // « Parler d'abord » ouvre un 2e appel : impossible s'il y en a déjà deux
  $("#transfer-consult").hidden = phone.allCalls.length >= 2;

  // Transfert avec annonce en cours
  const original = c.transferOf ? phone.allCalls.find((x) => x.id === c.transferOf) : undefined;
  $("#transfer-complete").hidden = !original;
  if (original) {
    $("#transfer-complete-text").textContent = active
      ? `${displayName(original)} est en attente. Annonce l'appel, puis transfère-le à ${displayName(c)}.`
      : `${displayName(original)} est en attente pendant que tu appelles ${displayName(c)}…`;
    $<HTMLButtonElement>("#transfer-finish").disabled = !active;
  }

  // App de bureau réduite : mini-fenêtre pendant l'appel ; pour un appel entrant qui sonne,
  // carte « Appel entrant » (Répondre ramène la fenêtre), comme Teams
  const mini: MiniCallState = {
    name: $("#call-name").textContent || displayName(c),
    number: $("#call-number").textContent || "",
    since: active ? c.startedAt : undefined,
    muted: c.muted,
    held: c.held,
    canHold: !inConf,
    ringing: ringingIn,
    initials: initials(c),
  };
  desktop?.setCallState?.(mini);

  // Bandeau quand l'écran est réduit
  $("#call-bar-text").textContent =
    `${displayName(c)} · ${statusText(c)}` + (others.length ? ` (+${others.length})` : "");

  const tick = () => {
    $("#call-status").textContent = statusText(c);
    $("#call-bar-text").textContent =
      `${displayName(c)} · ${statusText(c)}` + (others.length ? ` (+${others.length})` : "");
    box.querySelectorAll<HTMLElement>(".other-call:not(.conf-member) small").forEach((s, i) => {
      const o = others.filter((x) => !(x.direction === "in" && x.state === "ringing"))[i];
      if (o) s.textContent = statusText(o);
    });
  };
  tick();
  if (active || others.length) timer = window.setInterval(tick, 1000);

  // Tonalités : sonnerie, retour d'appel, bip de double appel
  if (ringingIn) {
    if (!silentRing) startRingtone();
  } else if (c.state === "early") startRingback();
  else if (waitingIn) startWaitingTone();
  else stopTones();
}

export function setMinimized(v: boolean) {
  minimized = v && !!phone.call;
  renderCalls();
}

async function answerCall(id?: string) {
  unlockAudio();
  stopTones();
  try {
    await ensureMicrophone();
    await phone.answer(id);
    if (!id || id === phone.call?.id) wake?.answeredInApp();
  } catch (e) {
    toast((e as Error).message);
  }
}

export function initCallScreen() {
  // Journal du support : chaque changement d'état d'un appel
  const seen = new Map<string, string>();
  initMissedNotifications();
  phone.onCallUpdate = (c) => {
    const st = `${c.state}${c.held ? " (attente)" : ""}${c.muted ? " (muet)" : ""}`;
    if (seen.get(c.id) !== st) {
      seen.set(c.id, st);
      logActivity("info", "appel", `${c.direction === "in" ? "Entrant" : "Sortant"} ${c.remote}${c.remoteName ? ` (${c.remoteName})` : ""} : ${st}`);
    }
    renderCalls();
  };

  phone.onIncoming = (c, waiting) => {
    logActivity("info", "appel", `Appel entrant de ${c.remote}${c.remoteName ? ` (${c.remoteName})` : ""}${waiting ? " — double appel" : ""}`);
    if (waiting) {
      // Double appel : bandeau dans l'écran d'appel + bip
      minimized = false;
      renderCalls();
      notifyIncoming(c);
      return;
    }
    // Push web : l'utilisateur a déjà touché « Répondre » sur la notification
    closeWebPushNotifications();
    if (takePendingAnswer()) {
      minimized = false;
      renderCalls();
      void answerCall(c.id);
      return;
    }
    // Appel annoncé par un push ? Il est alors piloté par l'écran d'appel natif.
    const claim = wake?.claimIncoming(!document.hidden, c.id) ?? { native: false, silent: false };
    if (!claim.native && wake && document.hidden) {
      // App en arrière-plan mais encore connectée : notification d'appel du système
      wake.localIncoming(c);
      claim.native = true;
      claim.silent = true;
    }
    silentRing = claim.silent;
    minimized = false;
    renderCalls();
    // App de bureau : la carte « Appel entrant » d'Electron remplace la notification du système
    if (!claim.native && !desktop?.setCallState) notifyIncoming(c);
    desktop?.showWindow(); // ramène la fenêtre, sauf si l'app est réduite (carte d'appel entrant)
  };

  // Retour dans l'app pendant que ça sonne : l'app reprend la sonnerie à la place de la notification
  document.addEventListener("visibilitychange", () => {
    if (document.hidden || !wake?.appBecameVisible()) return;
    const c = phone.call;
    if (c?.direction === "in" && c.state === "ringing") {
      silentRing = false;
      startRingtone();
    }
  });

  phone.onCallEnded = (end: CallEnd) => {
    const dur = end.call.startedAt ? Math.round((Date.now() - end.call.startedAt) / 1000) : 0;
    logActivity(
      end.answered || end.rejectedLocally ? "info" : "warn",
      "appel",
      `Fin d'appel ${end.call.direction === "in" ? "entrant" : "sortant"} ${end.call.remote} : ${end.answered ? `répondu, ${dur} s` : end.rejectedLocally ? "refusé" : end.call.direction === "in" ? "manqué" : "échec"}${end.reason ? ` — ${end.reason}` : ""}`,
    );
    seen.delete(end.call.id);
    silentRing = false;
    wake?.sipCallEnded(end.call.id, end.answered);
    closeNotification();
    const { call } = end;
    const duration = call.startedAt ? Math.round((Date.now() - call.startedAt) / 1000) : 0;
    const status: HistoryEntry["status"] = end.answered
      ? "answered"
      : call.direction === "in"
        ? end.rejectedLocally
          ? "rejected"
          : "missed"
        : "failed";
    addHistory({
      number: call.remote,
      name: call.remoteName,
      direction: call.direction,
      status,
      at: Date.now(),
      duration,
      recordingId: stopRecording(call.id),
      account: isComplete(settings) ? accountLabel(settings) : undefined,
    });
    if (status === "missed") {
      addMissedCall();
      notifyMissed(call); // notification avec Rappeler / Plus tard
    }
    renderHistory();

    // Fin d'une consultation annulée : on reprend l'appel d'origine
    if (resumeAfterEnd && phone.allCalls.some((x) => x.id === resumeAfterEnd)) {
      const id = resumeAfterEnd;
      resumeAfterEnd = undefined;
      void phone.swap(id).catch(() => {});
      void phone.setHold(false, id).catch(() => {});
    }

    if (phone.call) {
      // Il reste un appel (en attente) : on l'affiche, l'utilisateur choisit de le reprendre
      toast(`${displayName(call)} : ${end.reason}`);
      renderCalls();
      return;
    }
    // Plus aucun appel
    // La mini-fenêtre de bureau et l'égaliseur s'arrêtent tout de suite
    desktop?.setCallState?.(null);
    setVoiceMeter(false);
    // Droits coupés pendant l'appel : leurs boutons disparaissent maintenant
    applyModuleVisibility();
    stopTones();
    window.clearInterval(timer);
    void setSpeaker(false);
    minimized = false;
    $("#call-bar").hidden = true;
    $("#call-status").textContent = end.reason;
    $("#btn-answer").hidden = true;
    $("#incall-controls").hidden = true;
    $("#incall-keypad").hidden = true;
    $("#transfer-panel").hidden = true;
    $("#transfer-complete").hidden = true;
    $("#waiting-call").hidden = true;
    $("#other-calls").replaceChildren();
    window.setTimeout(() => {
      if (!phone.call) screen.hidden = true;
    }, 1200);
  };

  $("#btn-answer").addEventListener("click", () => void answerCall(phone.call?.id));

  $("#waiting-answer").addEventListener("click", () => {
    const w = phone.otherCalls.find((o) => o.direction === "in" && o.state === "ringing");
    if (w) void answerCall(w.id);
  });

  $("#waiting-decline").addEventListener("click", () => {
    const w = phone.otherCalls.find((o) => o.direction === "in" && o.state === "ringing");
    if (w) void phone.decline(w.id);
  });

  $("#btn-decline").addEventListener("click", async () => {
    stopTones();
    const c = phone.call;
    if (!c) return;
    try {
      if (c.direction === "in" && c.state === "ringing") await phone.decline(c.id);
      else if (phone.inConference) await phone.hangupConference();
      else await phone.hangup(c.id);
    } catch (e) {
      toast((e as Error).message);
    }
  });

  // Boutons de la mini-fenêtre flottante et de la carte d'appel entrant : mêmes actions que l'écran d'appel
  desktop?.onMiniAction?.((a) => {
    if (a === "mute") $("#btn-mute").click();
    else if (a === "hold") $("#btn-hold").click();
    else if (a === "hangup") $("#btn-decline").click();
    // Carte d'appel entrant : seulement si l'appel sonne encore
    else if (a === "answer" || a === "decline") {
      const c = phone.call;
      if (c?.direction !== "in" || c.state !== "ringing") return;
      if (a === "answer") $("#btn-answer").click();
      else $("#btn-decline").click();
    }
  });

  $("#btn-mute").addEventListener("click", () => {
    const c = phone.call;
    if (!c) return;
    phone.setMute(!c.muted, c.id);
    wake?.muteChanged(c.muted, c.id); // iPhone : aligne le bouton muet de l'écran d'appel natif
  });

  $("#btn-hold").addEventListener("click", async () => {
    const c = phone.call;
    if (!c) return;
    try {
      await phone.setHold(!c.held, c.id);
    } catch (e) {
      toast((e as Error).message);
    }
  });

  $("#btn-swap").addEventListener("click", () => void phone.swap().catch((e) => toast((e as Error).message)));

  $("#btn-add").addEventListener("click", () => {
    // Réduit l'écran d'appel : le 2e numéro se compose au clavier (l'appel actuel sera mis en attente)
    setMinimized(true);
    showView("keypad");
    numberInput.value = "";
    numberInput.focus();
    toast("Compose le 2e numéro : l'appel en cours sera mis en attente");
  });

  $("#btn-minimize").addEventListener("click", () => setMinimized(true));

  $("#call-bar").addEventListener("click", () => setMinimized(false));

  $("#btn-keys").addEventListener("click", () => {
    const kp = $("#incall-keypad");
    kp.hidden = !kp.hidden;
    $("#dtmf-echo").hidden = kp.hidden;
    $("#transfer-panel").hidden = true;
    $("#btn-keys").classList.toggle("on", !kp.hidden);
  });

  buildKeypad($("#incall-keypad"), sendDtmfKey);

  $("#btn-conference").addEventListener("click", async () => {
    try {
      await phone.startConference();
      toast("Conférence : vous êtes trois en ligne");
    } catch (e) {
      toast((e as Error).message);
    }
  });
}
