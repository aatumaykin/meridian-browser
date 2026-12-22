// Pi as the Ask panel's agent over Pi's RPC mode: one conversation and one process per profile,
// the browser tools through the extension Meridian starts it with, a live Mission Control node, and
// a session the person can continue. The stand-in Pi (pi_stand_in.mjs) speaks the record protocol
// from Pi's docs (rpc.md, rpc-commands.md) — commands on stdin, events and responses on stdout —
// and loads the same extension file the browser passes with `-e`, so the boundary the test crosses
// is the real one: AppKit → the browser process → the Pi process → its extension.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { launch, SB, APP } from './harness.mjs';
import { rpcPi } from './pi_stand_in.mjs';

const AK = 'app.$.ask.shadowRoot';
const AC = 'app.$.aiConsent.shadowRoot';
const AN = 'app.$.agent.shadowRoot';
const H = 'app.$.tabstrip.handler_';
const CH = 'app.$.chat.shadowRoot';
const CHAT = 15;  // ⌥⌘J: the Chat view, as chat.test.mjs opens it.
const state = (b) => b.eval(`${H}.getMissionState().then(({snapshotJson}) => JSON.parse(snapshotJson))`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Polls a test-side getter until `ok`, 200 ms apart.
const until = async (get, ok, timeout = 15000) => {
  const end = Date.now() + timeout;
  while (Date.now() < end) { const v = await get(); if (ok(v)) return v; await sleep(200); }
  throw new Error('timed out');
};
const read = (log, name) => fs.readFileSync(path.join(log, name), 'utf8');
const argsOf = (log, n) => read(log, `${n}.args`).split('\n');
const at = (args, flag) => args[args.indexOf(flag) + 1];


test('Pi in Ask: one process per profile, with the browser tools and a Mission Control node', async () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'meridian-e2e-bin-'));
  const log = path.join(bin, 'log');
  fs.mkdirSync(log);
  rpcPi(bin, log);
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'meridian-e2e-home-'));
  const piDir = path.join(home, 'pi');
  fs.mkdirSync(piDir);
  fs.writeFileSync(path.join(piDir, 'settings.json'), '{}');
  let b = await launch(['about:blank'], { args: [`--meridian-agents-path=${bin}`, `--meridian-accounts-home=${home}`,
      `--meridian-agent-home=${home}`, `--meridian-test-login-env=PI_CODING_AGENT_DIR=${piDir}`, '--meridian-no-notify'] });
  try {
    await b.waitFor(`${SB}.querySelectorAll('meridian-tab-row').length === 1`);
    assert.deepEqual(await b.eval(`${H}.piSessionOpen(false).then(({ok, error}) => [ok, error])`), [true, '']);
    await until(() => fs.existsSync(path.join(log, '1.stdin')), (v) => v);
    const args = argsOf(log, 1);
    assert.equal(at(args, '--mode'), 'rpc');
    assert.ok(fs.existsSync(at(args, '-e')) && fs.statSync(at(args, '-e')).mode % 0o1000 === 0o600);
    assert.match(fs.readFileSync(at(args, '-e'), 'utf8'), /registerMcpServer\('meridian'/);
    assert.ok(args.includes('--session-id') && !args.includes('--session'), 'the first start creates the conversation');
    assert.ok(at(args, '--session-dir').endsWith(`/Pi Chats/${at(args, '--session-id')}/sessions`));
    assert.ok(args.includes('--append-system-prompt'));
    assert.ok(!args.some((a) => a.startsWith('--no-') || a === '-ne' || a === 'builtin:mcp'), 'everything the person\'s Pi loads stays on');
    const env = JSON.parse(read(log, '1.env'));
    assert.equal(env.MERIDIAN_MCP_COMMAND, APP);
    // The profile path with the temp symlink resolved, as the browser writes it.
    const profileDir = fs.realpathSync(b.profile);
    assert.deepEqual(JSON.parse(env.MERIDIAN_MCP_ARGS), ['--mcp-bridge', `--user-data-dir=${profileDir}`]);
    assert.match(env.MERIDIAN_MISSION_TOKEN, /^[0-9a-f]{64}$/);
    assert.ok(env.MERIDIAN_MISSION_SOCKET);
    assert.equal(env.PI_CODING_AGENT_DIR, piDir);
    // The extension registers the browser tools once the process is up (the import is async).
    await until(() => fs.existsSync(path.join(log, 'mcp.json')), (v) => v);
    assert.deepEqual(JSON.parse(read(log, 'mcp.json')), [{name: 'meridian', command: APP,
        args: ['--mcp-bridge', `--user-data-dir=${profileDir}`], exposure: 'direct',
        description: 'Meridian browser: tabs, pages, clicks, typing, screenshots, JavaScript.'}]);
    assert.match(read(log, '1.stdin'), /"type":"get_state"/, 'the browser asks for the state itself');
    // Mission Control: a Pi node, live.
    const node = (await state(b)).nodes.find((n) => n.source === 'pi');
    assert.ok(node, 'a Pi node');
    assert.equal(node.label, 'Pi');
    assert.equal(node.kind, 'session');
    // Open again: the same process.
    await b.eval(`${H}.piSessionOpen(false)`);
    await sleep(700);
    assert.ok(!fs.existsSync(path.join(log, '2.args')));
    // A command from the page reaches Pi.
    await b.eval(`${H}.piSessionSend(${JSON.stringify(JSON.stringify({id: 'x1', type: 'get_available_models'}))})`);
    await until(() => read(log, '1.stdin').includes('"get_available_models"'), (v) => v);
    assert.equal((await b.eval(`${H}.getAiStatus().then(({provider}) => provider)`)), 'pi');
  } finally {
    await b.close();
    fs.rmSync(bin, { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
  }
});

// Two spaces of one profile can run Pi as different accounts (Settings › AI, or a space's menu).
// When both ask while one start or restart is in flight, the waiting Open()s must not all be
// answered with the one result: each asker is served on its own account — a stop and restart per
// account — and the account left running is the last asker's, the space the person is in.
// MERIDIAN_TEST_PI_LINGER (read by the stand-in from its environment) keeps a stopped process
// alive 1.5 s, so the second ask lands while the first restart's stop is still in flight: the
// race, every run, not just when the machine is slow. The starts are told apart by the account
// in their .env, never by their number: a process stopped mid-boot (the middle one, Personal's)
// leaves no files, and the start after it reuses its number.
test('Pi in Ask: two spaces asking at once are each served on their own account', async () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'meridian-e2e-bin-'));
  const log = path.join(bin, 'log');
  fs.mkdirSync(log);
  rpcPi(bin, log);
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'meridian-e2e-home-'));
  const piDir = path.join(home, 'pi');
  const personalDir = path.join(home, 'pi-personal');
  const workDir = path.join(home, 'pi-work');
  for (const dir of [piDir, personalDir, workDir]) {
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'settings.json'), '{}');
  }
  // Personal and Work, as the person would add them in Settings; a seeded pref is that same
  // list (ai_accounts.test.mjs adds one through the UI).
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'meridian-e2e-'));
  fs.mkdirSync(path.join(profile, 'Default'));
  fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify({
    meridian: {ai_accounts: {pi: [{dir: personalDir, label: 'Personal'}, {dir: workDir, label: 'Work'}]}},
  }));
  const b = await launch(['about:blank'], { profile, args: [`--meridian-agents-path=${bin}`, `--meridian-accounts-home=${home}`,
      `--meridian-agent-home=${home}`,
      `--meridian-test-login-env=PI_CODING_AGENT_DIR=${piDir};MERIDIAN_TEST_PI_LINGER=1500`,
      '--meridian-no-notify'] });
  try {
    await b.waitFor(`${SB}.querySelectorAll('meridian-tab-row').length === 1`);
    const piAccounts = async () => JSON.parse((await b.eval(`${H}.getAiAccounts()`)).json)
        .vendors.find((v) => v.id === 'pi').accounts;
    // The default account's label is the upstream design (a brand plus the
    // folder name, like "Claude (~/.claude)"), not the person's old "Pi".
    assert.deepEqual((await piAccounts()).map((a) => a.label), ['Pi (pi)', 'Personal', 'Work']);
    const idOf = async (label) => (await piAccounts()).find((a) => a.label === label).id;
    const { spaceId: personal } = await b.eval(`${H}.createSpace('Personal', '', '', '')`);
    const { spaceId: work } = await b.eval(`${H}.createSpace('Work', '', '', '')`);
    await b.eval(`${H}.setSpaceAiAccount(${JSON.stringify(personal)}, 'pi', ${JSON.stringify(await idOf('Personal'))})`);
    await b.eval(`${H}.setSpaceAiAccount(${JSON.stringify(work)}, 'pi', ${JSON.stringify(await idOf('Work'))})`);
    // The first space's ask: the process runs the default account.
    assert.deepEqual(await b.eval(`${H}.piSessionOpen(false).then(({ok, error}) => [ok, error])`), [true, '']);
    await until(() => fs.existsSync(path.join(log, '1.env')), (v) => v);
    assert.equal(JSON.parse(read(log, '1.env')).PI_CODING_AGENT_DIR, piDir);
    // Personal asks, and Work asks again before Personal's restart is through. The state waits
    // are the person's order of things (ai_accounts.test.mjs): the space must be the active one
    // before its ask, not just sent.
    await b.eval(`${H}.activateSpace(${JSON.stringify(personal)})`);
    await b.waitFor(`${H}.getState().then((r) => r.state.activeSpaceId === ${JSON.stringify(personal)})`);
    const personalAsk = b.eval(`${H}.piSessionOpen(false).then(({ok, error}) => [ok, error])`);
    await b.eval(`${H}.activateSpace(${JSON.stringify(work)})`);
    await b.waitFor(`${H}.getState().then((r) => r.state.activeSpaceId === ${JSON.stringify(work)})`);
    const workAsk = b.eval(`${H}.piSessionOpen(false).then(({ok, error}) => [ok, error])`);
    assert.deepEqual(await personalAsk, [true, ''], 'Personal was served, not answered with Work\'s result');
    assert.deepEqual(await workAsk, [true, ''], 'Work was served on its own account');
    // The last asker's account is the one left running. (The starts are keyed by account, not
    // number: the middle start may leave no files — see the comment above the test.)
    const starts = () => fs.readdirSync(log).filter((f) => /^\d+\.env$/.test(f)).map((f) => f.replace(/\.env$/, ''));
    const envOf = (n) => JSON.parse(read(log, n + '.env')).PI_CODING_AGENT_DIR;
    const workStart = await until(() => starts().find((n) => envOf(n) === workDir), (v) => v);
    // A command reaches it — and only it: Work's process is the live one.
    await b.eval(`${H}.piSessionSend(${JSON.stringify(JSON.stringify({id: 'x2', type: 'get_available_models'}))})`);
    await until(() => read(log, workStart + '.stdin').includes('"get_available_models"'), (v) => v);
    for (const n of starts()) {
      if (n !== workStart) assert.ok(!read(log, n + '.stdin').includes('"get_available_models"'), `start ${n} is not the live one`);
    }
  } finally {
    await b.close();
    fs.rmSync(bin, { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(profile, { recursive: true, force: true });
  }
});

// The Chat view (⌥⌘J) stays on the text path while Pi answers Ask (design §2.4: its saved
// conversations have no "folder + session" model yet — a follow-up). A chat-* session must not
// fall into the Pi gate: its answer comes as AiChat events from `pi --mode json`, never from an
// RPC process whose events the Chat view can't see.
test('Pi in Ask: the Chat view stays on the text path', async () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'meridian-e2e-bin-'));
  const log = path.join(bin, 'log');
  fs.mkdirSync(log);
  rpcPi(bin, log);
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'meridian-e2e-home-'));
  const piDir = path.join(home, 'pi');
  fs.mkdirSync(piDir);
  fs.writeFileSync(path.join(piDir, 'settings.json'), '{}');
  let b = await launch(['about:blank'], { args: [`--meridian-agents-path=${bin}`, `--meridian-accounts-home=${home}`,
      `--meridian-agent-home=${home}`, `--meridian-test-login-env=PI_CODING_AGENT_DIR=${piDir}`, '--meridian-no-notify'] });
  try {
    await b.waitFor(`${SB}.querySelectorAll('meridian-tab-row').length === 1`);
    // "Other agents" on: with Pi the only one installed, it answers on its own.
    await b.eval(`${H}.getSettings().then(({settings}) => ${H}.setSettings({...settings, aiOtherAgents: true}))`);
    // The Chat view, as chat.test.mjs opens it, with Pi answering. The Chat view
    // only shows who answers once its opening Promise.all lands, so wait for that.
    await b.eval(`app.$.tabstrip.runCommand(${CHAT}, 0)`);
    await b.waitFor(`app.$.chat.shown && !!${CH}.getElementById('who')`);
    assert.equal(await b.eval(`${CH}.getElementById('who').textContent`), 'Pi');
    await b.eval(`(() => { const i = ${CH}.getElementById('input'); i.value = 'hello from the chat view'; ${CH}.getElementById('send').click(); })()`);
    // The answer renders in the Chat view — the text from the json mode's text_delta.
    const answer = `[...${CH}.querySelectorAll('.msg.assistant .answer')].pop()?.textContent || ''`;
    await b.waitFor(`(${answer}).includes('Pi (default) heard: hello from the chat view')`);
    await b.waitFor(`!!${CH}.getElementById('send')`, 5000, 'the turn ended');
    // One text-path run: json mode with the tools off, the prompt on stdin.
    const args = argsOf(log, 1);
    assert.deepEqual(args.slice(0, 2), ['--mode', 'json']);
    for (const flag of ['--no-tools', '--no-extensions', '--no-mcp', '--no-skills', '--no-session']) assert.ok(args.includes(flag), flag);
    assert.match(read(log, '1.stdin'), /hello from the chat view$/);
    // And no RPC process for it.
    for (const run of fs.readdirSync(log).filter((f) => /^\d+\.args$/.test(f))) {
      assert.ok(!argsOf(log, run.replace(/\.args$/, '')).includes('rpc'), `${run} started an RPC process`);
    }
  } finally {
    await b.close();
    fs.rmSync(bin, { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
  }
});

// The Ask panel as a real Pi session (task 6): the panel's messages, tools, questions and model
// come from the RPC process the browser keeps for the profile, not from a one-shot `pi --mode
// json`. Shared opening: the RPC stand-in, a fixture Pi dir, Pi picked in Settings, and the panel
// open. `keep` keeps the profile dir (restart tests); the caller's finally closes the browser and
// removes bin, home and, when kept, the profile.
const askSession = async ({ keep = false, urls = ['about:blank'], args = [] } = {}) => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'meridian-e2e-bin-'));
  const log = path.join(bin, 'log');
  fs.mkdirSync(log);
  rpcPi(bin, log);
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'meridian-e2e-home-'));
  const piDir = path.join(home, 'pi');
  fs.mkdirSync(piDir);
  fs.writeFileSync(path.join(piDir, 'settings.json'), '{}');
  const all = [...args, `--meridian-agents-path=${bin}`, `--meridian-accounts-home=${home}`,
      `--meridian-agent-home=${home}`, `--meridian-test-login-env=PI_CODING_AGENT_DIR=${piDir}`,
      '--meridian-test-ai-consent', '--meridian-no-notify'];
  const profile = keep ? fs.mkdtempSync(path.join(os.tmpdir(), 'meridian-e2e-')) : undefined;
  const b = await launch(urls, { profile, args: all });
  await b.waitFor(`${SB}.querySelectorAll('meridian-tab-row').length === 1`);
  await b.eval(`${H}.getSettings().then(({settings}) => ${H}.setSettings({...settings, aiProvider: 'pi'}))`);
  await b.eval(`app.$.ask.toggle()`);
  // The first Pi session brings the one-time "Meridian will let you know"
  // toast, which sits over the panel's header; let it go before a test
  // clicks up there.
  await b.waitFor(`!!app.shadowRoot.getElementById('missionToast')`, 5000);
  await b.waitFor(`!app.shadowRoot.getElementById('missionToast')`, 6000);
  return { b, log, profile, args: all, bin, home };
};
const send = (b, text) =>
  b.eval(`(() => { const i = ${AK}.getElementById('input'); i.value = ${JSON.stringify(text)}; ${AK}.getElementById('send').click(); return true; })()`);
// The "this goes to Pi" sheet opens only once a message is on its way — the consent click comes
// after the first send, not before it.
const consent = (b) => b.click(`${AC}.getElementById('send')`);
const lastAnswer = `[...${AK}.querySelectorAll('.msg.assistant')].pop()?.textContent`;
const toolsOf = `[...${AK}.querySelectorAll('.msg.assistant .tools')].pop()?.textContent`;

test('Pi in Ask: streaming text, a tool card, the question answered over the page', async () => {
  const srv = http.createServer((q, s) => {
    s.writeHead(200, { 'content-type': 'text/html' });
    s.end('<title>Page</title>the page body word');
  });
  await new Promise((r) => srv.listen(0, r));
  const page = `http://127.0.0.1:${srv.address().port}/`;
  const { b, log, bin, home } = await askSession({ urls: [page] });
  try {
    await b.click(`${AK}.getElementById('withPage')`);   // off: no page with this one
    await send(b, 'what tabs are open?');
    await consent(b);
    await b.waitFor(`${lastAnswer}?.includes('Pi (glm-5.4) heard: what tabs are open?')`, 15000);
    assert.match(await b.eval(toolsOf), /meridian › list_tabs/);
    assert.equal(await b.eval(`${AK}.getElementById('send') !== null`), true, 'idle again');
    assert.equal(await b.eval(`${AK}.querySelector('#requestCard') === null`), true, 'no question pending');
    assert.ok(!read(log, '1.stdin').includes('current_page'), 'no page with it off');
    // The page goes with the next message; the panel shows the question only.
    await b.click(`${AK}.getElementById('withPage')`);   // on
    await send(b, 'summarise this');
    // C++ escapes "<" in the JSON it writes to the pipe.
    await until(() => /current_page url=/.test(read(log, '1.stdin')), (v) => v, 15000);
    assert.ok(read(log, '1.stdin').includes('the page body word'));
    assert.equal(await b.eval(`[...${AK}.querySelectorAll('.msg.user .bubble')].pop().textContent`), 'summarise this');
    assert.equal((await state(b)).nodes.find((n) => n.source === 'pi').status, 'idle');
  } finally {
    await b.close();
    srv.closeAllConnections();
    srv.close();
    fs.rmSync(bin, { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('Pi in Ask: a restart opens onto the start screen, a new session', async () => {
  let { b, log, profile, args, bin, home } = await askSession({ keep: true });
  try {
    await send(b, 'remember this');
    await consent(b);
    await b.waitFor(`${lastAnswer}?.includes('remember this')`, 15000);
    const first = at(argsOf(log, 1), '--session-id');
    await b.quit();
    b = await launch(['about:blank'], { profile, args });
    await b.waitFor(`${SB}.querySelectorAll('meridian-tab-row').length >= 1`);
    await b.eval(`app.$.ask.toggle()`);
    // A launch starts a new chat: the start screen, not the conversation a
    // restart could bring back. The ask for the records has to land first,
    // and then the panel has to stay empty — the settled state, not a blank
    // moment before the old chat streams in.
    await until(() => fs.existsSync(path.join(log, '2.stdin')) &&
        read(log, '2.stdin').includes('"get_messages"'), (v) => v);
    await until(async () => {
      if ((await b.eval(`${AK}.querySelectorAll('.msg.user').length`)) !== 0) return false;
      await sleep(500);
      return (await b.eval(`${AK}.querySelectorAll('.msg.user').length`)) === 0;
    }, (v) => v);
    const args2 = argsOf(log, 2);
    assert.ok(args2.includes('--session-id') && !args2.includes('--session'),
        'a new conversation, not a resume of the one before the restart');
    assert.notEqual(at(args2, '--session-id'), first);
    // The new conversation answers; the old one is not in it.
    await send(b, 'fresh start');
    // The run's send consent went with the browser that quit: the sheet opens
    // again on the first send of this one.
    await consent(b);
    await b.waitFor(`${lastAnswer}?.includes('fresh start')`, 15000);
    assert.equal(await b.eval(`${AK}.querySelectorAll('.msg.user').length`), 1);
  } finally {
    await b.close();
    fs.rmSync(bin, { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(profile, { recursive: true, force: true });
  }
});

test('Pi in Ask: New chat starts a fresh Pi session', async () => {
  const { b, log, bin, home } = await askSession();
  try {
    await send(b, 'one');
    await consent(b);
    await b.waitFor(`${lastAnswer}?.includes('one')`, 15000);
    await b.click(`${AK}.getElementById('new')`);
    await b.waitFor(`!${AK}.querySelector('.msg.user')`);
    // The clear and the new_session go out together; the stand-in's log
    // lags a moment behind (ask_new_chat polls for the same command).
    await until(() => read(log, '1.stdin'), (s) => /"type":"new_session"/.test(s));
    assert.match(read(log, '1.stdin'), /"type":"new_session"/);
    await send(b, 'two');
    await b.waitFor(`${lastAnswer}?.includes('two')`, 15000);
  } finally {
    await b.close();
    fs.rmSync(bin, { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('Pi in Ask: the conversation is the profile\u2019s — another tab leaves the panel alone', async () => {
  const { b, log, bin, home } = await askSession();
  try {
    await send(b, 'one');
    await consent(b);
    await b.waitFor(`${lastAnswer}?.includes('one')`, 15000);
    // Another tab: the panel and its conversation stay exactly as they are
    // (a text chat steps aside with its tab; Pi's does not).
    const first = (await b.eval(`[...app.$.tabstrip.tabs_.values()].map(t => t.id)`))[0];
    await b.eval(`app.$.tabstrip.openUrl('about:blank')`);
    await b.waitFor(`${SB}.querySelectorAll('meridian-tab-row').length === 2`);
    assert.equal(await b.eval(`app.$.ask.open`), true, 'the panel stays open on another tab');
    assert.equal(await b.eval(`${AK}.querySelectorAll('.msg.user').length`), 1, 'the conversation stays');
    // Back to the first tab: still the same conversation, still open.
    await b.eval(`app.$.tabstrip.activateTab(${JSON.stringify(first)})`);
    await b.waitFor(`[...app.$.tabstrip.tabs_.values()].find(t => t.isActive)?.id === ${JSON.stringify(first)}`);
    assert.equal(await b.eval(`app.$.ask.open`), true);
    assert.equal(await b.eval(`${AK}.querySelectorAll('.msg.user').length`), 1);
    // And it goes on: the next question joins the same conversation.
    await send(b, 'two');
    await b.waitFor(`${lastAnswer}?.includes('two')`, 15000);
    assert.equal(await b.eval(`${AK}.querySelectorAll('.msg.user').length`), 2, 'one conversation, both questions');
  } finally {
    await b.close();
    fs.rmSync(bin, { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('Pi in Ask: a question from an extension is a card in the panel, answered back; closed panel keeps it', async () => {
  const { b, log, bin, home } = await askSession();
  try {
    fs.writeFileSync(path.join(log, 'ask-on-prompt'), '1');
    fs.writeFileSync(path.join(log, 'ask-id'), JSON.stringify('u-7'));
    await send(b, 'go on');
    await consent(b);
    await b.waitFor(`!!${AK}.getElementById('requestCard')`, 15000);
    assert.equal(await b.eval(`${AK}.querySelector('.request-title').textContent`), 'Delete the draft?');
    await until(() => state(b), (s) => s.nodes.find((n) => n.source === 'pi')?.status === 'waiting', 15000);
    // Close the panel: the question stays.
    await b.eval(`app.$.ask.toggle()`); await sleep(500); await b.eval(`app.$.ask.toggle()`);
    assert.ok(await b.eval(`!!${AK}.getElementById('requestCard')`));
    await b.eval(`(() => { ${AK}.getElementById('requestSelect').value = 'Keep'; return true; })()`);
    await b.click(`${AK}.getElementById('requestOk')`);
    await until(() => read(log, '1.stdin').includes('"extension_ui_response"'), (v) => v, 15000);
    assert.match(read(log, '1.stdin'), /"value":"Keep"/);
    await b.waitFor(`${AK}.getElementById('requestCard') === null`);
    await b.waitFor(`${lastAnswer}?.includes('go on')`, 15000);
  } finally {
    await b.close();
    fs.rmSync(bin, { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
  }
});

// The request card's other three shapes, answered exactly as Pi's docs/rpc-extension-ui.md spell
// them: input and editor send {value} with what the panel holds, confirm sends {confirmed: true},
// and Cancel sends {cancelled: true} — the docs' dismissal for any dialog.
test('Pi in Ask: the input, editor and confirm cards answer as Pi\'s docs say; Cancel cancels', async () => {
  const { b, log, bin, home } = await askSession();
  try {
    // The last extension_ui_response the stand-in logged, parsed.
    const uiResponse = () => read(log, '1.stdin').split('\n')
        .filter((l) => l.includes('"extension_ui_response"')).map((l) => JSON.parse(l)).at(-1);
    const asks = (shape, id) => {
      fs.writeFileSync(path.join(log, 'ask-on-prompt'), shape);
      fs.writeFileSync(path.join(log, 'ask-id'), id);
    };
    // input: the typed text, as {value}.
    asks('input', 'u-8');
    await send(b, 'one');
    await consent(b);
    await b.waitFor(`!!${AK}.getElementById('requestCard')`, 15000);
    assert.equal(await b.eval(`${AK}.querySelector('.request-title').textContent`), 'Name the draft');
    assert.equal(await b.eval(`${AK}.getElementById('requestInput').placeholder`), 'type a name');
    await b.eval(`(() => { ${AK}.getElementById('requestInput').value = 'draft 2'; return true; })()`);
    await b.click(`${AK}.getElementById('requestOk')`);
    assert.deepEqual(await until(uiResponse, (r) => r && r.id === 'u-8'),
        {type: 'extension_ui_response', id: 'u-8', value: 'draft 2'});
    await b.waitFor(`${AK}.getElementById('requestCard') === null`);
    await b.waitFor(`${lastAnswer}?.includes('one')`, 15000);
    await b.waitFor(`${AK}.getElementById('send') !== null`);
    // editor: the prefill in the box, the edited text back, as {value}.
    asks('editor', 'u-9');
    await send(b, 'two');
    await b.waitFor(`!!${AK}.getElementById('requestCard')`, 15000);
    assert.equal(await b.eval(`${AK}.querySelector('.request-title').textContent`), 'Edit the draft');
    assert.equal(await b.eval(`${AK}.getElementById('requestEditor').value`), 'Line 1\nLine 2');
    await b.eval(`(() => { ${AK}.getElementById('requestEditor').value = 'Line 1\\nLine 2\\nLine 3'; return true; })()`);
    await b.click(`${AK}.getElementById('requestOk')`);
    assert.deepEqual(await until(uiResponse, (r) => r && r.id === 'u-9'),
        {type: 'extension_ui_response', id: 'u-9', value: 'Line 1\nLine 2\nLine 3'});
    await b.waitFor(`${AK}.getElementById('requestCard') === null`);
    await b.waitFor(`${lastAnswer}?.includes('two')`, 15000);
    await b.waitFor(`${AK}.getElementById('send') !== null`);
    // confirm: no control, just the message; OK answers {confirmed: true}.
    asks('confirm', 'u-10');
    await send(b, 'three');
    await b.waitFor(`!!${AK}.getElementById('requestCard')`, 15000);
    assert.equal(await b.eval(`${AK}.querySelector('.request-message').textContent`), 'All messages will be lost.');
    assert.equal(await b.eval(`${AK}.querySelector('#requestSelect, #requestInput, #requestEditor') === null`), true, 'no control');
    await b.click(`${AK}.getElementById('requestOk')`);
    assert.deepEqual(await until(uiResponse, (r) => r && r.id === 'u-10'),
        {type: 'extension_ui_response', id: 'u-10', confirmed: true});
    await b.waitFor(`${lastAnswer}?.includes('three')`, 15000);
    await b.waitFor(`${AK}.getElementById('send') !== null`);
    // Cancel dismisses any dialog, the docs' {cancelled: true}.
    asks('confirm', 'u-11');
    await send(b, 'four');
    await b.waitFor(`!!${AK}.getElementById('requestCard')`, 15000);
    await b.click(`${AK}.getElementById('requestCancel')`);
    assert.deepEqual(await until(uiResponse, (r) => r && r.id === 'u-11'),
        {type: 'extension_ui_response', id: 'u-11', cancelled: true});
    await b.waitFor(`${AK}.getElementById('requestCard') === null`);
    await b.waitFor(`${lastAnswer}?.includes('four')`, 15000);
  } finally {
    await b.close();
    fs.rmSync(bin, { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('Pi in Ask: Pi that dies mid-answer is said, and the next message brings it back on the same session', async () => {
  const { b, log, bin, home } = await askSession();
  try {
    fs.writeFileSync(path.join(log, 'exit-on-prompt'), '1');   // die mid-answer, like a crashed Pi
    await send(b, 'hello');
    await consent(b);
    await b.waitFor(`${AK}.querySelector('.msg.assistant:last-child .error')?.textContent.includes('Pi stopped (code 3)')`, 15000);
    assert.equal(await b.eval(`${AK}.getElementById('send') !== null`), true, 'idle again');
    await send(b, 'hello again');
    await b.waitFor(`${lastAnswer}?.includes('Pi (glm-5.4) heard: hello again')`, 15000);
    const args = argsOf(log, 2);
    assert.ok(args.includes('--session') && at(args, '--session') === at(argsOf(log, 1), '--session-id'));
  } finally {
    await b.close();
    fs.rmSync(bin, { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('Pi in Ask: Stop aborts the turn; a prompt refused while streaming is shown, not hung on', async () => {
  const { b, log, bin, home } = await askSession();
  try {
    // The stream that never settles, in place before the first message: the turn is still going
    // when Stop is pressed.
    fs.writeFileSync(path.join(log, 'stream-forever'), '1');
    await send(b, 'first');
    await consent(b);
    await b.click(`${AK}.getElementById('stop')`);
    await until(() => read(log, '1.stdin').includes('"type":"abort"'), (v) => v, 15000);
    await b.waitFor(`${AK}.getElementById('send') !== null`);
    // Refused: the stand-in says no while it "streams".
    await send(b, 'second');
    await b.waitFor(`${AK}.querySelector('.msg.assistant:last-child .error')?.textContent.includes('already streaming')`, 15000);
    assert.equal(await b.eval(`${AK}.getElementById('send') !== null`), true, 'not hung on');
  } finally {
    await b.close();
    fs.rmSync(bin, { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('Pi in Ask: the model is picked in the header, set in Pi and remembered in Settings', async () => {
  const { b, bin, home } = await askSession();
  try {
    await b.waitFor(`${AK}.getElementById('model')?.textContent.includes('glm-5.4')`, 15000);
    await b.click(`${AK}.getElementById('model')`);
    await b.waitFor(`!!${AK}.querySelector('.model-item[data-ref="zai/glm-5.3-flash"]')`, 10000);
    await b.click(`${AK}.querySelector('.model-item[data-ref="zai/glm-5.3-flash"]')`);
    await b.waitFor(`${H}.getCloudModels('pi').then(({chosen}) => chosen === 'zai/glm-5.3-flash')`, 10000);
    assert.ok(await b.eval(`${AK}.getElementById('model').textContent.includes('glm-5.3-flash')`));
    await send(b, 'which model?');
    await consent(b);
    await b.waitFor(`${lastAnswer}?.includes('Pi (glm-5.3-flash) heard: which model?')`, 15000);
  } finally {
    await b.close();
    fs.rmSync(bin, { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
  }
});

// The opt-in run against the person's own Pi (MERIDIAN_REAL_PI=1, the pattern of MERIDIAN_REAL_DELTA
// in update_delta.test.mjs): the real process with everything it loads — the person's skills,
// commands, extensions, MCP — a real model answering, and Meridian's browser tools through the
// extension the binary ships it with. Sessions land in <profile>/Pi Chats (never ~/.pi/agent), and
// the model is zai/glm-5.3-flash. No stand-in, no agents-path flag: the discovery the person's
// browser does. The consent click comes after the first send, and the one-time Mission Control
// toast is let go first (task 6's lessons).
test('Pi in Ask: the real Pi lists the open tabs with Meridian\'s browser tools', {
  skip: !process.env.MERIDIAN_REAL_PI && 'set MERIDIAN_REAL_PI=1 (the person\'s Pi, the zai/glm-5.3-flash model)',
}, async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'meridian-e2e-pi-'));
  const args = ['--no-first-run', '--meridian-test-ai-consent'];
  let b = await launch(['https://example.dev/', 'data:text/html,<title>Pi real tab</title>hi'], { profile, args });
  try {
    await b.waitFor(`${SB}.querySelectorAll('meridian-tab-row').length >= 1`);
    await b.eval(`${H}.setCloudModel('pi', 'zai/glm-5.3-flash')`);
    await b.eval(`${H}.getSettings().then(({settings}) => ${H}.setSettings({...settings, aiProvider: 'pi'}))`);
    await b.eval(`app.$.ask.toggle()`);
    // The first Pi session brings the one-time "Meridian will let you know"
    // toast, which sits over the panel's header; let it go (askSession's
    // lesson).
    await b.waitFor(`!!app.shadowRoot.getElementById('missionToast')`, 5000);
    await b.waitFor(`!app.shadowRoot.getElementById('missionToast')`, 10000);
    // Real Pi names its model by its display name ("GLM-5.3-Flash"), not the
    // id; the model picked in Settings is what it started with.
    await b.waitFor(`${AK}.getElementById('model')?.textContent.toLowerCase().includes('5.3-flash')`, 60000);
    await send(b, 'What tabs are open? Name their titles.');
    // The consent sheet opens only once the message is on its way; "always",
    // so a restart doesn't ask again — this is the person's own Pi.
    await b.click(`${AC}.getElementById('always')`);
    // The first browser-tool call brings the agent-access sheet (a fresh
    // profile hasn't decided, and the bridge's call waits for the person);
    // "Always allow" is the person's answer, as agent.test.mjs clicks it.
    await b.waitFor(`!!${AN}.getElementById('ask')`, 60000);
    await sleep(700);   // the sheet takes no click in its first 600 ms
    await b.click(`${AN}.getElementById('always')`);
    await b.waitFor(`${lastAnswer}?.includes('Pi real tab')`, 120000);
    assert.match(await b.eval(toolsOf), /meridian › list_tabs/);
    // After a restart the conversation is still there.
    await b.quit();
    b = await launch([], { profile, args });
    await b.waitFor(`${SB}.querySelectorAll('meridian-tab-row').length >= 1`);
    await b.eval(`app.$.ask.toggle()`);
    await b.waitFor(`${lastAnswer}?.includes('Pi real tab')`, 60000);
  } finally {
    await b.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
});
