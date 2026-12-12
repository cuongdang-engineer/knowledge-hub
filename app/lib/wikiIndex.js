import { promises as fs } from 'node:fs';
import path from 'node:path';

const MARKDOWN_EXTENSION = '.md';
const MISSING_PREFIX = 'missing:';
const CHILD_LINK_KIND = 'child';
const WIKI_LINK_PATTERN = /\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/g;
const MARKDOWN_LINK_PATTERN = /\[[^\]]*\]\(([^)\s]+\.md)(?:#[^)]*)?\)/g;
const INLINE_TAG_PATTERN = /(^|\s)#([A-Za-z][\w/-]*)/g;
const FRONT_MATTER_PATTERN = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;
const FENCED_CODE_PATTERN = /```[\s\S]*?```|`[^`\n]*`/g;

export function normalizeKey(text) {
  return text.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function parseFrontMatter(source) {
  var match = FRONT_MATTER_PATTERN.exec(source);
  if (!match) return { data: {}, body: source };
  var data = {};
  for (var line of match[1].split(/\r?\n/)) {
    var separator = line.indexOf(':');
    if (separator < 1) continue;
    var key = line.slice(0, separator).trim();
    var value = line.slice(separator + 1).trim();
    if (value.startsWith('[') && value.endsWith(']')) {
      data[key] = value.slice(1, -1).split(',').map(item => item.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean);
    } else {
      data[key] = value.replace(/^['"]|['"]$/g, '');
    }
  }
  return { data, body: source.slice(match[0].length) };
}

function extractTitle(data, body, relativePath) {
  if (data.title) return data.title;
  var heading = /^#\s+(.+)$/m.exec(body);
  if (heading) return heading[1].trim();
  return path.basename(relativePath, MARKDOWN_EXTENSION);
}

function extractTags(data, body) {
  var tags = new Set();
  var declared = Array.isArray(data.tags) ? data.tags : (data.tags ? String(data.tags).split(',') : []);
  for (var tag of declared) if (tag.trim()) tags.add(tag.trim().replace(/^#/, ''));
  var prose = body.replace(FENCED_CODE_PATTERN, '');
  for (var match of prose.matchAll(INLINE_TAG_PATTERN)) tags.add(match[2]);
  return [...tags];
}

function extractLinkTargets(body, relativePath) {
  var prose = body.replace(FENCED_CODE_PATTERN, '');
  var wikiTargets = [...prose.matchAll(WIKI_LINK_PATTERN)].map(match => ({ kind: 'wiki', name: match[1].trim() }));
  var fileTargets = [...prose.matchAll(MARKDOWN_LINK_PATTERN)]
    .filter(match => !/^[a-z]+:\/\//i.test(match[1]))
    .map(match => ({ kind: 'file', name: path.posix.normalize(path.posix.join(path.posix.dirname(relativePath), decodeURI(match[1]))) }));
  return [...wikiTargets, ...fileTargets];
}

async function listMarkdownFiles(rootDirectory, directory = '') {
  var entries = await fs.readdir(path.join(rootDirectory, directory), { withFileTypes: true });
  var files = [];
  for (var entry of entries) {
    if (entry.name.startsWith('.')) continue;
    var relative = directory ? `${directory}/${entry.name}` : entry.name;
    if (entry.isDirectory()) files.push(...await listMarkdownFiles(rootDirectory, relative));
    else if (entry.name.endsWith(MARKDOWN_EXTENSION)) files.push(relative);
  }
  return files;
}

export async function buildWikiIndex(rootDirectory) {
  var files = await listMarkdownFiles(rootDirectory);
  var pages = [];
  for (var relativePath of files) {
    var absolutePath = path.join(rootDirectory, relativePath);
    var [source, stats] = await Promise.all([fs.readFile(absolutePath, 'utf8'), fs.stat(absolutePath)]);
    var { data, body } = parseFrontMatter(source);
    pages.push({
      path: relativePath,
      title: extractTitle(data, body, relativePath),
      tags: extractTags(data, body),
      folder: relativePath.includes('/') ? relativePath.split('/')[0] : '',
      modifiedAt: stats.mtimeMs,
      body,
      targets: extractLinkTargets(body, relativePath)
    });
  }

  var lookup = new Map();
  for (var page of pages) {
    var withoutExtension = page.path.slice(0, -MARKDOWN_EXTENSION.length);
    for (var key of [page.title, path.basename(withoutExtension), withoutExtension]) {
      var normalized = normalizeKey(key);
      if (!lookup.has(normalized)) lookup.set(normalized, page.path);
    }
  }
  var pathSet = new Set(pages.map(page => page.path));
  for (var page of pages) {
    var directory = path.posix.dirname(page.path);
    var parentPath = directory === '.' ? null : `${directory}${MARKDOWN_EXTENSION}`;
    page.parent = parentPath && pathSet.has(parentPath) ? parentPath : null;
  }

  var links = [];
  var missingNodes = new Map();
  var linkKeys = new Set();
  for (var page of pages) {
    for (var target of page.targets) {
      var resolvedPath = target.kind === 'file' ? (pathSet.has(target.name) ? target.name : null) : (lookup.get(normalizeKey(target.name)) ?? null);
      var targetId = resolvedPath;
      if (!targetId) {
        var missingKey = normalizeKey(target.name.replace(/\.md$/, ''));
        targetId = MISSING_PREFIX + missingKey;
        if (!missingNodes.has(targetId)) missingNodes.set(targetId, { id: targetId, title: target.name.replace(/\.md$/, ''), missing: true, folder: '', tags: [] });
      }
      if (targetId === page.path) continue;
      var linkKey = `${page.path}->${targetId}`;
      if (linkKeys.has(linkKey)) continue;
      linkKeys.add(linkKey);
      links.push({ source: page.path, target: targetId });
    }
  }

  var degree = new Map();
  for (var link of links) {
    degree.set(link.source, (degree.get(link.source) ?? 0) + 1);
    degree.set(link.target, (degree.get(link.target) ?? 0) + 1);
  }
  var nodes = [
    ...pages.map(page => ({ id: page.path, title: page.title, folder: page.folder, tags: page.tags, missing: false, degree: degree.get(page.path) ?? 0 })),
    ...[...missingNodes.values()].map(node => ({ ...node, degree: degree.get(node.id) ?? 0 }))
  ];

  var backlinks = new Map();
  for (var link of links) {
    if (!backlinks.has(link.target)) backlinks.set(link.target, []);
    backlinks.get(link.target).push(link.source);
  }

  for (var page of pages) {
    if (page.parent) links.push({ source: page.parent, target: page.path, kind: CHILD_LINK_KIND });
  }

  return { pages, nodes, links, backlinks, lookup };
}

export function searchPages(index, query) {
  var needle = query.trim().toLowerCase();
  if (!needle) return [];
  var results = [];
  for (var page of index.pages) {
    var titleHit = page.title.toLowerCase().includes(needle);
    var bodyIndex = page.body.toLowerCase().indexOf(needle);
    if (!titleHit && bodyIndex < 0) continue;
    var snippet = bodyIndex < 0 ? '' : page.body.slice(Math.max(0, bodyIndex - 40), bodyIndex + 80).replace(/\s+/g, ' ');
    results.push({ path: page.path, title: page.title, snippet, score: titleHit ? 0 : 1 });
  }
  return results.sort((a, b) => a.score - b.score || a.title.localeCompare(b.title)).slice(0, 50);
}
