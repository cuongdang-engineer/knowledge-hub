import { fetchDiagram, isDarkTheme, loadExcalidraw } from '/excalidrawLoader.js';
import { openDiagramDialog, READ_MODE, WRITE_MODE } from '/diagramDialog.js';

const ASSETS_URL_PREFIX = '/assets/';
const DIAGRAM_EXTENSION = '.excalidraw';
const EXPORT_PADDING_PX = 16;

var renderings = new Map();

function toDiagramUrl(href) {
  if (!URL.canParse(href, location.origin)) return null;
  var { origin, pathname } = new URL(href, location.origin);
  var isDiagram = origin === location.origin && pathname.startsWith(ASSETS_URL_PREFIX) && pathname.toLowerCase().endsWith(DIAGRAM_EXTENSION);
  return isDiagram ? pathname : null;
}

function nameFromUrl(url) {
  return url.split('/').pop().slice(0, -DIAGRAM_EXTENSION.length);
}

export function buildDiagramHtml(href, label = '') {
  var url = toDiagramUrl(href);
  if (!url) return false;
  var name = label && label !== href ? encodeURIComponent(label) : nameFromUrl(url);
  return `<span class="diagram" data-url="${url}" data-name="${name}"></span>`;
}

export function buildDiagramParagraphHtml(tokens) {
  if (tokens.length !== 1) return false;
  var [token] = tokens;
  var html = false;
  if (token.type === 'link') html = buildDiagramHtml(token.href, token.text);
  if (token.type === 'text') html = buildDiagramHtml(token.text);
  return html && `<p>${html}</p>`;
}

async function renderDiagram(url) {
  var [library, scene] = await Promise.all([loadExcalidraw(), fetchDiagram(url)]);
  var elements = (scene.elements ?? []).filter(element => !element.isDeleted);
  if (!elements.length) return null;
  var svg = await library.exportToSvg({
    elements,
    appState: { ...scene.appState, exportBackground: true, exportWithDarkMode: isDarkTheme() },
    files: scene.files ?? {},
    exportPadding: EXPORT_PADDING_PX
  });
  var source = new XMLSerializer().serializeToString(svg);
  return {
    source: URL.createObjectURL(new Blob([source], { type: 'image/svg+xml' })),
    width: Math.round(Number(svg.getAttribute('width'))),
    height: Math.round(Number(svg.getAttribute('height')))
  };
}

function findRendering(url) {
  var existing = renderings.get(url);
  if (existing) return existing;
  var rendering = { status: 'loading', image: null, message: 'Loading diagram...', finished: null };
  rendering.finished = renderDiagram(url).then(image => {
    rendering.status = 'ready';
    rendering.image = image;
    rendering.message = image ? '' : 'This diagram is empty.';
  }, error => {
    rendering.status = 'failed';
    rendering.message = error.message;
  });
  renderings.set(url, rendering);
  return rendering;
}

function forgetRendering(url) {
  var rendering = renderings.get(url);
  renderings.delete(url);
  rendering?.finished.then(() => {
    if (rendering.image) URL.revokeObjectURL(rendering.image.source);
  });
}

export function forgetAllDiagrams() {
  for (var url of [...renderings.keys()]) forgetRendering(url);
}

function readDiagramName(element) {
  return decodeURIComponent(element.dataset.name);
}

async function openDiagram(element, mode) {
  var { url } = element.dataset;
  var saved = await openDiagramDialog({ url, name: readDiagramName(element), mode });
  if (!saved) return;
  forgetRendering(url);
  showDiagrams(document);
}

function buildButton(label, onClick) {
  var button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  button.addEventListener('click', onClick);
  return button;
}

function buildImage(element, image) {
  var picture = document.createElement('img');
  picture.src = image.source;
  picture.width = image.width;
  picture.height = image.height;
  picture.alt = readDiagramName(element);
  picture.addEventListener('click', () => openDiagram(element, READ_MODE));
  return picture;
}

function buildMessage(text) {
  var message = document.createElement('span');
  message.className = 'diagram-message';
  message.textContent = text;
  return message;
}

function fillDiagram(element, rendering) {
  var content = rendering.image ? buildImage(element, rendering.image) : buildMessage(rendering.message);
  element.replaceChildren(content);
  if (rendering.status !== 'ready') return;
  var actions = document.createElement('span');
  actions.className = 'diagram-actions';
  actions.append(
    buildButton('Read', () => openDiagram(element, READ_MODE)),
    buildButton('Write', () => openDiagram(element, WRITE_MODE))
  );
  element.append(actions);
}

export function showDiagrams(container) {
  for (let element of container.querySelectorAll('.diagram')) {
    let rendering = findRendering(element.dataset.url);
    fillDiagram(element, rendering);
    if (rendering.status !== 'loading') continue;
    rendering.finished.then(() => {
      if (element.isConnected && renderings.get(element.dataset.url) === rendering) fillDiagram(element, rendering);
    });
  }
}
