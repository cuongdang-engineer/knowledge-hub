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

function rewritePathWikiLinks(source, fromWithoutExtension, toWithoutExtension) {
  var count = 0;
  var fromKey = normalizeKey(fromWithoutExtension);
  var content = mapOutsideCode(source, text => text.replace(WIKI_LINK_PATTERN, (whole, name, rest) => {
    if (!name.includes('/') || normalizeKey(name) !== fromKey) return whole;
    count += 1;
    return `[[${toWithoutExtension}${rest}]]`;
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

export async function planMove(rootDirectory, index, from, to) {
  var validationError = validateTargetPath(to);
  if (validationError) return { error: validationError };
  if (from === to) return { error: 'Choose a different path from the current one.' };

  var fromStats = await fs.stat(path.join(rootDirectory, from)).catch(() => null);
  if (!fromStats || !fromStats.isFile()) return { error: 'The page you are moving no longer exists.' };
  var toStats = await fs.stat(path.join(rootDirectory, to)).catch(() => null);
  if (toStats && toStats.ino !== fromStats.ino) return { error: 'A page or folder already exists at that path.' };
  var conflict = await findParentConflict(rootDirectory, to);
  if (conflict) return { error: `"${conflict}" is a page, not a folder.` };

  var oldDirectory = path.posix.dirname(from);
  var newDirectory = path.posix.dirname(to);
  var fromWithoutExtension = from.slice(0, -MARKDOWN_EXTENSION.length);
  var toWithoutExtension = to.slice(0, -MARKDOWN_EXTENSION.length);

  var others = [];
  for (var page of index.pages) {
    if (page.path === from) continue;
    var source = await fs.readFile(path.join(rootDirectory, page.path), 'utf8');
    var pageDirectory = path.posix.dirname(page.path);
    var markdown = rewriteMarkdownLinks(source, target => resolveInsideRoot(pageDirectory, target) === from ? path.posix.relative(pageDirectory, to) : null);
    var wiki = rewritePathWikiLinks(markdown.content, fromWithoutExtension, toWithoutExtension);
    var count = markdown.count + wiki.count;
    if (count) others.push({ path: page.path, title: page.title, count, content: wiki.content });
  }

  var ownSource = await fs.readFile(path.join(rootDirectory, from), 'utf8');
  var own = { count: 0, content: ownSource };
  if (oldDirectory !== newDirectory) {
    own = rewriteMarkdownLinks(ownSource, target => {
      var absolute = resolveInsideRoot(oldDirectory, target);
      return absolute === null ? null : path.posix.relative(newDirectory, absolute);
    });
  }
  return { error: null, from, to, others, own };
}

export function summarizePlan(plan) {
  if (plan.error) return { error: plan.error };
  return {
    error: null,
    affected: plan.others.map(({ path: pagePath, title, count }) => ({ path: pagePath, title, count })),
    ownLinkCount: plan.own.count
  };
}

export async function performMove(rootDirectory, plan, updateLinks) {
  var fromAbsolute = path.join(rootDirectory, plan.from);
  var toAbsolute = path.join(rootDirectory, plan.to);
  await fs.mkdir(path.dirname(toAbsolute), { recursive: true });
  await fs.rename(fromAbsolute, toAbsolute);
  var updatedPages = [];
  if (!updateLinks) return updatedPages;
  if (plan.own.count) {
    await fs.writeFile(toAbsolute, plan.own.content, 'utf8');
    updatedPages.push(plan.to);
  }
  for (var other of plan.others) {
    await fs.writeFile(path.join(rootDirectory, other.path), other.content, 'utf8');
    updatedPages.push(other.path);
  }
  return updatedPages;
}
