// Exporta o mapa como PNG quadrado (1:1, para redes sociais) e em alta
// resolução, a partir do que está na tela (nível, zoom e posição atuais).
// O recorte aproxima o conteúdo do nível — a forma em foco e os cartões das
// empresas — até a borda dele, sem cortar nenhuma empresa visível, e o
// painel lateral (a região, o estado ou a cidade) entra à direita. No alto, por cima do mapa e sem fundo, o título
// "<recorte> Silicon Roadmap" (Brazil, a região ou o estado) na fonte do
// título do site. O SVG é clonado com
// tudo o que ele usa embutido — o CSS do site, as fontes e as imagens (logos
// e textura de circuito) como data URLs —, desenhado num canvas e baixado.

const FONT_CSS = 'https://fonts.googleapis.com/css2?family=Dancing+Script:wght@700&family=Inter:wght@400;500;600;700;800&display=swap';
const TITLE_FONT = "'Dancing Script', 'Brush Script MT', cursive";
const OUTPUT = 4096; // lado do PNG, em pixels (o máximo de área do canvas no Safari do iPhone)
const TITLE_SCALE = 1.2 * 1.3 * 1.3; // tamanho do título em relação ao da primeira versão
const DESK_PANEL_W = 340; // largura do painel lateral no PC (.side-panel no CSS)

const cache = new Map(); // url -> data URL

function toDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

async function fetchDataUrl(url) {
  if (!cache.has(url)) {
    cache.set(url, fetch(url).then((r) => {
      if (!r.ok) throw new Error(`${r.status} ${url}`);
      return r.blob();
    }).then(toDataUrl));
  }
  return cache.get(url);
}

/** CSS do próprio site (as folhas de outra origem não são legíveis e ficam de fora). */
function siteCss() {
  const out = [];
  for (const sheet of document.styleSheets) {
    try {
      for (const rule of sheet.cssRules) out.push(rule.cssText);
    } catch {
      /* folha de outra origem (Google Fonts): a fonte vem de fontCss */
    }
  }
  return out.join('\n');
}

/**
 * @font-face da Inter e da Dancing Script (título) com os arquivos embutidos (só os subconjuntos latinos,
 * que cobrem português e os demais idiomas do site). Sem rede, devolve ''
 * e o PNG sai com a fonte de reserva.
 */
let fontPromise = null;
function fontCss() {
  fontPromise ??= (async () => {
    try {
      const css = await (await fetch(FONT_CSS)).text();
      const blocks = [...css.matchAll(/\/\*\s*(latin(?:-ext)?)\s*\*\/\s*(@font-face\s*{[^}]*})/g)].map((m) => m[2]);
      const parts = await Promise.all(blocks.map(async (block) => {
        const url = block.match(/url\(([^)]+)\)/)?.[1]?.replace(/['"]/g, '');
        return url ? block.replace(url, await fetchDataUrl(url)) : block;
      }));
      return parts.join('\n');
    } catch (err) {
      console.warn('Exportar: fonte não embutida', err);
      return '';
    }
  })();
  return fontPromise;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const XHTML_NS = 'http://www.w3.org/1999/xhtml';

/** Troca o endereço das imagens (<image>) por data URLs. */
async function inlineImages(root) {
  const nodes = [...root.querySelectorAll('image, img')];
  await Promise.all(nodes.map(async (node) => {
    const attr = node.localName === 'img' ? 'src' : 'href';
    const href = node.getAttribute(attr) ?? node.getAttribute('xlink:href');
    if (!href || href.startsWith('data:')) return;
    try {
      node.setAttribute(attr, await fetchDataUrl(new URL(href, document.baseURI).href));
    } catch (err) {
      console.warn('Exportar: imagem não embutida', href, err);
      node.remove();
    }
  }));
}

/**
 * Cópia do painel lateral (HTML) num <foreignObject> de w x h na posição
 * (x, y), no mesmo ponto da rolagem.
 */
function panelObject(el, x, y, w, h) {
  const fo = document.createElementNS(SVG_NS, 'foreignObject');
  for (const [key, v] of Object.entries({ x, y, width: w, height: h })) fo.setAttribute(key, v);
  // herança que viria do <body>: fonte, tamanho, entrelinha e cor
  const inherited = getComputedStyle(el.parentElement);
  const wrap = document.createElementNS(XHTML_NS, 'div');
  wrap.setAttribute('style', [
    `font-family:${inherited.fontFamily}`, `font-size:${inherited.fontSize}`,
    `line-height:${inherited.lineHeight}`, `color:${inherited.color}`,
    'width:100%', 'height:100%', 'margin:0',
  ].join(';'));
  const clone = el.cloneNode(true);
  clone.removeAttribute('id');
  clone.style.cssText += ';position:static;inset:auto;width:100%;height:100%;max-height:none;margin:0;overflow:hidden';
  // a rolagem do painel vira um deslocamento do conteúdo
  const inner = document.createElementNS(XHTML_NS, 'div');
  inner.style.transform = `translateY(${-el.scrollTop}px)`;
  inner.append(...clone.childNodes);
  clone.append(inner);
  wrap.append(clone);
  fo.append(wrap);
  return fo;
}

/** <img> do painel com endereço relativo: troca por data URL no texto final. */
async function inlineHtmlImages(markup) {
  const srcs = [...new Set([...markup.matchAll(/<img[^>]*?\ssrc="([^"]+)"/g)].map((m) => m[1]).filter((v) => !v.startsWith('data:')))];
  for (const src of srcs) {
    try {
      const data = await fetchDataUrl(new URL(src.replace(/&amp;/g, '&'), document.baseURI).href);
      markup = markup.split(`src="${src}"`).join(`src="${data}"`);
    } catch {
      /* fica o endereço original (a imagem não aparece) */
    }
  }
  return markup;
}

/** Largura do texto na fonte do título, em múltiplos do tamanho da fonte. */
async function textEm(text) {
  try {
    await document.fonts.load(`700 100px ${TITLE_FONT}`, text);
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.font = `700 100px ${TITLE_FONT}`;
    return ctx.measureText(text).width / 100 + 0.15; // + contorno e sombra
  } catch {
    return text.length * 0.4;
  }
}

/** SVG -> PNG (Blob), na escala pedida e com fundo. */
async function rasterize(markup, width, height, scale, background, asDataUrl) {
  const src = asDataUrl
    ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`
    : URL.createObjectURL(new Blob([markup], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const img = new Image();
    img.decoding = 'async';
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = () => reject(new Error('falha ao desenhar o SVG'));
      img.src = src;
    });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return await new Promise((resolve, reject) => {
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('falha ao gerar o PNG'))), 'image/png');
    });
  } finally {
    if (!asDataUrl) URL.revokeObjectURL(src);
  }
}

/**
 * Gera o PNG do mapa e inicia o download.
 * @param {SVGSVGElement} svg  o mapa
 * @param {string} filename  nome do arquivo
 * @param {string} background  cor do fundo (a "água" em volta do mapa)
 * @param {number[]} [content]  conteúdo do nível [x, y, w, h], em
 *   coordenadas do mapa: a forma em foco e os cartões das empresas
 * @param {string} [title]  título da imagem
 * @param {HTMLElement} [panel]  painel lateral, que entra ao lado do conteúdo
 */
export async function exportMapPng(svg, filename, background, content, title = 'Brazil Silicon Roadmap', panel = null) {
  const rect = svg.getBoundingClientRect();
  const width = Math.round(rect.width);
  const height = Math.round(rect.height);
  if (!width || !height) throw new Error('mapa sem tamanho');
  const vb = svg.viewBox.baseVal;
  if (!vb?.width || !vb?.height) throw new Error('mapa sem viewBox');

  // área visível na tela (preserveAspectRatio "xMidYMid meet"), com k
  // pixels por unidade do mapa
  const k = Math.min(width / vb.width, height / vb.height);
  const vx = vb.x - (width / k - vb.width) / 2;
  const vy = vb.y - (height / k - vb.height) / 2;

  // Conteúdo em pixels da tela, só a parte visível (sem conteúdo, a tela toda)
  let [l, t, r, b] = [0, 0, width, height];
  if (content?.[2] && content?.[3]) {
    const [cx, cy, cw, ch] = content;
    l = Math.max(0, (cx - vx) * k);
    t = Math.max(0, (cy - vy) * k);
    r = Math.min(width, (cx + cw - vx) * k);
    b = Math.min(height, (cy + ch - vy) * k);
    if (r - l < 20 || b - t < 20) [l, t, r, b] = [0, 0, width, height];
  }
  // Título: na mesma proporção da imagem que na primeira versão (faixa
  // de 56 a 110 px num quadrado do tamanho da tela), vezes TITLE_SCALE.
  const side0 = Math.max(width, height + Math.min(110, Math.max(56, Math.max(width, height) * 0.06)));
  const titleRatio = (TITLE_SCALE * 0.66 * Math.min(110, Math.max(56, Math.max(width, height) * 0.06))) / side0;

  // Painel lateral: no tamanho da tela; a altura vai até a do conteúdo (ou
  // um pouco mais que a largura), o resto da lista fica de fora como na rolagem
  const pr = panel && !panel.hidden ? panel.getBoundingClientRect() : null;
  // No celular o painel fica abaixo do mapa, na largura da tela: no PNG ele
  // é diagramado na largura do PC e ocupa a mesma fração do quadrado que lá
  const docked = pr?.width > 0 && getComputedStyle(panel).position !== 'absolute';
  let pw = pr?.width > 0 && pr?.height > 0 ? Math.ceil(pr.width) : 0;
  // sem rolagem, uma folga para a fonte, que no PNG pode sair um pouco maior
  let panelH = pr ? pr.height + (panel.scrollHeight > panel.clientHeight + 1 ? 0 : 8) : 0;
  if (docked) {
    pw = DESK_PANEL_W;
    const probe = panel.cloneNode(true);
    probe.removeAttribute('id');
    probe.setAttribute('aria-hidden', 'true');
    probe.style.cssText += `;position:absolute;left:-10000px;top:0;width:${pw}px;max-height:none;margin:0;overflow:visible;visibility:hidden`;
    panel.parentElement.append(probe);
    panelH = probe.getBoundingClientRect().height + 8;
    probe.remove();
  }

  // Quadrado de lado `side` com margem, espaço para o título no alto (o
  // título cresce com o quadrado: resolve-se side) e o painel à direita do
  // conteúdo, alinhado pelo alto, como na tela. Tudo em pixels da tela.
  const margin = 0.03; // da largura do quadrado, em cada lado e entre os dois
  const titleSpace = 1.7 * titleRatio; // da altura do quadrado
  // O painel cresce (escala ps) até ocupar pelo menos PANEL_SHARE da
  // largura do quadrado: com o mapa ampliado, ele não fica miúdo.
  const PANEL_SHARE = 0.2;
  const DOCKED_SHARE = 0.25; // a fração que o painel ocupa no PNG do PC
  const frame = () => {
    const cw = r - l;
    const ch = b - t;
    let side = 0;
    let ps = 1;
    let ph = 0;
    for (let i = 0; i < 6; i++) {
      ps = !pw ? 1 : docked ? (DOCKED_SHARE * side) / pw || 1 : Math.max(1, (PANEL_SHARE * side) / pw);
      ph = pw ? Math.ceil(Math.min(panelH, Math.max((ch * 1.2) / ps, pw * 1.9))) : 0;
      side = Math.max((cw + pw * ps) / (1 - (pw ? 3 : 2) * margin), Math.max(ch, ph * ps) / (1 - 2 * margin - titleSpace));
    }
    const gap = pw ? side * margin : 0;
    // bloco (conteúdo e painel) centrado na horizontal; na vertical, a sobra
    // vai metade para cima
    const bx = (side - (cw + gap + pw * ps)) / 2;
    const by = side * (margin + titleSpace) + (side - Math.max(ch, ph * ps) - side * (2 * margin + titleSpace)) / 2;
    // canto do quadrado na tela: o conteúdo começa em (bx, by)
    return { side, ph, ps, bx, by, px0: bx + cw + gap, x0: l - bx, y0: t - by };
  };

  // Cartões das empresas que caem no quadrado entram inteiros no conteúdo e
  // o quadrado é refeito: assim nenhum é cortado nem fica sob o título ou o
  // painel, mesmo com o mapa ampliado (o quadrado mostra mapa além da tela)
  const cards = [...svg.querySelectorAll('.graph-card')].map((card) => {
    const c = card.getBoundingClientRect();
    const badge = card.querySelector('.graph-badge')?.getBoundingClientRect();
    const box = [c.left, c.top, c.right, c.bottom];
    if (badge?.width) box.splice(0, 4, Math.min(c.left, badge.left), Math.min(c.top, badge.top), Math.max(c.right, badge.right), Math.max(c.bottom, badge.bottom));
    return c.width && c.height ? [box[0] - rect.left, box[1] - rect.top, box[2] - rect.left, box[3] - rect.top] : null;
  }).filter(Boolean);
  let f = frame();
  for (let pass = 0; pass < 12; pass++) {
    const [sl, st] = [f.x0, f.y0];
    const [sr, sb] = [sl + f.side, st + f.side];
    let grew = false;
    for (const [cl, ct, cr, cb] of cards) {
      const inside = cr > sl && cl < sr && cb > st && ct < sb;
      if (inside && (cl < l || ct < t || cr > r || cb > b)) {
        [l, t, r, b] = [Math.min(l, cl), Math.min(t, ct), Math.max(r, cr), Math.max(b, cb)];
        grew = true;
      }
    }
    if (!grew) break;
    f = frame();
  }
  const { side, ph, ps, by, px0, x0, y0 } = f;
  const py0 = by;
  const titleY = by / 2; // no meio do espaço acima do bloco
  // a largura do texto, em múltiplos do tamanho da fonte, limita o tamanho
  // (nomes longos, como "Rio Grande do Norte", ficam menores)
  const titleSize = Math.min(side * titleRatio, (side * 0.92) / await textEm(title));

  // o mapa, como <svg> aninhado, com o viewBox do recorte
  const map = svg.cloneNode(true);
  map.classList.remove('dragging');
  map.querySelector('.hover-outline')?.removeAttribute('d');
  for (const [key, v] of Object.entries({ x: 0, y: 0, width: side, height: side })) map.setAttribute(key, v);
  map.style.cssText += `;width:${side}px;height:${side}px`;
  map.setAttribute('viewBox', [vx + x0 / k, vy + y0 / k, side / k, side / k].map((v) => v.toFixed(3)).join(' '));
  await inlineImages(map);

  const style = document.createElementNS(SVG_NS, 'style');
  style.textContent = `${await fontCss()}\n${siteCss()}`;

  // Título por cima do mapa, sem fundo; contorno escuro e sombra para ler
  // bem tanto sobre o fundo escuro quanto sobre a terra clara.
  const titleG = document.createElementNS(SVG_NS, 'g');
  for (const [dx, dy, fill, stroke] of [
    [0.04, 0.06, 'rgba(0,0,0,0.35)', 'rgba(0,0,0,0.35)'],
    [0, 0, '#ffffff', 'rgba(24,26,32,0.85)'],
  ]) {
    const text = document.createElementNS(SVG_NS, 'text');
    for (const [key, v] of Object.entries({
      x: side / 2 + dx * titleSize, y: titleY + dy * titleSize, fill, stroke,
      'stroke-width': (titleSize * 0.07).toFixed(2), 'stroke-linejoin': 'round', 'paint-order': 'stroke',
      'text-anchor': 'middle', 'dominant-baseline': 'central',
      'font-family': TITLE_FONT, 'font-weight': 700, 'font-size': titleSize.toFixed(2),
    })) text.setAttribute(key, v);
    text.textContent = title;
    titleG.append(text);
  }

  const root = document.createElementNS(SVG_NS, 'svg');
  root.setAttribute('xmlns', SVG_NS);
  root.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink');
  root.setAttribute('width', side);
  root.setAttribute('height', side);
  root.setAttribute('viewBox', `0 0 ${side} ${side}`);
  // regras como "svg:not([data-level='country']) .pcb-country" valem também
  // para este <svg> externo: sem o nível, o floorplan sumiria
  if (svg.dataset.level) root.setAttribute('data-level', svg.dataset.level);
  root.append(style, map, titleG);
  const markup = new XMLSerializer().serializeToString(root);
  // com o painel (HTML em <foreignObject>, que o Chrome só aceita no canvas
  // vindo de data URL); se o navegador recusar, sai só o mapa
  let withPanel = null;
  if (pw) {
    const g = document.createElementNS(SVG_NS, 'g');
    g.setAttribute('transform', `translate(${px0.toFixed(2)} ${py0.toFixed(2)}) scale(${ps.toFixed(4)})`);
    g.append(panelObject(panel, 0, 0, pw, ph));
    root.append(g);
    withPanel = await inlineHtmlImages(new XMLSerializer().serializeToString(root));
  }

  const scale = OUTPUT / side;
  let png = null;
  const attempts = [[withPanel, true], [markup, false], [markup, true]].filter(([m]) => m);
  for (const [text, asDataUrl] of attempts) {
    try {
      png = await rasterize(text, side, side, scale, background, asDataUrl);
      break;
    } catch (err) {
      console.warn('Exportar: nova tentativa', err);
    }
  }
  if (!png) throw new Error('falha ao gerar o PNG');

  const link = document.createElement('a');
  link.href = URL.createObjectURL(png);
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 4000);
}
