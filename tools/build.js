#!/usr/bin/env node
/*
 * Fat Frog release tool. Run from the repository root before every release:
 *
 *   node tools/build.js          update files, then report
 *   node tools/build.js --check  change nothing; fail if anything is out of step
 *
 * What it does:
 * 1. Copies lib/fat-frog-hub-client.js into every script between the markers
 *      // >>> fatfrog-client ... >>>   and   // <<< fatfrog-client <<<
 * 2. Copies the client's style kit (KIT_CSS) into the hub, scoped to the hub, between
 *      // >>> fatfrog-kit ... >>>   and   // <<< fatfrog-kit <<<
 * 3. Checks each script: @version matches the version given to FatFrogHubClient (and the
 *    hub's VERSION), @fatfrog-id matches the id given to FatFrogHubClient, and no private or
 *    invite-only script is in this public repository.
 * 4. Rebuilds versions.json from the scripts' headers, so it can't drift:
 *      @name, @version, @description          (standard)
 *      @fatfrog-id       permanent id (required)
 *      @fatfrog-icon     a symbol name from the client's FROG_SYMBOLS, or SVG path data
 *      @fatfrog-summary  short description for the hub's script list (optional)
 *      @fatfrog-notes    what changed in this version (optional)
 *      @fatfrog-visibility  public (default). Anything else is refused here.
 * 5. Builds each public script's Details page facts (the "about" block in versions.json) from
 *    its header and checks its details/<id>.md file and screenshots. See
 *    docs/script-details-standard.md. A script with missing or wrong details is still listed,
 *    but without a Details page (Lily Pad shows a plain Install button), and is reported below.
 *      @fatfrog-page            Page name | https://www.torn.com/...   (repeat for more pages;
 *                               "Everywhere" with no link for site-wide scripts)
 *      @fatfrog-key             none | public | minimal | limited | full | custom, then "optional"
 *                               if the script works without one
 *      @fatfrog-key-why         what the key is used for (needed unless none)
 *      @fatfrog-key-selections  e.g. user.bars, user.log (needed for custom)
 *      @fatfrog-tos-storage | -sharing | -purpose | -key | -level   the five ToS rows
 *      @fatfrog-site            host | why | link to that site's terms (one per outside site;
 *                               every @connect host other than Torn's must have one)
 *
 * No dependencies; needs Node 16 or later.
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const CHECK = process.argv.includes('--check');
const REPO_RAW = 'https://raw.githubusercontent.com/pawlshepherd/torn-fat-frog/main/';
const HUB_FILE = 'scripts/fat-frog-lily-pad.user.js';
const CLIENT_FILE = 'lib/fat-frog-hub-client.js';
const SCRIPT_DIRS = ['scripts']; // examples/ held Fat Frog Demo, removed 11 Dec 2026

const problems = [];
const changed = [];
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
function write(rel, text) {
  if (read(rel) === text) return;
  changed.push(rel);
  if (!CHECK) fs.writeFileSync(path.join(ROOT, rel), text);
}

// Replace the text between a start marker line and an end marker line, keeping the markers.
function replaceBlock(text, startRe, endRe, makeBody, rel) {
  const lines = text.split('\n');
  const a = lines.findIndex((l) => startRe.test(l));
  if (a < 0) return null;
  const b = lines.findIndex((l, i) => i > a && endRe.test(l));
  if (b < 0) { problems.push(`${rel}: start marker without an end marker`); return null; }
  const indent = lines[a].match(/^\s*/)[0];
  const body = makeBody(indent);
  return [...lines.slice(0, a + 1), body, ...lines.slice(b)].join('\n');
}

// Every value of a header key that can repeat (@fatfrog-page, @fatfrog-site, @connect).
function headerAll(text, key) {
  const m = text.match(/\/\/ ==UserScript==([\s\S]*?)\/\/ ==\/UserScript==/);
  if (!m) return [];
  return m[1].split('\n').map((l) => l.match(/^\/\/\s+@([\w-]+)\s+(.*?)\s*$/)).filter((x) => x && x[1] === key).map((x) => x[2]);
}

const detailNotes = [];
const KEY_LEVELS = ['none', 'public', 'minimal', 'limited', 'full', 'custom'];
const LONG_MAX = 500;
const TOS_ROWS = ['storage', 'sharing', 'purpose', 'key', 'level'];
const TORN_HOSTS = /(^|\.)torn\.com$/;
const IMG_MAX = 500 * 1024;

// The Details page facts for one script, or null (with notes) if anything required is missing.
function aboutFor(rel, id, text, h) {
  const miss = [];
  const pages = headerAll(text, 'fatfrog-page').map((v) => {
    const [name, url] = v.split('|').map((x) => x.trim());
    if (url && !/^https:\/\/www\.torn\.com\/\S*$/.test(url)) miss.push(`@fatfrog-page "${name}": link must start https://www.torn.com/`);
    if (!url && !/^everywhere$/i.test(name)) miss.push(`@fatfrog-page "${name}" has no link (only "Everywhere" may go without one)`);
    return url ? { name, url } : { name };
  });
  if (!pages.length) miss.push('no @fatfrog-page');

  const k = (h['fatfrog-key'] || '').toLowerCase().split(/\s+/).filter(Boolean);
  const level = k[0] || '';
  if (!KEY_LEVELS.includes(level)) miss.push(`@fatfrog-key must be one of ${KEY_LEVELS.join(', ')}`);
  const key = { level: KEY_LEVELS.includes(level) ? level : 'none', optional: k.includes('optional') };
  const why = h['fatfrog-key-why'] || '';
  if (level && level !== 'none' && !why) miss.push('@fatfrog-key-why is needed when a key is used');
  if (why) key.why = why;
  const sel = (h['fatfrog-key-selections'] || '').split(',').map((x) => x.trim()).filter(Boolean);
  if (level === 'custom' && !sel.length) miss.push('@fatfrog-key-selections is needed for a custom key');
  if (sel.length) key.selections = sel;

  const tos = {};
  TOS_ROWS.forEach((r) => { const v = h['fatfrog-tos-' + r]; if (v) tos[r] = v; else miss.push('no @fatfrog-tos-' + r); });

  const sites = headerAll(text, 'fatfrog-site').map((v) => {
    const [host, why, tosUrl] = v.split('|').map((x) => x.trim());
    if (!why) miss.push(`@fatfrog-site ${host}: say why it's contacted`);
    if (!tosUrl || !/^https:\/\/\S+$/.test(tosUrl)) miss.push(`@fatfrog-site ${host}: needs a link to that site's terms or privacy policy`);
    return { host: (host || '').toLowerCase(), why: why || '', tos: tosUrl || '' };
  });
  headerAll(text, 'connect').map((x) => x.toLowerCase()).forEach((host) => {
    if (TORN_HOSTS.test(host)) return;
    if (!sites.some((s) => host === s.host || host.endsWith('.' + s.host))) miss.push(`@connect ${host} has no @fatfrog-site line`);
  });

  const details = `details/${id}.md`;
  if (!fs.existsSync(path.join(ROOT, details))) miss.push(`no ${details}`);
  else {
    const md = read(details);
    if (md.trim().split(/\s+/).length < 40) miss.push(`${details} is very short (aim for 60 to 300 words)`);
    (md.match(/!\[[^\]]*\]\(([^)]*)\)/g) || []).forEach((tag) => {
      const src = tag.match(/\(([^)]*)\)/)[1];
      if (!/^img\/[a-z0-9-]{1,80}\.(png|jpe?g|webp)$/i.test(src)) { miss.push(`${details}: screenshot "${src}" must be img/<name>.png, .jpg or .webp`); return; }
      const f = path.join(ROOT, 'details', src);
      if (!fs.existsSync(f)) miss.push(`${details}: screenshot details/${src} not found`);
      else if (fs.statSync(f).size > IMG_MAX) miss.push(`${details}: screenshot details/${src} is over 500 KB`);
    });
    if (/<[a-z!/]/i.test(md)) miss.push(`${details}: contains HTML, which Lily Pad shows as plain text`);
  }

  // Lily Pad shows at most this many characters of each (LONG in the hub script).
  const tooLong = (name, v) => { if (v && v.length > LONG_MAX) problems.push(`${rel}: ${name} is ${v.length} characters, but Lily Pad only shows ${LONG_MAX}`); };
  tooLong('@fatfrog-key-why', why);
  TOS_ROWS.forEach((r) => tooLong('@fatfrog-tos-' + r, tos[r]));
  sites.forEach((s) => tooLong('@fatfrog-site ' + s.host, s.why));

  if (miss.length) { detailNotes.push(`${rel}: ${miss.join('; ')}`); return null; }
  return { pages, key, tos, sites, details };
}

function header(text) {
  const m = text.match(/\/\/ ==UserScript==([\s\S]*?)\/\/ ==\/UserScript==/);
  const h = {};
  if (!m) return h;
  m[1].split('\n').forEach((l) => {
    const x = l.match(/^\/\/\s+@([\w-]+)\s+(.*?)\s*$/);
    if (x && !(x[1] in h)) h[x[1]] = x[2];
  });
  return h;
}

// ---------- 1. the client ----------
const client = read(CLIENT_FILE).replace(/\s+$/, '');
const kitMatch = client.match(/const KIT_CSS = `([\s\S]*?)`;/);
if (!kitMatch) problems.push(`${CLIENT_FILE}: KIT_CSS not found`);
const symMatch = client.match(/const FROG_SYMBOLS = (\{[\s\S]*?\});/);
let SYMBOLS = {};
try { SYMBOLS = JSON.parse(symMatch[1]); } catch (e) { problems.push(`${CLIENT_FILE}: FROG_SYMBOLS could not be read (${e.message})`); }
const PATH_OK = /^[MmLlHhVvCcSsQqTtAaZz0-9.,\s-]{1,1500}$/;

const CLIENT_START = /\/\/ >>> fatfrog-client\b/;
const CLIENT_END = /\/\/ <<< fatfrog-client\b/;
const KIT_START = /\/\/ >>> fatfrog-kit\b/;
const KIT_END = /\/\/ <<< fatfrog-kit\b/;

// ---------- 2. the hub's scoped copy of the style kit ----------
{
  let hub = read(HUB_FILE);
  if (kitMatch) {
    const scoped = kitMatch[1].trim().split('\n').map((line) => {
      const i = line.indexOf('{');
      const sel = line.slice(0, i).split(',').map((x) => '#${NS}-modal ' + x.trim()).join(',');
      return sel + line.slice(i);
    }).join('\n');
    const out = replaceBlock(hub, KIT_START, KIT_END, (ind) => `${ind}const KIT_CSS = \`\n${scoped}\n\`;`, HUB_FILE);
    if (out === null) problems.push(`${HUB_FILE}: fatfrog-kit markers not found`);
    else { hub = out; write(HUB_FILE, hub); }
  }
}

// ---------- 3 + 4. scripts and versions.json ----------
const entries = {};
const files = SCRIPT_DIRS.filter((d) => fs.existsSync(path.join(ROOT, d))).flatMap((d) => fs.readdirSync(path.join(ROOT, d)).filter((f) => f.endsWith('.user.js')).map((f) => d + '/' + f));
for (const rel of files) {
  let text = read(rel);
  const isHub = rel === HUB_FILE;

  if (!isHub) {
    if (CLIENT_START.test(text)) {
      const out = replaceBlock(text, CLIENT_START, CLIENT_END,
        (ind) => client.split('\n').map((l) => (l.trim() ? ind + l : '')).join('\n'), rel);
      if (out !== null) { text = out; write(rel, text); }
    } else if (/function FatFrogHubClient\(/.test(text)) {
      problems.push(`${rel}: has a copy of the client without the fatfrog-client markers, so it can't be updated automatically`);
    }
  }

  const h = header(text);
  const id = h['fatfrog-id'];
  if (!id) { problems.push(`${rel}: missing // @fatfrog-id`); continue; }
  const vis = (h['fatfrog-visibility'] || 'public').toLowerCase();
  if (vis !== 'public') {
    problems.push(`${rel}: is marked "${vis}". Private and invite-only scripts must never be in this public repository.`);
    continue; // and never listed in versions.json
  }

  if (isHub) {
    const v = (text.match(/const VERSION = '([^']+)'/) || [])[1];
    if (v !== h.version) problems.push(`${rel}: @version ${h.version} but VERSION is ${v}`);
  } else if (/FatFrogHubClient\(\{/.test(text)) {
    const call = text.slice(text.lastIndexOf('FatFrogHubClient({'));
    const cv = (call.match(/version:\s*'([^']+)'/) || [])[1];
    const cid = (call.match(/id:\s*'([^']+)'/) || [])[1];
    if (cv !== h.version) problems.push(`${rel}: @version ${h.version} but FatFrogHubClient is given version ${cv}`);
    if (cid !== id) problems.push(`${rel}: @fatfrog-id ${id} but FatFrogHubClient is given id ${cid}`);
  }

  const icon = h['fatfrog-icon'] || '';
  const entry = {
    name: h.name,
    version: h.version,
    install: REPO_RAW + rel,
    notes: h['fatfrog-notes'] || '',
    description: (h['fatfrog-summary'] || h.description || '').slice(0, 140),
    visibility: 'public'
  };
  if (SYMBOLS[icon]) { entry.icon = icon; entry.iconPath = SYMBOLS[icon]; }
  else if (icon && PATH_OK.test(icon)) entry.iconPath = icon;
  else if (icon) problems.push(`${rel}: @fatfrog-icon "${icon.slice(0, 30)}" is neither a symbol name nor valid path data`);
  if (!isHub) { const about = aboutFor(rel, id, text, h); if (about) entry.about = about; }
  if (entries[id]) problems.push(`${rel}: id "${id}" is used by more than one script`);
  entries[id] = entry;
}

{
  const ids = Object.keys(entries).sort((a, b) => (a === 'fat-frog-hub' ? -1 : b === 'fat-frog-hub' ? 1 : a.localeCompare(b)));
  const old = (() => { try { return JSON.parse(read('versions.json')); } catch (e) { return {}; } })();
  const scripts = {};
  ids.forEach((id) => { scripts[id] = entries[id]; });
  // Keep the date unless something actually changed.
  const same = JSON.stringify(old.scripts) === JSON.stringify(scripts);
  const updated = same && old.updated ? old.updated : new Date().toISOString().slice(0, 10);
  if (problems.length) console.log('  versions.json NOT updated until the problems below are fixed');
  else write('versions.json', JSON.stringify({ updated, scripts }, null, 2) + '\n');
}

// ---------- report ----------
console.log(CHECK ? 'Fat Frog build check' : 'Fat Frog build');
console.log('  scripts: ' + Object.keys(entries).map((id) => `${id} ${entries[id].version}`).join(', '));
if (changed.length) console.log((CHECK ? '  out of step: ' : '  updated: ') + changed.join(', '));
else console.log('  everything already in step');
if (detailNotes.length) {
  console.log('  LISTED WITHOUT A DETAILS PAGE (see docs/script-details-standard.md):');
  detailNotes.forEach((p) => console.log('   - ' + p));
}
if (problems.length) {
  console.log('  PROBLEMS:');
  problems.forEach((p) => console.log('   - ' + p));
}
process.exit(problems.length || (CHECK && changed.length) ? 1 : 0);
