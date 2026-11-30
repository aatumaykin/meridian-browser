// The Meridian extension for Pi (agent/pi_extension.ts, shipped in the binary):
// the tool summary rules, the Pi → Mission Control event mapping, the MCP
// registration. Pure node, no browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
const TS = path.join(process.env.CHROMIUM_DIR || path.join(os.homedir(), 'repos/chromium'),
    'src/chrome/browser/meridian/agent/pi_extension.ts');

async function listen() {   // a Mission Control socket for the test
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'meridian-pi-ext-'));
  const sock = path.join(dir, 's');
  const lines = [];
  const conns = new Set();
  const server = net.createServer((c) => {
    // Buffer: a 16 KiB clipped line spans TCP chunks, so only whole lines
    // (up to their LF) become entries.
    let buf = '';
    c.setEncoding('utf8').on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i);
        if (line) {
          lines.push(line);
        }
        buf = buf.slice(i + 1);
      }
    });
    conns.add(c);
    c.on('close', () => conns.delete(c));
  });
  await new Promise((r) => server.listen(sock, r));
  // close() alone would wait for the extension's live reporter connection
  // forever (the real reader cuts connections at its 64 KB cap), so the
  // helper drops the connections it owns.
  const close = () => {
    for (const c of conns) {
      c.destroy();
    }
    return new Promise((r) => server.close(r));
  };
  return {sock, dir, lines, close};
}
const fakePi = () => { const h = {}, mcp = []; return {h, mcp, api: {
  on: (e, f) => { h[e] = f; }, registerMcpServer: (n, c) => mcp.push({name: n, ...c}), unregisterMcpServer() {},
  getAllTools: () => [], setActiveTools() {}, getActiveTools: () => [], sendUserMessage() {}, appendEntry() {} }}; };
const ctx = (over = {}) => ({cwd: path.join(os.homedir(), 'proj'), model: {provider: 'zai', id: 'glm-5.4', name: 'glm-5.4'},
    sessionManager: {getSessionId: () => 'ses_1', getSessionName: () => 'chat', getSessionFile: () => '/p/ses_1.jsonl'}, ui: {}, ...over});

test('summarize: the same rules as the panel', async () => {
  const M = await import(pathToFileURL(TS).href);
  assert.equal(M.summarize('bash', {command: 'npm test'}, '/w'), '$ npm test');
  assert.equal(M.summarize('read', {path: '/w/src/a.js'}, '/w'), 'src/a.js');
  assert.equal(M.summarize('mcp__meridian__click', {selector: '#x'}, '/w'), 'meridian › click');
});
test('Pi events become Claude-shaped Mission Control records', async () => {
  const M = await import(pathToFileURL(TS).href);
  assert.deepEqual(M.claudeEvent('session_start', {reason: 'startup'}, ctx()), [{event: 'SessionStart', session_id: 'ses_1', cwd_name: 'proj', model: 'glm-5.4'}]);
  assert.deepEqual(M.claudeEvent('before_agent_start', {messageType: 'user', prompt: 'hi'}, ctx()),
      [{event: 'Status', session_id: 'ses_1', session_name: 'chat', model: 'glm-5.4', model_id: 'glm-5.4'}, {event: 'UserPromptSubmit'}]);
  assert.deepEqual(M.claudeEvent('tool_execution_start', {toolCallId: 'c', toolName: 'bash', args: {command: 'ls'}}, ctx()),
      [{event: 'PreToolUse', tool: 'bash', tool_use_id: 'c', summary: '$ ls'}]);
  assert.deepEqual(M.claudeEvent('tool_execution_end', {toolCallId: 'c', toolName: 'read', args: {path: '/w/a'}, result: {content: [{type: 'text', text: 'ENOENT: no file'}]}, isError: true}, ctx()),
      [{event: 'PostToolUseFailure', tool: 'read', tool_use_id: 'c', error: true, message: 'ENOENT: no file'}]);
  assert.deepEqual(M.claudeEvent('tool_execution_end', {toolCallId: 'c', toolName: 'read', args: {path: '/w/a'}, result: {content: [{type: 'text', text: 'ok'}]}, isError: false}, ctx()),
      [{event: 'PostToolUse', tool: 'read', tool_use_id: 'c'}]);
  assert.deepEqual(M.claudeEvent('agent_settled', {aborted: true}, ctx()), [{event: 'Stop', message: 'Stopped'}]);
  assert.deepEqual(M.claudeEvent('tool_execution_update', {}, ctx()), []);
});
test('an over-long record is clipped, not dropped: Mission Control still sees it', async () => {
  const M = await import(pathToFileURL(TS).href);
  const srv = await listen();
  const rep = M.createReporter(net, srv.sock, 't'.repeat(64));
  try {
    // A 20 KiB session_name, one of emoji (10 240 units, 40 KiB bytes), and
    // one of words: none fits the reader's 16 KiB line, the emoji one would
    // pass a UTF-16 .length check (the byte cap is the point), and the
    // spaced one checks the person's word-boundary cut.
    rep.send({event: 'Status', session_id: 'ses_1', session_name: 'n'.repeat(20 * 1024)});
    rep.send({event: 'Status', session_id: 'ses_2', session_name: '\ud83d\ude00'.repeat(10 * 1024)});
    rep.send({event: 'Status', session_id: 'ses_3', session_name: 'word '.repeat(5 * 1024)});
    rep.send({event: 'Stop', message: 'Stopped'});
    const deadline = Date.now() + 3000;
    while (srv.lines.length < 4 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 10));
    }
    assert.equal(srv.lines.length, 4, srv.lines.map((l) => l.length).join(','));
    assert.ok(srv.lines.every((l) => Buffer.byteLength(l, 'utf8') <= 16000), 'every line fits the reader');
    const [first, second, third, fourth] = srv.lines.map((l) => JSON.parse(l));
    assert.equal(first.session_id, 'ses_1', 'the id is never cut');
    assert.ok(first.session_name.length > 0 && first.session_name.length < 20 * 1024, 'the name is cut, not dropped');
    assert.equal(second.session_name.length % 2, 0, 'no torn surrogate pair');
    assert.ok(second.session_name.length > 0, 'the emoji name is cut, not dropped');
    assert.match(third.session_name, /^(word )*word$/, 'whole words only, cut on a boundary');
    assert.ok(third.session_name.length > 0, 'the word name is cut, not dropped');
    assert.deepEqual(fourth, {v: 1, token: 't'.repeat(64), kind: 'pi', event: 'Stop', message: 'Stopped'}, 'a normal record passes whole');
  } finally {
    await srv.close();
    fs.rmSync(srv.dir, {recursive: true, force: true});
  }
});
test('the extension registers the browser tools and reports to the socket; without Meridian it stays quiet', async () => {
  const M = await import(pathToFileURL(TS).href);
  const srv = await listen();
  const {api, h, mcp} = fakePi();
  process.env.MERIDIAN_MCP_COMMAND = '/Applications/Meridian.app/Contents/MacOS/Meridian';
  process.env.MERIDIAN_MCP_ARGS = JSON.stringify(['--mcp-bridge', '--user-data-dir=/u']);
  process.env.MERIDIAN_MISSION_SOCKET = srv.sock;
  process.env.MERIDIAN_MISSION_TOKEN = 't'.repeat(64);
  try {
    M.meridianExtension(api);
    assert.deepEqual(mcp, [{name: 'meridian', command: '/Applications/Meridian.app/Contents/MacOS/Meridian',
        args: ['--mcp-bridge', '--user-data-dir=/u'], exposure: 'direct', description: 'Meridian browser: tabs, pages, clicks, typing, screenshots, JavaScript.'}]);
    await h.session_start({reason: 'startup'}, ctx());
    await h.session_start({reason: 'startup'}, ctx());
    await h.tool_execution_start({toolCallId: 'c', toolName: 'mcp__meridian__list_tabs', args: {}}, ctx());
    // A settled state, not a fixed sleep (CLAUDE.md §5): wait until the
    // three records (SessionStart, SessionStart, PreToolUse) have arrived,
    // 10 ms polls up to a 3 s deadline.
    const deadline = Date.now() + 3000;
    while (srv.lines.length < 3 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 10));
    }
    assert.ok(srv.lines.length >= 3, JSON.stringify(srv.lines));
    const got = srv.lines.map((l) => JSON.parse(l));
    assert.equal(got[0].event, 'SessionStart');
    assert.ok(got.every((r) => r.v === 1 && r.token === 't'.repeat(64) && r.kind === 'pi'));
    assert.deepEqual(got.at(-1), {v: 1, token: 't'.repeat(64), kind: 'pi', event: 'PreToolUse', tool: 'mcp__meridian__list_tabs', tool_use_id: 'c', summary: 'meridian › list_tabs'});
    delete process.env.MERIDIAN_MCP_COMMAND; delete process.env.MERIDIAN_MCP_ARGS; delete process.env.MERIDIAN_MISSION_SOCKET; delete process.env.MERIDIAN_MISSION_TOKEN;
    const plain = fakePi();
    M.meridianExtension(plain.api);
    assert.deepEqual(plain.mcp, []);
  } finally {
    // Failure-safe: a failed assertion above must not leave the env set, a
    // server listening, or a temp dir behind.
    delete process.env.MERIDIAN_MCP_COMMAND; delete process.env.MERIDIAN_MCP_ARGS; delete process.env.MERIDIAN_MISSION_SOCKET; delete process.env.MERIDIAN_MISSION_TOKEN;
    await srv.close();
    fs.rmSync(srv.dir, {recursive: true, force: true});
  }
});
