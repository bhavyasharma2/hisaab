'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('../server.js');

let server;
let base;

test.before(async () => {
  server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = 'http://127.0.0.1:' + server.address().port;
});
test.after(() => new Promise((r) => server.close(r)));

const post = (p, body) => fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

test('home page is the app, not a default page', async () => {
  const r = await fetch(base + '/');
  assert.equal(r.status, 200);
  const html = await r.text();
  assert.match(html, /Hisaab/);
  assert.match(html, /js\/dialog\.js/);
});

test('static scripts are served with JS mime type', async () => {
  for (const f of ['/js/nlu.js', '/js/dialog.js', '/js/voice.js', '/js/app.js', '/css/styles.css']) {
    const r = await fetch(base + f);
    assert.equal(r.status, 200, f);
  }
  const r = await fetch(base + '/js/app.js');
  assert.match(r.headers.get('content-type'), /javascript/);
});

test('path traversal is blocked', async () => {
  const r = await fetch(base + '/..%2fserver.js');
  assert.ok(r.status === 403 || r.status === 404);
});

test('config says no keys are needed', async () => {
  const r = await (await fetch(base + '/api/config')).json();
  assert.equal(r.keysRequired, false);
});

test('household data needs card + name check first', async () => {
  let r = await fetch(base + '/api/household?token=nope');
  assert.equal(r.status, 401);

  r = await (await post('/api/verify-card', { card: '4729153068' })).json();
  assert.equal(r.found, true);
  r = await (await post('/api/verify-card', { card: '4729153069' })).json();
  assert.equal(r.found, false);

  r = await (await post('/api/verify-name', { card: '4729153068', name: 'सुरेश' })).json();
  assert.equal(r.match, 'no');
  assert.equal(r.token, undefined);

  r = await (await post('/api/verify-name', { card: '4729153068', name: 'कमला देवी' })).json();
  assert.equal(r.match, 'yes');
  const token = r.token;

  const h = await (await fetch(base + '/api/household?token=' + token)).json();
  assert.equal(h.head.en, 'Kamla Devi');
  assert.equal(h.schemes.ration.due, 35);

  let c = await post('/api/complaints', { token, scheme: 'ration', unit: 'kg', due: 35, received: 30, recordGiven: 35 });
  assert.equal(c.status, 201);
  const { id } = await c.json();
  assert.match(id, /^\d{4}$/);

  const list = await (await fetch(base + '/api/complaints?token=' + token)).json();
  assert.ok(list.complaints.some((x) => x.id === id));
  const again = await (await post('/api/complaints', { token, scheme: 'ration', unit: 'kg', due: 35, received: 30, recordGiven: 35 })).json();
  assert.equal(again.id, id);

  c = await post('/api/complaints', { token, scheme: 'lottery' });
  assert.equal(c.status, 400);
  c = await post('/api/complaints', { token: 'bad', scheme: 'ration' });
  assert.equal(c.status, 401);
});

test('bad JSON is a 400, unknown API is a 404', async () => {
  let r = await fetch(base + '/api/verify-card', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{oops' });
  assert.equal(r.status, 400);
  r = await fetch(base + '/api/nothing');
  assert.equal(r.status, 404);
});

test('speech endpoint says key not set when no Sarvam key', async () => {
  const r = await fetch(base + '/api/stt', { method: 'POST', headers: { 'Content-Type': 'audio/webm' }, body: Buffer.from('abc') });
  assert.equal(r.status, 503);
  assert.equal((await r.json()).error, 'key_not_set');
  const cfg = await (await fetch(base + '/api/config')).json();
  assert.equal(cfg.sarvam.enabled, false);
});

test('officials summary and slip pages are served', async () => {
  const s = await (await fetch(base + '/api/officials/summary')).json();
  assert.ok(s.total >= 10);
  for (const p of ['/officials.html', '/slip.html']) assert.equal((await fetch(base + p)).status, 200);
  const r = await fetch(base + '/api/complaints/slip?id=2604&token=nope');
  assert.equal(r.status, 404);
});

test('translate and tts endpoints say key not set without a key', async () => {
  for (const [p, b] of [['/api/translate', { text: 'नमस्ते', source: 'hi-IN', target: 'bn-IN' }], ['/api/tts', { text: 'নমস্কার', lang: 'bn-IN' }]]) {
    const r = await post(p, b);
    assert.equal(r.status, 503);
    assert.equal((await r.json()).error, 'key_not_set');
  }
});

test('landing page is served and links to the app', async () => {
  const r = await fetch(base + '/about.html');
  assert.equal(r.status, 200);
  const html = await r.text();
  assert.match(html, /Try the demo/);
  assert.match(html, /href="\/"/);
});
