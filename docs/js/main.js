// Ponto de entrada do site.

import { initLang, setLang, getLang, t, tn, fmtDate, fmtNumber } from './i18n.js';
import { loadGeo, loadState, loadCompanies, loadNeighbors } from './data.js';
import { BrazilMap, unitName } from './map.js';
import { renderPanel } from './panel.js';
import { setupSearch } from './search.js';
import { setupCompanyDialog, openCompany } from './company.js';
import { parseRoute, routeFor, isRouteHash, parentRoute } from './router.js';
import { h } from './dom.js';
import { setLabelSources, clusterLabel } from './labels.js';
import { exportMapPng } from './export.js';

const $ = (sel) => document.querySelector(sel);

let geo;
let companies;
let map;
let view = { level: 'country' };
let stateDoc = null;
let navToken = 0;

async function main() {
  initLang();
  setupLangTabs();
  setupFullscreen();
  setupExport();
  setupNavScroll();
  $('#year').textContent = String(new Date().getFullYear());

  try {
    geo = await loadGeo();
    companies = await loadCompanies(geo);
  } catch (err) {
    console.error(err);
    showStatus('map.error');
    return;
  }
  $('#map-status').hidden = true;
  $('#draft-banner').hidden = !companies.sample;
  setLabelSources(companies);
  renderUpdated();
  document.addEventListener('langchange', renderUpdated);

  map = new BrazilMap($('#map'), {
    tooltip: $('#map-tooltip'),
    soon: $('#map-soon'),
    fitButton: $('#map-fit'),
    // O painel fica sobre o lado direito do mapa (telas largas): o Brasil é
    // enquadrado no espaço que sobra à esquerda.
    overlayRight: () => {
      const panel = $('#panel');
      return getComputedStyle(panel).position === 'absolute' ? panel.offsetWidth + 24 : 0;
    },
    describe,
    onActivate,
    onBack: goBack,
    unitCount: (uf, id) => companies.byUnit.get(`${uf}/${id}`)?.length ?? 0,
  });
  map.setup(geo);
  map.setGraph(companies, clusterLabel);
  // Vizinhos são só adorno: se o arquivo faltar, o mapa funciona igual.
  loadNeighbors()
    .then((doc) => map.setNeighbors(doc))
    .catch((err) => console.warn('Países vizinhos não carregados:', err));

  setupCompanyDialog($('#company-dialog'), { onViewOnMap, unitLabel });
  setupSearch($('#busca'), { geo, companies, openCompany });

  $('#map-back').addEventListener('click', goBack);
  window.addEventListener('hashchange', () => {
    if (isRouteHash(location.hash)) navigate();
  });
  document.addEventListener('langchange', () => {
    map.refreshText();
    renderChrome();
  });

  navigate();
}

function showStatus(key) {
  const el = $('#map-status');
  el.dataset.i18n = key;
  el.textContent = t(key);
  el.hidden = false;
}

async function navigate() {
  const token = ++navToken;
  let next = parseRoute(isRouteHash(location.hash) ? location.hash : '', map);
  let doc = null;
  if (next.uf) {
    try {
      doc = await loadState(next.uf);
    } catch (err) {
      console.error(err);
      next = { level: 'region', region: next.region };
    }
    if (token !== navToken) return; // outra navegação começou enquanto carregava
    if (doc && next.level === 'unit' && !doc.units.some((u) => u.id === next.unit)) {
      next = { level: 'state', region: next.region, uf: next.uf };
      history.replaceState(null, '', routeFor(next));
    }
  }
  view = next;
  stateDoc = doc;
  renderChrome();
  await map.show(view, doc);
}

/** Breadcrumb, botão voltar, dica e painel (tudo que depende do nível). */
function renderChrome() {
  const crumbs = [{ label: t('crumb.brazil'), href: routeFor({ level: 'country' }) }];
  if (view.region) crumbs.push({ label: t(`region.${view.region}`), href: routeFor({ level: 'region', region: view.region }) });
  if (view.uf) crumbs.push({ label: map.statesById.get(view.uf).name, href: routeFor({ level: 'state', uf: view.uf }) });
  if (view.level === 'unit' && stateDoc) {
    const u = stateDoc.units.find((x) => x.id === view.unit);
    if (u) crumbs.push({ label: unitName(u), href: routeFor(view) });
  }
  $('#breadcrumb').replaceChildren(...crumbs.map((c, i) => h('li', {},
    i === crumbs.length - 1
      ? h('span', { 'aria-current': 'page' }, c.label)
      : h('a', { href: c.href }, c.label))));

  $('#map-back').hidden = view.level === 'country';
  $('#map-hint').textContent = view.level === 'country'
    ? `${t('map.hint.country')} · ${t('map.hint.zoom')}`
    : `${t(`map.hint.${view.level}`)} · ${t('map.hint.back')}`;
  renderPanel($('#panel'), { view, geo, stateDoc, companies, openCompany });
}

function describe(kind, id) {
  if (kind === 'country') return `${map.neighborName(id)} — ${t('map.soon')}`;
  if (kind === 'region') {
    const r = map.regionsById.get(id);
    return `${t(`region.${id}`)} — ${tn('count.states', r.states.length)} · ${tn('count.companies', companies.byRegion.get(id)?.length ?? 0)}`;
  }
  if (kind === 'state') {
    const s = map.statesById.get(id);
    return `${s.name} (${s.uf}) — ${tn('count.companies', companies.byUF.get(id)?.length ?? 0)}`;
  }
  if (kind === 'company') {
    const c = companies.byId.get(id);
    return c ? `${c.name} — ${c.city} (${c.uf})` : '';
  }
  if (kind === 'unit' && stateDoc) {
    const u = stateDoc.units.find((x) => x.id === id);
    if (!u) return '';
    return `${unitName(u)} — ${tn('count.companies', companies.byUnit.get(`${stateDoc.uf}/${id}`)?.length ?? 0)}`;
  }
  return '';
}

/** Rodapé: data de geração da base e total de registros. */
function renderUpdated() {
  const el = $('#data-updated');
  const when = companies.generatedAt ? new Date(companies.generatedAt) : null;
  if (!when || Number.isNaN(when.getTime())) {
    el.hidden = true;
    return;
  }
  el.textContent = t('footer.updated', {
    date: fmtDate(when),
    n: fmtNumber(companies.list.length),
  });
  el.hidden = false;
}

function goBack() {
  if (view.level !== 'country') location.hash = routeFor(parentRoute(view));
}

function onActivate(kind, id) {
  if (kind === 'company') {
    const c = companies.byId.get(id);
    if (c) openCompany(c);
  } else if (kind === 'region') location.hash = routeFor({ level: 'region', region: id });
  else if (kind === 'state') location.hash = routeFor({ level: 'state', uf: id });
  else if (kind === 'unit' && view.uf) location.hash = routeFor({ level: 'unit', uf: view.uf, unit: id });
}

function onViewOnMap(c) {
  location.hash = routeFor({ level: 'unit', uf: c.uf, unit: c.unit });
  $('#mapa').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function unitLabel(c) {
  if (!c.unitCore) return null;
  return c.unitKind === 'city' ? c.unitCore : t('unit.group', { name: c.unitCore });
}

/**
 * Tela cheia do mapa (cartão inteiro: navegação, mapa, painel e dica).
 * Em tela cheia aparece o título "Brazil Silicon Roadmap" no alto. O botão
 * fica escondido onde o navegador não permite tela cheia de elementos
 * (ex.: Safari do iPhone).
 */
function setupFullscreen() {
  const card = $('#map-card');
  const btn = $('#map-fullscreen');
  const enabled = document.fullscreenEnabled || document.webkitFullscreenEnabled;
  if (!card || !btn || !enabled) return;
  const current = () => document.fullscreenElement || document.webkitFullscreenElement;
  const sync = () => {
    const on = current() === card;
    card.classList.toggle('is-fullscreen', on);
    btn.setAttribute('aria-pressed', String(on));
    btn.dataset.i18nAttr = on
      ? 'aria-label:map.fullscreen.exit;title:map.fullscreen.exit'
      : 'aria-label:map.fullscreen;title:map.fullscreen';
    const label = t(on ? 'map.fullscreen.exit' : 'map.fullscreen');
    btn.setAttribute('aria-label', label);
    btn.title = label;
  };
  btn.addEventListener('click', () => {
    if (current()) {
      (document.exitFullscreen || document.webkitExitFullscreen).call(document);
    } else {
      const req = card.requestFullscreen || card.webkitRequestFullscreen;
      Promise.resolve(req.call(card)).catch((err) => console.warn('Tela cheia indisponível:', err));
    }
  });
  document.addEventListener('fullscreenchange', sync);
  document.addEventListener('webkitfullscreenchange', sync);
  btn.hidden = false;
  sync();
}

/**
 * Botão "Exportar PNG": baixa uma imagem do mapa como está na tela (nível,
 * zoom e posição atuais), com o nome do recorte no arquivo.
 */
function setupExport() {
  const btn = $('#map-export');
  const svg = $('#map');
  if (!btn || !svg) return;
  const label = btn.querySelector('.btn-label');
  btn.addEventListener('click', async () => {
    if (btn.getAttribute('aria-busy') === 'true') return;
    btn.setAttribute('aria-busy', 'true');
    label.textContent = t('map.export.busy');
    const cut = [view.region && view.level === 'region' ? view.region : null, view.uf, view.unit].filter(Boolean);
    const name = ['brazil-silicon-roadmap', ...cut].join('-');
    // título com o recorte: o estado (também na cidade), a região ou o Brasil
    const place = view.uf ? map.statesById.get(view.uf).name
      : view.level === 'region' ? t(`region.${view.region}`) : 'Brazil';
    try {
      await exportMapPng(svg, `${name}.png`, getComputedStyle(svg.parentElement).backgroundColor,
        map.levelTarget, `${place} Silicon Roadmap`, $('#panel'));
    } catch (err) {
      console.error(err);
      alert(t('map.export.error'));
    } finally {
      btn.removeAttribute('aria-busy');
      label.textContent = t('map.export');
    }
  });
  btn.hidden = false;
}

function setupLangTabs() {
  const buttons = [...document.querySelectorAll('[data-lang]')];
  const sync = () => buttons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.lang === getLang())));
  buttons.forEach((b) => b.addEventListener('click', () => setLang(b.dataset.lang)));
  document.addEventListener('langchange', sync);
  sync();
}

/** Links do menu rolam até a seção sem trocar o hash (que guarda a rota do mapa). */
function setupNavScroll() {
  document.querySelectorAll('[data-scroll]').forEach((a) => {
    a.addEventListener('click', (e) => {
      const target = document.getElementById(a.dataset.scroll);
      if (!target) return;
      e.preventDefault();
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  });
}

main();
