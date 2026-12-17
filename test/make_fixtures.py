"""Génère les images de test du banc d'essai (test/fixtures.js).

- 8 photos réelles (picsum.photos, seeds fixes) si le réseau est disponible
- cas limites synthétiques : GIF animé, PNG transparente (coins), image minuscule,
  bannière large JPEG, grayscale, quasi blanc, quasi noir
- pour chaque image : couleur dominante de référence calculée par Pillow (median cut)
Usage : python test/make_fixtures.py
"""
import base64
import io
import json
import os
import urllib.request

from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
FIX = os.path.join(HERE, "fixtures")
os.makedirs(FIX, exist_ok=True)

SEEDS = ["discord", "avatar", "neon", "forest", "sunset", "cyber", "ocean", "cat"]


def reference_colors(img, n=4):
    """Couleurs dominantes (median cut de Pillow), triées par poids."""
    small = img.convert("RGBA").resize((96, 96))
    alpha = small.split()[3]
    rgb = small.convert("RGB").quantize(colors=n, method=Image.Quantize.MEDIANCUT)
    pal = rgb.getpalette()
    counts = sorted(rgb.getcolors(), reverse=True)
    out = []
    for count, idx in counts:
        r, g, b = pal[idx * 3: idx * 3 + 3]
        out.append({"rgb": [r, g, b], "hex": "#%02x%02x%02x" % (r, g, b), "weight": round(count / (96 * 96), 3)})
    return out, alpha.getextrema()


def encode(img, fmt, **kw):
    buf = io.BytesIO()
    img.save(buf, fmt, **kw)
    data = base64.b64encode(buf.getvalue()).decode()
    return buf.getvalue(), "data:image/%s;base64,%s" % ("jpeg" if fmt == "JPEG" else fmt.lower(), data)


def add(items, name, img, fmt, mime_note="", **kw):
    data, url = encode(img, fmt, **kw)
    with open(os.path.join(FIX, name), "wb") as f:
        f.write(data)
    ref, alpha = reference_colors(img)
    items.append({"name": name, "dataUrl": url, "ref": ref, "alpha": alpha, "note": mime_note,
                  "size": list(img.size), "frames": getattr(img, "n_frames", 1)})


def main():
    items = []

    # --- photos réelles
    for seed in SEEDS:
        path = os.path.join(FIX, f"photo-{seed}.jpg")
        try:
            if not os.path.exists(path):
                req = urllib.request.Request(f"https://picsum.photos/seed/{seed}/512/512", headers={"User-Agent": "Mozilla/5.0"})
                with urllib.request.urlopen(req, timeout=20) as r, open(path, "wb") as f:
                    f.write(r.read())
            img = Image.open(path).convert("RGB")
            data, url = encode(img, "JPEG", quality=88)
            ref, alpha = reference_colors(img)
            items.append({"name": f"photo-{seed}.jpg", "dataUrl": url, "ref": ref, "alpha": alpha, "note": "photo", "size": list(img.size), "frames": 1})
        except Exception as e:  # noqa: BLE001
            print(f"! photo {seed}: {e}")

    # --- GIF animé : 2 frames très différentes (rouge puis verte)
    frames = []
    for color in ["#d7263d", "#2ea043"]:
        f = Image.new("RGB", (320, 320), color)
        d = ImageDraw.Draw(f)
        d.ellipse((80, 80, 240, 240), fill="#f3f3f3" if color == "#d7263d" else "#111111")
        frames.append(f)
    gif_path = os.path.join(FIX, "anim.gif")
    frames[0].save(gif_path, save_all=True, append_images=frames[1:], duration=400, loop=0)
    with open(gif_path, "rb") as f:
        gif_bytes = f.read()
    ref, alpha = reference_colors(frames[0])
    items.append({"name": "anim.gif", "dataUrl": "data:image/gif;base64," + base64.b64encode(gif_bytes).decode(), "ref": ref, "alpha": alpha,
                  "note": "gif animé 2 frames (1ère frame attendue : rouge)", "size": [320, 320], "frames": 2})

    # --- PNG transparente : fond magenta TRANSPARENT (alpha 0) + disque vert visible + petit disque bleu central.
    # Si l'alpha était ignoré, le magenta dominerait : le résultat doit être vert (accent bleu).
    im = Image.new("RGBA", (300, 300), (255, 0, 255, 0))
    d = ImageDraw.Draw(im)
    d.ellipse((30, 30, 270, 270), fill=(46, 160, 67, 255))
    d.ellipse((105, 105, 195, 195), fill=(31, 111, 235, 255))
    add(items, "alpha.png", im, "PNG", "fond transparent magenta + disque vert + cœur bleu")

    # --- image minuscule (sera agrandie à 512)
    tiny = Image.new("RGB", (96, 96), "#e6e6e6")
    ImageDraw.Draw(tiny).rectangle((8, 8, 88, 88), fill="#303030")
    add(items, "tiny.png", tiny, "PNG", "96x96 → agrandie")

    # --- bannière large (JPEG) : dégradé rose → violet-bleu
    banner = Image.new("RGB", (2, 1))
    banner.putpixel((0, 0), (0xff, 0x66, 0x99))
    banner.putpixel((1, 0), (0x33, 0x66, 0xff))
    banner = banner.resize((1600, 600), Image.BILINEAR)
    add(items, "banner.jpg", banner, "JPEG", "bannière 1600x600 dégradé", quality=90)

    # --- grayscale pur, quasi blanc, quasi noir
    add(items, "gray.png", Image.new("RGB", (256, 256), "#7f7f7f"), "PNG", "grayscale pur")
    add(items, "white.png", Image.new("RGB", (256, 256), "#f5f5f5"), "PNG", "quasi blanc")
    add(items, "black.png", Image.new("RGB", (256, 256), "#080808"), "PNG", "quasi noir")

    out = os.path.join(HERE, "fixtures.js")
    with open(out, "w", encoding="utf-8") as f:
        f.write("window.FIXTURES = ")
        json.dump(items, f)
        f.write(";\n")
    print(f"{len(items)} images -> {out} ({os.path.getsize(out) // 1024} Ko)")
    for it in items:
        print(f"  {it['name']:18s} {it['size']} frames={it['frames']} alpha={it['alpha']} ref={[r['hex'] for r in it['ref']]}")


if __name__ == "__main__":
    main()
