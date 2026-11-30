// Pi's RPC protocol as a pure TypeScript module: framing, correlation by id, the reducer
// that turns records into what the Ask panel shows. Pure node, no browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import { pathToFileURL } from 'node:url';
const TS = path.join(process.env.CHROMIUM_DIR || path.join(os.homedir(), 'repos/chromium'),
    'src/chrome/browser/resources/webui_browser/meridian/pi_rpc.ts');
const M = await import(pathToFileURL(TS).href);

test('splitLines: LF only, CR dropped, U+2028 stays inside a line', () => {
  assert.deepEqual(M.splitLines('a\r\n{"t":"x\u2028y"}\n{"b"'), {lines: ['a', '{"t":"x\u2028y"}'], rest: '{"b"'});
});

test('displayText: the page block goes, the question stays', () => {
  assert.equal(M.displayText('<current_page url="https://a.dev" title="A">\nbody\n</current_page>\n\nWhy?\n'), 'Why?');
  assert.equal(M.displayText([{type: 'text', text: 'Hi'}]), 'Hi');
});

test('summarizeTool', () => {
  assert.equal(M.summarizeTool('bash', {command: 'ls -la\n# more'}), '$ ls -la');
  assert.equal(M.summarizeTool('read', {path: '/w/src/a.js'}, '/w'), 'src/a.js');
  assert.equal(M.summarizeTool('mcp__meridian__click', {selector: '#x'}), 'meridian › click');
  assert.equal(M.summarizeTool('mcp__meridian__navigate', {url: 'https://example.dev/x'}), 'meridian › navigate · example.dev');
  assert.equal(M.summarizeTool('web_search', undefined), 'web search');
  assert.equal(M.summarizeTool('mcp__meridian__list_tabs', {}), 'meridian › list_tabs');  // as mission_hook.cc: no underscore rewriting
});

test('reduce: a turn streams text, a tool call, and settles', () => {
  let s = M.emptyState();
  const recs = [
    {type: 'agent_start'},
    {type: 'message_start', message: {role: 'user', content: '<current_page url="https://a.dev" title="A">\nbody\n</current_page>\n\nWhat tabs are open?'}},
    {type: 'message_end', message: {role: 'user', content: '…'}},
    {type: 'message_start', message: {role: 'assistant', content: []}},
    {type: 'message_update', usage: {}, assistantMessageEvent: {type: 'text_delta', contentIndex: 0, delta: 'Pi heard: '}},
    {type: 'message_update', usage: {}, assistantMessageEvent: {type: 'toolcall_start', contentIndex: 1, id: 'c1', toolName: 'mcp__meridian__list_tabs'}},
    {type: 'tool_execution_start', toolCallId: 'c1', toolName: 'mcp__meridian__list_tabs', args: {}},
    {type: 'tool_execution_end', toolCallId: 'c1', toolName: 'mcp__meridian__list_tabs', result: {content: [{type: 'text', text: 'about:blank'}]}, isError: false, durationMs: 3},
    {type: 'message_end', message: {role: 'assistant', content: [{type: 'text', text: 'Pi heard: What tabs are open?'}], stopReason: 'stop'}},
    {type: 'agent_settled', aborted: false},
  ];
  for (const r of recs) s = M.reduce(s, r);
  assert.deepEqual(s.messages.map((m) => [m.role, m.text]), [['user', 'What tabs are open?'], ['assistant', 'Pi heard: What tabs are open?']]);
  assert.deepEqual(s.messages[1].tools, [{id: 'c1', name: 'mcp__meridian__list_tabs', summary: 'meridian › list_tabs', done: true, error: false}]);
  assert.equal(s.status, 'idle');
  assert.equal(s.working, '');
});

test('messages come from the stream, not from the local send', () => {
  let s = M.reduce(M.emptyState(), {type: 'message_start', message: {role: 'user', content: 'second window’s question'}});
  assert.equal(s.messages.length, 2);  // the user message and the assistant placeholder
});

test('get_messages after a restart rebuilds the conversation', () => {
  const messages = [
    {role: 'user', content: 'Q1', timestamp: 1},
    {role: 'assistant', content: [{type: 'text', text: 'A1'}], stopReason: 'stop'},
    {role: 'toolResult', toolCallId: 'c9', toolName: 'mcp__meridian__click', content: [{type: 'text', text: 'clicked'}], isError: false},
  ];
  const s = M.reduce(M.emptyState(), {id: 'r1', type: 'response', command: 'get_messages', success: true, data: {messages}});
  assert.deepEqual(s.messages.map((m) => [m.role, m.text]), [['user', 'Q1'], ['assistant', 'A1']]);
});

test('a rejected prompt is an error on the message', () => {
  let s = M.reduce(M.emptyState(), {type: 'message_start', message: {role: 'assistant', content: []}});
  s = M.reduce(s, {id: 'p', type: 'response', command: 'prompt', success: false, error: 'already streaming'});
  assert.equal(s.messages.at(-1).error, 'already streaming');
  assert.equal(s.status, 'idle');
});

test('an extension_ui_request waits for an answer; requestResponse answers it', () => {
  let s = M.reduce(M.emptyState(), {type: 'extension_ui_request', id: 'u1', method: 'select', title: 'Delete the draft?', options: ['Delete', 'Keep']});
  assert.deepEqual(s.request, {id: 'u1', method: 'select', title: 'Delete the draft?', message: '', options: ['Delete', 'Keep'], placeholder: '', prefill: ''});
  assert.equal(s.status, 'waiting');
  assert.equal(M.requestResponse(s.request, {value: 'Keep'}), JSON.stringify({type: 'extension_ui_response', id: 'u1', value: 'Keep'}));
  s = M.reduce(s, {type: 'agent_start'});
  assert.equal(s.status, 'waiting');
});

test('a non-JSON line is ignored', () => {
  const s = M.reduce(M.emptyState(), undefined);   // feed() drops what JSON.parse rejects
  assert.equal(s.status, 'opening');
});

test('PiRpc.command correlates by id and rejects on success:false', async () => {
  const sent = [];
  const states = [];
  const rpc = new M.PiRpc((line) => sent.push(line));
  rpc.onState((s) => states.push(s.status));
  const p1 = rpc.command('get_state');
  const id = JSON.parse(sent[0]).id;
  rpc.feed(JSON.stringify({id, type: 'response', command: 'get_state', success: true, data: {sessionId: 's-1', model: {id: 'glm-5.4', name: 'glm-5.4', provider: 'zai', reasoning: true}, thinkingLevel: 'medium', isStreaming: false, isCompacting: false, sessionFile: '/x/s-1.jsonl'}}) + '\n');
  assert.equal((await p1).sessionId, 's-1');
  assert.equal(rpc.state().state.model.id, 'glm-5.4');
  const p2 = rpc.command('set_model', {provider: 'zai', modelId: 'nope'});
  rpc.feed(JSON.stringify({id: JSON.parse(sent[1]).id, type: 'response', command: 'set_model', success: false, error: 'Model not found: nope'}) + '\n');
  await assert.rejects(p2, /Model not found/);
});

test('only a response settles a command: bash_execution_update shares the bash id', async () => {
  const sent = [];
  const rpc = new M.PiRpc((line) => sent.push(line));
  const p = rpc.command('bash', {command: 'sleep 1'});
  const id = JSON.parse(sent[0]).id;
  rpc.feed(JSON.stringify({id, type: 'bash_execution_update', executionId: 'e1', output: 'partial', exitCode: null}) + '\n');
  let settled = false;
  p.then(() => { settled = true; }, () => { settled = true; });
  await Promise.resolve();  // a wrongly settled promise would run its handler in this tick
  assert.equal(settled, false);
  rpc.feed(JSON.stringify({id, type: 'response', command: 'bash', success: true, data: {executionId: 'e1', output: 'partial', exitCode: 0}}) + '\n');
  assert.deepEqual(await p, {executionId: 'e1', output: 'partial', exitCode: 0});
});

test('feed takes a whole record without its LF (that is how C++ hands lines over)', async () => {
  const sent = [];
  const rpc = new M.PiRpc((line) => sent.push(line));
  const p1 = rpc.command('get_state');
  rpc.feed(JSON.stringify({id: JSON.parse(sent[0]).id, type: 'response', command: 'get_state', success: true, data: {sessionId: 's-2'}}));
  assert.equal((await p1).sessionId, 's-2');
  // A second no-LF record: the buffer must be empty after the first.
  const p2 = rpc.command('get_state');
  rpc.feed(JSON.stringify({id: JSON.parse(sent[1]).id, type: 'response', command: 'get_state', success: true, data: {sessionId: 's-3'}}));
  assert.equal((await p2).sessionId, 's-3');
});

test('failAll rejects every pending command without sending anything', async () => {
  const sent = [];
  const rpc = new M.PiRpc((line) => sent.push(line));
  const p1 = rpc.command('get_state');
  const p2 = rpc.command('get_messages');
  assert.equal(sent.length, 2);
  rpc.failAll('Pi stopped (code 3): stderr tail');
  assert.equal(sent.length, 2);  // the pipe is dead — nothing new goes out
  await assert.rejects(p1, /Pi stopped \(code 3\): stderr tail/);
  await assert.rejects(p2, /Pi stopped \(code 3\): stderr tail/);
  assert.equal(rpc.state().error, '');  // the process exit sets error, not failAll
});

test('notify and setStatus from an extension set notice and working', () => {
  let s = M.reduce(M.emptyState(), {type: 'extension_ui_request', id: 'n1', method: 'notify', message: 'Indexing tabs…'});
  assert.equal(s.notice, 'Indexing tabs…');
  assert.equal(s.status, 'opening');  // fire-and-forget: no dialog to wait for
  s = M.reduce(s, {type: 'extension_ui_request', id: 'n2', method: 'setStatus', statusKey: 'ext', statusText: 'indexing'});
  assert.equal(s.working, 'indexing');
  s = M.reduce(s, {type: 'extension_ui_request', id: 'n3', method: 'setStatus', statusKey: 'ext'});  // absent statusText clears
  assert.equal(s.working, '');
});
