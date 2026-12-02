// Import de contacts : fichiers vCard (.vcf : iPhone, Android, Outlook, Google) et CSV
// (Google Contacts, Outlook / Microsoft 365, ou un tableau « nom, numéro »).
// Sur Android (Chrome / PWA), le sélecteur de contacts du téléphone est aussi proposé.

export interface ImportedContact {
  name: string;
  number: string;
}

/** Décode les « quoted-printable » des vieux vCard (Outlook, Android 2.x). */
function qp(s: string) {
  try {
    const bytes = s.replace(/=\r?\n/g, "").replace(/=([0-9A-F]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
    return decodeURIComponent(escape(bytes));
  } catch {
    return s;
  }
}

const unescapeV = (s: string) =>
  s
    .replace(/\\n/gi, " ")
    .replace(/\\([,;\\])/g, "$1")
    .trim();

export function parseVcf(text: string): ImportedContact[] {
  const out: ImportedContact[] = [];
  // Lignes repliées (RFC 6350 : une ligne qui commence par un espace continue la précédente)
  const lines = text.replace(/\r?\n[ \t]/g, "").split(/\r?\n/);
  let name = "";
  let nParts = "";
  let phones: { n: string; type: string }[] = [];
  for (const raw of lines) {
    const i = raw.indexOf(":");
    if (i < 0) continue;
    const head = raw.slice(0, i);
    let value = raw.slice(i + 1);
    const key = head
      .split(";")[0]
      .replace(/^item\d+\./i, "")
      .toUpperCase();
    if (/ENCODING=QUOTED-PRINTABLE/i.test(head)) value = qp(value);
    if (key === "BEGIN") {
      name = nParts = "";
      phones = [];
    } else if (key === "FN") name = unescapeV(value);
    else if (key === "N") {
      const [last = "", first = ""] = value.split(";").map(unescapeV);
      nParts = `${first} ${last}`.trim();
    } else if (key === "TEL") {
      const n = value.replace(/^tel:/i, "").trim();
      const type = (head.match(/TYPE=([^;:]+)/i)?.[1] ?? "").toLowerCase();
      if (n) phones.push({ n, type });
    } else if (key === "END") {
      const who = name || nParts;
      phones.forEach((p) =>
        out.push({ name: phones.length > 1 ? `${who || p.n} (${typeLabel(p.type)})` : who || p.n, number: p.n }),
      );
    }
  }
  return out;
}

function typeLabel(t: string) {
  if (/cell|mobile|iphone/.test(t)) return "cellulaire";
  if (/work/.test(t)) return "travail";
  if (/home/.test(t)) return "maison";
  if (/fax/.test(t)) return "télécopieur";
  return t.split(",")[0] || "autre";
}

/** Découpe une ligne CSV (guillemets, virgules ou points-virgules). */
function csvRows(text: string): string[][] {
  const sep =
    (text.split(/\r?\n/)[0].match(/;/g)?.length ?? 0) > (text.split(/\r?\n/)[0].match(/,/g)?.length ?? 0) ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = "";
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') q = false;
      else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === sep) {
      row.push(cur);
      cur = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cur);
      rows.push(row);
      row = [];
      cur = "";
    } else cur += ch;
  }
  if (cur || row.length) {
    row.push(cur);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim()));
}

export function parseCsv(text: string): ImportedContact[] {
  const rows = csvRows(text.replace(/^\uFEFF/, ""));
  if (rows.length < 2) return [];
  const head = rows[0].map((h) => h.trim().toLowerCase());
  const col = (...names: RegExp[]) => head.findIndex((h) => names.some((n) => n.test(h)));
  const iName = col(/^name$/, /^nom$/, /^display name$/, /^full name$/, /^nom complet$/);
  const iFirst = col(/^given name$/, /^first name$/, /^prénom$/);
  const iLast = col(/^family name$/, /^last name$/, /^nom de famille$/);
  const iOrg = col(/^organization( 1 -)? name$/, /^company$/, /^société$/, /^entreprise$/);
  // Toutes les colonnes de numéros (Google : « Phone 1 - Value », Outlook : « Mobile Phone »…)
  const phoneCols = head
    .map((h, i) => ({ h, i }))
    .filter(
      ({ h }) =>
        /phone.*value|phone$|téléphone|telephone|^number$|^numéro$|^mobile|^tel$|cellulaire/.test(h) &&
        !/type|label/.test(h),
    );
  const out: ImportedContact[] = [];
  for (const r of rows.slice(1)) {
    const name =
      (iName >= 0 && r[iName]?.trim()) ||
      [iFirst >= 0 ? r[iFirst] : "", iLast >= 0 ? r[iLast] : ""].join(" ").trim() ||
      (iOrg >= 0 ? r[iOrg]?.trim() : "") ||
      "";
    const numbers = phoneCols
      .flatMap(({ i }) => (r[i] ?? "").split(/\s*:::\s*/)) // Google sépare plusieurs numéros par « ::: »
      .map((n) => n.trim())
      .filter(Boolean);
    const uniq = [...new Set(numbers)];
    uniq.forEach((n, k) => out.push({ name: uniq.length > 1 ? `${name || n} (${k + 1})` : name || n, number: n }));
  }
  return out;
}

export function parseContactsFile(name: string, text: string): ImportedContact[] {
  if (/\.vcf$|\.vcard$/i.test(name) || /BEGIN:VCARD/i.test(text)) return parseVcf(text);
  return parseCsv(text);
}

// ---------------------------------------------------------------- sélecteur du téléphone

interface ContactsManager {
  select(props: string[], opts: { multiple: boolean }): Promise<{ name?: string[]; tel?: string[] }[]>;
}

export const phonePickerSupported = () => "contacts" in navigator && "ContactsManager" in window;

export async function pickFromPhone(): Promise<ImportedContact[]> {
  const mgr = (navigator as unknown as { contacts: ContactsManager }).contacts;
  const picked = await mgr.select(["name", "tel"], { multiple: true });
  return picked.flatMap((c) => {
    const tels = [...new Set(c.tel ?? [])];
    const name = c.name?.[0] ?? "";
    return tels.map((n, k) => ({ name: tels.length > 1 ? `${name || n} (${k + 1})` : name || n, number: n }));
  });
}
