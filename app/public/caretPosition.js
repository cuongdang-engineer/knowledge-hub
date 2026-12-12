const MIRROR_PROPERTIES = ['fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing', 'tabSize', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth', 'boxSizing'];
const DEFAULT_LINE_HEIGHT = 20;

export function measureCaret(textarea, position) {
  var style = getComputedStyle(textarea);
  var mirror = document.createElement('div');
  for (var property of MIRROR_PROPERTIES) mirror.style[property] = style[property];
  mirror.style.position = 'absolute';
  mirror.style.visibility = 'hidden';
  mirror.style.whiteSpace = 'pre-wrap';
  mirror.style.wordWrap = 'break-word';
  mirror.style.width = `${textarea.offsetWidth}px`;
  mirror.textContent = textarea.value.slice(0, position);
  var marker = document.createElement('span');
  marker.textContent = '\u200b';
  mirror.appendChild(marker);
  document.body.appendChild(mirror);
  var offset = { left: marker.offsetLeft, top: marker.offsetTop };
  mirror.remove();
  var rect = textarea.getBoundingClientRect();
  var lineHeight = parseFloat(style.lineHeight) || DEFAULT_LINE_HEIGHT;
  var top = rect.top + offset.top - textarea.scrollTop;
  return { left: rect.left + offset.left - textarea.scrollLeft, top, bottom: top + lineHeight };
}
