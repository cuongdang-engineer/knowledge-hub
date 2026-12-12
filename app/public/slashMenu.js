const CURSOR_START = '\u0001';
const CURSOR_END = '\u0002';
const WIKI_TRIGGER_PATTERN = /\[\[([^\]\n]*)$/;
const SLASH_TRIGGER_PATTERN = /(^|\s)\/([\w+#-]*)$/;
const WIKI_CLOSING = ']]';
const MAX_MENU_ITEMS = 30;
const CODE_LANGUAGES = [
  ['Java', 'java'], ['JavaScript', 'javascript'], ['TypeScript', 'typescript'], ['Python', 'python'], ['SQL', 'sql'],
  ['Bash', 'bash'], ['JSON', 'json'], ['YAML', 'yaml'], ['XML / HTML', 'xml'], ['CSS', 'css'], ['Go', 'go'],
  ['Kotlin', 'kotlin'], ['Rust', 'rust'], ['Groovy / Gradle', 'groovy'], ['Dockerfile', 'dockerfile'], ['Properties', 'properties'], ['Diff', 'diff']
];
const MIRROR_PROPERTIES = ['fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing', 'tabSize', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth', 'boxSizing'];

const TABLE_TEMPLATE = `| ${CURSOR_START}Column A${CURSOR_END} | Column B |\n| --- | --- |\n|  |  |\n`;

const COMMANDS = [
  { label: 'Heading 1', hint: '#', keywords: 'h1 title', text: `# ${CURSOR_START}` },
  { label: 'Heading 2', hint: '##', keywords: 'h2', text: `## ${CURSOR_START}` },
  { label: 'Heading 3', hint: '###', keywords: 'h3', text: `### ${CURSOR_START}` },
  { label: 'Bullet list', hint: '-', keywords: 'ul list', text: `- ${CURSOR_START}` },
  { label: 'Numbered list', hint: '1.', keywords: 'ol list', text: `1. ${CURSOR_START}` },
  { label: 'Task list', hint: '[ ]', keywords: 'todo checkbox', text: `- [ ] ${CURSOR_START}` },
  { label: 'Quote', hint: '>', keywords: 'blockquote', text: `> ${CURSOR_START}` },
  { label: 'Table', hint: '|||', keywords: 'grid', text: TABLE_TEMPLATE },
  { label: 'Divider', hint: '---', keywords: 'hr line rule', text: `---\n${CURSOR_START}` },
  { label: 'Code block', hint: '```', keywords: 'code fence', text: `\`\`\`\n${CURSOR_START}\n\`\`\`` },
  { label: 'Inline code', hint: '`', keywords: 'code', text: `\`${CURSOR_START}code${CURSOR_END}\`` },
  ...CODE_LANGUAGES.map(([label, language]) => ({ label: `Code: ${label}`, hint: language, keywords: `code ${language}`, text: `\`\`\`${language}\n${CURSOR_START}\n\`\`\`` })),
  { label: 'Link', hint: '[ ]( )', keywords: 'url href', text: `[${CURSOR_START}link text${CURSOR_END}](https://)` },
  { label: 'Link to note', hint: '[[ ]]', keywords: 'wiki page note', action: 'wiki' },
  { label: 'Image: upload', hint: 'file', keywords: 'picture photo upload', action: 'upload' },
  { label: 'Image: from URL', hint: '![ ]( )', keywords: 'picture photo url', text: `![${CURSOR_START}alt text${CURSOR_END}](https://)` }
];

function measureCaret(textarea, position) {
  var style = getComputedStyle(textarea);
  var mirror = document.createElement('div');
  for (var property of MIRROR_PROPERTIES) mirror.style[property] = style[property];
  mirror.style.position = 'absolute';
  mirror.style.visibility = 'hidden';
  mirror.style.whiteSpace = 'pre-wrap';
  mirror.style.wordWrap = 'break-word';
  mirror.style.width = `${textarea.offsetWidth}px`;
  mirror.textContent = textarea.value.slice(0, position);
  var marker = document.createElement('span');
  marker.textContent = '​';
  mirror.appendChild(marker);
  document.body.appendChild(mirror);
  var offset = { left: marker.offsetLeft, top: marker.offsetTop };
  mirror.remove();
  var rect = textarea.getBoundingClientRect();
  var lineHeight = parseFloat(style.lineHeight) || 20;
  return { left: rect.left + offset.left - textarea.scrollLeft, top: rect.top + offset.top - textarea.scrollTop + lineHeight };
}

function matchesQuery(item, query) {
  if (!query) return true;
  return `${item.label} ${item.keywords ?? ''}`.toLowerCase().includes(query);
}

function rankByQuery(items, query) {
  if (!query) return items;
  var startsWith = item => (item.label.toLowerCase().startsWith(query) || (item.keywords ?? '').split(' ').some(word => word.startsWith(query))) ? 0 : 1;
  return [...items].sort((a, b) => startsWith(a) - startsWith(b));
}

function stripCursorMarkers(text) {
  var startIndex = text.indexOf(CURSOR_START);
  var cleaned = text.replace(CURSOR_START, '');
  var endIndex = cleaned.indexOf(CURSOR_END);
  cleaned = cleaned.replace(CURSOR_END, '');
  var selectionStart = startIndex < 0 ? cleaned.length : startIndex;
  var selectionEnd = endIndex < 0 ? selectionStart : endIndex;
  return { text: cleaned, selectionStart, selectionEnd };
}

export function attachSlashMenu(textarea, { getPages, uploadImage }) {
  var menu = document.createElement('div');
  menu.className = 'slash-menu';
  menu.hidden = true;
  document.body.appendChild(menu);

  var fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.accept = 'image/*';
  fileInput.hidden = true;
  document.body.appendChild(fileInput);

  var state = { trigger: null, items: [], activeIndex: 0 };
  var pendingUploadPosition = 0;

  function notifyChange() {
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function replaceRange(start, end, text, selectionStart, selectionEnd) {
    textarea.setRangeText(text, start, end, 'end');
    textarea.setSelectionRange(start + selectionStart, start + selectionEnd);
    textarea.focus();
    notifyChange();
  }

  function hide() {
    menu.hidden = true;
    state = { trigger: null, items: [], activeIndex: 0 };
  }

  function detectTrigger() {
    var caret = textarea.selectionStart;
    if (textarea.selectionEnd !== caret) return null;
    var before = textarea.value.slice(0, caret);
    var wikiMatch = WIKI_TRIGGER_PATTERN.exec(before);
    if (wikiMatch) return { kind: 'wiki', start: caret - wikiMatch[0].length, query: wikiMatch[1].toLowerCase(), caret };
    var slashMatch = SLASH_TRIGGER_PATTERN.exec(before);
    if (slashMatch) return { kind: 'slash', start: caret - slashMatch[2].length - 1, query: slashMatch[2].toLowerCase(), caret };
    return null;
  }

  function buildItems(trigger) {
    if (trigger.kind === 'wiki') {
      return getPages()
        .filter(page => `${page.title} ${page.path}`.toLowerCase().includes(trigger.query))
        .sort((a, b) => a.title.localeCompare(b.title))
        .slice(0, MAX_MENU_ITEMS)
        .map(page => ({ label: page.title, hint: page.path, page }));
    }
    return rankByQuery(COMMANDS.filter(command => matchesQuery(command, trigger.query)), trigger.query).slice(0, MAX_MENU_ITEMS);
  }

  function render() {
    menu.innerHTML = '';
    state.items.forEach((item, index) => {
      var row = document.createElement('div');
      row.className = index === state.activeIndex ? 'slash-item active' : 'slash-item';
      var label = document.createElement('span');
      label.textContent = item.label;
      var hint = document.createElement('small');
      hint.textContent = item.hint ?? '';
      row.append(label, hint);
      row.addEventListener('mousedown', event => {
        event.preventDefault();
        choose(index);
      });
      menu.appendChild(row);
    });
    menu.querySelector('.active')?.scrollIntoView({ block: 'nearest' });
  }

  function place(trigger) {
    menu.hidden = false;
    var coordinates = measureCaret(textarea, trigger.start);
    var height = menu.offsetHeight;
    var top = coordinates.top + height > window.innerHeight ? coordinates.top - height - 24 : coordinates.top;
    menu.style.left = `${Math.max(8, Math.min(coordinates.left, window.innerWidth - menu.offsetWidth - 8))}px`;
    menu.style.top = `${Math.max(8, top)}px`;
  }

  function update() {
    var trigger = detectTrigger();
    if (!trigger) return hide();
    var items = buildItems(trigger);
    if (!items.length) return hide();
    var sameQuery = state.trigger && state.trigger.kind === trigger.kind && state.trigger.start === trigger.start;
    state = { trigger, items, activeIndex: sameQuery ? Math.min(state.activeIndex, items.length - 1) : 0 };
    render();
    place(trigger);
  }

  function choose(index) {
    var item = state.items[index];
    var trigger = state.trigger;
    if (!item || !trigger) return;
    hide();
    if (trigger.kind === 'wiki') {
      var closing = textarea.value.slice(trigger.caret, trigger.caret + WIKI_CLOSING.length) === WIKI_CLOSING ? WIKI_CLOSING.length : 0;
      var inserted = `${item.page.title}${WIKI_CLOSING}`;
      replaceRange(trigger.start + 2, trigger.caret + closing, inserted, inserted.length, inserted.length);
      hide();
      return;
    }
    if (item.action === 'wiki') {
      replaceRange(trigger.start, trigger.caret, '[[]]', 2, 2);
      return;
    }
    if (item.action === 'upload') {
      replaceRange(trigger.start, trigger.caret, '', 0, 0);
      pendingUploadPosition = trigger.start;
      fileInput.value = '';
      fileInput.click();
      return;
    }
    var { text, selectionStart, selectionEnd } = stripCursorMarkers(item.text);
    replaceRange(trigger.start, trigger.caret, text, selectionStart, selectionEnd);
    hide();
  }

  async function insertImage(file, position) {
    var placeholder = `![uploading ${file.name || 'image'}...]()`;
    replaceRange(position, position, placeholder, placeholder.length, placeholder.length);
    try {
      var url = await uploadImage(file);
      var altText = (file.name || 'image').replace(/\.[^.]+$/, '');
      var markdown = `![${altText}](${url})`;
      var index = textarea.value.indexOf(placeholder);
      if (index >= 0) {
        var caretWasAfter = textarea.selectionStart >= index + placeholder.length;
        textarea.setRangeText(markdown, index, index + placeholder.length, caretWasAfter ? 'end' : 'preserve');
        notifyChange();
      }
    } catch (error) {
      var failedIndex = textarea.value.indexOf(placeholder);
      if (failedIndex >= 0) textarea.setRangeText('', failedIndex, failedIndex + placeholder.length, 'preserve');
      notifyChange();
      alert(`Image upload failed: ${error.message}`);
    }
  }

  fileInput.addEventListener('change', () => {
    var file = fileInput.files[0];
    if (file) insertImage(file, Math.min(pendingUploadPosition, textarea.value.length));
  });

  textarea.addEventListener('input', update);
  textarea.addEventListener('click', update);
  textarea.addEventListener('blur', hide);
  textarea.addEventListener('keyup', event => {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight' || event.key === 'Home' || event.key === 'End') update();
  });
  textarea.addEventListener('keydown', event => {
    if (menu.hidden) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      var step = event.key === 'ArrowDown' ? 1 : -1;
      state.activeIndex = (state.activeIndex + step + state.items.length) % state.items.length;
      render();
    } else if (event.key === 'Enter' || event.key === 'Tab') {
      event.preventDefault();
      choose(state.activeIndex);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      hide();
    }
  });

  function firstImage(fileList) {
    return [...(fileList ?? [])].find(file => file.type.startsWith('image/'));
  }

  textarea.addEventListener('paste', event => {
    var file = firstImage(event.clipboardData?.files);
    if (!file) return;
    event.preventDefault();
    insertImage(file, textarea.selectionStart);
  });
  textarea.addEventListener('dragover', event => {
    if (firstImage(event.dataTransfer?.files) || [...(event.dataTransfer?.types ?? [])].includes('Files')) event.preventDefault();
  });
  textarea.addEventListener('drop', event => {
    var file = firstImage(event.dataTransfer?.files);
    if (!file) return;
    event.preventDefault();
    insertImage(file, textarea.selectionStart);
  });

  return {
    destroy() {
      menu.remove();
      fileInput.remove();
    }
  };
}
