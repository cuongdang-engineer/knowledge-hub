import { promises as fs } from 'node:fs';
import path from 'node:path';
import { normalizeKey } from './wikiIndex.js';

const MARKDOWN_EXTENSION = '.md';
const MAX_PATH_LENGTH = 200;
const INVALID_SEGMENT_PATTERN = /[<>:"|?*\\\u0000-\u001f]/;
const FENCED_CODE_PATTERN = /```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]*`/g;
const MARKDOWN_LINK_PATTERN = /(!?\[[^\]]*\]\()([^)\s]+)((?:\s+"[^"]*")?\))/g;
const WIKI_LINK_PATTERN = /\[\[([^\]|#]+)((?:#[^\]|]*)?(?:\|[^\]]*)?)\]\]/g;
const NON_RELATIVE_PATTERN = /^([a-z][a-z0-9+.-]*:|\/|#|\?)/i;
const TARGET_SUFFIX_PATTERN = /[#?]/;

export function validateTargetPath(target) {
  if (typeof target !== 'string' || !target.trim()) return 'Enter the new path.';
  if (target !== target.trim()) return 'The path cannot start or end with a space.';
  if (target.startsWith('/')) return 'Use a path relative to wikis/pages, without a leading slash.';
  if (!target.endsWith(MARKDOWN_EXTENSION)) return 'The path must end with .md.';
  if (target.length > MAX_PATH_LENGTH) return `The path is longer than ${MAX_PATH_LENGTH} characters.`;
  for (var segment of target.split('/')) {
    if (!segment) return 'The path has an empty folder or file name.';
    if (segment === '.' || segment === '..') return 'The path cannot contain "." or "..".';
    if (segment.startsWith('.')) return 'Names cannot start with a dot.';
    if (segment !== segment.trim()) return 'Names cannot start or end with a space.';
    if (INVALID_SEGMENT_PATTERN.test(segment)) return 'Names cannot contain < > : " | ? * \\ or control characters.';
  }
  return null;
}

function mapOutsideCode(source, transform) {
  var result = '';
  var position = 0;
  for (var match of source.matchAll(FENCED_CODE_PATTERN)) {
    result += transform(source.slice(position, match.index)) + match[0];
    position = match.index + match[0].length;
  }
  return result + transform(source.slice(position));
}

function safeDecode(text) {
  try {
    return decodeURI(text);
  } catch {
    return text;
  }
}

function encodeLike(original, decoded, value) {
  return original === decoded ? value : encodeURI(value);
}

function rewriteMarkdownLinks(source, resolveNewTarget) {
  var count = 0;
  var content = mapOutsideCode(source, text => text.replace(MARKDOWN_LINK_PATTERN, (whole, opening, target, closing) => {
    if (NON_RELATIVE_PATTERN.test(target)) return whole;
    var suffixIndex = target.search(TARGET_SUFFIX_PATTERN);
    var pathPart = suffixIndex < 0 ? target : target.slice(0, suffixIndex);
    var suffix = suffixIndex < 0 ? '' : target.slice(suffixIndex);
    if (!pathPart) return whole;
    var decoded = safeDecode(pathPart);
    var next = resolveNewTarget(decoded);
    if (next === null || next === decoded) return whole;
    count += 1;
    return `${opening}${encodeLike(pathPart, decoded, next)}${suffix}${closing}`;
  }));
  return { content, count };
}

function rewritePathWikiLinks(source, renamedStems) {
  var count = 0;
  var content = mapOutsideCode(source, text => text.replace(WIKI_LINK_PATTERN, (whole, name, rest) => {
    var renamed = name.includes('/') ? renamedStems.get(normalizeKey(name)) : undefined;
    if (renamed === undefined) return whole;
    count += 1;
    return `[[${renamed}${rest}]]`;
  }));
  return { content, count };
}

function resolveInsideRoot(directory, relativeTarget) {
  var resolved = path.posix.normalize(path.posix.join(directory, relativeTarget));
  return resolved.startsWith('..') ? null : resolved;
}

async function findParentConflict(rootDirectory, target) {
  var segments = target.split('/').slice(0, -1);
  var current = '';
  for (var segment of segments) {
    current = current ? `${current}/${segment}` : segment;
    var stats = await fs.stat(path.join(rootDirectory, current)).catch(() => null);
    if (stats && !stats.isDirectory()) return current;
  }
  return null;
}

function stripExtension(pagePath) {
  return pagePath.slice(0, -MARKDOWN_EXTENSION.length);
}

export async function planMove(rootDirectory, index, from, to, moveChildren = false) {
  var validationError = validateTargetPath(to);
  if (validationError) return { error: validationError };
  if (from === to) return { error: 'Choose a different path from the current one.' };

  var fromStats = await fs.stat(path.join(rootDirectory, from)).catch(() => null);
  if (!fromStats || !fromStats.isFile()) return { error: 'The page you are moving no longer exists.' };

  var fromStem = stripExtension(from);
  var toStem = stripExtension(to);
  var descendants = index.pages.map(page => page.path).filter(pagePath => pagePath.startsWith(`${fromStem}/`));
  var moves = new Map([[from, to]]);
  if (moveChildren && descendants.length) {
    if (to.startsWith(`${fromStem}/`) || from.startsWith(`${toStem}/`)) return { error: 'A page cannot be moved into its own child pages folder.' };
    for (var descendant of descendants) moves.set(descendant, `${toStem}/${descendant.slice(fromStem.length + 1)}`);
  }

  for (var [source, destination] of moves) {
    var sourceStats = await fs.stat(path.join(rootDirectory, source)).catch(() => null);
    var destinationStats = await fs.stat(path.join(rootDirectory, destination)).catch(() => null);
    if (!sourceStats) return { error: `${source} no longer exists.` };
    if (destinationStats && destinationStats.ino !== sourceStats.ino) return { error: `A page or folder already exists at ${destination}.` };
    var conflict = await findParentConflict(rootDirectory, destination);
    if (conflict) return { error: `"${conflict}" is a page, not a folder.` };
  }

  var renamedStems = new Map([...moves].map(([source, destination]) => [normalizeKey(stripExtension(source)), stripExtension(destination)]));
  var pages = [];
  for (var page of index.pages) {
    var oldPath = page.path;
    var newPath = moves.get(oldPath) ?? oldPath;
    var oldDirectory = path.posix.dirname(oldPath);
    var newDirectory = path.posix.dirname(newPath);
    var original = await fs.readFile(path.join(rootDirectory, oldPath), 'utf8');
    var markdown = rewriteMarkdownLinks(original, target => {
      var absolute = resolveInsideRoot(oldDirectory, target);
      if (absolute === null) return null;
      var relative = path.posix.relative(newDirectory, moves.get(absolute) ?? absolute);
      return relative === path.posix.normalize(target) ? null : relative;
    });
    var wiki = rewritePathWikiLinks(markdown.content, renamedStems);
    pages.push({ path: oldPath, newPath, title: page.title, moved: moves.has(oldPath), count: markdown.count + wiki.count, content: wiki.content });
  }
  return { error: null, moves, pages, childCount: descendants.length };
}

export function summarizePlan(plan) {
  if (plan.error) return { error: plan.error };
  var changed = plan.pages.filter(page => page.count);
  return {
    error: null,
    affected: changed.filter(page => !page.moved).map(({ path: pagePath, title, count }) => ({ path: pagePath, title, count })),
    ownLinkCount: changed.filter(page => page.moved).reduce((total, page) => total + page.count, 0),
    movedCount: plan.moves.size,
    childCount: plan.childCount
  };
}

async function removeEmptyDirectories(rootDirectory, sourcePaths) {
  var directories = new Set();
  for (var sourcePath of sourcePaths) {
    var directory = path.posix.dirname(sourcePath);
    while (directory !== '.') {
      directories.add(directory);
      directory = path.posix.dirname(directory);
    }
  }
  var deepestFirst = [...directories].sort((a, b) => b.split('/').length - a.split('/').length);
  for (var directory of deepestFirst) await fs.rmdir(path.join(rootDirectory, directory)).catch(() => {});
}

export async function performMove(rootDirectory, plan, updateLinks) {
  for (var [source, destination] of plan.moves) {
    await fs.mkdir(path.dirname(path.join(rootDirectory, destination)), { recursive: true });
    await fs.rename(path.join(rootDirectory, source), path.join(rootDirectory, destination));
  }
  var updatedPages = [];
  if (updateLinks) {
    for (var page of plan.pages.filter(candidate => candidate.count)) {
      await fs.writeFile(path.join(rootDirectory, page.newPath), page.content, 'utf8');
      updatedPages.push(page.newPath);
    }
  }
  await removeEmptyDirectories(rootDirectory, [...plan.moves.keys()]);
  return updatedPages;
}
