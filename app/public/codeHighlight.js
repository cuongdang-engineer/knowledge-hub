import hljs from '/vendor/hljs/core.js';

const LANGUAGE_NAMES = ['bash', 'css', 'diff', 'dockerfile', 'go', 'groovy', 'ini', 'java', 'javascript', 'json', 'kotlin', 'markdown', 'properties', 'python', 'rust', 'shell', 'sql', 'typescript', 'xml', 'yaml'];
const LANGUAGE_ALIASES = { js: 'javascript', ts: 'typescript', sh: 'bash', zsh: 'bash', yml: 'yaml', html: 'xml', py: 'python', md: 'markdown', gradle: 'groovy', kt: 'kotlin' };

await Promise.all(LANGUAGE_NAMES.map(async name => {
  var definition = await import(`/vendor/hljs/lang/${name}.js`);
  hljs.registerLanguage(name, definition.default);
}));

export function highlightCode(code, language) {
  var resolved = LANGUAGE_ALIASES[language] ?? language;
  if (resolved && hljs.getLanguage(resolved)) return { html: hljs.highlight(code, { language: resolved, ignoreIllegals: true }).value, language: resolved };
  return null;
}
