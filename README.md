# Brazil Silicon Roadmap

This repository consolidates the Brazilian semiconductor, microelectronics, ASIC/SoC, and FPGA ecosystem into a bilingual map built from spreadsheet data. The source material in `existing-spreadsheets/` is transformed into a structured dataset used by the static interactive atlas under `docs/`.

[![Brazil Silicon Roadmap](./roadmap.jpeg)](./roadmap.jpeg)

## Overview

The roadmap tracks organizations working in hardware design, semiconductor research, FPGA development, embedded systems, and related applied electronics across Brazil. The current dataset is based on:

- `existing-spreadsheets/road_map_table_EN.xlsx` — English source workbook
- `existing-spreadsheets/road_map_table_PT-BR.xlsx` — Portuguese source workbook

**Website:** https://mattgrossi12.github.io/brazil_silicon_roadmap/

## Dataset snapshot

From the source spreadsheets and generated dataset in `docs/data/companies.json`:

- 54 organizations identified
- 73 mapped points across Brazil
- 13 geographic clusters identified
- 5 organization categories represented

The map covers major hubs such as Manaus, Brasília, Campina Grande, Salvador, Belo Horizonte, Campinas, Florianópolis, Porto Alegre, Curitiba, São José dos Campos, and other semiconductor and electronics clusters across the country.

## Repository structure

- `existing-spreadsheets/` — source workbooks in English and Portuguese
- `scripts/convert_xlsx.py` — converts the spreadsheets into the JSON used by the website
- `scripts/locations.csv` — city of specific (cluster, organization) pairs (see below)
- `docs/data/companies.json` — generated dataset used by the browser app
- `docs/data/geo/` — Brazil regions, states, cities and city groups (IBGE, 2022 Census)
- `docs/` — static interactive map and web assets
- `INTERACTIVE_MAP.md` — local build and deployment instructions

## Regenerating the map

From the repository root:

```powershell
py -m pip install -r requirements.txt
py .\scripts\convert_xlsx.py `
  --english .\existing-spreadsheets\road_map_table_EN.xlsx `
  --portuguese .\existing-spreadsheets\road_map_table_PT-BR.xlsx `
  --output .\docs\data\companies.json
```

Then serve the site locally:

```powershell
py -m http.server 8000 --directory docs
```

Open `http://localhost:8000` in a browser.

## Website

The interactive map uses the same front-end as the
[Embedded Brazil Roadmap](https://github.com/MattGrossi12/embedded_brazil_roadmap):
hierarchical navigation (country → region → state → city), search by name,
activity, state and organization type, and seven languages (PT, EN, ES, FR, NL,
GN, QU). Descriptions come from the Portuguese workbook when the site is in
Portuguese and from the English workbook otherwise.

Every push to `main` regenerates `docs/data/companies.json` from the
spreadsheets and publishes `docs/` on GitHub Pages
(`.github/workflows/deploy-pages.yml`).

### Cities

The spreadsheets list each organization under a cluster ("Campinas and
Surrounding Area", "São Paulo State Interior"…). On the map each entry is
placed in a city:

1. if the (cluster, organization) pair is listed in `scripts/locations.csv`,
   that city is used;
2. otherwise the cluster's reference city is used (Campinas, Porto Alegre,
   São José dos Campos…). In the three broad "interior" clusters (Minas Gerais,
   São Paulo and Rio Grande do Sul) these entries are marked as an
   *approximate city* in the company dialog.

To place an organization in its real city, add a line to
`scripts/locations.csv` (`polo` is the cluster id used in
`scripts/convert_xlsx.py`).

## Data included in each entry

Each organization in the spreadsheet contains:

- company name
- type of organization
- activity description
- source/reference URL
- geographic cluster(s) in Brazil

This keeps the map aligned with the source spreadsheets and makes it easy to update the project when new companies or regions are added.

## License and source

Geodata and population: [IBGE](https://www.ibge.gov.br/) territorial meshes
and 2022 Census.

The repository is built for public research and ecosystem mapping. The data and site are maintained in this project and are intended to support visibility for Brazil's semiconductor and microelectronics ecosystem.