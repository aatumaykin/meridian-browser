// uBlock Origin, the copy Meridian ships: YouTube's ads, cosmetic filtering and scriptlets, what
// the subresource filter's rules can't do (adblock.test.mjs). Its lists come with the build, so
// the rules here are from uBlock filters (assets/ublock/filters.min.txt): a generic cosmetic one
// and a network one that EasyList and EasyPrivacy don't have, to be uBlock Origin's work alone.
// EasyList exempts localhost from generic cosmetic filtering (@@://127.0.0.1$generichide), so the
// pages are on a name of their own, which the browser maps to this server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { launch, _targetForTest, APP } from './harness.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const RESOURCES = process.platform === 'darwin' ? path.join(path.dirname(path.dirname(APP)), 'Resources') : path.dirname(APP);
const UBLOCK = path.join(RESOURCES, 'ublock/manifest.json');
const ID = 'mlndkfmmnpmfoklnlbggeighnbihlaco';
const ADBLOCK = 'app.$.tabstrip.handler_.getSettings().then((r) => r.settings.adblock)';
const setAdblock = (b, on) => b.eval(`app.$.tabstrip.handler_.getSettings().then(({settings}) => app.$.tabstrip.handler_.setSettings({...settings, adblock: ${on}}))`);
// The same value for half a second: the pages a start restores are done, nothing is on its way.
const settled = async (probe) => {
  let quiet = 0, last;
  for (; quiet < 500; await sleep(100)) { const now = await probe(); quiet = now === last ? quiet + 100 : 0; last = now; }
  return last;
};
const until = async (probe, ms) => {
  for (let end = Date.now() + ms; Date.now() < end; await sleep(100)) { if (await probe()) return true; }
  return false;
};

test('uBlock Origin hides and blocks what the rules leave; "Block ads and trackers" is its switch', { skip: !fs.existsSync(UBLOCK) && 'no uBlock Origin next to this Meridian (a build made without it)' }, async () => {
  const reached = [];
  const server = http.createServer((req, res) => {
    reached.push(req.url);
    if (req.url.startsWith('/page')) {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(`<title>Page</title><div class="ad-banner-slot" id="ad">Ad</div>
        <script src="http://adxcel.com/ad.js"></script><script src="/ok.js"></script>`);
    } else { res.writeHead(200, { 'content-type': 'text/javascript' }); res.end('window.ok = true'); }
  });
  // An https:// upgrade of the ad script (HTTPS-Upgrades knows the host) ends in a TLS hello
  // here: reached all the same. An abandoned request ("Invalid EOF" state) is not.
  server.on('clientError', (e) => { if (e.code === 'HPE_INVALID_METHOD') reached.push('/ad.js'); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const base = `http://adblock.test:${port}`;
  // The ad script is served here too, under its own name: what reached this server, uBlock
  // Origin let through. On a profile's first start uBlock Origin also fetches what isn't in
  // its folder (the list of the browser's language) from its CDNs, a 30-second timeout each on
  // a slow network: not this test's to wait for, so every host its assets.json names is a closed
  // port; the bundled lists still load.
  const cdns = Object.values(JSON.parse(fs.readFileSync(path.join(path.dirname(UBLOCK), 'assets/assets.json'), 'utf8')))
    .flatMap((v) => (v && typeof v === 'object' ? [...(v.cdnURLs || []), ...(typeof v.contentURL === 'string' ? [v.contentURL] : Array.isArray(v.contentURL) ? v.contentURL : [])] : []))
    .map((u) => /^https?:\/\/([^/]+)/.exec(u)?.[1]).filter(Boolean);
  assert.ok(cdns.length > 0, 'the CDNs of its lists are known');
  const args = ['--meridian-test-ublock', `--host-resolver-rules=MAP adblock.test 127.0.0.1:${port}, MAP adxcel.com 127.0.0.1:${port}, ${cdns.map((h) => `MAP ${h} 127.0.0.1:9`).join(', ')}`];
  // No page at the start: uBlock Origin compiles its lists in a second or two, and pages loading
  // meanwhile delayed that in this harness.
  let b = await launch([], { args });
  const ublock = async () => (await (await fetch(`${b.base}/json/list`)).json())
    .find((t) => t.type === 'background_page' && t.url.startsWith(`chrome-extension://${ID}/`));
  // Its lists compiled (readyToFilter, start.js). On a profile's first start uBlock Origin
  // restarts itself once (start.js, uBlock-issues 1547): its background page comes anew, the
  // same target or another, so what was seen of the old one counts for nothing, and a closed
  // target is found again. Its own scripts come first: its modules evaluate in the order of its
  // imports, and one imported from here ahead of them breaks its start.
  const ublockReady = async (ms) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const bg = await ublock();
      if (!bg) { await sleep(100); continue; }
      let t;
      try { t = await _targetForTest(bg.webSocketDebuggerUrl); } catch { await sleep(100); continue; }
      const ready = async (expr) => {
        for (; Date.now() < end; await sleep(100)) {
          if (t.closed) return false;
          try { if (await t.eval(expr)) return true; } catch { /* still loading */ }
        }
        return false;
      };
      // One expression: the page uBlock Origin restarts into is caught whole, not half-way.
      const done = await ready("document.readyState === 'complete' && (import('/js/background.js')).then((m) => m.default.readyToFilter)");
      t.close();
      if (done) return true;
      // Its page went (the restart): the one in its place is found again.
      if (t.closed && Date.now() < end) continue;
      return false;  // its page stayed and never got ready, or time is up
    }
    return false;
  };
  // b.waitFor() would see a promise, not its value: the setting is asked directly.
  const adblockIs = (on) => until(async () => (await b.eval(ADBLOCK)) === on, 10000);
  const open = async (n) => {
    reached.length = 0;
    await fetch(`${b.base}/json/new?${base}/page?${n}`, { method: 'PUT' });
    const p = await b.page(`${base}/page?${n}$`);
    try {
      await p.waitFor('window.ok === true');
      await settled(() => reached.length);
      return { hidden: await p.eval('getComputedStyle(document.getElementById("ad")).display === "none"'), adReached: reached.includes('/ad.js') };
    } finally { p.close(); }
  };
  const filteredPage = async (tag) => {
    assert.ok(await until(ublock, 10000), 'uBlock Origin is loaded');
    assert.ok(await ublockReady(30000), 'uBlock Origin has compiled its lists');
    return open(tag);
  };
  try {
    assert.deepEqual(await filteredPage('on'), { hidden: true, adReached: false }, 'uBlock Origin hides the slot and blocks the ad script');
    assert.ok(await adblockIs(true));
    // Off: the extension goes, a page is as the site made it.
    await setAdblock(b, false);
    assert.ok(await adblockIs(false), 'the switch is off');
    assert.ok(await until(async () => !(await ublock()), 10000), 'uBlock Origin is unloaded');
    assert.deepEqual(await open('off'), { hidden: false, adReached: true }, 'with blocking off the ad shows and loads');
    // On again, in the same session.
    await setAdblock(b, true);
    assert.ok(await adblockIs(true), 'the switch is on');
    assert.deepEqual(await filteredPage('again'), { hidden: true, adReached: false }, 'uBlock Origin is back');
    // After a restart with the switch off it is never loaded; turned on, it comes into the
    // session. The quit is the person's (the setting is written on the way out; a kill would
    // lose it).
    await setAdblock(b, false);
    assert.ok(await adblockIs(false), 'the switch is off');
    const profile = b.profile;
    await b.quit();
    b = await launch([], { profile, args });
    assert.equal(await until(ublock, 2000), false, 'uBlock Origin is not loaded at a start with the switch off');
    await settled(() => reached.length);  // the pages the start restores
    assert.deepEqual(await open('restart'), { hidden: false, adReached: true }, 'no filtering');
    await setAdblock(b, true);
    assert.ok(await adblockIs(true), 'the switch is on');
    assert.deepEqual(await filteredPage('after'), { hidden: true, adReached: false }, 'uBlock Origin comes when the switch is turned on');
  } finally { await b.close(); server.close(); }
});
