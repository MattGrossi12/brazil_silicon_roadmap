// Gerador procedural do "floorplan" de um circuito integrado para o interior
// do mapa, inspirado em fotos de die (como a do 8086): o retângulo é
// particionado recursivamente em blocos separados por canais de roteamento,
// com barramentos de alimentação claros no meio dos canais. Cada bloco recebe
// uma textura conforme o tipo:
//   - standard cells: fileiras horizontais de células;
//   - memória: matriz fina de linhas e colunas, dividida em subarrays;
//   - datapath: fatias verticais de bits, cortadas em faixas;
//   - lógica aleatória: retângulos pequenos espalhados;
//   - analógico: poucos componentes grandes.
// O resultado é recortado (clip-path) pelo contorno do Brasil, da região ou do
// estado e mesclado (multiply) sobre as cores das regiões: cada região mantém
// sua cor e o desenho aparece como tons mais escuros dela. Os barramentos de
// metal ficam por cima, em claro.

/** PRNG determinístico (mulberry32): o mesmo seed gera sempre o mesmo die. */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function seedFrom(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

const f = (v) => Math.round(v * 100) / 100;

/** Largura dos traços, em múltiplos do passo (escala com o nível de zoom). */
export const WIDTHS = {
  outline: 0.09,
  rows: 0.34,
  grid: 0.11,
  gridBold: 0.32,
  slices: 0.2,
  bands: 0.3,
  metal: [0.95, 0.62, 0.38], // barramentos: topo, intermediário, local
};

/**
 * @param {[number,number,number,number]} bbox  x, y, largura, altura (unidades do mapa)
 * @param {number} step  passo da grade (unidade das texturas)
 * @param {number} seed
 * @returns {object}  atributos `d` de <path> por camada, mais `step` e `dash`
 */
export function generateFloorplan([bx, by, bw, bh], step, seed) {
  const rand = rng(seed);
  const between = (lo, hi) => lo + rand() * (hi - lo);
  const snap = (v) => Math.round(v / step) * step;

  const out = {
    blocks: [], outlines: [], rows: [], grid: [], gridBold: [],
    slices: [], bands: [], cells: [], metal: [[], [], []],
  };
  const line = (arr, x0, y0, x1, y1) => arr.push(`M${f(x0)} ${f(y0)}L${f(x1)} ${f(y1)}`);
  const rect = (arr, x, y, w, h) => arr.push(`M${f(x)} ${f(y)}h${f(w)}v${f(h)}h${f(-w)}z`);

  // ---------------------------------------------------------------- //
  // Texturas dos blocos                                              //
  // ---------------------------------------------------------------- //
  const stdCells = (x, y, w, h) => {
    const pitch = step * 0.62;
    for (let yy = y + pitch / 2; yy < y + h - pitch / 3; yy += pitch) {
      // cada fileira tem de 1 a 3 trechos (espaços de roteamento entre eles)
      let x0 = x + step * 0.15;
      const end = x + w - step * 0.15;
      while (x0 < end) {
        const len = rand() < 0.75 ? end - x0 : between(step * 2, Math.max(step * 2.5, end - x0));
        const x1 = Math.min(end, x0 + len);
        if (x1 - x0 > step * 0.8) line(out.rows, x0, yy, x1, yy);
        x0 = x1 + step * between(0.6, 1.6);
      }
    }
  };

  const memory = (x, y, w, h) => {
    // faixa de decodificador ao longo de uma borda
    const dec = Math.min(w * 0.18, step * between(1.2, 2.2));
    const left = rand() < 0.5;
    const dx = left ? x : x + w - dec;
    for (let yy = y + step * 0.3; yy < y + h - step * 0.3; yy += step * 0.55) {
      rect(out.cells, dx + step * 0.15, yy, dec - step * 0.3, step * 0.3);
    }
    const ax = left ? x + dec + step * 0.25 : x;
    const aw = w - dec - step * 0.25;
    const pitch = step * 0.5;
    const sub = 10 + Math.floor(rand() * 8); // linhas por subarray
    let k = 0;
    for (let yy = y + pitch / 2; yy < y + h; yy += pitch, k += 1) {
      line(k % sub === sub - 1 ? out.gridBold : out.grid, ax, yy, ax + aw, yy);
    }
    k = 0;
    for (let xx = ax + pitch / 2; xx < ax + aw; xx += pitch, k += 1) {
      line(k % sub === sub - 1 ? out.gridBold : out.grid, xx, y, xx, y + h);
    }
  };

  const datapath = (x, y, w, h) => {
    const vertical = h >= w;
    const pitch = step * 0.46;
    const bandLen = step * between(2.5, 5);
    const [len, wid] = vertical ? [h, w] : [w, h];
    // faixas (unidades funcionais) separadas por traços grossos
    const cuts = [0];
    while (cuts[cuts.length - 1] + bandLen < len - step) cuts.push(cuts[cuts.length - 1] + bandLen * between(0.6, 1.4));
    cuts.push(len);
    for (let b = 0; b < cuts.length - 1; b += 1) {
      const a0 = cuts[b] + step * 0.25;
      const a1 = cuts[b + 1] - step * 0.25;
      if (a1 - a0 < step * 0.5) continue;
      for (let s = pitch / 2; s < wid; s += pitch) {
        if (vertical) line(out.slices, x + s, y + a0, x + s, y + a1);
        else line(out.slices, x + a0, y + s, x + a1, y + s);
      }
      if (b > 0) {
        if (vertical) line(out.bands, x, y + cuts[b], x + w, y + cuts[b]);
        else line(out.bands, x + cuts[b], y, x + cuts[b], y + h);
      }
    }
  };

  const randomLogic = (x, y, w, h) => {
    const n = Math.min(1400, Math.round(((w * h) / (step * step)) * 0.95));
    for (let i = 0; i < n; i += 1) {
      const cw = step * between(0.18, 0.95);
      const ch = step * between(0.14, 0.45);
      rect(out.cells, x + rand() * Math.max(0, w - cw), y + rand() * Math.max(0, h - ch), cw, ch);
    }
  };

  const analog = (x, y, w, h) => {
    // poucos componentes grandes (capacitores, transistores de potência)
    const n = 2 + Math.floor(rand() * 4);
    for (let i = 0; i < n; i += 1) {
      const cw = w * between(0.2, 0.45);
      const ch = h * between(0.2, 0.45);
      const cx = x + rand() * (w - cw);
      const cy = y + rand() * (h - ch);
      rect(out.outlines, cx, cy, cw, ch);
      rect(out.blocks, cx, cy, cw, ch);
      const inset = Math.min(cw, ch) * 0.2;
      rect(out.outlines, cx + inset, cy + inset, cw - 2 * inset, ch - 2 * inset);
      for (let xx = cx + inset * 1.5; xx < cx + cw - inset * 1.5; xx += step * 0.7) {
        line(out.slices, xx, cy + inset * 1.5, xx, cy + ch - inset * 1.5);
      }
    }
    randomLogic(x, y, w, h * 0.25);
  };

  const block = (x, y, w, h) => {
    const m = step * 0.12;
    x += m; y += m; w -= 2 * m; h -= 2 * m;
    if (w < step || h < step) return;
    rect(out.blocks, x, y, w, h);
    rect(out.outlines, x, y, w, h);
    const aspect = Math.max(w, h) / Math.min(w, h);
    const area = (w * h) / (step * step);
    const r = rand();
    const ix = x + step * 0.2;
    const iy = y + step * 0.2;
    const iw = w - step * 0.4;
    const ih = h - step * 0.4;
    if (aspect > 2.6) (r < 0.55 ? datapath : stdCells)(ix, iy, iw, ih);
    else if (area > 140 && r < 0.3) memory(ix, iy, iw, ih);
    else if (r < 0.62) stdCells(ix, iy, iw, ih);
    else if (r < 0.8) randomLogic(ix, iy, iw, ih);
    else if (r < 0.93) datapath(ix, iy, iw, ih);
    else analog(ix, iy, iw, ih);
  };

  // ---------------------------------------------------------------- //
  // Particionamento recursivo (guilhotina) com canais de roteamento  //
  // ---------------------------------------------------------------- //
  const metalLevel = (depth) => (depth < 2 ? 0 : depth < 4 ? 1 : 2);
  const channel = (depth) => step * (depth < 2 ? 1.5 : depth < 4 ? 1.05 : 0.7);

  const part = (x, y, w, h, depth) => {
    const big = Math.max(w, h);
    if (big < step * 9 || depth > 10 || (depth >= 2 && big < step * 42 && rand() < 0.32)) {
      block(x, y, w, h);
      return;
    }
    let splitX = w > h * 1.2 ? true : h > w * 1.2 ? false : rand() < 0.5;
    const g = channel(depth);
    const len = splitX ? w : h;
    if (len < step * 6 + g) splitX = !splitX;
    const span = splitX ? w : h;
    if (span < step * 6 + g) {
      block(x, y, w, h);
      return;
    }
    const t = Math.min(span - step * 3 - g / 2, Math.max(step * 3 + g / 2, snap(span * between(0.28, 0.72))));
    const level = metalLevel(depth);
    if (splitX) {
      line(out.metal[level], x + t, y, x + t, y + h);
      part(x, y, t - g / 2, h, depth + 1);
      part(x + t + g / 2, y, w - t - g / 2, h, depth + 1);
    } else {
      line(out.metal[level], x, y + t, x + w, y + t);
      part(x, y, w, t - g / 2, depth + 1);
      part(x, y + t + g / 2, w, h - t - g / 2, depth + 1);
    }
  };

  part(bx, by, bw, bh, 0);

  const join = (arr) => arr.join('');
  return {
    step,
    // tracejado das fileiras: as interrupções lembram as bordas das células
    dash: [1.7, 0.16, 0.8, 0.16, 2.6, 0.16, 1.2, 0.16, 0.5, 0.16].map((v) => f(v * step)).join(' '),
    blocks: join(out.blocks),
    outlines: join(out.outlines),
    rows: join(out.rows),
    grid: join(out.grid),
    gridBold: join(out.gridBold),
    slices: join(out.slices),
    bands: join(out.bands),
    cells: join(out.cells),
    metal: out.metal.map(join),
  };
}
