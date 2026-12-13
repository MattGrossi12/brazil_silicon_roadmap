// Rotas no hash, para que voltar/avançar do navegador e links funcionem:
//   #/            país
//   #/r/SE        região
//   #/s/SP        estado
//   #/s/SP/c3509502   cidade (c...) ou agrupamento (r...) do estado

const UNIT_RE = /^[cr]\d{7}$/;

export function routeFor(view) {
  if (view.level === 'region') return `#/r/${view.region}`;
  if (view.level === 'state') return `#/s/${view.uf}`;
  if (view.level === 'unit') return `#/s/${view.uf}/${view.unit}`;
  return '#/';
}

/** É um hash de rota do mapa (e não uma âncora como #busca)? */
export function isRouteHash(hash) {
  return hash === '' || hash === '#' || hash.startsWith('#/');
}

/**
 * @param {string} hash
 * @param {{statesById:Map, regionsById:Map}} geoIdx
 */
export function parseRoute(hash, geoIdx) {
  const parts = hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  if (parts[0] === 'r' && geoIdx.regionsById.has(parts[1])) {
    return { level: 'region', region: parts[1] };
  }
  if (parts[0] === 's' && geoIdx.statesById.has(parts[1])) {
    const s = geoIdx.statesById.get(parts[1]);
    if (parts[2] && UNIT_RE.test(parts[2])) {
      return { level: 'unit', region: s.region, uf: s.uf, unit: parts[2] };
    }
    return { level: 'state', region: s.region, uf: s.uf };
  }
  return { level: 'country' };
}

export function parentRoute(view) {
  if (view.level === 'unit') return { level: 'state', uf: view.uf };
  if (view.level === 'state') return { level: 'region', region: view.region };
  return { level: 'country' };
}
