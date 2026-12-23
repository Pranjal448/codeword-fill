// End-to-end test. Needs firefox and geckodriver. Usage: node test/run.mjs [practice] [--headed]
// 'practice' checks practice/practice-form.html instead of the main list.
import http from 'node:http';
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const here = import.meta.dirname, ext = here + '/../extension', PRACTICE = process.argv.includes('practice');
const PORT = PRACTICE ? '4461' : '4458', WEB = PRACTICE ? 4462 : 4456, BIDI = PRACTICE ? '4463' : '4457';
const XPI = here + (PRACTICE ? '/practice.xpi' : '/test.xpi');
const UUID = 'b1a9d2c4-1111-4222-8333-abcdefabcdef', ID = 'codeword-fill@local.addon';
const K = { ENTER: '\uE007', DOWN: '\uE015', UP: '\uE013', ESC: '\uE00C', TAB: '\uE004', BACK: '\uE003' };
execFileSync('zip', ['-q', '-FS', '-r', XPI, '.'], { cwd: ext });

const server = http.createServer((_q, r) => {
  r.setHeader('content-type', 'text/html');
  if (PRACTICE) return r.end(readFileSync(here + '/../practice/practice-form.html'));
  r.setHeader('content-security-policy', "default-src 'none'; script-src 'nonce-t'");
  r.end(readFileSync(here + '/page.html'));
}).listen(WEB);
const driver = spawn(process.env.GECKODRIVER || 'geckodriver', ['--websocket-port', BIDI, '--port', PORT, '--allow-system-access'], { stdio: ['ignore', 'pipe', 'pipe'] });
let log = ''; driver.stdout.on('data', d => log += d); driver.stderr.on('data', d => log += d);
const sleep = ms => new Promise(r => setTimeout(r, ms));
let sid, profile, failed = 0, total = 0;

async function call(method, path, body) {
  const res = await fetch(`http://127.0.0.1:${PORT}${path}`, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  const { value } = await res.json();
  if (value?.error) throw new Error(`${path}: ${value.error}: ${value.message}`);
  return value;
}
const s = (m, p, b) => call(m, `/session/${sid}${p}`, b);
const js = (script, ...args) => s('POST', '/execute/sync', { script, args });
const go = url => s('POST', '/url', { url });
const press = async text => {
  const actions = [...text].flatMap(value => [{ type: 'keyDown', value }, { type: 'keyUp', value }]);
  await s('POST', '/actions', { actions: [{ type: 'key', id: 'k', actions }] });
  await sleep(60);
};
const focus = id => js(`document.getElementById(arguments[0]).focus()`, id);
const val = id => js(`const e=document.getElementById(arguments[0]); return e.value ?? e.innerText`, id);
const shot = async name => writeFileSync(`${here}/${name}.png`, Buffer.from(await s('GET', '/screenshot'), 'base64'));
const check = (name, got, want) => {
  total++;
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `\n      got ${JSON.stringify(got)}\n      want ${JSON.stringify(want)}`}`);
};

const DATA = [
  ['name', 'Asha Rao'], ['name_father', 'Vikram Rao'], ['name_mother', 'Meena Rao'], ['grandfather_name', 'Hari Rao'],
  ['email', 'asha@example.com'], ['mobile', '9876543210'], ['mobile_long', '+91 9876543210'],
  ['dob', '05/09/2001'], ['gender', 'Male'], ['address', '12 Lake Road\nGuwahati\n781039'], ['blank', '']
].map(([name, value]) => ({ name, value }));

try {
  for (let i = 0; i < 50; i++) { try { await call('GET', '/status'); break; } catch { await sleep(200); } }
  const v = await call('POST', '/session', { capabilities: { alwaysMatch: { 'moz:firefoxOptions': { binary: process.env.FIREFOX || '/usr/lib/firefox/firefox',
    args: process.argv.includes('--headed') ? [] : ['-headless'],
    prefs: { 'extensions.webextensions.uuids': JSON.stringify({ [ID]: UUID }), 'ui.systemUsesDarkTheme': 0 } } } } });
  sid = v.sessionId; profile = v.capabilities['moz:profile'];
  console.log('Firefox', v.capabilities.browserVersion);
  await s('POST', '/moz/addon/install', { addon: readFileSync(XPI).toString('base64'), temporary: true });
  await sleep(1200);

  const OPT = `moz-extension://${UUID}/options.html`;
  if (PRACTICE) await practice(OPT); else await main(OPT);
} catch (e) { failed++; console.log('ERROR', e.message, '\n', log.slice(-1500)); }
finally {
  if (sid) await s('DELETE', '').catch(() => {});
  driver.kill(); server.close();
}
console.log(failed ? `\n${failed} problem(s), ${total} checks` : `\nAll ${total} checks passed`);
process.exit(failed ? 1 : 0);

async function practice(OPT) {
  const file = here + '/../practice/sample-details.json';
  await go(OPT); await sleep(400);
  const input = await s('POST', '/element', { using: 'css selector', value: '#file' });
  await js(`document.getElementById('file').hidden = false`);
  await s('POST', `/element/${Object.values(input)[0]}/value`, { text: file });
  await sleep(300);
  await js(`document.getElementById('save').click()`); await sleep(200);
  check('sample details restore', await js(`return browser.storage.local.get().then(x => x.entries.filter(e => e.value).length)`), 7);
  await go(`http://127.0.0.1:${WEB}/`); await sleep(600);
  await shot('practice-start');
  const items = await js(`return [...document.querySelectorAll('.row')].map(r => ({ id: r.dataset.field, code: r.dataset.code, title: r.querySelector('strong').textContent }))`);
  for (const t of items) {
    if (t.id === 'framed') await js(`document.getElementById('framed').contentWindow.focus(); document.getElementById('framed').contentDocument.getElementById('inner').focus()`);
    else await focus(t.id);
    await press('--/test_' + t.code + (t.id === 'password' ? '' : K.ENTER));
    if (t.id === 'error') console.log('      site said:', await js(`return document.querySelector('.siteError').textContent`));
    check(t.title, await js(`return document.querySelector('[data-field=' + arguments[0] + '] .result').textContent`, t.id), 'Works');
  }
  check('score line', await js(`return document.getElementById('score').textContent`), `${items.length} of ${items.length} working`);
  
  await js(`document.getElementById('cut').value = ''; document.getElementById('cut').focus()`);
  await press('--/test_intl' + K.ENTER);
  await js(`scrollBy(0, 120)`); await sleep(150); await shot('practice-warning');
  await js(`scrollTo(0, 0)`); await sleep(150); await shot('practice-done');
}

async function main(OPT) {
  await go(OPT); await sleep(400);
  check('starter codewords are listed', await js(`return document.querySelectorAll('.row').length`), 23);
  await js(`document.getElementById('add').click()`);
  await press('--/My Name' + K.TAB + 'Test Person' + K.TAB); await sleep(100);
  const stored = () => js(`return browser.storage.local.get().then(x => x)`);
  const save = async () => { await js(`document.getElementById('save').click()`); await sleep(150); };
  const status = () => js(`return document.getElementById('status').textContent`);
  check('nothing is stored before Save', [(await stored()).entries.length, await status()], [23, 'Unsaved changes']);
  await save();
  check('Save confirms and switches off', [await status(), await js(`return document.getElementById('save').disabled`)], ['Saved', true]);
  check('own codeword saved, prefix and space cleaned', (await stored()).entries.at(-1), { name: 'My_Name', value: 'Test Person' });
  await focus('try'); await press('--/my' + K.ENTER);
  check('try-it box works', await val('try'), 'Test Person');
  await js(`document.getElementById('add').click()`); await press('my_name' + K.TAB); await save();
  check('Save explains the problem', await status(), 'Not saved. Fix the marked box first.');
  check('duplicate codeword is refused', (await stored()).entries.filter(e => /^my_name$/i.test(e.name)).length, 1);
  await js(`document.querySelector('.row:last-child button').click()`);
  await js(`document.querySelector('.row .value').focus()`);
  await press('Typed Name'); await s('POST', '/actions', { actions: [{ type: 'key', id: 'k', actions: [
    { type: 'keyDown', value: '\uE009' }, { type: 'keyDown', value: 's' }, { type: 'keyUp', value: 's' }, { type: 'keyUp', value: '\uE009' }] }] });
  await sleep(200);
  check('Ctrl+S saves the box being typed in', (await stored()).entries[0], { name: 'name', value: 'Typed Name' });
  check('shown storage file exists on disk', existsSync(profile + '/' + await js(`return document.getElementById('path').textContent`)), true);
  await js(`return browser.storage.local.set({ entries: arguments[0] })`, DATA);
  await go(OPT); await sleep(300); await js(`document.getElementById('add').click()`); await press('pan' + K.TAB); await js(`scrollTo(0, 9999)`); await sleep(100); await shot('settings');
  await save();

  const fresh = async () => { await go(`http://127.0.0.1:${WEB}/`); await sleep(350); };
  await fresh();

  await focus('text'); await press('--/name'); await shot('popup');
  await press(K.ENTER);
  check('Enter fills the best match', await val('text'), 'Asha Rao');
  check('Enter did not submit the form', await js(`return submits`), 0);
  check('page never saw the codeword keys', await js(`return keysSeen.filter(k => !k.includes('-'))`), []);
  await press(K.TAB);
  check('change event fired', await js(`return changes.includes('text')`), true);

  await fresh(); await focus('text'); await press('--/name' + K.DOWN + K.DOWN + K.ENTER);
  check('arrow keys pick the third', await val('text'), 'Meena Rao');
  await fresh(); await focus('text'); await press('--/name' + K.UP + K.ENTER);
  check('up wraps to the last, matches mid-word', await val('text'), 'Hari Rao');
  await fresh(); await focus('text'); await press('--/father' + K.ENTER);
  check('matches any part of a codeword', await val('text'), 'Vikram Rao');
  await fresh(); await focus('text'); await press('--/nax' + K.BACK + 'me_m' + K.TAB);
  check('Backspace edits, Tab fills', await val('text'), 'Meena Rao');
  await fresh(); await focus('text'); await press('Hi --/na' + K.ESC);
  check('Esc cancels and tidies up', await val('text'), 'Hi ');
  await fresh(); await focus('text'); await press('Hi --/usr ok');
  check('unmatched text plus space stays literal', await val('text'), 'Hi --/usr ok');
  await fresh(); await focus('text'); await press('--/address' + K.ENTER);
  check('multi-line address in one-line box', await val('text'), '12 Lake Road, Guwahati, 781039');
  await fresh(); await focus('area'); await press('To: --/address' + K.ENTER);
  check('multi-line address in text area', await val('area'), 'To: 12 Lake Road\nGuwahati\n781039');
  await fresh(); await focus('rich'); await press('Dear --/name' + K.ENTER);
  check('rich text editor', (await val('rich')).replace(/\u00a0/g, ' ').trim(), 'Dear Asha Rao');
  await fresh(); await focus('email'); await press('--/email' + K.ENTER);
  check('email field', await val('email'), 'asha@example.com');
  await fresh(); await focus('short'); await press('--/mobile' + K.ENTER);
  check('10-character mobile field', await val('short'), '9876543210');
  await fresh(); await focus('short'); await press('--/mobile_long' + K.ENTER);
  console.log('      (long number in 10-char field gives', JSON.stringify(await val('short')) + ')'); await shot('warning');
  await fresh(); await focus('digits'); await press('--/mobile' + K.ENTER);
  check('digits-only filtered field', await val('digits'), '9876543210');
  await fresh(); await focus('number'); await press('--/mobile' + K.ENTER);
  check('number field', await val('number'), '9876543210');
  await fresh(); await focus('date'); await press('--/dob' + K.ENTER);
  check('date field, day first', await val('date'), '2001-09-05');
  await fresh(); await focus('date'); await press('--/dob' + K.ENTER + '--/mobile' + K.ENTER);
  check('date field rejects a mobile number and keeps its date', await val('date'), '2001-09-05');
  await fresh(); await focus('gender'); await press('--/gender' + K.ENTER);
  check('dropdown picks Male, not Female', await val('gender'), 'M');
  check('dropdown fires change', await js(`return changes`), ['gender']);
  await fresh(); await focus('pw'); await press('--/name' + K.ENTER);
  check('password fields are left alone', await val('pw'), '--/name');

  await fresh(); await js(`document.getElementById('dlg').showModal(); document.getElementById('indialog').focus()`);
  await press('--/name' + K.ENTER);
  check('field inside a modal dialog', await val('indialog'), 'Asha Rao');
  await fresh(); await js(`document.getElementById('shadow').shadowRoot.getElementById('deep').focus()`);
  await press('--/name' + K.ENTER);
  check('field inside a web component', await js(`return document.getElementById('shadow').shadowRoot.getElementById('deep').value`), 'Asha Rao');
  await fresh(); await s('POST', '/frame', { id: 0 }); await sleep(200); await focus('inner'); await press('--/name' + K.ENTER);
  check('field inside an iframe', await val('inner'), 'Asha Rao');
  await s('POST', '/frame', { id: null });

  // clicking a row, with the real mouse
  await fresh(); await focus('text'); await press('--/name');
  const r = await js(`const r=document.getElementById('text').getBoundingClientRect(); return [r.left, r.bottom]`);
  await s('POST', '/actions', { actions: [{ type: 'pointer', id: 'm', actions: [
    { type: 'pointerMove', x: Math.round(r[0] + 40), y: Math.round(r[1] + 4 + 36 + 4 + 46 + 20) }, { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 }] }] });
  await sleep(100);
  check('mouse click picks the second row', await val('text'), 'Vikram Rao');

  await fresh();
  const stolen = await js(`const t=document.getElementById('text'); t.focus();
    for (const key of ['-','-','/','n','Enter']) t.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true}));
    t.value='--/'; t.dispatchEvent(new InputEvent('input',{bubbles:true})); return t.value`);
  check('a page cannot fake key presses to steal data', stolen, '--/');

  await go(OPT); await js(`return browser.storage.local.set({ trigger: ';;', offSites: [] })`);
  await fresh(); await focus('text'); await press(';;name' + K.ENTER);
  check('custom trigger', await val('text'), 'Asha Rao');
  await go(OPT); await js(`return browser.storage.local.set({ offSites: ['127.0.0.1'] })`);
  await fresh(); await focus('text'); await press(';;name');
  check('switched-off site is left alone', await val('text'), ';;name');
}
