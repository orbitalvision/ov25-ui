import indexHtml from '../index.html?raw';
import { STORAGE_KEY, readChecklist, toState, toggleResult } from './checklist.js';
import styles from './fixture-toolbar.css?inline';

const minimizedKey = 'ov25-test-toolbar-minimized';

// The checklist owns the ordering, IDs and fixture-specific query parameters.
function fixtures() {
  const template = document.createElement('template');
  template.innerHTML = indexHtml;
  return Array.from(template.content.querySelectorAll('.checklist-item'), row => {
    const link = row.querySelector('.item-row a');
    const url = new URL(link.getAttribute('href'), new URL('../', location.href));
    return { id: row.dataset.id, name: link.textContent.trim(), url };
  });
}

function mount() {
  const items = fixtures();
  const params = new URLSearchParams(location.search);
  const matches = items.filter(item => item.url.pathname === location.pathname);
  // Prefer the specific fallback fixture over the default page with the same path.
  const current = matches.find(item => item.url.search &&
    [...item.url.searchParams].every(([key, value]) => params.get(key) === value)) ?? matches[0];
  if (!current) return;
  const index = items.indexOf(current);
  const host = document.createElement('ov25-test-toolbar');
  const root = host.attachShadow({ mode: 'open' });
  const paths = {
    prev: 'M15 5l-7 7 7 7', next: 'M9 5l7 7-7 7',
    pass: 'M4 12l5 5L20 6', fail: 'M6 6l12 12M18 6L6 18',
    fold: 'M5 15l7-7 7 7',
    mobile: 'M8 2h8a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2ZM11 19h2',
    desktop: 'M4 4h16a2 2 0 0 1 2 2v10H2V6a2 2 0 0 1 2-2ZM12 16v4M8 20h8',
  };
  const icon = key => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[key]}"/></svg>`;
  const group = mode => `<div role="group" aria-label="${mode}">
    <span>${icon(mode)}<b>${mode}</b></span>
    ${['pass', 'fail'].map(result => `<button data-mode="${mode}" data-result="${result}"
      aria-label="${mode} ${result}" title="${mode} ${result} · Click again to clear">${icon(result)}</button>`).join('')}
  </div>`;
  root.innerHTML = `<style>${styles}</style>
    <nav aria-label="Fixture review">
      <a id="prev" aria-label="Previous fixture">${icon('prev')}</a>
      <a id="count" href="../index.html" aria-label="Test index">${index + 1} / ${items.length}</a>
      <a id="next" aria-label="Next fixture">${icon('next')}</a>
      ${group('mobile')}${group('desktop')}
      <button id="fold">${icon('fold')}</button>
    </nav>`;
  root.getElementById('count').title = current.name + ' · Test index';
  for (const [key, item] of [['prev', items[index - 1]], ['next', items[index + 1]]]) {
    const link = root.getElementById(key);
    if (item) {
      link.href = item.url.href;
      link.title = item.name;
    } else link.setAttribute('aria-disabled', 'true');
  }

  const buttons = root.querySelectorAll('[data-mode]');
  const fold = root.getElementById('fold');
  function refresh() {
    const row = readChecklist()[current.id] ?? {};
    for (const button of buttons) {
      const { mode, result } = button.dataset;
      button.setAttribute('aria-pressed', toState(row[mode]) === result);
    }
    const minimized = localStorage.getItem(minimizedKey) === '1';
    host.toggleAttribute('minimized', minimized);
    fold.setAttribute('aria-expanded', !minimized);
    fold.title = minimized ? 'Expand test toolbar' : 'Minimize test toolbar';
    fold.setAttribute('aria-label', fold.title);
  }
  for (const button of buttons) {
    button.onclick = event => {
      toggleResult(current.id, button.dataset.mode, event.shiftKey ? 'fail' : button.dataset.result);
      refresh();
    };
  }
  fold.onclick = () => {
    localStorage.setItem(minimizedKey, host.hasAttribute('minimized') ? '0' : '1');
    refresh();
  };
  window.addEventListener('pageshow', refresh);
  window.addEventListener('storage', event => {
    if ([STORAGE_KEY, minimizedKey, null].includes(event.key)) refresh();
  });
  refresh();
  document.body.append(host);
}

// Keep embedded previews and automated visual comparisons free of review controls.
if (window.top === window && (!navigator.webdriver || localStorage.getItem('ov25-test-show-toolbar'))) mount();
