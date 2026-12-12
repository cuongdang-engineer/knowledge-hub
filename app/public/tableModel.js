const SEPARATOR_CELL_PATTERN = /^:?-+:?$/;
const TABLE_LINE_PATTERN = /^\s*\|/;
const UNESCAPED_PIPE_PATTERN = /(?<!\\)\|/g;
const TRAILING_PIPE_PATTERN = /(?<!\\)\|$/;
const MIN_COLUMN_WIDTH = 3;
const SEPARATOR_LINE_INDEX = 1;

function splitCells(line) {
  var trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (TRAILING_PIPE_PATTERN.test(trimmed)) trimmed = trimmed.slice(0, -1);
  return trimmed.split(UNESCAPED_PIPE_PATTERN).map(cell => cell.trim());
}

function locateLines(value) {
  var lines = [];
  var start = 0;
  for (var text of value.split('\n')) {
    lines.push({ text, start, end: start + text.length });
    start += text.length + 1;
  }
  return lines;
}

function readAlignment(separatorCell) {
  var left = separatorCell.startsWith(':');
  var right = separatorCell.endsWith(':');
  if (left && right) return 'center';
  if (right) return 'right';
  if (left) return 'left';
  return null;
}

function fitRow(cells, columnCount) {
  var fitted = cells.slice(0, columnCount);
  while (fitted.length < columnCount) fitted.push('');
  return fitted;
}

export function findTable(value, caret) {
  var lines = locateLines(value);
  var current = lines.findIndex(line => caret >= line.start && caret <= line.end);
  if (current < 0 || !TABLE_LINE_PATTERN.test(lines[current].text)) return null;
  var first = current;
  while (first > 0 && TABLE_LINE_PATTERN.test(lines[first - 1].text)) first -= 1;
  var last = current;
  while (last < lines.length - 1 && TABLE_LINE_PATTERN.test(lines[last + 1].text)) last += 1;
  if (last - first < SEPARATOR_LINE_INDEX) return null;

  var separatorCells = splitCells(lines[first + SEPARATOR_LINE_INDEX].text);
  if (!separatorCells.every(cell => SEPARATOR_CELL_PATTERN.test(cell))) return null;

  var headerCells = splitCells(lines[first].text);
  var bodyCells = lines.slice(first + 2, last + 1).map(line => splitCells(line.text));
  var columnCount = Math.max(headerCells.length, separatorCells.length);
  var model = {
    header: fitRow(headerCells, columnCount),
    aligns: fitRow(separatorCells, columnCount).map(cell => (cell ? readAlignment(cell) : null)),
    rows: bodyCells.map(cells => fitRow(cells, columnCount))
  };

  var lineText = lines[current].text;
  var pipesBeforeCaret = (lineText.slice(0, caret - lines[current].start).match(UNESCAPED_PIPE_PATTERN) ?? []).length;
  var column = Math.min(Math.max(pipesBeforeCaret - 1, 0), columnCount - 1);
  var row = current - first <= SEPARATOR_LINE_INDEX ? 0 : current - first - 1;
  return {
    start: lines[first].start,
    end: lines[last].end,
    indent: lines[first].text.match(/^\s*/)[0],
    model,
    row,
    column
  };
}

function alignCell(text, width, alignment) {
  var extra = width - text.length;
  if (alignment === 'right') return { text: ' '.repeat(extra) + text, textOffset: extra };
  if (alignment === 'center') {
    var before = Math.floor(extra / 2);
    return { text: ' '.repeat(before) + text + ' '.repeat(extra - before), textOffset: before };
  }
  return { text: text + ' '.repeat(extra), textOffset: 0 };
}

function buildSeparatorCell(width, alignment) {
  if (alignment === 'center') return `:${'-'.repeat(width - 2)}:`;
  if (alignment === 'right') return `${'-'.repeat(width - 1)}:`;
  if (alignment === 'left') return `:${'-'.repeat(width - 1)}`;
  return '-'.repeat(width);
}

export function serializeTable(model, indent) {
  var columnCount = model.header.length;
  var widths = Array.from({ length: columnCount }, (_, column) => Math.max(
    MIN_COLUMN_WIDTH,
    model.header[column].length,
    ...model.rows.map(row => row[column].length)
  ));
  var lines = [];
  var cellRanges = [];
  var offset = 0;
  var allRows = [model.header, null, ...model.rows];
  for (var rowIndex = 0; rowIndex < allRows.length; rowIndex++) {
    var row = allRows[rowIndex];
    var rendered = [];
    var ranges = [];
    var cursor = offset + indent.length + 2;
    for (var column = 0; column < columnCount; column++) {
      if (row === null) {
        rendered.push(buildSeparatorCell(widths[column], model.aligns[column]));
      } else {
        var cell = alignCell(row[column], widths[column], model.aligns[column]);
        rendered.push(cell.text);
        ranges.push({ start: cursor + cell.textOffset, end: cursor + cell.textOffset + row[column].length });
      }
      cursor += widths[column] + 3;
    }
    var line = `${indent}| ${rendered.join(' | ')} |`;
    lines.push(line);
    cellRanges.push(ranges);
    offset += line.length + 1;
  }
  return { text: lines.join('\n'), cellRanges };
}

export function locateCell(serialized, row, column) {
  var lineIndex = row === 0 ? 0 : row + 1;
  return serialized.cellRanges[lineIndex][column];
}

function emptyRow(columnCount) {
  return Array.from({ length: columnCount }, () => '');
}

function cloneModel(model) {
  return { header: [...model.header], aligns: [...model.aligns], rows: model.rows.map(row => [...row]) };
}

function insertColumn(model, at) {
  var next = cloneModel(model);
  next.header.splice(at, 0, '');
  next.aligns.splice(at, 0, null);
  for (var row of next.rows) row.splice(at, 0, '');
  return next;
}

export const TABLE_OPERATIONS = {
  rowAbove(model, row, column) {
    var next = cloneModel(model);
    var at = row === 0 ? 0 : row - 1;
    next.rows.splice(at, 0, emptyRow(model.header.length));
    return { model: next, focus: { row: at + 1, column } };
  },
  rowBelow(model, row, column) {
    var next = cloneModel(model);
    var at = row === 0 ? 0 : row;
    next.rows.splice(at, 0, emptyRow(model.header.length));
    return { model: next, focus: { row: at + 1, column } };
  },
  columnLeft(model, row, column) {
    return { model: insertColumn(model, column), focus: { row, column } };
  },
  columnRight(model, row, column) {
    return { model: insertColumn(model, column + 1), focus: { row, column: column + 1 } };
  },
  deleteRow(model, row, column) {
    if (row === 0) return null;
    var next = cloneModel(model);
    next.rows.splice(row - 1, 1);
    return { model: next, focus: { row: Math.min(row, next.rows.length), column } };
  },
  deleteColumn(model, row, column) {
    if (model.header.length <= 1) return null;
    var next = cloneModel(model);
    next.header.splice(column, 1);
    next.aligns.splice(column, 1);
    for (var bodyRow of next.rows) bodyRow.splice(column, 1);
    return { model: next, focus: { row, column: Math.min(column, next.header.length - 1) } };
  },
  alignLeft: (model, row, column) => alignColumn(model, row, column, 'left'),
  alignCenter: (model, row, column) => alignColumn(model, row, column, 'center'),
  alignRight: (model, row, column) => alignColumn(model, row, column, 'right'),
  format(model, row, column) {
    return { model: cloneModel(model), focus: { row, column } };
  }
};

function alignColumn(model, row, column, alignment) {
  var next = cloneModel(model);
  next.aligns[column] = next.aligns[column] === alignment ? null : alignment;
  return { model: next, focus: { row, column } };
}

export function stepCell(model, row, column, forward) {
  var columnCount = model.header.length;
  var nextModel = model;
  var nextRow = row;
  var nextColumn = column + (forward ? 1 : -1);
  if (nextColumn >= columnCount) {
    nextColumn = 0;
    nextRow += 1;
  } else if (nextColumn < 0) {
    nextColumn = columnCount - 1;
    nextRow -= 1;
  }
  if (nextRow < 0) return { model, focus: { row: 0, column: 0 } };
  if (nextRow > model.rows.length) {
    nextModel = cloneModel(model);
    nextModel.rows.push(emptyRow(columnCount));
  }
  return { model: nextModel, focus: { row: nextRow, column: nextColumn } };
}
