const FRONT_MATTER_DELIMITER = '---';
const FENCE_OPENING_PATTERN = /^[\s>]*(?:(?:[-*+]|\d+[.)])\s+)*(`{3,}(?!.*`)|~{3,})/;
const FENCE_CLOSING_PATTERN = /^[\s>]*(`{3,}|~{3,})\s*$/;

export const FRONT_MATTER_LINE = 'frontMatter';
export const CODE_LINE = 'code';
export const TEXT_LINE = 'text';

function closesFence(text, fence) {
  var marker = FENCE_CLOSING_PATTERN.exec(text)?.[1];
  return Boolean(marker) && marker[0] === fence[0] && marker.length >= fence.length;
}

export function scanMarkdown(source) {
  var lines = [];
  var start = 0;
  var openBlock = null;
  var fence = null;
  for (var text of source.split('\n')) {
    var line = { number: lines.length + 1, start, text, kind: TEXT_LINE };
    start += text.length + 1;
    lines.push(line);
    if (openBlock) {
      line.kind = openBlock.kind;
      var closes = openBlock.kind === FRONT_MATTER_LINE ? text.trimEnd() === FRONT_MATTER_DELIMITER : closesFence(text, fence);
      if (closes) openBlock = null;
      continue;
    }
    if (line.number === 1 && text.trimEnd() === FRONT_MATTER_DELIMITER) {
      line.kind = FRONT_MATTER_LINE;
      openBlock = line;
      continue;
    }
    fence = FENCE_OPENING_PATTERN.exec(text)?.[1] ?? null;
    if (!fence) continue;
    line.kind = CODE_LINE;
    openBlock = line;
  }
  return { lines, unclosedBlock: openBlock };
}

export function describeUnclosedBlock(block) {
  return block.kind === FRONT_MATTER_LINE ? 'Front matter is never closed with ---' : 'Code block is never closed';
}
