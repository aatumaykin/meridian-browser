// The i18n lint's decisions (no Chromium tree needed — CI runs this).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {dictKeys, scanTemplate, templateTexts} from './check_i18n.mjs';

// A whole .html.ts around the markup, scanned the way the lint does it.
const scan = (inner) => {
  const src = `import {html} from 'x';
export function getHtml() {
  return html\`<!--_html_template_start_-->
${inner}
<!--_html_template_end_-->\`;
}`;
  const out = [];
  for (const t of templateTexts(src)) {out.push(...scanTemplate(t));}
  return out;
};

test('templateTexts: the html template and its nested ones, not code strings', () => {
  const src = `const a = \`plain template\`;
const b = 'a \` b';
export function getHtml() {
  return html\`<div>\${cond ? html\`<b>x</b>\` : ''} text \${f("s")}</div>\`;
}`;
  assert.deepEqual(templateTexts(src), ['<b>x</b>', '<div>\u0001 text \u0001</div>']);
});

test('templateTexts: braces and nested strings inside an expression', () => {
  const src = 'html`a${g({x: `t${1}`}, "}")}b`';
  assert.deepEqual(templateTexts(src), ['t\u0001', 'a\u0001b']);
});

test('templateTexts: \\u and \\n escapes decode', () => {
  assert.deepEqual(templateTexts('html`\\u201c\\n\\` \\$x`'), ['\u201c\n` $x']);
});

test('product names stay, other Latin flags', () => {
  assert.deepEqual(scan('<span>Ask · Boost · Space · Today</span>'), []);
  assert.deepEqual(scan('<span>Send a report</span>'), [{kind: 'text', text: 'Send a report'}]);
});

test('title, placeholder and aria-label attributes', () => {
  const v = scan(
      '<input title="New chat" placeholder="Ask about this page…"\n     aria-label=\'Close (⌘J)\'>');
  assert.deepEqual(v.map((x) => x.kind).sort(), ['aria-label', 'placeholder', 'title']);
});

test('interpolated text is code, not a string', () => {
  assert.deepEqual(scan('<span>${label}</span>'), []);
  assert.deepEqual(scan('<span title="${title}">x</span>'), []);
});

test('comments and non-Latin text are not strings', () => {
  assert.deepEqual(scan('<!-- Send a report --><span>Отлично</span>'), []);
  assert.deepEqual(scan('<span>Новый чат</span>'), []);
});

test('mixed text flags by its Latin half', () => {
  assert.deepEqual(
      scan('<span>Нажми Send, чтобы отправить</span>'),
      [{kind: 'text', text: 'Нажми Send, чтобы отправить'}]);
});

test('dictKeys: quoted keys, one per line, comments skipped', () => {
  const keys = dictKeys(`// a comment\nexport const ru = {\n  'ask.send': 'Отправить',\n  'ask.stop': {\n    other: 'Стоп',\n  },\n};`);
  assert.deepEqual(keys, ['ask.send', 'ask.stop']);
});
