#!/usr/bin/env node
// mint.mjs — BotGuard token minting, API only. No browser.
import { JSDOM } from 'jsdom';
import { parseChallengeData, BotGuardClient } from 'bgutils-js/botguard';
import { USER_AGENT } from 'bgutils-js/utils';

const REQUEST_KEY = '/JR8jsAkqotcKsEKhXic';
const MAPS_KEY    = 'AIzaSyBGb5fGAyC-pRcRU6MUHb__b_vKha71HRE';
const WAA_CREATE  = 'https://waa-pa.clients6.google.com/$rpc/google.internal.waa.v1.Waa/Create';

const [pageUrl, uaArg] = process.argv.slice(2);
const ua    = uaArg || USER_AGENT;
import { createHash } from 'node:crypto';
import fs from 'node:fs';
const COOKIE = process.env.COOKIE_FILE ? fs.readFileSync(process.env.COOKIE_FILE, 'utf8').trim() : '';
const ck = (n) => (COOKIE.match(new RegExp('(?:^|;\\s*)' + n + '=([^;]+)')) || [])[1];
function authHeaders() {
  if (!COOKIE) return {};
  const ts = Math.floor(Date.now() / 1000), o = 'https://www.google.com', parts = [];
  for (const [n, tag] of [['SAPISID', 'SAPISIDHASH'], ['__Secure-1PAPISID', 'SAPISID1PHASH'], ['__Secure-3PAPISID', 'SAPISID3PHASH']]) {
    const v = ck(n);
    if (v) parts.push(`${tag} ${ts}_${createHash('sha1').update(`${ts} ${v} ${o}`).digest('hex')}`);
  }
  return { cookie: COOKIE, 'x-goog-authuser': '0', ...(parts.length ? { authorization: parts.join(' ') } : {}) };
}
const referer = pageUrl || 'https://www.google.com/maps';

const dom = new JSDOM('<!DOCTYPE html><html lang="en"><head><title></title></head><body></body></html>', {
  url: referer, referrer: referer, userAgent: ua,
  runScripts: 'outside-only', pretendToBeVisual: true,
});
const w = dom.window;
const d = (o, k, v) => Object.defineProperty(o, k, { value: v, configurable: true });

d(w.navigator, 'hardwareConcurrency', 8); d(w.navigator, 'deviceMemory', 8);
d(w.navigator, 'languages', ['en-US', 'en']); d(w.navigator, 'webdriver', false);
d(w.navigator, 'platform', 'Win32'); d(w.navigator, 'vendor', 'Google Inc.');
d(w.screen, 'width', 1920); d(w.screen, 'height', 1080);
d(w.screen, 'availWidth', 1920); d(w.screen, 'availHeight', 1040); d(w.screen, 'colorDepth', 24);

const gl = {
  getParameter: (p) => p === 37445 ? 'Google Inc. (NVIDIA)'
    : p === 37446 ? 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)' : 8192,
  getExtension: () => ({}), getSupportedExtensions: () => [],
  getShaderPrecisionFormat: () => ({ rangeMin: 127, rangeMax: 127, precision: 23 }),
  getContextAttributes: () => ({}),
};
w.HTMLCanvasElement.prototype.getContext = function () { return gl; };
w.HTMLCanvasElement.prototype.toDataURL = () =>
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

Object.assign(globalThis, {
  window: w, document: w.document, location: w.location, origin: w.origin,
});
if (!Reflect.has(globalThis, 'navigator'))
  Object.defineProperty(globalThis, 'navigator', { value: w.navigator });

const ATTEMPTS = [
  ['jnn-pa', 'https://jnn-pa.googleapis.com/$rpc/google.internal.waa.v1.Waa/Create',
   'AIzaSyDyT5W0Jh49F30Pqqtyfdf7pDLFKLJoAnw'],
  ['waa-pa', WAA_CREATE, MAPS_KEY],
];

async function challenge() {
  const log = [];
  for (const [name, url, key] of ATTEMPTS) {
    let res;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json+protobuf', 'x-goog-api-key': key,
          'x-user-agent': 'grpc-web-javascript/0.1', origin: 'https://www.google.com',
          referer, 'user-agent': ua, ...authHeaders(),
        },
        body: JSON.stringify([REQUEST_KEY]),
      });
    } catch (e) {
      log.push(`${name}: net ${e.message}`);
      continue;
    }
    const text = await res.text();
    if (!res.ok) {
      log.push(`${name}: HTTP ${res.status} ${text.slice(0, 160)}`);
      continue;
    }
    let ch;
    try { ch = parseChallengeData(JSON.parse(text)); }
    catch (e) { log.push(`${name}: bad json ${text.slice(0, 120)}`); continue; }

    if (!ch.program || !ch.globalName) {
      log.push(`${name}: 200 but no program/globalName ${text.slice(0, 120)}`);
      continue;
    }
    if (!ch.interpreterJavascript) {
      const u = ch.interpreterUrl?.privateDoNotAccessOrElseTrustedResourceUrlWrappedValue;
      if (u) {
        const abs = u.startsWith('//') ? 'https:' + u : u;
        const s = await fetch(abs, { headers: { 'user-agent': ua, referer } });
        if (s.ok) ch.interpreterJavascript = { privateDoNotAccessOrElseSafeScriptWrappedValue: await s.text() };
        else log.push(`${name}: interpreter url HTTP ${s.status}`);
      }
    }
    if (ch.interpreterJavascript) return ch;
    log.push(`${name}: no interpreter script or url`);
  }
  throw new Error(log.join(' | '));
}

const ch = await challenge().catch((e) => { console.error('mint:', e.message); process.exit(1); });

new Function(ch.interpreterJavascript.privateDoNotAccessOrElseSafeScriptWrappedValue)();

const client = await BotGuardClient.create({
  program: ch.program, globalName: ch.globalName, globalObject: globalThis,
});


// Daemon: one JSON per line in {id, request}; out {id, token} | {id, error}.
// Token is bound to `request` exactly like Maps' own JS: snapshot([{request}, ...]).
import readline from 'node:readline';
if (COOKIE) {
  try {
    const t = await client.snapshot({}, 15000);
    const r = await fetch('https://waa-pa.clients6.google.com/$rpc/google.internal.waa.v1.Waa/Ping', {
      method: 'POST',
      headers: { 'content-type': 'application/json+protobuf', 'x-goog-api-key': MAPS_KEY,
        'x-user-agent': 'grpc-web-javascript/0.1', origin: 'https://www.google.com', referer, 'user-agent': ua, ...authHeaders() },
      body: JSON.stringify([REQUEST_KEY, t, 113, Math.floor(Math.random() * 2e9)]),
    });
    process.stderr.write(`ping ${r.status}\n`);
  } catch (e) { process.stderr.write(`ping fail ${e.message}\n`); }
}
process.stderr.write('ready\n');
const rl = readline.createInterface({ input: process.stdin });
let chain = Promise.resolve();
rl.on('line', (line) => {
  chain = chain.then(async () => {
    let msg;
    try { msg = JSON.parse(line); } catch { return; }
    try {
      const token = await client.snapshot({ contentBinding: { request: msg.request } }, 15000);
      process.stdout.write(JSON.stringify({ id: msg.id, token }) + '\n');
    } catch (e) {
      process.stdout.write(JSON.stringify({ id: msg.id, error: String(e && e.message || e) }) + '\n');
    }
  });
});
rl.on('close', () => process.exit(0));
