// Painel lateral: lista o conteúdo do nível atual do mapa
// (regiões, estados, cidades/agrupamentos ou empresas).

import { h } from './dom.js';
import { t, tn, fmtNumber } from './i18n.js';
import { REGION_COLORS, unitName } from './map.js';
import { compareText } from './data.js';
import { routeFor } from './router.js';
import { areaLabel } from './labels.js';

const dot = (region) => h('span', { class: 'region-dot', style: `--dot:${REGION_COLORS[region] ?? '#999'}`, 'aria-hidden': 'true' });

const countBadge = (n) => h('span', { class: `count${n ? '' : ' zero'}` }, fmtNumber(n));

/**
 * @param {HTMLElement} root
 * @param {object} ctx  { view, geo, stateDoc, companies, openCompany }
 */
export function renderPanel(root, ctx) {
  const { view } = ctx;
  let content;
  if (view.level === 'region') content = regionPanel(ctx);
  else if (view.level === 'state') content = statePanel(ctx);
  else if (view.level === 'unit') content = unitPanel(ctx);
  else content = countryPanel(ctx);
  root.replaceChildren(content);
}

function companyList(list, openCompany) {
  return h('ul', { class: 'company-list' }, list.map((c) => h('li', {},
    h('button', { type: 'button', class: 'company-item', onclick: () => openCompany(c) },
      h('strong', {}, c.name),
      h('small', {}, [c.city, ...c.areas.map(areaLabel)].filter(Boolean).join(' · '))))));
}

function countryPanel({ geo, companies }) {
  return h('div', { class: 'panel-body' },
    h('h2', { class: 'panel-title' }, t('panel.country.title')),
    h('p', { class: 'panel-meta' }, tn('count.companies', companies.list.length)),
    h('p', { class: 'muted' }, t('panel.country.text')),
    h('h3', { class: 'panel-sub' }, t('panel.regions')),
    h('ul', { class: 'nav-list' }, geo.regions.map((r) => {
      const n = companies.byRegion.get(r.id)?.length ?? 0;
      return h('li', {}, h('a', { href: routeFor({ level: 'region', region: r.id }), class: 'nav-item' },
        dot(r.id),
        h('span', { class: 'nav-text' },
          h('strong', {}, t(`region.${r.id}`)),
          h('small', {}, tn('count.states', r.states.length))),
        countBadge(n)));
    })),
    companies.noLocation.length
      ? h('p', { class: 'muted small panel-note' }, t('panel.noLocation', { n: fmtNumber(companies.noLocation.length) }))
      : null);
}

function regionPanel({ view, geo, companies }) {
  const states = geo.states.filter((s) => s.region === view.region)
    .sort((a, b) => compareText(a.name, b.name));
  return h('div', { class: 'panel-body' },
    h('h2', { class: 'panel-title' }, dot(view.region), t(`region.${view.region}`)),
    h('p', { class: 'panel-meta' },
      `${tn('count.states', states.length)} · ${tn('count.companies', companies.byRegion.get(view.region)?.length ?? 0)}`),
    h('h3', { class: 'panel-sub' }, t('panel.states')),
    h('ul', { class: 'nav-list' }, states.map((s) => h('li', {},
      h('a', { href: routeFor({ level: 'state', uf: s.uf }), class: 'nav-item' },
        h('span', { class: 'uf-tag' }, s.uf),
        h('span', { class: 'nav-text' }, h('strong', {}, s.name)),
        countBadge(companies.byUF.get(s.uf)?.length ?? 0))))));
}

function statePanel({ view, geo, stateDoc, companies, openCompany }) {
  const st = geo.states.find((s) => s.uf === view.uf);
  const units = [...stateDoc.units].sort((a, b) => compareText(a.core, b.core));
  const pop = units.reduce((acc, u) => acc + u.pop, 0);
  return h('div', { class: 'panel-body' },
    h('p', { class: 'panel-kicker' }, dot(st.region), t(`region.${st.region}`)),
    h('h2', { class: 'panel-title' }, st.name, h('span', { class: 'uf-tag' }, st.uf)),
    h('p', { class: 'panel-meta' },
      `${t('panel.inhabitants', { n: fmtNumber(pop) })} · ${tn('count.companies', companies.byUF.get(st.uf)?.length ?? 0)}`),
    h('h3', { class: 'panel-sub' }, t('panel.units')),
    h('ul', { class: 'nav-list' }, units.map((u) => h('li', {},
      h('a', { href: routeFor({ level: 'unit', uf: st.uf, unit: u.id }), class: 'nav-item' },
        h('span', { class: `unit-icon unit-icon-${u.type}`, 'aria-hidden': 'true' }),
        h('span', { class: 'nav-text' },
          h('strong', {}, unitName(u)),
          h('small', {}, u.type === 'city' ? t('panel.inhabitants', { n: fmtNumber(u.pop) }) : tn('count.munis', u.munis.length))),
        countBadge(companies.byUnit.get(`${st.uf}/${u.id}`)?.length ?? 0))))),
    noUnitSection(unplaced(st.uf, stateDoc, companies), openCompany));
}

/** Empresas do estado fora de qualquer região do mapa: sem cidade
 *  identificada ou (por segurança) com uma região que o mapa não tem. */
function unplaced(uf, stateDoc, companies) {
  const ids = new Set(stateDoc.units.map((u) => u.id));
  return (companies.byUF.get(uf) ?? []).filter((c) => !c.unit || !ids.has(c.unit));
}

function noUnitSection(list, openCompany) {
  if (!list?.length) return null;
  return h('details', { class: 'no-unit' },
    h('summary', {}, `${t('panel.noUnit')} (${fmtNumber(list.length)})`),
    companyList(list, openCompany));
}

function unitPanel({ view, geo, stateDoc, companies, openCompany }) {
  const st = geo.states.find((s) => s.uf === view.uf);
  const u = stateDoc.units.find((x) => x.id === view.unit);
  const list = companies.byUnit.get(`${st.uf}/${u.id}`) ?? []; // já em ordem alfabética
  const munis = u.munis.map(([, name]) => name);

  return h('div', { class: 'panel-body' },
    h('p', { class: 'panel-kicker' }, dot(st.region),
      h('a', { href: routeFor({ level: 'state', uf: st.uf }) }, st.name)),
    h('h2', { class: 'panel-title' }, unitName(u)),
    h('p', { class: 'panel-meta' },
      `${t('panel.inhabitants', { n: fmtNumber(u.pop) })} · ${tn('count.companies', list.length)}`),
    h('p', { class: 'muted small' }, t(u.type === 'city' ? 'panel.cityNote' : 'panel.groupNote')),
    u.type === 'group'
      ? h('details', { class: 'munis' },
        h('summary', {}, `${t('panel.showMunis')} (${fmtNumber(munis.length)})`),
        h('p', {}, munis.join(', ')))
      : null,
    h('h3', { class: 'panel-sub' }, t('panel.companies')),
    list.length ? companyList(list, openCompany) : h('p', { class: 'empty' }, t('panel.empty')));
}
