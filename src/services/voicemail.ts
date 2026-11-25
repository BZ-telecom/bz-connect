// Messagerie vocale visuelle : liste, écoute, suppression des messages, via la passerelle
// (push-gateway, routes /v1/voicemail) installée sur le serveur du PBX.

import type { Settings } from "../data/settings";

export interface VmMessage {
  id: string; // « INBOX/msg0000 »
  folder: "INBOX" | "Old";
  msg: string;
  isNew: boolean;
  playable: boolean;
  name: string;
  number: string;
  date: number;
  duration: number;
}

/** Disponible quand le compte a une passerelle (même jeton que le réveil par push). */
export const vmAvailable = (s: Settings) => !!(s.pushUrl && s.pushToken && s.username);

const headers = (s: Settings) => ({
  "x-bz-ext": s.username,
  "x-bz-domain": s.domain,
  "x-bz-auth": s.pushToken,
});

/** « 7001@default » → contexte de la boîte (sinon celui par défaut de la passerelle) */
function query(s: Settings) {
  const ctx = s.voicemailBox.includes("@") ? s.voicemailBox.split("@")[1].trim() : "";
  return ctx ? `?context=${encodeURIComponent(ctx)}` : "";
}

async function call(s: Settings, path: string, init: RequestInit = {}) {
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), 10_000);
  try {
    const res = await fetch(`${s.pushUrl}/v1/voicemail${path}${query(s)}`, {
      ...init,
      headers: headers(s),
      signal: ctrl.signal,
    });
    if (!res.ok) {
      let msg = `Erreur ${res.status}`;
      try {
        msg = ((await res.json()) as { error?: string }).error ?? msg;
      } catch {
        /* pas du JSON */
      }
      throw new Error(res.status === 404 && path === "" ? "Messagerie visuelle non disponible sur ce serveur" : msg);
    }
    return res;
  } catch (e) {
    if ((e as Error).name === "AbortError") throw new Error("Le serveur ne répond pas");
    throw e;
  } finally {
    window.clearTimeout(timer);
  }
}

export async function listVoicemail(s: Settings): Promise<VmMessage[]> {
  const r = await call(s, "");
  return ((await r.json()) as { messages: VmMessage[] }).messages;
}

export async function voicemailAudio(s: Settings, m: VmMessage): Promise<Blob> {
  return (await call(s, `/${m.folder}/${m.msg}/audio`)).blob();
}

/** Marque comme écouté : le message passe dans « Old » (nouvel identifiant renvoyé). */
export async function markVoicemailRead(s: Settings, m: VmMessage): Promise<VmMessage> {
  if (m.folder !== "INBOX") return m;
  const { id } = (await (await call(s, `/INBOX/${m.msg}/read`, { method: "POST" })).json()) as { id: string };
  const [folder, msg] = id.split("/");
  return { ...m, id, folder: folder as VmMessage["folder"], msg, isNew: false };
}

export async function deleteVoicemail(s: Settings, m: VmMessage) {
  await call(s, `/${m.folder}/${m.msg}`, { method: "DELETE" });
}
