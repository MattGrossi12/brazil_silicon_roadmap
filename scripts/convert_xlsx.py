#!/usr/bin/env python3
"""Convert the bilingual Brazil Silicon Roadmap workbooks into website JSON.

Reads the English and Portuguese workbooks in ``existing-spreadsheets/`` and
writes ``docs/data/companies.json`` in the format used by the interactive map
(the same front-end as the Embedded Brazil Roadmap).

Each (organization, cluster) pair of the ``grouped`` sheet becomes one map
entry. The spreadsheets only name the cluster ("Campinas and Surrounding
Area", "São Paulo State Interior"...), so every entry is placed in a city:

1. ``scripts/locations.csv`` names the city of specific (cluster, company)
   pairs, when it is known;
2. otherwise the entry goes to the cluster's reference city. Entries of the
   broad "interior" clusters placed this way are flagged as approximate.

The city is then linked to the IBGE municipality and to the map unit
(city or group of cities) using ``docs/data/geo/uf/*.json``.

Usage:
    python scripts/convert_xlsx.py \
        --english existing-spreadsheets/road_map_table_EN.xlsx \
        --portuguese existing-spreadsheets/road_map_table_PT-BR.xlsx \
        --output docs/data/companies.json
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import re
import sys
import unicodedata
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

from openpyxl import load_workbook

ROOT = Path(__file__).resolve().parent.parent

# id, English label, Portuguese label, UF, reference city, broad region?
CLUSTERS = [
    ("manaus", "Manaus", "Manaus", "AM", "Manaus", False),
    ("brasilia", "Brasília", "Brasília", "DF", "Brasília", False),
    ("campina-grande", "Campina Grande", "Campina Grande", "PB", "Campina Grande", False),
    ("salvador", "Salvador", "Salvador", "BA", "Salvador", False),
    ("minas-interior", "Minas Gerais State Interior", "Interior de Minas Gerais", "MG", "Santa Rita do Sapucaí", True),
    ("belo-horizonte", "Belo Horizonte and Surrounding Area", "Belo Horizonte e proximidades", "MG", "Belo Horizonte", False),
    ("campinas", "Campinas and Surrounding Area", "Campinas e proximidades", "SP", "Campinas", False),
    ("florianopolis", "Florianópolis", "Florianópolis", "SC", "Florianópolis", False),
    ("porto-alegre", "Porto Alegre and Surrounding Area", "Porto Alegre e proximidades", "RS", "Porto Alegre", False),
    ("sao-paulo-interior", "São Paulo State Interior", "Interior de São Paulo", "SP", "São Carlos", True),
    ("curitiba", "Curitiba and Surrounding Area", "Curitiba e proximidades", "PR", "Curitiba", False),
    ("rio-grande-do-sul-interior", "Rio Grande do Sul State Interior", "Interior do Rio Grande do Sul", "RS", "Santa Maria", True),
    ("sao-jose-dos-campos", "São José dos Campos and Surrounding Area", "São José dos Campos e proximidades", "SP", "São José dos Campos", False),
]

# Organization category -> (key, Portuguese label). The key is the "area"
# used by the search filter; its translations live in docs/js/i18n.js.
CATEGORIES = {
    "brazilian-private": ("empresa_nacional", "Empresa privada nacional"),
    "international-private": ("empresa_internacional", "Empresa privada internacional"),
    "private-research": ("pesquisa_privada", "Centro de pesquisa privado"),
    "public-research": ("pesquisa_publica", "Centro de pesquisa público"),
    "state-owned": ("estatal", "Empresa estatal"),
}


def normalized(value: object) -> str:
    text = unicodedata.normalize("NFKD", str(value or ""))
    return re.sub(
        r"[^a-z0-9]+",
        " ",
        text.encode("ascii", "ignore").decode().lower(),
    ).strip()


def slug(value: object) -> str:
    return normalized(value).replace(" ", "-") or "org"


def clean(value: object) -> str:
    return re.sub(r"\s+", " ", str(value or "")).strip()


CLUSTER_LOOKUP = {
    normalized(label): cluster[0]
    for cluster in CLUSTERS
    for label in (cluster[1], cluster[2])
}
CLUSTER_BY_ID = {cluster[0]: cluster for cluster in CLUSTERS}


def read_info(path: Path) -> dict[str, dict[str, object]]:
    workbook = load_workbook(path, read_only=True, data_only=True)
    rows = {}
    for number, company, activity, organization_type, source in workbook[
        "info"
    ].iter_rows(min_row=2, max_col=5, values_only=True):
        if company:
            rows[clean(company)] = {
                "number": int(number),
                "activity": clean(activity),
                "organizationType": clean(organization_type),
                "source": clean(source),
            }
    workbook.close()
    return rows


def read_locations(path: Path) -> list[tuple[str, str]]:
    workbook = load_workbook(path, read_only=True, data_only=True)
    sheet_name = "grouped" if "grouped" in workbook.sheetnames else "agrouped"
    current_cluster = None
    entries = []
    for first, second in workbook[sheet_name].iter_rows(
        min_row=2,
        max_col=2,
        values_only=True,
    ):
        if second is None and first is not None and not isinstance(first, (int, float)):
            current_cluster = CLUSTER_LOOKUP.get(normalized(first))
            if current_cluster is None:
                raise ValueError(f"Unknown location heading: {first}")
        elif second and current_cluster:
            entries.append((clean(second), current_cluster))
    workbook.close()
    return entries


def read_city_overrides(path: Path) -> dict[tuple[str, str], tuple[str, str]]:
    overrides = {}
    if not path.exists():
        return overrides
    with path.open(encoding="utf-8-sig", newline="") as handle:
        for row in csv.DictReader(handle):
            cluster = clean(row.get("polo"))
            if cluster not in CLUSTER_BY_ID:
                raise ValueError(f"{path.name}: unknown cluster '{cluster}'")
            overrides[(cluster, normalized(row.get("empresa")))] = (
                clean(row.get("uf")).upper(),
                clean(row.get("cidade")),
            )
    return overrides


def load_municipalities(geo_dir: Path) -> dict[tuple[str, str], dict[str, str]]:
    index = {}
    files = sorted(geo_dir.glob("*.json"))
    if not files:
        raise SystemExit(f"ERROR: no geo files in {geo_dir}")
    for file in files:
        doc = json.loads(file.read_text(encoding="utf-8"))
        for unit in doc["units"]:
            for code, name in unit["munis"]:
                index[(doc["uf"], normalized(name))] = {
                    "muni": code,
                    "name": name,
                    "unit": unit["id"],
                    "unitCore": unit["core"],
                    "unitKind": unit["type"],
                }
    return index


def category_for(organization_type: str) -> str:
    value = normalized(organization_type)
    if "state owned" in value or "estatal" in value:
        return "state-owned"
    if (
        "public research" in value
        or "pesquisas publica" in value
        or "pesquisa publico" in value
    ):
        return "public-research"
    if "research" in value or "pesquisa" in value:
        return "private-research"
    if "international" in value or "internacional" in value:
        return "international-private"
    return "brazilian-private"


def split_sources(value: str) -> list[str]:
    return [part for part in re.split(r"\s*[|;\s]\s*", value) if part.startswith("http")]


def build_payload(
    english_path: Path,
    portuguese_path: Path,
    locations_path: Path,
    geo_dir: Path,
) -> tuple[dict[str, object], Counter]:
    english = read_info(english_path)
    portuguese = read_info(portuguese_path)
    entries = read_locations(english_path)
    overrides = read_city_overrides(locations_path)
    municipalities = load_municipalities(geo_dir)

    missing = sorted({company for company, _ in entries if company not in english})
    if missing:
        raise ValueError(f"Companies in 'grouped' without an 'info' row: {missing}")
    missing_pt = sorted(set(english) - set(portuguese))
    if missing_pt:
        raise ValueError(f"Companies missing from the Portuguese workbook: {missing_pt}")

    stats = Counter()
    companies = []
    areas = {}
    seen = set()
    for company, cluster_id in entries:
        cid = f"{slug(company)}--{cluster_id}"
        if cid in seen:
            stats["duplicate entries skipped"] += 1
            continue
        seen.add(cid)

        _, cluster_en, cluster_pt, default_uf, default_city, broad = CLUSTER_BY_ID[cluster_id]
        override = overrides.get((cluster_id, normalized(company)))
        uf, city = override or (default_uf, default_city)
        approx = broad and override is None
        location = municipalities.get((uf, normalized(city)))
        if location is None:
            raise ValueError(f"City not found in the geo data: {city} / {uf} ({company})")
        stats["approximate location" if approx else "located"] += 1

        info_en = english[company]
        info_pt = portuguese[company]
        category = category_for(str(info_en["organizationType"]))
        area_key, area_label = CATEGORIES[category]
        areas.setdefault(area_key, area_label)
        sources = split_sources(str(info_pt["source"] or info_en["source"]))

        entry = {
            "id": cid,
            "number": info_en["number"],
            "name": company,
            "uf": uf,
            "city": location["name"],
            "muni": location["muni"],
            "unit": location["unit"],
            "unitCore": location["unitCore"],
            "unitKind": location["unitKind"],
            "approx": approx or None,
            "cluster": cluster_id,
            "areas": [area_key],
            "orgType": info_pt["organizationType"] or None,
            "orgTypeEn": info_en["organizationType"] or None,
            "description": info_pt["activity"] or None,
            "descriptionEn": info_en["activity"] or None,
            "site": sources[0] if sources else None,
            "sources": sources[1:] or None,
        }
        companies.append({k: v for k, v in entry.items() if v not in (None, "", [])})

    hasher = hashlib.sha256()
    for path in (english_path, portuguese_path, locations_path):
        if path.exists():
            hasher.update(path.read_bytes())

    payload = {
        "sample": False,
        "source": "https://github.com/MattGrossi12/brazil_silicon_roadmap",
        "sourceSha256": hasher.hexdigest(),
        "generatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "total": len(companies),
        "organizations": len({c["name"] for c in companies}),
        "areas": areas,
        "classes": {},
        "clusters": {
            cluster_id: {"pt": pt, "en": en}
            for cluster_id, en, pt, *_ in CLUSTERS
        },
        "companies": companies,
    }
    return payload, stats


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--english", type=Path, default=ROOT / "existing-spreadsheets/road_map_table_EN.xlsx")
    parser.add_argument("--portuguese", type=Path, default=ROOT / "existing-spreadsheets/road_map_table_PT-BR.xlsx")
    parser.add_argument("--locations", type=Path, default=ROOT / "scripts/locations.csv")
    parser.add_argument("--geo", type=Path, default=ROOT / "docs/data/geo/uf")
    parser.add_argument("--output", type=Path, default=ROOT / "docs/data/companies.json")
    args = parser.parse_args()

    payload, stats = build_payload(args.english, args.portuguese, args.locations, args.geo)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(
        json.dumps(payload, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )
    print(
        f"{args.output}: {payload['organizations']} organizations, "
        f"{payload['total']} map entries"
    )
    for key, value in stats.most_common():
        print(f"  {key}: {value}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
