# Brazil Silicon Roadmap

This repository maps the Brazilian semiconductor, microelectronics and integrated-circuit design (ASIC/SoC) ecosystem. The data lives in `database.csv`, which feeds the static interactive map under `docs/`.

[![Brazil Silicon Roadmap](./roadmap.jpeg)](./roadmap.jpeg)

**Website:** https://mattgrossi12.github.io/brazil_silicon_roadmap/

## Overview

The roadmap tracks companies, research centers and institutions working in integrated-circuit design, semiconductor research, manufacturing, packaging and testing, EDA tools and related microelectronics activities across Brazil.

## Dataset snapshot

From `database.csv`:

- 43 organizations identified
- 58 mapped points across Brazil
- 13 geographic clusters identified
- 5 organization categories represented

The map covers major hubs such as Manaus, Brasília, Campina Grande, Salvador, Belo Horizonte, Campinas, Florianópolis, Porto Alegre, Curitiba, São José dos Campos, and other semiconductor and electronics clusters across the country.

## Repository structure

- `database.csv` — **reference database** (single source of the site's data)
- `scripts/build_companies.py` — converts `database.csv` into the JSON used by the website
- `scripts/build_logos.py` — trims and compresses the organization logos (`logos/NN_name.png`, where `NN` is `Numero_Organizacao`) into `docs/assets/logos/`, used by the hub graph of the country view (requires Pillow)
- `docs/data/companies.json` — generated dataset used by the browser app
- `docs/data/geo/` — Brazil regions, states, cities and city groups (IBGE, 2022 Census)
- `docs/` — static interactive map and web assets
- `existing-spreadsheets/` — original workbooks (English and Portuguese) the database was created from; no longer read by the site
- `INTERACTIVE_MAP.md` — local build and deployment instructions

## Updating the database

1. Edit `database.csv` (UTF-8, one row per organization unit).
2. Optional: run `python scripts/build_companies.py` to check the report and preview the site locally.
3. Commit and push. On `main`, GitHub Actions regenerates the data and publishes the site.
4. New organization or new logo: put the logo in `logos/` as `NN_name.png` and run `python scripts/build_logos.py` before `build_companies.py`; commit `docs/assets/logos/`. A new `Polo` appears in the graph automatically; to choose its place and color in the country view, add it to `ORDER` in `docs/js/graph.js` (region, state and city views place the clusters on their own, showing only the companies of that subset).

### Columns

| Column | Content |
| --- | --- |
| `ID_Unico` | Unique id of the row (`BR-SIL-0001`…) |
| `Numero_Organizacao` | Number of the organization (the same for all its units) |
| `Empresa` | Organization name |
| `Tipo_Organizacao` / `Tipo_Organizacao_EN` | Organization type, as written in PT and EN |
| `Categoria` | Category used by the search filter: `Empresa privada nacional`, `Empresa privada internacional`, `Centro de pesquisa privado`, `Centro de pesquisa público` or `Empresa estatal` |
| `Atuacao` / `Atuacao_EN` | Activity description in PT and EN (the site shows PT in Portuguese and EN in the other languages) |
| `Fontes` | Source URLs, separated by ` \| ` (the first one is shown as the website) |
| `Polo` / `Polo_EN` | Geographic cluster in PT and EN ("Campinas e proximidades"…) |
| `UF` / `Cidade_Sede` | State and city where the unit is placed on the map (IBGE municipality name) |
| `Localizacao_Aproximada` | `Sim` when the exact city is unknown and the cluster's reference city was used |
| `Observacao_Localizacao` | Notes about the location |

The build fails if a city is not found among the IBGE municipalities of its state.

## Website

The interactive map uses the same front-end as the
[Embedded Brazil Roadmap](https://github.com/MattGrossi12/embedded_brazil_roadmap):
hierarchical navigation (country → region → state → city), search by name,
activity, state and organization type, and seven languages (PT, EN, ES, FR, NL,
GN, QU). Inside Brazil, the map shows a procedural integrated-circuit
floorplan tinted by region.

Serve the site locally:

```powershell
py .\scripts\build_companies.py
py -m http.server 8000 --directory docs
```

Open `http://localhost:8000` in a browser.

## License and source

Geodata and population: [IBGE](https://www.ibge.gov.br/) territorial meshes
and 2022 Census.

The repository is built for public research and ecosystem mapping. The data and site are maintained in this project and are intended to support visibility for Brazil's semiconductor and microelectronics ecosystem.
