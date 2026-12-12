import { measureCaret } from '/caretPosition.js';
import { findTable, serializeTable, locateCell, TABLE_OPERATIONS, stepCell } from '/tableModel.js';

const BAR_GAP = 6;
const TEXTAREA_EDGE_MARGIN = 4;

const BAR_GROUPS = [
  [
    { operation: 'rowAbove', label: '+ Row ↑', title: 'Insert a row above' },
    { operation: 'rowBelow', label: '+ Row ↓', title: 'Insert a row below' },
    { operation: 'deleteRow', label: '− Row', title: 'Delete this row' }
  ],
  [
    { operation: 'columnLeft', label: '+ Col ←', title: 'Insert a column to the left' },
    { operation: 'columnRight', label: '+ Col →', title: 'Insert a column to the right' },
    { operation: 'deleteColumn', label: '− Col', title: 'Delete this column' }
  ],
  [
    { operation: 'alignLeft', label: '⇤', title: 'Align column left' },
    { operation: 'alignCenter', label: '↔', title: 'Align column center' },
    { operation: 'alignRight', label: '⇥', title: 'Align column right' }
  ],
  [
    { operation: 'format', label: 'Format', title: 'Tidy the column widths' },
    { operation: 'deleteTable', label: 'Delete table', title: 'Remove the whole table', danger: true }
  ]
];

export function attachTableEditor(textarea) {
  var bar = document.createElement('div');
  bar.className = 'table-bar';
  bar.hidden = true;
  var buttons = new Map();
  for (var group of BAR_GROUPS) {
    var groupElement = document.createElement('div');
    groupElement.className = 'table-bar-group';
    for (var item of group) {
      var button = document.createElement('button');
      button.type = 'button';
      button.textContent = item.label;
      button.title = item.title;
      if (item.danger) button.className = 'danger';
      button.dataset.operation = item.operation;
      groupElement.appendChild(button);
      buttons.set(item.operation, button);
    }
    bar.appendChild(groupElement);
  }
  document.body.appendChild(bar);

  function replaceText(start, end, text, selectionStart, selectionEnd) {
    textarea.focus();
    textarea.setSelectionRange(start, end);
    var inserted = document.execCommand('insertText', false, text);
    if (!inserted) {
      textarea.setRangeText(text, start, end, 'end');
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    }
    textarea.setSelectionRange(selectionStart, selectionEnd);
    refresh();
  }

  function applyResult(table, result, selectCellText) {
    var serialized = serializeTable(result.model, table.indent);
    var range = locateCell(serialized, result.focus.row, result.focus.column);
    var cellStart = table.start + range.start;
    var cellEnd = table.start + range.end;
    replaceText(table.start, table.end, serialized.text, cellStart, selectCellText ? cellEnd : cellStart);
  }

  function deleteTable(table) {
    var end = textarea.value[table.end] === '\n' ? table.end + 1 : table.end;
    replaceText(table.start, end, '', table.start, table.start);
  }

  function currentTable() {
    return findTable(textarea.value, textarea.selectionStart);
  }

  function position(table) {
    var rect = textarea.getBoundingClientRect();
    var first = measureCaret(textarea, table.start);
    var last = measureCaret(textarea, table.end);
    bar.hidden = false;
    var height = bar.offsetHeight;
    var above = first.top - height - BAR_GAP;
    var below = last.bottom + BAR_GAP;
    var top = above >= rect.top + TEXTAREA_EDGE_MARGIN ? above : below;
    if (top < rect.top || top + height > rect.bottom) {
      bar.hidden = true;
      return;
    }
    var left = Math.min(Math.max(first.left, rect.left + TEXTAREA_EDGE_MARGIN), window.innerWidth - bar.offsetWidth - TEXTAREA_EDGE_MARGIN);
    bar.style.top = `${top}px`;
    bar.style.left = `${Math.max(TEXTAREA_EDGE_MARGIN, left)}px`;
  }

  function refresh() {
    var table = document.activeElement === textarea ? currentTable() : null;
    if (!table) {
      bar.hidden = true;
      return;
    }
    buttons.get('deleteRow').disabled = table.row === 0;
    buttons.get('deleteColumn').disabled = table.model.header.length <= 1;
    for (var alignment of ['alignLeft', 'alignCenter', 'alignRight']) {
      var wanted = alignment.slice(5).toLowerCase();
      buttons.get(alignment).classList.toggle('active', table.model.aligns[table.column] === wanted);
    }
    position(table);
  }

  bar.addEventListener('mousedown', event => event.preventDefault());
  bar.addEventListener('click', event => {
    var button = event.target.closest('button[data-operation]');
    if (!button || button.disabled) return;
    var table = currentTable();
    if (!table) return;
    if (button.dataset.operation === 'deleteTable') {
      deleteTable(table);
      return;
    }
    var result = TABLE_OPERATIONS[button.dataset.operation](table.model, table.row, table.column);
    if (result) applyResult(table, result, false);
  });

  textarea.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.key !== 'Tab' || event.metaKey || event.ctrlKey || event.altKey) return;
    var table = currentTable();
    if (!table) return;
    event.preventDefault();
    applyResult(table, stepCell(table.model, table.row, table.column, !event.shiftKey), true);
  });

  var scheduleRefresh = () => setTimeout(refresh, 0);
  textarea.addEventListener('input', scheduleRefresh);
  textarea.addEventListener('click', scheduleRefresh);
  textarea.addEventListener('keyup', scheduleRefresh);
  textarea.addEventListener('focus', scheduleRefresh);
  textarea.addEventListener('scroll', scheduleRefresh);
  textarea.addEventListener('blur', () => { bar.hidden = true; });
  window.addEventListener('resize', scheduleRefresh);

  return {
    destroy() {
      window.removeEventListener('resize', scheduleRefresh);
      bar.remove();
    }
  };
}
