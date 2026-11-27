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

  function addBot(lines, lang) {
    for (const line of lines) {
      const b = el('div', 'bubble bot');
      b.appendChild(el('div', 'main', lang === 'en' ? line.en : line.hi));
      if (lang !== 'en') {
        const sub = el('div', 'sub', line.en);
        if (!$('showEn').checked) sub.hidden = true;
        b.appendChild(sub);
      }
      $('chat').appendChild(b);
    }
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

  function addSlipLink(slip) {
    const a = el('a', 'slip-link', '📄 शिकायत पर्ची देखें / प्रिंट करें · Complaint slip');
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
    $('micLabel').textContent = {
      listening: 'बोलिए… बोल चुके हों तो ✕ दबाएँ · Speak, then press ✕ when done',
      speaking: 'Speaking — tap to interrupt',
      thinking: 'Checking…',
      transcribing: 'Sarvam is transcribing…',
      idle: 'Tap to speak / बोलने के लिए दबाएँ'
    }[state] || '';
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
    if (!d) return;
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
    box.appendChild(el('p', 'who', h.head.en + ' · card ' + h.card + ' · ' + h.village.en + ' · ' + h.month.en));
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
    '4729153068': 'Records say 35 kg given — say you got 30',
    '6183027451': 'MGNREGA wages pending; ask complaint status',
    '3056718294': 'PM Kisan on hold; ration short in records'
  };

  async function loadCallers() {
    try {
      const r = await call('GET', '/api/demo/callers');
      const tb = $('callers');
      tb.innerHTML = '';
      for (const c of r.callers) {
        const tr = el('tr');
        tr.appendChild(el('td', 'mono', window.NLU.groupDigits(c.card)));
        tr.appendChild(el('td', '', c.head.hi + ' (' + c.head.en + ')'));
        tr.appendChild(el('td', 'muted', TRY[c.card] || ''));
        tb.appendChild(tr);
      }
    } catch (e) {
      banner('Could not load test callers: ' + e.message);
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
    $('dState').textContent = r.state.replace(/_/g, ' ');
    renderRecords();
    addBot(r.say, r.lang);
    if (r.slip) addSlipLink(r.slip);
    showKeypad(r.expect === 'keypad');
    setMic('speaking');
    for (const line of r.say) {
      if (my !== turnId) return;
      await window.Voice.speak(r.lang === 'en' ? line.en : line.hi, r.lang, !!r.slow);
    }
    if (my !== turnId) return;
    if (r.expect === 'end') {
      endCall(false);
      return;
    }
    setMic('idle');
    if ($('autoListen').checked && window.Voice.canListen) listenTurn(my);
  }

  async function listenTurn(my) {
    setMic('listening');
    $('interim').textContent = '';
    const res = await window.Voice.listen();
    $('levelWrap').hidden = true;
    if (my !== turnId || !inCall) return;
    $('interim').textContent = '';
    if (res.aborted) return;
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
    addUser(res.text, res.confidence, res.engine === 'sarvam' ? 'voice · Sarvam' : 'voice · browser');
    return process({ type: 'utterance', text: res.text, confidence: res.confidence });
  }

  async function startCall() {
    window.Voice.unlockAudio(); // must run inside the click
    window.Voice.init();
    inCall = true;
    $('idleScreen').hidden = true;
    $('callScreen').hidden = false;
    $('chat').innerHTML = '';
    $('callStatus').textContent = 'On call · Hisaab';
    banner(null);
    startTimer();
    renderRecords();
    await process({ type: 'start' });
  }

  function endCall(byUser) {
    turnId++;
    inCall = false;
    window.Voice.stopListening();
    if (byUser) window.Voice.stopSpeaking();
    clearInterval(timerHandle);
    $('callStatus').textContent = 'Call ended';
    setMic('idle');
    showKeypad(false);
    setTimeout(() => {
      if (inCall) return;
      $('callScreen').hidden = true;
      $('idleScreen').hidden = false;
      $('callTimer').textContent = '00:00';
      $('callStatus').textContent = 'Hisaab helpline';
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

  $('simConf').addEventListener('input', (e) => {
    $('simConfVal').textContent = (e.target.value / 100).toFixed(2);
  });

  async function simulate(text) {
    if (!text) return;
    if (!inCall) await startCall();
    const confidence = Number($('simConf').value) / 100;
    addUser(text, confidence, 'typed');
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
    'मुझे सिर्फ़ 30 किलो मिला', 'तीसरा नंबर 5 नहीं 2 है', 'म्हारो राशन कित्तो आयो', 'pinshan aayi ki nahi',
    'मेरी शिकायत का क्या हुआ', 'फिर से बोलो', 'did my pension come this month'
  ];
  for (const c of CHIPS) {
    const b = el('button', 'chip', c);
    b.type = 'button';
    b.addEventListener('click', () => simulate(c));
    $('chips').appendChild(b);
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
