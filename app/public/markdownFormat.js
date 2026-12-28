import { describeUnclosedBlock, FRONT_MATTER_LINE, scanMarkdown, TEXT_LINE } from '/markdownLines.js';

const EMPTY_TASK_PATTERN = /^[\s>]*(?:[-*+]|\d+[.)])\s+\[[ xX]\]$/;
const PRETTIER_OPTIONS = { parser: 'markdown', proseWrap: 'preserve', embeddedLanguageFormatting: 'off' };

async function loadPrettier() {
  var [prettier, markdownPlugin] = await Promise.all([import('/vendor/prettier.js'), import('/vendor/prettier-markdown.js')]);
  return { prettier, plugins: [markdownPlugin.default ?? markdownPlugin] };
}

function findBodyStart({ lines }) {
  return lines.find(line => line.kind !== FRONT_MATTER_LINE)?.start ?? null;
}

function keepEmptyTasks(body, caret) {
  var text = '';
  for (var line of scanMarkdown(body).lines) {
    var isEmptyTask = line.kind === TEXT_LINE && EMPTY_TASK_PATTERN.test(line.text);
    if (isEmptyTask && line.start + line.text.length < caret) caret += 1;
    text += `${line.text}${isEmptyTask ? ' ' : ''}\n`;
  }
  return { text: text.slice(0, -1), caret };
}

export async function formatMarkdown(source, caret) {
  var scan = scanMarkdown(source);
  if (scan.unclosedBlock) throw new Error(`Line ${scan.unclosedBlock.number}: ${describeUnclosedBlock(scan.unclosedBlock)}`);
  var bodyStart = findBodyStart(scan);
  if (bodyStart === null || !source.slice(bodyStart).trim()) return { text: source, caret };
  var { prettier, plugins } = await loadPrettier();
  var result = await prettier.formatWithCursor(source.slice(bodyStart), { ...PRETTIER_OPTIONS, plugins, cursorOffset: Math.max(0, caret - bodyStart) });
  var header = bodyStart ? `${source.slice(0, bodyStart).trimEnd()}\n\n` : '';
  var body = keepEmptyTasks(result.formatted, Math.max(0, result.cursorOffset));
  return { text: header + body.text, caret: caret < bodyStart ? caret : header.length + body.caret };
}

function findChangedRange(before, after) {
  var start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start += 1;
  var suffix = 0;
  var longestSuffix = Math.min(before.length, after.length) - start;
  while (suffix < longestSuffix && before[before.length - 1 - suffix] === after[after.length - 1 - suffix]) suffix += 1;
  return { start, end: before.length - suffix, text: after.slice(start, after.length - suffix) };
}

export async function formatTextarea(textarea) {
  var source = textarea.value;
  var formatted = await formatMarkdown(source, textarea.selectionStart);
  if (!textarea.isConnected) return;
  if (textarea.value !== source) throw new Error('The text changed while formatting. Try again.');
  textarea.focus();
  if (formatted.text === source) return;
  var scrollTop = textarea.scrollTop;
  var { start, end, text } = findChangedRange(source, formatted.text);
  textarea.setSelectionRange(start, end);
  var replaced = document.execCommand(text ? 'insertText' : 'delete', false, text);
  if (!replaced) {
    textarea.setRangeText(text, start, end, 'end');
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
  }
  textarea.setSelectionRange(formatted.caret, formatted.caret);
  textarea.scrollTop = scrollTop;
}
