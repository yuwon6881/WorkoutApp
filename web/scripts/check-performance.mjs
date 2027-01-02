import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gzipSync } from 'node:zlib';

const root = process.env.WORKOUT_BUILD_DIRECTORY ? resolve(process.env.WORKOUT_BUILD_DIRECTORY) : resolve(import.meta.dirname, '../dist');
const html = readFileSync(resolve(root, 'index.html'), 'utf8');
// A prefetched file waits until the page is idle, and a template's links are those of whichever page is
// opened (page-parts.ts), so neither is part of what every first load takes.
const initial = [...html.replace(/<link[^>]*rel="prefetch"[^>]*>|<template[^]*?<\/template>/g, '').matchAll(/(?:src|href)="(\/assets\/[^\"]+\.(?:js|css))"/g)]
  .map(match => ({ path: match[1], bytes: gzipSync(readFileSync(resolve(root, `.${match[1]}`))).length }));
const javascript = initial.filter(x => x.path.endsWith('.js')).reduce((total, x) => total + x.bytes, 0);
const css = initial.filter(x => x.path.endsWith('.css')).reduce((total, x) => total + x.bytes, 0);
// What a first load took on January 3 2027, with a little room for a fix. React is 72 KB of the JavaScript.
// Lower these when it shrinks. Before raising one, look for what can wait: a page's own code or style belongs
// in its file (app/lazyViews.ts), and what only an open workout needs beside the shell's timer (app/ShellRestTimer.tsx).
const limit = { javascript: 117500, css: 23500 };
console.log(JSON.stringify({ gzipBytes: { javascript, css }, limit }, null, 2));
if (javascript > limit.javascript || css > limit.css) {
  console.error('What every first load downloads has grown past its limit (scripts/check-performance.mjs).');
  process.exitCode = 1;
}
