import http from 'node:http';
import { promises as fs, watch } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildWikiIndex, searchPages, normalizeKey, parseFrontMatter, toList } from './lib/wikiIndex.js';
import { planMove, performMove, summarizePlan } from './lib/pageMover.js';
import { findPagePathByName, buildDuplicateNameMessage } from './public/pageNaming.js';

const APP_DIRECTORY = path.dirname(fileURLToPath(import.meta.url));
const WIKIS_ROOT = path.resolve(APP_DIRECTORY, '..', 'wikis');
const WIKI_DIRECTORY = path.join(WIKIS_ROOT, 'pages');
const PUBLIC_DIRECTORY = path.join(APP_DIRECTORY, 'public');
const MODULES_DIRECTORY = path.join(APP_DIRECTORY, 'node_modules');
const HOST = '127.0.0.1';
const PORT = Number(process.env.PORT) || 4000;
const MAX_BODY_BYTES = 5 * 1024 * 1024;
const MARKDOWN_EXTENSION = '.md';
const VENDOR_FILES = {
  '/vendor/marked.js': 'marked/lib/marked.esm.js',
  '/vendor/d3-force.js': 'd3-force/dist/d3-force.mjs',
  '/vendor/d3-dispatch.js': 'd3-dispatch/dist/d3-dispatch.mjs',
  '/vendor/d3-quadtree.js': 'd3-quadtree/dist/d3-quadtree.mjs',
  '/vendor/d3-timer.js': 'd3-timer/dist/d3-timer.mjs',
  '/vendor/prettier.js': 'prettier/standalone.mjs',
  '/vendor/prettier-markdown.js': 'prettier/plugins/markdown.mjs'
};
const TEMPLATES_DIRECTORY = path.join(WIKIS_ROOT, 'templates');
const ASSETS_URL_PREFIX = '/assets/';
const ASSETS_DIRECTORY = path.join(WIKIS_ROOT, 'assets');
const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;
const IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg'];
const DIAGRAM_EXTENSION = '.excalidraw';
const DIAGRAM_TYPE = 'excalidraw';
const DEFAULT_DIAGRAM_STEM = 'diagram';
const HLJS_DIRECTORY = path.join(MODULES_DIRECTORY, 'highlight.js');
const HLJS_MODULE_PATTERN = /^\/vendor\/hljs\/(core|lang\/[a-z0-9-]+)\.js$/;
const HLJS_STYLES = {
  '/vendor/hljs-light.css': 'styles/github.min.css',
  '/vendor/hljs-dark.css': 'styles/github-dark.min.css'
};
const CONTENT_TYPES = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.excalidraw': 'application/json; charset=utf-8'
};

var wikiIndex = await buildWikiIndex(WIKI_DIRECTORY);
var rebuildTimer = null;

function scheduleRebuild() {
  clearTimeout(rebuildTimer);
  rebuildTimer = setTimeout(async () => {
    wikiIndex = await buildWikiIndex(WIKI_DIRECTORY);
  }, 100);
}

await fs.mkdir(WIKI_DIRECTORY, { recursive: true });
watch(WIKI_DIRECTORY, { recursive: true }, scheduleRebuild);

function sendJson(response, status, payload) {
  var body = JSON.stringify(payload);
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(body);
}

function sendError(response, status, message) {
  sendJson(response, status, { error: message });
}

function resolveWikiPath(relativePath) {
  if (typeof relativePath !== 'string' || !relativePath.endsWith(MARKDOWN_EXTENSION)) return null;
  if (relativePath.includes('\0')) return null;
  var absolutePath = path.resolve(WIKI_DIRECTORY, relativePath);
  if (!absolutePath.startsWith(WIKI_DIRECTORY + path.sep)) return null;
  if (path.relative(WIKI_DIRECTORY, absolutePath).split(path.sep).some(part => part.startsWith('.'))) return null;
  return absolutePath;
}

async function readRequestBuffer(request, limit) {
  var chunks = [];
  var size = 0;
  for await (var chunk of request) {
    size += chunk.length;
    if (size > limit) throw new Error('payload too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readRequestBody(request) {
  return (await readRequestBuffer(request, MAX_BODY_BYTES)).toString('utf8');
}

function sanitizeUploadName(rawName) {
  var extension = path.extname(rawName).toLowerCase();
  if (!IMAGE_EXTENSIONS.includes(extension)) return null;
  return { stem: buildAssetStem(path.basename(rawName, extension), 'image'), extension };
}

function buildAssetStem(name, fallback) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || fallback;
}

function fileExists(filePath) {
  return fs.access(filePath).then(() => true, () => false);
}

async function writeNewAsset(stem, extension, data) {
  await fs.mkdir(ASSETS_DIRECTORY, { recursive: true });
  var fileName = `${stem}${extension}`;
  var counter = 1;
  while (await fileExists(path.join(ASSETS_DIRECTORY, fileName))) {
    counter += 1;
    fileName = `${stem}-${counter}${extension}`;
  }
  await fs.writeFile(path.join(ASSETS_DIRECTORY, fileName), data);
  return ASSETS_URL_PREFIX + fileName;
}

function resolveAssetPath(assetUrl, extensions) {
  if (typeof assetUrl !== 'string' || !assetUrl.startsWith(ASSETS_URL_PREFIX) || assetUrl.includes('\0')) return null;
  var assetPath = path.resolve(ASSETS_DIRECTORY, assetUrl.slice(ASSETS_URL_PREFIX.length));
  if (!assetPath.startsWith(ASSETS_DIRECTORY + path.sep)) return null;
  return extensions.includes(path.extname(assetPath).toLowerCase()) ? assetPath : null;
}

function isDiagramSource(source) {
  try {
    var scene = JSON.parse(source);
    return scene?.type === DIAGRAM_TYPE && Array.isArray(scene.elements);
  } catch {
    return false;
  }
}

async function handleDiagram(request, response, url) {
  if (request.method !== 'POST' && request.method !== 'PUT') return sendError(response, 405, 'method not allowed');
  var source = (await readRequestBuffer(request, MAX_UPLOAD_BYTES)).toString('utf8');
  if (!isDiagramSource(source)) return sendError(response, 400, 'content must be an Excalidraw diagram');
  if (request.method === 'POST') {
    var stem = buildAssetStem(url.searchParams.get('name') ?? '', DEFAULT_DIAGRAM_STEM);
    return sendJson(response, 200, { url: await writeNewAsset(stem, DIAGRAM_EXTENSION, source) });
  }
  var diagramUrl = url.searchParams.get('url');
  var diagramPath = resolveAssetPath(diagramUrl, [DIAGRAM_EXTENSION]);
  if (!diagramPath) return sendError(response, 400, 'invalid diagram link');
  if (!(await fileExists(diagramPath))) return sendError(response, 404, 'diagram not found');
  await fs.writeFile(diagramPath, source, 'utf8');
  return sendJson(response, 200, { url: diagramUrl });
}

async function handleUpload(request, response, url) {
  var parts = sanitizeUploadName(url.searchParams.get('name') ?? '');
  if (!parts) return sendError(response, 400, 'only image files are allowed');
  var data = await readRequestBuffer(request, MAX_UPLOAD_BYTES);
  return sendJson(response, 200, { url: await writeNewAsset(parts.stem, parts.extension, data) });
}

async function refreshIndex() {
  clearTimeout(rebuildTimer);
  wikiIndex = await buildWikiIndex(WIKI_DIRECTORY);
}

function describePage(page) {
  return { path: page.path, title: page.title, tags: page.tags, folder: page.folder, modifiedAt: page.modifiedAt };
}

function findPage(relativePath) {
  return wikiIndex.pages.find(page => page.path === relativePath);
}

function isValidSourcePath(relativePath) {
  return typeof relativePath === 'string' && resolveWikiPath(relativePath) !== null;
}

async function handleListTemplates(response) {
  var entries = await fs.readdir(TEMPLATES_DIRECTORY).catch(() => []);
  var templateFiles = entries.filter(entry => entry.endsWith(MARKDOWN_EXTENSION) && !entry.startsWith('.')).sort((a, b) => a.localeCompare(b));
  var templates = [];
  for (var fileName of templateFiles) {
    var content = await fs.readFile(path.join(TEMPLATES_DIRECTORY, fileName), 'utf8');
    templates.push({ name: fileName.slice(0, -MARKDOWN_EXTENSION.length), content });
  }
  return sendJson(response, 200, { templates });
}

async function handleListAssets(response) {
  var entries = await fs.readdir(ASSETS_DIRECTORY, { recursive: true }).catch(() => []);
  var urls = entries.map(entry => ASSETS_URL_PREFIX + entry.split(path.sep).join('/'));
  return sendJson(response, 200, { urls });
}

async function handleMovePreview(response, url) {
  var from = url.searchParams.get('from');
  var to = url.searchParams.get('to');
  if (!isValidSourcePath(from)) return sendError(response, 400, 'invalid source path');
  return sendJson(response, 200, summarizePlan(await planMove(WIKI_DIRECTORY, wikiIndex, from, to)));
}

async function handleMove(request, response) {
  var payload = JSON.parse(await readRequestBody(request));
  if (!isValidSourcePath(payload.from)) return sendError(response, 400, 'invalid source path');
  var plan = await planMove(WIKI_DIRECTORY, wikiIndex, payload.from, payload.to);
  if (plan.error) return sendError(response, 400, plan.error);
  var missingBefore = new Set(wikiIndex.nodes.filter(node => node.missing).map(node => node.id));
  var updatedPages = await performMove(WIKI_DIRECTORY, plan, payload.updateLinks === true);
  await refreshIndex();
  var newlyBrokenLinks = wikiIndex.nodes.filter(node => node.missing && !missingBefore.has(node.id)).map(node => node.title);
  return sendJson(response, 200, { path: payload.to, updatedPages, newlyBrokenLinks });
}

async function handleApi(request, response, url) {
  var route = url.pathname;
  var method = request.method;

  if (route === '/api/pages' && method === 'GET') {
    return sendJson(response, 200, { pages: wikiIndex.pages.map(describePage) });
  }
  if (route === '/api/graph' && method === 'GET') {
    return sendJson(response, 200, { nodes: wikiIndex.nodes, links: wikiIndex.links });
  }
  if (route === '/api/search' && method === 'GET') {
    return sendJson(response, 200, { results: searchPages(wikiIndex, url.searchParams.get('q') ?? '') });
  }
  if (route === '/api/resolve' && method === 'GET') {
    var resolved = wikiIndex.lookup.get(normalizeKey(url.searchParams.get('name') ?? ''));
    return sendJson(response, 200, { path: resolved ?? null });
  }
  if (route === '/api/upload' && method === 'POST') return handleUpload(request, response, url);
  if (route === '/api/diagram') return handleDiagram(request, response, url);
  if (route === '/api/assets' && method === 'GET') return handleListAssets(response);
  if (route === '/api/templates' && method === 'GET') return handleListTemplates(response);
  if (route === '/api/move-preview' && method === 'GET') return handleMovePreview(response, url);
  if (route === '/api/move' && method === 'POST') return handleMove(request, response);
  if (route !== '/api/page') return sendError(response, 404, 'not found');

  var relativePath = url.searchParams.get('path');
  var absolutePath = resolveWikiPath(relativePath);
  if (!absolutePath) return sendError(response, 400, 'invalid path');

  if (method === 'GET') {
    try {
      var content = await fs.readFile(absolutePath, 'utf8');
      var outgoing = wikiIndex.links.filter(link => link.source === relativePath).map(link => link.target);
      var { data } = parseFrontMatter(content);
      var metadata = { references: toList(data.references) };
      return sendJson(response, 200, { path: relativePath, content, metadata, outgoing });
    } catch (error) {
      if (error.code === 'ENOENT') return sendError(response, 404, 'page not found');
      throw error;
    }
  }
  if (method === 'PUT' || method === 'POST') {
    var payload = JSON.parse(await readRequestBody(request));
    if (typeof payload.content !== 'string') return sendError(response, 400, 'content must be a string');
    var exists = await fs.access(absolutePath).then(() => true, () => false);
    if (method === 'POST') {
      var duplicatePath = exists ? relativePath : findPagePathByName(wikiIndex.pages.map(page => page.path), relativePath);
      if (duplicatePath) return sendError(response, 409, buildDuplicateNameMessage(duplicatePath));
    }
    await fs.mkdir(path.dirname(absolutePath), { recursive: true });
    await fs.writeFile(absolutePath, payload.content, 'utf8');
    await refreshIndex();
    return sendJson(response, 200, { path: relativePath });
  }
  if (method === 'DELETE') {
    await fs.unlink(absolutePath).catch(error => { if (error.code !== 'ENOENT') throw error; });
    await refreshIndex();
    return sendJson(response, 200, { path: relativePath });
  }
  return sendError(response, 405, 'method not allowed');
}

async function serveFile(response, filePath) {
  try {
    var data = await fs.readFile(filePath);
    response.writeHead(200, { 'Content-Type': CONTENT_TYPES[path.extname(filePath)] ?? 'application/octet-stream', 'Cache-Control': 'no-cache' });
    response.end(data);
  } catch {
    sendError(response, 404, 'not found');
  }
}

async function serveHighlightModule(response, relativeName) {
  try {
    var source = await fs.readFile(path.join(HLJS_DIRECTORY, 'lib', `${relativeName.replace(/^lang\//, 'languages/')}.js`), 'utf8');
    var wrapped = `const module = { exports: {} };\nconst exports = module.exports;\n${source}\nexport default module.exports;\n`;
    response.writeHead(200, { 'Content-Type': CONTENT_TYPES['.js'], 'Cache-Control': 'no-cache' });
    response.end(wrapped);
  } catch {
    sendError(response, 404, 'not found');
  }
}

async function handleStatic(response, pathname) {
  var highlightMatch = HLJS_MODULE_PATTERN.exec(pathname);
  if (highlightMatch) return serveHighlightModule(response, highlightMatch[1]);
  if (HLJS_STYLES[pathname]) return serveFile(response, path.join(HLJS_DIRECTORY, HLJS_STYLES[pathname]));
  if (pathname.startsWith(ASSETS_URL_PREFIX)) {
    var assetPath = resolveAssetPath(pathname, [...IMAGE_EXTENSIONS, DIAGRAM_EXTENSION]);
    if (!assetPath) return sendError(response, 404, 'not found');
    return serveFile(response, assetPath);
  }
  if (VENDOR_FILES[pathname]) return serveFile(response, path.join(MODULES_DIRECTORY, VENDOR_FILES[pathname]));
  var relative = pathname === '/' ? 'index.html' : pathname.slice(1);
  var absolutePath = path.resolve(PUBLIC_DIRECTORY, relative);
  if (!absolutePath.startsWith(PUBLIC_DIRECTORY + path.sep)) return sendError(response, 403, 'forbidden');
  return serveFile(response, absolutePath);
}

const server = http.createServer(async (request, response) => {
  try {
    var url = new URL(request.url, `http://${HOST}:${PORT}`);
    if (url.pathname.startsWith('/api/')) await handleApi(request, response, url);
    else await handleStatic(response, decodeURIComponent(url.pathname));
  } catch (error) {
    console.error(error);
    if (!response.headersSent) sendError(response, 500, 'internal error');
  }
});

server.listen(PORT, HOST, () => console.log(`knowledge hub: http://localhost:${PORT}  (wikis: ${WIKI_DIRECTORY})`));
