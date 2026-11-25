// Personnalisation propre à l'appareil : nom affiché, photo de profil, sonnerie.
// Indépendante du compte SIP : elle est conservée quand on change de compte ou quand le
// compte est géré (verrouillé) par le fournisseur.

import { DEFAULT_RINGTONE } from "../services/tones";

export interface Profile {
  name: string; // vide = nom du compte SIP
  photo: string; // data URL JPEG 256×256, vide = initiales
  ringtone: string;
  volume: number; // 0 … 100
  vibrate: boolean;
}

const KEY = "pbxphone.profile";

export const defaultProfile = (): Profile => ({
  name: "",
  photo: "",
  ringtone: DEFAULT_RINGTONE,
  volume: 80,
  vibrate: true,
});

export function loadProfile(): Profile {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? { ...defaultProfile(), ...(JSON.parse(raw) as Partial<Profile>) } : defaultProfile();
  } catch {
    return defaultProfile();
  }
}

export function saveProfile(p: Profile) {
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    throw new Error("Impossible d'enregistrer le profil (stockage plein ?)");
  }
}

/**
 * Recadre une image au centre en carré et la réduit à 256×256 px (JPEG, ~20 Ko) :
 * une photo de téléphone de plusieurs Mo devient assez légère pour être stockée sur l'appareil.
 */
export async function photoFromFile(file: File, size = 256): Promise<string> {
  if (!file.type.startsWith("image/")) throw new Error("Choisis une image (JPEG, PNG, HEIC…)");
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(file);
  } catch {
    throw new Error("Format d'image non pris en charge par ce navigateur");
  }
  const side = Math.min(bmp.width, bmp.height);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const c = canvas.getContext("2d")!;
  c.imageSmoothingQuality = "high";
  c.drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, size, size);
  bmp.close();
  return canvas.toDataURL("image/jpeg", 0.85);
}

/** Initiales à afficher quand il n'y a pas de photo. */
export function initialsOf(s: string) {
  const parts = s.split(/\s+/).filter(Boolean);
  if (parts.length >= 2 && /[a-z]/i.test(s)) return (parts[0][0] + parts[1][0]).toUpperCase();
  return /[a-z]/i.test(s) ? s.slice(0, 2).toUpperCase() : "#";
}

/** Remplit un avatar : photo si disponible, sinon initiales. */
export function paintAvatar(el: HTMLElement, name: string, photo: string) {
  if (photo) {
    el.style.backgroundImage = `url("${photo}")`;
    el.classList.add("has-photo");
    el.textContent = "";
  } else {
    el.style.backgroundImage = "";
    el.classList.remove("has-photo");
    el.textContent = name ? initialsOf(name) : "#";
  }
}
