'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { I18N } = require('../public/js/i18n.js');
const sarvam = require('../src/sarvam.js');
const NLU = require('../public/js/nlu.js');

test('every language has all 15 screen labels', () => {
  for (const l of I18N.LANGS) assert.equal(l.ui.length, 15, l.code);
  assert.equal(I18N.t('bn', 'start'), 'কল করুন · Start call');
  assert.equal(I18N.t('en', 'start'), 'Start call');
  assert.equal(I18N.needsPivot('hi'), false);
  assert.equal(I18N.needsPivot('ta'), true);
});

test('card numbers keep their digit-by-digit spacing after translation', () => {
  const hi = 'आपने बोला — 4 7 2, 9 1 5, 3 0 6 8। क्या यह सही है?';
  assert.equal(I18N.restoreDigits(hi, 'আপনি বললেন 4729153068। এটা কি ঠিক?'), 'আপনি বললেন 4 7 2, 9 1 5, 3 0 6 8। এটা কি ঠিক?');
  // ordinary amounts are left alone
  assert.equal(I18N.restoreDigits('मनरेगा: 2810 रुपये', 'মনরেগা: 2810 টাকা'), 'মনরেগা: 2810 টাকা');
});

test('digits in other Indian scripts are understood', () => {
  assert.equal(NLU.extractDigits('৪৭২ ৯১৫ ৩০৬৮'), '4729153068');
  assert.equal(NLU.extractDigits('௪௭௨௯௧௫௩௦௬௮'), '4729153068');
});

test('translate and speak report key_not_set without a key', async () => {
  delete process.env.SARVAM_API_KEY;
  await assert.rejects(() => sarvam.translate('नमस्ते', 'hi-IN', 'bn-IN'), /key_not_set/);
  await assert.rejects(() => sarvam.speak('নমস্কার', 'bn-IN'), /key_not_set/);
});

test('translate sends the right request', async () => {
  process.env.SARVAM_API_KEY = 'k';
  const real = global.fetch;
  let sent;
  global.fetch = async (u, o) => { sent = { u, body: JSON.parse(o.body), key: o.headers['api-subscription-key'] }; return { ok: true, status: 200, text: async () => JSON.stringify({ translated_text: 'নমস্কার' }) }; };
  try {
    const r = await sarvam.translate('नमस्ते', 'hi-IN', 'bn-IN');
    assert.equal(r.text, 'নমস্কার');
    assert.equal(sent.u, 'https://api.sarvam.ai/translate');
    assert.equal(sent.body.numerals_format, 'international');
    assert.equal(sent.body.target_language_code, 'bn-IN');
    assert.equal(sent.key, 'k');
    await assert.rejects(() => sarvam.translate('x', 'hi-IN', 'xx-IN'), /bad_language/);
  } finally { global.fetch = real; delete process.env.SARVAM_API_KEY; }
});

test('speak retries with the older field name if the API rejects the first', async () => {
  process.env.SARVAM_API_KEY = 'k';
  const real = global.fetch;
  const bodies = [];
  global.fetch = async (u, o) => {
    const b = JSON.parse(o.body); bodies.push(b);
    if (b.language_code) return { ok: false, status: 422, text: async () => '{"error":"field"}' };
    return { ok: true, status: 200, text: async () => JSON.stringify({ audios: ['UklGRg=='] }) };
  };
  try {
    const r = await sarvam.speak('নমস্কার', 'bn-IN');
    assert.equal(r.audio, 'UklGRg==');
    assert.equal(bodies.length, 2);
    assert.equal(bodies[1].target_language_code, 'bn-IN');
  } finally { global.fetch = real; delete process.env.SARVAM_API_KEY; }
});
