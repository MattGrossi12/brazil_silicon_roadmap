// Diálogo de detalhes de uma empresa (compartilhado entre mapa e busca).

import { h, safeUrl, displayHost } from './dom.js';
import { t } from './i18n.js';
import { REGION_COLORS } from './map.js';
import { areaLabel, classLabel, clusterLabel, localized } from './labels.js';

let dialog;
let current = null;
let onViewOnMap = () => {};
let unitLabel = () => null;

export function setupCompanyDialog(el, opts) {
  dialog = el;
  onViewOnMap = opts.onViewOnMap;
  unitLabel = opts.unitLabel;
  dialog.addEventListener('click', (e) => {
    // clique no backdrop fecha
    if (e.target === dialog) dialog.close();
  });
  dialog.addEventListener('close', () => {
    current = null;
  });
  document.addEventListener('langchange', () => {
    if (current && dialog.open) render(current);
  });
}

export function openCompany(company) {
  current = company;
  render(company);
  if (!dialog.open) dialog.showModal();
  dialog.querySelector('.dialog-close')?.focus();
}

function field(labelKey, value) {
  if (value === undefined || value === null || value === '') return null;
  return [h('dt', {}, t(labelKey)), h('dd', {}, value)];
}

function render(c) {
  const links = [
    ['company.site', safeUrl(c.site)],
    ...(c.sources ?? []).map((url) => ['company.source', safeUrl(url)]),
    ['LinkedIn', safeUrl(c.linkedin)],
    ['Instagram', safeUrl(c.instagram)],
  ].filter(([, url]) => url);
  const description = localized(c.description, c.descriptionEn);
  const orgType = localized(c.orgType, c.orgTypeEn);
  const cluster = c.cluster
    ? `${clusterLabel(c.cluster)}${c.approx ? ` (${t('company.approx')})` : ''}`
    : null;

  const location = [c.city, c.uf].filter(Boolean).join(' / ');
  const mapUnit = unitLabel(c);
  const fpga = c.fpga === true ? t('common.yes') : c.fpga === false ? t('common.no') : null;

  const body = h('div', { class: 'dialog-body' },
    h('header', { class: 'dialog-head' },
      h('span', { class: 'region-dot', style: `--dot:${REGION_COLORS[c.region] ?? '#999'}`, 'aria-hidden': 'true' }),
      h('div', {},
        h('h2', { id: 'company-title' }, c.name),
        c.legalName && c.legalName !== c.name ? h('p', { class: 'muted' }, c.legalName) : null),
      h('button', { class: 'dialog-close', type: 'button', 'aria-label': t('company.close'), onclick: () => dialog.close() }, '×')),
    h('div', { class: 'chips' },
      c.areas.map((a) => h('span', { class: 'chip chip-area' }, areaLabel(a))),
      c.fpga === true ? h('span', { class: 'chip chip-fpga' }, 'FPGA') : null),
    description ? h('p', { class: 'company-desc' }, description) : null,
    h('dl', { class: 'company-fields' },
      field('company.location', location || t('company.noLocation')),
      field('company.classe', orgType ?? (c.classe ? classLabel(c.classe) : null)),
      field('company.cluster', cluster),
      field('company.mapUnit', mapUnit),
      field('company.segment', c.segment),
      field('company.unitType', c.siteType),
      field('company.size', c.size ? t(`size.${c.size}`) : null),
      field('company.fpga', fpga),
      field('company.cnpj', c.cnpj)),
    links.length
      ? h('div', { class: 'company-links' },
        h('h3', {}, t('company.links')),
        h('ul', {}, links.map(([label, url]) => h('li', {},
          h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' },
            h('span', { class: 'link-label' }, label.includes('.') ? t(label) : label),
            h('span', { class: 'link-host' }, displayHost(url)))))))
      : null,
    h('footer', { class: 'dialog-foot' },
      c.unit
        ? h('button', {
          class: 'btn btn-primary',
          type: 'button',
          onclick: () => {
            dialog.close();
            onViewOnMap(c);
          },
        }, t('company.viewOnMap'))
        : null));

  dialog.setAttribute('aria-labelledby', 'company-title');
  dialog.replaceChildren(body);
}
