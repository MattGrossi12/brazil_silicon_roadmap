# Interactive map

The website is a static, bilingual atlas generated from the English and
Portuguese workbooks in `existing-spreadsheets/`.

## Local preview on Windows

From the repository root, rebuild the data:

```powershell
py -m pip install -r requirements.txt
py .\scripts\convert_xlsx.py `
  --english .\existing-spreadsheets\road_map_table_EN.xlsx `
  --portuguese .\existing-spreadsheets\road_map_table_PT-BR.xlsx `
  --output .\docs\data\companies.json
```

Start the local server:

```powershell
py -m http.server 8000 --directory docs
```

Open `http://localhost:8000`.

## GitHub Pages

`Settings` → `Pages` → source `GitHub Actions`. Pushing `main` runs the
deployment.

The spreadsheet converter checks that all 13 geographic headings are
recognized, places each entry in a city (`scripts/locations.csv`, or the
cluster's reference city) and regenerates the JSON used by the map. Entries of
the broad "interior" clusters without a known city are identified as
approximate in the interface.

The front-end is shared with the
[Embedded Brazil Roadmap](https://github.com/MattGrossi12/embedded_brazil_roadmap).
Geodata (regions, states, municipalities, population) comes from the
[IBGE](https://www.ibge.gov.br/) territorial meshes and 2022 Census.
