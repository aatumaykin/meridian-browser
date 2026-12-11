// Ask (⌘J) starts a new chat (a user's report: every launch showed the old
// conversation again), and the X ends the chat with the panel; after a
// restart too the launch opens onto the start screen (11.12: the person
// asked for it). The stand-in Pi, real clicks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launch, SB } from './harness.mjs';
import { rpcPi } from './pi_stand_in.mjs';

const AK = 'app.$.ask.shadowRoot';
const AC = 'app.$.aiConsent.shadowRoot';
const H = 'app.$.tabstrip.handler_';
const ASK = 14;  // ⌘J, as ai_accounts.test.mjs runs it.
const lastAnswer = `[...${AK}.querySelectorAll('.msg.assistant')].pop()?.textContent`;
const users = `${AK}.querySelectorAll('.msg.user').length`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Polls a test-side getter until `ok`, 200 ms apart.
const until = async (get, ok, timeout = 15000) => {
  const end = Date.now() + timeout;
  while (Date.now() < end) { const v = await get(); if (ok(v)) return v; await sleep(200); }
  throw new Error('timed out');
};
const read = (log, name) => fs.readFileSync(path.join(log, name), 'utf8');

// Shared opening (pi_chat.test.mjs' askSession): the RPC stand-in, a fixture
// Pi dir, Pi picked in Settings, the panel open. `keep` keeps the profile dir
// (the restart test); the caller's finally closes the browser and removes bin,
// home and, when kept, the profile.
const askSession = async ({ keep = false } = {}) => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'meridian-e2e-bin-'));
  const log = path.join(bin, 'log');
  fs.mkdirSync(log);
  rpcPi(bin, log);
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'meridian-e2e-home-'));
  const piDir = path.join(home, 'pi');
  fs.mkdirSync(piDir);
  fs.writeFileSync(path.join(piDir, 'settings.json'), '{}');
  const args = [`--meridian-agents-path=${bin}`, `--meridian-accounts-home=${home}`,
      `--meridian-agent-home=${home}`, `--meridian-test-login-env=PI_CODING_AGENT_DIR=${piDir}`,
      '--meridian-test-ai-consent', '--meridian-no-notify'];
  const profile = keep ? fs.mkdtempSync(path.join(os.tmpdir(), 'meridian-e2e-')) : undefined;
  const b = await launch(['about:blank'], { profile, args });
  await b.waitFor(`${SB}.querySelectorAll('meridian-tab-row').length === 1`);
  await b.eval(`${H}.getSettings().then(({settings}) => ${H}.setSettings({...settings, aiProvider: 'pi'}))`);
  await b.eval(`app.$.tabstrip.runCommand(${ASK}, 0)`);
  // The first Pi session brings the one-time "Meridian will let you know"
  // toast, which sits over the panel's header; let it go before a test
  // clicks up there.
  await b.waitFor(`!!app.shadowRoot.getElementById('missionToast')`, 5000);
  await b.waitFor(`!app.shadowRoot.getElementById('missionToast')`, 6000);
  return { b, log, profile, args, bin, home };
};
const send = (b, text) =>
  b.eval(`(() => { const i = ${AK}.getElementById('input'); i.value = ${JSON.stringify(text)}; ${AK}.getElementById('send').click(); return true; })()`);
// The "this goes to Pi" sheet opens only once a message is on its way — the
// consent click comes after the first send, not before it.
const consent = (b) => b.click(`${AC}.getElementById('send')`);

test('Ask: a launch starts a new chat; the X closes the panel and ends the chat', async () => {
  const { b, log, bin, home } = await askSession();
  try {
    // A conversation, then the X: the panel closes and the chat really ends
    // (Pi starts a session over — a new_session command, not just an empty
    // list on screen).
    await send(b, 'one');
    await consent(b);
    await b.waitFor(`${lastAnswer}?.includes('one')`, 15000);
    await b.click(`${AK}.getElementById('close')`);
    await b.waitFor(`!app.$.ask.open`);
    await until(() => read(log, '1.stdin'), (s) => /"type":"new_session"/.test(s));

    // ⌘J again: an empty panel with the suggestions, and the next question a
    // chat of its own, not a continuation of "one".
    await b.eval(`app.$.tabstrip.runCommand(${ASK}, 0)`);
    await b.waitFor(`app.$.ask.open && ${users} === 0`);
    assert.ok(await b.eval(`!!${AK}.querySelector('.starter')`), 'suggestions again');
    await send(b, 'two');
    await b.waitFor(`${lastAnswer}?.includes('two')`, 15000);
    assert.equal(await b.eval(users), 1, 'a chat of one question, not the old one');
  } finally {
    await b.close();
    fs.rmSync(bin, { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('Ask: after a restart too the launch opens onto the start screen; the X ends the chat', async () => {
  let { b, log, profile, args, bin, home } = await askSession({ keep: true });
  try {
    await send(b, 'remember this');
    await consent(b);
    await b.waitFor(`${lastAnswer}?.includes('remember this')`, 15000);
    await b.quit();
    b = await launch(['about:blank'], { profile, args });
    await b.waitFor(`${SB}.querySelectorAll('meridian-tab-row').length >= 1`);
    // The first launch after the restart opens onto the start screen: a new
    // chat, not the conversation the restart could bring back. The ask for
    // the records has to land, and the panel stay empty — the settled state,
    // not a blank moment before the old chat streams in.
    await b.eval(`app.$.tabstrip.runCommand(${ASK}, 0)`);
    await b.waitFor(`app.$.ask.open`);
    await until(() => fs.existsSync(path.join(log, '2.stdin')) &&
        read(log, '2.stdin').includes('"get_messages"'), (v) => v);
    await until(async () => {
      if ((await b.eval(users)) !== 0) return false;
      await sleep(500);
      return (await b.eval(users)) === 0;
    }, (v) => v);
    assert.ok(await b.eval(`!!${AK}.querySelector('.starter')`), 'suggestions, not the old conversation');
    await b.waitFor(`!app.shadowRoot.getElementById('missionToast')`, 6000);
    // A question in this chat is answered (the run's send consent went with
    // the browser that quit: the sheet opens again on the first send); the X
    // ends the chat like any other.
    await send(b, 'fresh start');
    await consent(b);
    await b.waitFor(`${lastAnswer}?.includes('fresh start')`, 15000);
    await b.click(`${AK}.getElementById('close')`);
    await b.waitFor(`!app.$.ask.open`);
    await until(() => read(log, '2.stdin'), (s) => /"type":"new_session"/.test(s));
    await b.eval(`app.$.tabstrip.runCommand(${ASK}, 0)`);
    await b.waitFor(`app.$.ask.open && ${users} === 0`);
  } finally {
    await b.close();
    fs.rmSync(bin, { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(profile, { recursive: true, force: true });
  }
});
