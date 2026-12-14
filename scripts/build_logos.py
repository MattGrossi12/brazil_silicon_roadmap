#!/usr/bin/env python3
"""Gera os logos do grafo do mapa: logos/NN_*.png -> docs/assets/logos/NN.webp.

A pasta logos/ guarda os originais (512x512, com margem transparente), um
por organização, com o número de Numero_Organizacao do database.csv no
início do nome. Este script:
  1. recorta a margem transparente (e o fundo branco, quando o logo tem um);
  2. reduz para no máximo 300x110 px (o mapa mostra cada logo com ~40 px de
     altura; a folga é para telas de alta densidade);
  3. grava WebP em docs/assets/logos/ e um index.json com largura, altura e
     se o logo é claro (texto branco: vai num cartão escuro no mapa).

Uso (requer Pillow; não roda no GitHub Actions, os .webp ficam no git):
    python scripts/build_logos.py [pasta/dos/logos]

Depois, rode scripts/build_companies.py para ligar os logos às empresas.
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "logos"
OUT = ROOT / "docs" / "assets" / "logos"
MAX_W, MAX_H = 300, 110
PAD = 4  # px de respiro em volta do desenho


def luminance(r: int, g: int, b: int) -> float:
    return 0.299 * r + 0.587 * g + 0.114 * b


def process(path: Path) -> tuple[Image.Image, bool]:
    im = Image.open(path).convert("RGBA")
    pixels = list(im.getdata()) if not hasattr(im, "get_flattened_data") else list(im.get_flattened_data())
    opaque = [(r, g, b) for r, g, b, a in pixels if a > 128]
    light = sum(1 for p in opaque if luminance(*p) > 215) / max(1, len(opaque))
    # Logo todo claro (texto branco sobre transparente): vai em cartão escuro.
    dark = light > 0.97

    # Máscara do que é desenho: não transparente e, nos logos escuros, não
    # branco (alguns originais vêm com fundo branco opaco).
    mask = Image.new("L", im.size, 0)
    mask.putdata([
        255 if a > 8 and (dark or luminance(r, g, b) < 240) else 0
        for r, g, b, a in pixels
    ])
    box = mask.getbbox() or im.getbbox()
    im = im.crop(box)
    if not dark:
        # o fundo branco recortado some no cartão branco: torna-o transparente
        im.putdata([
            (r, g, b, 0) if a > 0 and luminance(r, g, b) > 248 else (r, g, b, a)
            for r, g, b, a in (im.get_flattened_data() if hasattr(im, "get_flattened_data") else im.getdata())
        ])
    im.thumbnail((MAX_W - 2 * PAD, MAX_H - 2 * PAD), Image.LANCZOS)
    canvas = Image.new("RGBA", (im.width + 2 * PAD, im.height + 2 * PAD), (0, 0, 0, 0))
    canvas.paste(im, (PAD, PAD), im)
    return canvas, dark


def main(argv: list[str]) -> int:
    src = Path(argv[0]) if argv else SRC
    files = sorted(p for p in src.glob("*.png") if re.match(r"^\d+_", p.name))
    if not files:
        print(f"ERRO: nenhum logo NN_nome.png em {src}", file=sys.stderr)
        return 1
    OUT.mkdir(parents=True, exist_ok=True)
    for old in OUT.glob("*.webp"):
        old.unlink()
    index = {}
    for f in files:
        number = int(f.name.split("_", 1)[0])
        img, dark = process(f)
        name = f"{number:02d}.webp"
        img.save(OUT / name, "WEBP", quality=90, method=6)
        index[str(number)] = {"file": name, "w": img.width, "h": img.height, "dark": dark}
    (OUT / "index.json").write_text(json.dumps(index, indent=1), encoding="utf-8")
    total = sum((OUT / v["file"]).stat().st_size for v in index.values())
    print(f"{len(index)} logos em {OUT.relative_to(ROOT)} ({total / 1024:.0f} KiB)")
    print(f"  claros (cartão escuro): {', '.join(k for k, v in index.items() if v['dark']) or '-'}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
