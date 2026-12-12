import { marked } from 'marked';
import { highlightCode } from '/codeHighlight.js';
import { attachSlashMenu } from '/slashMenu.js';
import { openMoveDialog } from '/moveDialog.js';
import { forceSimulation, forceLink, forceManyBody, forceCenter, forceCollide } from 'd3-force';

const FRONT_MATTER_PATTERN = /^---\r?\n[\s\S]*?\r?\n---\r?\n?/;
const NEW_PAGE_TEMPLATE = title => `# ${title}\n\n`;
const SAVE_SHORTCUT_KEY = 's';
const SEARCH_DEBOUNCE_MS = 200;
const FOLDER_COLORS = ['#3b6cf6', '#e0872b', '#2fa36b', '#b455d9', '#d9455f', '#2aa5b8', '#8a8f3a', '#7a63e0'];
const ROOT_FOLDER_LABEL = '(root)';
const ALL_FILTER = '';
const MIN_TOC_HEADINGS = 2;
const MAX_TOC_DEPTH = 2;
const AUTOSAVE_DELAY_MS = 1000;
const TOAST_DURATION_MS = 7000;
const SAVE_STATUS_LABELS = { unsaved: 'Unsaved changes', saving: 'Saving...', saved: 'Saved', failed: 'Save failed, retrying on next edit' };
const MISSING_LINK_FOLDER = 'notes';

const mainElement = document.getElementById('main');
const treeElement = document.getElementById('tree');
const searchInput = document.getElementById('search');
const searchResultsElement = document.getElementById('search-results');

var pages = [];
var currentPath = null;
var editorState = null;
var activeGraph = null;
var localGraph = null;
var slashMenu = null;

marked.use({
  renderer: {
    code({ text, lang }) {
      var language = (lang ?? '').trim().split(/\s+/)[0];
      var highlighted = language ? highlightCode(text, language) : null;
      if (highlighted) return `<pre><code class="hljs language-${highlighted.language}">${highlighted.html}</code></pre>`;
      return `<pre><code>${escapeHtml(text)}</code></pre>`;
    }
  },
  extensions: [{
    name: 'wikilink',
    level: 'inline',
    start: source => source.indexOf('[['),
    tokenizer(source) {
      var match = /^\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]*))?\]\]/.exec(source);
      if (!match) return undefined;
      return { type: 'wikilink', raw: match[0], name: match[1].trim(), label: (match[2] ?? match[1]).trim() };
    },
    renderer(token) {
      var resolved = resolveName(token.name);
      var classes = resolved ? 'wikilink' : 'wikilink missing';
      return `<a class="${classes}" data-name="${escapeHtml(token.name)}" href="#/page/${resolved ? encodeURIComponent(resolved) : ''}">${escapeHtml(token.label)}</a>`;
    }
  }]
});

function escapeHtml(text) {
  return text.replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
}

function normalizeKey(text) {
  return text.trim().toLowerCase().replace(/\s+/g, ' ');
}

function resolveName(name) {
  var key = normalizeKey(name);
  for (var page of pages) {
    var withoutExtension = page.path.replace(/\.md$/, '');
    var candidates = [page.title, withoutExtension.split('/').pop(), withoutExtension];
    if (candidates.some(candidate => normalizeKey(candidate) === key)) return page.path;
  }
  return null;
}

function resolveRelativePath(basePath, href) {
  var baseSegments = basePath.split('/').slice(0, -1);
  for (var segment of decodeURI(href).split('/')) {
    if (segment === '..') baseSegments.pop();
    else if (segment !== '.') baseSegments.push(segment);
  }
  return baseSegments.join('/');
}

async function requestJson(url, options) {
  var response = await fetch(url, options);
  var payload = await response.json();
  if (!response.ok) throw new Error(payload.error ?? response.statusText);
  return payload;
}

function savePage(path, content, method = 'PUT') {
  return requestJson(`/api/page?path=${encodeURIComponent(path)}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content })
  });
}

function renderMarkdown(source) {
  return marked.parse(source.replace(FRONT_MATTER_PATTERN, ''));
}

function colorForFolder(folder, folders) {
  var index = folders.indexOf(folder);
  return FOLDER_COLORS[(index < 0 ? 0 : index) % FOLDER_COLORS.length];
}

async function loadPages() {
  var payload = await requestJson('/api/pages');
  pages = payload.pages;
  renderTree();
}

function buildTreeModel() {
  var root = { folders: new Map(), pages: [] };
  for (var page of pages) {
    var segments = page.path.split('/');
    var node = root;
    for (var segment of segments.slice(0, -1)) {
      if (!node.folders.has(segment)) node.folders.set(segment, { folders: new Map(), pages: [] });
      node = node.folders.get(segment);
    }
    node.pages.push(page);
  }
  return root;
}

function renderTreeNode(node) {
  var html = '';
  var folderNames = [...node.folders.keys()].sort();
  for (var name of folderNames) {
    html += `<details open><summary>${escapeHtml(name)}</summary><div class="children">${renderTreeNode(node.folders.get(name))}</div></details>`;
  }
  for (var page of node.pages.sort((a, b) => a.title.localeCompare(b.title))) {
    var active = page.path === currentPath ? ' active' : '';
    html += `<a class="page${active}" href="#/page/${encodeURIComponent(page.path)}" title="${escapeHtml(page.path)}">${escapeHtml(page.title)}</a>`;
  }
  return html;
}

function renderTree() {
  treeElement.innerHTML = pages.length ? renderTreeNode(buildTreeModel()) : '<div class="empty">No notes yet.</div>';
}

function listFolders() {
  var folders = new Set();
  for (var page of pages) {
    var segments = page.path.split('/').slice(0, -1);
    for (var length = 1; length <= segments.length; length++) folders.add(segments.slice(0, length).join('/'));
  }
  return [...folders].sort();
}

function showToast(message) {
  var toast = document.createElement('div');
  toast.className = 'toast';
  toast.textContent = message;
  document.body.appendChild(toast);
  setTimeout(() => toast.remove(), TOAST_DURATION_MS);
}

function setMain(html) {
  mainElement.innerHTML = html;
}

function uploadImage(file) {
  var name = file.name && /\.[a-z0-9]+$/i.test(file.name) ? file.name : `pasted-image.${(file.type.split('/')[1] || 'png').replace('jpeg', 'jpg').replace('svg+xml', 'svg')}`;
  return fetch(`/api/upload?name=${encodeURIComponent(name)}`, { method: 'POST', body: file })
    .then(async response => {
      var payload = await response.json();
      if (!response.ok) throw new Error(payload.error ?? response.statusText);
      return payload.url;
    });
}

function slugifyHeading(text) {
  return text.toLowerCase().trim().replace(/[^\p{L}\p{N}\s-]/gu, '').replace(/\s+/g, '-') || 'section';
}

function buildTocHtml(entries) {
  var html = '';
  var openDepth = -1;
  for (var entry of entries) {
    if (entry.depth > openDepth) {
      for (var level = openDepth; level < entry.depth; level++) html += '<ol>';
    } else {
      html += '</li>';
      for (var level = openDepth; level > entry.depth; level--) html += '</ol></li>';
    }
    html += `<li><a href="#" data-target="${entry.id}">${escapeHtml(entry.text)}</a>`;
    openDepth = entry.depth;
  }
  for (var level = openDepth; level >= 0; level--) html += '</li></ol>';
  return html;
}

function buildToc(contentElement) {
  var headings = [...contentElement.querySelectorAll('h1, h2, h3, h4')];
  var titleHeading = headings[0]?.tagName === 'H1' ? headings.shift() : null;
  if (headings.length < MIN_TOC_HEADINGS) return;
  var usedIds = new Set();
  var topLevel = Math.min(...headings.map(heading => Number(heading.tagName[1])));
  var entries = headings.map(heading => {
    var base = slugifyHeading(heading.textContent);
    var id = base;
    for (var counter = 2; usedIds.has(id); counter++) id = `${base}-${counter}`;
    usedIds.add(id);
    heading.id = id;
    return { id, text: heading.textContent, depth: Math.min(Number(heading.tagName[1]) - topLevel, MAX_TOC_DEPTH) };
  });
  var toc = document.createElement('nav');
  toc.className = 'toc-inline';
  toc.innerHTML = `<div class="toc-title">Table of contents</div>${buildTocHtml(entries)}`;
  toc.addEventListener('click', event => {
    var link = event.target.closest('a[data-target]');
    if (!link) return;
    event.preventDefault();
    document.getElementById(link.dataset.target)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  if (titleHeading) titleHeading.after(toc);
  else contentElement.prepend(toc);
}

function stopGraphs() {
  slashMenu?.destroy();
  slashMenu = null;
  activeGraph?.stop();
  localGraph?.stop();
  activeGraph = null;
  localGraph = null;
}

async function showPage(path, editing = false) {
  stopGraphs();
  currentPath = path;
  renderTree();
  var page;
  try {
    page = await requestJson(`/api/page?path=${encodeURIComponent(path)}`);
  } catch (error) {
    setMain(`<div class="empty">Cannot open <code>${escapeHtml(path)}</code>: ${escapeHtml(error.message)}</div>`);
    return;
  }
  editorState = { path, original: page.content, dirty: false, flush: null };
  var meta = pages.find(item => item.path === path);
  var tags = (meta?.tags ?? []).map(tag => `<span>#${escapeHtml(tag)}</span>`).join('');
  var backlinks = page.backlinks.map(link => `<li><a href="#/page/${encodeURIComponent(link.path)}">${escapeHtml(link.title)}</a></li>`).join('');

  if (editing) {
    setMain(`
      <div class="toolbar">
        <span class="path">${escapeHtml(path)}  ·  type / for commands, [[ to link a note, paste or drop an image</span>
        <span class="save-status" id="save-status">Saved</span>
        <button id="cancel-edit">Close</button>
        <button id="save" class="primary">Save now</button>
      </div>
      <div class="editor"><textarea id="source" spellcheck="false"></textarea><div class="preview markdown" id="preview"></div></div>`);
    var textarea = document.getElementById('source');
    var preview = document.getElementById('preview');
    var statusLabel = document.getElementById('save-status');
    var autosaveTimer = null;
    var saveInFlight = null;
    var showStatus = status => {
      statusLabel.textContent = SAVE_STATUS_LABELS[status];
      statusLabel.dataset.status = status;
    };
    textarea.value = page.content;
    preview.innerHTML = renderMarkdown(page.content);
    showStatus('saved');

    var save = async () => {
      clearTimeout(autosaveTimer);
      if (saveInFlight) await saveInFlight;
      if (textarea.value === editorState.original) return true;
      var content = textarea.value;
      showStatus('saving');
      saveInFlight = savePage(path, content).then(() => true, () => false);
      var succeeded = await saveInFlight;
      saveInFlight = null;
      if (!succeeded) {
        showStatus('failed');
        return false;
      }
      editorState.original = content;
      editorState.dirty = textarea.value !== content;
      showStatus(editorState.dirty ? 'unsaved' : 'saved');
      loadPages();
      if (editorState.dirty) scheduleAutosave();
      return true;
    };
    var scheduleAutosave = () => {
      clearTimeout(autosaveTimer);
      autosaveTimer = setTimeout(save, AUTOSAVE_DELAY_MS);
    };
    editorState.flush = save;
    editorState.getContent = () => textarea.value;

    textarea.addEventListener('input', () => {
      editorState.dirty = textarea.value !== editorState.original;
      preview.innerHTML = renderMarkdown(textarea.value);
      if (editorState.dirty) {
        showStatus('unsaved');
        scheduleAutosave();
      } else {
        showStatus('saved');
      }
    });
    document.getElementById('save').addEventListener('click', save);
    document.getElementById('cancel-edit').addEventListener('click', async () => {
      if (await save()) location.hash = `#/page/${encodeURIComponent(path)}`;
    });
    textarea.addEventListener('keydown', event => {
      if ((event.metaKey || event.ctrlKey) && event.key === SAVE_SHORTCUT_KEY) {
        event.preventDefault();
        save();
      }
    });
    slashMenu = attachSlashMenu(textarea, { getPages: () => pages, uploadImage });
    textarea.focus();
    return;
  }

  setMain(`
    <div class="toolbar">
      <span class="path">${escapeHtml(path)}</span>
      <button id="edit">Edit</button>
      <button id="move">Move</button>
      <button id="delete">Delete</button>
    </div>
    <div class="page-scroll"><div class="page-layout">
      <article class="page-content markdown" id="content">${renderMarkdown(page.content)}</article>
      <div class="page-side">
        ${tags ? `<div class="side-box tags"><h4>Tags</h4>${tags}</div>` : ''}
        <div class="side-box"><h4>Backlinks</h4>${backlinks ? `<ul>${backlinks}</ul>` : '<span class="muted">None yet</span>'}</div>
        <div class="side-box"><h4>Local graph</h4><canvas id="local-graph"></canvas></div>
      </div>
    </div></div>`);
  document.getElementById('edit').addEventListener('click', () => { location.hash = `#/edit/${encodeURIComponent(path)}`; });
  document.getElementById('move').addEventListener('click', async () => {
    var result = await openMoveDialog({ path, folders: listFolders() });
    if (!result) return;
    await loadPages();
    var updated = result.updatedPages.length;
    var message = `Moved to ${result.path}.${updated ? ` Updated links in ${updated} page${updated === 1 ? '' : 's'}.` : ''}`;
    var broken = result.newlyBrokenLinks.length ? ` Links now broken: ${result.newlyBrokenLinks.join(', ')}.` : '';
    showToast(message + broken);
    location.hash = `#/page/${encodeURIComponent(result.path)}`;
  });
  document.getElementById('delete').addEventListener('click', async () => {
    if (!confirm(`Delete ${path}? This cannot be undone.`)) return;
    await requestJson(`/api/page?path=${encodeURIComponent(path)}`, { method: 'DELETE' });
    await loadPages();
    location.hash = '#/graph';
  });
  document.getElementById('content').addEventListener('click', handleContentClick);
  buildToc(document.getElementById('content'));
  showLocalGraph(path);
}

async function handleContentClick(event) {
  var anchor = event.target.closest('a');
  if (!anchor) return;
  if (anchor.classList.contains('wikilink') && anchor.classList.contains('missing')) {
    event.preventDefault();
    await createPageFromMissingLink(anchor.dataset.name);
    return;
  }
  var href = anchor.getAttribute('href') ?? '';
  if (href.endsWith('.md') && !/^[a-z]+:/i.test(href)) {
    event.preventDefault();
    location.hash = `#/page/${encodeURIComponent(resolveRelativePath(currentPath, href))}`;
  }
}

function buildFileSlug(title) {
  return title.toLowerCase().trim().replace(/[\\/]+/g, '-').replace(/[^\p{L}\p{N}\s-]/gu, '').replace(/\s+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '') || 'untitled';
}

async function createPageFromMissingLink(title) {
  var slug = buildFileSlug(title);
  var existingPaths = new Set(pages.map(page => page.path));
  var path = `${MISSING_LINK_FOLDER}/${slug}.md`;
  for (var counter = 2; existingPaths.has(path); counter++) path = `${MISSING_LINK_FOLDER}/${slug}-${counter}.md`;
  try {
    await savePage(path, NEW_PAGE_TEMPLATE(title.trim()), 'POST');
  } catch (error) {
    alert(error.message);
    return;
  }
  await loadPages();
  location.hash = `#/edit/${encodeURIComponent(path)}`;
}

async function createPage(rawName) {
  var name = rawName.trim().replace(/\.md$/, '');
  if (!name) return;
  var path = `${name}.md`;
  var title = name.split('/').pop();
  try {
    await savePage(path, NEW_PAGE_TEMPLATE(title), 'POST');
  } catch (error) {
    if (!/exists/.test(error.message)) {
      alert(error.message);
      return;
    }
  }
  await loadPages();
  location.hash = `#/edit/${encodeURIComponent(path)}`;
}

async function showLocalGraph(path) {
  var canvas = document.getElementById('local-graph');
  if (!canvas) return;
  var graph = await requestJson('/api/graph');
  var neighborIds = new Set([path]);
  for (var link of graph.links) {
    if (link.source === path) neighborIds.add(link.target);
    if (link.target === path) neighborIds.add(link.source);
  }
  var nodes = graph.nodes.filter(node => neighborIds.has(node.id)).map(node => ({ ...node }));
  var links = graph.links.filter(link => neighborIds.has(link.source) && neighborIds.has(link.target)).map(link => ({ ...link }));
  localGraph = createGraph(canvas, { nodes, links }, { focusId: path, compact: true });
}

function createGraph(canvas, data, options = {}) {
  var context = canvas.getContext('2d');
  var folders = [...new Set(data.nodes.map(node => node.folder))].sort();
  var nodes = data.nodes;
  var links = data.links;
  var transform = { x: 0, y: 0, scale: 1 };
  var hovered = null;
  var dragged = null;
  var panning = null;
  var width = 0;
  var height = 0;
  var highlightIds = options.highlightIds ?? null;

  var neighbors = new Map(nodes.map(node => [node.id, new Set()]));
  for (var link of links) {
    neighbors.get(link.source)?.add(link.target);
    neighbors.get(link.target)?.add(link.source);
  }

  var simulation = forceSimulation(nodes)
    .force('link', forceLink(links).id(node => node.id).distance(options.compact ? 50 : 70))
    .force('charge', forceManyBody().strength(options.compact ? -120 : -220))
    .force('center', forceCenter(0, 0))
    .force('collide', forceCollide().radius(node => radiusOf(node) + 4))
    .on('tick', draw);

  function radiusOf(node) {
    return (options.compact ? 4 : 5) + Math.sqrt(node.degree) * (options.compact ? 1.5 : 2.2);
  }

  function resize() {
    var ratio = window.devicePixelRatio || 1;
    var rect = canvas.getBoundingClientRect();
    width = rect.width;
    height = rect.height;
    canvas.width = Math.max(1, Math.round(width * ratio));
    canvas.height = Math.max(1, Math.round(height * ratio));
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    draw();
  }

  function toWorld(clientX, clientY) {
    var rect = canvas.getBoundingClientRect();
    return {
      x: (clientX - rect.left - width / 2 - transform.x) / transform.scale,
      y: (clientY - rect.top - height / 2 - transform.y) / transform.scale
    };
  }

  function findNodeAt(clientX, clientY) {
    var point = toWorld(clientX, clientY);
    for (var index = nodes.length - 1; index >= 0; index--) {
      var node = nodes[index];
      var reach = radiusOf(node) + 3;
      if ((node.x - point.x) ** 2 + (node.y - point.y) ** 2 <= reach ** 2) return node;
    }
    return null;
  }

  function isDimmed(node) {
    if (highlightIds && !highlightIds.has(node.id)) return true;
    if (!hovered) return false;
    return node !== hovered && !neighbors.get(hovered.id).has(node.id);
  }

  function draw() {
    var styles = getComputedStyle(document.body);
    var textColor = styles.color;
    var mutedColor = styles.getPropertyValue('--muted').trim();
    var missingColor = styles.getPropertyValue('--missing').trim();
    context.clearRect(0, 0, width, height);
    context.save();
    context.translate(width / 2 + transform.x, height / 2 + transform.y);
    context.scale(transform.scale, transform.scale);

    for (var link of links) {
      var touchesHover = hovered && (link.source === hovered || link.target === hovered);
      var dimmed = (hovered && !touchesHover) || (highlightIds && !(highlightIds.has(link.source.id) && highlightIds.has(link.target.id)));
      context.globalAlpha = dimmed ? 0.08 : 0.5;
      context.strokeStyle = touchesHover ? textColor : mutedColor;
      context.lineWidth = (touchesHover ? 1.6 : 1) / transform.scale;
      context.beginPath();
      context.moveTo(link.source.x, link.source.y);
      context.lineTo(link.target.x, link.target.y);
      context.stroke();
    }

    for (var node of nodes) {
      var radius = radiusOf(node);
      context.globalAlpha = isDimmed(node) ? 0.15 : 1;
      context.beginPath();
      context.arc(node.x, node.y, radius, 0, Math.PI * 2);
      if (node.missing) {
        context.setLineDash([3, 2]);
        context.strokeStyle = missingColor;
        context.lineWidth = 1.5;
        context.stroke();
        context.setLineDash([]);
      } else {
        context.fillStyle = colorForFolder(node.folder, folders);
        context.fill();
        if (node.id === options.focusId) {
          context.strokeStyle = textColor;
          context.lineWidth = 2;
          context.stroke();
        }
      }
      var showLabel = !options.compact || node.id === options.focusId || transform.scale > 0;
      if (showLabel && (transform.scale > 0.6 || node === hovered || node.degree > 2 || options.compact)) {
        context.fillStyle = textColor;
        context.font = `${options.compact ? 10 : 12}px -apple-system, sans-serif`;
        context.textAlign = 'center';
        context.fillText(node.title, node.x, node.y + radius + 12);
      }
    }
    context.restore();
    context.globalAlpha = 1;
  }

  canvas.addEventListener('mousedown', event => {
    var node = findNodeAt(event.clientX, event.clientY);
    if (node) {
      dragged = { node, moved: false };
      simulation.alphaTarget(0.3).restart();
    } else {
      panning = { x: event.clientX, y: event.clientY, originX: transform.x, originY: transform.y };
    }
  });

  window.addEventListener('mousemove', moveHandler);
  window.addEventListener('mouseup', upHandler);

  function moveHandler(event) {
    if (dragged) {
      var point = toWorld(event.clientX, event.clientY);
      dragged.node.fx = point.x;
      dragged.node.fy = point.y;
      dragged.moved = true;
    } else if (panning) {
      transform.x = panning.originX + event.clientX - panning.x;
      transform.y = panning.originY + event.clientY - panning.y;
      draw();
    } else if (event.target === canvas) {
      var node = findNodeAt(event.clientX, event.clientY);
      if (node !== hovered) {
        hovered = node;
        canvas.style.cursor = node ? 'pointer' : 'default';
        draw();
      }
    }
  }

  function upHandler() {
    if (dragged) {
      var { node, moved } = dragged;
      node.fx = null;
      node.fy = null;
      simulation.alphaTarget(0);
      dragged = null;
      if (!moved) options.onNodeClick?.(node);
    }
    panning = null;
  }

  canvas.addEventListener('wheel', event => {
    event.preventDefault();
    var before = toWorld(event.clientX, event.clientY);
    var factor = event.deltaY < 0 ? 1.1 : 1 / 1.1;
    transform.scale = Math.min(4, Math.max(0.2, transform.scale * factor));
    var rect = canvas.getBoundingClientRect();
    transform.x = event.clientX - rect.left - width / 2 - before.x * transform.scale;
    transform.y = event.clientY - rect.top - height / 2 - before.y * transform.scale;
    draw();
  }, { passive: false });

  var resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(canvas);
  resize();

  return {
    stop() {
      simulation.stop();
      resizeObserver.disconnect();
      window.removeEventListener('mousemove', moveHandler);
      window.removeEventListener('mouseup', upHandler);
    },
    setHighlight(ids) {
      highlightIds = ids;
      draw();
    }
  };
}

async function showGraph() {
  stopGraphs();
  currentPath = null;
  renderTree();
  var graph = await requestJson('/api/graph');
  var folders = [...new Set(graph.nodes.map(node => node.folder))].sort();
  var tags = [...new Set(graph.nodes.flatMap(node => node.tags))].sort();
  var options = (values, labelFor) => values.map(value => `<option value="${escapeHtml(value)}">${escapeHtml(labelFor(value))}</option>`).join('');
  setMain(`
    <div class="toolbar graph-controls">
      <strong>Knowledge graph</strong>
      <span class="path">${graph.nodes.length} nodes, ${graph.links.length} links</span>
      <label>Folder <select id="folder-filter"><option value="">All</option>${options(folders, folder => folder || ROOT_FOLDER_LABEL)}</select></label>
      <label>Tag <select id="tag-filter"><option value="">All</option>${options(tags, tag => '#' + tag)}</select></label>
      <label><input type="checkbox" id="show-missing" checked> Missing pages</label>
    </div>
    <div class="graph-wrap"><canvas id="graph"></canvas><div class="graph-hint">Drag nodes, scroll to zoom, drag background to pan, click to open. Dashed red = linked but not written yet.</div></div>`);
  var canvas = document.getElementById('graph');
  var folderFilter = document.getElementById('folder-filter');
  var tagFilter = document.getElementById('tag-filter');
  var missingToggle = document.getElementById('show-missing');
  var rebuild = () => {
    activeGraph?.stop();
    var folder = folderFilter.value;
    var tag = tagFilter.value;
    var keepNode = node => (node.missing ? missingToggle.checked : true)
      && (folder === ALL_FILTER || node.missing || node.folder === folder)
      && (tag === ALL_FILTER || node.missing || node.tags.includes(tag));
    var kept = graph.nodes.filter(keepNode).map(node => ({ ...node }));
    var keptIds = new Set(kept.map(node => node.id));
    var keptLinks = graph.links.filter(link => keptIds.has(link.source) && keptIds.has(link.target)).map(link => ({ ...link }));
    var connectedMissing = new Set(keptLinks.flatMap(link => [link.source, link.target]));
    var finalNodes = kept.filter(node => !node.missing || connectedMissing.has(node.id));
    activeGraph = createGraph(canvas, { nodes: finalNodes, links: keptLinks }, {
      onNodeClick: node => {
        if (node.missing) createPageFromMissingLink(node.title);
        else location.hash = `#/page/${encodeURIComponent(node.id)}`;
      }
    });
  };
  for (var control of [folderFilter, tagFilter, missingToggle]) control.addEventListener('change', rebuild);
  rebuild();
}

async function route() {
  var hash = location.hash || '#/graph';
  var [, kind, ...rest] = hash.split('/');
  var value = decodeURIComponent(rest.join('/'));
  if (kind === 'page' && value) return showPage(value, false);
  if (kind === 'edit' && value) return showPage(value, true);
  return showGraph();
}

var lastHash = location.hash;
window.addEventListener('hashchange', async () => {
  if (editorState?.dirty) {
    var saved = await editorState.flush();
    if (!saved && !confirm('Saving failed. Leave this page and discard your latest changes?')) {
      history.replaceState(null, '', lastHash);
      return;
    }
  }
  editorState = null;
  lastHash = location.hash;
  route();
});

window.addEventListener('beforeunload', () => {
  if (!editorState?.dirty) return;
  fetch(`/api/page?path=${encodeURIComponent(editorState.path)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content: editorState.getContent() }),
    keepalive: true
  });
});

document.getElementById('new-page').addEventListener('click', () => {
  var name = prompt('New page name (use folder/name to place it in a folder):');
  if (name) createPage(name);
});

var searchTimer = null;
searchInput.addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(async () => {
    var query = searchInput.value.trim();
    if (!query) {
      searchResultsElement.hidden = true;
      treeElement.hidden = false;
      return;
    }
    var { results } = await requestJson(`/api/search?q=${encodeURIComponent(query)}`);
    searchResultsElement.innerHTML = results.length
      ? results.map(result => `<a href="#/page/${encodeURIComponent(result.path)}">${escapeHtml(result.title)}<small>${escapeHtml(result.snippet || result.path)}</small></a>`).join('')
      : '<div class="empty">No matches</div>';
    searchResultsElement.hidden = false;
    treeElement.hidden = true;
  }, SEARCH_DEBOUNCE_MS);
});

await loadPages();
route();
