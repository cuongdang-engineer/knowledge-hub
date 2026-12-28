import { describeUnclosedBlock, FRONT_MATTER_LINE, scanMarkdown, TEXT_LINE } from '/markdownLines.js';

const WIKI_LINK_PATTERN = /\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/g;
const LINK_TARGET_PATTERN = /\]\(\s*<?((?:[^\s()<>]|\([^\s()]*\))+)/g;
const BARE_DIAGRAM_PATTERN = /^\s*(\/assets\/\S+\.excalidraw)\s*$/i;
const INLINE_CODE_PATTERN = /(?<!`)(`+)(?!`)(.*?)(?<!`)\1(?!`)/g;
const HEADING_PATTERN = /^ {0,3}(#{1,6})\s+\S/;
const LIST_ITEM_PATTERN = /^\s*-\s+(.+)$/;
const EXTERNAL_PATTERN = /^(?:[a-z][a-z\d+.-]*:|\/\/|#)/i;
const MARKDOWN_FILE_PATTERN = /\.md$/i;
const ASSET_FILE_PATTERN = /\.(?:png|jpe?g|gif|webp|svg|excalidraw)$/i;
const ASSETS_URL_PREFIX = '/assets/';
const LOCAL_ORIGIN = 'http://localhost';

function buildProblem(line, message, start = 0, length = line.text.length) {
  return { line: line.number, start: line.start + start, end: line.start + start + length, message };
}

function maskInlineCode(text) {
  return text.replace(INLINE_CODE_PATTERN, code => ' '.repeat(code.length));
}

function decodePath(path) {
  try {
    return decodeURIComponent(path);
  } catch {
    return null;
  }
}

function checkFrontMatter(lines) {
  var problems = [];
  var keys = new Set();
  var acceptsListItems = false;
  for (var line of lines.slice(1, -1)) {
    var text = line.text.trim();
    if (!text || text.startsWith('#')) continue;
    if (LIST_ITEM_PATTERN.test(line.text) && acceptsListItems) continue;
    var separator = line.text.indexOf(':');
    if (separator < 1 || text.startsWith('- ')) {
      problems.push(buildProblem(line, 'Front matter line is not "key: value" or an item of a list'));
      continue;
    }
    var key = line.text.slice(0, separator).trim();
    var value = line.text.slice(separator + 1).trim();
    if (keys.has(key)) problems.push(buildProblem(line, `Front matter has "${key}" more than once`));
    if (value.startsWith('[') && !value.includes(']')) problems.push(buildProblem(line, `Front matter list "${key}" is never closed with ]`));
    keys.add(key);
    acceptsListItems = !value;
  }
  return problems;
}

function checkHeadings(lines) {
  var problems = [];
  var previousLevel = 1;
  var hasTitle = false;
  for (var line of lines) {
    var level = HEADING_PATTERN.exec(line.text)?.[1].length;
    if (!level) continue;
    if (level === 1 && hasTitle) problems.push(buildProblem(line, 'Page has more than one # title'));
    if (level > previousLevel + 1) problems.push(buildProblem(line, `Heading skips from level ${previousLevel} to level ${level}`));
    hasTitle ||= level === 1;
    previousLevel = level;
  }
  return problems;
}

function findAssetUrl(target) {
  if (!URL.canParse(target, LOCAL_ORIGIN)) return null;
  var path = decodePath(new URL(target, LOCAL_ORIGIN).pathname);
  return path.startsWith(ASSETS_URL_PREFIX) || ASSET_FILE_PATTERN.test(path) ? path : null;
}

function describeBrokenTarget(target, { hasPage, assetUrls }) {
  if (EXTERNAL_PATTERN.test(target)) return null;
  var path = target.replace(/[?#].*$/, '');
  if (decodePath(path) === null) return `Link "${path}" has an invalid % sequence`;
  if (MARKDOWN_FILE_PATTERN.test(path)) return hasPage(path) ? null : `Page "${decodePath(path)}" does not exist`;
  var assetUrl = findAssetUrl(path);
  if (!assetUrl || !assetUrls || assetUrls.has(assetUrl.toLowerCase())) return null;
  return `File "${assetUrl}" does not exist`;
}

function checkLinks(lines, context) {
  var problems = [];
  for (var line of lines) {
    var text = maskInlineCode(line.text);
    for (var match of text.matchAll(WIKI_LINK_PATTERN)) {
      var name = match[1].replace(/\\$/, '').trim();
      if (!context.hasPageNamed(name)) problems.push(buildProblem(line, `Page "${name}" does not exist`, match.index, match[0].length));
    }
    var targets = [...text.matchAll(LINK_TARGET_PATTERN)];
    var bareDiagram = BARE_DIAGRAM_PATTERN.exec(text);
    if (bareDiagram) targets.push(bareDiagram);
    for (var targetMatch of targets) {
      var target = targetMatch[1];
      var message = describeBrokenTarget(target, context);
      if (message) problems.push(buildProblem(line, message, text.indexOf(target, targetMatch.index), target.length));
    }
  }
  return problems;
}

export function validateMarkdown(source, context) {
  var { lines, unclosedBlock } = scanMarkdown(source);
  var textLines = lines.filter(line => line.kind === TEXT_LINE);
  var problems = [...checkHeadings(textLines), ...checkLinks(textLines, context)];
  if (unclosedBlock) problems.push(buildProblem(unclosedBlock, describeUnclosedBlock(unclosedBlock)));
  if (unclosedBlock?.kind !== FRONT_MATTER_LINE) problems.push(...checkFrontMatter(lines.filter(line => line.kind === FRONT_MATTER_LINE)));
  return problems.sort((a, b) => a.start - b.start);
}
