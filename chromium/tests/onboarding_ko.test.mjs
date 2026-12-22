import {test} from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {launch} from './harness.mjs';

// As in webui_ko.test.mjs: the fork's dictionaries are picked at launch (I18N_DESIGN.md),
// so the Korean onboarding is a browser launched in Korean. macOS ignores --lang and takes
// the language from the launch's NSUserDefaults argument (-AppleLanguages); Chromium also
// reads its value as a URL, so a tab for it opens beside about:blank: harmless here.
const KO_ARGS = process.platform === 'darwin' ?
    ['--lang=ko', '-AppleLanguages', '(ko)'] : ['--lang=ko'];

test('AI setup in Korean keeps the provider disclosure conditional', async () => {
  const b = await launch([], {args: [...KO_ARGS, '--meridian-onboarding']});
  const ob = 'app.$.onboarding';
  const root = ob + '.shadowRoot';
  try {
    await b.waitFor(ob + '.open');
    await b.eval(`(() => {
      const o = ${ob};
      Object.assign(o, {steps_: ['hello', 'ai', 'try'], stepIndex_: 1,
        step_: 'ai', aiFound_: [{id: 'codex', name: 'Codex'}],
        aiBrand_: 'Codex', aiProvider_: 'codex'});
      return true;
    })()`);
    await b.waitFor(`${root}.querySelector('#aiNo')?.innerText.trim() === '나중에'`);
    const text = await b.eval(`${root}.querySelector('.ai-ask').innerText`);
    for (const part of ['Codex', '설정하기', '로그인한 사이트', '방문 기록']) {
      assert.ok(text.includes(part), part);
    }
    assert.equal(await b.eval(`${root}.querySelector('#skip').innerText.trim()`), '건너뛰기');
    if (process.env.MERIDIAN_SHOTS_DIR) {
      await new Promise(resolve => setTimeout(resolve, 900));
      await b.screenshot(path.join(process.env.MERIDIAN_SHOTS_DIR, 'ko-ai.png'));
    }
    await b.eval(`${ob}.aiProvider_ = ''`);
    await b.waitFor(`!${root}.querySelector('.whisper').innerText.includes('방문 기록')`);
    assert.match(await b.eval(`${root}.querySelector('.whisper').innerText`), /로그인한 사이트/);
    await b.click(`${root}.querySelector('#aiNo')`);
    await b.waitFor(`${ob}.step_ === 'try'`);
  } finally {
    await b.close();
  }
});
