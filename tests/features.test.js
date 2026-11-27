'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createStore } = require('../src/store.js');
const sarvam = require('../src/sarvam.js');

test('slip: only the caller who filed it can open it; card is masked', () => {
  const db = createStore();
  const tok = db.verifyName('4729153068', 'कमला देवी').token;
  const { id } = db.fileComplaint(tok, { scheme: 'ration', unit: 'kg', due: 35, received: 30, recordGiven: 35 });
  const slip = db.getComplaint(tok, id);
  assert.equal(slip.card, 'XXXXXX3068');
  assert.equal(slip.shop, 'FPS-KLW-07');
  assert.equal(slip.shopName.en, 'Fair Price Shop 7, Kalwar');
  const other = db.verifyName('6183027451', 'रमेश मीणा').token;
  assert.equal(db.getComplaint(other, id), null);
  assert.equal(db.getComplaint('bad', id), null);
});

test('officials summary: grouped by shop, repeat pattern flagged, no names', () => {
  const db = createStore();
  let s = db.officialsSummary();
  const kalwar = s.shops.find((x) => x.shop === 'FPS-KLW-07');
  assert.equal(kalwar.flag, true);
  assert.equal(s.shops[0].shop, 'FPS-KLW-07');
  const before = kalwar.rationShort;
  const tok = db.verifyName('4729153068', 'कमला देवी').token;
  db.fileComplaint(tok, { scheme: 'ration', unit: 'kg', due: 35, received: 30, recordGiven: 35 });
  s = db.officialsSummary();
  assert.equal(s.shops.find((x) => x.shop === 'FPS-KLW-07').rationShort, before + 1);
  const json = JSON.stringify(s);
  assert.doesNotMatch(json, /कमला|Kamla|4729153068/);
});

test('sarvam: reports key_not_set without a key', async () => {
  delete process.env.SARVAM_API_KEY;
  assert.equal(sarvam.config().enabled, false);
  await assert.rejects(() => sarvam.transcribe(Buffer.from('x'), 'audio/webm'), /key_not_set/);
});

test('sarvam: sends the right request and reads the transcript', async () => {
  process.env.SARVAM_API_KEY = 'test-key';
  const realFetch = global.fetch;
  let seen = null;
  global.fetch = async (url, opts) => {
    seen = { url, opts };
    return { ok: true, json: async () => ({ transcript: 'मेरी पेंशन आई कि नहीं', language_code: 'hi-IN' }) };
  };
  try {
    const r = await sarvam.transcribe(Buffer.from('fake-audio'), 'audio/webm;codecs=opus', createStore());
    assert.equal(r.text, 'मेरी पेंशन आई कि नहीं');
    assert.equal(seen.url, 'https://api.sarvam.ai/speech-to-text');
    assert.equal(seen.opts.headers['api-subscription-key'], 'test-key');
    const form = seen.opts.body;
    assert.equal(form.get('model'), 'saaras:v4');
    const terms = JSON.parse(form.get('keyterms'));
    assert.ok(terms.includes('पेंशन') && terms.includes('कमला देवी') && terms.length <= 50);
    assert.equal(form.get('file').type, 'audio/webm');
  } finally {
    global.fetch = realFetch;
    delete process.env.SARVAM_API_KEY;
  }
});

test('sarvam: upstream error becomes a clean error', async () => {
  process.env.SARVAM_API_KEY = 'test-key';
  const realFetch = global.fetch;
  global.fetch = async () => ({ ok: false, status: 403, text: async () => 'invalid key' });
  try {
    await assert.rejects(() => sarvam.transcribe(Buffer.from('a'), 'audio/webm'), /sarvam_error_403/);
  } finally {
    global.fetch = realFetch;
    delete process.env.SARVAM_API_KEY;
  }
});

test('a repeat complaint for the same scheme and month is not double-counted', () => {
  const db = createStore();
  const tok = db.verifyName('4729153068', 'कमला देवी').token;
  const a = db.fileComplaint(tok, { scheme: 'ration', unit: 'kg', due: 35, received: 30, recordGiven: 35 });
  const b = db.fileComplaint(tok, { scheme: 'ration', unit: 'kg', due: 35, received: 30, recordGiven: 35 });
  assert.equal(b.id, a.id);
  assert.equal(b.duplicate, true);
  const c = db.fileComplaint(tok, { scheme: 'pension', unit: 'inr', due: 1000, received: 0, recordGiven: 0 });
  assert.notEqual(c.id, a.id);
});

test('sarvam: no yes/no hint words; keyterms can be switched off', async () => {
  const terms = sarvam.baseKeyterms(createStore());
  assert.ok(!terms.includes('हाँ') && !terms.includes('नहीं'));
  assert.equal(sarvam.config().mode, 'transcribe');
  process.env.SARVAM_API_KEY = 'k';
  process.env.SARVAM_KEYTERMS = 'off';
  const realFetch = global.fetch;
  let form = null;
  global.fetch = async (u, o) => { form = o.body; return { ok: true, json: async () => ({ transcript: 'x' }) }; };
  try {
    await sarvam.transcribe(Buffer.from('a'), 'audio/webm', createStore());
    assert.equal(form.get('keyterms'), null);
  } finally {
    global.fetch = realFetch;
    delete process.env.SARVAM_API_KEY;
    delete process.env.SARVAM_KEYTERMS;
  }
});
