const MARKDOWN_EXTENSION = '.md';
const MAX_STEM_LENGTH = 80;
const COMBINING_MARKS_PATTERN = /[̀-ͯ]/g;
const NON_ALPHANUMERIC_PATTERN = /[^a-z0-9]+/g;
const EDGE_DASHES_PATTERN = /^-+|-+$/g;

export function buildFileStem(title) {
  return title
    .normalize('NFD')
    .replace(COMBINING_MARKS_PATTERN, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(NON_ALPHANUMERIC_PATTERN, '-')
    .replace(EDGE_DASHES_PATTERN, '')
    .slice(0, MAX_STEM_LENGTH)
    .replace(EDGE_DASHES_PATTERN, '');
}

export function buildNameKey(pagePath) {
  var stem = pagePath.split('/').pop().replace(/\.md$/i, '');
  return buildFileStem(stem) || stem.trim().toLowerCase();
}

export function findPagePathByName(pagePaths, targetPath, ignoredPath = null) {
  var nameKey = buildNameKey(targetPath);
  return pagePaths.find(pagePath => pagePath !== ignoredPath && buildNameKey(pagePath) === nameKey) ?? null;
}

export function buildDuplicateNameMessage(existingPath) {
  return `A page with this name already exists: ${existingPath}`;
}

export function buildRenamedPath(pagePath, title) {
  var segments = pagePath.split('/');
  var currentStem = segments.pop().slice(0, -MARKDOWN_EXTENSION.length);
  var newStem = buildFileStem(title);
  if (!newStem || newStem === buildFileStem(currentStem)) return null;
  return [...segments, newStem + MARKDOWN_EXTENSION].join('/');
}
