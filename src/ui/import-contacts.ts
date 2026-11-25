import { importContacts } from "../data/contacts";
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

export function initContactImport() {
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
