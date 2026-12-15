// Mapa interativo em SVG: país -> região -> estado -> cidade/agrupamento.
// Toda a geometria já vem projetada (Mercator) em unidades SVG pelo
// pipeline tools/build_geo.py; aqui só desenhamos e animamos o viewBox.

import { t, getLang } from './i18n.js';
import { generateFloorplan, seedFrom, WIDTHS } from './floorplan.js';
import { drawGraph } from './graph.js';

const NS = 'http://www.w3.org/2000/svg';
// O grafo dos polos só aparece em telas largas (no celular o Brasil ficaria
// pequeno demais); o mesmo limite está no CSS (.layer-graph).
const GRAPH_MEDIA = window.matchMedia('(min-width: 901px)');

// Tons pastel, próximos aos do roadmap.jpeg do Brazil Silicon Roadmap.
export const REGION_COLORS = {
  N: '#a6e88f',
  NE: '#ffab7d',
  CO: '#f9e56f',
  SE: '#b3a2f2',
  S: '#6dd0f5',
};

const UNIT_SHADES = [0, 4, -3, -5]; // variação de luminosidade por cor (ci)
const STATE_SHADES = [0, 4, -3, 7, -4, 2, 9, -1, 5];

function svgEl(tag, attrs = {}, parent = null) {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined && v !== null) node.setAttribute(k, v);
  }
  if (parent) parent.appendChild(node);
  return node;
}

function shade(hex, dl) {
  const n = parseInt(hex.slice(1), 16);
  let r = (n >> 16) / 255;
  let g = ((n >> 8) & 255) / 255;
  let b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let h = 0;
  let s = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
  }
  const nl = Math.min(86, Math.max(24, l * 100 + dl));
  return `hsl(${h.toFixed(0)} ${(s * 100).toFixed(0)}% ${nl.toFixed(0)}%)`;
}

const easeInOut = (x) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2);

export class BrazilMap {
  /**
   * @param {SVGSVGElement} svg
   * @param {object} opts
   * @param {(kind:string,id:string)=>string} opts.describe  texto do tooltip
   * @param {(kind:string,id:string)=>void} opts.onActivate  clique/Enter em um elemento
   * @param {()=>void} opts.onBack  clique direito: volta um nível
   * @param {(uf:string,unitId:string)=>number} opts.unitCount  nº de empresas por unidade
   * @param {HTMLElement} opts.tooltip
   * @param {HTMLElement} opts.soon  balão "Em breve" dos países vizinhos
   * @param {HTMLElement} opts.fitButton  botão "Centralizar" (volta ao enquadramento do nível)
   * @param {()=>number} opts.overlayRight  px cobertos pelo painel no lado direito do mapa
   */
  constructor(svg, opts) {
    this.svg = svg;
    this.opts = opts;
    this.view = { level: 'country' };
    this.unitsUF = null;
    this.raf = 0;
    this.reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  setup(geo) {
    this.geo = geo;
    const pad = 24;
    this.home = [-pad, -pad, geo.width + 2 * pad, geo.height + 2 * pad];
    this.vb = [...this.home];
    this.applyViewBox();
    this.svg.replaceChildren();

    this.statesById = new Map(geo.states.map((s) => [s.uf, s]));
    this.regionsById = new Map(geo.regions.map((r) => [r.id, r]));

    // Ordem das camadas (de baixo para cima). Floorplan do CI, bordas,
    // contornos e rótulos não recebem eventos: os cliques atravessam até os
    // estados/unidades interativos.
    const defs = svgEl('defs', {}, this.svg);
    this.defs = defs;
    // Esfera do planeta atrás do continente (ver drawGlobe): fica nas
    // coordenadas do mapa, então acompanha o zoom e o arraste.
    this.gGlobe = svgEl('g', { class: 'layer-globe', 'aria-hidden': 'true' }, this.svg);
    this.drawGlobe();
    // Países vizinhos: só adorno, abaixo do Brasil (ver setNeighbors)
    this.gNeighbors = svgEl('g', { class: 'layer-neighbors' }, this.svg);
    this.neighborPaths = new Map();
    const root = svgEl('g', { class: 'map-root' }, this.svg);
    this.gStates = svgEl('g', { class: 'layer-states' }, root);
    this.gPcbCountry = svgEl('g', { class: 'layer-pcb pcb-country', 'aria-hidden': 'true' }, root);
    this.gUnits = svgEl('g', { class: 'layer-units' }, root);
    this.gPcbDetail = svgEl('g', { class: 'layer-pcb pcb-detail hidden', 'aria-hidden': 'true' }, root);
    this.gBorders = svgEl('g', { class: 'layer-borders', 'aria-hidden': 'true' }, root);
    this.gUnitBorders = svgEl('g', { class: 'layer-borders', 'aria-hidden': 'true' }, root);
    this.gOutline = svgEl('g', { class: 'layer-outline', 'aria-hidden': 'true' }, root);
    this.hoverPath = svgEl('path', { class: 'hover-outline', 'aria-hidden': 'true' }, root);
    this.gRegions = svgEl('g', { class: 'layer-regions' }, root);
    // Grafo dos polos com os logos (do recorte aberto; ver updateGraph)
    this.gGraph = svgEl('g', { class: 'layer-graph' }, this.svg);
    this.gLabels = svgEl('g', { class: 'layer-labels', 'aria-hidden': 'true' }, this.svg);
    this.gSignature = svgEl('g', { class: 'layer-signature', 'aria-hidden': 'true' }, this.svg);

    this.statePaths = new Map();
    const idxInRegion = {};
    for (const s of geo.states) {
      const i = (idxInRegion[s.region] = (idxInRegion[s.region] ?? -1) + 1);
      const p = svgEl('path', {
        d: s.path,
        class: 'state',
        'data-kind': 'state',
        'data-id': s.uf,
      }, this.gStates);
      p.style.setProperty('--fill', shade(REGION_COLORS[s.region], STATE_SHADES[i % STATE_SHADES.length]));
      this.statePaths.set(s.uf, p);
      svgEl('path', { d: s.path, class: 'border' }, this.gBorders);
    }

    // Floorplan do país inteiro, recortado pelo contorno do Brasil
    const clipBR = svgEl('clipPath', { id: 'clip-pcb-brasil' }, defs);
    for (const r of geo.regions) svgEl('path', { d: r.path }, clipBR);
    this.clipDetail = svgEl('path', {}, svgEl('clipPath', { id: 'clip-pcb-detail' }, defs));
    this.drawFloorplan(this.gPcbCountry, 'clip-pcb-brasil', generateFloorplan([0, 0, geo.width, geo.height], 6, 20261213));
    this.detailKey = null;

    this.regionPaths = new Map();
    for (const r of geo.regions) {
      const p = svgEl('path', {
        d: r.path,
        class: 'region',
        'data-kind': 'region',
        'data-id': r.id,
      }, this.gRegions);
      this.regionPaths.set(r.id, p);
    }

    // Assinatura do autor (posição em placeSignature)
    this.signature = svgEl('text', { class: 'signature', 'text-anchor': 'middle' }, this.gSignature);
    // forma em foco (invisível), só para testar se a assinatura cabe dentro dela
    this.signShape = svgEl('path', { class: 'signature-shape' }, this.gSignature);

    this.bindEvents();
    this.refreshText();
  }

  /**
   * Desenha o floorplan de um CI em dois grupos recortados: blocos e texturas
   * mesclados em "multiply" (viram tons escuros da cor de cada região) e os
   * barramentos de metal em claro, por cima. As larguras dos traços são
   * múltiplos do passo, então o desenho tem o mesmo aspecto em qualquer nível.
   */
  drawFloorplan(layer, clipId, fp) {
    const clip = `url(#${clipId})`;
    const sw = (k) => String(Math.round(WIDTHS[k] * fp.step * 1000) / 1000);
    const ink = svgEl('g', { class: 'die-ink', 'clip-path': clip });
    svgEl('path', { d: fp.blocks, class: 'die-block' }, ink);
    svgEl('path', { d: fp.rows, class: 'die-rows', 'stroke-width': sw('rows'), 'stroke-dasharray': fp.dash }, ink);
    svgEl('path', { d: fp.grid, class: 'die-grid', 'stroke-width': sw('grid') }, ink);
    svgEl('path', { d: fp.gridBold, class: 'die-grid-bold', 'stroke-width': sw('gridBold') }, ink);
    svgEl('path', { d: fp.slices, class: 'die-slices', 'stroke-width': sw('slices') }, ink);
    svgEl('path', { d: fp.bands, class: 'die-bands', 'stroke-width': sw('bands') }, ink);
    svgEl('path', { d: fp.cells, class: 'die-cells' }, ink);
    svgEl('path', { d: fp.outlines, class: 'die-outline', 'stroke-width': sw('outline') }, ink);
    const metal = svgEl('g', { class: 'die-metal', 'clip-path': clip });
    fp.metal.forEach((d, level) => {
      const w = Math.round(WIDTHS.metal[level] * fp.step * 1000) / 1000;
      svgEl('path', { d, class: 'die-bus', 'stroke-width': String(w) }, metal);
    });
    layer.replaceChildren(ink, metal);
  }

  /** Floorplan de detalhe da região/estado em foco (densidade ajustada ao zoom). */
  updateDetailFloorplan(view) {
    const deep = view.level === 'state' || view.level === 'unit';
    const key = deep ? `s:${view.uf}` : view.level === 'region' ? `r:${view.region}` : null;
    if (key === this.detailKey) return false;
    this.detailKey = key;
    this.gPcbDetail.classList.add('hidden');
    if (!key) {
      this.gPcbDetail.replaceChildren();
      return false;
    }
    const shape = deep ? this.statesById.get(view.uf) : this.regionsById.get(view.region);
    const [x, y, w, h] = shape.bbox;
    this.clipDetail.setAttribute('d', shape.path);
    const step = Math.max(w, h) / 160;
    this.drawFloorplan(this.gPcbDetail, 'clip-pcb-detail', generateFloorplan([x, y, w, h], step, seedFrom(key)));
    return true;
  }

  /**
   * Desenha os países da América do Sul em volta do Brasil (data/geo/america-do-sul.json).
   * São só um adorno: ao clicar, mostram o balão "Em breve".
   */
  setNeighbors(doc) {
    this.neighbors = new Map(doc.countries.map((c) => [c.id, c]));
    this.world = null; // limites do zoom passam a incluir a América do Sul
    this.gNeighbors.replaceChildren();
    this.neighborPaths.clear();
    for (const c of doc.countries) {
      const p = svgEl('path', {
        d: c.path,
        class: 'neighbor interactive',
        'data-kind': 'country',
        'data-id': c.id,
        tabindex: '0',
        role: 'button',
      }, this.gNeighbors);
      this.neighborPaths.set(c.id, p);
    }
    this.refreshNeighborText();
    this.drawGlobe();
  }

  /**
   * Esfera atrás da América do Sul, como numa vista em corte do planeta:
   * centrada no continente e com raio que o contém inteiro (Brasil e
   * vizinhos), com o fundo de circuito na superfície.
   */
  drawGlobe() {
    const pts = [[0, 0], [this.geo.width, 0], [0, this.geo.height], [this.geo.width, this.geo.height]];
    if (this.neighborPaths?.size) {
      pts.length = 0;
      const paths = [...this.neighborPaths.values(), ...this.statePaths.values()];
      for (const path of paths) {
        const len = path.getTotalLength();
        const n = Math.max(8, Math.ceil(len / 6));
        for (let i = 0; i < n; i++) {
          const q = path.getPointAtLength((i / n) * len);
          pts.push([q.x, q.y]);
        }
      }
    }
    const xs = pts.map((q) => q[0]);
    const ys = pts.map((q) => q[1]);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
    const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    const r = 1.04 * Math.max(...pts.map(([x, y]) => Math.hypot(x - cx, y - cy)));

    this.defs.querySelector('#globe-shade')?.remove();
    this.defs.querySelector('#globe-circuit')?.remove();
    const grad = svgEl('radialGradient', { id: 'globe-shade', cx: '42%', cy: '38%', r: '62%' }, this.defs);
    for (const [offset, color, op] of [
      [0, '#ffffff', 0.05], [0.7, '#ffffff', 0], [0.92, '#a387e8', 0.08], [1, '#a387e8', 0.16],
    ]) svgEl('stop', { offset, 'stop-color': color, 'stop-opacity': op }, grad);
    const tile = 900;
    const pattern = svgEl('pattern', {
      id: 'globe-circuit', patternUnits: 'userSpaceOnUse', width: tile, height: tile, x: cx, y: cy,
    }, this.defs);
    svgEl('image', { href: 'assets/circuit-bg.svg', width: tile, height: tile }, pattern);

    this.world = null; // o limite do zoom passa a incluir a esfera inteira
    this.gGlobe.replaceChildren();
    svgEl('circle', { class: 'globe-base', cx, cy, r }, this.gGlobe);
    svgEl('circle', { class: 'globe-circuit', cx, cy, r, fill: 'url(#globe-circuit)' }, this.gGlobe);
    svgEl('circle', { class: 'globe-shade', cx, cy, r, fill: 'url(#globe-shade)' }, this.gGlobe);
  }

  /**
   * Passa as empresas para o grafo dos polos (js/graph.js). Cada nível
   * mostra o grafo das empresas do seu recorte, e o enquadramento do nível
   * passa a incluir o grafo inteiro.
   * @param {object} companies  resultado de loadCompanies
   * @param {(id:string)=>string} clusterName  nome do polo no idioma atual
   */
  setGraph(companies, clusterName) {
    this.companies = companies;
    this.clusterName = clusterName;
    this.graphKey = null;
    this.updateGraph(this.view, this.unitDoc);
    this.placeSignature();
    if (this.levelTarget) {
      this.levelTarget = this.targetBox(this.view, this.unitDoc);
      if (!this.userMoved && !this.animating) {
        this.levelBox = this.frame(this.levelTarget);
        this.vb = [...this.levelBox];
        this.applyViewBox();
        this.renderLabels();
      }
    }
  }

  /**
   * Desenha o grafo do recorte de `view`: o país inteiro, a região, o estado
   * ou a cidade/agrupamento aberto. Devolve true se o grafo mudou.
   */
  updateGraph(view, stateDoc) {
    if (!this.companies) return false;
    const key = [view.level, view.region, view.uf, view.unit].join('/');
    if (key === this.graphKey) return false;
    this.graphKey = key;
    const all = this.companies.list;
    let items;
    let box;
    let land;
    if (view.level === 'country') {
      items = all;
      box = [0, 0, this.geo.width, this.geo.height];
      land = this.geo.regions.map((r) => r.path);
    } else if (view.level === 'region') {
      const r = this.regionsById.get(view.region);
      items = all.filter((c) => this.statesById.get(c.uf)?.region === view.region);
      box = r.bbox;
      land = [r.path];
    } else {
      const st = this.statesById.get(view.uf);
      const u = view.level === 'unit' ? stateDoc?.units.find((x) => x.id === view.unit) : null;
      items = all.filter((c) => c.uf === view.uf && (!u || c.unit === u.id));
      box = u ? this.baseBox(view, stateDoc) : st.bbox;
      land = [u ? u.path : st.path];
    }
    this.graph = items.length
      ? drawGraph(this.gGraph, items, {
        box,
        land,
        clusterLabels: this.companies.clusterLabels,
        country: view.level === 'country',
        clusterName: this.clusterName,
      })
      : null;
    if (!this.graph) this.gGraph.replaceChildren();
    const b = this.graph ? this.gGraph.getBBox() : null;
    this.graphBox = b?.width && b?.height ? [b.x, b.y, b.width, b.height] : null;
    this.world = null;
    return true;
  }

  /**
   * Assinatura "Feito por": no país, na posição equivalente à do pôster do
   * Brazil Silicon Roadmap; numa região, num estado ou numa cidade, dentro
   * da região/estado em foco, no maior espaço livre longe dos rótulos
   * principais do nível e das empresas e linhas do grafo.
   */
  placeSignature() {
    const sig = this.signature;
    if (!sig) return;
    const { level, region, uf } = this.view;
    const put = (x, y, size) => {
      sig.setAttribute('x', fmt(x));
      sig.setAttribute('y', fmt(y));
      sig.setAttribute('transform', `rotate(${SIGN_ANGLE} ${fmt(x)} ${fmt(y)})`);
      sig.style.fontSize = size ? `${fmt(size)}px` : '';
      sig.style.strokeWidth = size ? `${fmt((size * SIGN_STROKE) / SIGN_SIZE)}px` : '';
    };
    const deep = level === 'state' || level === 'unit';
    const shape = level === 'region' ? this.regionsById.get(region) : deep ? this.statesById.get(uf) : null;
    if (!shape) {
      sig.removeAttribute('dy');
      put(this.geo.width * 0.455, this.geo.height * 0.35, 0);
      return;
    }
    this.signShape.setAttribute('d', shape.path);
    // Área de busca: a região/o estado (na cidade, a parte dele em foco)
    let area = shape.bbox;
    if (level === 'unit') {
      const [ax, ay, aw, ah] = this.baseBox(this.view, this.unitDoc);
      const [sx, sy, sw, sh] = shape.bbox;
      const x0 = Math.max(ax, sx);
      const y0 = Math.max(ay, sy);
      const x1 = Math.min(ax + aw, sx + sw);
      const y1 = Math.min(ay + ah, sy + sh);
      if (x1 > x0 && y1 > y0) area = [x0, y0, x1 - x0, y1 - y0];
    }
    const k = Math.max(area[2], area[3]) / 1000; // mesma escala do país na tela
    // rótulos principais do nível (estados da região; capital e cidades com
    // empresas), com pontos ao longo da largura do texto
    const avoid = [];
    const label = ([x, y], text, px) => {
      const hw = text.length * px * 0.28 * k;
      for (const tt of [-1, -0.5, 0, 0.5, 1]) avoid.push([x + tt * hw, y]);
    };
    if (level === 'region') {
      for (const s of this.geo.states) if (s.region === region) label(s.label, s.name, 13);
    } else {
      for (const u of this.unitDoc?.units ?? []) {
        if (u.capital || this.opts.unitCount(this.unitDoc.uf, u.id) > 0) label(u.label, unitName(u), 11.5);
      }
    }
    // empresas do recorte e linhas pontilhadas e nomes do grafo
    const inCut = (c) => (deep ? c.uf === uf : this.statesById.get(c.uf)?.region === region);
    for (const c of this.companies?.list ?? []) if (c.pt && inCut(c)) avoid.push(c.pt);
    for (const [x1, y1, x2, y2] of this.graph?.lines ?? []) {
      const n = Math.max(2, Math.ceil(Math.hypot(x2 - x1, y2 - y1) / (8 * k)));
      for (let i = 0; i <= n; i++) avoid.push([x1 + ((x2 - x1) * i) / n, y1 + ((y2 - y1) * i) / n]);
    }
    for (const [x1, y1, x2, y2] of this.graph?.boxes ?? []) {
      for (let i = 0; i <= 6; i++) for (let j = 0; j <= 2; j++) avoid.push([x1 + ((x2 - x1) * i) / 6, y1 + ((y2 - y1) * j) / 2]);
    }
    const best = fitSignature(sig, this.signShape, area, avoid, k);
    const [bx, by, bw, bh] = shape.bbox;
    if (best) put(best.cx, best.cy, best.size);
    else put(shape.label?.[0] ?? bx + bw / 2, shape.label?.[1] ?? by + bh / 2, 0.4 * SIGN_SIZE * k);
  }

  neighborName(id) {
    const c = this.neighbors?.get(id);
    return c ? (c.name[getLang()] ?? c.name.pt) : '';
  }

  refreshNeighborText() {
    for (const [id, p] of this.neighborPaths) {
      p.setAttribute('aria-label', `${this.neighborName(id)} — ${t('map.soon')}`);
    }
  }

  /** Balão "Em breve" sobre o país clicado, no ponto do clique. */
  showSoon(el, clientX, clientY) {
    const bubble = this.opts.soon;
    if (!bubble) return;
    this.hideTooltip();
    clearTimeout(this.soonTimer);
    bubble.replaceChildren();
    const name = document.createElement('strong');
    name.textContent = this.neighborName(el.dataset.id);
    const msg = document.createElement('span');
    msg.textContent = t('map.soon');
    bubble.append(name, msg);
    bubble.hidden = false;
    const host = bubble.offsetParent?.getBoundingClientRect() ?? { left: 0, top: 0, width: innerWidth };
    const half = bubble.offsetWidth / 2;
    const x = Math.min(Math.max(clientX - host.left, half + 6), host.width - half - 6);
    const y = Math.max(clientY - host.top, bubble.offsetHeight + 12);
    bubble.style.left = `${x}px`;
    bubble.style.top = `${y}px`;
    bubble.classList.remove('pop');
    void bubble.offsetWidth; // reinicia a animação
    bubble.classList.add('pop');
    this.soonTimer = setTimeout(() => this.hideSoon(), 2200);
  }

  hideSoon() {
    clearTimeout(this.soonTimer);
    if (this.opts.soon) this.opts.soon.hidden = true;
  }

  setHover(el) {
    // regiões, países vizinhos e logos do grafo não ganham contorno de destaque
    if (!el || el.dataset.kind === 'region' || el.dataset.kind === 'country' || el.dataset.kind === 'company') {
      this.hoverPath.removeAttribute('d');
      return;
    }
    this.hoverPath.setAttribute('d', el.getAttribute('d'));
  }

  bindEvents() {
    this.bindGestures();
    const target = (e) => e.target.closest?.('[data-kind].interactive');

    // Clique com o botão direito volta um nível (ignorado no toque longo).
    let lastPointer = 'mouse';
    this.svg.addEventListener('pointerdown', (e) => {
      lastPointer = e.pointerType;
    });
    this.svg.addEventListener('contextmenu', (e) => {
      if (lastPointer === 'touch' || this.view.level === 'country') return;
      e.preventDefault();
      this.opts.onBack();
    });

    this.svg.addEventListener('click', (e) => {
      if (this.suppressClick) {
        this.suppressClick = false;
        return;
      }
      const el = target(e);
      if (!el) return this.hideSoon();
      if (el.dataset.kind === 'country') return this.showSoon(el, e.clientX, e.clientY);
      this.hideSoon();
      this.opts.onActivate(el.dataset.kind, el.dataset.id);
    });
    this.svg.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const el = target(e);
      if (!el) return;
      e.preventDefault();
      if (el.dataset.kind === 'country') {
        const r = el.getBoundingClientRect();
        return this.showSoon(el, r.left + r.width / 2, r.top + r.height / 2);
      }
      this.opts.onActivate(el.dataset.kind, el.dataset.id);
    });
    this.svg.addEventListener('pointermove', (e) => {
      if (this.svg.classList.contains('dragging')) return;
      const el = target(e);
      if (el !== this.hovered) {
        this.hovered = el;
        this.setHover(el);
      }
      if (!el || e.pointerType === 'touch') return this.hideTooltip();
      this.showTooltip(el, e.clientX, e.clientY);
    });
    this.svg.addEventListener('pointerleave', () => {
      this.hovered = null;
      this.setHover(null);
      this.hideTooltip();
    });
    this.svg.addEventListener('focusin', (e) => {
      const el = target(e);
      if (!el) return;
      this.setHover(el);
      const r = el.getBoundingClientRect();
      this.showTooltip(el, r.left + r.width / 2, r.top + r.height / 2);
    });
    this.svg.addEventListener('focusout', () => {
      this.setHover(null);
      this.hideTooltip();
    });

    let resizeTimer = 0;
    this.resizeObserver = new ResizeObserver(() => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        // sem zoom manual, o enquadramento acompanha o novo tamanho da tela
        if (this.levelTarget && !this.userMoved && !this.animating) {
          this.levelBox = this.frame(this.levelTarget);
          this.vb = [...this.levelBox];
          this.applyViewBox();
        }
        this.renderLabels();
      }, 120);
    });
    this.resizeObserver.observe(this.svg);
  }

  showTooltip(el, clientX, clientY) {
    const tip = this.opts.tooltip;
    const text = this.opts.describe(el.dataset.kind, el.dataset.id);
    if (!text) return this.hideTooltip();
    tip.textContent = text;
    tip.hidden = false;
    const host = tip.offsetParent?.getBoundingClientRect() ?? { left: 0, top: 0, width: innerWidth };
    let x = clientX - host.left + 14;
    const y = clientY - host.top + 16;
    const w = tip.offsetWidth;
    if (x + w > host.width - 8) x = clientX - host.left - w - 14;
    tip.style.transform = `translate(${Math.max(4, x)}px, ${y}px)`;
  }

  hideTooltip() {
    this.opts.tooltip.hidden = true;
  }

  /** Atualiza textos dependentes do idioma (aria-labels, assinatura, rótulos). */
  refreshText() {
    for (const [id, p] of this.regionPaths) p.setAttribute('aria-label', t(`region.${id}`));
    for (const [uf, p] of this.statePaths) p.setAttribute('aria-label', this.statesById.get(uf).name);
    if (this.unitDoc) {
      for (const u of this.unitDoc.units) this.unitPaths.get(u.id)?.setAttribute('aria-label', unitName(u));
    }
    this.refreshNeighborText();
    this.graph?.refreshText();
    this.signature.textContent = t('signature');
    this.placeSignature();
    this.svg.setAttribute('aria-label', t('map.aria'));
    this.renderLabels();
  }

  /**
   * Mostra um nível do mapa.
   * @param {{level:string, region?:string, uf?:string, unit?:string}} view
   * @param {object|null} stateDoc  conteúdo de data/geo/uf/<UF>.json (níveis state/unit)
   */
  show(view, stateDoc = null) {
    this.view = view;
    this.svg.dataset.level = view.level;
    const deep = view.level === 'state' || view.level === 'unit';

    for (const [uf, p] of this.statePaths) {
      const s = this.statesById.get(uf);
      const inRegion = s.region === view.region;
      p.classList.toggle('dim', view.level !== 'country' && !inRegion);
      p.classList.toggle('context', deep && inRegion && uf !== view.uf);
      p.classList.toggle('current', deep && uf === view.uf);
      const interactive = view.level === 'region' ? inRegion : deep ? uf !== view.uf : false;
      this.setInteractive(p, interactive);
    }
    for (const [id, p] of this.regionPaths) {
      this.setInteractive(p, view.level === 'country' || (view.level === 'region' && id !== view.region));
      p.classList.toggle('current', id === view.region);
    }

    if (deep && stateDoc) this.renderUnits(stateDoc);
    else this.clearUnits();

    this.gOutline.replaceChildren();
    if (deep) {
      svgEl('path', { d: this.statesById.get(view.uf).path, class: 'state-outline' }, this.gOutline);
    }
    if (this.unitPaths) {
      const sel = view.level === 'unit' ? this.unitPaths.get(view.unit) : null;
      for (const p of this.unitPaths.values()) p.classList.toggle('selected', p === sel);
      if (sel) svgEl('path', { d: sel.getAttribute('d'), class: 'unit-outline' }, this.gOutline);
    }

    this.updateDetailFloorplan(view);
    this.hovered = null;
    this.setHover(null);
    this.hideTooltip();
    this.hideSoon();
    const changed = this.updateGraph(view, stateDoc);
    this.placeSignature();
    this.levelTarget = this.targetBox(view, stateDoc);
    this.levelBox = this.frame(this.levelTarget);
    this.setUserMoved(false);
    // a assinatura muda de lugar a cada nível: entra sempre no fim do zoom
    return this.zoomTo(this.levelBox, changed, true);
  }

  setInteractive(p, on) {
    p.classList.toggle('interactive', on);
    if (on) {
      p.setAttribute('tabindex', '0');
      p.setAttribute('role', 'button');
    } else {
      p.removeAttribute('tabindex');
      p.removeAttribute('role');
    }
  }

  renderUnits(doc) {
    if (this.unitsUF === doc.uf) return;
    this.clearUnits();
    this.unitsUF = doc.uf;
    this.unitDoc = doc;
    this.unitPaths = new Map();
    const base = REGION_COLORS[this.statesById.get(doc.uf).region];
    for (const u of doc.units) {
      const p = svgEl('path', {
        d: u.path,
        class: `unit unit-${u.type}`,
        'data-kind': 'unit',
        'data-id': u.id,
        'aria-label': unitName(u),
      }, this.gUnits);
      p.style.setProperty('--fill', shade(base, UNIT_SHADES[u.ci % UNIT_SHADES.length]));
      this.setInteractive(p, true);
      this.unitPaths.set(u.id, p);
    }
    // Divisas em duas passadas (contorno escuro e linha clara por cima), para
    // que fiquem visíveis mesmo entre vizinhos de tom parecido.
    for (const cls of ['border border-unit-casing', 'border border-unit']) {
      for (const u of doc.units) svgEl('path', { d: u.path, class: cls }, this.gUnitBorders);
    }
  }

  clearUnits() {
    this.gUnits.replaceChildren();
    this.gUnitBorders.replaceChildren();
    this.unitsUF = null;
    this.unitDoc = null;
    this.unitPaths = null;
  }

  /**
   * Enquadramento do nível: a forma em foco e, em telas largas, o grafo do
   * recorte com uma pequena margem.
   */
  targetBox(view, stateDoc) {
    const base = this.baseBox(view, stateDoc);
    if (!this.graphBox || !GRAPH_MEDIA.matches) return base;
    const pad = 12 * (this.graph?.scale ?? 1);
    const [hx, hy, hw, hh] = base;
    const [gx, gy, gw, gh] = this.graphBox;
    const x0 = Math.min(hx, gx - pad);
    const y0 = Math.min(hy, gy - pad);
    return [x0, y0, Math.max(hx + hw, gx + gw + pad) - x0, Math.max(hy + hh, gy + gh + pad) - y0];
  }

  /** Caixa da forma em foco em cada nível (sem o grafo). */
  baseBox(view, stateDoc) {
    if (view.level === 'region') return padBox(this.regionsById.get(view.region).bbox, 0.06);
    if (view.level === 'state') return padBox(this.statesById.get(view.uf).bbox, 0.08);
    if (view.level === 'unit') {
      const st = padBox(this.statesById.get(view.uf).bbox, 0.08);
      const u = stateDoc?.units.find((x) => x.id === view.unit);
      if (!u) return st;
      // Centraliza a unidade, mas aproxima no máximo 2,5x em relação ao
      // estado: a malha simplificada fica grosseira em zoom muito alto.
      const ub = padBox(u.bbox, 0.5);
      const w = Math.min(st[2], Math.max(ub[2], st[2] / 2.5));
      const hgt = Math.min(st[3], Math.max(ub[3], st[3] / 2.5));
      const cx = ub[0] + ub[2] / 2;
      const cy = ub[1] + ub[3] / 2;
      return [cx - w / 2, cy - hgt / 2, w, hgt];
    }
    return [...this.home];
  }

  applyViewBox() {
    this.svg.setAttribute('viewBox', this.vb.map((v) => v.toFixed(2)).join(' '));
  }

  /**
   * Anima o viewBox até `target`; com `fade` o grafo e com `fadeSignature` a
   * assinatura aparecem só no fim.
   */
  zoomTo(target, fade = false, fadeSignature = fade) {
    cancelAnimationFrame(this.raf);
    clearTimeout(this.labelTimer);
    this.animating = true;
    this.gLabels.classList.add('hidden');
    if (fade) this.gGraph.classList.add('hidden');
    if (fadeSignature) this.gSignature.classList.add('hidden');
    const from = [...this.vb];
    const duration = this.reduceMotion ? 0 : 650;
    return new Promise((resolve) => {
      const start = performance.now();
      const step = (now) => {
        const k = duration ? Math.min(1, (now - start) / duration) : 1;
        const e = easeInOut(k);
        this.vb = from.map((v, i) => v + (target[i] - v) * e);
        this.applyViewBox();
        if (k < 1) {
          this.raf = requestAnimationFrame(step);
        } else {
          this.animating = false;
          this.renderLabels();
          this.gLabels.classList.remove('hidden');
          this.gGraph.classList.remove('hidden');
          this.gSignature.classList.remove('hidden');
          if (this.detailKey) this.gPcbDetail.classList.remove('hidden');
          resolve();
        }
      };
      this.raf = requestAnimationFrame(step);
    });
  }

  // ---------------------------------------------------------------- //
  // Zoom e arraste livres (roda do mouse, arraste, pinça no celular)  //
  // ---------------------------------------------------------------- //

  /** Área máxima visível: Brasil, países vizinhos e a esfera, com margem. */
  worldBox() {
    if (!this.world) {
      let [x0, y0, x1, y1] = [0, 0, this.geo.width, this.geo.height];
      if (this.neighborPaths.size) {
        const b = this.gGlobe.getBBox(); // a esfera já contém o continente inteiro
        if (b.width && b.height) {
          x0 = Math.min(x0, b.x);
          y0 = Math.min(y0, b.y);
          x1 = Math.max(x1, b.x + b.width);
          y1 = Math.max(y1, b.y + b.height);
        }
      }
      if (this.graphBox) {
        const [gx, gy, gw, gh] = this.graphBox;
        x0 = Math.min(x0, gx);
        y0 = Math.min(y0, gy);
        x1 = Math.max(x1, gx + gw);
        y1 = Math.max(y1, gy + gh);
      }
      const pad = 0.03 * Math.max(x1 - x0, y1 - y0);
      this.world = [x0 - pad, y0 - pad, x1 - x0 + 2 * pad, y1 - y0 + 2 * pad];
    }
    return this.world;
  }

  /** Converte um ponto da tela para coordenadas do SVG. */
  clientToSvg(clientX, clientY) {
    const ctm = this.svg.getScreenCTM();
    if (!ctm) return null;
    const p = new DOMPoint(clientX, clientY).matrixTransform(ctm.inverse());
    return [p.x, p.y];
  }

  /**
   * Converte a caixa de conteúdo de um nível no viewBox a usar: mesma
   * proporção da tela, com o conteúdo centralizado na parte do mapa que o
   * painel lateral não cobre.
   */
  frame(box) {
    const r = this.svg.getBoundingClientRect();
    if (!r.width || !r.height) return box;
    const cover = this.opts.overlayRight?.() ?? 0;
    const free = Math.max(r.width - cover, r.width * 0.45);
    const s = Math.min(free / box[2], r.height / box[3]);
    const w = r.width / s;
    const h = r.height / s;
    return [box[0] - (free / s - box[2]) / 2, box[1] - (h - box[3]) / 2, w, h];
  }

  /**
   * Limita o deslocamento à área do mundo. Se a vista for menor que ela, não
   * sai da área; se for maior, a área inteira continua sempre visível.
   */
  clampView([x, y, w, h]) {
    const [wx, wy, ww, wh] = this.worldBox();
    const fit = (v, size, start, span) => (size >= span
      ? Math.min(Math.max(v, start + span - size), start)
      : Math.min(Math.max(v, start), start + span - size));
    return [fit(x, w, wx, ww), fit(y, h, wy, wh), w, h];
  }

  setUserView(vb) {
    this.vb = this.clampView(vb);
    this.applyViewBox();
    this.setUserMoved(true);
    // rótulos têm tamanho em pixels: refaz quando o gesto para
    clearTimeout(this.labelTimer);
    this.labelTimer = setTimeout(() => this.renderLabels(), 140);
  }

  setUserMoved(moved) {
    this.userMoved = moved;
    if (this.opts.fitButton) this.opts.fitButton.hidden = !moved;
  }

  /** Volta ao enquadramento do nível atual (botão "Centralizar"). */
  resetView() {
    if (!this.levelTarget || this.animating) return;
    this.setUserMoved(false);
    this.hideSoon();
    this.levelBox = this.frame(this.levelTarget);
    this.zoomTo(this.levelBox);
  }

  /**
   * Zoom em torno de um ponto da tela. factor > 1 afasta, < 1 aproxima.
   * Afastar vai até mostrar a América do Sul inteira; aproximar, até 2,5x
   * além do enquadramento do nível. Devolve false se já estava no limite.
   */
  zoomAt(clientX, clientY, factor) {
    if (this.animating || !this.geo) return false;
    const pt = this.clientToSvg(clientX, clientY);
    if (!pt) return false;
    const [x, y, w, h] = this.vb;
    const [, , ww, wh] = this.worldBox();
    const maxW = Math.max(w, ww, (wh * w) / h);
    const minW = Math.min(w, (this.levelBox?.[2] ?? w) / 2.5);
    const nw = Math.min(maxW, Math.max(minW, w * factor));
    if (Math.abs(nw - w) < w * 1e-4) return false;
    const k = nw / w;
    this.setUserView([pt[0] - (pt[0] - x) * k, pt[1] - (pt[1] - y) * k, nw, h * k]);
    return true;
  }

  /** Desloca o mapa em pixels de tela. */
  panBy(dxPx, dyPx) {
    if (this.animating) return;
    const s = this.scale();
    const [x, y, w, h] = this.vb;
    this.setUserView([x - dxPx / s, y - dyPx / s, w, h]);
  }

  bindGestures() {
    const svg = this.svg;

    // Roda do mouse (e pinça do touchpad, que chega como wheel + ctrlKey).
    // No limite do zoom o evento segue adiante e a página rola normalmente.
    svg.addEventListener('wheel', (e) => {
      if (this.animating) return e.preventDefault();
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
      const delta = Math.max(-200, Math.min(200, e.deltaY * unit));
      if (this.zoomAt(e.clientX, e.clientY, Math.exp(delta * (e.ctrlKey ? 0.01 : 0.0018)))) {
        e.preventDefault();
        this.hideTooltip();
        this.hideSoon();
      }
    }, { passive: false });

    // Arraste com o botão esquerdo. Um clique curto continua sendo clique.
    let drag = null;
    svg.addEventListener('pointerdown', (e) => {
      this.suppressClick = false;
      if (e.pointerType !== 'mouse' || e.button !== 0) return;
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
    });
    svg.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      if (!(e.buttons & 1)) { drag = null; return; }
      const dx = e.clientX - drag.x;
      const dy = e.clientY - drag.y;
      if (!drag.moved) {
        if (Math.hypot(dx, dy) < 5) return;
        drag.moved = true;
        svg.setPointerCapture(e.pointerId);
        svg.classList.add('dragging');
        this.hideTooltip();
        this.hideSoon();
      }
      drag.x = e.clientX;
      drag.y = e.clientY;
      this.panBy(dx, dy);
    });
    const endDrag = (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      if (drag.moved) this.suppressClick = true; // o clique que segue o arraste não seleciona nada
      drag = null;
      svg.classList.remove('dragging');
    };
    svg.addEventListener('pointerup', endDrag);
    svg.addEventListener('pointercancel', endDrag);

    // Pinça e arraste com dois dedos no celular. Um dedo continua rolando a página.
    let pinch = null;
    const two = (e) => {
      const [a, b] = e.touches;
      return { d: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1,
        x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 };
    };
    svg.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 2) return;
      e.preventDefault();
      pinch = two(e);
      this.hideTooltip();
      this.hideSoon();
    }, { passive: false });
    svg.addEventListener('touchmove', (e) => {
      if (!pinch || e.touches.length !== 2) return;
      e.preventDefault();
      const now = two(e);
      this.panBy(now.x - pinch.x, now.y - pinch.y);
      this.zoomAt(now.x, now.y, pinch.d / now.d);
      pinch = now;
    }, { passive: false });
    const endPinch = (e) => {
      if (e.touches.length < 2) pinch = null;
    };
    svg.addEventListener('touchend', endPinch);
    svg.addEventListener('touchcancel', endPinch);

    this.opts.fitButton?.addEventListener('click', () => this.resetView());
  }

  /** Escala atual: pixels de tela por unidade SVG. */
  scale() {
    const r = this.svg.getBoundingClientRect();
    if (!r.width || !r.height) return 1;
    return Math.min(r.width / this.vb[2], r.height / this.vb[3]);
  }

  renderLabels() {
    if (!this.geo) return;
    this.gLabels.replaceChildren();
    // Rótulos têm tamanho fixo na tela: ao afastar com o zoom livre eles
    // diminuem um pouco e, na vista do continente, somem para não poluir.
    const ratio = this.levelBox ? this.vb[2] / this.levelBox[2] : 1;
    if (ratio > 1.5) return;
    const px = Math.max(0.7, Math.min(1, 1 / ratio)) / this.scale();
    const placed = [];
    const { level } = this.view;

    if (level === 'country') {
      for (const s of this.geo.states) this.placeLabel(placed, s.label, [s.uf], 12 * px, 'lbl-uf', true);
      return;
    }
    if (level === 'region') {
      const states = this.geo.states.filter((s) => s.region === this.view.region);
      for (const s of states) this.placeLabel(placed, s.label, [s.name, s.uf], 13 * px, 'lbl-state', false);
      return;
    }
    if (!this.unitDoc) return;
    const count = (u) => this.opts.unitCount(this.unitDoc.uf, u.id);
    // Ordem de prioridade: unidade aberta, capital, com empresas, população.
    // A capital sempre aparece, mesmo cercada por agrupamentos maiores.
    const units = [...this.unitDoc.units].sort((a, b) => {
      if (a.id === this.view.unit) return -1;
      if (b.id === this.view.unit) return 1;
      return (!!b.capital - !!a.capital) || (count(b) > 0) - (count(a) > 0) || b.pop - a.pop;
    });
    for (const u of units) {
      const n = count(u);
      const texts = u.type === 'city' ? [u.core] : [unitName(u), u.core];
      const cls = `lbl-unit lbl-${u.type}${u.capital ? ' lbl-capital' : ''}`;
      const inside = this.unitPaths?.get(u.id);
      this.placeLabel(placed, u.label, texts, 11.5 * px, cls, u.id === this.view.unit || !!u.capital, n, inside);
    }
  }

  /**
   * Posiciona um rótulo evitando sobreposição. Tenta cada texto em ordem
   * (do mais longo ao mais curto) no ponto do rótulo e, se `inside` (o path
   * da unidade) for dado, em pontos vizinhos que ainda caiam dentro dela.
   * Descarta o rótulo se nada couber (a menos que `force`).
   */
  placeLabel(placed, [x, y], texts, size, cls, force, count = 0, inside = null) {
    const spots = [[0, 0]];
    if (inside) {
      for (const d of [2, 3.4, 5]) {
        for (const [ax, ay] of [[0, -1], [0, 1], [-1, 0], [1, 0], [-0.7, -0.7], [0.7, -0.7], [-0.7, 0.7], [0.7, 0.7]]) {
          const dx = ax * d * size * 1.6;
          const dy = ay * d * size;
          if (isInside(inside, x + dx, y + dy)) spots.push([dx, dy]);
        }
      }
    }
    for (const [dx, dy] of spots) {
      const last = force && dx === 0 && dy === 0 && spots.length === 1;
      if (this.tryLabel(placed, x + dx, y + dy, texts, size, cls, last, count)) return;
    }
    if (force) this.tryLabel(placed, x, y, texts, size, cls, true, count);
  }

  tryLabel(placed, x, y, texts, size, cls, force, count) {
    const g = svgEl('g', { class: `lbl ${cls}` }, this.gLabels);
    let ty = y;
    if (count > 0) {
      const r = size * (0.95 + Math.min(Math.log2(count), 6) * 0.12);
      svgEl('circle', { cx: x, cy: y - r * 0.2, r, class: 'lbl-bubble' }, g);
      const c = svgEl('text', { x, y: y - r * 0.2, class: 'lbl-count', 'font-size': size * 0.95, dy: '0.35em' }, g);
      c.textContent = count;
      ty = y + r + size * 0.85;
    }
    const txt = svgEl('text', { x, y: ty, 'font-size': size, dy: '0.35em' }, g);
    const margin = size * 0.25;
    for (let i = 0; i < texts.length; i += 1) {
      txt.textContent = texts[i];
      const b = g.getBBox();
      const box = [b.x - margin, b.y - margin, b.x + b.width + margin, b.y + b.height + margin];
      const free = !placed.some((o) => box[0] < o[2] && box[2] > o[0] && box[1] < o[3] && box[3] > o[1]);
      if (free || (force && i === texts.length - 1)) {
        placed.push(box);
        return true;
      }
    }
    g.remove();
    return false;
  }
}

const SIGN_ANGLE = -18; // inclinação da assinatura, em graus
const SIGN_SIZE = 37; // fonte e contorno da assinatura no país (iguais a .signature no CSS)
const SIGN_STROKE = 1.4;
const fmt = (v) => Math.round(v * 100) / 100;

/**
 * Procura onde a assinatura cabe inteira dentro de `path` (região/estado),
 * numa grade sobre `area`, começando no tamanho do país (escala `k`) e
 * diminuindo até ter folga dos pontos `avoid`, no mínimo até a metade (para
 * continuar legível). Se nenhum tamanho tiver essa folga, fica o maior que
 * cabe, no ponto mais livre. Devolve {cx, cy, size} ou null.
 */
function fitSignature(sig, path, [ax, ay, aw, ah], avoid, k) {
  sig.setAttribute('dy', '0.35em'); // y no meio da altura do texto
  sig.style.fontSize = '100px';
  const len100 = sig.getComputedTextLength() || 1;
  const rad = (SIGN_ANGLE * Math.PI) / 180;
  const [ux, uy] = [Math.cos(rad), Math.sin(rad)];
  const [px, py] = [-uy, ux];
  const mid = [ax + aw / 2, ay + ah / 2];
  const N = 12;
  let first = null;
  for (let size = SIGN_SIZE * k; size >= (SIGN_SIZE * k) / 2; size *= 0.9) {
    const half = (len100 * size) / 200;
    let found = null;
    for (let i = 0; i < N; i++) {
      for (let j = 0; j < N; j++) {
        const cx = ax + (aw * (i + 0.5)) / N;
        const cy = ay + (ah * (j + 0.5)) / N;
        if (!isInside(path, cx, cy)) continue;
        let fits = true;
        for (const tt of [-1, -0.5, 0.5, 1]) {
          for (const o of [-0.4, 0.4]) {
            if (!isInside(path, cx + ux * tt * half + px * o * size, cy + uy * tt * half + py * o * size)) fits = false;
          }
          if (!fits) break;
        }
        if (!fits) continue;
        // folga até o ponto a evitar mais próximo da linha do texto
        let clear = Infinity;
        for (const [qx, qy] of avoid) {
          const tq = Math.max(-half, Math.min(half, (qx - cx) * ux + (qy - cy) * uy));
          clear = Math.min(clear, Math.hypot(qx - (cx + ux * tq), qy - (cy + uy * tq)));
        }
        const score = Math.min(clear, 4 * size) - 0.2 * Math.hypot(cx - mid[0], cy - mid[1]);
        if (!found || score > found.score) found = { cx, cy, size, clear, score };
      }
    }
    if (found && found.clear >= 0.8 * size) return found;
    first ??= found;
  }
  return first;
}

function isInside(path, x, y) {
  try {
    return path.isPointInFill(new DOMPoint(x, y));
  } catch {
    return true; // navegador sem isPointInFill: aceita o ponto
  }
}

export function unitName(u) {
  return u.type === 'city' ? u.core : t('unit.group', { name: u.core });
}

function padBox([x, y, w, h], f) {
  const p = Math.max(w, h) * f;
  return [x - p, y - p, w + 2 * p, h + 2 * p];
}
