// Exporta o mapa como PNG quadrado (1:1, para redes sociais), com a vista
// da tela (nível, zoom e posição atuais) no centro: o mapa se estende para
// os lados ou para cima e para baixo até fechar o quadrado, sem cortar nada
// do que está na tela. No alto, por cima do mapa e sem fundo, o título
// "Brazil Silicon Roadmap" na fonte do título do site. O SVG é clonado com tudo o que ele usa embutido — o CSS
// do site, a fonte Inter e as imagens (logos e textura de circuito) como
// data URLs —, desenhado num canvas e baixado como arquivo.

const FONT_CSS = 'https://fonts.googleapis.com/css2?family=Dancing+Script:wght@700&family=Inter:wght@400;500;600;700;800&display=swap';
const TITLE = 'Brazil Silicon Roadmap';
const MAX_SIDE = 6000; // lado máximo do PNG, em pixels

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

/** Troca o endereço das imagens (<image> do SVG e <img> do HTML) por data URLs. */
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
 * Cópia de um elemento HTML sobreposto ao mapa (o painel lateral) para um
 * <foreignObject>, na mesma posição e no mesmo ponto da rolagem.
 */
function overlayObject(el, origin) {
  const r = el.getBoundingClientRect();
  const fo = document.createElementNS(SVG_NS, 'foreignObject');
  fo.setAttribute('x', Math.round(r.left - origin.left));
  fo.setAttribute('y', Math.round(r.top - origin.top));
  fo.setAttribute('width', Math.ceil(r.width));
  fo.setAttribute('height', Math.ceil(r.height));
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
  clone.style.cssText += ';position:static;inset:auto;width:100%;height:100%;max-height:none;margin:0;overflow:hidden;box-shadow:none';
  // a rolagem do painel vira um deslocamento do conteúdo
  const inner = document.createElementNS(XHTML_NS, 'div');
  inner.style.transform = `translateY(${-el.scrollTop}px)`;
  inner.append(...clone.childNodes);
  clone.append(inner);
  wrap.append(clone);
  fo.append(wrap);
  return fo;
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
 * @param {HTMLElement[]} overlays  elementos HTML por cima do mapa a incluir
 *   (o painel lateral); os que não estão sobre o mapa ficam de fora
 */
export async function exportMapPng(svg, filename, background, overlays = []) {
  const rect = svg.getBoundingClientRect();
  const width = Math.round(rect.width);
  const height = Math.round(rect.height);
  if (!width || !height) throw new Error('mapa sem tamanho');

  // Quadrado de lado `side`, todo de mapa, com a vista da tela
  // (width x height) no centro e pelo menos `band` de mapa acima dela para
  // o título, que fica por cima do mapa, sem fundo.
  const band = Math.round(Math.min(110, Math.max(56, Math.max(width, height) * 0.06)));
  const side = Math.max(width, height + band);
  const mapH = side;
  const offX = (side - width) / 2;
  const offY = Math.min(side - height, Math.max(band, (side - height) / 2));

  // o mapa, como <svg> aninhado, com o viewBox ampliado na mesma escala
  const map = svg.cloneNode(true);
  map.classList.remove('dragging');
  map.querySelector('.hover-outline')?.removeAttribute('d');
  map.setAttribute('x', 0);
  map.setAttribute('y', 0);
  map.setAttribute('width', side);
  map.setAttribute('height', mapH);
  map.style.cssText += `;width:${side}px;height:${mapH}px`;
  const vb = svg.viewBox.baseVal;
  if (vb && vb.width && vb.height) {
    // área visível na tela (preserveAspectRatio "xMidYMid meet")
    const k = Math.min(width / vb.width, height / vb.height);
    const vx = vb.x - (width / k - vb.width) / 2;
    const vy = vb.y - (height / k - vb.height) / 2;
    map.setAttribute('viewBox', [vx - offX / k, vy - offY / k, side / k, mapH / k].map((v) => v.toFixed(2)).join(' '));
  }
  await inlineImages(map);

  const style = document.createElementNS(SVG_NS, 'style');
  style.textContent = `${await fontCss()}\n${siteCss()}`;
  // Título por cima do mapa, sem fundo, no meio do mapa que sobra acima da
  // vista da tela; a fonte cabe na largura (a Dancing Script ocupa ~8,6
  // vezes o tamanho da fonte nesse texto). Contorno escuro e sombra para
  // ler bem tanto sobre o fundo escuro quanto sobre a terra clara.
  const titleSize = Math.min(band * 0.66, (side * 0.88) / 8.6);
  const titleY = Math.max(offY / 2, band * 0.62);
  const titleBand = () => {
    const g = document.createElementNS(SVG_NS, 'g');
    for (const [dx, dy, fill, stroke] of [
      [2, 3, 'rgba(0,0,0,0.35)', 'rgba(0,0,0,0.35)'],
      [0, 0, '#ffffff', 'rgba(24,26,32,0.85)'],
    ]) {
      const text = document.createElementNS(SVG_NS, 'text');
      for (const [k, v] of Object.entries({
        x: side / 2 + dx, y: titleY + dy, fill, stroke, 'stroke-width': (titleSize * 0.07).toFixed(1),
        'stroke-linejoin': 'round', 'paint-order': 'stroke', 'text-anchor': 'middle', 'dominant-baseline': 'central',
        'font-family': "'Dancing Script', 'Brush Script MT', cursive", 'font-weight': 700, 'font-size': titleSize.toFixed(1),
      })) text.setAttribute(k, v);
      text.textContent = TITLE;
      g.append(text);
    }
    return g;
  };

  const build = (withOverlays) => {
    const root = document.createElementNS(SVG_NS, 'svg');
    root.setAttribute('xmlns', SVG_NS);
    root.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink');
    root.setAttribute('width', side);
    root.setAttribute('height', side);
    root.setAttribute('viewBox', `0 0 ${side} ${side}`);
    // regras como "svg:not([data-level='country']) .pcb-country" valem também
    // para este <svg> externo: sem o nível, o floorplan sumiria
    if (svg.dataset.level) root.setAttribute('data-level', svg.dataset.level);
    // o mapa e o painel, com o título por cima
    const body = document.createElementNS(SVG_NS, 'g');
    body.append(map.cloneNode(true));
    root.append(style.cloneNode(true), body);
    // o painel, no mesmo lugar em relação à vista da tela
    const screen = document.createElementNS(SVG_NS, 'g');
    screen.setAttribute('transform', `translate(${offX} ${offY})`);
    body.append(screen);
    if (withOverlays) {
      for (const el of overlays) {
        const r = el?.getBoundingClientRect();
        const over = r && r.width && r.height && r.left < rect.right && r.right > rect.left
          && r.top < rect.bottom && r.bottom > rect.top && !el.hidden;
        if (over) screen.append(overlayObject(el, rect));
      }
    }
    root.append(titleBand());
    return new XMLSerializer().serializeToString(root);
  };

  const scale = Math.min(Math.max(2, window.devicePixelRatio || 1), MAX_SIDE / side);
  let png = null;
  // Com o painel (HTML em <foreignObject>, que o Chrome só aceita no canvas
  // vindo de data URL); se o navegador recusar (ex.: Safari marca o canvas
  // como inseguro), sai só o mapa.
  for (const [withOverlays, asDataUrl] of [[true, true], [false, false]]) {
    if (withOverlays && !overlays.length) continue;
    try {
      const markup = await inlineOverlayImages(build(withOverlays));
      png = await rasterize(markup, side, side, scale, background, asDataUrl);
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

/** <img> do painel com endereço relativo: troca por data URL no texto final. */
async function inlineOverlayImages(markup) {
  const srcs = [...new Set([...markup.matchAll(/<img[^>]*?\ssrc="([^"]+)"/g)].map((m) => m[1]).filter((s) => !s.startsWith('data:')))];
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
