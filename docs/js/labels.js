// Rótulos de categorias vindas do database.csv (área de atuação e classe).
// Categorias conhecidas são traduzidas pelo i18n; categorias novas, que
// aparecerem numa atualização da base, são exibidas com o texto original do CSV.

import { tOr, getLang } from './i18n.js';

let areaLabels = {};
let classLabels = {};
let clusterLabels = {};

export function setLabelSources(companies) {
  areaLabels = companies.areaLabels ?? {};
  classLabels = companies.classLabels ?? {};
  clusterLabels = companies.clusterLabels ?? {};
}

export const areaLabel = (key) => tOr(`area.${key}`, areaLabels[key] ?? key);
export const classLabel = (key) => tOr(`class.${key}`, classLabels[key] ?? key);

/** A base tem textos em português e inglês: o português só aparece com o site em PT. */
export const localized = (pt, en) => (getLang() === 'pt' ? pt || en : en || pt) || null;

/** Polo (agrupamento geográfico) das planilhas do Brazil Silicon Roadmap. */
export const clusterLabel = (key) => {
  const label = clusterLabels[key];
  return label ? localized(label.pt, label.en) : key;
};

/** Todas as áreas presentes na base (chaves). */
export function allAreas(companies) {
  const keys = new Set(Object.keys(areaLabels));
  for (const c of companies.list) c.areas.forEach((a) => keys.add(a));
  return [...keys];
}
