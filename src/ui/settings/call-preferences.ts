import { phone, setSettings, settings } from "../../app/state";
import { isComplete, saveCallPreferences } from "../../data/settings";
import { isEnabled, onFeaturesChange } from "../../modules/features";
import { allBlfTargets, renderKeysParking } from "../parking";
import { $, toast } from "../dom";

const list = () => $<HTMLElement>("#parking-slot-list");
let activePanel = "choices";

function addSlot(value = "") {
  const row = document.createElement("div");
  row.className = "parking-slot-row";
  const label = document.createElement("label");
  label.textContent = `Garde ${list().children.length + 1}`;
  const input = document.createElement("input");
  input.type = "text";
  input.inputMode = "numeric";
  input.pattern = "[0-9]{1,8}";
  input.required = true;
  input.maxLength = 8;
  input.value = value;
  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "secondary";
  remove.textContent = "Retirer";
  remove.setAttribute("aria-label", `Retirer la garde ${value || list().children.length + 1}`);
  remove.addEventListener("click", () => {
    row.remove();
    list().querySelectorAll("label").forEach((item, index) => { item.firstChild!.textContent = `Garde ${index + 1}`; });
  });
  label.append(input);
  row.append(label, remove);
  list().append(row);
}

function currentSlots(): string[] {
  const result: string[] = [];
  for (const part of (settings.parkSlots ?? "71-72").split(/[,\s]+/)) {
    const range = part.match(/^(\d+)-(\d+)$/);
    if (range) for (let n = Number(range[1]); n <= Number(range[2]) && result.length < 30; n++) result.push(String(n));
    else if (/^\d+$/.test(part)) result.push(part);
  }
  return result;
}

export function renderCallPreferences(panel = activePanel) {
  activePanel = panel;
  const has = isComplete(settings) && !settings.managedApi;
  const parking = has && isEnabled("parking");
  const voicemail = has && isEnabled("voicemail");
  // Carte « Gardes et boîte vocale » retirée de l'affichage (demande du 4 décembre).
  // Les valeurs enregistrées restent utilisées ; le code est gardé pour la réactiver au besoin.
  $<HTMLFormElement>("#call-preferences").hidden = true;
  $("#parking-preferences").hidden = !parking;
  $("#voicemail-preferences").hidden = !voicemail;
  $<HTMLInputElement>("#voicemail-preference").required = voicemail;
  list().replaceChildren();
  if (parking) currentSlots().forEach((slot) => addSlot(slot));
  $<HTMLInputElement>("#voicemail-preference").value = settings.voicemailNumber || "*97";
}

export function initCallPreferences() {
  renderCallPreferences();
  onFeaturesChange(() => {
    renderCallPreferences();
    phone.setBlfTargets(allBlfTargets());
  });
  $("#add-parking-slot").addEventListener("click", () => addSlot());
  $<HTMLFormElement>("#call-preferences").addEventListener("submit", (event) => {
    event.preventDefault();
    if (!isComplete(settings) || settings.managedApi) return;
    const parking = isEnabled("parking");
    const voicemail = isEnabled("voicemail");
    if (!parking && !voicemail) return;
    const slots = parking ? [...list().querySelectorAll<HTMLInputElement>("input")].map((input) => input.value.trim()) : undefined;
    try {
      const voicemailNumber = voicemail ? $<HTMLInputElement>("#voicemail-preference").value.trim() : undefined;
      saveCallPreferences({ ...(slots === undefined ? {} : { parkSlots: slots }), ...(voicemailNumber === undefined ? {} : { voicemailNumber }) });
      setSettings({ ...settings, ...(slots === undefined ? {} : { parkSlots: slots.join(",") }), ...(voicemailNumber === undefined ? {} : { voicemailNumber }) });
      if (parking) {
        phone.setBlfTargets(allBlfTargets());
        renderKeysParking();
      }
      toast("Préférences enregistrées");
    } catch (error) { toast((error as Error).message); }
  });
}
