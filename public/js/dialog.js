/*
 * dialog.js — the conversation engine for Hisaab.
 *
 * Pure logic: takes what the caller said, returns what to say back and what
 * to expect next. Speech in/out lives in voice.js; records live on the server
 * and are reached through the `api` object passed in. Works in the browser
 * (window.Dialog) and in Node (tests).
 *
 * Core rule: never act silently on an uncertain number, amount or name.
 * Card numbers, quantities and names are always read back and confirmed.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./nlu.js'));
  else root.Dialog = factory(root.NLU);
})(typeof self !== 'undefined' ? self : this, function (NLU) {
  'use strict';

  const CONF_OK = 0.75; // below this an utterance counts as uncertain
  const CONF_NOISE = 0.4; // below this we treat it as not heard
  const CARD_LEN = 10;

  const SCHEME_NAME = {
    ration: { hi: 'राशन', en: 'ration' },
    pension: { hi: 'पेंशन', en: 'pension' },
    pmkisan: { hi: 'पीएम किसान', en: 'PM Kisan' },
    mgnrega: { hi: 'मनरेगा', en: 'MGNREGA' }
  };
  const PAIR = { ration: 'pension', pension: 'ration', pmkisan: 'mgnrega', mgnrega: 'pmkisan' };
  const UNIT = { kg: { hi: 'किलो', en: 'kg' }, inr: { hi: 'रुपये', en: 'rupees' } };
  const GOT = { kg: 'मिला', inr: 'मिले' };

  // Where to complain, per scheme (Rajasthan). Spoken digit by digit.
  // 1967: national PDS helpline. 181: Rajasthan Sampark grievance helpline. 155261: PM-KISAN helpline.
  const HELPLINES = {
    ration: { numbers: ['1967', '181'], hi: 'राशन की शिकायत 1 9 6 7 पर, या राजस्थान संपर्क 1 8 1 पर भी कर सकते हैं।', en: 'For ration, call 1967, or Rajasthan Sampark on 181.' },
    pension: { numbers: ['181'], hi: 'पेंशन की शिकायत राजस्थान संपर्क 1 8 1 पर कर सकते हैं।', en: 'For pension, call Rajasthan Sampark on 181.' },
    mgnrega: { numbers: ['181'], hi: 'मनरेगा की शिकायत राजस्थान संपर्क 1 8 1 पर कर सकते हैं।', en: 'For MGNREGA, call Rajasthan Sampark on 181.' },
    pmkisan: { numbers: ['155261'], hi: 'पीएम किसान की शिकायत 1 5 5 2 6 1 पर कर सकते हैं।', en: 'For PM Kisan, call 155261.' }
  };

  function ord(n) {
    const s = ['th', 'st', 'nd', 'rd'];
    const v = n % 100;
    return n + (s[(v - 20) % 10] || s[v] || s[0]);
  }
  const spaced = (id) => String(id).split('').join(' ');

  // ------------------------------------------------------------ messages
  // Every line exists in Hindi (spoken by default) and English (used when the
  // caller speaks mostly English; also shown as a subtitle).
  const M = {
    greet: () => ({
      hi: 'नमस्ते। आप अपने घर की सरकारी योजनाओं का हिसाब पूछ सकते हैं। बोलिए, क्या जानना है?',
      en: 'Namaste. You can check your household\'s government scheme benefits. What would you like to know?'
    }),
    examples: () => ({
      hi: 'आप पूछ सकते हैं — इस महीने घर में क्या-क्या आना था? या — मेरी पेंशन आई कि नहीं?',
      en: 'You can ask: what was due to my house this month? Or: did my pension come?'
    }),
    notUnderstood: () => ({ hi: 'माफ़ कीजिए, समझ नहीं आया।', en: 'Sorry, I did not understand.' }),
    notHeard: () => ({ hi: 'मुझे ठीक से सुनाई नहीं दिया, कृपया दोबारा बोलिए।', en: 'I could not hear you clearly, please say it again.' }),
    offerKeypad: () => ({
      hi: 'मुझे ठीक से सुनाई नहीं दिया। आप नंबर फ़ोन के बटन से भी दबा सकते हैं।',
      en: 'I could not hear clearly. You can also type the number using the phone buttons.'
    }),
    askCard: () => ({ hi: 'ज़रूर। पहले अपना राशन कार्ड नंबर बोलिए।', en: 'Sure. First, please say your ration card number.' }),
    askCardAgain: () => ({ hi: 'अपना राशन कार्ड नंबर बोलिए।', en: 'Please say your ration card number.' }),
    cardCount: (n) => ({
      hi: `मुझे ${n} अंक सुनाई दिए, पर कार्ड नंबर ${CARD_LEN} अंकों का होता है। पूरा नंबर धीरे-धीरे दोबारा बोलिए।`,
      en: `I heard ${n} digits, but a card number has ${CARD_LEN}. Please say the full number again, slowly.`
    }),
    readBack: (digits) => ({
      hi: `आपने बोला — ${NLU.groupDigits(digits)}। क्या यह सही है? हाँ या ना बोलिए।`,
      en: `You said ${NLU.groupDigits(digits)}. Is that correct? Please say yes or no.`
    }),
    whichDigit: () => ({
      hi: 'कौन सा अंक गलत है? जैसे बोलिए — तीसरा नंबर 5 नहीं 9 है। या पूरा नंबर दोबारा बोलिए।',
      en: 'Which digit is wrong? For example: the third digit is 9, not 5. Or say the full number again.'
    }),
    notFound: () => ({ hi: 'यह नंबर रिकॉर्ड में नहीं मिला। एक बार फिर बोलिए।', en: 'This number was not found in the records. Please say it once more.' }),
    askName: () => ({ hi: 'धन्यवाद। सुरक्षा के लिए, परिवार के मुखिया का नाम बोलिए।', en: 'Thank you. For safety, please say the name of the head of the family.' }),
    nameMaybe: (n) => ({ hi: `क्या आपने ${n.hi} कहा? हाँ या ना।`, en: `Did you say ${n.en}? Yes or no.` }),
    askNameAgain: () => ({ hi: 'कृपया मुखिया का नाम एक बार फिर बोलिए।', en: 'Please say the head of the family\'s name once more.' }),
    nameNo: () => ({
      hi: 'नाम रिकॉर्ड से मेल नहीं खाया। कृपया राशन कार्ड नंबर फिर से बोलिए।',
      en: 'The name did not match the record. Please say your ration card number again.'
    }),
    verified: (n) => ({ hi: `धन्यवाद, ${n.hi} जी।`, en: `Thank you, ${n.en}.` }),
    askYesNo: () => ({ hi: 'कृपया हाँ या ना बोलिए।', en: 'Please say yes or no.' }),
    eitherOr: (a, b) => ({
      hi: `क्या आपने ${SCHEME_NAME[a].hi} कहा या ${SCHEME_NAME[b].hi}?`,
      en: `Did you say ${SCHEME_NAME[a].en} or ${SCHEME_NAME[b].en}?`
    }),
    whichScheme: (a, b) => ({
      hi: `यह किस योजना का है — ${SCHEME_NAME[a].hi} या ${SCHEME_NAME[b].hi}?`,
      en: `Which scheme is this — ${SCHEME_NAME[a].en} or ${SCHEME_NAME[b].en}?`
    }),
    notEnrolled: (s) => ({
      hi: `आपके परिवार का ${SCHEME_NAME[s].hi} में नाम दर्ज नहीं मिला।`,
      en: `Your family is not enrolled in ${SCHEME_NAME[s].en}.`
    }),
    afterSummary: () => ({ hi: 'क्या आपको सब पूरा मिला? कुछ कम मिला हो तो बताइए।', en: 'Did you receive everything? If something was less, tell me.' }),
    anythingElse: () => ({ hi: 'और कुछ पूछना है?', en: 'Anything else?' }),
    sayNext: () => ({ hi: 'बोलिए, क्या जानना है?', en: 'Go ahead, what would you like to know?' }),
    okay: () => ({ hi: 'अच्छा।', en: 'Okay.' }),
    askWhatLess: () => ({ hi: 'क्या कम मिला? जैसे बोलिए — मुझे सिर्फ़ 30 किलो मिला।', en: 'What was less? For example, say: I only got 30 kg.' }),
    askAmount: () => ({ hi: 'ठीक है। कितना मिला? दोबारा बोलिए।', en: 'Okay. How much did you get? Please say it again.' }),
    noGap: (g) => ({
      hi: `रिकॉर्ड के हिसाब से ${g.due} ${UNIT[g.unit].hi} मिलना था, और आपको ${g.received} ${UNIT[g.unit].hi} ${GOT[g.unit]} — इसमें कोई कमी नहीं है।`,
      en: `${g.due} ${UNIT[g.unit].en} was due and you received ${g.received} ${UNIT[g.unit].en}, so nothing is missing.`
    }),
    gapConfirm: (g) => {
      const u = UNIT[g.unit];
      const name = SCHEME_NAME[g.scheme];
      let hi = g.received === 0
        ? `आपको ${name.hi} के ${g.due} ${u.hi} नहीं ${GOT[g.unit]}।`
        : `आपको ${g.received} ${u.hi} ${GOT[g.unit]}, यानी ${g.due - g.received} ${u.hi} कम।`;
      let en = g.received === 0
        ? `You did not receive the ${g.due} ${u.en} of ${name.en}.`
        : `You received ${g.received} ${u.en}, which is ${g.due - g.received} ${u.en} less.`;
      if (g.recordGiven !== null && g.recordGiven > g.received) {
        hi += ` पर रिकॉर्ड में ${g.recordGiven} ${u.hi} दिया गया दिखाया है।`;
        en += ` But the records show ${g.recordGiven} ${u.en} given.`;
      }
      return { hi: hi + ' क्या मैं इसकी शिकायत लिख दूँ?', en: en + ' Shall I write a complaint?' };
    },
    complaintDraft: (g, card, month) => {
      const u = UNIT[g.unit];
      const name = SCHEME_NAME[g.scheme];
      const gap = g.due - g.received;
      let hi = `शिकायत: राशन कार्ड ${NLU.groupDigits(card)}। ${month.hi}। योजना: ${name.hi}। देय ${g.due} ${u.hi}, मिला ${g.received} ${u.hi}, यानी ${gap} ${u.hi} कम।`;
      let en = `Complaint: ration card ${NLU.groupDigits(card)}. ${month.en}. Scheme: ${name.en}. Due ${g.due} ${u.en}, received ${g.received} ${u.en}, ${gap} ${u.en} short.`;
      if (g.recordGiven !== null && g.recordGiven > g.received) {
        hi += ` रिकॉर्ड में ${g.recordGiven} ${u.hi} दिया गया दिखाया गया है।`;
        en += ` Records show ${g.recordGiven} ${u.en} given.`;
      }
      return { hi, en };
    },
    sendIt: () => ({ hi: 'क्या यह शिकायत भेज दूँ? हाँ या ना।', en: 'Shall I send this complaint? Yes or no.' }),
    filed: (id) => ({ hi: `शिकायत दर्ज हो गई। आपका शिकायत नंबर है ${spaced(id)}।`, en: `Your complaint is registered. Your complaint number is ${spaced(id)}.` }),
    followUp: (scheme) => ({ hi: 'अगर हल न हो, तो ' + HELPLINES[scheme].hi, en: 'If it is not resolved: ' + HELPLINES[scheme].en }),
    helpline: (scheme) => ({ hi: HELPLINES[scheme].hi, en: HELPLINES[scheme].en }),
    alreadyFiled: (id) => ({ hi: `इस महीने की यह शिकायत पहले से दर्ज है। शिकायत नंबर है ${spaced(id)}।`, en: `This complaint is already registered for this month. The complaint number is ${spaced(id)}.` }),
    cancelled: () => ({ hi: 'ठीक है, शिकायत नहीं भेजी।', en: 'Okay, the complaint was not sent.' }),
    statusNone: () => ({ hi: 'आपकी कोई शिकायत दर्ज नहीं है।', en: 'You have no complaints on record.' }),
    statusItem: (c) => ({
      hi: `शिकायत नंबर ${spaced(c.id)}, ${SCHEME_NAME[c.scheme].hi}: ${c.status.hi}।`,
      en: `Complaint number ${spaced(c.id)}, ${SCHEME_NAME[c.scheme].en}: ${c.status.en}.`
    }),
    systemError: () => ({ hi: 'माफ़ कीजिए, अभी रिकॉर्ड नहीं खुल रहा। थोड़ी देर बाद कोशिश कीजिए।', en: 'Sorry, the records are not opening right now. Please try again later.' }),
    areYouThere: () => ({ hi: 'क्या आप वहाँ हैं?', en: 'Are you there?' }),
    silenceEnd: () => ({ hi: 'कोई आवाज़ नहीं आई। हम कॉल बंद कर रहे हैं। नमस्ते।', en: 'I did not hear anything, so I am ending the call. Goodbye.' }),
    goodbye: () => ({ hi: 'धन्यवाद। अपना ध्यान रखिए। नमस्ते।', en: 'Thank you. Take care. Goodbye.' }),
    summary: (scheme, s) => {
      if (scheme === 'ration') {
        let hi = `राशन: इस महीने ${s.due} किलो मिलना था। रिकॉर्ड में ${s.given} किलो दिया गया है।`;
        let en = `Ration: ${s.due} kg was due this month. Records show ${s.given} kg given.`;
        if (s.given < s.due) { hi += ` यानी ${s.due - s.given} किलो कम।`; en += ` That is ${s.due - s.given} kg less.`; }
        return { hi, en };
      }
      if (scheme === 'pension') {
        return s.credited
          ? { hi: `${s.type.hi} पेंशन: ${s.amount} रुपये, ${s.creditedDay} तारीख को आ गई है।`, en: `${s.type.en} pension: ${s.amount} rupees, credited on the ${ord(s.creditedDay)}.` }
          : { hi: `${s.type.hi} पेंशन: ${s.amount} रुपये, ${s.dueDay} तारीख को आनी थी। अभी तक नहीं आई है।`, en: `${s.type.en} pension: ${s.amount} rupees was due on the ${ord(s.dueDay)}. It has not come yet.` };
      }
      if (scheme === 'pmkisan') {
        return s.status === 'credited'
          ? { hi: `पीएम किसान: ${s.instalment}वीं किस्त, ${s.amount} रुपये, ${s.date.hi} को आई।`, en: `PM Kisan: instalment ${s.instalment}, ${s.amount} rupees, came on ${s.date.en}.` }
          : { hi: `पीएम किसान: ${s.instalment}वीं किस्त, ${s.amount} रुपये, रुकी हुई है। कारण: ${s.reason.hi}।`, en: `PM Kisan: instalment ${s.instalment}, ${s.amount} rupees, is on hold. Reason: ${s.reason.en}.` };
      }
      let hi = `मनरेगा: ${s.days} दिन काम की मज़दूरी ${s.due} रुपये बनती है। रिकॉर्ड में ${s.paid} रुपये मिले हैं।`;
      let en = `MGNREGA: ${s.days} days of work, ${s.due} rupees due. Records show ${s.paid} rupees paid.`;
      if (s.paid < s.due) { hi += ` यानी ${s.due - s.paid} रुपये बाकी हैं।`; en += ` ${s.due - s.paid} rupees still pending.`; }
      return { hi, en };
    }
  };

  // What the records say was due and given, per scheme, in one shape.
  function recordFor(scheme, s) {
    if (!s || !s.enrolled) return null;
    if (scheme === 'ration') return { scheme, unit: 'kg', due: s.due, recordGiven: s.given };
    if (scheme === 'pension') return { scheme, unit: 'inr', due: s.amount, recordGiven: s.credited ? s.amount : 0 };
    if (scheme === 'mgnrega') return { scheme, unit: 'inr', due: s.due, recordGiven: s.paid };
    return { scheme, unit: 'inr', due: s.amount, recordGiven: s.status === 'credited' ? s.amount : 0 };
  }

  const NEEDS_RECORDS = new Set(['check_all', 'check_one', 'report_gap', 'complaint', 'complaint_status']);
  const CARD_STATES = new Set(['ask_card', 'fix_card']);

  class Conversation {
    constructor(api) {
      this.api = api;
      this.reset();
    }

    reset() {
      this.state = 'idle';
      this.lang = 'hi';
      this.card = null;
      this.token = null;
      this.household = null;
      this.pending = null;
      this.gap = null;
      this.options = null;
      this.nameCandidate = null;
      this.nameTries = 0;
      this.misses = 0;
      this.silences = 0;
      this.unknowns = 0;
      this.lastSay = [];
      this.lastQuestion = null;
      this.debug = {};
    }

    out(say, expect, extra) {
      const list = say.filter(Boolean);
      if (expect !== 'end' && list.length) this.lastSay = list;
      if (expect === 'end') this.state = 'ended';
      return Object.assign({ say: list, expect: expect || 'speech', state: this.state, lang: this.lang, debug: this.debug }, extra || {});
    }

    /**
     * Handle one event.
     *   { type: 'start' }
     *   { type: 'utterance', text, confidence }
     *   { type: 'keypad', digits }
     *   { type: 'silence' }
     */
    async handle(ev) {
      this.debug = { event: ev.type };
      try {
        if (ev.type === 'start') {
          this.reset();
          this.state = 'listen';
          this.lastQuestion = 'greet';
          return this.out([M.greet()]);
        }
        if (this.state === 'ended') return this.out([], 'end');
        if (ev.type === 'silence') return this.onSilence();
        if (ev.type === 'keypad') {
          this.silences = 0;
          this.misses = 0;
          this.debug.keypad = ev.digits;
          return this.onCardDigits(String(ev.digits || '').replace(/\D/g, ''));
        }
        if (ev.type === 'utterance') return await this.onUtterance(ev.text || '', ev.confidence);
        return this.out([M.notUnderstood()]);
      } catch (e) {
        this.debug.error = String(e && e.message ? e.message : e);
        return this.out([M.systemError()]);
      }
    }

    onSilence() {
      this.silences++;
      this.debug.silences = this.silences;
      if (this.silences >= 2) return this.out([M.silenceEnd()], 'end');
      const last = this.lastSay[this.lastSay.length - 1];
      return this.out([M.areYouThere(), last], this.state === 'ask_card' && this.misses >= 2 ? 'keypad' : 'speech');
    }

    async onUtterance(text, confidence) {
      const conf = typeof confidence === 'number' && confidence > 0 ? confidence : null;
      const c = NLU.classify(text);
      Object.assign(this.debug, {
        text, confidence: conf, intent: c.intent, lang: c.lang, normalized: c.text, dialect: c.changes,
        schemes: c.schemes.map((s) => s.scheme + (s.exact ? '' : '~')), quantity: c.quantity
      });

      // Very low confidence only counts as "not heard" when we also could not
      // make sense of the words. Anything we did understand still goes ahead,
      // because numbers, amounts and names are always confirmed back anyway.
      const madeSense = c.intent !== 'unknown' || NLU.extractDigits(text).length > 0 || this.state === 'ask_name';
      if (c.intent === 'empty' || (conf !== null && conf < CONF_NOISE && !madeSense)) {
        this.misses++;
        this.debug.misses = this.misses;
        if (CARD_STATES.has(this.state) && this.misses >= 2) return this.out([M.offerKeypad()], 'keypad');
        return this.out([M.notHeard()], CARD_STATES.has(this.state) && this.misses >= 2 ? 'keypad' : 'speech');
      }
      this.silences = 0;
      if (NLU.tokens(text).length >= 2) this.lang = c.lang;

      const digits = NLU.extractDigits(text);
      if (c.intent === 'repeat' && digits.length < 3) return this.out(this.lastSay, 'speech', { slow: true });

      // In these steps we are waiting for one specific answer; show that in the panel.
      const stepIntent = {
        ask_card: 'card_number', fix_card: 'card_correction', confirm_card: 'confirm_card_' + (c.yesNo || '?'),
        ask_name: 'name_check', confirm_name: 'confirm_name_' + (c.yesNo || '?'), either_or: 'choose_scheme',
        gap_scheme: 'choose_scheme', gap_confirm: 'confirm_gap_' + (c.yesNo || '?'), complaint_confirm: 'send_complaint_' + (c.yesNo || '?')
      }[this.state];
      if (stepIntent) this.debug.intent = stepIntent;

      switch (this.state) {
        case 'ask_card': return this.onCardDigits(digits);
        case 'confirm_card': return this.onConfirmCard(c, digits);
        case 'fix_card': return this.onFixCard(text, digits);
        case 'ask_name': return this.onName(text);
        case 'confirm_name': return this.onConfirmName(c);
        case 'either_or': return this.onEitherOr(c);
        case 'gap_confirm': return this.onGapConfirm(c);
        case 'gap_amount': return this.onGapAmount(c);
        case 'gap_scheme': return this.onGapScheme(c);
        case 'complaint_confirm': return this.onComplaintConfirm(c);
        default: return this.onIntent(c, conf);
      }
    }

    // ------------------------------------------------------------ card + name
    onCardDigits(digits) {
      if (!digits.length) {
        this.misses++;
        if (this.misses >= 2) return this.out([M.offerKeypad()], 'keypad');
        return this.out([M.notHeard()]);
      }
      if (digits.length !== CARD_LEN) {
        this.misses++;
        return this.out([M.cardCount(digits.length)], this.misses >= 2 ? 'keypad' : 'speech');
      }
      this.misses = 0;
      this.card = digits;
      this.state = 'confirm_card';
      return this.out([M.readBack(digits)]);
    }

    async onConfirmCard(c, digits) {
      if (c.yesNo === 'yes') {
        const r = await this.api.verifyCard(this.card);
        if (!r || !r.found) {
          this.card = null;
          this.state = 'ask_card';
          return this.out([M.notFound()]);
        }
        this.state = 'ask_name';
        this.nameTries = 0;
        return this.out([M.askName()]);
      }
      if (c.yesNo === 'no') {
        this.state = 'fix_card';
        return this.out([M.whichDigit()]);
      }
      if (digits.length === CARD_LEN) return this.onCardDigits(digits);
      return this.out([M.askYesNo()]);
    }

    onFixCard(text, digits) {
      if (digits.length >= CARD_LEN - 2) return this.onCardDigits(digits);
      const fix = NLU.parseCorrection(text);
      this.debug.correction = fix;
      if (fix && fix.digit !== null && fix.position >= 1 && fix.position <= CARD_LEN) {
        const arr = this.card.split('');
        arr[fix.position - 1] = fix.digit;
        this.card = arr.join('');
        this.state = 'confirm_card';
        return this.out([M.readBack(this.card)]);
      }
      return this.out([M.whichDigit()]);
    }

    async onName(text) {
      const r = await this.api.verifyName(this.card, text);
      this.debug.nameScore = r && typeof r.score === 'number' ? Number(r.score.toFixed(2)) : null;
      if (r && r.match === 'yes') return this.onVerified(r);
      if (r && r.match === 'maybe') {
        this.nameCandidate = r.candidate;
        this.state = 'confirm_name';
        return this.out([M.nameMaybe(r.candidate)]);
      }
      return this.nameFailed();
    }

    nameFailed() {
      this.nameTries++;
      if (this.nameTries < 2) {
        this.state = 'ask_name';
        return this.out([M.askNameAgain()]);
      }
      // Never reveal anything about the card; start over.
      this.card = null;
      this.nameTries = 0;
      this.state = 'ask_card';
      return this.out([M.nameNo()]);
    }

    async onConfirmName(c) {
      if (c.yesNo === 'yes' && this.nameCandidate) {
        const r = await this.api.verifyName(this.card, this.nameCandidate.hi);
        if (r && r.match === 'yes') return this.onVerified(r);
        return this.nameFailed();
      }
      if (c.yesNo === 'no') return this.nameFailed();
      return this.out([M.askYesNo()]);
    }

    async onVerified(r) {
      this.token = r.token;
      this.household = await this.api.getHousehold(r.token);
      if (!this.household) throw new Error('household_unavailable');
      this.debug.household = this.household.card;
      const hello = M.verified(this.household.head);
      const p = this.pending || { intent: 'check_all' };
      this.pending = null;
      const res = await this.run(p.intent, p);
      res.say = [hello].concat(res.say);
      this.lastSay = res.say;
      return res;
    }

    // ------------------------------------------------------------ intents
    async onIntent(c, conf) {
      const intent = c.intent;
      if (intent === 'bye') return this.out([M.goodbye()], 'end');

      if (intent === 'yes' || intent === 'no') {
        this.unknowns = 0;
        if (this.lastQuestion === 'afterSummary') {
          if (intent === 'yes') { this.lastQuestion = 'anythingElse'; return this.out([M.okay(), M.anythingElse()]); }
          this.lastQuestion = 'whatLess';
          return this.out([M.askWhatLess()]);
        }
        if (this.lastQuestion === 'anythingElse') {
          if (intent === 'no') return this.out([M.goodbye()], 'end');
          this.lastQuestion = 'sayNext';
          return this.out([M.sayNext()]);
        }
        return this.out([M.examples()]);
      }

      if (intent === 'helpline') {
        const schemes = c.schemes.length ? [c.schemes[0].scheme] : ['ration', 'pension', 'pmkisan'];
        this.lastQuestion = 'anythingElse';
        return this.out(schemes.map(M.helpline).concat([M.anythingElse()]));
      }

      if (intent === 'unknown') {
        this.unknowns++;
        return this.out([M.notUnderstood(), M.examples()]);
      }
      this.unknowns = 0;

      const p = { intent, quantity: c.quantity, schemes: c.schemes.map((s) => s.scheme), noneReceived: intent === 'report_gap' && !c.quantity };

      // Unsure which scheme was said? Ask an either-or question instead of guessing.
      if (intent === 'check_one' && c.schemes.length) {
        const top = c.schemes[0];
        const uncertain = !top.exact || (conf !== null && conf < CONF_OK);
        if (uncertain) {
          const other = c.schemes[1] ? c.schemes[1].scheme : PAIR[top.scheme];
          this.options = [top.scheme, other];
          this.pending = p;
          this.state = 'either_or';
          this.debug.eitherOr = this.options;
          return this.out([M.eitherOr(top.scheme, other)]);
        }
      }
      return this.needRecords(p);
    }

    async needRecords(p) {
      if (NEEDS_RECORDS.has(p.intent) && !this.token) {
        this.pending = p;
        this.state = 'ask_card';
        this.misses = 0;
        return this.out([M.askCard()]);
      }
      return this.run(p.intent, p);
    }

    onEitherOr(c) {
      const said = c.schemes.map((s) => s.scheme).filter((s) => this.options.includes(s));
      if (said.length) {
        const p = this.pending || { intent: 'check_one' };
        p.schemes = [said[0]];
        this.pending = null;
        this.options = null;
        this.state = 'listen';
        return this.needRecords(p);
      }
      return this.out([M.eitherOr(this.options[0], this.options[1])]);
    }

    async run(intent, p) {
      this.state = 'listen';
      const H = this.household;
      if (intent === 'check_all') {
        const lines = ['ration', 'pension', 'pmkisan', 'mgnrega']
          .filter((s) => H.schemes[s] && H.schemes[s].enrolled)
          .map((s) => M.summary(s, H.schemes[s]));
        this.lastQuestion = 'afterSummary';
        return this.out(lines.concat([M.afterSummary()]));
      }
      if (intent === 'check_one') {
        const s = (p.schemes && p.schemes[0]) || 'ration';
        if (!H.schemes[s] || !H.schemes[s].enrolled) {
          this.lastQuestion = 'anythingElse';
          return this.out([M.notEnrolled(s), M.anythingElse()]);
        }
        this.lastQuestion = 'afterSummary';
        return this.out([M.summary(s, H.schemes[s]), M.afterSummary()]);
      }
      if (intent === 'report_gap') return this.computeGap(p);
      if (intent === 'complaint') return this.complaintFromRecords();
      if (intent === 'complaint_status') {
        const list = await this.api.listComplaints(this.token);
        this.lastQuestion = 'anythingElse';
        if (!list || !list.length) return this.out([M.statusNone(), M.anythingElse()]);
        return this.out(list.map(M.statusItem).concat([M.anythingElse()]));
      }
      return this.out([M.examples()]);
    }

    // ------------------------------------------------------------ gaps + complaints
    enrolled(scheme) {
      const s = this.household.schemes[scheme];
      return !!(s && s.enrolled);
    }

    computeGap(p) {
      const q = p.quantity;
      let scheme = p.schemes && p.schemes[0];
      if (!scheme && q && q.unit === 'kg') scheme = 'ration';
      if (!scheme && !q && !p.noneReceived) {
        this.lastQuestion = 'whatLess';
        return this.out([M.askWhatLess()]);
      }
      if (!scheme) {
        const money = ['pension', 'mgnrega', 'pmkisan'].filter((s) => this.enrolled(s));
        const candidates = q && q.unit === 'inr' ? money : ['ration'].concat(money).filter((s) => this.enrolled(s));
        if (candidates.length === 1) scheme = candidates[0];
        else if (candidates.length > 1) {
          this.pending = p;
          this.options = candidates.slice(0, 2);
          this.state = 'gap_scheme';
          return this.out([M.whichScheme(this.options[0], this.options[1])]);
        } else {
          this.lastQuestion = 'whatLess';
          return this.out([M.askWhatLess()]);
        }
      }
      if (!this.enrolled(scheme)) {
        this.lastQuestion = 'anythingElse';
        return this.out([M.notEnrolled(scheme), M.anythingElse()]);
      }
      const rec = recordFor(scheme, this.household.schemes[scheme]);
      let received;
      if (p.noneReceived || !q) received = 0;
      else if (q.shortfall) received = rec.due - q.value;
      else received = q.value;
      received = Math.max(0, received);
      const g = Object.assign({}, rec, { received });
      this.debug.gap = g;
      if (received >= rec.due) {
        this.lastQuestion = 'anythingElse';
        return this.out([M.noGap(g), M.anythingElse()]);
      }
      this.gap = g;
      this.state = 'gap_confirm';
      return this.out([M.gapConfirm(g)]);
    }

    complaintFromRecords() {
      const gaps = ['ration', 'pension', 'pmkisan', 'mgnrega']
        .map((s) => recordFor(s, this.household.schemes[s]))
        .filter((r) => r && r.recordGiven < r.due);
      if (gaps.length === 1) {
        this.gap = Object.assign({}, gaps[0], { received: gaps[0].recordGiven });
        this.state = 'gap_confirm';
        return this.out([M.gapConfirm(this.gap)]);
      }
      if (gaps.length > 1) {
        this.pending = { intent: 'report_gap', noneReceived: false, fromRecords: true };
        this.options = [gaps[0].scheme, gaps[1].scheme];
        this.state = 'gap_scheme';
        return this.out([M.whichScheme(this.options[0], this.options[1])]);
      }
      this.lastQuestion = 'whatLess';
      return this.out([M.askWhatLess()]);
    }

    onGapScheme(c) {
      const said = c.schemes.map((s) => s.scheme).filter((s) => this.options.includes(s));
      if (!said.length) return this.out([M.whichScheme(this.options[0], this.options[1])]);
      const p = this.pending || {};
      this.pending = null;
      this.options = null;
      if (p.fromRecords) {
        const rec = recordFor(said[0], this.household.schemes[said[0]]);
        this.gap = Object.assign({}, rec, { received: rec.recordGiven });
        this.state = 'gap_confirm';
        return this.out([M.gapConfirm(this.gap)]);
      }
      p.schemes = [said[0]];
      return this.computeGap(p);
    }

    onGapConfirm(c) {
      if (c.yesNo === 'yes') {
        this.state = 'complaint_confirm';
        return this.out([M.complaintDraft(this.gap, this.household.card, this.household.month), M.sendIt()]);
      }
      if (c.yesNo === 'no') {
        this.state = 'gap_amount';
        return this.out([M.askAmount()]);
      }
      if (c.quantity) return this.onGapAmount(c);
      return this.out([M.askYesNo()]);
    }

    onGapAmount(c) {
      if (!c.quantity && !(c.intent === 'report_gap')) return this.out([M.askAmount()]);
      const g = this.gap;
      return this.computeGap({ schemes: [g.scheme], quantity: c.quantity, noneReceived: !c.quantity });
    }

    async onComplaintConfirm(c) {
      if (c.yesNo === 'yes') {
        const g = this.gap;
        const r = await this.api.fileComplaint(this.token, {
          scheme: g.scheme, unit: g.unit, due: g.due, received: g.received, recordGiven: g.recordGiven
        });
        if (!r || !r.id) throw new Error('complaint_failed');
        this.debug.complaintId = r.id;
        this.gap = null;
        this.state = 'listen';
        this.lastQuestion = 'anythingElse';
        const first = r.duplicate ? M.alreadyFiled(r.id) : M.filed(r.id);
        return this.out([first, M.followUp(g.scheme), M.anythingElse()], 'speech', { slip: { id: r.id, token: this.token } });
      }
      if (c.yesNo === 'no') {
        this.gap = null;
        this.state = 'listen';
        this.lastQuestion = 'anythingElse';
        return this.out([M.cancelled(), M.anythingElse()]);
      }
      return this.out([M.askYesNo()]);
    }
  }

  return { Conversation, M, HELPLINES, CONF_OK, CONF_NOISE };
});
