// Carregamento e indexação dos dados (geometria + empresas).

const cache = new Map();

function getJSON(url) {
  if (!cache.has(url)) {
    // no-cache: o navegador sempre confere com o servidor (304 se nada mudou).
    // Sem isso, logo após uma publicação ele podia juntar o companies.json novo
    // com mapas antigos em cache, cujos ids de região já não existem, e a soma
    // das regiões ficava menor que o total do estado.
    const p = fetch(url, { cache: 'no-cache' }).then((r) => {
      if (!r.ok) throw new Error(`${r.status} ao carregar ${url}`);
      return r.json();
    });
    p.catch(() => cache.delete(url)); // permite nova tentativa após falha
    cache.set(url, p);
  }
  return cache.get(url);
}

export const loadGeo = () => getJSON('data/geo/brasil.json');
/** Países da América do Sul em volta do Brasil (adorno do mapa). */
export const loadNeighbors = () => getJSON('data/geo/america-do-sul.json');

const UF_RE = /^[A-Z]{2}$/;
export function loadState(uf) {
  if (!UF_RE.test(uf)) return Promise.reject(new Error(`UF inválida: ${uf}`));
  return getJSON(`data/geo/uf/${uf}.json`);
}

/** Remove acentos e normaliza caixa para buscas. */
export function normalize(s) {
  return String(s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();
}

const collator = new Intl.Collator('pt-BR', { sensitivity: 'base', numeric: true });
export const byName = (a, b) => collator.compare(a.name, b.name);
export const compareText = (a, b) => collator.compare(a, b);

/**
 * Carrega as empresas e monta os índices usados pelo mapa e pela busca.
 * @param {object} geo  conteúdo de brasil.json (para mapear UF -> região)
 */
export async function loadCompanies(geo) {
  const doc = await getJSON('data/companies.json');
  const regionOf = new Map(geo.states.map((s) => [s.uf, s.region]));
  const list = (Array.isArray(doc.companies) ? doc.companies : [])
    .filter((c) => c && c.id && c.name)
    .map((c) => {
      const uf = regionOf.has(c.uf) ? c.uf : null;
      return {
        ...c,
        uf,
        areas: Array.isArray(c.areas) ? c.areas : c.area ? [c.area] : [],
        region: uf ? regionOf.get(uf) : null,
        _q: normalize(`${c.name} ${c.legalName ?? ''} ${c.city ?? ''} ${c.description ?? ''} ${c.descriptionEn ?? ''}`),
      };
    })
    .sort(byName);

  const byId = new Map();
  const byUF = new Map();
  const byUnit = new Map(); // chave: `${uf}/${unitId}`
  const byRegion = new Map();
  const noLocation = []; // empresas sem UF
  for (const c of list) {
    byId.set(c.id, c);
    if (!c.uf) {
      noLocation.push(c);
      continue;
    }
    push(byUF, c.uf, c);
    push(byRegion, c.region, c);
    if (c.unit) push(byUnit, `${c.uf}/${c.unit}`, c);
  }
  return {
    sample: Boolean(doc.sample),
    generatedAt: doc.generatedAt ?? null,
    areaLabels: doc.areas ?? {},
    classLabels: doc.classes ?? {},
    clusterLabels: doc.clusters ?? {},
    list,
    byId,
    byUF,
    byUnit,
    byRegion,
    noLocation,
  };
}

function push(map, key, value) {
  const arr = map.get(key);
  if (arr) arr.push(value);
  else map.set(key, [value]);
}
