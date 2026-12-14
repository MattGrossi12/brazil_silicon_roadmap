// Grafo dos polos, como no pôster Brazil Silicon Roadmap (roadmap.jpeg):
// de cada polo sai uma linha pontilhada até um nó fora do Brasil, e do nó
// partem raios até os logos das organizações daquele polo.
//
// Tudo é desenhado nas coordenadas do mapa (o Brasil ocupa ~1000 x 990),
// então o grafo acompanha o zoom e o arraste. Só aparece na vista do país.
//
// Para que nenhuma aresta cruze outra, os logos ficam numa moldura em volta
// do Brasil (fileira em cima, coluna à direita, fileira embaixo e coluna à
// esquerda). Cada polo ocupa um trecho contínuo da moldura, na ordem horária
// de ORDER, e o seu nó fica entre o Brasil e esse trecho: os raios de polos
// diferentes ficam em setores separados. A ordem acompanha a posição das
// âncoras, para que as linhas pontilhadas também não se cruzem.

const NS = 'http://www.w3.org/2000/svg';

// Cartões de logo, em unidades do mapa.
const CARD_H = 38;
const CARD_MIN_W = 46;
const CARD_MAX_W = 112;
const CARD_PAD = 4;
const BADGE_R = 11;
const NAME_SIZE = 19; // fonte do nome do polo (igual a .graph-name no CSS)

// Moldura: borda interna dos cartões de cada lado (os cartões ficam do lado
// de fora dela) e espaçamentos ao longo da moldura.
const FRAME = { left: -110, right: 1090, top: -70, bottom: 1060 };
// As fileiras ficam entre as colunas (com folga nas pontas) e as colunas
// vão até os cantos: assim nenhum raio precisa passar por cartões alheios.
const ROW_SPAN = [FRAME.left + 34, FRAME.right - 34]; // x das fileiras
const COL_SPAN = [FRAME.top - CARD_H + 4, FRAME.bottom + CARD_H - 4]; // y das colunas
const CARD_SPACING = 7; // entre cartões do mesmo polo
const CLUSTER_GAP = 22; // mínimo entre polos vizinhos

/**
 * Polos em ordem horária a partir do canto inferior esquerdo, com a cor e o
 * lugar preferido na moldura: lado ('left', 'top', 'right', 'bottom') e a
 * coordenada do centro do trecho (y nas colunas, x nas fileiras). Os
 * cartões se acomodam a partir daí sem sair da ordem. Polos novos, que
 * apareçam numa atualização do database.csv, vão para o fim da ordem.
 */
const ORDER = [
  ['interior-do-rio-grande-do-sul', '#d83a52', 'left', 1000],
  ['porto-alegre-e-proximidades', '#e8b41f', 'left', 850],
  ['curitiba-e-proximidades', '#a05be0', 'left', 600],
  ['interior-de-sao-paulo', '#2a62d8', 'left', 450],
  ['manaus', '#3f6fe0', 'top', 0],
  ['brasilia', '#e0403a', 'top', 650],
  ['campina-grande', '#3554b8', 'top', 1000],
  ['salvador', '#1f9fd6', 'right', 160],
  ['belo-horizonte-e-proximidades', '#6fb52c', 'right', 280],
  ['interior-de-minas-gerais', '#e8533a', 'right', 420],
  ['sao-jose-dos-campos-e-proximidades', '#2fb5e8', 'right', 590],
  ['campinas-e-proximidades', '#2a86d6', 'right', 860],
  ['florianopolis', '#3dbb57', 'bottom', 600],
];
const AUTO_COLORS = ['#e0403a', '#3f6fe0', '#3dbb57', '#e8b41f', '#a05be0', '#2fb5e8', '#e8533a'];

function el(tag, attrs = {}, parent = null) {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined && v !== null) node.setAttribute(k, v);
  }
  if (parent) parent.appendChild(node);
  return node;
}

const fmt = (v) => Math.round(v * 100) / 100;

/**
 * Máscara do Brasil em baixa resolução (1 px = RES unidades do mapa), para
 * saber se um ponto cai em terra (usada para afastar os nós da costa).
 */
const RES = 4;
function landMask(paths, [w, h]) {
  const cw = Math.ceil(w / RES) + 2;
  const ch = Math.ceil(h / RES) + 2;
  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.scale(1 / RES, 1 / RES);
  ctx.lineWidth = RES * 3; // engorda o contorno: o nó não encosta na costa
  for (const d of paths) {
    const p = new Path2D(d);
    ctx.fill(p);
    ctx.stroke(p);
  }
  const data = ctx.getImageData(0, 0, cw, ch).data;
  return (x, y) => {
    const i = Math.floor(x / RES);
    const j = Math.floor(y / RES);
    if (i < 0 || j < 0 || i >= cw || j >= ch) return false;
    return data[(j * cw + i) * 4 + 3] > 0;
  };
}

function cardSize(c) {
  const ratio = c.logo ? c.logo.w / c.logo.h : 2.6;
  const w = Math.min(CARD_MAX_W, Math.max(CARD_MIN_W, (CARD_H - 2 * CARD_PAD) * ratio + 2 * CARD_PAD));
  const h = c.logo ? Math.min(CARD_H, (w - 2 * CARD_PAD) / ratio + 2 * CARD_PAD) : CARD_H;
  return [w, Math.max(h, 26)];
}

// Lados da moldura em ordem horária, a partir do canto inferior esquerdo:
// comprimento, normal para dentro, medida do cartão ao longo do lado, centro
// do cartão na posição s do lado e posição s de uma coordenada do mapa.
const SIDES = {
  left: { // coluna da esquerda, de baixo para cima
    len: COL_SPAN[1] - COL_SPAN[0], normal: [1, 0], along: (w, h) => h,
    center: (s, w, h) => [FRAME.left - w / 2, COL_SPAN[1] - s - h / 2],
    at: (v) => COL_SPAN[1] - v,
  },
  top: { // fileira de cima, da esquerda para a direita
    len: ROW_SPAN[1] - ROW_SPAN[0], normal: [0, 1], along: (w) => w,
    center: (s, w, h) => [ROW_SPAN[0] + s + w / 2, FRAME.top - h / 2],
    at: (v) => v - ROW_SPAN[0],
  },
  right: { // coluna da direita, de cima para baixo
    len: COL_SPAN[1] - COL_SPAN[0], normal: [-1, 0], along: (w, h) => h,
    center: (s, w, h) => [FRAME.right + w / 2, COL_SPAN[0] + s + h / 2],
    at: (v) => v - COL_SPAN[0],
  },
  bottom: { // fileira de baixo, da direita para a esquerda
    len: ROW_SPAN[1] - ROW_SPAN[0], normal: [0, -1], along: (w) => w,
    center: (s, w, h) => [ROW_SPAN[1] - s - w / 2, FRAME.bottom + h / 2],
    at: (v) => ROW_SPAN[1] - v,
  },
};
const SIDE_ORDER = ['left', 'top', 'right', 'bottom'];

/**
 * Percorre a moldura colocando os cartões em sequência, cada polo a partir
 * do seu lugar preferido (ou logo depois do polo anterior, se ele ainda
 * ocupa esse lugar). `pull` (0 a 1) aproxima os lugares preferidos do início
 * quando não cabe tudo. Devolve null se não couber.
 */
function walk(clusters, pull) {
  let side = 0;
  let s = 0;
  const out = [];
  for (const [i, k] of clusters.entries()) {
    if (i > 0) s += CLUSTER_GAP;
    if (k.place) {
      // início desejado: centro preferido menos metade do trecho
      const want = SIDE_ORDER.indexOf(k.place[0]);
      const sd = SIDES[k.place[0]];
      const len = k.items.reduce((a, c) => a + sd.along(...cardSize(c)) + CARD_SPACING, -CARD_SPACING);
      const start = Math.max(0, sd.at(k.place[1]) * (1 - pull) - len / 2);
      if (want > side) {
        side = want;
        s = start;
      } else if (want === side) {
        s = Math.max(s, start);
      }
    }
    const cards = [];
    for (const c of k.items) {
      const [w, h] = cardSize(c);
      let along = SIDES[SIDE_ORDER[side]].along(w, h);
      while (s + along > SIDES[SIDE_ORDER[side]].len) {
        side += 1;
        s = 0;
        if (side >= SIDE_ORDER.length) return null;
        along = SIDES[SIDE_ORDER[side]].along(w, h);
      }
      const [x, y] = SIDES[SIDE_ORDER[side]].center(s, w, h);
      cards.push({ c, x, y, w, h, side: SIDE_ORDER[side] });
      s += along + CARD_SPACING;
    }
    out.push(cards);
  }
  return out;
}

/** Posição dos cartões e dos nós de todos os polos. */
function layout(clusters, isLand) {
  let placed = null;
  for (let pull = 0; pull <= 1 && !placed; pull += 0.05) placed = walk(clusters, pull);
  if (!placed) {
    console.warn('Grafo: os logos não cabem na moldura');
    return [];
  }

  clusters.forEach((k, i) => {
    const cards = placed[i];
    // pontos da borda interna de cada cartão (o lado virado para o Brasil)
    const pts = cards.map((p) => {
      const [nx, ny] = SIDES[p.side].normal;
      return [p.x + (nx * p.w) / 2, p.y + (ny * p.h) / 2];
    });
    const cx = pts.reduce((a, p) => a + p[0], 0) / pts.length;
    const cy = pts.reduce((a, p) => a + p[1], 0) / pts.length;
    let nx = cards.reduce((a, p) => a + SIDES[p.side].normal[0], 0);
    let ny = cards.reduce((a, p) => a + SIDES[p.side].normal[1], 0);
    const nl = Math.hypot(nx, ny) || 1;
    nx /= nl;
    ny /= nl;
    // nó para dentro da moldura, mais fundo nos polos com muitos cartões
    // (assim o leque abre); mas nem o nó nem os raios sobre o Brasil
    const spanR = Math.max(...pts.map(([x, y]) => Math.hypot(x - cx, y - cy)));
    const crossesLand = (hx, hy) => isLand(hx, hy) || pts.some(([px, py]) => {
      for (let t = 0.05; t < 1; t += 0.05) if (isLand(hx + (px - hx) * t, hy + (py - hy) * t)) return true;
      return false;
    });
    let depth = 55 + 0.38 * spanR;
    while (depth > 30 && crossesLand(cx + nx * depth, cy + ny * depth)) depth -= 6;
    k.hub = [cx + nx * depth, cy + ny * depth];

    // O número fica logo antes do meio da borda virada para o Brasil e o raio
    // termina nele: como o nó está do lado de dentro, o raio nunca entra na
    // faixa dos cartões.
    k.cards = cards.map((p, i) => {
      const [sx, sy] = SIDES[p.side].normal;
      const bx = pts[i][0] + sx * (BADGE_R + 1);
      const by = pts[i][1] + sy * (BADGE_R + 1);
      const ddx = bx - k.hub[0];
      const ddy = by - k.hub[1];
      const dl = Math.hypot(ddx, ddy) || 1;
      return { ...p, bx, by, ex: bx - (ddx / dl) * BADGE_R, ey: by - (ddy / dl) * BADGE_R };
    });
  });
  return clusters;
}

/** Os segmentos se cruzam (fora das pontas)? */
function segsCross([x1, y1, x2, y2], [x3, y3, x4, y4]) {
  const d = (x2 - x1) * (y4 - y3) - (y2 - y1) * (x4 - x3);
  if (Math.abs(d) < 1e-9) return false;
  const t = ((x3 - x1) * (y4 - y3) - (y3 - y1) * (x4 - x3)) / d;
  const u = ((x3 - x1) * (y2 - y1) - (y3 - y1) * (x2 - x1)) / d;
  return t > 1e-6 && t < 1 - 1e-6 && u > 1e-6 && u < 1 - 1e-6;
}

/**
 * Posição do nome do polo: ao longo da linha pontilhada, o mais perto do nó
 * possível sem encostar em outro nome nem nos cartões. Devolve o centro
 * (x, y), o ângulo do texto (sempre legível, da esquerda para a direita) e
 * a caixa ocupada.
 */
function namePlacement(anchor, hub, len, taken) {
  const [hx, hy] = hub;
  const dist = Math.hypot(anchor[0] - hx, anchor[1] - hy) || 1;
  let ux = (anchor[0] - hx) / dist;
  let uy = (anchor[1] - hy) / dist;
  const toward = [ux, uy];
  if (ux < 0) {
    ux = -ux;
    uy = -uy;
  }
  const angle = (Math.atan2(uy, ux) * 180) / Math.PI;
  // o texto fica acima da linha: deslocado meia altura para o lado de cima
  const ox = uy * NAME_SIZE * 0.6;
  const oy = -ux * NAME_SIZE * 0.6;
  const boxAt = (d) => {
    const x = hx + toward[0] * d;
    const y = hy + toward[1] * d;
    const hw = (Math.abs(ux) * len) / 2 + (Math.abs(uy) * NAME_SIZE) / 2;
    const hh = (Math.abs(uy) * len) / 2 + (Math.abs(ux) * NAME_SIZE) / 2;
    return { x, y, box: [x + ox - hw, y + oy - hh, x + ox + hw, y + oy + hh] };
  };
  const first = len / 2 + 24;
  let best = null;
  for (let d = first; d <= Math.max(first, dist - len / 2 - 10); d += 12) {
    const cand = boxAt(d);
    if (!taken.some((o) => cand.box[0] < o[2] && o[0] < cand.box[2] && cand.box[1] < o[3] && o[1] < cand.box[3])) {
      best = cand;
      break;
    }
  }
  best ??= boxAt(Math.min(first, dist / 2));
  taken.push(best.box);
  return { ...best, angle };
}

/**
 * Desenha o grafo em `layer`.
 * @param {SVGGElement} layer
 * @param {object} companies  resultado de loadCompanies
 * @param {object} opts
 * @param {number[]} opts.size  [largura, altura] do Brasil em unidades do mapa
 * @param {string[]} opts.land  paths do contorno do Brasil (as regiões)
 * @param {(id:string)=>string} opts.clusterName  nome do polo no idioma atual
 */
export function drawGraph(layer, companies, { size, land, clusterName }) {
  layer.replaceChildren();
  const groups = new Map();
  for (const c of companies.list) {
    if (!c.cluster) continue;
    if (!groups.has(c.cluster)) groups.set(c.cluster, []);
    groups.get(c.cluster).push(c);
  }
  const known = new Map(ORDER.map(([id, color, side, at]) => [id, { color, place: [side, at] }]));
  const ids = [...ORDER.map(([id]) => id), ...[...groups.keys()].filter((id) => !known.has(id))];
  let auto = 0;
  const clusters = ids
    .filter((id) => groups.has(id) && companies.clusterLabels[id]?.anchor)
    .map((id) => {
      const info = companies.clusterLabels[id];
      const items = [...groups.get(id)].sort((a, b) => (a.number ?? 999) - (b.number ?? 999) || a.name.localeCompare(b.name));
      const names = [info.pt ?? id, info.en ?? id];
      return {
        id,
        anchor: info.anchor,
        color: known.get(id)?.color ?? AUTO_COLORS[auto++ % AUTO_COLORS.length],
        place: known.get(id)?.place,
        items,
        nameLength: Math.max(...names.map((s) => s.length)) * NAME_SIZE * 0.56,
      };
    });
  layout(clusters, landMask(land, size));

  const gLinks = el('g', { class: 'graph-links' }, layer);
  const gCards = el('g', { class: 'graph-cards' }, layer);
  const gHubs = el('g', { class: 'graph-hubs' }, layer);
  const nameNodes = [];
  const edges = [];
  // caixas já ocupadas (cartões e nomes), para os nomes não se sobreporem
  const taken = clusters.flatMap((k) => (k.cards ?? []).map((p) => [p.x - p.w / 2, p.y - p.h / 2, p.x + p.w / 2, p.y + p.h / 2]));

  for (const k of clusters) {
    if (!k.hub) continue;
    const { anchor, color } = k;
    const [hx, hy] = k.hub;
    const g = el('g', { class: 'graph-cluster', 'data-cluster': k.id, style: `--c:${color}` }, gLinks);

    // linha pontilhada do polo até o nó
    el('line', { x1: anchor[0], y1: anchor[1], x2: fmt(hx), y2: fmt(hy), class: 'graph-connector-casing' }, g);
    el('line', { x1: anchor[0], y1: anchor[1], x2: fmt(hx), y2: fmt(hy), class: 'graph-connector' }, g);
    edges.push([k.id, [anchor[0], anchor[1], hx, hy]]);

    // nome do polo ao longo da linha, perto do nó
    const np = namePlacement(anchor, k.hub, k.nameLength, taken);
    const name = el('text', {
      x: fmt(np.x), y: fmt(np.y), dy: '-0.6em', class: 'graph-name', 'text-anchor': 'middle',
      transform: `rotate(${fmt(np.angle)} ${fmt(np.x)} ${fmt(np.y)})`,
    }, g);
    nameNodes.push([name, k.id]);

    for (const p of k.cards) {
      const { c, x, y, w, h, bx, by, ex, ey } = p;
      el('line', { x1: fmt(hx), y1: fmt(hy), x2: fmt(ex), y2: fmt(ey), class: 'graph-spoke' }, g);
      edges.push([k.id, [hx, hy, ex, ey]]);

      const card = el('g', {
        class: `graph-card interactive${c.logo?.dark ? ' dark' : ''}`,
        'data-kind': 'company',
        'data-id': c.id,
        tabindex: '0',
        role: 'button',
        'aria-label': c.name,
        style: `--c:${color}`,
      }, gCards);
      el('rect', {
        x: fmt(x - w / 2), y: fmt(y - h / 2), width: fmt(w), height: fmt(h), rx: 6, class: 'graph-card-bg',
      }, card);
      if (c.logo) {
        el('image', {
          href: c.logo.src,
          x: fmt(x - w / 2 + CARD_PAD),
          y: fmt(y - h / 2 + CARD_PAD),
          width: fmt(w - 2 * CARD_PAD),
          height: fmt(h - 2 * CARD_PAD),
          preserveAspectRatio: 'xMidYMid meet',
        }, card);
      } else {
        // sem logo: o nome, em até duas linhas
        const words = c.name.split(/\s+/);
        const half = Math.ceil(words.length / 2);
        const lines = words.length > 2 ? [words.slice(0, half).join(' '), words.slice(half).join(' ')] : [c.name];
        const txt = el('text', { x: fmt(x), y: fmt(y), class: 'graph-card-name', 'text-anchor': 'middle' }, card);
        lines.forEach((line, i) => {
          const span = el('tspan', { x: fmt(x), dy: i === 0 ? `${0.35 - (lines.length - 1) * 0.55}em` : '1.1em' }, txt);
          span.textContent = line;
        });
      }
      // número na ponta do raio, na borda do cartão
      el('circle', { cx: fmt(bx), cy: fmt(by), r: BADGE_R, class: 'graph-badge' }, card);
      const num = el('text', { x: fmt(bx), y: fmt(by), dy: '0.36em', class: 'graph-badge-num', 'text-anchor': 'middle' }, card);
      num.textContent = c.number ?? '';
    }

    const gh = el('g', { style: `--c:${color}` }, gHubs);
    el('circle', { cx: anchor[0], cy: anchor[1], r: 5, class: 'graph-anchor' }, gh);
    el('circle', { cx: fmt(hx), cy: fmt(hy), r: 7, class: 'graph-hub' }, gh);
  }

  // Aviso para quem editar ORDER: arestas de polos diferentes não devem se cruzar.
  for (let i = 0; i < edges.length; i++) {
    for (let j = i + 1; j < edges.length; j++) {
      if (edges[i][0] !== edges[j][0] && segsCross(edges[i][1], edges[j][1])) {
        console.warn(`Grafo: arestas de ${edges[i][0]} e ${edges[j][0]} se cruzam; reveja ORDER em graph.js`);
      }
    }
  }

  const refreshText = () => {
    for (const [node, id] of nameNodes) node.textContent = clusterName(id);
  };
  refreshText();
  return { refreshText };
}
