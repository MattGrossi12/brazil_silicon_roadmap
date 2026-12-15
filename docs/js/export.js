// Exporta o mapa como PNG quadrado (1:1, para redes sociais) e em alta
// resolução, a partir do que está na tela (nível, zoom e posição atuais).
// O recorte aproxima o conteúdo do nível — a forma em foco e os cartões das
// empresas — até a borda dele, sem cortar nenhuma empresa visível, e o
// painel lateral (a região, o estado ou a cidade) entra ao lado ou abaixo. No alto, por cima do mapa e sem fundo, o título
// "<recorte> Silicon Roadmap" (Brazil, a região ou o estado) na fonte do
// título do site. O SVG é clonado com
// tudo o que ele usa embutido — o CSS do site, as fontes e as imagens (logos
// e textura de circuito) como data URLs —, desenhado num canvas e baixado.

const FONT_CSS = 'https://fonts.googleapis.com/css2?family=Dancing+Script:wght@700&family=Inter:wght@400;500;600;700;800&display=swap';
const TITLE_FONT = "'Dancing Script', 'Brush Script MT', cursive";
const OUTPUT = 4096; // lado do PNG, em pixels (o máximo de área do canvas no Safari do iPhone)
const TITLE_SCALE = 1.2 * 1.3 * 1.3; // tamanho do título em relação ao da primeira versão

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
  const cw = r - l;
  const ch = b - t;
  const pr = panel && !panel.hidden ? panel.getBoundingClientRect() : null;
  const pw = pr?.width > 0 && pr?.height > 0 ? Math.ceil(pr.width) : 0;
  const ph = pw ? Math.ceil(Math.min(pr.height, Math.max(ch * 1.2, pw * 1.9))) : 0;

  // Quadrado de lado `side` com margem, espaço para o título no alto (o
  // título cresce com o quadrado: resolve-se side) e o conteúdo com o painel
  // ao lado ou abaixo, o que der o quadrado menor (o conteúdo maior).
  const margin = 0.03; // da largura do quadrado, em cada lado e entre os dois
  const titleSpace = 1.7 * titleRatio; // da altura do quadrado
  const sideOf = (w, h, gx, gy) => Math.max(w / (1 - (2 + gx) * margin), h / (1 - (2 + gy) * margin - titleSpace));
  const beside = sideOf(cw + pw, Math.max(ch, ph), pw ? 1 : 0, 0);
  const below = sideOf(Math.max(cw, pw), ch + ph, 0, pw ? 1 : 0);
  const stacked = pw > 0 && below < beside;
  const side = Math.min(beside, below);
  const gap = pw ? side * margin : 0;
  const blockW = stacked ? Math.max(cw, pw) : cw + gap + pw;
  const blockH = stacked ? ch + gap + ph : Math.max(ch, ph);
  // bloco centrado na horizontal; na vertical, a sobra vai metade para cima
  const bx = (side - blockW) / 2;
  const by = side * (margin + titleSpace) + (side - blockH - side * (2 * margin + titleSpace)) / 2;
  const cx0 = stacked ? bx + (blockW - cw) / 2 : bx; // canto do conteúdo
  const cy0 = stacked ? by : by + (blockH - ch) / 2;
  const px0 = stacked ? bx + (blockW - pw) / 2 : bx + cw + gap; // canto do painel
  const py0 = stacked ? by + ch + gap : by + (blockH - ph) / 2;
  const x0 = l - cx0;
  const y0 = t - cy0;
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
    root.append(panelObject(panel, px0, py0, pw, ph));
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
