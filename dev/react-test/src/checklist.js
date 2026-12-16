export const STORAGE_KEY = 'ov25-test-checklist';

export function readChecklist() {
  return JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
}

export function toState(value) {
  if (value === true || value === 'pass') return 'pass';
  if (value === false || value === 'fail') return 'fail';
  return '';
}

export function toggleResult(id, mode, result) {
  const all = readChecklist();
  const row = all[id] ??= {};
  if (toState(row[mode]) === result) delete row[mode];
  else row[mode] = result;
  if (!Object.keys(row).length) delete all[id];
  localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
  return toState(row[mode]);
}
