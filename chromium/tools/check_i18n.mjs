#!/usr/bin/env node
// New UI strings must go through t() (I18N_DESIGN.md): the Meridian panels
// translate screen by screen, and this lint keeps the frontier from moving
// back — no new Latin literal may appear in a WebUI template outside
// t('…'), and every string the parts have not reached yet must be listed in
// i18n_baseline.txt (a stale entry is an error too, so the list only
// shrinks). Product names stay Latin by design (Ask, Boost, Space…), and
// the dictionaries are checked: en is the source of the keys, ru carries
// them all, and t() may not name a key that exists nowhere.
//
//   node chromium/tools/check_i18n.mjs [--chromium <src>] [--json]
//        [--update-baseline]   rewrite i18n_baseline.txt from what it sees
//
// Scans <src>/chrome/browser/resources/webui_browser/**/*.html.ts for text
// nodes and title/placeholder/aria-label attributes with Latin runs of 3+
// letters outside ${…} (interpolated text is code, and keyText() keys live
// inside it), and checks meridian/strings/{en,ru}.ts plus every t() caller.
// <src> defaults to $CHROMIUM_DIR/src or ~/repos/chromium/src. Exit 1 when
// anything is found.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = (name) => {const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined;};
const SRC = opt('--chromium') ||
    path.join(process.env.CHROMIUM_DIR || path.join(os.homedir(), 'repos/chromium'), 'src');
const WEBUI = path.join(SRC, 'chrome/browser/resources/webui_browser');

// Names that stay Latin in every language (I18N_DESIGN.md, "Анти-цели").
const PRODUCTS = [
  'Mission Control', 'Workbench',
  'Ask', 'Boost', 'Space', 'Today', 'Peek', 'Pi', 'Claude', 'Meridian', 'Arc',
  'EasyList', 'Aperitif', 'Chromium', 'Chrome', 'ChatGPT', 'Gemini', 'Ollama',
];
const PRODUCT_RE = new RegExp(
    PRODUCTS.map((w) => `\\b${w.replace(/ /g, '\\s+')}\\b`).join('|'), 'g');

// A stand-in for an ${…} expression: no letters, keeps the text's shape.
const HOLE = '\u0001';

const fold = (s) => s.replace(/\s+/g, ' ').trim();
const clip = (s) => (s.length > 100 ? s.slice(0, 97) + '…' : s).replace(new RegExp(HOLE, 'g'), '{…}');

// Anything left to show after the product names and the interpolations?
function latin(displayed) {
  const rest = displayed.replace(PRODUCT_RE, ' ').replace(new RegExp(HOLE, 'g'), ' ');
  return /[A-Za-z]{3,}/.test(rest);
}

// Walks the source and returns the text of every template literal — the
// html`…` spans, including the ones nested inside ${…} — with each
// expression's characters replaced by HOLE, so the HTML can be read off the
// result. Escapes, nested braces, nested strings and nested templates are
// tracked by hand: a regex cannot do this. In plain code only a backtick
// right after `html` starts a template; other template literals there are
// code, not markup.
export function templateTexts(source) {
  const out = [];
  const stack = [];  // {tpl: 1, text} | {expr: depth} | {str: quote}
  let i = 0;
  const startsHtml = () => /html\s*$/.test(source.slice(Math.max(0, i - 8), i));
  while (i < source.length) {
    const c = source[i];
    const top = stack[stack.length - 1];
    if (top && top.str !== undefined) {  // Inside '…' or "…" in code.
      if (c === '\\') {i += 2; continue;}
      if (c === top.str) {stack.pop();}
      i++;
      continue;
    }
    if (top && top.expr !== undefined) {  // Inside ${…}.
      if (c === '{') {top.expr++; i++; continue;}
      if (c === '}') {
        if (--top.expr === 0) {stack.pop();}
        i++;
        continue;
      }
      if (c === '`') {stack.push({tpl: 1, text: ''}); i++; continue;}
      if (c === '\'' || c === '"') {stack.push({str: c}); i++; continue;}
      i++;
      continue;
    }
    if (top && top.tpl) {  // Reading a template's literal text.
      if (c === '\\') {
        const e = source[i + 1];
        if (e === 'u' && /^[0-9a-fA-F]{4}$/.test(source.slice(i + 2, i + 6))) {
          top.text += String.fromCharCode(parseInt(source.slice(i + 2, i + 6), 16));
          i += 6;
        } else if (e === 'n') {
          top.text += '\n';
          i += 2;
        } else {
          top.text += e === '\n' ? '\n' : e;
          i += 2;
        }
        continue;
      }
      if (c === '`') {out.push(top.text); stack.pop(); i++; continue;}
      if (c === '$' && source[i + 1] === '{') {
        top.text += HOLE;
        stack.push({expr: 1});
        i += 2;
        continue;
      }
      top.text += c;
      i++;
      continue;
    }
    // Plain code.
    if (c === '`') {
      if (startsHtml()) {
        stack.push({tpl: 1, text: ''});
      } else {
        stack.push({str: '`'});
      }
      i++;
      continue;
    }
    if (c === '\'' || c === '"') {stack.push({str: c}); i++; continue;}
    if (c === '/' && source[i + 1] === '/') {
      while (i < source.length && source[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && source[i + 1] === '*') {
      i += 2;
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) i++;
      i += 2;
      continue;
    }
    i++;
  }
  return out;
}

// One template's HTML → the Latin strings it would show. kind is the
// attribute the string lives in, or 'text' for a text node.
export function scanTemplate(html) {
  const found = [];
  const noComments = html.replace(/<!--[\s\S]*?-->/g, ' ');
  for (const m of noComments.matchAll(/\b(title|placeholder|aria-label)\s*=\s*(["'])([\s\S]*?)\2/g)) {
    const value = fold(m[3]);
    if (value && latin(value)) {found.push({kind: m[1], text: clip(value)});}
  }
  const text = fold(noComments.replace(/<[\s\S]*?>/g, ' '));
  if (latin(text)) {found.push({kind: 'text', text: clip(text)});}
  return found;
}

// Dictionary keys: every 'key': line of a strings/*.ts file.
export function dictKeys(source) {
  return [...source.matchAll(/^\s*'([^']+)':/gm)].map((m) => m[1]);
}

export function main() {
  const walk = (dir, out = []) => {
    for (const e of fs.readdirSync(dir, {withFileTypes: true})) {
      if (e.isDirectory()) {walk(path.join(dir, e.name), out);} else {out.push(path.join(dir, e.name));}
    }
    return out;
  };
  const files = walk(WEBUI).sort();
  const violations = [];
  for (const f of files.filter((f) => f.endsWith('.html.ts'))) {
    for (const tpl of templateTexts(fs.readFileSync(f, 'utf8'))) {
      for (const v of scanTemplate(tpl)) {
        violations.push({file: path.relative(SRC, f), kind: v.kind, text: v.text});
      }
    }
  }
  violations.sort((a, b) => `${a.file}\t${a.kind}\t${a.text}`.localeCompare(`${b.file}\t${b.kind}\t${b.text}`));

  const baselinePath = path.join(HERE, 'i18n_baseline.txt');
  if (argv.includes('--update-baseline')) {
    fs.writeFileSync(baselinePath, baselineText(violations));
    console.error(`${violations.length} entries written to i18n_baseline.txt`);
    return 0;
  }
  const allowed = new Set();
  for (const line of fs.readFileSync(baselinePath, 'utf8').split('\n')) {
    if (line.startsWith('#')) {continue;}
    const e = line.split('\t');
    if (e.length === 3) {allowed.add(`${e[0]}\t${e[1]}\t${e[2]}`);}
  }

  const seen = new Set(violations.map((v) => `${v.file}\t${v.kind}\t${v.text}`));
  const fresh = violations.filter((v) => !allowed.has(`${v.file}\t${v.kind}\t${v.text}`));
  const stale = [...allowed].filter((k) => !seen.has(k));

  // Dictionaries: en is the source of the keys, ru must carry them all, and
  // a t() call may not name a key that exists nowhere.
  const missing = [];
  const enPath = path.join(WEBUI, 'meridian/strings/en.ts');
  const ruPath = path.join(WEBUI, 'meridian/strings/ru.ts');
  if (fs.existsSync(enPath) && fs.existsSync(ruPath)) {
    const enKeys = dictKeys(fs.readFileSync(enPath, 'utf8'));
    const ruKeys = dictKeys(fs.readFileSync(ruPath, 'utf8'));
    for (const k of enKeys) {if (!ruKeys.includes(k)) {missing.push(`ru misses '${k}'`);}}
    for (const k of ruKeys) {if (!enKeys.includes(k)) {missing.push(`en misses '${k}'`);}}
    const known = new Set(enKeys);
    for (const f of files.filter((f) => f.endsWith('.ts') && !f.endsWith('.d.ts'))) {
      const src = fs.readFileSync(f, 'utf8');
      if (!/from '\.{1,2}(\/\.\.)*\/?i18n\.js'/.test(src) && !/from '\.\/strings\/(en|ru)\.js'/.test(src)) {continue;}
      if (/strings\/(en|ru)\.js/.test(src)) {continue;}
      for (const m of src.matchAll(/\bt\(\s*'([^']+)'/g)) {
        if (!known.has(m[1])) {missing.push(`${path.relative(SRC, f)} calls t('${m[1]}') that no dictionary has`);}
      }
    }
  }

  if (argv.includes('--json')) {
    console.log(JSON.stringify({violations: fresh, stale, dictionaries: missing}, null, 2));
  } else {
    for (const v of fresh) {console.error(`new Latin string: ${v.file} ${v.kind}: ${JSON.stringify(v.text)}`);}
    for (const s of stale) {const [f, k, t] = s.split('\t'); console.error(`stale baseline entry (translated? remove it): ${f} ${k}: ${JSON.stringify(t)}`);}
    for (const m of missing) {console.error(m);}
  }
  return fresh.length || stale.length || missing.length ? 1 : 0;
}

function baselineText(violations) {
  const header = `# UI strings the i18n parts (I18N_DESIGN.md) have not reached yet. Every entry
# leaves with the part that translates its screen; an entry that no longer
# matches is an error, so the list only shrinks. Regenerate with
# --update-baseline only to re-snapshot after a refresh moved files.
#   <file>\t<kind>\t<text as the lint saw it>
`;
  return header + violations.map((v) => `${v.file}\t${v.kind}\t${v.text}`).join('\n') + '\n';
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exit(main());
}
