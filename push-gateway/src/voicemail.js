// Messagerie vocale visuelle : lit les boîtes vocales d'Asterisk (stockage fichier, le défaut de
// FreePBX et d'Asterisk) dans /var/spool/asterisk/voicemail/<contexte>/<boîte>/{INBOX,Old}/.
// Chaque message = msgNNNN.txt (infos) + msgNNNN.wav (son).
//
// Aucune commande Asterisk n'est lancée : pour que le voyant des téléphones se mette à jour
// après une écoute / suppression depuis l'app, Asterisk relit les boîtes avec
// « pollmailboxes=yes » dans voicemail.conf (FreePBX : Paramètres → Voicemail Admin).

import fs from "node:fs";
import path from "node:path";

const FOLDERS = ["INBOX", "Old"];
const SAFE = /^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/; // pas de « .. » ni de chemin
const MSG = /^msg\d{4}$/;

/** Infos d'un message (fichier .txt au format ini d'Asterisk). */
function parseInfo(text) {
  const o = {};
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^([a-z_]+)=(.*)$/i);
    if (m) o[m[1].toLowerCase()] = m[2].trim();
  }
  // callerid="Jean Tremblay" <4185551234>  ou  4185551234
  const cid = o.callerid ?? "";
  const cm = cid.match(/^"?([^"<]*)"?\s*<([^>]*)>/);
  return {
    name: cm ? cm[1].trim() : "",
    number: cm ? cm[2].trim() : cid.replace(/"/g, "").trim(),
    date: o.origtime ? Number(o.origtime) * 1000 : 0,
    duration: Number(o.duration) || 0,
  };
}

export function createVoicemail({ spoolDir = "/var/spool/asterisk/voicemail", defaultContext = "default" } = {}) {
  /** Dossier d'une boîte ; refuse tout nom qui pourrait sortir du dossier des boîtes vocales. */
  function boxDir(mailbox, context) {
    const ctx = context || defaultContext;
    if (!SAFE.test(String(mailbox)) || !SAFE.test(String(ctx)) || String(ctx).includes("..")) throw Object.assign(new Error("boîte invalide"), { status: 400 });
    return path.join(spoolDir, ctx, String(mailbox));
  }

  function msgBase(mailbox, context, folder, msg) {
    if (!FOLDERS.includes(folder) || !MSG.test(msg)) throw Object.assign(new Error("message invalide"), { status: 400 });
    return path.join(boxDir(mailbox, context), folder, msg);
  }

  function list(mailbox, context) {
    const dir = boxDir(mailbox, context);
    const out = [];
    for (const folder of FOLDERS) {
      let files = [];
      try {
        files = fs.readdirSync(path.join(dir, folder));
      } catch {
        continue; // dossier absent : aucun message
      }
      for (const f of files) {
        const m = f.match(/^(msg\d{4})\.txt$/);
        if (!m) continue;
        try {
          const info = parseInfo(fs.readFileSync(path.join(dir, folder, f), "utf8"));
          const playable = files.includes(`${m[1]}.wav`);
          out.push({ id: `${folder}/${m[1]}`, folder, msg: m[1], isNew: folder === "INBOX", playable, ...info });
        } catch {
          /* message en cours d'écriture */
        }
      }
    }
    return out.sort((a, b) => b.date - a.date);
  }

  function audio(mailbox, context, folder, msg) {
    const file = `${msgBase(mailbox, context, folder, msg)}.wav`;
    if (!fs.existsSync(file))
      throw Object.assign(new Error("son introuvable ou format non lisible (utiliser le format wav dans voicemail.conf)"), { status: 404 });
    return { buffer: fs.readFileSync(file), type: "audio/wav" };
  }

  function filesOf(base) {
    const dir = path.dirname(base);
    const name = path.basename(base);
    return fs.readdirSync(dir).filter((f) => f.startsWith(`${name}.`));
  }

  /** Écouté : INBOX → Old (prochain numéro libre), comme le fait le téléphone. */
  function markRead(mailbox, context, msg) {
    const src = msgBase(mailbox, context, "INBOX", msg);
    const oldDir = path.join(boxDir(mailbox, context), "Old");
    fs.mkdirSync(oldDir, { recursive: true });
    const used = new Set(fs.readdirSync(oldDir).map((f) => f.slice(0, 7)));
    let n = 0;
    while (used.has(`msg${String(n).padStart(4, "0")}`)) n++;
    const dest = path.join(oldDir, `msg${String(n).padStart(4, "0")}`);
    for (const f of filesOf(src)) fs.renameSync(path.join(path.dirname(src), f), dest + f.slice(7));
    return `Old/${path.basename(dest)}`;
  }

  function remove(mailbox, context, folder, msg) {
    const base = msgBase(mailbox, context, folder, msg);
    const files = filesOf(base);
    if (!files.length) throw Object.assign(new Error("message introuvable"), { status: 404 });
    for (const f of files) fs.unlinkSync(path.join(path.dirname(base), f));
  }

  return { list, audio, markRead, remove };
}
