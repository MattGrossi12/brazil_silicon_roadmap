#!/usr/bin/env python3
"""Converte database.csv -> docs/data/companies.json.

O database.csv é a base de referência do Brazil Silicon Roadmap: uma linha
por unidade de cada organização (a mesma organização pode aparecer em várias
cidades). Sempre que ele mudar, basta rodar este script (ou dar push na main:
o GitHub Actions roda o script antes de publicar).

O que o script faz:
  1. valida que as colunas obrigatórias existem;
  2. liga cada linha ao município do IBGE (Cidade_Sede + UF) e daí à
     cidade/agrupamento do mapa;
  3. normaliza categoria, polo e fontes, com os textos em PT e EN;
  4. grava um JSON compacto e imprime um relatório.

Uso:
    python scripts/build_companies.py [caminho/do/database.csv]

Falha (código 1) se alguma linha não for ligada a um município: o mapa de
microeletrônica é pequeno e toda unidade deve ter cidade.

Biblioteca padrão apenas (roda no GitHub Actions sem instalar nada).
Requer docs/data/geo/uf/*.json.
"""
from __future__ import annotations

import csv
import hashlib
import io
import json
import re
import sys
import unicodedata
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_CSV = ROOT / "database.csv"
GEO_UF = ROOT / "docs" / "data" / "geo" / "uf"
OUT = ROOT / "docs" / "data" / "companies.json"
LOGOS = ROOT / "docs" / "assets" / "logos"  # gerados por scripts/build_logos.py

REQUIRED = [
    "ID_Unico", "Numero_Organizacao", "Empresa", "Tipo_Organizacao", "Tipo_Organizacao_EN",
    "Categoria", "Atuacao", "Atuacao_EN", "Fontes", "Polo", "Polo_EN", "UF", "Cidade_Sede",
    "Localizacao_Aproximada",
]

# Categoria (texto do CSV) -> chave usada nas traduções do site (docs/js/i18n.js).
# Categorias novas ganham uma chave automática e aparecem com o texto do CSV.
CATEGORY_KEYS = {
    "Empresa privada nacional": "empresa_nacional",
    "Empresa privada internacional": "empresa_internacional",
    "Centro de pesquisa privado": "pesquisa_privada",
    "Centro de pesquisa público": "pesquisa_publica",
    "Empresa estatal": "estatal",
}


def norm(text: str) -> str:
    """Minúsculas, sem acentos e sem pontuação (para casar nomes)."""
    text = unicodedata.normalize("NFD", text or "")
    text = "".join(ch for ch in text if unicodedata.category(ch) != "Mn")
    return re.sub(r"[^a-z0-9]+", " ", text.lower()).strip()


def slug(text: str) -> str:
    return norm(text).replace(" ", "_")[:48] or "outros"


def clean(value) -> str:
    return re.sub(r"\s+", " ", str(value or "")).strip()


def urls(value: str) -> list[str]:
    return [u for u in re.split(r"\s*\|\s*|\s+", value or "") if u.startswith("http")]


def load_municipios() -> dict[tuple[str, str], dict]:
    index = {}
    files = sorted(GEO_UF.glob("*.json"))
    if not files:
        raise SystemExit(f"ERRO: nenhum arquivo em {GEO_UF}")
    for f in files:
        doc = json.loads(f.read_text(encoding="utf-8"))
        for unit in doc["units"]:
            for code, name in unit["munis"]:
                index[(doc["uf"], norm(name))] = {
                    "muni": code, "name": name, "unit": unit["id"],
                    "unitCore": unit["core"], "unitKind": unit["type"],
                    "label": unit["label"],
                }
    return index


def main(argv: list[str]) -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
        sys.stderr.reconfigure(encoding="utf-8")
    csv_path = Path(argv[0]) if argv else DEFAULT_CSV
    if not csv_path.exists():
        print(f"ERRO: {csv_path} não encontrado", file=sys.stderr)
        return 1
    raw = csv_path.read_bytes()
    reader = csv.DictReader(io.StringIO(raw.decode("utf-8-sig"), newline=""))
    header = reader.fieldnames or []
    missing = [c for c in REQUIRED if c not in header]
    if missing:
        print(f"ERRO: colunas obrigatórias ausentes no CSV: {', '.join(missing)}", file=sys.stderr)
        return 1

    municipios = load_municipios()
    logos_file = LOGOS / "index.json"
    logos = json.loads(logos_file.read_text(encoding="utf-8")) if logos_file.exists() else {}
    companies, areas, clusters = [], {}, {}
    cluster_points: dict[str, list] = {}
    stats, errors, seen = Counter(), [], set()

    for line, row in enumerate(reader, start=2):
        get = lambda key: clean(row.get(key))  # noqa: E731
        cid, name = get("ID_Unico"), get("Empresa")
        if not cid or not name:
            stats["ignoradas (sem id/nome)"] += 1
            continue
        if cid in seen:
            errors.append(f"linha {line}: ID_Unico repetido ({cid})")
            continue
        seen.add(cid)

        uf, city = get("UF").upper(), get("Cidade_Sede")
        loc = municipios.get((uf, norm(city)))
        if not loc:
            errors.append(f"linha {line}: cidade não encontrada no IBGE ({city} / {uf}, {name})")
            continue

        category = get("Categoria")
        area = CATEGORY_KEYS.get(category, slug(category)) if category else None
        if area:
            areas.setdefault(area, category)

        cluster = None
        if get("Polo"):
            cluster = slug(get("Polo")).replace("_", "-")
            clusters.setdefault(cluster, {"pt": get("Polo"), "en": get("Polo_EN") or get("Polo")})
            cluster_points.setdefault(cluster, []).append(loc["label"])

        approx = norm(get("Localizacao_Aproximada")) == "sim"
        sources = urls(get("Fontes"))
        number = get("Numero_Organizacao")
        logo = logos.get(str(int(number))) if number.isdigit() else None
        c = {
            "id": cid,
            "number": int(number) if number.isdigit() else None,
            "name": name,
            "uf": uf,
            "city": loc["name"],
            "muni": loc["muni"],
            "unit": loc["unit"],
            "unitCore": loc["unitCore"],
            "unitKind": loc["unitKind"],
            "pt": loc["label"],  # ponto da cidade/agrupamento no mapa (âncora do grafo)
            "approx": approx or None,
            "cluster": cluster,
            "areas": [area] if area else [],
            "orgType": get("Tipo_Organizacao") or None,
            "orgTypeEn": get("Tipo_Organizacao_EN") or None,
            "description": get("Atuacao") or None,
            "descriptionEn": get("Atuacao_EN") or None,
            "site": sources[0] if sources else None,
            "sources": sources[1:] or None,
            "logo": {"src": f"assets/logos/{logo['file']}", "w": logo["w"], "h": logo["h"],
                     **({"dark": True} if logo.get("dark") else {})} if logo else None,
        }
        companies.append({k: v for k, v in c.items() if v not in (None, "", [])})
        stats["localização aproximada" if approx else "localizadas"] += 1
        if not logo:
            stats["sem logo"] += 1

    if errors:
        print("ERRO: corrija o database.csv:", file=sys.stderr)
        for e in errors:
            print(f"  {e}", file=sys.stderr)
        return 1
    if not companies:
        print("ERRO: nenhuma linha válida no CSV", file=sys.stderr)
        return 1

    # Âncora de cada polo no mapa (ponto de onde sai a linha do grafo): média
    # dos rótulos das cidades/agrupamentos das suas unidades.
    for cid_, pts in cluster_points.items():
        clusters[cid_]["anchor"] = [round(sum(p[i] for p in pts) / len(pts), 2) for i in (0, 1)]

    doc = {
        "sample": False,
        "source": csv_path.name,
        "sourceSha256": hashlib.sha256(raw).hexdigest(),
        "generatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "total": len(companies),
        "organizations": len({c["name"] for c in companies}),
        "areas": areas,
        "classes": {},
        "clusters": clusters,
        "companies": companies,
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(doc, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    print(f"{OUT.relative_to(ROOT)}: {doc['organizations']} organizações, {doc['total']} unidades no mapa")
    for k, v in stats.most_common():
        print(f"  {k}: {v}")
    print(f"  categorias: {len(areas)} | polos: {len(clusters)}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
