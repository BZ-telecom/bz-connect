import { connect } from "../../app/connection";
import { applyRingPrefs, myName, phone, profile, setProfile, settings } from "../../app/state";
import { paintAvatar, photoFromFile, saveProfile, type Profile } from "../../data/profile";
import { RINGTONES, previewRingtone, stopTones, unlockAudio } from "../../services/tones";
import { $, el, toast } from "../dom";
import { renderIdentity } from "../identity";
import { renderAccount } from "./account-card";

let draftPhoto = ""; // photo choisie, pas encore enregistrée

let draftRingtone = profile.ringtone;

function renderRingtoneList() {
  const box = $("#pf-ringtones");
  box.replaceChildren(
    ...RINGTONES.map((r) => {
      const row = el("div", "ringtone");
      row.classList.toggle("selected", r.id === draftRingtone);
      row.setAttribute("role", "radio");
      row.setAttribute("aria-checked", String(r.id === draftRingtone));
      row.tabIndex = 0;
      const text = el("div", "ringtone-text");
      text.append(el("strong", undefined, r.label), el("small", undefined, r.description));
      const play = el("button", "ringtone-play", "▶");
      play.type = "button";
      play.title = `Écouter « ${r.label} »`;
      play.addEventListener("click", (e) => {
        e.stopPropagation();
        unlockAudio();
        previewRingtone(r.id, Number($<HTMLInputElement>("#pf-volume").value) / 100);
      });
      const select = () => {
        draftRingtone = r.id;
        renderRingtoneList();
        unlockAudio();
        previewRingtone(r.id, Number($<HTMLInputElement>("#pf-volume").value) / 100);
      };
      row.addEventListener("click", select);
      row.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          select();
        }
      });
      row.append(el("span", "radio-dot"), text, play);
      return row;
    }),
  );
}

export function fillProfileForm() {
  draftPhoto = profile.photo;
  draftRingtone = profile.ringtone;
  const nameInput = $<HTMLInputElement>("#pf-name");
  nameInput.value = profile.name;
  nameInput.placeholder = settings.displayName || "Ton nom";
  $<HTMLInputElement>("#pf-volume").value = String(profile.volume);
  $("#pf-volume-val").textContent = `${profile.volume} %`;
  $<HTMLInputElement>("#pf-vibrate").checked = profile.vibrate;
  renderProfilePhoto();
  renderRingtoneList();
}

function renderProfilePhoto() {
  const name = $<HTMLInputElement>("#pf-name").value.trim() || settings.displayName;
  paintAvatar($("#pf-avatar"), name, draftPhoto);
  $("#pf-photo-remove").hidden = !draftPhoto;
}

function openProfile() {
  fillProfileForm();
  $("#profile-modal").hidden = false;
  $(".profile-sheet").scrollTop = 0;
}

function closeProfile() {
  $("#profile-modal").hidden = true;
  stopTones();
}

export function initProfile() {
  // « Profil et sonneries » s'ouvre dans sa propre fenêtre, par-dessus l'écran en cours
  {
    const panel = $("#panel-profile");
    panel.classList.remove("panel");
    $(".profile-sheet").append(panel);
  }

  $("#profile-close").addEventListener("click", closeProfile);

  $("#profile-modal").addEventListener("click", (e) => {
    if (e.target === e.currentTarget) closeProfile();
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !$("#profile-modal").hidden) closeProfile();
  });

  $("#open-profile").addEventListener("click", openProfile);

  $("#acc-profile").addEventListener("click", openProfile);

  $("#pf-name").addEventListener("input", renderProfilePhoto);

  $("#pf-volume").addEventListener("input", () => {
    $("#pf-volume-val").textContent = `${$<HTMLInputElement>("#pf-volume").value} %`;
  });

  $("#pf-volume").addEventListener("change", () => {
    unlockAudio();
    previewRingtone(draftRingtone, Number($<HTMLInputElement>("#pf-volume").value) / 100);
  });

  $<HTMLInputElement>("#pf-photo").addEventListener("change", async (e) => {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    try {
      draftPhoto = await photoFromFile(file);
      renderProfilePhoto();
    } catch (err) {
      toast((err as Error).message);
    }
  });

  $("#pf-photo-remove").addEventListener("click", () => {
    draftPhoto = "";
    renderProfilePhoto();
  });

  $("#profile-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    stopTones();
    const before = myName();
    const next: Profile = {
      name: $<HTMLInputElement>("#pf-name").value.trim(),
      photo: draftPhoto,
      ringtone: draftRingtone,
      volume: Number($<HTMLInputElement>("#pf-volume").value),
      vibrate: $<HTMLInputElement>("#pf-vibrate").checked,
    };
    try {
      saveProfile(next);
    } catch (err) {
      toast((err as Error).message);
      return;
    }
    setProfile(next);
    applyRingPrefs();
    renderIdentity();
    renderAccount();
    closeProfile();
    // Nouveau nom : on se réenregistre pour que les prochains appels l'affichent
    if (myName() !== before && phone.regState === "registered" && !phone.call) {
      await connect();
      toast("Profil enregistré — nouveau nom appliqué");
    } else {
      toast("Profil enregistré");
    }
  });
}
