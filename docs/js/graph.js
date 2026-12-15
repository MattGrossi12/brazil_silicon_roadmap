// Grafo dos polos, como no pôster Brazil Silicon Roadmap (roadmap.jpeg):
// de cada polo sai uma linha pontilhada até um nó fora do Brasil, e do nó
// partem raios até os logos das organizações daquele polo.
//
// Cada nível do mapa tem o seu grafo: o país inteiro, ou só as empresas da
// região, do estado ou da cidade/agrupamento aberto. O layout é calculado
// num espaço normalizado em que a forma em foco mede 1000 unidades no lado
// maior (no país, as próprias coordenadas do mapa) e desenhado num grupo
// com translate/scale: o grafo acompanha o zoom e o arraste e tem na tela o
// mesmo tamanho em qualquer nível.
//
// Para que nenhuma aresta cruze outra, os logos ficam numa moldura em volta
// do Brasil (fileira em cima, coluna à direita, fileira embaixo e coluna à
// esquerda). Cada polo ocupa um trecho contínuo da moldura, na ordem horária
// de ORDER, e o seu nó fica entre o Brasil e esse trecho: os raios de polos
// diferentes ficam em setores separados. A ordem acompanha a posição das
// âncoras, para que as linhas pontilhadas também não se cruzem.

const NS = 'http://www.w3.org/2000/svg';

// Cartões de logo, em unidades do mapa. LOGO_SCALE aumenta a imagem do
// logo (a margem interna CARD_PAD fica igual).
const LOGO_SCALE = 1.15;
const CARD_PAD = 4;
const logoBox = (outer) => (outer - 2 * CARD_PAD) * LOGO_SCALE + 2 * CARD_PAD;
const CARD_H = logoBox(38);
const CARD_MIN_W = logoBox(46);
const CARD_MAX_W = logoBox(112);
const CARD_MIN_H = logoBox(26);
const BADGE_R = 11;
const NAME_SIZE = 19; // fonte do nome do polo (igual a .graph-name no CSS)

const UNIT = 1000; // lado maior da forma em foco, no espaço normalizado
const CARD_SPACING = 7; // entre cartões do mesmo polo
const CLUSTER_GAP = 22; // mínimo entre polos vizinhos

/**
 * Vista do país: polos em ordem horária a partir do canto inferior
 * esquerdo, com a cor e o lugar preferido na moldura: lado ('left', 'top',
 * 'right', 'bottom') e a coordenada do centro do trecho (y nas colunas, x
 * nas fileiras). Os cartões se acomodam a partir daí sem sair da ordem.
 * Polos novos, que apareçam numa atualização do database.csv, vão para o
 * fim da ordem. Nos outros níveis o lugar de cada polo sai da direção da
 * sua âncora (ver autoPlaces); a cor continua a desta tabela.
 */
const ORDER = [
  ['interior-do-rio-grande-do-sul', '#d83a52', 'left', 1000],
  ['porto-alegre-e-proximidades', '#e8b41f', 'left', 850],
  ['curitiba-e-proximidades', '#a05be0', 'left', 600],
  ['interior-de-sao-paulo', '#2a62d8', 'left', 450],
  ['manaus', '#3f6fe0', 'top', 0],
  ['brasilia', '#e0403a', 'top', 650],
  ['campina-grande', '#3554b8', 'top', 1000],
  ['salvador', '#1f9fd6', 'right', 60],
  ['belo-horizonte-e-proximidades', '#6fb52c', 'right', 230],
  ['interior-de-minas-gerais', '#e8533a', 'right', 360],
  ['sao-jose-dos-campos-e-proximidades', '#2fb5e8', 'right', 520],
  ['campinas-e-proximidades', '#2a86d6', 'right', 780],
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
 * Máscara da forma em foco em baixa resolução (1 px = RES unidades do
 * espaço normalizado), para saber se um ponto cai sobre ela (usada para
 * afastar os nós da costa/divisa). `paths` estão em coordenadas do mapa.
 */
const RES = 4;
function landMask(paths, [x0, y0], k, [w, h]) {
  const cw = Math.ceil(w / RES) + 2;
  const ch = Math.ceil(h / RES) + 2;
  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.scale(1 / (RES * k), 1 / (RES * k));
  ctx.translate(-x0, -y0);
  ctx.lineWidth = RES * 3 * k; // engorda o contorno: o nó não encosta na borda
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
  return [w, Math.max(h, CARD_MIN_H)];
}

/**
 * Moldura em volta da forma em foco (w x h no espaço normalizado): borda
 * interna dos cartões de cada lado (os cartões ficam do lado de fora dela).
 * As fileiras ficam entre as colunas (com folga nas pontas) e as colunas vão
 * até os cantos: assim nenhum raio precisa passar por cartões alheios.
 *
 * Lados em ordem horária, a partir do canto inferior esquerdo: comprimento,
 * normal para dentro, medida do cartão ao longo do lado, centro do cartão na
 * posição s do lado e posição s de uma coordenada do mapa.
 */
function makeSides(w, h) {
  const FRAME = { left: -110, right: w + 90, top: -70, bottom: h + 90 };
  const ROW_SPAN = [FRAME.left + 34, FRAME.right - 34]; // x das fileiras
  const COL_SPAN = [FRAME.top - CARD_H + 4, FRAME.bottom + CARD_H - 4]; // y das colunas
  return {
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
    FRAME,
  };
  }
const SIDE_ORDER = ['left', 'top', 'right', 'bottom'];

/**
 * Percorre a moldura colocando os cartões em sequência, cada polo a partir
 * do seu lugar preferido (ou logo depois do polo anterior, se ele ainda
 * ocupa esse lugar). `pull` (0 a 1) aproxima os lugares preferidos do início
 * quando não cabe tudo. `order` é a sequência dos lados (sempre em sentido
 * horário, começando por qualquer um). Devolve null se não couber.
 */
function walk(clusters, pull, SIDES, order = SIDE_ORDER) {
  let side = 0;
  let s = 0;
  const out = [];
  for (const [i, k] of clusters.entries()) {
    if (i > 0) s += CLUSTER_GAP;
    if (k.place) {
      // início desejado: centro preferido menos metade do trecho
      const want = order.indexOf(k.place[0]);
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
      let along = SIDES[order[side]].along(w, h);
      while (s + along > SIDES[order[side]].len) {
        side += 1;
        s = 0;
        if (side >= order.length) return null;
        along = SIDES[order[side]].along(w, h);
      }
      const [x, y] = SIDES[order[side]].center(s, w, h);
      cards.push({ c, x, y, w, h, side: order[side] });
      s += along + CARD_SPACING;
    }
    out.push(cards);
  }
  return out;
}

/**
 * Nó e pontas dos raios de cada polo, com os cartões já na moldura
 * (`placed[i]` são os cartões de clusters[i]). Preenche k.hub e k.cards.
 */
function placeHubs(clusters, placed, isLand, SIDES) {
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
    // os raios terminam nos números, logo à frente da borda dos cartões
    const ends = cards.map((p, j) => {
      const [sx, sy] = SIDES[p.side].normal;
      return [pts[j][0] + sx * (BADGE_R + 1), pts[j][1] + sy * (BADGE_R + 1)];
    });
    const crossesLand = (hx, hy) => isLand(hx, hy) || ends.some(([px, py]) => {
      for (let t = 0.02; t < 1; t += 0.02) if (isLand(hx + (px - hx) * t, hy + (py - hy) * t)) return true;
      return false;
    });
    const maxDepth = 55 + 0.38 * spanR;
    let depth = maxDepth;
    while (depth > 30 && crossesLand(cx + nx * depth, cy + ny * depth)) depth -= 6;
    k.hub = [cx + nx * depth, cy + ny * depth];
    // ainda encosta no Brasil: tenta girar a direção do nó, aos poucos
    if (crossesLand(...k.hub)) {
      search: for (const deg of [10, -10, 20, -20, 30, -30, 45, -45]) {
        const a = (deg * Math.PI) / 180;
        const rx = nx * Math.cos(a) - ny * Math.sin(a);
        const ry = nx * Math.sin(a) + ny * Math.cos(a);
        for (let d = maxDepth; d >= 30; d -= 6) {
          if (!crossesLand(cx + rx * d, cy + ry * d)) {
            k.hub = [cx + rx * d, cy + ry * d];
            break search;
          }
        }
      }
    }

    // O número fica logo antes do meio da borda virada para o Brasil e o raio
    // termina nele: como o nó está do lado de dentro, o raio nunca entra na
    // faixa dos cartões.
    k.cards = cards.map((p, j) => {
      const [sx, sy] = SIDES[p.side].normal;
      const bx = pts[j][0] + sx * (BADGE_R + 1);
      const by = pts[j][1] + sy * (BADGE_R + 1);
      const ddx = bx - k.hub[0];
      const ddy = by - k.hub[1];
      const dl = Math.hypot(ddx, ddy) || 1;
      return { ...p, bx, by, ex: bx - (ddx / dl) * BADGE_R, ey: by - (ddy / dl) * BADGE_R };
    });
  });
}

/** Arestas de um polo: a linha pontilhada e os raios. */
const edgesOf = (k) => [
  [k.anchor[0], k.anchor[1], k.hub[0], k.hub[1]],
  ...k.cards.map((p) => [k.hub[0], k.hub[1], p.ex, p.ey]),
];

/** Quantos pares de arestas de polos diferentes se cruzam. */
function crossCount(clusters) {
  const edges = clusters.map(edgesOf);
  let n = 0;
  for (let i = 0; i < edges.length; i++) {
    for (let j = i + 1; j < edges.length; j++) {
      for (const a of edges[i]) for (const b of edges[j]) if (segsCross(a, b)) n++;
    }
  }
  return n;
}

/** Se o segmento passa pelo retângulo (centro x, y; w x h), por Liang-Barsky. */
function segHitsRect([x1, y1, x2, y2], { x, y, w, h }) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  let t0 = 0;
  let t1 = 1;
  for (const [p, q] of [[-dx, x1 - (x - w / 2)], [dx, x + w / 2 - x1], [-dy, y1 - (y - h / 2)], [dy, y + h / 2 - y1]]) {
    if (Math.abs(p) < 1e-9) {
      if (q < 0) return false;
    } else {
      const r = q / p;
      if (p < 0) t0 = Math.max(t0, r);
      else t1 = Math.min(t1, r);
      if (t0 > t1) return false;
    }
  }
  return true;
}

/**
 * Defeitos dos raios: quantos passam por um cartão que não é o seu ou por
 * cima da forma em foco.
 */
function spokeFaults(clusters, isLand) {
  const cards = clusters.flatMap((k) => k.cards);
  let n = 0;
  for (const k of clusters) {
    for (const p of k.cards) {
      const seg = [k.hub[0], k.hub[1], p.ex, p.ey];
      for (const q of cards) if (q !== p && segHitsRect(seg, q)) n++;
      for (let t = 0.02; t < 1; t += 0.02) {
        if (isLand(seg[0] + (seg[2] - seg[0]) * t, seg[1] + (seg[3] - seg[1]) * t)) {
          n++;
          break;
        }
      }
    }
  }
  return n;
}

const EXHAUSTIVE = 5; // até quantos polos a layout testa todas as ordens

function* permutations(items) {
  if (items.length <= 1) {
    yield [...items];
    return;
  }
  for (let i = 0; i < items.length; i++) {
    const rest = [...items.slice(0, i), ...items.slice(i + 1)];
    for (const p of permutations(rest)) yield [items[i], ...p];
  }
}

/**
 * Posição dos cartões e dos nós de todos os polos. Na vista do país a ordem
 * e os lugares são os de ORDER. Nos outros níveis (`auto`) a volta na moldura
 * pode começar por qualquer lado e a ordem dos polos é ajustada trocando
 * vizinhos: fica a combinação sem arestas cruzadas que acomoda os polos mais
 * perto dos seus lugares preferidos (k.target). `clusters` é reordenado.
 */
function layout(clusters, isLand, SIDES, auto = false) {
  if (!auto) {
    let placed = null;
    for (let pull = 0; pull <= 1 && !placed; pull += 0.05) placed = walk(clusters, pull, SIDES);
    if (!placed) {
      console.warn('Grafo: os logos não cabem na moldura');
      return;
    }
    placeHubs(clusters, placed, isLand, SIDES);
    return;
  }

  // custo de uma ordem: cruzamentos, depois raios por cartões alheios ou
  // sobre a forma, depois aperto, depois distância
  const evaluate = (seq, order) => {
    for (let pull = 0; pull <= 1; pull += 0.05) {
      const p = walk(seq, pull, SIDES, order);
      if (!p) continue;
      placeHubs(seq, p, isLand, SIDES);
      const dev = seq.reduce((a, k, i) => {
        const mx = p[i].reduce((v, q) => v + q.x, 0) / p[i].length;
        const my = p[i].reduce((v, q) => v + q.y, 0) / p[i].length;
        return a + Math.hypot(mx - k.target[0], my - k.target[1]) * p[i].length;
      }, 0);
      return { score: crossCount(seq) * 1e10 + spokeFaults(seq, isLand) * 1e9 + pull * 1e7 + dev, seq, order, p };
    }
    return null;
  };
  let best = null;
  for (let r = 0; r < SIDE_ORDER.length; r++) {
    const order = [...SIDE_ORDER.slice(r), ...SIDE_ORDER.slice(0, r)];
    const pos = (k) => order.indexOf(k.place[0]) * 1e5 + SIDES[k.place[0]].at(k.place[1]);
    let cur = null;
    if (clusters.length <= EXHAUSTIVE) {
      // poucos polos: todas as ordens
      for (const seq of permutations(clusters)) {
        const cand = evaluate(seq, order);
        if (cand && (!cur || cand.score < cur.score)) cur = cand;
      }
    } else {
      cur = evaluate([...clusters].sort((a, b) => pos(a) - pos(b)), order);
    }
    // troca de vizinhos enquanto melhorar
    for (let round = 0; cur && clusters.length > EXHAUSTIVE && round < 30; round++) {
      let improved = false;
      for (let i = 0; i + 1 < cur.seq.length; i++) {
        const seq = [...cur.seq];
        [seq[i], seq[i + 1]] = [seq[i + 1], seq[i]];
        const cand = evaluate(seq, order);
        if (cand && cand.score < cur.score - 1e-6) {
          cur = cand;
          improved = true;
        }
      }
      if (!improved) break;
    }
    if (cur && (!best || cur.score < best.score)) best = cur;
  }
  if (!best) {
    console.warn('Grafo: os logos não cabem na moldura');
    return;
  }
  clusters.splice(0, clusters.length, ...best.seq);
  placeHubs(clusters, best.p, isLand, SIDES);
}

/**
 * Lugar preferido de cada polo fora da vista do país: o ponto da moldura na
 * direção da âncora, vista do centro das âncoras. Assim os polos se
 * espalham pela moldura mesmo quando estão todos num canto da forma. Um polo
 * sozinho vai para a coluna mais próxima da âncora (no empate, a esquerda,
 * longe do painel), na altura dela: em coluna o leque fica compacto. A
 * ordem sai de layout.
 */
function autoPlaces(clusters, SIDES) {
  const { FRAME } = SIDES;
  if (clusters.length === 1) {
    const k = clusters[0];
    const [ax, ay] = k.anchor;
    const side = (ax - FRAME.left) * 0.85 <= FRAME.right - ax ? 'left' : 'right';
    k.place = [side, ay];
    k.target = [FRAME[side], ay];
    return;
  }
  const cx = clusters.reduce((a, k) => a + k.anchor[0], 0) / clusters.length;
  const cy = clusters.reduce((a, k) => a + k.anchor[1], 0) / clusters.length;
  for (const k of clusters) {
    let dx = k.anchor[0] - cx;
    let dy = k.anchor[1] - cy;
    if (Math.hypot(dx, dy) < 1) [dx, dy] = [0, 1];
    const hits = [
      ['left', dx < 0 ? (FRAME.left - cx) / dx : Infinity],
      ['right', dx > 0 ? (FRAME.right - cx) / dx : Infinity],
      ['top', dy < 0 ? (FRAME.top - cy) / dy : Infinity],
      ['bottom', dy > 0 ? (FRAME.bottom - cy) / dy : Infinity],
    ].sort((a, b) => a[1] - b[1]);
    const [side, t] = hits[0];
    const v = side === 'left' || side === 'right' ? cy + dy * t : cx + dx * t;
    k.place = [side, v];
    k.target = [cx + dx * t, cy + dy * t];
  }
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
 * Desenha em `layer` o grafo das empresas `items`, em volta de `box`.
 * @param {SVGGElement} layer
 * @param {object[]} items  empresas a mostrar (todas, ou as do recorte aberto)
 * @param {object} opts
 * @param {number[]} opts.box  [x, y, largura, altura] da forma em foco, em unidades do mapa
 * @param {string[]} opts.land  paths da forma em foco (os nós e raios ficam fora dela)
 * @param {object} opts.clusterLabels  companies.clusterLabels (âncora de cada polo)
 * @param {boolean} opts.country  vista do país: lugares fixos de ORDER e âncora do polo inteiro
 * @param {(id:string)=>string} opts.clusterName  nome do polo no idioma atual
 * @returns {{refreshText:()=>void, scale:number, lines:number[][], boxes:number[][]}|null}
 *   null se não houver empresas; `lines` são as linhas pontilhadas e `boxes`
 *   as caixas dos nomes dos polos ([x0, y0, x1, y1]), em coordenadas do mapa
 */
export function drawGraph(layer, items, { box, land, clusterLabels, country, clusterName }) {
  layer.replaceChildren();
  const [x0, y0, bw, bh] = box;
  const scale = Math.max(bw, bh) / UNIT; // unidades do mapa por unidade normalizada
  const w = bw / scale;
  const h = bh / scale;
  const norm = ([x, y]) => [(x - x0) / scale, (y - y0) / scale];
  const groups = new Map();
  for (const c of items) {
    if (!c.cluster) continue;
    if (!groups.has(c.cluster)) groups.set(c.cluster, []);
    groups.get(c.cluster).push(c);
  }
  const known = new Map(ORDER.map(([id, color, side, at]) => [id, { color, place: [side, at] }]));
  const ids = [...ORDER.map(([id]) => id), ...[...groups.keys()].filter((id) => !known.has(id))];
  let auto = 0;
  // Âncora: no país, o ponto do polo inteiro; nos outros níveis, a média
  // das cidades/agrupamentos do recorte que têm empresas do polo.
  const anchorOf = (id, list) => {
    if (country && clusterLabels[id]?.anchor) return clusterLabels[id].anchor;
    const pts = [...new Map(list.filter((c) => c.pt).map((c) => [c.pt.join(), c.pt])).values()];
    if (!pts.length) return clusterLabels[id]?.anchor ?? null;
    return [0, 1].map((i) => Math.round((pts.reduce((a, q) => a + q[i], 0) / pts.length) * 100) / 100);
  };
  const clusters = ids
    .filter((id) => groups.has(id))
    .map((id) => {
      const info = clusterLabels[id] ?? {};
      const list = [...groups.get(id)].sort((a, b) => (a.number ?? 999) - (b.number ?? 999) || a.name.localeCompare(b.name));
      const names = [info.pt ?? id, info.en ?? id];
      const anchor = anchorOf(id, list);
      return {
        id,
        anchorMap: anchor,
        anchor: anchor && norm(anchor),
        color: known.get(id)?.color ?? AUTO_COLORS[auto++ % AUTO_COLORS.length],
        place: country ? known.get(id)?.place : null,
        items: list,
        nameLength: Math.max(...names.map((s) => s.length)) * NAME_SIZE * 0.56,
      };
    })
    .filter((c) => c.anchor);
  if (!clusters.length) return null;
  const SIDES = makeSides(w, h);
  if (!country) autoPlaces(clusters, SIDES);
  layout(clusters, landMask(land, [x0, y0], scale, [w, h]), SIDES, !country);

  // tudo no espaço normalizado; o grupo leva para as coordenadas do mapa
  const root = el('g', {
    class: 'graph-root',
    transform: scale === 1 && !x0 && !y0 ? null : `translate(${fmt(x0)} ${fmt(y0)}) scale(${scale.toPrecision(6)})`,
  }, layer);
  const gLinks = el('g', { class: 'graph-links' }, root);
  const gCards = el('g', { class: 'graph-cards' }, root);
  const gHubs = el('g', { class: 'graph-hubs' }, root);
  const nameNodes = [];
  const nameBoxes = [];
  const edges = [];
  // caixas já ocupadas (cartões e nomes), para os nomes não se sobreporem
  const taken = clusters.flatMap((k) => (k.cards ?? []).map((p) => [p.x - p.w / 2, p.y - p.h / 2, p.x + p.w / 2, p.y + p.h / 2]));

  for (const k of clusters) {
    if (!k.hub) continue;
    const { anchor, color } = k;
    const [hx, hy] = k.hub;
    const g = el('g', { class: 'graph-cluster', 'data-cluster': k.id, style: `--c:${color}` }, gLinks);

    // linha pontilhada do polo até o nó
    el('line', { x1: fmt(anchor[0]), y1: fmt(anchor[1]), x2: fmt(hx), y2: fmt(hy), class: 'graph-connector-casing' }, g);
    el('line', { x1: fmt(anchor[0]), y1: fmt(anchor[1]), x2: fmt(hx), y2: fmt(hy), class: 'graph-connector' }, g);
    edges.push([k.id, [anchor[0], anchor[1], hx, hy]]);

    // nome do polo ao longo da linha, perto do nó
    const np = namePlacement(anchor, k.hub, k.nameLength, taken);
    nameBoxes.push(np.box);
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
    el('circle', { cx: fmt(anchor[0]), cy: fmt(anchor[1]), r: 5, class: 'graph-anchor' }, gh);
    el('circle', { cx: fmt(hx), cy: fmt(hy), r: 7, class: 'graph-hub' }, gh);
  }

  // Aviso para quem editar ORDER: arestas de polos diferentes não devem se cruzar.
  for (let i = 0; i < edges.length; i++) {
    for (let j = i + 1; j < edges.length; j++) {
      if (edges[i][0] !== edges[j][0] && segsCross(edges[i][1], edges[j][1])) {
        console.warn(`Grafo: arestas de ${edges[i][0]} e ${edges[j][0]} se cruzam${country ? '; reveja ORDER em graph.js' : ''}`);
      }
    }
  }

  const refreshText = () => {
    for (const [node, id] of nameNodes) node.textContent = clusterName(id);
  };
  refreshText();
  const toMap = ([x, y]) => [x0 + x * scale, y0 + y * scale];
  const lines = clusters.filter((k) => k.hub).map((k) => [...toMap(k.anchor), ...toMap(k.hub)]);
  const boxes = nameBoxes.map(([a, b, c, d]) => [...toMap([a, b]), ...toMap([c, d])]);
  return { refreshText, scale, lines, boxes };
}
