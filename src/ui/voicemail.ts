import { phone, settings } from "../app/state";
import { contactName } from "../data/contacts";
import { isEnabled } from "../modules/features";
import {
  deleteVoicemail,
  listVoicemail,
  markVoicemailRead,
  vmAvailable,
  voicemailAudio,
  type VmMessage,
} from "../services/voicemail";
import { startCall } from "./dialer";
import { $, el, sheet, toast } from "./dom";
import { fmtDuration, fmtWhen } from "./format";

async function voicemailSheet() {
  const body = el("div", "vm-sheet");
  const status = el("p", "muted small", "Chargement des messages…");
  const list = el("ul", "list vm-list");
  const player = el("audio", "rec-player");
  player.controls = true;
  player.hidden = true;
  const dial = el("button", "secondary wide", `Appeler la messagerie (${settings.voicemailNumber || "*97"})`);
  dial.type = "button";
  dial.addEventListener("click", () => {
    $<HTMLButtonElement>("#sheet-ok").click();
    void startCall(settings.voicemailNumber || "*97");
  });
  body.append(status, player, list, dial);
  let currentUrl = "";
  let playingId = "";

  const render = (msgs: VmMessage[]) => {
    status.textContent = msgs.length ? "" : "Aucun message.";
    status.hidden = !!msgs.length;
    list.replaceChildren(
      ...msgs.map((m) => {
        const li = el("li", `item vm-item${m.isNew ? " new" : ""}`);
        const dot = el("span", "vm-dot");
        const who = el("div", "who");
        const nm = el("strong", undefined, contactName(m.number) || m.name || m.number || "Inconnu");
        nm.dataset.noI18n = "";
        who.append(
          nm,
          el(
            "small",
            undefined,
            `${m.date ? fmtWhen(m.date) : ""} · ${fmtDuration(m.duration)}${m.isNew ? " · Nouveau" : ""}`,
          ),
        );
        const play = el("button", "rec-btn");
        play.type = "button";
        play.title = "Écouter";
        play.innerHTML = `<svg viewBox="0 0 24 24"><path class="fill" d="M8 5v14l11-7z"/></svg>`;
        const back = el("button", "rec-btn");
        back.type = "button";
        back.title = "Rappeler";
        back.innerHTML = `<svg viewBox="0 0 24 24"><path d="M6.6 10.8a15.1 15.1 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.25 11.4 11.4 0 0 0 3.6.57 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.45.57 3.57a1 1 0 0 1-.25 1z"/></svg>`;
        const del = el("button", "rec-btn danger");
        del.type = "button";
        del.title = "Supprimer";
        del.innerHTML = `<svg viewBox="0 0 24 24"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>`;
        play.addEventListener("click", async () => {
          if (!m.playable) return toast("Format du message non lisible : demande le format wav sur le PBX");
          try {
            const blob = await voicemailAudio(settings, m);
            if (currentUrl) URL.revokeObjectURL(currentUrl);
            currentUrl = URL.createObjectURL(blob);
            player.src = currentUrl;
            player.hidden = false;
            playingId = m.id;
            void player.play().catch(() => {});
            if (m.isNew) {
              const updated = await markVoicemailRead(settings, m);
              msgs = msgs.map((x) => (x.id === m.id ? updated : x));
              playingId = updated.id;
              render(msgs);
            }
          } catch (e) {
            toast((e as Error).message);
          }
        });
        back.addEventListener("click", () => {
          if (!m.number) return;
          $<HTMLButtonElement>("#sheet-ok").click();
          void startCall(m.number);
        });
        del.addEventListener("click", async () => {
          try {
            await deleteVoicemail(settings, m);
            if (playingId === m.id) {
              player.pause();
              player.hidden = true;
            }
            msgs = msgs.filter((x) => x.id !== m.id);
            render(msgs);
            toast("Message supprimé");
          } catch (e) {
            toast((e as Error).message);
          }
        });
        li.append(dot, who, play, back, del);
        return li;
      }),
    );
  };

  const shown = sheet({ title: "Messagerie vocale", body, ok: "Fermer", cancel: false });
  try {
    render(await listVoicemail(settings));
  } catch (e) {
    status.textContent = (e as Error).message;
  }
  await shown;
  player.pause();
  if (currentUrl) URL.revokeObjectURL(currentUrl);
}

export function initVoicemail() {
  phone.onMwi = (m) => {
    const b = $("#vm-badge");
    b.hidden = !m.waiting;
    b.textContent = m.newMessages > 0 ? String(m.newMessages) : "";
    $("#vm-btn").title = m.waiting
      ? `Messagerie vocale : ${m.newMessages} nouveau${m.newMessages > 1 ? "x" : ""} message${m.newMessages > 1 ? "s" : ""}`
      : "Messagerie vocale";
    $("#vm-btn").classList.toggle("has-messages", m.waiting);
  };

  // Messagerie vocale : le bouton reste toujours là et peut toujours composer la messagerie
  // (*97, relève du PBX). La messagerie visuelle (liste et écoute dans l'app) demande en plus le
  // droit « voicemail » du serveur pour un Compte géré, et une passerelle configurée.
  $("#vm-btn").addEventListener("click", () => {
    if (isEnabled("voicemail") && vmAvailable(settings)) void voicemailSheet();
    else void startCall(settings.voicemailNumber || "*97");
  });
}
