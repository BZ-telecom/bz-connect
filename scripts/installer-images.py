"""Images de la fenêtre d'installation Windows (build/installer/*.bmp).

Une image par thème (clair, sombre), langue (fr, en) et échelle d'affichage
(100, 125, 150, 200 %). La barre de progression est dessinée par Windows
par-dessus l'image : sa position est fixée dans build/installer.nsh.

    python scripts/installer-images.py

Nécessite Pillow et la police Inter (SemiBold).
"""

from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
LOGO = ROOT / "public" / "icons" / "bz-orange.png"
OUT = ROOT / "build" / "installer"
FONT_CANDIDATES = [
    "/usr/share/fonts/opentype/inter/Inter-SemiBold.otf",
    "C:/Windows/Fonts/Inter-SemiBold.otf",
    "C:/Windows/Fonts/seguisb.ttf",
]

# Dimensions à 100 % (doivent correspondre à build/installer.nsh)
WIDTH, HEIGHT = 420, 128
LOGO_X, LOGO_H = 40, 64
TEXT_X, TEXT_Y, TEXT_SIZE = 180, 40, 15

THEMES = {
    "light": {"bg": (255, 255, 255), "text": (26, 26, 26)},
    "dark": {"bg": (32, 32, 32), "text": (242, 242, 242)},
}
TEXTS = {"fr": "Installation de BZ Connect…", "en": "Installing BZ Connect…"}
SCALES = [100, 125, 150, 200]


def font_path():
    for path in FONT_CANDIDATES:
        if Path(path).exists():
            return path
    raise SystemExit("Police Inter SemiBold introuvable")


def logo_for(theme):
    """Logo bz-orange ; en thème sombre, les parties grises sont éclaircies."""
    logo = LOGO_SOURCE.copy()
    if theme == "dark":
        pixels = logo.load()
        for y in range(logo.height):
            for x in range(logo.width):
                r, g, b, a = pixels[x, y]
                if a and max(r, g, b) - min(r, g, b) < 40:  # gris
                    pixels[x, y] = (215, 215, 218, a)
    return logo


def render(theme, lang, scale):
    k = scale / 100
    colors = THEMES[theme]
    img = Image.new("RGB", (round(WIDTH * k), round(HEIGHT * k)), colors["bg"])

    logo = logo_for(theme)
    h = round(LOGO_H * k)
    w = round(logo.width * h / logo.height)
    logo = logo.resize((w, h), Image.LANCZOS)
    img.paste(logo, (round(LOGO_X * k), (img.height - h) // 2), logo)

    draw = ImageDraw.Draw(img)
    font = ImageFont.truetype(font_path(), round(TEXT_SIZE * k))
    draw.text((round(TEXT_X * k), round(TEXT_Y * k)), TEXTS[lang], font=font, fill=colors["text"])
    return img


LOGO_SOURCE = Image.open(LOGO).convert("RGBA")

if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    for theme in THEMES:
        for lang in TEXTS:
            for scale in SCALES:
                render(theme, lang, scale).save(OUT / f"install-{theme}-{lang}-{scale}.bmp")
    print(f"{len(THEMES) * len(TEXTS) * len(SCALES)} images dans {OUT}")
