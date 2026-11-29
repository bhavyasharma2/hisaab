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
    sttLang: 'hi-IN', // language Sarvam should expect
    currentAudio: null,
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
      const want = lang === 'en' ? ['en-IN', 'en-GB', 'en-US', 'en']
        : lang === 'hi' || !lang ? ['hi-IN', 'hi']
          : [lang, lang.split('-')[0]];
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
        u.lang = lang === 'en' ? 'en-IN' : lang === 'hi' || !lang ? 'hi-IN' : lang;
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

    hasVoiceFor(lang) {
      return !!this.pickVoice(lang);
    },

    /** Play audio returned by Sarvam's voice (base64). Resolves when finished or stopped. */
    playAudio(base64, mime) {
      return new Promise((resolve) => {
        this.stopSpeaking();
        const a = new Audio('data:' + (mime || 'audio/wav') + ';base64,' + base64);
        this.currentAudio = a;
        this.speaking = true;
        this.emit('speaking');
        const done = () => {
          if (this.currentAudio === a) this.currentAudio = null;
          this.speaking = false;
          resolve();
        };
        a.onended = done;
        a.onerror = done;
        a.onpause = done;
        a.play().catch(done);
      });
    },

    stopSpeaking() {
      if (this.canSpeak) root.speechSynthesis.cancel();
      if (this.currentAudio) {
        try { this.currentAudio.pause(); } catch (e) { /* ignore */ }
        this.currentAudio = null;
      }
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
        const res = await fetch('/api/stt?lang=' + encodeURIComponent(this.sttLang), { method: 'POST', headers: { 'Content-Type': r.mime }, body: r.blob });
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
  // ---------------------------------------------------------------- market background noise
  // A synthesised bazaar, built live with WebAudio (no audio files): distant traffic rumble,
  // a crowd of voices talking in syllables, a vendor calling out, and random events —
  // auto-rickshaw and bike horns, a passing motorbike, a cycle bell, steel utensils.
  const Noise = {
    ctx: null,
    master: null,
    nodes: [],
    timers: [],
    on: false,
    level: 0.9,

    start() {
      if (this.on) return;
      const AC = root.AudioContext || root.webkitAudioContext;
      if (!AC) return;
      this.ctx = this.ctx || new AC();
      const ctx = this.ctx;
      if (ctx.state === 'suspended') ctx.resume();
      this.on = true;

      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -18;
      comp.ratio.value = 4;
      this.master = ctx.createGain();
      this.master.gain.setValueAtTime(0, ctx.currentTime);
      this.master.gain.linearRampToValueAtTime(this.level, ctx.currentTime + 1.5);
      this.master.connect(comp).connect(ctx.destination);

      // A short room/street reverb so voices sound like they are around you, not in your ear.
      this.verb = ctx.createConvolver();
      this.verb.buffer = this.impulse(1.6);
      const wet = ctx.createGain();
      wet.gain.value = 0.55;
      this.verb.connect(wet).connect(this.master);

      this.building = true;
      this.keep(comp, this.master, this.verb, wet);
      this.traffic();
      for (let i = 0; i < 9; i++) this.voice(i);
      this.building = false;
      this.vendor();
      this.events();
    },

    stop() {
      this.on = false;
      for (const t of this.timers) clearTimeout(t);
      this.timers = [];
      const ctx = this.ctx;
      const nodes = this.nodes;
      this.nodes = [];
      if (ctx && this.master) {
        try { this.master.gain.setTargetAtTime(0, ctx.currentTime, 0.15); } catch (e) { /* ignore */ }
      }
      setTimeout(() => {
        for (const n of nodes) {
          try { if (n.stop) n.stop(); } catch (e) { /* already stopped */ }
          try { n.disconnect(); } catch (e) { /* ignore */ }
        }
      }, 600);
    },

    // ---- helpers
    // Long-lived nodes are tracked so stop() can tear them down; one-shot sounds stop themselves.
    keep(...n) { if (this.building) this.nodes.push(...n); return n[0]; },
    later(fn, ms) {
      if (!this.on) return;
      this.timers.push(setTimeout(() => { if (this.on) fn(); }, ms));
      if (this.timers.length > 400) this.timers = this.timers.slice(-200);
    },
    rnd(a, b) { return a + Math.random() * (b - a); },
    pan(x) {
      const ctx = this.ctx;
      if (ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = x; return p; }
      return ctx.createGain();
    },
    /** Output bus for one sound: dry to master, some to reverb, panned. */
    bus(gainValue, panValue, wet) {
      const ctx = this.ctx;
      const g = ctx.createGain();
      g.gain.value = gainValue;
      const p = this.pan(panValue);
      g.connect(p);
      p.connect(this.master);
      const send = ctx.createGain();
      send.gain.value = wet;
      p.connect(send).connect(this.verb);
      this.keep(g, p, send);
      return g;
    },
    impulse(sec) {
      const ctx = this.ctx;
      const len = Math.floor(ctx.sampleRate * sec);
      const buf = ctx.createBuffer(2, len, ctx.sampleRate);
      for (let c = 0; c < 2; c++) {
        const d = buf.getChannelData(c);
        for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
      }
      return buf;
    },
    noiseBuffer(sec, brown) {
      const ctx = this.ctx;
      const len = Math.floor(ctx.sampleRate * sec);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const d = buf.getChannelData(0);
      let last = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        if (brown) { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; } else d[i] = w;
      }
      return buf;
    },

    // ---- distant traffic: low rumble that slowly swells and fades
    traffic() {
      const ctx = this.ctx;
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer(6, true);
      src.loop = true;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 320;
      const g = ctx.createGain();
      g.gain.value = 0.16;
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 0.07;
      const depth = ctx.createGain();
      depth.gain.value = 0.07;
      lfo.connect(depth).connect(g.gain);
      src.connect(lp).connect(g).connect(this.master);
      // a faint high hiss of the street (tyres, wind, shuffling feet)
      const hiss = ctx.createBufferSource();
      hiss.buffer = this.noiseBuffer(3, false);
      hiss.loop = true;
      const hp = ctx.createBiquadFilter();
      hp.type = 'bandpass';
      hp.frequency.value = 2500;
      hp.Q.value = 0.6;
      const hg = ctx.createGain();
      hg.gain.value = 0.025;
      hiss.connect(hp).connect(hg).connect(this.master);
      src.start(); lfo.start(); hiss.start();
      this.keep(src, lp, g, lfo, depth, hiss, hp, hg);
    },

    // ---- one person talking: a voiced source through two moving formants, in syllables
    voice(i) {
      const ctx = this.ctx;
      const female = i % 3 !== 0;
      const f0 = female ? this.rnd(185, 250) : this.rnd(100, 145);
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = f0;
      const vib = ctx.createOscillator();
      vib.frequency.value = this.rnd(4, 6);
      const vibDepth = ctx.createGain();
      vibDepth.gain.value = f0 * 0.015;
      vib.connect(vibDepth).connect(osc.frequency);

      const f1 = ctx.createBiquadFilter(); f1.type = 'bandpass'; f1.Q.value = 6;
      const f2 = ctx.createBiquadFilter(); f2.type = 'bandpass'; f2.Q.value = 8;
      const g1 = ctx.createGain(); g1.gain.value = 1;
      const g2 = ctx.createGain(); g2.gain.value = 0.5;
      const env = ctx.createGain(); env.gain.value = 0;
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2800;
      osc.connect(f1).connect(g1).connect(env);
      osc.connect(f2).connect(g2).connect(env);
      // near voices are louder and drier; far ones quieter and mostly reverb
      const near = i < 2;
      const out = this.bus(near ? 0.24 : this.rnd(0.09, 0.15), this.rnd(-0.9, 0.9), near ? 0.4 : 1.2);
      env.connect(lp).connect(out);
      osc.start(); vib.start();
      this.keep(osc, vib, vibDepth, f1, f2, g1, g2, env, lp);

      const VOWELS = [[750, 1250], [320, 2300], [350, 850], [480, 2000], [500, 900], [650, 1700]];
      const k = female ? 1.15 : 1;
      const spurt = () => {
        let t = ctx.currentTime + 0.05;
        const n = Math.floor(this.rnd(3, 14));
        let pitch = f0 * this.rnd(1.0, 1.12);
        for (let s = 0; s < n; s++) {
          const d = this.rnd(0.09, 0.24);
          const v = VOWELS[Math.floor(Math.random() * VOWELS.length)];
          f1.frequency.setTargetAtTime(v[0] * k, t, 0.02);
          f2.frequency.setTargetAtTime(v[1] * k, t, 0.02);
          pitch *= this.rnd(0.96, 1.03); // speech drifts down over a phrase
          osc.frequency.setTargetAtTime(pitch, t, 0.03);
          const peak = this.rnd(0.5, 1);
          env.gain.setTargetAtTime(peak, t, 0.015);
          env.gain.setTargetAtTime(0.05, t + d * 0.7, 0.025);
          t += d + (Math.random() < 0.2 ? this.rnd(0.05, 0.15) : 0.01);
        }
        env.gain.setTargetAtTime(0, t, 0.04);
        const total = (t - ctx.currentTime) * 1000;
        this.later(spurt, total + this.rnd(300, 2800));
      };
      this.later(spurt, this.rnd(0, 2500));
    },

    // ---- a vendor calling out a long, sing-song phrase every so often
    vendor() {
      const ctx = this.ctx;
      const call = () => {
        const t0 = ctx.currentTime + 0.05;
        const base = this.rnd(150, 200);
        const osc = ctx.createOscillator(); osc.type = 'sawtooth';
        const f1 = ctx.createBiquadFilter(); f1.type = 'bandpass'; f1.Q.value = 5;
        const f2 = ctx.createBiquadFilter(); f2.type = 'bandpass'; f2.Q.value = 7;
        const env = ctx.createGain(); env.gain.value = 0;
        const out = this.bus(0.2, this.rnd(-0.7, 0.7), 1.0);
        osc.connect(f1).connect(env); osc.connect(f2).connect(env); env.connect(out);
        // "aaa-loo le lo, ta-ma-tar" style contour: a few held notes that rise then fall
        const notes = [1, 1.25, 1.25, 1.12, 1.33, 1.0];
        const vowel = [[750, 1250], [350, 850], [480, 2000], [750, 1250], [500, 900], [750, 1250]];
        let t = t0;
        notes.forEach((m, j) => {
          const d = j === 4 ? 0.7 : this.rnd(0.22, 0.38);
          osc.frequency.setTargetAtTime(base * m, t, 0.04);
          f1.frequency.setTargetAtTime(vowel[j][0], t, 0.03);
          f2.frequency.setTargetAtTime(vowel[j][1], t, 0.03);
          env.gain.setTargetAtTime(0.9, t, 0.03);
          env.gain.setTargetAtTime(0.25, t + d * 0.85, 0.04);
          t += d;
        });
        env.gain.setTargetAtTime(0, t, 0.08);
        osc.start(t0); osc.stop(t + 0.6);
        this.keep(osc, f1, f2, env);
        this.later(call, this.rnd(6000, 14000));
      };
      this.later(call, this.rnd(2000, 5000));
    },

    // ---- random street events
    events() {
      const pick = () => {
        const r = Math.random();
        if (r < 0.32) this.horn();
        else if (r < 0.52) this.bike();
        else if (r < 0.68) this.bell();
        else this.clank();
        this.later(pick, this.rnd(1800, 6500));
      };
      this.later(pick, this.rnd(800, 2500));
    },

    horn() {
      const ctx = this.ctx;
      const out = this.bus(this.rnd(0.03, 0.06), this.rnd(-1, 1), 0.9);
      const f = this.rnd(380, 520);
      const beeps = Math.random() < 0.5 ? 1 : Math.floor(this.rnd(2, 4));
      let t = ctx.currentTime + 0.02;
      for (let b = 0; b < beeps; b++) {
        const d = beeps === 1 ? this.rnd(0.3, 0.7) : this.rnd(0.1, 0.18);
        for (const mult of [1, 1.26]) {
          const o = ctx.createOscillator(); o.type = 'square'; o.frequency.value = f * mult;
          const g = ctx.createGain(); g.gain.value = 0;
          const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2200;
          o.connect(lp).connect(g).connect(out);
          g.gain.setTargetAtTime(0.5, t, 0.01);
          g.gain.setTargetAtTime(0, t + d, 0.02);
          o.start(t); o.stop(t + d + 0.2);
          this.keep(o, g, lp);
        }
        t += d + 0.08;
      }
    },

    bike() {
      // a two-stroke motorbike / auto-rickshaw passing by: engine buzz with a Doppler drop
      const ctx = this.ctx;
      const t = ctx.currentTime + 0.02;
      const dur = this.rnd(2.5, 4);
      const o = ctx.createOscillator(); o.type = 'sawtooth';
      const f = this.rnd(55, 85);
      o.frequency.setValueAtTime(f * 1.12, t);
      o.frequency.linearRampToValueAtTime(f * 1.12, t + dur * 0.45);
      o.frequency.linearRampToValueAtTime(f * 0.88, t + dur * 0.6);
      const am = ctx.createOscillator(); am.type = 'square'; am.frequency.value = f / 2;
      const amg = ctx.createGain(); amg.gain.value = 0.3;
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 900;
      const g = ctx.createGain(); g.gain.value = 0.0001;
      am.connect(amg).connect(g.gain);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.5, t + dur * 0.5);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      const p = this.pan(0);
      if (p.pan) { const dir = Math.random() < 0.5 ? -1 : 1; p.pan.setValueAtTime(-0.9 * dir, t); p.pan.linearRampToValueAtTime(0.9 * dir, t + dur); }
      const out = ctx.createGain(); out.gain.value = 0.12;
      o.connect(lp).connect(g).connect(p).connect(out).connect(this.master);
      o.start(t); am.start(t); o.stop(t + dur + 0.1); am.stop(t + dur + 0.1);
      this.keep(o, am, amg, lp, g, p, out);
    },

    bell() {
      // cycle bell: two quick strikes of an inharmonic metallic ring
      const ctx = this.ctx;
      const out = this.bus(0.05, this.rnd(-0.8, 0.8), 0.8);
      const strikes = Math.floor(this.rnd(1, 3.99));
      for (let s = 0; s < strikes; s++) {
        const t = ctx.currentTime + 0.02 + s * 0.16;
        for (const [fr, a] of [[2900, 1], [4100, 0.5], [5600, 0.25]]) {
          const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = fr;
          const g = ctx.createGain();
          g.gain.setValueAtTime(a, t);
          g.gain.exponentialRampToValueAtTime(0.001, t + 0.5);
          o.connect(g).connect(out);
          o.start(t); o.stop(t + 0.55);
          this.keep(o, g);
        }
      }
    },

    clank() {
      // steel utensils / a scale pan being set down: short bright metallic hits
      const ctx = this.ctx;
      const out = this.bus(0.06, this.rnd(-0.8, 0.8), 1.0);
      const hits = Math.floor(this.rnd(1, 3.99));
      for (let h = 0; h < hits; h++) {
        const t = ctx.currentTime + 0.02 + h * this.rnd(0.09, 0.2);
        const base = this.rnd(700, 1400);
        for (const m of [1, 2.76, 5.4]) {
          const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = base * m;
          const g = ctx.createGain();
          g.gain.setValueAtTime(0.6 / m, t);
          g.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
          o.connect(g).connect(out);
          o.start(t); o.stop(t + 0.3);
          this.keep(o, g);
        }
      }
    },

  };


  root.Voice = Voice;
  root.Noise = Noise;
})(typeof self !== 'undefined' ? self : this);
