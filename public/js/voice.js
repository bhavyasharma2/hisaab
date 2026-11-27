/*
 * voice.js — speech in and speech out, using only what the browser provides.
 *   Listening: Web Speech API (SpeechRecognition), Hindi (hi-IN) by default.
 *   Speaking:  speechSynthesis with a Hindi voice when available.
 *   Noise:     a generated crowd/market noise track for testing (WebAudio).
 * No API keys, no external services configured by us.
 */
(function (root) {
  'use strict';

  const SR = root.SpeechRecognition || root.webkitSpeechRecognition || null;
  const SILENCE_MS = 8000;

  const Voice = {
    canListen: !!SR,
    canSpeak: 'speechSynthesis' in root,
    lang: 'hi-IN',
    rec: null,
    speaking: false,
    onInterim: null,
    onState: null,
    voices: [],

    init() {
      if (this.canSpeak) {
        const load = () => { this.voices = root.speechSynthesis.getVoices() || []; };
        load();
        if (typeof root.speechSynthesis.addEventListener === 'function') {
          root.speechSynthesis.addEventListener('voiceschanged', load);
        }
      }
    },

    pickVoice(lang) {
      const want = lang === 'en' ? ['en-IN', 'en-GB', 'en-US', 'en'] : ['hi-IN', 'hi'];
      for (const w of want) {
        const v = this.voices.find((x) => x.lang && x.lang.toLowerCase().startsWith(w.toLowerCase()));
        if (v) return v;
      }
      return null;
    },

    voiceName() {
      const v = this.pickVoice('hi');
      return v ? v.name + ' (' + v.lang + ')' : 'default voice (no Hindi voice installed)';
    },

    /** Speak one line. Resolves when finished or cancelled. */
    speak(text, lang, slow) {
      return new Promise((resolve) => {
        if (!this.canSpeak || !text) return resolve();
        const u = new SpeechSynthesisUtterance(text);
        const v = this.pickVoice(lang);
        if (v) u.voice = v;
        u.lang = lang === 'en' ? 'en-IN' : 'hi-IN';
        u.rate = slow ? 0.72 : 0.92;
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          this.speaking = false;
          clearTimeout(guard);
          resolve();
        };
        // Some browsers never fire onend; never hang the call.
        const guard = setTimeout(finish, Math.max(4000, text.length * 140));
        u.onend = finish;
        u.onerror = finish;
        this.speaking = true;
        this.emit('speaking');
        root.speechSynthesis.speak(u);
      });
    },

    stopSpeaking() {
      if (this.canSpeak) root.speechSynthesis.cancel();
      this.speaking = false;
    },

    /**
     * Listen for one utterance.
     * Resolves { text, confidence, alternatives } | { silence: true } | { error }.
     */
    listen() {
      return new Promise((resolve) => {
        if (!SR) return resolve({ error: 'unsupported' });
        this.stopListening();
        const rec = new SR();
        this.rec = rec;
        rec.lang = this.lang;
        rec.interimResults = true;
        rec.continuous = false;
        rec.maxAlternatives = 3;
        let finalText = '';
        let confidence = null;
        let alternatives = [];
        let heardAnything = false;
        let settled = false;
        const settle = (val) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (this.rec === rec) this.rec = null;
          this.emit('idle');
          resolve(val);
        };
        let timer = setTimeout(() => { try { rec.stop(); } catch (e) { /* ignore */ } settle({ silence: true }); }, SILENCE_MS);

        rec.onstart = () => this.emit('listening');
        rec.onresult = (e) => {
          heardAnything = true;
          clearTimeout(timer);
          timer = setTimeout(() => { try { rec.stop(); } catch (err) { /* ignore */ } }, SILENCE_MS);
          let interim = '';
          for (let i = e.resultIndex; i < e.results.length; i++) {
            const res = e.results[i];
            if (res.isFinal) {
              finalText += res[0].transcript;
              confidence = typeof res[0].confidence === 'number' ? res[0].confidence : null;
              alternatives = Array.from(res).map((a) => ({ text: a.transcript, confidence: a.confidence }));
            } else {
              interim += res[0].transcript;
            }
          }
          if (this.onInterim) this.onInterim(finalText + interim);
        };
        rec.onerror = (e) => {
          if (e.error === 'no-speech') settle({ silence: true });
          else if (e.error === 'aborted') settle({ aborted: true });
          else settle({ error: e.error || 'error' });
        };
        rec.onend = () => {
          if (finalText.trim()) settle({ text: finalText.trim(), confidence, alternatives });
          else settle(heardAnything ? { text: '', confidence: 0 } : { silence: true });
        };
        try {
          rec.start();
        } catch (e) {
          settle({ error: 'start_failed' });
        }
      });
    },

    stopListening() {
      if (this.rec) {
        try { this.rec.abort(); } catch (e) { /* ignore */ }
        this.rec = null;
      }
    },

    emit(state) {
      if (this.onState) this.onState(state);
    }
  };

  // ---------------------------------------------------------------- noise
  // A market-like background: low rumble plus random "crowd" bursts.
  const Noise = {
    ctx: null,
    nodes: [],
    on: false,
    start() {
      if (this.on) return;
      const AC = root.AudioContext || root.webkitAudioContext;
      if (!AC) return;
      this.ctx = this.ctx || new AC();
      const ctx = this.ctx;
      const len = ctx.sampleRate * 4;
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      let last = 0;
      for (let i = 0; i < len; i++) {
        const white = Math.random() * 2 - 1;
        last = (last + 0.02 * white) / 1.02; // brown noise
        const burst = Math.sin(i / ctx.sampleRate * Math.PI * 2 * 0.7) > 0.6 ? white * 0.35 : 0; // crowd swells
        data[i] = last * 3.5 + burst;
      }
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const band = ctx.createBiquadFilter();
      band.type = 'bandpass';
      band.frequency.value = 900;
      band.Q.value = 0.4;
      const gain = ctx.createGain();
      gain.gain.value = 0.35;
      src.connect(band).connect(gain).connect(ctx.destination);
      src.start();
      this.nodes = [src, band, gain];
      this.on = true;
      if (ctx.state === 'suspended') ctx.resume();
    },
    stop() {
      for (const n of this.nodes) {
        try { if (n.stop) n.stop(); n.disconnect(); } catch (e) { /* ignore */ }
      }
      this.nodes = [];
      this.on = false;
    }
  };

  root.Voice = Voice;
  root.Noise = Noise;
})(typeof self !== 'undefined' ? self : this);
