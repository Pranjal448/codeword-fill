'use strict';
const $ = (id) => document.getElementById(id);
let entries = [];
let trigger = DEFAULT_TRIGGER;

let unsaved = false;

const say = (text) => { $('status').textContent = text; };

function changed() {
  unsaved = true;
  $('save').disabled = false;
  say('Unsaved changes');
}

// "--/My Name" -> "My_Name"
function cleanName(raw) {
  let name = String(raw).trim();
  if (name.startsWith(trigger)) name = name.slice(trigger.length);
  return name.trim().replace(/\s+/g, '_');
}

function problemWith(entry) {
  if (!entry.name) return entry.value ? 'Give this one a codeword.' : '';
  const same = entries.find((e) => e.name.toLowerCase() === entry.name.toLowerCase());
  return same === entry ? '' : `"${entry.name}" is already used above.`;
}

function cleanSites() {
  return $('offSites').value.split(/\s+/).filter(Boolean)
    .map((d) => d.toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/^www\./, '').replace(/[/:].*$/, ''));
}

// Nothing is stored until this runs, and it stores everything or nothing.
async function save() {
  // Ctrl+S can arrive while a box still holds text it has not handed over.
  const editing = document.activeElement;
  if (editing && editing.id !== 'try') editing.blur();
  checkRows();
  const wrong = [$('trigger'), ...document.querySelectorAll('.name')].find((el) => el.classList.contains('bad'));
  if (wrong) {
    $('filter').value = '';
    applyFilter();
    wrong.focus();
    say('Not saved. Fix the marked box first.');
    return;
  }
  const offSites = cleanSites();
  $('offSites').value = offSites.join('\n');
  const good = entries.filter((e) => e.name).map(({ name, value }) => ({ name, value }));
  try {
    await browser.storage.local.set({ entries: good, trigger, offSites });
  } catch (e) {
    say(`Not saved: ${e.message}`);
    return;
  }
  unsaved = false;
  $('save').disabled = true;
  say('Saved');
}

function checkRows() {
  for (const row of $('rows').children) {
    const problem = problemWith(row.entry);
    row.querySelector('.error').textContent = problem;
    row.querySelector('.name').classList.toggle('bad', !!problem);
  }
}

function makeRow(entry) {
  const row = document.createElement('div');
  row.className = 'row';
  row.entry = entry;

  const name = document.createElement('input');
  name.className = 'name';
  name.value = entry.name;
  name.placeholder = 'codeword';
  name.spellcheck = false;
  name.setAttribute('aria-label', 'Codeword');
  name.addEventListener('input', changed);
  name.addEventListener('change', () => {
    entry.name = name.value = cleanName(name.value);
    checkRows();
    changed();
  });

  const value = document.createElement('textarea');
  value.className = 'value';
  value.value = entry.value;
  value.rows = Math.min(5, entry.value.split('\n').length);
  value.placeholder = 'text to fill in';
  value.setAttribute('aria-label', 'Text to fill in');
  value.addEventListener('input', () => { value.rows = Math.min(5, value.value.split('\n').length); changed(); });
  value.addEventListener('change', () => { entry.value = value.value; checkRows(); });

  const remove = document.createElement('button');
  remove.textContent = 'Delete';
  remove.addEventListener('click', () => {
    if (entry.value && !confirm(`Delete "${entry.name || 'this codeword'}" and its text?`)) return;
    entries.splice(entries.indexOf(entry), 1);
    row.remove();
    checkRows();
    changed();
  });

  const error = document.createElement('p');
  error.className = 'error';
  row.append(name, value, remove, error);
  return row;
}

function applyFilter() {
  const q = $('filter').value.trim().toLowerCase();
  for (const row of $('rows').children) {
    row.hidden = !!q && !(row.entry.name + '\n' + row.entry.value).toLowerCase().includes(q);
  }
}

function showTrigger() {
  $('trigger').value = trigger;
  $('try').placeholder = `Type ${trigger} here`;
  document.querySelectorAll('.trig').forEach((el) => { el.textContent = trigger; });
}

function showRows() {
  $('rows').replaceChildren(...entries.map(makeRow));
  checkRows();
  applyFilter();
}

$('filter').addEventListener('input', applyFilter);
$('add').addEventListener('click', () => {
  $('filter').value = '';
  applyFilter();
  const entry = { name: '', value: '' };
  entries.push(entry);
  const row = makeRow(entry);
  $('rows').append(row);
  row.querySelector('.name').focus();
});

$('trigger').addEventListener('input', changed);
$('trigger').addEventListener('change', () => {
  const next = $('trigger').value.trim();
  const problem = !next || /\s/.test(next) ? 'The trigger needs at least one character and no spaces.'
    : /^[\p{L}\p{N}]+$/u.test(next) ? 'Include a symbol, so normal typing does not set it off.' : '';
  $('triggerError').textContent = problem;
  $('trigger').classList.toggle('bad', !!problem);
  if (problem) return;
  trigger = next;
  showTrigger();
});
$('offSites').addEventListener('input', changed);

$('save').addEventListener('click', save);
window.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); save(); }
});
window.addEventListener('beforeunload', (e) => { if (unsaved) e.preventDefault(); });

$('export').addEventListener('click', () => {
  const data = JSON.stringify({ trigger, entries: entries.filter((e) => e.name) }, null, 2);
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
  link.download = 'codeword-fill-backup.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
});

$('import').addEventListener('click', () => $('file').click());
$('file').addEventListener('change', async () => {
  const file = $('file').files[0];
  $('file').value = '';
  if (!file) return;
  let incoming;
  try {
    incoming = JSON.parse(await file.text()).entries
      .map((e) => ({ name: cleanName(e.name), value: String(e.value ?? '') })).filter((e) => e.name);
  } catch {
    say('That is not a Codeword Fill backup.');
    return;
  }
  const find = (name) => entries.find((e) => e.name.toLowerCase() === name.toLowerCase());
  const replaced = incoming.filter((e) => find(e.name)?.value && find(e.name).value !== e.value);
  if (replaced.length && !confirm(`Replace the current text of: ${replaced.map((e) => e.name).join(', ')}?`)) return;
  for (const e of incoming) {
    const old = find(e.name);
    if (old) old.value = e.value; else entries.push(e);
  }
  showRows();
  changed();
  say('Backup loaded. Press Save to keep it.');
});

(async () => {
  const s = await browser.storage.local.get(['entries', 'trigger', 'offSites']);
  // On first run this page can open before the starter list is stored.
  entries = s.entries || STARTER_NAMES.map((name) => ({ name, value: '' }));
  trigger = s.trigger || DEFAULT_TRIGGER;
  $('offSites').value = (s.offSites || []).join('\n');
  showTrigger();
  showRows();
  // Firefox names the folder after this extension's private id; the file name is the same for every extension.
  $('path').textContent = `storage/default/moz-extension+++${location.host}^userContextId=4294967295/idb/3647222921wleabcEoxlt-eengsairo.sqlite`;
})();
