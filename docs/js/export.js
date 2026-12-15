// Exporta o mapa como PNG, exatamente como está na tela (nível, zoom e
// posição atuais). O SVG é clonado com tudo o que ele usa embutido — o CSS
// do site, a fonte Inter e as imagens (logos e textura de circuito) como
// data URLs —, desenhado num canvas e baixado como arquivo.

const FONT_CSS = 'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap';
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
 * @font-face da Inter com os arquivos embutidos (só os subconjuntos latinos,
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

/**
 * Gera o PNG do mapa e inicia o download.
 * @param {SVGSVGElement} svg  o mapa
 * @param {string} filename  nome do arquivo
 * @param {string} background  cor do fundo (a "água" em volta do mapa)
 */
export async function exportMapPng(svg, filename, background) {
  const rect = svg.getBoundingClientRect();
  const width = Math.round(rect.width);
  const height = Math.round(rect.height);
  if (!width || !height) throw new Error('mapa sem tamanho');

  const clone = svg.cloneNode(true);
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink');
  clone.setAttribute('width', width);
  clone.setAttribute('height', height);
  clone.classList.remove('dragging');
  clone.querySelector('.hover-outline')?.removeAttribute('d');

  // imagens (logos, textura do globo) como data URLs
  const images = [...clone.querySelectorAll('image')];
  await Promise.all(images.map(async (img) => {
    const href = img.getAttribute('href') ?? img.getAttribute('xlink:href');
    if (!href || href.startsWith('data:')) return;
    try {
      img.setAttribute('href', await fetchDataUrl(new URL(href, document.baseURI).href));
    } catch (err) {
      console.warn('Exportar: imagem não embutida', href, err);
      img.remove();
    }
  }));

  const style = document.createElementNS('http://www.w3.org/2000/svg', 'style');
  style.textContent = `${await fontCss()}\n${siteCss()}`;
  clone.insertBefore(style, clone.firstChild);

  const markup = new XMLSerializer().serializeToString(clone);
  const url = URL.createObjectURL(new Blob([markup], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const img = new Image();
    img.decoding = 'async';
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = () => reject(new Error('falha ao desenhar o SVG'));
      img.src = url;
    });
    const scale = Math.min(Math.max(2, window.devicePixelRatio || 1), MAX_SIDE / Math.max(width, height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const png = await new Promise((resolve, reject) => {
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('falha ao gerar o PNG'))), 'image/png');
    });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(png);
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 4000);
  } finally {
    URL.revokeObjectURL(url);
  }
}
