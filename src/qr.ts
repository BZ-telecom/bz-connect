// Lecture et génération de codes QR.
// Lecture : caméra via getUserMedia (fonctionne aussi dans la WebView Capacitor), décodage par
// l'API native BarcodeDetector quand elle existe (Chrome, Android), sinon par jsQR (Safari/iOS…).
// Génération : bibliothèque « qrcode ». Les deux sont chargées à la demande.

interface DetectedBarcode {
  rawValue: string;
}
interface BarcodeDetectorLike {
  detect(source: CanvasImageSource): Promise<DetectedBarcode[]>;
}
type BarcodeDetectorCtor = {
  new (opts: { formats: string[] }): BarcodeDetectorLike;
  getSupportedFormats?: () => Promise<string[]>;
};

async function nativeDetector(): Promise<BarcodeDetectorLike | undefined> {
  const Ctor = (window as unknown as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector;
  if (!Ctor) return undefined;
  try {
    const formats = (await Ctor.getSupportedFormats?.()) ?? ["qr_code"];
    return formats.includes("qr_code") ? new Ctor({ formats: ["qr_code"] }) : undefined;
  } catch {
    return undefined;
  }
}

/** Retourne une fonction qui tente de lire un QR dans une image (vidéo, bitmap…). */
async function makeDecoder(): Promise<(src: CanvasImageSource, w: number, h: number) => Promise<string | undefined>> {
  const native = await nativeDetector();
  if (native) {
    return async (src) => (await native.detect(src))[0]?.rawValue || undefined;
  }
  const { default: jsQR } = await import("jsqr");
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  return async (src, w, h) => {
    // Réduit l'image pour garder un décodage rapide sur mobile
    const scale = Math.min(1, 640 / Math.max(w, h));
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    ctx.drawImage(src, 0, 0, canvas.width, canvas.height);
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    return jsQR(img.data, img.width, img.height, { inversionAttempts: "attemptBoth" })?.data || undefined;
  };
}

/** Ouvre la caméra arrière dans `video` et résout avec le texte du premier QR code lu. */
export async function scanWithCamera(video: HTMLVideoElement, signal: AbortSignal): Promise<string> {
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 } },
      audio: false,
    });
  } catch {
    throw new Error("Accès à la caméra refusé ou aucune caméra disponible");
  }
  try {
    video.srcObject = stream;
    video.setAttribute("playsinline", "");
    video.muted = true;
    await video.play();
    const decode = await makeDecoder();
    while (!signal.aborted) {
      if (video.readyState >= 2 && video.videoWidth) {
        const text = await decode(video, video.videoWidth, video.videoHeight).catch(() => undefined);
        if (text) return text;
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    throw new DOMException("Scan annulé", "AbortError");
  } finally {
    stream.getTracks().forEach((t) => t.stop());
    video.srcObject = null;
  }
}

/** Lit un QR code dans une image choisie par l'utilisateur (capture d'écran, photo, PDF exporté…). */
export async function scanImageFile(file: File): Promise<string> {
  const bmp = await createImageBitmap(file);
  try {
    const text = await (await makeDecoder())(bmp, bmp.width, bmp.height);
    if (!text) throw new Error("Aucun code QR trouvé dans cette image");
    return text;
  } finally {
    bmp.close();
  }
}

/** Image (data URL) du code QR pour `text`. */
export async function qrDataUrl(text: string): Promise<string> {
  const { default: QRCode } = await import("qrcode");
  return QRCode.toDataURL(text, {
    errorCorrectionLevel: "M",
    margin: 2,
    width: 320,
    color: { dark: "#0a0a0a", light: "#ffffff" },
  });
}
