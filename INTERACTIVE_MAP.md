# Interactive map

The website is a static atlas generated from `database.csv`.

## Local preview on Windows

From the repository root, rebuild the data (Python standard library only):

```powershell
py .\scripts\build_companies.py
```

Start the local server:

```powershell
py -m http.server 8000 --directory docs
```

Open `http://localhost:8000`.

## GitHub Pages

`Settings` → `Pages` → source `GitHub Actions`. Pushing `main` runs the
deployment, which regenerates `docs/data/companies.json` from `database.csv`
before publishing `docs/`.

Each row of `database.csv` is linked to its IBGE municipality (`Cidade_Sede` +
`UF`) and to the map unit (city or group of cities). Rows with
`Localizacao_Aproximada = Sim` are identified as approximate in the interface.

The front-end is shared with the
[Embedded Brazil Roadmap](https://github.com/MattGrossi12/embedded_brazil_roadmap).
Geodata (regions, states, municipalities, population) comes from the
[IBGE](https://www.ibge.gov.br/) territorial meshes and 2022 Census.
