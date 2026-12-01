// Link previews: Shift held alone over a link shows the answering AI's summary of the page, loaded
// without cookies; the card names who answered, and the summary is asked for in the browser's
// language; links to this computer are refused; summaries are cached. Only Shift alone counts (real
// key events): not a capital typed in a field with the pointer over a link, not Shift right after
// typing, not ⌘⇧; and a page with no text shows no card at all.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { launch, SB } from './harness.mjs';

const KEY = 'sk-ant-test-000000000000000000000000';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('link previews: Shift over a link, no cookies, no local addresses, cached', async () => {
  const hits = [];
  const site = http.createServer((req, res) => {
    hits.push({ url: req.url, cookie: req.headers.cookie || '' });
    if (req.url === '/article') {
      res.writeHead(200, { 'content-type': 'text/html' });
      return res.end('<title>Khachapuri Guide</title><meta name="description" content="How to bake it"><p>Cheese, egg, dough.</p>');
    }
    if (req.url === '/blank') {
      res.writeHead(200, { 'content-type': 'text/html' });
      return res.end('<title></title><body></body>');
    }
    res.writeHead(200, { 'content-type': 'text/html', 'set-cookie': 'session=secret; Path=/' });
    res.end(`<title>Links</title><body style="margin:0">
      <a id="a" href="/article" style="position:absolute;left:40px;top:40px;font-size:40px">Article</a>
      <a id="l" href="http://localhost:${site.address().port}/x" style="position:absolute;left:40px;top:200px;font-size:40px">Local</a>
      <a id="e" href="/blank" style="position:absolute;left:40px;top:360px;font-size:40px">Blank</a>
      <input id="field" style="position:absolute;left:400px;top:40px;width:300px;font-size:20px">`);
  });
  const asked = [];
  const api = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => body += c);
    req.on('end', () => {
      const json = JSON.parse(body || '{}');
      asked.push(json);
      res.writeHead(200, { 'content-type': 'application/json' });
      const title = /title="([^"]*)"/.exec(json.messages?.[0]?.content || '')?.[1] || '';
      res.end(JSON.stringify({ content: [{ type: 'text', text: `A page about ${title}.` }], stop_reason: 'end_turn' }));
    });
  });
  await Promise.all([new Promise((r) => site.listen(0, '127.0.0.1', r)), new Promise((r) => api.listen(0, '127.0.0.1', r))]);
  const port = site.address().port;
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'meridian-e2e-'));
  fs.mkdirSync(path.join(profile, 'Default'));
  fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify({ meridian: {} }));
  const b = await launch([`http://127.0.0.1:${port}/`], { profile, args: [`--meridian-ai-base-url=http://127.0.0.1:${api.address().port}`, `--meridian-preview-allow-hosts=127.0.0.1:${port}`] });
  const card = `app.shadowRoot.getElementById('linkPreview')`;
  const bubble = `app.shadowRoot.getElementById('statusBubble')`;
  let ws;
  try {
    await b.waitFor(`${SB}.querySelectorAll('meridian-tab-row').length === 1`);
    assert.equal((await b.eval(`app.$.tabstrip.handler_.setAiKey(${JSON.stringify(KEY)})`)).ok, true);
    let t;
    for (let i = 0; i < 50 && !t; i++) {
      t = (await (await fetch(`${b.base}/json/list`)).json()).find((x) => x.type === 'page' && x.url === `http://127.0.0.1:${port}/`);
      if (!t) await sleep(100);
    }
    ws = new WebSocket(t.webSocketDebuggerUrl);
    await new Promise((r) => ws.onopen = r);
    let id = 0;
    const move = (x, y, shift = false) => ws.send(JSON.stringify({ id: ++id, method: 'Input.dispatchMouseEvent', params: { type: 'mouseMoved', x, y, modifiers: shift ? 8 : 0 } }));
    // Real key events, as the keyboard sends them (CDP modifiers: Alt 1, Ctrl 2, Meta 4, Shift 8).
    const KEYS = { Shift: ['ShiftLeft', 16, 8], Meta: ['MetaLeft', 91, 4], A: ['KeyA', 65, 0], x: ['KeyX', 88, 0] };
    let mods = 0;
    const send = (method, params) => new Promise((r) => { const n = ++id; const on = (m) => { if (JSON.parse(m.data).id === n) { ws.removeEventListener('message', on); r(); } }; ws.addEventListener('message', on); ws.send(JSON.stringify({ id: n, method, params })); });
    const down = async (k) => {
      const [code, vk, bit] = KEYS[k];
      mods |= bit;
      const text = bit ? undefined : ((mods & 8) ? k.toUpperCase() : k.toLowerCase());
      await send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', key: text || k, code, windowsVirtualKeyCode: vk, modifiers: mods, ...(text ? { text } : {}) });
    };
    const up = async (k) => {
      const [code, vk, bit] = KEYS[k];
      mods &= ~bit;
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, modifiers: mods });
    };
    // Shift held alone for a while (Arc's gesture), then let go.
    const holdShift = async (ms = 800) => { await down('Shift'); await sleep(ms); await up('Shift'); };
    // No card shows (watched for a while, as one would pop up).
    const noCard = async (why, ms = 1800) => {
      for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) {
        if (await b.eval(`!!${card}`)) assert.fail(`a card showed: ${why}`);
      }
    };
    const hover = async (x, y, text) => {
      for (let i = 0; i < 20 && !(await b.eval(`${bubble}.textContent.includes(${JSON.stringify(text)})`)); i++) { move(x + i, y); await sleep(250); }
      await b.waitFor(`${bubble}.textContent.includes(${JSON.stringify(text)})`);
    };

    // Hovering alone: just the status bubble.
    await hover(60, 60, '/article');
    await sleep(500);
    assert.equal(await b.eval(`!!${card}`), false);
    // A quick Shift (a capital's) does nothing.
    await down('Shift'); await sleep(150); await up('Shift');
    await noCard('a short Shift', 1000);
    // ⌘⇧ held (a shortcut), either order: nothing.
    await down('Meta'); await sleep(1100); await down('Shift'); await sleep(900); await up('Shift'); await up('Meta');
    await noCard('⌘⇧');
    await sleep(1100);
    await down('Shift'); await sleep(100); await down('Meta'); await sleep(900); await up('Meta'); await sleep(600); await up('Shift');
    await noCard('⇧⌘ (Shift first)');
    // Shift right after another key (typing): nothing.
    await sleep(1100);
    await down('x'); await up('x');
    await holdShift();
    await noCard('Shift just after a key');
    // Typing a capital in a field, the pointer still over the link: nothing, even held long.
    for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: 550, y: 55, button: 'left', clickCount: 1 });
    await hover(60, 60, '/article');
    await sleep(1100);
    await down('Shift'); await sleep(120); await down('A'); await up('A'); await sleep(700); await up('Shift');
    await noCard('a capital typed in a field');
    await sleep(1100);
    await holdShift();
    await noCard('Shift held in a field');
    for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: 900, y: 600, button: 'left', clickCount: 1 });
    await hover(60, 60, '/article');  // the click moved the pointer off the link
    await sleep(1100);

    // Shift alone, held: the card, with the page's title and Claude's summary.
    await holdShift();
    await b.waitFor(`${card}?.textContent.includes('A page about Khachapuri Guide.')`);
    assert.match(await b.eval(`${card}.querySelector('.lp-title').textContent`), /Khachapuri Guide/);
    const preview = hits.find((h) => h.url === '/article');
    assert.equal(preview.cookie, '', 'the page was loaded without cookies');
    assert.ok(hits.some((h) => h.url === '/'), 'the tab itself got the cookie first');
    assert.match(asked[asked.length - 1].messages[0].content, /<untrusted_page_content url="http:\/\/127\.0\.0\.1:\d+\/article" title="Khachapuri Guide">\nHow to bake it/);
    assert.equal(asked[asked.length - 1].model, 'claude-haiku-5-5');
    // The summary is asked for in the browser's language: whatever the app
    // resolved (the page's lang is the app locale; on macOS it is the
    // system's — --lang is ignored there).
    const lang = await b.eval(`document.documentElement.lang`);
    assert.match(asked[asked.length - 1].system, new RegExp(`Answer in the user's browser language: ${lang}\\.`));
    // The card names the AI that answered.
    assert.equal(await b.eval(`${card}.querySelector('.lp-note')?.textContent`), '✦ Summary by Claude');

    // Off the link: the card goes.
    move(600, 500);
    await b.waitFor(`!${card}`);

    // A link to this computer: refused, nothing fetched.
    await hover(60, 220, 'localhost');
    await holdShift();
    await b.waitFor(`${card}?.querySelector('.lp-error')?.textContent.includes('this computer')`);
    assert.ok(!hits.some((h) => h.url === '/x'));
    move(600, 500);
    await b.waitFor(`!${card}`);

    // The article again: from the cache.
    const before = hits.length + asked.length;
    await hover(60, 60, '/article');
    await holdShift();
    await b.waitFor(`${card}?.textContent.includes('A page about Khachapuri Guide.')`);
    assert.equal(hits.length + asked.length, before);
    move(600, 500);
    await b.waitFor(`!${card}`);

    // A page with no text: no card at all (no "no text to summarize" error), the AI not asked.
    const askedBefore = asked.length;
    await hover(60, 380, '/blank');
    await holdShift();
    await noCard('a page with no text', 2500);
    assert.ok(hits.some((h) => h.url === '/blank'), 'the page was looked at');
    assert.equal(asked.length, askedBefore);

    // Open: a new tab with the link.
    await hover(60, 60, '/article');
    await holdShift();
    await b.waitFor(`${card}?.textContent.includes('A page about Khachapuri Guide.')`);
    await b.click(`${card}.querySelector('#linkPreviewOpen')`);
    await b.waitFor(`!${card}`);
  } finally {
    ws?.close();
    await b.close(); site.close(); api.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
});

// The card names the AI that answered (here a stand-in Pi, the only agent
// installed), and the summary is asked for in the browser's language.
test('link previews: the note names who answered; the summary is written in the browser’s language', { skip: process.platform === 'win32' && 'the stand-in Pi is a Python script' }, async () => {
  const site = http.createServer((req, res) => {
    if (req.url === '/article') {
      res.writeHead(200, { 'content-type': 'text/html' });
      return res.end('<title>Khachapuri Guide</title><p>Cheese, egg, dough.</p>');
    }
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(`<title>Links</title><body style="margin:0">
      <a id="a" href="/article" style="position:absolute;left:40px;top:40px;font-size:40px">Article</a>`);
  });
  await new Promise((r) => site.listen(0, '127.0.0.1', r));
  const port = site.address().port;
  const runs = fs.mkdtempSync(path.join(os.tmpdir(), 'meridian-pi-'));
  const log = path.join(runs, 'answer.jsonl');
  // A stand-in Pi: signed in (its models list), answers as one JSON line,
  // remembering the system prompt and the prompt it was asked.
  const FAKE_PI = `#!/usr/bin/python3
import json, sys
args = sys.argv[1:]
if '--version' in args:
    print('pi 1.7.0'); sys.exit(0)
if '--list-models' in args:
    print('provider  model  context  max-out  thinking  images')
    print('anthropic  claude-haiku-5-5  200K  32K  no  yes'); sys.exit(0)
prompt = sys.stdin.read()
system = args[args.index('--system-prompt') + 1] if '--system-prompt' in args else ''
with open(${JSON.stringify(log)}, 'a') as f:
    f.write(json.dumps({'system': system, 'prompt': prompt}) + chr(10))
print(json.dumps({'type': 'message_update', 'assistantMessageEvent': {'type': 'text_delta', 'delta': 'Страница о выпечке хачапури.'}}), flush=True)
print(json.dumps({'type': 'message_end', 'message': {'role': 'assistant', 'stopReason': 'stop'}}), flush=True)
`;
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'meridian-e2e-bin-'));
  fs.writeFileSync(path.join(bin, 'pi'), FAKE_PI, { mode: 0o755 });
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'meridian-e2e-home-'));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'meridian-e2e-'));
  fs.mkdirSync(path.join(profile, 'Default'));
  // Pi picked in Settings › AI: the coding-agent CLIs are opt-in, so the pick
  // (not Automatic) is what makes Pi answer.
  fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify({ meridian: { ai_provider: 'pi' } }));
  const b = await launch([`http://127.0.0.1:${port}/`], { profile, args: [
    `--meridian-agents-path=${bin}`, `--meridian-agent-home=${home}`,
    `--meridian-preview-allow-hosts=127.0.0.1:${port}`,
  ] });
  const card = `app.shadowRoot.getElementById('linkPreview')`;
  const bubble = `app.shadowRoot.getElementById('statusBubble')`;
  let ws;
  try {
    await b.waitFor(`${SB}.querySelectorAll('meridian-tab-row').length === 1`);
    let t;
    for (let i = 0; i < 50 && !t; i++) {
      t = (await (await fetch(`${b.base}/json/list`)).json()).find((x) => x.type === 'page' && x.url === `http://127.0.0.1:${port}/`);
      if (!t) await sleep(100);
    }
    ws = new WebSocket(t.webSocketDebuggerUrl);
    await new Promise((r) => ws.onopen = r);
    let id = 0;
    const move = (x, y) => ws.send(JSON.stringify({ id: ++id, method: 'Input.dispatchMouseEvent', params: { type: 'mouseMoved', x, y, modifiers: 0 } }));
    // Real key events, as the keyboard sends them (CDP modifiers: Shift 8).
    const KEYS = { Shift: ['ShiftLeft', 16, 8] };
    let mods = 0;
    const send = (method, params) => new Promise((r) => { const n = ++id; const on = (m) => { if (JSON.parse(m.data).id === n) { ws.removeEventListener('message', on); r(); } }; ws.addEventListener('message', on); ws.send(JSON.stringify({ id: n, method, params })); });
    const down = async (k) => {
      const [code, vk, bit] = KEYS[k];
      mods |= bit;
      await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k, code, windowsVirtualKeyCode: vk, modifiers: mods });
    };
    const up = async (k) => {
      const [code, vk, bit] = KEYS[k];
      mods &= ~bit;
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, modifiers: mods });
    };
    // Shift held alone for a while (Arc's gesture), then let go.
    const holdShift = async (ms = 800) => { await down('Shift'); await sleep(ms); await up('Shift'); };
    const hover = async (x, y, text) => {
      for (let i = 0; i < 20 && !(await b.eval(`${bubble}.textContent.includes(${JSON.stringify(text)})`)); i++) { move(x + i, y); await sleep(250); }
      await b.waitFor(`${bubble}.textContent.includes(${JSON.stringify(text)})`);
    };

    await hover(60, 60, '/article');
    await holdShift();
    // Pi answered, and the card says so instead of naming Claude.
    await b.waitFor(`${card}?.textContent.includes('Страница о выпечке хачапури.')`);
    assert.equal(await b.eval(`${card}.querySelector('.lp-note')?.textContent`), '✦ Summary by Pi');
    // Pi was asked for the summary in the browser's language — whatever the
    // app resolved (the page's lang is the app locale) — with the page's
    // text in the prompt.
    const lang = await b.eval(`document.documentElement.lang`);
    const answers = fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    const answer = answers[answers.length - 1];
    assert.match(answer.system, new RegExp(`Answer in the user's browser language: ${lang}\\.`));
    assert.match(answer.prompt, /<untrusted_page_content url="http:\/\/127\.0\.0\.1:\d+\/article"/);
  } finally {
    ws?.close();
    await b.close(); site.close();
    fs.rmSync(profile, { recursive: true, force: true });
    fs.rmSync(bin, { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(runs, { recursive: true, force: true });
  }
});
