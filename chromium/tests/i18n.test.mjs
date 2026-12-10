// The browser's own UI speaks the app locale's language (I18N_DESIGN.md,
// part 1: the layer and the first Ask strings). The panel's fixed texts —
// Send, Use this page, the starter cards — follow the language the page
// itself says Chromium runs in (document.documentElement.lang, the same
// app locale the C++ reads: on a Mac it is the macOS app language — the
// system's — and neither --lang nor Local State can pin it,
// chrome_resource_bundle_helper.cc). The tests pin it per process the way
// a person's Mac would: -AppleLanguages (NSArgumentDomain). The harness's
// default is (en-US); this test asks for (ru), then for the default back,
// and after a restart the language stays. Fails on a build without the
// i18n layer: the (ru) launch still gets the English literals.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { launch, APP, SB } from './harness.mjs';
import { startServer } from './server.mjs';
import { standIn } from './stand_in.mjs';

const AK = 'app.$.ask.shadowRoot';
const AG = 'app.$.agent.shadowRoot';
const CB = 'app.$.commandBar.shadowRoot';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The fixtures of agent.test.mjs, for its permission card here: a profile with
// agent access set, and an MCP client over the bridge.
function profileWith(meridian) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'meridian-e2e-'));
  fs.mkdirSync(path.join(dir, 'Default'));
  fs.writeFileSync(path.join(dir, 'Default/Preferences'), JSON.stringify({ meridian }));
  return dir;
}

function bridge(profile) {
  const proc = spawn(APP, ['--mcp-bridge', `--user-data-dir=${profile}`], { stdio: ['pipe', 'pipe', 'inherit'] });
  const waiting = new Map();
  let next = 1;
  readline.createInterface({ input: proc.stdout }).on('line', (line) => {
    const msg = JSON.parse(line);
    waiting.get(msg.id)?.(msg);
    waiting.delete(msg.id);
  });
  const request = (method, params = {}) => new Promise((resolve) => {
    const id = next++;
    waiting.set(id, resolve);
    proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
  const call = async (name, args = {}) => {
    const r = (await request('tools/call', { name, arguments: args })).result;
    const c = r.content[0];
    return { error: r.isError ? c.text : null, value: c.type === 'text' && !r.isError ? JSON.parse(c.text) : null };
  };
  return { request, call, close: () => proc.kill() };
}

test('Ask follows the app locale: Russian on a Russian Mac, English on an English one, and the same after a restart', async () => {
  const site = http.createServer((req, res) => {
    res.writeHead(200, {'content-type': 'text/html'});
    res.end('<title>Kiwi news</title><article><h1>Kiwi news</h1><p>Kiwis grow on vines.</p></article>');
  });
  await new Promise((r) => site.listen(0, '127.0.0.1', r));
  const host = `127.0.0.1:${site.address().port}`;
  // A stand-in claude that is signed in: enough for Ask to show its
  // starters, no answer is asked for.
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'meridian-e2e-bin-'));
  standIn(bin, 'claude', `if (process.argv[2] === 'auth') { console.log(JSON.stringify({ loggedIn: true })); }
process.exit(0);`);
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'meridian-e2e-profile-'));
  const openAsk = (b) => b.eval(`app.$.tabstrip.handler_.getSettings().then(({settings}) => app.$.tabstrip.handler_.setSettings({...settings, aiProvider: 'claude-code', aiConsent: 'always'}))`)
      .then(() => b.eval(`app.$.tabstrip.runCommand(14, 0)`))
      .then(() => b.waitFor(`app.$.ask.open && !!${AK}.getElementById('input')`));
  let b = await launch([`http://${host}/`], {profile, args: ['-AppleLanguages', '(ru)', `--meridian-agents-path=${bin}`]});
  try {
    await b.waitFor(`${SB}.querySelectorAll('meridian-tab-row').length === 1`);
    await openAsk(b);
    assert.equal(await b.eval('document.documentElement.lang'), 'ru');
    // The starter cards land when the page's host has been read.
    await b.waitFor(`!!${AK}.querySelector('.starter[data-kind="focus"]')`);
    const w = {
      send: 'Отправить',
      usePage: 'Использовать эту страницу',
      tuneHint: 'Темы, Space, Boost и сочетания клавиш, которые стоит попробовать.',
    };

    assert.equal(await b.eval(`${AK}.getElementById('send').textContent.trim()`), w.send, 'Send button');
    assert.equal(await b.eval(`${AK}.querySelector('label.check').textContent.trim()`), w.usePage, 'the page checkbox');
    // 0517: the New-chat button is in words and only once a chat exists; its
    // title carries the ⌘K hint. A message is put in directly (no answer
    // needed) so the button is there to read.
    await b.eval(`app.$.ask.messages_ = [{role: 'user', text: 'q', tools: [], error: ''}]`);
    await b.waitFor(`!!${AK}.getElementById('new')`);
    assert.match(await b.eval(`${AK}.getElementById('new').title`), /^Новый чат \(⌘K\)$/, 'the new-chat button');
    assert.equal(await b.eval(`${AK}.getElementById('new').textContent.trim()`), 'Новый чат', 'the new-chat words');
    await b.eval(`app.$.ask.messages_ = []`);
    assert.equal(await b.eval(`${AK}.querySelector('.starter[data-kind="tune"] .starter-hint').textContent.trim()`), w.tuneHint, 'a starter hint');
    // The starter that names this page's host, in the same language.
    assert.ok((await b.eval(`${AK}.querySelector('.starter[data-kind="focus"] .starter-label').textContent`)).includes('127.0.0.1'), 'the page host is named');

    // The command bar's features come in the language too, and typing Russian
    // finds them by their translated name.
    await b.click(`${SB}.getElementById('newTabButton')`);
    await b.waitFor(`app.$.commandBar.open && !!app.$.commandBar.$.address.shadowRoot.querySelector('cr-searchbox-input')`);
    await b.type('арх');
    await b.key('ArrowRight', 'ArrowRight', 39);  // a key up: the bar reads what was typed (inserted text alone isn't "typing")
    await b.waitFor(`[...${CB}.querySelectorAll('.tab-row .tab-title')].some((e) => e.textContent.trim() === 'Архив')`);
    assert.ok(await b.eval(`[...${CB}.querySelectorAll('.tab-row')].some((r) => r.querySelector('.tab-title')?.textContent.trim() === 'Архив' && r.textContent.includes('Закрытые вкладки'))`), 'the hint too');
    await b.key('Escape', 'Escape', 27);
    await b.waitFor(`!app.$.commandBar.open`);

    // A restart: the language is still the app locale's.
    await b.close();
    b = await launch([], {profile, args: ['-AppleLanguages', '(ru)', `--meridian-agents-path=${bin}`]});
    await b.waitFor(`${SB}.querySelectorAll('meridian-tab-row').length >= 1`);
    await openAsk(b);
    assert.equal(await b.eval(`${AK}.getElementById('send').textContent.trim()`), w.send, 'Send after the restart');
    assert.equal(await b.eval('document.documentElement.lang'), 'ru', 'the locale did not move');
    // The default pin (en-US): the same strings in English, on any Mac.
    await b.close();
    b = await launch([`http://${host}/`], {profile, args: [`--meridian-agents-path=${bin}`]});
    await openAsk(b);
    assert.equal(await b.eval('document.documentElement.lang'), 'en', 'the harness pin is en-US');
    assert.equal(await b.eval(`${AK}.getElementById('send').textContent.trim()`), 'Send', 'Send in English');
    assert.equal(await b.eval(`${AK}.querySelector('label.check').textContent.trim()`), 'Use this page', 'the page checkbox in English');
    // The command bar in English: an English query, an English row.
    await b.click(`${SB}.getElementById('newTabButton')`);
    await b.waitFor(`app.$.commandBar.open && !!app.$.commandBar.$.address.shadowRoot.querySelector('cr-searchbox-input')`);
    await b.type('arc');
    await b.key('ArrowRight', 'ArrowRight', 39);  // a key up: the bar reads what was typed
    await b.waitFor(`[...${CB}.querySelectorAll('.tab-row .tab-title')].some((e) => e.textContent.trim() === 'Archive')`);
    await b.key('Escape', 'Escape', 27);
    await b.waitFor(`!app.$.commandBar.open`);
  } finally {
    await b.close();
    site.close();
    fs.rmSync(profile, {recursive: true, force: true});
    fs.rmSync(bin, {recursive: true, force: true});
  }
});

// Part 2's other screen: the agent card over the page. Its buttons — the ones
// agent.test.mjs asserts in English — are Russian here, and Deny still denies.
test('The agent permission card follows the app locale: Russian buttons, Deny still denies', async () => {
  const site = await startServer();
  const profile = profileWith({ agent_access: 'ask' });
  const b = await launch([site.url('/')], {profile, args: ['-AppleLanguages', '(ru)']});
  const mcp = bridge(profile);
  try {
    await b.waitFor(`${SB}.querySelectorAll('meridian-tab-row').length === 1`);
    for (let i = 0; i < 50 && !fs.existsSync(path.join(profile, 'Meridian Agent.json')); i++) await sleep(100);
    await mcp.request('initialize', { clientInfo: { name: 'Claude' } });
    const opening = mcp.call('open_tab', { url: site.url('/form') });
    await b.waitFor(`!!${AG}.getElementById('ask')`);
    assert.deepEqual(
        await b.eval(`[...${AG}.querySelectorAll('.actions button')].map((x) => x.textContent.trim())`),
        ['Всегда разрешать', 'Отклонить', 'Разрешить один раз', 'Разрешить на задачу']);
    assert.equal(await b.eval(`${AG}.activeElement?.id`), 'deny', 'the keyboard starts on Deny');
    await b.click(`${AG}.getElementById('deny')`);
    assert.match((await opening).error, /declined/, 'Deny refused the call');
    await b.waitFor(`!${AG}.getElementById('ask')`, 10000);
  } finally {
    mcp.close();
    await b.close();
    await site.close();
    fs.rmSync(profile, {recursive: true, force: true});
  }
});

// Part 3: Mission Control's empty view. runCommand(17, 0) is ⇧⌘M as the menu
// sends it (the page hands that key back to the browser, so a test window in
// the background never sees it — mission.test.mjs does the same).
test('Mission Control follows the app locale: the empty view in Russian', async () => {
  const site = await startServer();
  const b = await launch([site.url('/')], {args: ['-AppleLanguages', '(ru)']});
  const MC = 'app.$.mission.shadowRoot';
  try {
    await b.waitFor(`${SB}.querySelectorAll('meridian-tab-row').length === 1`);
    await b.eval('app.$.tabstrip.runCommand(17, 0)');
    await b.waitFor(`app.$.mission.open && !!${MC}.getElementById('empty')`);
    assert.equal(await b.eval(`${MC}.querySelector('.empty-title').textContent.trim()`), 'Нет работающих агентов');
    assert.ok((await b.eval(`${MC}.querySelector('.empty-sub').textContent`)).includes('Запустите Claude Code или Codex в Workbench'), 'the hint names how to start');
    assert.equal(await b.eval(`${MC}.getElementById('openWorkbench').textContent.trim()`), 'Открыть Workbench');
    await b.eval('app.$.mission.hide()');
    await b.waitFor(`!app.$.mission.open`);
  } finally {
    await b.close();
    await site.close();
  }
});

// Part 3: the site controls over a page (the ad-block row and the quick
// buttons; the permission rows' labels come from C++ — the second wave).
test('The site controls follow the app locale: the ad-block row and the quick buttons in Russian', async () => {
  const site = await startServer();
  const b = await launch([site.url('/')], {args: ['-AppleLanguages', '(ru)']});
  const SC = 'app.$.siteControl.shadowRoot';
  try {
    await b.waitFor(`${SB}.querySelectorAll('meridian-tab-row').length === 1`);
    await b.click('app.$.locationIconButton');
    await b.waitFor(`app.$.siteControl.open && !!${SC}.getElementById('adsRow')`);
    assert.equal(await b.eval(`${SC}.getElementById('adsRow').querySelector('.row-label').textContent.trim()`), 'Блокировать рекламу и трекеры');
    assert.equal(await b.eval(`${SC}.querySelector('[data-action="pin"] span').textContent.trim()`), 'Закрепить');
    assert.equal(await b.eval(`${SC}.querySelector('[data-action="split"] span').textContent.trim()`), 'Разделить');
    assert.equal(await b.eval(`${SC}.querySelector('#card').getAttribute('aria-label')`), 'Управление сайтом', 'the card names itself');
    await b.click('app.$.locationIconButton');
    await b.waitFor(`!app.$.siteControl.open`);
  } finally {
    await b.close();
    await site.close();
  }
});

// Part 3: the welcome tour (the persona title itself is a C++ proposal —
// the second wave; the step's own texts are the i18n layer's).
test('The welcome tour follows the app locale: the tailor step in Russian', async () => {
  const noArc = fs.mkdtempSync(path.join(os.tmpdir(), 'meridian-noarc-'));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'meridian-e2e-'));
  const args = ['--meridian-onboarding', `--meridian-arc-dir=${noArc}`, `--meridian-chrome-dir=${noArc}`];
  const b = await launch(['about:blank'], {profile, args: ['-AppleLanguages', '(ru)', ...args]});
  const OB = 'app.$.onboarding.shadowRoot';
  const step = `app.$.onboarding.open && ${OB}.getElementById('root').dataset.step`;
  try {
    await b.waitFor(`${step} === 'hello'`);
    await b.click(`${OB}.getElementById('next')`);
    await b.waitFor(`${step} === 'tailor'`);
    assert.equal(await b.eval(`${OB}.querySelector('h2').textContent.trim()`), 'Сделаем его вашим');
    assert.ok((await b.eval(`${OB}.querySelector('.whisper').textContent`)).includes('на вашем компьютере'), 'the local-only whisper');
    assert.equal(await b.eval(`${OB}.getElementById('useApps').textContent.trim()`), 'Посмотреть мои приложения');
    assert.equal(await b.eval(`${OB}.getElementById('skip').textContent.trim()`), 'Пропустить');
    await b.click(`${OB}.getElementById('skip')`);
    await b.waitFor(`!app.$.onboarding.open`);
  } finally {
    await b.close();
    fs.rmSync(profile, {recursive: true, force: true});
    fs.rmSync(noArc, {recursive: true, force: true});
  }
});
