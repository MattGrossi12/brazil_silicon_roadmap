// Gerador procedural de "placa de circuito impresso" para o interior do mapa.
// Produz barramentos de trilhas paralelas com curvas de 45°, trilhas avulsas
// e vias, em coordenadas do mapa. O resultado é recortado (clip-path) pelo
// contorno do Brasil, da região ou do estado e mesclado (multiply) sobre as
// cores das regiões — assim cada região mantém sua cor e as trilhas aparecem
// como um tom mais escuro dela.

const DIRS = [
  [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1],
];

/** PRNG determinístico (mulberry32): o mesmo seed gera sempre a mesma placa. */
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

/** Desloca uma polilinha perpendicularmente (junções em esquadria). */
function offsetPolyline(pts, d) {
  const n = pts.length;
  const normals = [];
  for (let i = 0; i < n - 1; i += 1) {
    const dx = pts[i + 1][0] - pts[i][0];
    const dy = pts[i + 1][1] - pts[i][1];
    const len = Math.hypot(dx, dy) || 1;
    normals.push([-dy / len, dx / len]);
  }
  const out = [];
  for (let i = 0; i < n; i += 1) {
    let nx;
    let ny;
    if (i === 0) [nx, ny] = normals[0];
    else if (i === n - 1) [nx, ny] = normals[n - 2];
    else {
      const a = normals[i - 1];
      const b = normals[i];
      const k = 1 + a[0] * b[0] + a[1] * b[1];
      nx = (a[0] + b[0]) / k;
      ny = (a[1] + b[1]) / k;
    }
    out.push([pts[i][0] + nx * d, pts[i][1] + ny * d]);
  }
  return out;
}

const f = (v) => Math.round(v * 100) / 100;

/**
 * @param {[number,number,number,number]} bbox  x, y, largura, altura (unidades do mapa)
 * @param {number} step  espaçamento entre trilhas paralelas
 * @param {number} seed
 * @returns {{traces:string, vias:string}}  atributos `d` de <path>
 */
export function generatePCB([bx, by, bw, bh], step, seed) {
  const rand = rng(seed);
  const ri = (lo, hi) => lo + Math.floor(rand() * (hi - lo + 1));
  const cols = Math.ceil(bw / step) + 1;
  const rows = Math.ceil(bh / step) + 1;
  const used = new Uint8Array(cols * rows);
  const cellOf = (x, y) => {
    const c = Math.round((x - bx) / step);
    const r = Math.round((y - by) / step);
    return c < 0 || r < 0 || c >= cols || r >= rows ? -1 : r * cols + c;
  };
  const free = (x, y) => {
    const i = cellOf(x, y);
    return i >= 0 && !used[i];
  };
  const mark = (x, y) => {
    const i = cellOf(x, y);
    if (i >= 0) used[i] = 1;
  };

  const traces = [];
  const vias = [];
  const addPath = (pts) => {
    traces.push(`M${pts.map(([x, y]) => `${f(x)} ${f(y)}`).join('L')}`);
  };
  const addVia = ([x, y]) => vias.push(`M${f(x)} ${f(y)}h0`);

  // amostra pontos ao longo de uma polilinha (a cada meio passo)
  const samples = (pts) => {
    const s = [];
    for (let i = 0; i < pts.length - 1; i += 1) {
      const [x0, y0] = pts[i];
      const [x1, y1] = pts[i + 1];
      const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / (step * 0.5)));
      for (let k = 0; k <= n; k += 1) s.push([x0 + ((x1 - x0) * k) / n, y0 + ((y1 - y0) * k) / n]);
    }
    return s;
  };

  /** Caminha pela grade com curvas de 45° e devolve os vértices da espinha. */
  const spine = (start, dir, length, turnProb) => {
    const pts = [start];
    let [x, y] = start;
    let d = dir;
    for (let s = 0; s < length; s += 1) {
      if (s > 2 && rand() < turnProb) {
        const nd = (d + (rand() < 0.5 ? 1 : 7)) % 8;
        // limita a deriva a ±90° da direção inicial
        const diff = Math.min((nd - dir + 8) % 8, (dir - nd + 8) % 8);
        if (diff <= 2) {
          d = nd;
          pts.push([x, y]);
        }
      }
      x += DIRS[d][0] * step;
      y += DIRS[d][1] * step;
    }
    pts.push([x, y]);
    return pts;
  };

  // 1) barramentos: 3–12 trilhas paralelas, até cobrir ~COVERAGE da placa
  const area = cols * rows;
  const COVERAGE = 0.5;
  let covered = 0;
  const countCovered = () => {
    covered = 0;
    for (let i = 0; i < used.length; i += 1) covered += used[i];
  };
  const attempts = Math.round(area / 25);
  for (let b = 0; b < attempts; b += 1) {
    if (b % 50 === 0) {
      countCovered();
      if (covered / area >= COVERAGE) break;
    }
    const lanes = ri(3, 12);
    const start = [bx + ri(0, cols - 1) * step, by + ri(0, rows - 1) * step];
    if (!free(...start)) continue;
    const dir = rand() < 0.7 ? [0, 2, 4, 6][ri(0, 3)] : [1, 3, 5, 7][ri(0, 3)];
    const sp = spine(start, dir, ri(14, 60), 0.08);
    const laneList = [];
    for (let l = 0; l < lanes; l += 1) laneList.push(offsetPolyline(sp, (l - (lanes - 1) / 2) * step));
    // corta o barramento no primeiro vértice que colide com algo já desenhado
    let cut = sp.length;
    for (const lane of laneList) {
      for (let v = 1; v < lane.length && v < cut; v += 1) {
        if (samples([lane[v - 1], lane[v]]).some(([x, y]) => !free(x, y))) {
          cut = v;
          break;
        }
      }
    }
    if (cut < 2) continue;
    const kept = laneList.map((lane) => lane.slice(0, cut));
    const total = kept[0].reduce((acc, p, i) => (i ? acc + Math.hypot(p[0] - kept[0][i - 1][0], p[1] - kept[0][i - 1][1]) : 0), 0);
    if (total < step * 6) continue;
    kept.forEach((lane, idx) => {
      // pontas escalonadas: cada trilha termina um pouco antes ou depois
      const last = lane[lane.length - 1];
      const prev = lane[lane.length - 2];
      const len = Math.hypot(last[0] - prev[0], last[1] - prev[1]) || 1;
      const extra = ((idx % 3) - 1) * step * 0.9 * rand();
      const end = [last[0] + ((last[0] - prev[0]) / len) * extra, last[1] + ((last[1] - prev[1]) / len) * extra];
      const pts = [...lane.slice(0, -1), end];
      samples(pts).forEach(([x, y]) => mark(x, y));
      addPath(pts);
      addVia(end);
      if (rand() < 0.25) addVia(pts[0]);
    });
  }

  // 2) trilhas avulsas com via nas duas pontas
  const nSingle = Math.round(area / 180);
  for (let s = 0; s < nSingle; s += 1) {
    const start = [bx + ri(0, cols - 1) * step, by + ri(0, rows - 1) * step];
    if (!free(...start)) continue;
    const pts = spine(start, ri(0, 7), ri(3, 14), 0.25);
    const smp = samples(pts);
    let ok = smp.length;
    for (let i = 0; i < smp.length; i += 1) {
      if (!free(...smp[i])) {
        ok = i;
        break;
      }
    }
    if (ok < smp.length) continue;
    smp.forEach(([x, y]) => mark(x, y));
    addPath(pts);
    addVia(pts[0]);
    addVia(pts[pts.length - 1]);
  }

  // 3) vias soltas em pequenos grupos
  const nClusters = Math.round(area / 900);
  for (let c = 0; c < nClusters; c += 1) {
    const x0 = bx + ri(0, cols - 4) * step;
    const y0 = by + ri(0, rows - 3) * step;
    const w = ri(1, 4);
    const hgt = ri(1, 3);
    for (let i = 0; i < w; i += 1) {
      for (let j = 0; j < hgt; j += 1) {
        const p = [x0 + i * step * 1.4, y0 + j * step * 1.4];
        if (free(...p) && rand() < 0.8) {
          mark(...p);
          addVia(p);
        }
      }
    }
  }

  return { traces: traces.join(''), vias: vias.join('') };
}
