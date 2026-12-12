function escapeText(text) {
  return text.replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
}

export function openTitleDialog({ heading, label, describe }) {
  return new Promise(resolve => {
    var backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    backdrop.innerHTML = `
      <form class="modal" autocomplete="off">
        <h3>${escapeText(heading)}</h3>
        <label for="title-input">${escapeText(label)}</label>
        <input id="title-input" spellcheck="false">
        <div class="modal-hint" id="title-hint"></div>
        <div class="modal-actions">
          <button type="button" id="title-cancel">Cancel</button>
          <button type="submit" id="title-submit" class="primary" disabled>Create</button>
        </div>
      </form>`;
    document.body.appendChild(backdrop);
    var input = backdrop.querySelector('#title-input');
    var hint = backdrop.querySelector('#title-hint');
    var submit = backdrop.querySelector('#title-submit');

    function close(result) {
      document.removeEventListener('keydown', handleKeydown);
      backdrop.remove();
      resolve(result);
    }

    function handleKeydown(event) {
      if (event.key === 'Escape') close(null);
    }

    input.addEventListener('input', () => {
      var title = input.value.trim();
      submit.disabled = !title;
      hint.textContent = title ? `Will be saved as ${describe(title)}` : '';
    });
    backdrop.querySelector('#title-cancel').addEventListener('click', () => close(null));
    backdrop.addEventListener('mousedown', event => {
      if (event.target === backdrop) close(null);
    });
    backdrop.querySelector('form').addEventListener('submit', event => {
      event.preventDefault();
      var title = input.value.trim();
      if (title) close(title);
    });
    document.addEventListener('keydown', handleKeydown);
    input.focus();
  });
}
