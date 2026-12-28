import { fetchDiagram, isDarkTheme, loadExcalidraw } from '/excalidrawLoader.js';

export const READ_MODE = 'read';
export const WRITE_MODE = 'write';

const SAVE_SHORTCUT_KEY = 's';
const DEFAULT_DIAGRAM_NAME = 'Diagram';
const DISCARD_QUESTION = 'Close and discard your unsaved changes to this diagram?';

const WINDOW_HTML = `
  <div class="diagram-window" role="dialog" aria-modal="true" aria-label="Excalidraw diagram">
    <div class="diagram-header">
      <input class="diagram-name" aria-label="Diagram name" spellcheck="false">
      <div class="diagram-modes" role="group" aria-label="Mode">
        <button type="button" data-mode="${READ_MODE}">Read</button>
        <button type="button" data-mode="${WRITE_MODE}">Write</button>
      </div>
      <span class="diagram-status" role="status">Loading...</span>
      <button type="button" class="diagram-close">Close</button>
      <button type="button" class="diagram-save primary" disabled>Save and close</button>
    </div>
    <div class="diagram-canvas"></div>
  </div>`;

async function sendDiagram(url, name, source) {
  var target = url ? `url=${encodeURIComponent(decodeURIComponent(url))}` : `name=${encodeURIComponent(name)}`;
  var response = await fetch(`/api/diagram?${target}`, {
    method: url ? 'PUT' : 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: source
  });
  var payload = await response.json();
  if (!response.ok) throw new Error(payload.error ?? response.statusText);
  return url ?? payload.url;
}

export function openDiagramDialog({ url = null, name = '', mode = WRITE_MODE }) {
  return new Promise(resolve => {
    var backdrop = document.createElement('div');
    backdrop.className = 'diagram-backdrop';
    backdrop.innerHTML = WINDOW_HTML;
    var nameInput = backdrop.querySelector('.diagram-name');
    var modeButtons = [...backdrop.querySelectorAll('[data-mode]')];
    var statusElement = backdrop.querySelector('.diagram-status');
    var saveButton = backdrop.querySelector('.diagram-save');
    var canvas = backdrop.querySelector('.diagram-canvas');

    var library = null;
    var root = null;
    var excalidrawApi = null;
    var initialData = null;
    var scene = null;
    var savedFingerprint = null;
    var savedUrl = url;
    var hasSaved = false;
    var saving = null;
    var closed = false;

    nameInput.value = name || DEFAULT_DIAGRAM_NAME;
    nameInput.readOnly = Boolean(url);
    document.body.appendChild(backdrop);

    function readName() {
      return nameInput.value.trim() || DEFAULT_DIAGRAM_NAME;
    }

    function fingerprintOf({ elements, appState }) {
      return `${library.hashElementsVersion(elements)}:${appState.viewBackgroundColor}`;
    }

    function isDirty() {
      return scene !== null && fingerprintOf(scene) !== savedFingerprint;
    }

    function refreshSaveState() {
      var dirty = isDirty();
      saveButton.disabled = !dirty || saving !== null;
      if (saving) statusElement.textContent = 'Saving...';
      else if (dirty) statusElement.textContent = 'Unsaved changes';
      else statusElement.textContent = hasSaved ? 'Saved' : '';
    }

    function handleSceneChange(elements, appState, files) {
      scene = { elements, appState, files };
      if (savedFingerprint === null) {
        savedFingerprint = fingerprintOf(scene);
        if (elements.length) excalidrawApi.scrollToContent(elements, { fitToContent: true, animate: false });
      }
      refreshSaveState();
    }

    function renderCanvas() {
      for (var button of modeButtons) button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
      if (!root) return;
      root.render(library.createElement(library.Excalidraw, {
        initialData,
        name: readName(),
        theme: isDarkTheme() ? 'dark' : 'light',
        viewModeEnabled: mode === READ_MODE,
        autoFocus: true,
        UIOptions: { canvasActions: { saveToActiveFile: false } },
        excalidrawAPI: api => { excalidrawApi = api; },
        onChange: handleSceneChange
      }));
    }

    async function persist() {
      var { elements, appState, files } = scene;
      var fingerprint = fingerprintOf(scene);
      savedUrl = await sendDiagram(savedUrl, readName(), library.serializeAsJSON(elements, appState, files, 'local'));
      savedFingerprint = fingerprint;
      hasSaved = true;
      nameInput.readOnly = true;
    }

    async function save() {
      if (saving) await saving;
      if (!isDirty()) return true;
      var failure = null;
      saving = persist().catch(error => { failure = error; });
      refreshSaveState();
      await saving;
      saving = null;
      refreshSaveState();
      if (failure) statusElement.textContent = `Save failed: ${failure.message}`;
      return failure === null;
    }

    function close() {
      closed = true;
      document.removeEventListener('keydown', handleKeydown, true);
      window.removeEventListener('beforeunload', handleBeforeUnload);
      root?.unmount();
      backdrop.remove();
      resolve(hasSaved ? { url: savedUrl, name: readName() } : null);
    }

    async function requestClose() {
      if (saving) await saving;
      if (closed || (isDirty() && !confirm(DISCARD_QUESTION))) return;
      close();
    }

    async function saveAndClose() {
      if (await save() && !closed) close();
    }

    function handleKeydown(event) {
      if ((event.metaKey || event.ctrlKey) && !event.shiftKey && event.key.toLowerCase() === SAVE_SHORTCUT_KEY) {
        event.preventDefault();
        event.stopPropagation();
        save();
      } else if (event.key === 'Escape' && mode === READ_MODE && !isDirty()) {
        requestClose();
      }
    }

    function handleBeforeUnload(event) {
      if (isDirty()) event.preventDefault();
    }

    async function start() {
      try {
        var [loadedLibrary, storedScene] = await Promise.all([loadExcalidraw(), url ? fetchDiagram(url) : null]);
        if (closed) return;
        library = loadedLibrary;
        initialData = storedScene;
        root = library.createRoot(canvas);
        statusElement.textContent = '';
        renderCanvas();
      } catch (error) {
        statusElement.textContent = error.message;
      }
    }

    for (var button of modeButtons) {
      button.addEventListener('click', event => {
        mode = event.currentTarget.dataset.mode;
        renderCanvas();
      });
    }
    backdrop.querySelector('.diagram-close').addEventListener('click', requestClose);
    saveButton.addEventListener('click', saveAndClose);
    document.addEventListener('keydown', handleKeydown, true);
    window.addEventListener('beforeunload', handleBeforeUnload);
    renderCanvas();
    start();
  });
}
