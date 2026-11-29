/* app.js — wires the phone screen, the demo panel, voice and the dialog engine. */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  };

  // ---------------------------------------------------------------- API
  async function call(method, url, body) {
    const res = await fetch(url, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined
    });
    if (res.status === 401) return null;
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return res.json();
  }
  const api = {
    verifyCard: (card) => call('POST', '/api/verify-card', { card }),
    verifyName: (card, name) => call('POST', '/api/verify-name', { card, name }),
    getHousehold: (token) => call('GET', '/api/household?token=' + encodeURIComponent(token)),
    fileComplaint: (token, body) => call('POST', '/api/complaints', Object.assign({ token }, body)),
    listComplaints: async (token) => {
      const r = await call('GET', '/api/complaints?token=' + encodeURIComponent(token));
      return r ? r.complaints : null;
    }
  };

  // ---------------------------------------------------------------- state
  const conv = new window.Dialog.Conversation(api);
  let turnId = 0;
  let manualStop = false;
  let inCall = false;
  let timerHandle = null;
  let callStart = 0;
  let keypadBuffer = '';

  // ---------------------------------------------------------------- UI helpers
  function banner(msg, kind) {
    const b = $('banner');
    if (!msg) { b.hidden = true; return; }
    b.textContent = msg;
    b.className = 'banner ' + (kind || 'warn');
    b.hidden = false;
  }

  function scrollChat() {
    const c = $('chat');
    c.scrollTop = c.scrollHeight;
  }

  function addBot(lines, lang, shown) {
    lines.forEach((line, i) => {
      const b = el('div', 'bubble bot');
      b.appendChild(el('div', 'main', shown ? shown[i] : (lang === 'en' ? line.en : line.hi)));
      if (lang !== 'en') {
        const sub = el('div', 'sub', line.en);
        if (!$('showEn').checked) sub.hidden = true;
        b.appendChild(sub);
      }
      $('chat').appendChild(b);
    });
    scrollChat();
  }

  function addUser(text, confidence, via) {
    const b = el('div', 'bubble user');
    b.appendChild(el('div', 'main', text || '…'));
    const meta = [];
    if (via) meta.push(via);
    if (typeof confidence === 'number' && confidence > 0) meta.push('confidence ' + confidence.toFixed(2));
    if (meta.length) b.appendChild(el('div', 'sub', meta.join(' · ')));
    $('chat').appendChild(b);
    scrollChat();
  }

  /** Icon + label button; the label is hidden in the small phone view by CSS. */
  function setBtn(btn, icon, label) {
    btn.innerHTML = '';
    btn.appendChild(document.createTextNode(icon + ' '));
    btn.appendChild(el('span', 'lbl', label));
    btn.title = label;
  }

  function addSlipLink(slip) {
    const a = el('a', 'slip-link', '📄 ' + window.I18N.t(uiLang, 'slip'));
    a.href = '/slip.html?id=' + encodeURIComponent(slip.id) + '&token=' + encodeURIComponent(slip.token);
    a.target = '_blank';
    a.rel = 'noopener';
    $('chat').appendChild(a);
    scrollChat();
  }

  function setMic(state) {
    const btn = $('micBtn');
    btn.classList.toggle('listening', state === 'listening');
    btn.classList.toggle('speaking', state === 'speaking');
    // While listening the mic button becomes ✕: press it when done speaking.
    btn.querySelector('.mic-icon').textContent = state === 'listening' ? '✕' : '🎙️';
    btn.setAttribute('aria-label', state === 'listening' ? 'Done speaking' : 'Speak');
    const key = { listening: 'listening', speaking: 'speaking', thinking: 'thinking', transcribing: 'transcribing', translating: 'translating', idle: 'idle' }[state];
    $('micLabel').textContent = key ? window.I18N.t(uiLang, key) : '';
    micState = state;
  }

  function showKeypad(show) {
    $('keypad').hidden = !show;
    if (show) {
      keypadBuffer = '';
      $('keypadDisplay').textContent = '';
    }
  }

  function startTimer() {
    callStart = Date.now();
    clearInterval(timerHandle);
    timerHandle = setInterval(() => {
      const s = Math.floor((Date.now() - callStart) / 1000);
      $('callTimer').textContent = String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
    }, 500);
  }

  // ---------------------------------------------------------------- panel
  const SCHEME_LABEL = { ration: 'Ration (PDS)', pension: 'Pension', pmkisan: 'PM Kisan', mgnrega: 'MGNREGA' };

  function renderDebug(d) {
    if (!d || !$('dHeard')) return; // the debug panel is optional
    if (d.text !== undefined) $('dHeard').textContent = d.text || '(nothing)';
    if (d.event === 'keypad') $('dHeard').textContent = 'keypad: ' + d.keypad;
    const c = typeof d.confidence === 'number' ? d.confidence : null;
    $('dConf').textContent = c === null ? (d.text !== undefined ? 'not given by browser' : '—') : c.toFixed(2) + (c < window.Dialog.CONF_OK ? ' — low, will confirm' : '');
    $('dConfBar').style.width = (c === null ? 0 : Math.round(c * 100)) + '%';
    $('dConfBar').className = c !== null && c < window.Dialog.CONF_OK ? 'low' : '';
    if (d.lang) $('dLang').textContent = d.lang === 'en' ? 'English' : 'Hindi / Hinglish / dialect';
    if (d.dialect) $('dDialect').textContent = d.dialect.length ? d.dialect.join(', ') : 'none';
    if (d.intent) $('dIntent').textContent = d.intent.replace(/_/g, ' ');
    if (d.schemes) $('dSchemes').textContent = d.schemes.length ? d.schemes.map((s) => s.endsWith('~') ? s.slice(0, -1) + ' (fuzzy match)' : s).join(', ') : 'none';
    if (d.quantity !== undefined) $('dQty').textContent = d.quantity ? d.quantity.value + ' ' + (d.quantity.unit || '') + (d.quantity.shortfall ? ' (short by)' : '') : '—';
  }

  const STATE_NAME = { RJ: 'Rajasthan', TN: 'Tamil Nadu', UP: 'Uttar Pradesh', MP: 'Madhya Pradesh', AP: 'Andhra Pradesh' };
  function renderRecords() {
    const h = conv.household;
    const box = $('records');
    box.innerHTML = '';
    if (!h) {
      box.className = 'records muted';
      box.textContent = 'Not verified yet.';
      return;
    }
    box.className = 'records';
    box.appendChild(el('p', 'who', h.head.en + ' · card ' + h.card + ' · ' + h.village.en + ' · ' + (STATE_NAME[h.state] || 'Rajasthan') + ' · ' + h.month.en));
    if (h.state && $('stateSel').value !== h.state) $('stateSel').value = h.state;
    const t = el('table');
    const head = el('tr');
    ['Scheme', 'Due', 'Records show', 'Gap'].forEach((x) => head.appendChild(el('th', '', x)));
    t.appendChild(head);
    for (const k of ['ration', 'pension', 'pmkisan', 'mgnrega']) {
      const s = h.schemes[k];
      const tr = el('tr');
      tr.appendChild(el('td', '', SCHEME_LABEL[k]));
      if (!s || !s.enrolled) {
        tr.appendChild(el('td', 'muted', 'not enrolled'));
        tr.appendChild(el('td', ''));
        tr.appendChild(el('td', ''));
      } else if (k === 'ration') {
        tr.appendChild(el('td', '', s.due + ' kg'));
        tr.appendChild(el('td', '', s.given + ' kg given'));
        tr.appendChild(el('td', s.given < s.due ? 'gap' : 'ok', s.given < s.due ? (s.due - s.given) + ' kg' : '—'));
      } else if (k === 'pension') {
        tr.appendChild(el('td', '', '₹' + s.amount + ' on ' + s.dueDay));
        tr.appendChild(el('td', '', s.credited ? 'credited on ' + s.creditedDay : 'not credited'));
        tr.appendChild(el('td', s.credited ? 'ok' : 'gap', s.credited ? '—' : '₹' + s.amount));
      } else if (k === 'pmkisan') {
        tr.appendChild(el('td', '', '₹' + s.amount + ' (instalment ' + s.instalment + ')'));
        tr.appendChild(el('td', '', s.status === 'credited' ? 'credited ' + s.date.en : 'on hold: ' + s.reason.en));
        tr.appendChild(el('td', s.status === 'credited' ? 'ok' : 'gap', s.status === 'credited' ? '—' : '₹' + s.amount));
      } else {
        tr.appendChild(el('td', '', '₹' + s.due + ' (' + s.days + ' days)'));
        tr.appendChild(el('td', '', '₹' + s.paid + ' paid'));
        tr.appendChild(el('td', s.paid < s.due ? 'gap' : 'ok', s.paid < s.due ? '₹' + (s.due - s.paid) : '—'));
      }
      t.appendChild(tr);
    }
    box.appendChild(t);
  }

  const TRY = {
    '4729153068': 'Hindi. Records say 35 kg given: say “मुझे सिर्फ़ 30 किलो मिला”. Ask “विधवा पेंशन क्यों नहीं आई?”',
    '6183027451': 'Hindi. MGNREGA wages pending; ask “मेरी शिकायत का क्या हुआ?”',
    '3056718294': 'English, Tamil Nadu. “I was given 15 kg but 20 kg was due.” Ask “why is my PM Kisan on hold?” Helplines come out as Tamil Nadu\'s.',
    '7340968215': 'Hinglish. MGNREGA not paid at all: “narega ki majdoori nahi mili”',
    '8251603947': 'Everything arrived — try “sab mila” or ask “pension kab aayi?”',
    '9163720584': 'English. All fine: “did my PM Kisan come?”, then “thank you”',
    '2478135096': 'Marwari. “म्हारी पेंशन कोनी आई” or “pension kyun nahi aayi?” — PM Kisan held: bank not linked'
  };

  async function loadCallers() {
    try {
      const r = await call('GET', '/api/demo/callers');
      const tb = $('callers');
      tb.innerHTML = '';
      r.callers.forEach((c, i) => {
        const tr = el('tr', i >= 3 ? 'extra' : '');
        tr.appendChild(el('td', 'mono', window.NLU.groupDigits(c.card)));
        tr.appendChild(el('td', '', c.head.hi + ' (' + c.head.en + ')'));
        tr.appendChild(el('td', 'muted', TRY[c.card] || ''));
        tb.appendChild(tr);
      });
      $('moreCallers').textContent = 'Show all ' + r.callers.length + ' test families ▾';
      $('moreCallers').hidden = r.callers.length <= 3;
    } catch (e) {
      banner('Could not load test callers: ' + e.message);
    }
  }

  // ---------------------------------------------------------------- caller language
  let uiLang = 'hi';
  let micState = 'idle';

  /** Is the conversation going through translation right now? */
  function pivotActive() {
    return window.I18N.needsPivot(uiLang) && sarvamEnabled;
  }

  async function translate(text, source, target) {
    const r = await call('POST', '/api/translate', { text, source, target });
    return r && typeof r.text === 'string' ? r.text : text;
  }

  /** Translate the engine's Hindi lines into the caller's language, one per line. */
  async function translateLines(lines, bcp) {
    const hindi = lines.map((l) => l.hi);
    let out = (await translate(hindi.join('\n'), 'hi-IN', bcp)).split('\n').map((x) => x.trim()).filter(Boolean);
    if (out.length !== hindi.length) out = await Promise.all(hindi.map((h) => translate(h, 'hi-IN', bcp)));
    return out.map((t, i) => window.I18N.restoreDigits(hindi[i], t));
  }

  function applyLanguage() {
    const L = window.I18N;
    $('idleHi').textContent = L.t(uiLang, 'helpline', false);
    $('idleEn').textContent = L.t(uiLang, 'desc', false);
    $('startBtn').textContent = L.t(uiLang, 'start');
    $('endBtn').textContent = L.t(uiLang, 'end');
    setBtn($('expandBtn'), document.body.classList.contains('expanded') ? '⤡' : '⤢', document.body.classList.contains('expanded') ? L.t(uiLang, 'exitTablet', false) : L.t(uiLang, 'tablet', false));
    $('callStatus').textContent = inCall ? L.t(uiLang, 'onCall', false) + ' · Hisaab' : L.t(uiLang, 'helpline', false);
    document.documentElement.lang = uiLang;
    setMic(micState);
    // Speech recognition language for each engine.
    const bcp = L.get(uiLang).bcp;
    window.Voice.sttLang = pivotActive() || uiLang === 'en' ? bcp : 'hi-IN';
    window.Voice.lang = uiLang === 'en' ? 'en-IN' : 'hi-IN';
    if (L.needsPivot(uiLang) && !sarvamEnabled) {
      banner(L.get(uiLang).name + ': screen labels are translated, but speaking and hearing this language needs the Sarvam key on the server (SARVAM_API_KEY). The conversation continues in Hindi.');
    } else if (L.needsPivot(uiLang)) {
      banner(null);
    }
  }

  // ---------------------------------------------------------------- conversation loop
  async function process(ev) {
    const my = ++turnId;
    window.Voice.stopListening();
    window.Voice.stopSpeaking();
    setMic('thinking');
    const r = await conv.handle(ev);
    if (my !== turnId) return;
    renderDebug(r.debug);
    if ($('dState')) $('dState').textContent = r.state.replace(/_/g, ' ');
    renderRecords();
    const speakLang = uiLang === 'en' ? 'en' : r.lang;
    let shown = null;
    if (pivotActive() && r.say.length) {
      setMic('translating');
      try {
        shown = await translateLines(r.say, window.I18N.get(uiLang).bcp);
      } catch (e) {
        banner('Translation failed (' + e.message + '). Showing Hindi for this reply.');
      }
      if (my !== turnId) return;
    }
    const cut = r.slip && r.slipAfter && r.slipAfter < r.say.length ? r.slipAfter : 0;
    if (cut) {
      // Complaint lines, then its slip, then the follow-up answer as its own bubble.
      addBot(r.say.slice(0, cut), speakLang, shown ? shown.slice(0, cut) : null);
      addSlipLink(r.slip);
      addBot(r.say.slice(cut), speakLang, shown ? shown.slice(cut) : null);
    } else {
      addBot(r.say, speakLang, shown);
      if (r.slip) addSlipLink(r.slip);
    }
    showKeypad(r.expect === 'keypad');
    setMic('speaking');
    if (shown) {
      await speakTranslated(shown.join(' '), window.I18N.get(uiLang).bcp, my);
    } else {
      for (const line of r.say) {
        if (my !== turnId) return;
        await window.Voice.speak(speakLang === 'en' ? line.en : line.hi, speakLang, !!r.slow);
      }
    }
    if (my !== turnId) return;
    if (r.expect === 'end') {
      endCall(false);
      return;
    }
    setMic('idle');
    // When the keypad is offered, wait for the caller to type (or tap the mic) instead of listening again.
    if (r.expect === 'keypad') return;
    if ($('autoListen').checked && window.Voice.canListen) listenTurn(my);
  }

  /** Speak a translated reply: Sarvam's voice first, then a browser voice for that language. */
  async function speakTranslated(text, bcp, my) {
    try {
      const r = await call('POST', '/api/tts', { text, lang: bcp });
      if (my !== turnId) return;
      if (r && r.audio) return window.Voice.playAudio(r.audio, r.mime);
    } catch (e) { /* fall through to the browser voice */ }
    if (my !== turnId) return;
    if (window.Voice.hasVoiceFor(bcp)) return window.Voice.speak(text, bcp, false);
  }

  async function listenTurn(my) {
    manualStop = false;
    setMic('listening');
    $('interim').textContent = '';
    const res = await window.Voice.listen();
    $('levelWrap').hidden = true;
    if (my !== turnId || !inCall) return;
    $('interim').textContent = '';
    if (res.aborted) return;
    const stoppedByHand = manualStop;
    manualStop = false;
    // The caller pressed ✕ without saying anything: just stop, don't nag or restart.
    if (stoppedByHand && (res.silence || res.nosound || (typeof res.text === 'string' && !res.text.trim()))) {
      setMic('idle');
      return;
    }
    if (res.error) {
      setMic('idle');
      if (res.error === 'not-allowed' || res.error === 'service-not-allowed') {
        banner('Microphone is blocked. Allow the microphone for this site, or type below in the demo panel.');
      } else if (res.error === 'network') {
        banner('Speech recognition needs an internet connection in this browser. You can type below in the demo panel.');
      } else if (res.error !== 'unsupported') {
        banner('Speech recognition error: ' + res.error + '. Tap the mic to try again.');
      }
      return;
    }
    if (res.nosound) {
      // The microphone delivered silence: don't send it anywhere, explain instead.
      banner('No sound is reaching the app from your microphone. In Settings, pick a different microphone and press “Test mic”. Also check that no other app (for example a dictation app) is holding the microphone.');
      return process({ type: 'utterance', text: '', confidence: 0 });
    }
    if (res.sarvamFailed) {
      // Never leave the caller stuck: switch to the browser engine and ask again.
      banner('Sarvam speech recognition failed (' + res.detail + '). Switched to browser speech recognition.');
      $('engineSel').value = 'browser';
      applyEngine();
      return process({ type: 'utterance', text: '', confidence: 0 });
    }
    if (res.silence) return process({ type: 'silence' });
    const via = res.engine === 'sarvam' ? 'voice · Sarvam' : 'voice · browser';
    if (pivotActive() && /\p{L}/u.test(res.text)) {
      // Caller spoke Bengali/Tamil/etc.: translate to Hindi for the engine.
      setMic('translating');
      let hindi = res.text;
      try { hindi = await translate(res.text, window.I18N.get(uiLang).bcp, 'hi-IN'); } catch (e) { /* use as-is */ }
      if (my !== turnId || !inCall) return;
      addUser(res.text, res.confidence, via + ' · हिन्दी: ' + hindi);
      return process({ type: 'utterance', text: hindi, confidence: res.confidence });
    }
    addUser(res.text, res.confidence, via);
    return process({ type: 'utterance', text: res.text, confidence: res.confidence });
  }

  async function startCall() {
    window.Voice.unlockAudio(); // must run inside the click
    window.Voice.init();
    inCall = true;
    $('idleScreen').hidden = true;
    $('callScreen').hidden = false;
    $('chat').innerHTML = '';
    $('callStatus').textContent = window.I18N.t(uiLang, 'onCall', false) + ' · Hisaab';
    banner(null);
    startTimer();
    renderRecords();
    if (!window.Voice.canListen) setTyping(true);
    await process({ type: 'start' });
  }

  function endCall(byUser) {
    turnId++;
    inCall = false;
    window.Voice.stopListening();
    if (byUser) window.Voice.stopSpeaking();
    clearInterval(timerHandle);
    $('callStatus').textContent = window.I18N.t(uiLang, 'ended', false);
    setMic('idle');
    showKeypad(false);
    setTimeout(() => {
      if (inCall) return;
      $('callScreen').hidden = true;
      $('idleScreen').hidden = false;
      $('callTimer').textContent = '00:00';
      $('callStatus').textContent = window.I18N.t(uiLang, 'helpline', false);
    }, byUser ? 300 : 2500);
  }

  // ---------------------------------------------------------------- events
  $('startBtn').addEventListener('click', startCall);
  $('endBtn').addEventListener('click', () => endCall(true));

  $('micBtn').addEventListener('click', () => {
    window.Voice.unlockAudio();
    if (!inCall) return;
    if (!window.Voice.canListen) {
      banner('This browser cannot listen. Use Chrome or Edge, or type below in the demo panel.');
      return;
    }
    // ✕ while listening: finish now and send what was said.
    if (window.Voice.isListening()) {
      manualStop = true;
      window.Voice.finishListening();
      return;
    }
    // Otherwise (idle or the app is talking): stop talking and listen straight away.
    turnId++;
    window.Voice.stopSpeaking();
    listenTurn(turnId);
  });

  $('keypad').addEventListener('click', (e) => {
    const k = e.target && e.target.getAttribute('data-k');
    if (!k) return;
    // Typing on the keypad: stop listening so the mic doesn't flick on and off.
    if (window.Voice.isListening()) { turnId++; window.Voice.stopListening(); setMic('idle'); }
    if (k === 'del') keypadBuffer = keypadBuffer.slice(0, -1);
    else if (k === 'ok') {
      if (!keypadBuffer) return;
      addUser(keypadBuffer, null, 'keypad');
      const digits = keypadBuffer;
      showKeypad(false);
      process({ type: 'keypad', digits });
      return;
    } else if (keypadBuffer.length < 12) keypadBuffer += k;
    $('keypadDisplay').textContent = keypadBuffer;
  });

  $('noiseToggle').addEventListener('change', (e) => {
    if (e.target.checked) window.Noise.start();
    else window.Noise.stop();
  });

  $('showEn').addEventListener('change', (e) => {
    document.querySelectorAll('.bubble.bot .sub').forEach((n) => { n.hidden = !e.target.checked; });
  });


  async function simulate(text) {
    if (!text) return;
    if (!inCall) await startCall();
    const confidence = null; // typed text: no recognition confidence
    if (window.Voice.isListening()) { turnId++; window.Voice.stopListening(); }
    if (pivotActive() && /\p{L}/u.test(text)) {
      let hindi = text;
      try { hindi = await translate(text, window.I18N.get(uiLang).bcp, 'hi-IN'); } catch (e) { /* use as-is */ }
      addUser(text, null, 'typed · हिन्दी: ' + hindi);
      process({ type: 'utterance', text: hindi, confidence });
      return;
    }
    addUser(text, null, 'typed');
    process({ type: 'utterance', text, confidence });
  }

  $('simForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const t = $('simText').value.trim();
    $('simText').value = '';
    simulate(t);
  });

  const CHIPS = [
    'इस महीने घर में क्या-क्या आना था?', 'चार सात दो नौ एक पांच तीन शून्य छह आठ', 'हाँ', 'कमला देवी',
    'मुझे सिर्फ़ 30 किलो मिला', 'विधवा पेंशन क्यों नहीं आई?', 'विधवा पेंशन के लिए कोई उपाय है?', 'तीसरा नंबर 5 नहीं 2 है', 'म्हारो राशन कित्तो आयो', 'pinshan aayi ki nahi',
    'मेरी शिकायत का क्या हुआ', 'फिर से बोलो', 'did my pension come this month'
  ];
  if ($('chips')) {
    for (const c of CHIPS) {
      const b = el('button', 'chip', c);
      b.type = 'button';
      b.addEventListener('click', () => simulate(c));
      $('chips').appendChild(b);
    }
  }

  // ---------------------------------------------------------------- speech engine
  let sarvamEnabled = false;

  function applyEngine() {
    const want = $('engineSel').value;
    const sarvamOk = sarvamEnabled && window.Voice.recorderSupported;
    let engine = 'browser';
    if (want === 'sarvam' || want === 'auto') engine = sarvamOk ? 'sarvam' : 'browser';
    if (want === 'sarvam' && !sarvamOk) {
      banner(sarvamEnabled ? 'This browser cannot record audio for Sarvam. Using browser speech recognition.' : 'Sarvam key not set on the server (SARVAM_API_KEY). Using browser speech recognition.');
    }
    window.Voice.engine = engine;
    window.Voice.canListen = engine === 'sarvam' ? window.Voice.recorderSupported : window.Voice.browserCanListen;
    $('engineStatus').textContent = engine === 'sarvam' ? 'Sarvam AI (saaras) — audio sent from our server' : 'Browser speech recognition (hi-IN)';
  }

  async function loadConfig() {
    try {
      const cfg = await call('GET', '/api/config');
      sarvamEnabled = !!(cfg.sarvam && cfg.sarvam.enabled);
      $('sarvamStatus').textContent = sarvamEnabled ? 'Ready (' + cfg.sarvam.model + ')' : 'Key not set — optional. Add SARVAM_API_KEY to use it.';
    } catch (e) {
      $('sarvamStatus').textContent = 'Could not check';
    }
    applyEngine();
    applyLanguage();
  }
  $('engineSel').addEventListener('change', applyEngine);

  // ---------------------------------------------------------------- microphone choice + test
  async function fillMics() {
    try {
      const mics = await window.Voice.listMics();
      const sel = $('micSel');
      const keep = sel.value;
      sel.innerHTML = '<option value="">System default</option>';
      for (const m of mics) {
        if (!m.id || m.id === 'default' || m.id === 'communications') continue;
        const o = document.createElement('option');
        o.value = m.id;
        o.textContent = m.label;
        sel.appendChild(o);
      }
      sel.value = keep;
    } catch (e) { /* ignore */ }
  }
  $('micSel').addEventListener('change', (e) => { window.Voice.setMic(e.target.value); $('micTestMsg').textContent = ''; });
  $('micTestBtn').addEventListener('click', async () => {
    window.Voice.unlockAudio();
    $('micTestMsg').textContent = 'Speak now…';
    try {
      const r = await window.Voice.testMic((rms) => { $('micTestBar').style.width = levelPct(rms) + '%'; }, 4000);
      $('micTestMsg').textContent = r.rawFixed
        ? 'Working (with the browser\'s noise processing turned off) — your voice is coming through.'
        : r.hasSound ? 'Working — your voice is coming through.'
          : 'No sound from this microphone, even with processing off. Try another one, or check Windows sound settings.';
      fillMics();
    } catch (err) {
      $('micTestMsg').textContent = err && err.name === 'NotAllowedError' ? 'Microphone blocked — allow it in the address bar.' : 'Could not open this microphone (' + (err && err.name ? err.name : 'error') + ').';
    }
    $('micTestBar').style.width = '0%';
  });
  if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) navigator.mediaDevices.addEventListener('devicechange', fillMics);
  fillMics();

  // ---------------------------------------------------------------- language picker
  for (const l of window.I18N.LANGS) {
    const o = document.createElement('option');
    o.value = l.code;
    o.textContent = l.name;
    $('langSel').appendChild(o);
  }
  $('langSel').addEventListener('change', (e) => { uiLang = e.target.value; applyLanguage(); });

  // ---------------------------------------------------------------- caller's state (helplines)
  $('stateSel').addEventListener('change', (e) => { conv.defaultState = e.target.value; });
  conv.defaultState = $('stateSel').value;

  // ---------------------------------------------------------------- show more test families
  $('moreCallers').addEventListener('click', () => {
    const t = $('callersTable');
    const open = t.classList.toggle('collapsed') === false;
    $('moreCallers').setAttribute('aria-expanded', open ? 'true' : 'false');
    $('moreCallers').textContent = open ? 'Show fewer ▴' : 'Show all ' + t.querySelectorAll('tbody tr').length + ' test families ▾';
  });

  // ---------------------------------------------------------------- typing inside the phone
  function setTyping(on) {
    $('simForm').hidden = !on;
    $('typeBtn').setAttribute('aria-pressed', on ? 'true' : 'false');
    if (on) {
      if (window.Voice.isListening()) { turnId++; window.Voice.stopListening(); setMic('idle'); }
      $('simText').focus();
    }
  }
  $('typeBtn').addEventListener('click', () => setTyping($('simForm').hidden));

  // ---------------------------------------------------------------- "Try it" dropdown
  function fillTryPop() {
    const pop = $('tryPop');
    pop.innerHTML = '';
    pop.appendChild(el('h3', '', 'Try it'));
    pop.appendChild(document.querySelector('.panel .steps').cloneNode(true));
    const table = document.querySelector('.panel .callers').cloneNode(true);
    table.classList.remove('collapsed'); // the dropdown always lists every family
    table.removeAttribute('id');
    pop.appendChild(table);
    pop.appendChild(el('h3', '', 'Things to say (tap to send as text)'));
    const box = el('div', 'phrases');
    for (const c of CHIPS) {
      const b = el('button', '', c);
      b.type = 'button';
      b.addEventListener('click', () => { setTry(false); simulate(c); });
      box.appendChild(b);
    }
    pop.appendChild(box);
    pop.appendChild(el('p', 'note', 'Or just speak them. Press Esc or ✕ Try it to close this list.'));
  }
  function setTry(open) {
    if (open) fillTryPop();
    $('tryPop').hidden = !open;
    $('tryBtn').setAttribute('aria-expanded', open ? 'true' : 'false');
    setBtn($('tryBtn'), open ? '✕' : '📋', open ? 'Try it' : 'Try it ▾');
  }
  $('tryBtn').addEventListener('click', () => setTry($('tryPop').hidden));

  // ---------------------------------------------------------------- tablet view
  function setExpanded(on) {
    if (!on) setTry(false);
    document.body.classList.toggle('expanded', on);
    $('backdrop').hidden = !on;
    setBtn($('expandBtn'), on ? '⤡' : '⤢', on ? window.I18N.t(uiLang, 'exitTablet', false) : window.I18N.t(uiLang, 'tablet', false));
    $('expandBtn').setAttribute('aria-pressed', on ? 'true' : 'false');
    scrollChat();
  }
  $('expandBtn').addEventListener('click', () => setExpanded(!document.body.classList.contains('expanded')));
  $('backdrop').addEventListener('click', () => setExpanded(false));
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!$('tryPop').hidden) setTry(false);
    else if (document.body.classList.contains('expanded')) setExpanded(false);
  });

  // ---------------------------------------------------------------- start-up
  window.Voice.onInterim = (t) => { $('interim').textContent = t; };
  window.Voice.onState = (st) => { if (st === 'transcribing') setMic('transcribing'); };
  // Live microphone level under the mic button while recording for Sarvam.
  const levelPct = (rms) => Math.min(100, Math.round(Math.sqrt(rms / 0.2) * 100));
  window.Voice.onLevel = (rms) => {
    $('levelWrap').hidden = false;
    $('levelBar').style.width = levelPct(rms) + '%';
    $('levelMsg').textContent = rms < 0.003 ? 'no sound from mic' : 'mic level';
  };
  window.Voice.onRecording = (url, info) => {
    $('levelWrap').hidden = true;
    $('lastRec').hidden = false;
    $('lastRecAudio').src = url;
    $('lastRecInfo').textContent = info.seconds.toFixed(1) + ' s · ' + info.kb + ' KB · ' + info.mime;
    $('lastRecText').textContent = '…';
  };
  window.Voice.onSarvamResult = (d) => {
    $('lastRecText').textContent = (d.text ? '“' + d.text + '”' : '(empty)') + (d.language ? ' · ' + d.language : '');
  };
  window.Voice.init();
  $('srStatus').textContent = window.Voice.canListen
    ? 'Available (browser, Hindi hi-IN)'
    : 'Not available in this browser — use Chrome/Edge, or type below';
  loadConfig().then(() => {
    if (!window.Voice.canListen) banner('This browser cannot listen. Open in Chrome or Edge, or use “Type what the caller says” in the panel.');
  });
  const showVoice = () => { $('ttsStatus').textContent = window.Voice.canSpeak ? window.Voice.voiceName() : 'Not available — replies shown as text'; };
  showVoice();
  setTimeout(showVoice, 1200);
  setMic('idle');
  loadCallers();
})();
