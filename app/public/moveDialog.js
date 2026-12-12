const PREVIEW_DEBOUNCE_MS = 250;
const MARKDOWN_EXTENSION = '.md';

function escapeText(text) {
  return text.replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
}

function normalizeTarget(rawValue, currentPath) {
  var value = rawValue.trim().replace(/^\/+/, '');
  if (!value) return '';
  if (value.endsWith('/')) value += currentPath.split('/').pop();
  return value.endsWith(MARKDOWN_EXTENSION) ? value : value + MARKDOWN_EXTENSION;
}

async function requestJson(url, options) {
  var response = await fetch(url, options);
  var payload = await response.json();
  if (!response.ok) throw new Error(payload.error ?? response.statusText);
  return payload;
}

export function openMoveDialog({ path, folders, childCount = 0, suggestedPath = null }) {
  return new Promise(resolve => {
    var backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    backdrop.innerHTML = `
      <form class="modal" autocomplete="off">
        <h3>Move page</h3>
        <label for="move-path">New path <small>inside wikis/pages, ".md" is added if missing, end with "/" to keep the file name</small></label>
        <input id="move-path" list="move-folders" spellcheck="false">
        <datalist id="move-folders">${folders.map(folder => `<option value="${escapeText(folder)}/"></option>`).join('')}</datalist>
        ${childCount ? `<label class="modal-check"><input type="checkbox" id="move-children" checked> Also move its ${childCount} child page${childCount === 1 ? '' : 's'} (the folder next to this page)</label>` : ''}
        <div class="modal-error" id="move-error" role="alert"></div>
        <div class="modal-impact" id="move-impact" hidden></div>
        <div class="modal-actions">
          <button type="button" id="move-cancel">Cancel</button>
          <button type="submit" id="move-submit" class="primary" disabled>Move</button>
        </div>
      </form>`;
    document.body.appendChild(backdrop);

    var form = backdrop.querySelector('form');
    var input = backdrop.querySelector('#move-path');
    var errorElement = backdrop.querySelector('#move-error');
    var impactElement = backdrop.querySelector('#move-impact');
    var submitButton = backdrop.querySelector('#move-submit');
    var childrenCheckbox = backdrop.querySelector('#move-children');
    var previewTimer = null;
    var requestCounter = 0;
    var preview = null;
    input.value = suggestedPath ?? path;

    function moveChildrenSelected() {
      return Boolean(childrenCheckbox && childrenCheckbox.checked);
    }

    function close(result) {
      document.removeEventListener('keydown', handleKeydown);
      backdrop.remove();
      resolve(result);
    }

    function handleKeydown(event) {
      if (event.key === 'Escape') close(null);
    }

    function renderImpact(summary) {
      var parts = [];
      if (summary.affected.length) {
        var items = summary.affected.map(page => `<li>${escapeText(page.title)} <small>${escapeText(page.path)}, ${page.count} link${page.count === 1 ? '' : 's'}</small></li>`).join('');
        parts.push(`<p><strong>${summary.affected.length} page${summary.affected.length === 1 ? '' : 's'}</strong> ${summary.affected.length === 1 ? 'links' : 'link'} to this page by path:</p><ul>${items}</ul>`);
      }
      if (summary.ownLinkCount) {
        parts.push(`<p>This page has <strong>${summary.ownLinkCount} relative link${summary.ownLinkCount === 1 ? '' : 's'}</strong> that ${summary.ownLinkCount === 1 ? 'needs' : 'need'} adjusting for the new location.</p>`);
      }
      if (!parts.length) {
        impactElement.innerHTML = '<p>No relative links need updating.</p>';
        impactElement.hidden = false;
        return;
      }
      parts.push('<label class="modal-check"><input type="checkbox" id="move-update" checked> Update these relative links (recommended)</label>');
      parts.push('<p class="modal-warning" id="move-warning" hidden>Links that are not updated will stop working.</p>');
      impactElement.innerHTML = parts.join('');
      impactElement.hidden = false;
      var checkbox = impactElement.querySelector('#move-update');
      var warning = impactElement.querySelector('#move-warning');
      checkbox.addEventListener('change', () => { warning.hidden = checkbox.checked; });
    }

    async function refreshPreview() {
      var target = normalizeTarget(input.value, path);
      requestCounter += 1;
      var ticket = requestCounter;
      preview = null;
      submitButton.disabled = true;
      if (!target || target === path) {
        errorElement.textContent = '';
        impactElement.hidden = true;
        return;
      }
      try {
        var summary = await requestJson(`/api/move-preview?from=${encodeURIComponent(path)}&to=${encodeURIComponent(target)}&moveChildren=${moveChildrenSelected()}`);
        if (ticket !== requestCounter) return;
        if (summary.error) {
          errorElement.textContent = summary.error;
          impactElement.hidden = true;
          return;
        }
        errorElement.textContent = '';
        preview = { target, summary };
        submitButton.disabled = false;
        renderImpact(summary);
      } catch (error) {
        if (ticket === requestCounter) errorElement.textContent = error.message;
      }
    }

    input.addEventListener('input', () => {
      clearTimeout(previewTimer);
      submitButton.disabled = true;
      previewTimer = setTimeout(refreshPreview, PREVIEW_DEBOUNCE_MS);
    });
    childrenCheckbox?.addEventListener('change', refreshPreview);
    backdrop.querySelector('#move-cancel').addEventListener('click', () => close(null));
    backdrop.addEventListener('mousedown', event => {
      if (event.target === backdrop) close(null);
    });
    document.addEventListener('keydown', handleKeydown);

    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (!preview) return;
      var updateCheckbox = impactElement.querySelector('#move-update');
      var updateLinks = updateCheckbox ? updateCheckbox.checked : false;
      submitButton.disabled = true;
      submitButton.textContent = 'Moving...';
      try {
        var result = await requestJson('/api/move', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ from: path, to: preview.target, updateLinks, moveChildren: moveChildrenSelected() })
        });
        close(result);
      } catch (error) {
        errorElement.textContent = error.message;
        submitButton.textContent = 'Move';
        submitButton.disabled = false;
      }
    });

    input.focus();
    if (suggestedPath) {
      refreshPreview();
    } else {
      var extensionIndex = path.lastIndexOf('/') + 1;
      input.setSelectionRange(extensionIndex, path.length - MARKDOWN_EXTENSION.length);
    }
  });
}
