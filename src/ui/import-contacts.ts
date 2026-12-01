import { allContacts, importContacts, type Contact } from "../data/contacts";
import { isNative } from "../platform/runtime";
import { parseContactsFile, phonePickerSupported, pickFromPhone } from "../services/importer";
import { afterContactsChanged } from "./contacts";
import { $, el, sheet, toast } from "./dom";
import { showView } from "./navigation";

async function readTextSmart(file: File) {
  const buf = await file.arrayBuffer();
  const utf8 = new TextDecoder("utf-8").decode(buf);
  // Fichiers Outlook / Excel en Windows-1252 : caractères accentués illisibles en UTF-8
  return utf8.includes("�") ? new TextDecoder("windows-1252").decode(buf) : utf8;
}

function finishImport(items: { name: string; number: string }[]) {
  if (!items.length) return toast("Aucun contact avec un numéro dans ce fichier");
  const r = importContacts(items);
  afterContactsChanged();
  showView("contacts");
  toast(
    r.skipped ? `${r.added} contact(s) importé(s) · ${r.skipped} déjà présent(s)` : `${r.added} contact(s) importé(s)`,
    5000,
  );
}

// ------------------------------------------------------------------ export

const vcfEsc = (v: string) => v.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/([,;])/g, "\\$1");

/** vCard 3.0 : lisible par iPhone, Android, Outlook et Google Contacts */
function toVcf(list: Contact[]): string {
  return list
    .map((c) =>
      [
        "BEGIN:VCARD",
        "VERSION:3.0",
        `FN:${vcfEsc(c.name || c.number)}`,
        `N:${vcfEsc(c.name || c.number)};;;;`,
        `TEL;TYPE=${/^\d{2,6}$/.test(c.number) ? "WORK" : "VOICE"}:${c.number}`,
        "END:VCARD",
      ].join("\r\n"),
    )
    .join("\r\n");
}

const csvCell = (v: string) => (/[",;\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

/** CSV pour Excel / Google Sheets (UTF-8 avec BOM : accents lisibles dans Excel) */
function toCsv(list: Contact[]): string {
  const rows = [["Nom", "Numéro", "Voyant BLF", "Source"], ...list.map((c) => [c.name, c.number, c.blf ? "oui" : "non", c.source === "pbx" ? "Annuaire" : "Personnel"])];
  return "\ufeff" + rows.map((r) => r.map(csvCell).join(",")).join("\r\n");
}

function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/** Téléphone (app native) : partage du fichier si possible, sinon copie dans le presse-papiers */
async function shareOrCopy(name: string, text: string, type: string): Promise<string> {
  const file = new File([text], name, { type });
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
  if (nav.share && nav.canShare?.({ files: [file] })) {
    await nav.share({ files: [file], title: name });
    return "Contacts partagés";
  }
  await navigator.clipboard.writeText(text);
  return "Contacts copiés — colle-les dans un courriel ou un fichier";
}

async function exportContacts() {
  const all = allContacts();
  const mine = all.filter((c) => c.source === "local");
  if (!all.length) return toast("Aucun contact à exporter");
  const body = el("div");
  body.append(el("p", "muted small", "vCard (.vcf) : à importer dans un téléphone, Outlook ou Google Contacts. CSV : à ouvrir dans Excel."));
  const fmt = el("select") as HTMLSelectElement;
  fmt.append(new Option("vCard (.vcf)", "vcf"), new Option("CSV (Excel)", "csv"));
  const fmtLab = el("label", undefined, "Format");
  fmtLab.append(fmt);
  body.append(fmtLab);
  let withDir: HTMLInputElement | undefined;
  if (all.length > mine.length) {
    const lab = el("label", "check");
    withDir = el("input");
    withDir.type = "checkbox";
    lab.append(withDir, document.createTextNode(` Inclure l'annuaire de l'entreprise (${all.length - mine.length})`));
    body.append(lab);
  }
  const ok = await sheet({ title: "Exporter les contacts", body, ok: "Exporter" });
  if (!ok) return;
  const list = withDir?.checked ? all : mine;
  if (!list.length) return toast("Aucun contact personnel : coche « Inclure l'annuaire »");
  const d = new Date();
  const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
  const csv = fmt.value === "csv";
  const name = `BZ-Connect-contacts-${stamp}.${csv ? "csv" : "vcf"}`;
  const text = csv ? toCsv(list) : toVcf(list);
  const type = csv ? "text/csv;charset=utf-8" : "text/vcard;charset=utf-8";
  try {
    if (isNative) toast(await shareOrCopy(name, text, type), 5000);
    else {
      download(name, text, type);
      toast(`${list.length} contact(s) exporté(s) : ${name}`, 5000);
    }
  } catch {
    toast("Export annulé");
  }
}

export function initContactImport() {
  $("#export-contacts").addEventListener("click", () => void exportContacts());
  $("#import-contacts").addEventListener("click", async () => {
    const body = el("div");
    body.append(
      el(
        "p",
        "muted small",
        "Fichier vCard (.vcf) exporté d'un iPhone, d'Android, d'Outlook ou de Google Contacts, ou fichier CSV (Google, Outlook, Excel : colonnes nom et numéro).",
      ),
    );
    const lab = el("label", "secondary file-btn", "Choisir un fichier…");
    const input = el("input");
    input.type = "file";
    input.accept = ".vcf,.vcard,.csv,text/vcard,text/x-vcard,text/csv";
    input.hidden = true;
    lab.append(input);
    body.append(lab);
    let items: { name: string; number: string }[] | undefined;
    input.addEventListener("change", async () => {
      const f = input.files?.[0];
      if (!f) return;
      try {
        items = parseContactsFile(f.name, await readTextSmart(f));
        $<HTMLButtonElement>("#sheet-ok").click();
      } catch {
        toast("Fichier illisible");
      }
    });
    if (phonePickerSupported()) {
      const b = el("button", "secondary wide", "Choisir dans les contacts du téléphone");
      b.type = "button";
      b.addEventListener("click", async () => {
        try {
          items = await pickFromPhone();
          $<HTMLButtonElement>("#sheet-ok").click();
        } catch {
          /* annulé */
        }
      });
      body.append(b);
    }
    const ok = await sheet({ title: "Importer des contacts", body, ok: "Fermer", cancel: false });
    if (ok && items) finishImport(items);
  });
}
