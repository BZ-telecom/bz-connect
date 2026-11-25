import { contactName } from "../data/contacts";
import { locale } from "../i18n/index";
import type { CallInfo } from "../sip/phone";

export function initials(c: CallInfo) {
  const base = displayName(c);
  const parts = base.split(/\s+/).filter(Boolean);
  if (parts.length >= 2 && /[a-z]/i.test(base)) return (parts[0][0] + parts[1][0]).toUpperCase();
  return /[a-z]/i.test(base) ? base.slice(0, 2).toUpperCase() : "#";
}

/** Nom affiché : contact enregistré, sinon nom envoyé par le PBX, sinon numéro */
export function displayName(c: { remote: string; remoteName?: string }) {
  return contactName(c.remote) || c.remoteName || c.remote;
}

export function fmtDuration(sec: number) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  const h = Math.floor(m / 60);
  return h
    ? `${h}:${String(m % 60).padStart(2, "0")}:${String(s).padStart(2, "0")}`
    : `${m}:${String(s).padStart(2, "0")}`;
}

const elapsed = (c: CallInfo) => (c.startedAt ? fmtDuration(Math.floor((Date.now() - c.startedAt) / 1000)) : "");

export function statusText(c: CallInfo) {
  if (c.direction === "in" && c.state === "ringing") return "Appel entrant…";
  if (c.state === "early") return "Ça sonne…";
  if (c.state === "dialing") return "Appel en cours…";
  return (c.held ? "En attente · " : "") + elapsed(c);
}

export function fmtWhen(ts: number) {
  const d = new Date(ts);
  const today = new Date();
  const sameDay = d.toDateString() === today.toDateString();
  return sameDay
    ? d.toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleDateString(locale(), { day: "numeric", month: "short" });
}
