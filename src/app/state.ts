import { loadProfile, type Profile } from "../data/profile";
import { emptySettings, loadSettings, type Settings } from "../data/settings";
import { setRingtonePrefs } from "../services/tones";
import { Phone } from "../sip/phone";

// État partagé entre les écrans. Les modules lisent ces variables directement
// et passent par les fonctions set* pour les modifier.

/** Compte SIP actif */
export let settings: Settings = loadSettings() ?? emptySettings();

/** Nom, photo et sonnerie (propres à l'appareil) */
export let profile: Profile = loadProfile();

/** Vrai pendant l'ajout d'un compte, faux quand on modifie le compte actif */
export let addingAccount = false;

export const phone = new Phone(document.getElementById("remote-audio") as HTMLAudioElement);
phone.dnd = settings.dnd;

export function setSettings(value: Settings) {
  settings = value;
}

export function setProfile(value: Profile) {
  profile = value;
}

export function setAddingAccount(value: boolean) {
  addingAccount = value;
}

export function applyRingPrefs() {
  setRingtonePrefs({ ringtone: profile.ringtone, volume: profile.volume / 100, vibrate: profile.vibrate });
}
applyRingPrefs();

/** Nom présenté aux correspondants : celui du profil, sinon celui du compte. */
export const myName = () => profile.name.trim() || settings.displayName;
