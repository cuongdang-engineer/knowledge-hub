import { measureCaret } from '/caretPosition.js';

const CHECK_DELAY_MS = 300;
const VISIBLE_POSITION = 1 / 3;

function describeCount(count) {
  if (!count) return 'No problems';
  return `${count} problem${count === 1 ? '' : 's'}`;
}

export function attachProblemPanel({ textarea, button, panel, findProblems }) {
  var checkTimer = null;
  var latestCheck = 0;

  function showProblem(problem) {
    textarea.focus();
    textarea.setSelectionRange(problem.start, problem.end);
    var top = measureCaret(textarea, problem.start).top - textarea.getBoundingClientRect().top;
    textarea.scrollTop += top - textarea.clientHeight * VISIBLE_POSITION;
  }

  function buildRow(problem) {
    var row = document.createElement('button');
    row.type = 'button';
    row.className = 'problem-row';
    var position = document.createElement('small');
    position.textContent = `Line ${problem.line}`;
    var message = document.createElement('span');
    message.textContent = problem.message;
    row.append(position, message);
    row.addEventListener('click', () => showProblem(problem));
    return row;
  }

  function render(problems) {
    button.textContent = describeCount(problems.length);
    button.classList.toggle('has-problems', problems.length > 0);
    if (problems.length) panel.replaceChildren(...problems.map(buildRow));
    else panel.textContent = 'No problems found.';
  }

  async function check() {
    latestCheck += 1;
    var ticket = latestCheck;
    var problems = await findProblems(textarea.value);
    if (ticket === latestCheck) render(problems);
  }

  function scheduleCheck() {
    clearTimeout(checkTimer);
    checkTimer = setTimeout(check, CHECK_DELAY_MS);
  }

  function togglePanel() {
    panel.hidden = !panel.hidden;
    button.setAttribute('aria-expanded', String(!panel.hidden));
  }

  button.addEventListener('click', togglePanel);
  textarea.addEventListener('input', scheduleCheck);
  check();

  return {
    destroy() {
      clearTimeout(checkTimer);
      latestCheck += 1;
    }
  };
}
