const BUNDLE_URL = '/vendor/excalidraw/excalidraw.js';
const STYLES_URL = '/vendor/excalidraw/excalidraw.css';
const ASSET_PATH = '/vendor/excalidraw/';

var libraryPromise = null;

function loadStyles() {
  return new Promise((resolve, reject) => {
    var link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = STYLES_URL;
    link.addEventListener('load', resolve);
    link.addEventListener('error', () => {
      link.remove();
      reject(new Error('Excalidraw is not built. Run "npm install" in the app folder.'));
    });
    document.head.prepend(link);
  });
}

async function importLibrary() {
  window.EXCALIDRAW_ASSET_PATH = ASSET_PATH;
  await loadStyles();
  return import(BUNDLE_URL);
}

export function loadExcalidraw() {
  libraryPromise ??= importLibrary().catch(error => {
    libraryPromise = null;
    throw error;
  });
  return libraryPromise;
}

export function isDarkTheme() {
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export async function fetchDiagram(url) {
  var response = await fetch(url);
  if (response.status === 404) throw new Error(`Diagram not found: ${decodeURIComponent(url)}`);
  if (!response.ok) throw new Error(`Cannot load ${decodeURIComponent(url)}: ${response.statusText}`);
  return response.json();
}
