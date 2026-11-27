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

  // ---------------------------------------------------------------- recorder (for Sarvam)
  // Records one utterance with simple voice-activity detection: waits for
  // speech, stops after ~1.2 s of quiet, gives up after 8 s with no speech.
  const Recorder = {
    supported: !!(root.navigator && navigator.mediaDevices && navigator.mediaDevices.getUserMedia && root.MediaRecorder),
    stream: null,
    ctx: null,
    abortFn: null,
    finishFn: null,
    PAUSE_MS: 2500, // quiet this long after speech = done
    deviceId: '', // '' = system default microphone
    raw: false, // true = turn off the browser's echo/noise processing
    NO_SOUND_RMS: 0.003, // a recording that never gets louder than this is silence

    pickMime() {
      const options = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/webm', 'audio/mp4'];
      for (const m of options) if (root.MediaRecorder.isTypeSupported && root.MediaRecorder.isTypeSupported(m)) return m;
      return '';
    },

    async ensureStream() {
      if (this.stream && this.stream.active && this.streamDevice === this.deviceId && this.streamRaw === this.raw) return this.stream;
      if (this.stream) this.stream.getTracks().forEach((t) => t.stop());
      const p = !this.raw;
      const audio = { echoCancellation: p, noiseSuppression: p, autoGainControl: p };
      if (this.deviceId) audio.deviceId = { exact: this.deviceId };
      this.stream = await navigator.mediaDevices.getUserMedia({ audio });
      this.streamDevice = this.deviceId;
      this.streamRaw = this.raw;
      return this.stream;
    },

    /**
     * Chrome keeps audio processing paused until the user clicks. Call this
     * directly inside a click handler so the level meter is never stuck at zero.
     */
    unlock() {
      const AC = root.AudioContext || root.webkitAudioContext;
      if (!AC) return;
      this.ctx = this.ctx || new AC();
      if (this.ctx.state === 'suspended') this.ctx.resume();
    },

    /** Microphones on this computer (names appear once permission is given). */
    async listMics() {
      if (!this.supported || !navigator.mediaDevices.enumerateDevices) return [];
      const all = await navigator.mediaDevices.enumerateDevices();
      return all.filter((d) => d.kind === 'audioinput').map((d, i) => ({ id: d.deviceId, label: d.label || ('Microphone ' + (i + 1)) }));
    },

    record(onLevel) {
      return new Promise((resolve) => {
        let settled = false;
        let mr = null;
        let poll = null;
        let src = null;
        const finish = (val) => {
          if (settled) return;
          settled = true;
          clearInterval(poll);
          try { if (src) src.disconnect(); } catch (e) { /* ignore */ }
          this.abortFn = null;
          this.finishFn = null;
          resolve(val);
        };
        this.abortFn = () => {
          try { if (mr && mr.state !== 'inactive') mr.stop(); } catch (e) { /* ignore */ }
          finish({ aborted: true });
        };
        this.ensureStream().then((stream) => {
          if (settled) return;
          const AC = root.AudioContext || root.webkitAudioContext;
          this.ctx = this.ctx || new AC();
          return (this.ctx.state === 'suspended' ? this.ctx.resume().catch(() => {}) : Promise.resolve()).then(() => stream);
        }).then((stream) => {
          if (settled) return;
          src = this.ctx.createMediaStreamSource(stream);
          const an = this.ctx.createAnalyser();
          an.fftSize = 1024;
          src.connect(an);
          const buf = new Float32Array(an.fftSize);
          const mime = this.pickMime();
          mr = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
          const chunks = [];
          mr.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
          let spoke = false;
          let peak = 0;
          // The caller pressed ✕: stop now and send whatever was recorded.
          this.finishFn = () => {
            spoke = true;
            try { if (mr.state !== 'inactive') mr.stop(); } catch (e) { /* ignore */ }
          };
          mr.onstop = () => {
            if (peak < this.NO_SOUND_RMS) return finish({ nosound: true, peak });
            if (!spoke) return finish({ silence: true });
            const type = (mr.mimeType || mime || 'audio/webm');
            finish({ blob: new Blob(chunks, { type }), mime: type, seconds: (Date.now() - started) / 1000 });
          };
          mr.start(250);
          const started = Date.now();
          // Background-noise level: track the quietest recent level, so a caller
          // who starts talking immediately is not mistaken for background noise.
          let floor = 0.01;
          let loudSince = 0;
          let speechStart = 0;
          let quietSince = 0;
          poll = setInterval(() => {
            an.getFloatTimeDomainData(buf);
            let sum = 0;
            for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
            const rms = Math.sqrt(sum / buf.length);
            if (rms > peak) peak = rms;
            if (onLevel) onLevel(rms);
            const now = Date.now();
            floor = rms < floor ? rms : floor + (rms - floor) * 0.002; // falls fast, rises very slowly
            const thr = Math.min(0.04, Math.max(0.01, floor * 3));
            if (!spoke) {
              if (rms > thr) {
                if (!loudSince) loudSince = now;
                if (now - loudSince > 120) { spoke = true; speechStart = now; }
              } else loudSince = 0;
              if (now - started > SILENCE_MS) mr.stop();
              return;
            }
            if (rms < thr) {
              if (!quietSince) quietSince = now;
              if (now - quietSince > this.PAUSE_MS) mr.stop();
            } else quietSince = 0;
            if (now - speechStart > 15000) mr.stop();
          }, 50);
        }).catch((err) => {
          finish({ error: err && err.name === 'NotAllowedError' ? 'not-allowed' : 'mic_unavailable' });
        });
      });
    },

    abort() {
      if (this.abortFn) this.abortFn();
    },

    finish() {
      if (this.finishFn) this.finishFn();
    },

    get active() {
      return !!this.abortFn;
    }
  };

  const Voice = {
    canListen: !!SR,
    browserCanListen: !!SR,
    recorderSupported: Recorder.supported,
    engine: 'browser', // 'browser' | 'sarvam'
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

    /** Listen with whichever engine is active. */
    listen() {
      return this.engine === 'sarvam' ? this.listenSarvam() : this.listenBrowser();
    },

    /**
     * Record one utterance and send it to our server, which forwards it to
     * Sarvam. Resolves like listenBrowser, or { sarvamFailed, detail }.
     */
    async listenSarvam() {
      this.stopListening();
      this.emit('listening');
      const r = await Recorder.record((lvl) => { if (this.onLevel) this.onLevel(lvl); });
      if (r.aborted || r.silence || r.error || r.nosound) {
        this.emit('idle');
        return r;
      }
      // Keep the last recording so it can be played back from the demo panel.
      if (this.lastAudioUrl) URL.revokeObjectURL(this.lastAudioUrl);
      this.lastAudioUrl = URL.createObjectURL(r.blob);
      this.lastAudioInfo = { seconds: r.seconds, kb: Math.round(r.blob.size / 1024), mime: r.mime };
      if (this.onRecording) this.onRecording(this.lastAudioUrl, this.lastAudioInfo);
      if (this.onInterim) this.onInterim('… (Sarvam is transcribing)');
      this.emit('transcribing');
      try {
        const res = await fetch('/api/stt', { method: 'POST', headers: { 'Content-Type': r.mime }, body: r.blob });
        const data = await res.json().catch(() => ({}));
        this.emit('idle');
        if (!res.ok) return { sarvamFailed: true, detail: data.error || ('HTTP ' + res.status) };
        if (this.onSarvamResult) this.onSarvamResult(data);
        return { text: (data.text || '').trim(), confidence: null, engine: 'sarvam', language: data.language };
      } catch (e) {
        this.emit('idle');
        return { sarvamFailed: true, detail: 'network' };
      }
    },

    /**
     * Listen for one utterance with the browser's speech recognition.
     * Resolves { text, confidence, alternatives } | { silence: true } | { error }.
     */
    listenBrowser() {
      return new Promise((resolve) => {
        if (!SR) return resolve({ error: 'unsupported' });
        if (this.rec) { try { this.rec.abort(); } catch (e) { /* ignore */ } this.rec = null; }
        Recorder.abort();
        const rec = new SR();
        this.rec = rec;
        rec.lang = this.lang;
        rec.interimResults = true;
        // Keep listening through short pauses (e.g. between card digits).
        rec.continuous = true;
        rec.maxAlternatives = 3;
        const finals = [];
        let alternatives = [];
        let heardAnything = false;
        let settled = false;
        let pauseTimer = null;
        const PAUSE_MS = 2500;
        const stopRec = () => { try { rec.stop(); } catch (e) { /* ignore */ } };
        const settle = (val) => {
          if (settled) return;
          settled = true;
          clearTimeout(noSpeechTimer);
          clearTimeout(pauseTimer);
          if (this.rec === rec) this.rec = null;
          this.emit('idle');
          resolve(val);
        };
        // Nothing at all for 8 s: treat as silence.
        const noSpeechTimer = setTimeout(() => { if (!heardAnything) { stopRec(); settle({ silence: true }); } }, SILENCE_MS);

        rec.onstart = () => this.emit('listening');
        rec.onresult = (e) => {
          heardAnything = true;
          clearTimeout(pauseTimer);
          pauseTimer = setTimeout(stopRec, PAUSE_MS);
          let interim = '';
          for (let i = e.resultIndex; i < e.results.length; i++) {
            const res = e.results[i];
            if (res.isFinal) {
              let c = typeof res[0].confidence === 'number' ? res[0].confidence : null;
              if (c === 0) c = null; // some browsers report 0 = unknown
              finals.push({ text: res[0].transcript, confidence: c });
              alternatives = Array.from(res).map((a) => ({ text: a.transcript, confidence: a.confidence }));
            } else {
              interim += res[0].transcript;
            }
          }
          if (this.onInterim) this.onInterim(finals.map((f) => f.text).join(' ') + ' ' + interim);
        };
        rec.onerror = (e) => {
          if (e.error === 'no-speech') settle({ silence: true });
          else if (e.error === 'aborted') settle({ aborted: true });
          else settle({ error: e.error || 'error' });
        };
        rec.onend = () => {
          const text = finals.map((f) => f.text).join(' ').replace(/\s+/g, ' ').trim();
          const confs = finals.map((f) => f.confidence).filter((c) => c !== null);
          const confidence = confs.length ? Math.min.apply(null, confs) : null;
          if (text) settle({ text, confidence, alternatives, engine: 'browser' });
          else settle(heardAnything ? { text: '', confidence: 0 } : { silence: true });
        };
        try {
          rec.start();
        } catch (e) {
          settle({ error: 'start_failed' });
        }
      });
    },

    /** The caller pressed ✕: stop listening now and use what was heard. */
    finishListening() {
      if (this.rec) { try { this.rec.stop(); } catch (e) { /* ignore */ } }
      Recorder.finish();
    },

    listMics() {
      return Recorder.listMics();
    },

    setMic(deviceId) {
      Recorder.deviceId = deviceId || '';
    },

    unlockAudio() {
      Recorder.unlock();
    },

    /**
     * Open the chosen microphone and report its level for a few seconds.
     * If nothing comes through with the browser's echo/noise processing on,
     * try once more with it off (some Windows drivers return silence otherwise).
     */
    async testMic(onLevel, ms) {
      Recorder.raw = false;
      let r = await this.measureMic(onLevel, ms);
      if (!r.hasSound) {
        Recorder.raw = true;
        const r2 = await this.measureMic(onLevel, ms);
        if (r2.hasSound) return Object.assign(r2, { rawFixed: true });
        Recorder.raw = false;
        r = Object.assign(r, { triedRaw: true });
      }
      return r;
    },

    async measureMic(onLevel, ms) {
      const stream = await Recorder.ensureStream();
      const AC = root.AudioContext || root.webkitAudioContext;
      Recorder.ctx = Recorder.ctx || new AC();
      if (Recorder.ctx.state === 'suspended') await Recorder.ctx.resume();
      const src = Recorder.ctx.createMediaStreamSource(stream);
      const an = Recorder.ctx.createAnalyser();
      an.fftSize = 1024;
      src.connect(an);
      const buf = new Float32Array(an.fftSize);
      let peak = 0;
      await new Promise((resolve) => {
        const t0 = Date.now();
        const iv = setInterval(() => {
          an.getFloatTimeDomainData(buf);
          let sum = 0;
          for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
          const rms = Math.sqrt(sum / buf.length);
          if (rms > peak) peak = rms;
          onLevel(rms);
          if (Date.now() - t0 > (ms || 4000)) { clearInterval(iv); resolve(); }
        }, 60);
      });
      try { src.disconnect(); } catch (e) { /* ignore */ }
      return { peak, hasSound: peak >= Recorder.NO_SOUND_RMS };
    },

    isListening() {
      return !!this.rec || Recorder.active;
    },

    stopListening() {
      Recorder.abort();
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
