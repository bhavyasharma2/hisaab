'use strict';
/*
 * sarvam.js — optional Sarvam AI speech-to-text.
 *
 * Only used when SARVAM_API_KEY is set. Without it the app uses the
 * browser's own speech recognition and this module reports "key not set".
 * The key stays on the server; the browser never sees it.
 *
 * Docs: POST https://api.sarvam.ai/speech-to-text (multipart, header
 * api-subscription-key). `keyterms` (saaras:v4 only) biases recognition
 * towards words we expect: scheme names, names, villages, yes/no.
 */

const ENDPOINT = 'https://api.sarvam.ai/speech-to-text';
const TRANSLATE_ENDPOINT = 'https://api.sarvam.ai/translate';
const TTS_ENDPOINT = 'https://api.sarvam.ai/text-to-speech';

// Languages a caller can use. Hindi is the engine's own language; the others
// are translated to Hindi on the way in and back on the way out.
const LANGS = ['hi-IN', 'en-IN', 'bn-IN', 'ta-IN', 'te-IN', 'gu-IN', 'pa-IN', 'od-IN', 'kn-IN', 'ml-IN', 'mr-IN'];
const TIMEOUT_MS = 15000;
const MAX_AUDIO_BYTES = 2 * 1024 * 1024; // ~30 s of opus audio is far below this

function config() {
  const key = (process.env.SARVAM_API_KEY || '').trim();
  return {
    key,
    enabled: key.length > 0,
    model: process.env.SARVAM_STT_MODEL || 'saaras:v4',
    mode: process.env.SARVAM_STT_MODE || 'codemix', // keeps English words in English letters
    language: process.env.SARVAM_STT_LANGUAGE || 'hi-IN',
    ttsModel: process.env.SARVAM_TTS_MODEL || 'bulbul:v3',
    ttsSpeaker: process.env.SARVAM_TTS_SPEAKER || 'priya',
    // Hint words can be switched off with SARVAM_KEYTERMS=off
    keyterms: (process.env.SARVAM_KEYTERMS || 'on').toLowerCase() !== 'off'
  };
}

function baseKeyterms(store) {
  // Only distinctive domain words. Short common words like "हाँ" / "नहीं" are left
  // out: as hints they can make the model output them for unclear audio.
  const terms = ['राशन', 'पेंशन', 'पीएम किसान', 'मनरेगा', 'शिकायत', 'हेल्पलाइन'];
  if (store && typeof store.keyterms === 'function') terms.push(...store.keyterms());
  return Array.from(new Set(terms)).filter((t) => t && t.length <= 64).slice(0, 50);
}

/**
 * Transcribe one utterance.
 * @param {Buffer} audio  recorded audio (webm/ogg/wav)
 * @param {string} mime   content type from the browser
 * @returns {Promise<{text, language, languageProbability}>}
 */
async function transcribe(audio, mime, store, langOverride) {
  const cfg = config();
  if (!cfg.enabled) {
    const e = new Error('key_not_set');
    e.status = 503;
    throw e;
  }
  if (!audio || !audio.length) {
    const e = new Error('empty_audio');
    e.status = 400;
    throw e;
  }
  if (audio.length > MAX_AUDIO_BYTES) {
    const e = new Error('audio_too_large');
    e.status = 413;
    throw e;
  }
  const type = (mime || 'audio/webm').split(';')[0];
  const ext = type.includes('ogg') ? 'ogg' : type.includes('wav') ? 'wav' : type.includes('mp4') ? 'm4a' : 'webm';
  const form = new FormData();
  form.append('file', new Blob([audio], { type }), 'speech.' + ext);
  form.append('model', cfg.model);
  form.append('mode', cfg.mode);
  const lang = LANGS.includes(langOverride) ? langOverride : cfg.language;
  form.append('language_code', lang);
  if (cfg.model === 'saaras:v4' && cfg.keyterms && lang === 'hi-IN') form.append('keyterms', JSON.stringify(baseKeyterms(store)));

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  let res;
  try {
    res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'api-subscription-key': cfg.key },
      body: form,
      signal: ctrl.signal
    });
  } catch (err) {
    const e = new Error(err.name === 'AbortError' ? 'sarvam_timeout' : 'sarvam_unreachable');
    e.status = 502;
    throw e;
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) {
    let detail = '';
    try { detail = (await res.text()).slice(0, 300); } catch (err) { /* ignore */ }
    const e = new Error('sarvam_error_' + res.status);
    e.status = 502;
    e.detail = detail;
    throw e;
  }
  const data = await res.json();
  return {
    bytes: audio.length,
    text: typeof data.transcript === 'string' ? data.transcript : '',
    language: data.language_code || null,
    languageProbability: typeof data.language_probability === 'number' ? data.language_probability : null
  };
}

function httpError(message, status, detail) {
  const e = new Error(message);
  e.status = status;
  if (detail) e.detail = detail;
  return e;
}

async function postJson(url, body, key) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'api-subscription-key': key, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: ctrl.signal
    });
    let data = null;
    let raw = '';
    try { raw = await res.text(); data = JSON.parse(raw); } catch (e) { /* not JSON */ }
    return { ok: res.ok, status: res.status, data, raw: raw.slice(0, 300) };
  } catch (err) {
    throw httpError(err.name === 'AbortError' ? 'sarvam_timeout' : 'sarvam_unreachable', 502);
  } finally {
    clearTimeout(timer);
  }
}

/** Translate text between Indian languages (numbers stay as 0-9). */
async function translate(text, source, target) {
  const cfg = config();
  if (!cfg.enabled) throw httpError('key_not_set', 503);
  if (!LANGS.includes(source) || !LANGS.includes(target)) throw httpError('bad_language', 400);
  const input = String(text || '').slice(0, 2000);
  if (!input.trim() || source === target) return { text: input };
  const r = await postJson(TRANSLATE_ENDPOINT, {
    input, source_language_code: source, target_language_code: target,
    model: 'sarvam-translate:v1', mode: 'formal', numerals_format: 'international'
  }, cfg.key);
  if (!r.ok || !r.data || typeof r.data.translated_text !== 'string') throw httpError('sarvam_error_' + r.status, 502, r.raw);
  return { text: r.data.translated_text };
}

/** Speak text in an Indian language. Returns base64 WAV. */
async function speak(text, lang) {
  const cfg = config();
  if (!cfg.enabled) throw httpError('key_not_set', 503);
  if (!LANGS.includes(lang)) throw httpError('bad_language', 400);
  const t = String(text || '').slice(0, 2400);
  if (!t.trim()) throw httpError('empty_text', 400);
  const body = { text: t, model: cfg.ttsModel, speaker: cfg.ttsSpeaker, pace: 0.9, speech_sample_rate: 22050 };
  // The field name differs between API versions; try the current one first.
  let r = await postJson(TTS_ENDPOINT, Object.assign({ language_code: lang }, body), cfg.key);
  if (!r.ok && (r.status === 400 || r.status === 422)) {
    r = await postJson(TTS_ENDPOINT, Object.assign({ target_language_code: lang }, body), cfg.key);
  }
  if (!r.ok || !r.data || !Array.isArray(r.data.audios) || !r.data.audios.length) throw httpError('sarvam_error_' + r.status, 502, r.raw);
  return { audio: r.data.audios.join(''), mime: 'audio/wav' };
}

module.exports = { transcribe, translate, speak, config, baseKeyterms, LANGS, MAX_AUDIO_BYTES };
