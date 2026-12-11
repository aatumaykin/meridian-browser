import { standIn } from './stand_in.mjs';

// The RPC stand-in Pi the Pi tests share (pi_chat.test.mjs, providers.test.mjs): what the browser
// starts speaks Pi's record protocol (rpc.md, rpc-commands.md) — commands on stdin, events and
// responses on stdout — so the boundary a test crosses is the real one.
export function rpcPi(bin, log) {
  standIn(bin, 'pi', `const fs = require('fs'), path = require('path');
const log = ${JSON.stringify(log)};
const args = process.argv.slice(2);
if (args[0] === '--list-models') {
  console.log('provider  model             context  max-out  thinking  images');
  console.log('zai       glm-5.4           200K     128K     yes       no');
  console.log('homelab   qwen3.6-35b-a3b   32K      8K       no        no');
  process.exit(0);
}
const out = (r) => process.stdout.write(JSON.stringify(r) + '\\n');
const jf = (name) => path.join(log, name);
const writeJ = (name, v) => fs.writeFileSync(jf(name), JSON.stringify(v, null, 1));
const readJ = (name, d) => { try { return JSON.parse(fs.readFileSync(jf(name), 'utf8')); } catch { return d; } };
const n = fs.readdirSync(log).filter((f) => /^\\d+\\.args$/.test(f)).length + 1;
fs.writeFileSync(jf(n + '.args'), args.map((a) => a + '\\n').join(''));
// A test can keep a stopped process alive a while (MERIDIAN_TEST_PI_LINGER ms,
// --meridian-test-login-env), to ask again while a stop is in flight.
const linger = Number(process.env.MERIDIAN_TEST_PI_LINGER || 0);
if (linger) process.on('SIGTERM', () => setTimeout(() => process.exit(0), linger));
writeJ(n + '.env', {
  MERIDIAN_MCP_COMMAND: process.env.MERIDIAN_MCP_COMMAND || null,
  MERIDIAN_MCP_ARGS: process.env.MERIDIAN_MCP_ARGS || null,
  MERIDIAN_MISSION_SOCKET: process.env.MERIDIAN_MISSION_SOCKET || null,
  MERIDIAN_MISSION_TOKEN: process.env.MERIDIAN_MISSION_TOKEN || null,
  PI_CODING_AGENT_DIR: process.env.PI_CODING_AGENT_DIR || null,
});
// The text path (the Chat view while Pi answers Ask): --mode json, every tool
// off, the prompt on stdin, the answer as events on stdout (json.md).
if (args[0] === '--mode' && args[1] === 'json') {
  let stdin = '';
  const w = fs.createWriteStream(jf(n + '.stdin'));
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (d) => { stdin += d; w.write(d); });
  process.stdin.on('end', () => {
    w.end();
    const model = args.includes('--model') ? args[args.indexOf('--model') + 1] : 'default';
    for (const event of [
      { type: 'session', id: 's-1', cwd: process.cwd() },
      { type: 'message_start', message: { role: 'user' } },
      { type: 'message_update', usage: {}, assistantMessageEvent: { type: 'thinking_delta', delta: 'hidden' } },
      { type: 'message_update', usage: {}, assistantMessageEvent: { type: 'text_delta', delta: 'Pi (' + model + ') heard: ' } },
      { type: 'message_update', usage: {}, assistantMessageEvent: { type: 'text_delta', delta: stdin.split('\\n').pop() } },
      { type: 'message_end', message: { role: 'assistant', stopReason: 'stop' } },
      { type: 'agent_end', messages: [] },
    ]) out(event);
  });
} else {
// The models the person's Pi has configured (full Model objects, rpc-commands.md).
const MODELS = [
  {id: 'glm-5.4', name: 'glm-5.4', provider: 'zai', reasoning: true},
  {id: 'glm-5.3-flash', name: 'glm-5.3-flash', provider: 'zai', reasoning: false},
  {id: 'qwen3.6-35b-a3b', name: 'qwen3.6-35b-a3b', provider: 'homelab', reasoning: false},
];
let model = MODELS[0];
// The session the browser asks for: --session-id is a new conversation with
// that id (the first start's chat uuid, or a launch that starts a new chat);
// --session resumes the one that id names. In a file, so a restart keeps the
// id — and the session the browser reports in get_state stays the one it
// asked for.
let sid = 'ses_1';
if (args.includes('--session-id')) sid = args[args.indexOf('--session-id') + 1];
else if (args.includes('--session')) sid = args[args.indexOf('--session') + 1];
if (args.includes('--session-id') || !fs.existsSync(jf('session_id'))) {
  fs.writeFileSync(jf('session_id'), sid);
  // A conversation begun with an id of its own: its records start empty,
  // whatever an earlier session in this folder recorded.
  if (args.includes('--session-id')) writeJ('messages.json', []);
}
const sessionId = () => fs.readFileSync(jf('session_id'), 'utf8');
let messages = readJ('messages.json', []);
let streaming = false;
let pending = null;   // a prompt waiting for the extension's answer
// The fake Pi the extension sees: handlers in a table, the MCP registration on disk.
const handlers = {};
const pi = {
  on: (event, handler) => { handlers[event] = handler; },
  registerMcpServer: (name, config) => {
    writeJ('mcp.json', [...readJ('mcp.json', []), Object.assign({name: name}, config)]);
  },
  unregisterMcpServer: () => {},
  getAllTools: () => [], setActiveTools: () => {}, getActiveTools: () => [],
  sendUserMessage: () => {}, appendEntry: () => {},
};
const ctx = () => ({cwd: process.cwd(), model: model,
  sessionManager: {getSessionId: sessionId, getSessionName: () => 'chat',
    getSessionFile: () => jf(sessionId() + '.jsonl')}, ui: {}});
const fire = (event, data) => { if (handlers[event]) handlers[event](data, ctx()); };
// The extension the browser wrote after -e: import it, then let it see the session start.
import(require('url').pathToFileURL(args[args.indexOf('-e') + 1]).href)
  .then((M) => { M.default(pi); fire('session_start', {reason: 'startup'}); })
  .catch((e) => { console.error('extension: ' + ((e && e.stack) || e)); });
const resp = (r, command, data) => out(Object.assign(
  {id: r.id, type: 'response', command: command, success: true}, data === undefined ? {} : {data: data}));
// One full turn, as Pi streams it (json.md): the user message, the assistant's text and tool call,
// the tool result, and the settle. answer=true: the prompt response comes at the end.
const runTurn = (r, message, answer) => {
  const stamp = Date.now();
  out({type: 'message_start', message: {role: 'user', content: message, timestamp: stamp}});
  out({type: 'message_end', message: {role: 'user', content: message, timestamp: stamp}});
  messages.push({role: 'user', content: message, timestamp: stamp});
  out({type: 'message_start', message: {role: 'assistant', content: [], stopReason: 'pending'}});
  const heard = 'Pi (' + model.id + ') heard: ';
  const last = (message.split('\\n').filter(Boolean).pop() || message);
  out({type: 'message_update', usage: {}, assistantMessageEvent: {type: 'text_delta', contentIndex: 0, delta: heard}});
  out({type: 'message_update', usage: {}, assistantMessageEvent: {type: 'text_delta', contentIndex: 0, delta: last}});
  out({type: 'message_update', usage: {}, assistantMessageEvent: {type: 'toolcall_start', contentIndex: 1, id: 'c1', toolName: 'mcp__meridian__list_tabs'}});
  out({type: 'message_update', usage: {}, assistantMessageEvent: {type: 'toolcall_end', contentIndex: 1, toolCall: {id: 'c1', name: 'mcp__meridian__list_tabs', arguments: {}}}});
  out({type: 'tool_execution_start', toolCallId: 'c1', toolName: 'mcp__meridian__list_tabs', args: {}});
  fire('tool_execution_start', {toolCallId: 'c1', toolName: 'mcp__meridian__list_tabs', args: {}});
  out({type: 'tool_execution_end', toolCallId: 'c1', toolName: 'mcp__meridian__list_tabs', result: {content: [{type: 'text', text: 'about:blank'}]}, isError: false, durationMs: 1});
  fire('tool_execution_end', {toolCallId: 'c1', toolName: 'mcp__meridian__list_tabs', args: {}, result: {content: [{type: 'text', text: 'about:blank'}]}, isError: false});
  const assistant = {role: 'assistant', content: [{type: 'text', text: heard + last}], stopReason: 'stop'};
  out({type: 'message_end', message: assistant});
  messages.push(assistant);
  const toolResult = {role: 'toolResult', toolCallId: 'c1', toolName: 'mcp__meridian__list_tabs', content: [{type: 'text', text: 'about:blank'}], isError: false};
  out({type: 'message_start', message: toolResult});
  out({type: 'message_end', message: toolResult});
  messages.push(toolResult);
  writeJ('messages.json', messages);
  streaming = false;
  pending = null;
  out({type: 'agent_settled', aborted: false});
  fire('agent_settled', {aborted: false});
  if (answer) resp(r, 'prompt', {disposition: 'started'});
};
const handle = (line) => {
  let r; try { r = JSON.parse(line); } catch { return; }
  if (!r || typeof r !== 'object' || typeof r.type !== 'string') return;
  const id = sessionId();
  switch (r.type) {
    case 'get_state':
      resp(r, 'get_state', {model: model, thinkingLevel: 'medium', isStreaming: streaming,
        isCompacting: false, sessionFile: jf(id + '.jsonl'), sessionId: id,
        messageCount: messages.length, pendingMessageCount: 0});
      break;
    case 'get_messages': resp(r, 'get_messages', {messages: messages}); break;
    case 'get_available_models': resp(r, 'get_available_models', {models: MODELS}); break;
    case 'get_available_thinking_levels':
      resp(r, 'get_available_thinking_levels', {levels: model.reasoning ? ['off', 'low', 'medium', 'high'] : ['off']});
      break;
    case 'set_model': {
      const hit = MODELS.find((m) => m.provider === r.provider && m.id === r.modelId);
      if (hit) model = hit;
      resp(r, 'set_model', model);
      break;
    }
    case 'set_thinking_level': resp(r, 'set_thinking_level', {}); break;
    case 'prompt': {
      const message = String(r.message == null ? '' : r.message);
      if (fs.existsSync(jf('exit-on-prompt'))) {   // die once mid-answer, like a crashed Pi
        fs.rmSync(jf('exit-on-prompt'));
        out({type: 'message_start', message: {role: 'assistant', content: [], stopReason: 'pending'}});
        process.exit(3);
      }
      if (fs.existsSync(jf('stream-forever'))) {   // a stuck stream: only abort ends it
        if (streaming) {
          out({id: r.id, type: 'response', command: 'prompt', success: false, error: 'already streaming'});
          break;
        }
        streaming = true;
        out({type: 'agent_start'});
        out({type: 'message_start', message: {role: 'assistant', content: [], stopReason: 'pending'}});
        break;   // no response: the turn is still in flight
      }
      if (streaming) {
        out({id: r.id, type: 'response', command: 'prompt', success: false, error: 'already streaming'});
        break;
      }
      streaming = true;
      fire('before_agent_start', {messageType: 'user', prompt: message});
      if (fs.existsSync(jf('ask-on-prompt'))) {    // the extension asks before the turn runs
        // The file names the dialog's shape (Pi's docs/rpc-extension-ui.md):
        // select (the default — '1' or anything else), input, editor, confirm.
        const shapes = {
          select: {method: 'select', title: 'Delete the draft?', options: ['Delete', 'Keep']},
          input: {method: 'input', title: 'Name the draft', placeholder: 'type a name'},
          editor: {method: 'editor', title: 'Edit the draft', prefill: 'Line 1\\nLine 2'},
          confirm: {method: 'confirm', title: 'Delete the draft?', message: 'All messages will be lost.'},
        };
        const dialog = shapes[fs.readFileSync(jf('ask-on-prompt'), 'utf8').trim()] || shapes.select;
        // Mission Control sees the question (a Notification elicitation_dialog,
        // never a permission ask) — Pi fires this at the extension too.
        fire('ui_prompt_start', {title: dialog.title});
        out(Object.assign({type: 'extension_ui_request', id: fs.readFileSync(jf('ask-id'), 'utf8').trim()}, dialog));
        resp(r, 'prompt', {disposition: 'started'});
        pending = {r: r, message: message};
        break;
      }
      runTurn(r, message, true);
      break;
    }
    case 'abort':
      // A live stream-forever survives the abort: the next prompt is refused.
      if (!fs.existsSync(jf('stream-forever'))) streaming = false;
      pending = null;
      out({type: 'agent_settled', aborted: true});
      fire('agent_settled', {aborted: true});
      resp(r, 'abort');
      break;
    case 'new_session': {
      fs.writeFileSync(jf('session_id'), 'ses_' + Math.random().toString(36).slice(2, 10));
      messages = [];
      writeJ('messages.json', messages);
      fire('session_start', {reason: 'new'});
      resp(r, 'new_session', {cancelled: false});
      break;
    }
    case 'extension_ui_response':   // the answer to a request: logged, no response record
      fs.appendFileSync(jf('ui_responses'), line + '\\n');
      if (pending && r.id === fs.readFileSync(jf('ask-id'), 'utf8').trim()) {
        fs.rmSync(jf('ask-on-prompt'));
        runTurn(pending.r, pending.message, false);
      }
      break;
    default: resp(r, r.type);
  }
};
// Strict JSONL framing: split on LF only (U+2028 stays inside a record, rpc.md).
let buffer = '';
const stdin = fs.createWriteStream(jf(n + '.stdin'), {flags: 'a'});
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => {
  buffer += d;
  let i;
  while ((i = buffer.indexOf('\\n')) >= 0) {
    const line = buffer.slice(0, i).replace(/\\r$/, '');
    buffer = buffer.slice(i + 1);
    stdin.write(line + '\\n');
    handle(line);
  }
});
process.stdin.on('end', () => process.exit(0));
}
`);
}
