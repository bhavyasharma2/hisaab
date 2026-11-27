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
const TIMEOUT_MS = 15000;
const MAX_AUDIO_BYTES = 2 * 1024 * 1024; // ~30 s of opus audio is far below this

function config() {
  const key = (process.env.SARVAM_API_KEY || '').trim();
  return {
    key,
    enabled: key.length > 0,
    model: process.env.SARVAM_STT_MODEL || 'saaras:v4',
    mode: process.env.SARVAM_STT_MODE || 'transcribe',
    language: process.env.SARVAM_STT_LANGUAGE || 'hi-IN',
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
async function transcribe(audio, mime, store) {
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
  form.append('language_code', cfg.language);
  if (cfg.model === 'saaras:v4' && cfg.keyterms) form.append('keyterms', JSON.stringify(baseKeyterms(store)));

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

module.exports = { transcribe, config, baseKeyterms, MAX_AUDIO_BYTES };
