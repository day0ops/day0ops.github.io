#!/usr/bin/env node
// Prepares a built site (dist/) for serving under a PR preview prefix, and checks its links.
//
//   node scripts/pr-preview.mjs rewrite <dist-dir> <prefix>
//     - Prefixes root-relative href/src attributes with <prefix> (e.g. /pr-preview/<token>/).
//     - Adds <meta name="robots" content="noindex, nofollow"> to every HTML page.
//
//   node scripts/pr-preview.mjs check <dist-dir> <prefix>
//     - Fails (exit 1) if any local href/src under <prefix> does not resolve to a file.
//
// Production builds are not touched: this runs only on preview copies.

import { readdirSync, readFileSync, writeFileSync, statSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';

const [command, distDir, rawPrefix] = process.argv.slice(2);
if (!['rewrite', 'check'].includes(command) || !distDir || !rawPrefix) {
  console.error('usage: pr-preview.mjs <rewrite|check> <dist-dir> <prefix>');
  process.exit(2);
}

const prefix = `/${rawPrefix.replace(/^\/+|\/+$/g, '')}/`;

function htmlFiles(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...htmlFiles(p));
    else if (name.endsWith('.html')) out.push(p);
  }
  return out;
}

// Root-relative, not protocol-relative (//host) and not already prefixed.
const ATTR = /(\s(?:href|src)=")(\/(?!\/)[^"]*)(")/g;

function rewrite() {
  for (const file of htmlFiles(distDir)) {
    let html = readFileSync(file, 'utf8');
    html = html.replace(ATTR, (m, open, path, close) => {
      if (path.startsWith(prefix)) return m;
      return `${open}${prefix}${path.slice(1)}${close}`;
    });
    html = html.replace(
      /<head([^>]*)>/i,
      '<head$1><meta name="robots" content="noindex, nofollow">',
    );
    writeFileSync(file, html);
  }
  console.log(`rewrote ${htmlFiles(distDir).length} pages under ${prefix}`);
}

// For `check`, <dist-dir> is the staged root where the preview lives at <dist-dir>/<prefix>.
function resolvesTo(target) {
  const clean = target.split('#')[0].split('?')[0];
  const local = join(distDir, clean);
  const candidates = clean.endsWith('/')
    ? [join(local, 'index.html')]
    : [local, join(local, 'index.html')];
  return candidates.some((c) => existsSync(c) && statSync(c).isFile());
}

// Links already broken on production are listed in preview-known-broken.txt (paths without the prefix).
const knownBrokenFile = new URL('./preview-known-broken.txt', import.meta.url);
const knownBroken = new Set(
  existsSync(knownBrokenFile)
    ? readFileSync(knownBrokenFile, 'utf8')
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith('#'))
    : [],
);

function check() {
  const broken = new Set();
  let checked = 0;
  for (const file of htmlFiles(join(distDir, prefix))) {
    const html = readFileSync(file, 'utf8');
    for (const [, , path] of html.matchAll(ATTR)) {
      if (!path.startsWith(prefix)) continue;
      checked++;
      if (knownBroken.has(`/${path.slice(prefix.length)}`)) continue;
      if (!resolvesTo(path)) broken.add(`${relative(distDir, file)} -> ${path}`);
    }
  }
  if (broken.size) {
    console.error(`${broken.size} broken link(s) out of ${checked}:`);
    for (const b of broken) console.error(`  ${b}`);
    process.exit(1);
  }
  console.log(`all ${checked} local links under ${prefix} resolve`);
}

if (command === 'rewrite') rewrite();
else check();
