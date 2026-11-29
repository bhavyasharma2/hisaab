/*
 * nlu.js — language understanding for Hisaab.
 *
 * Runs in the browser (window.NLU) and in Node (require) so the same rules
 * are used by the UI, the server and the tests. No network, no API keys.
 *
 * What it does:
 *  - normalises Hindi / Marwari / Bhojpuri / Hinglish / English text
 *  - pulls card digits out of speech ("चार सात दो", "double 5", "472 915")
 *  - reads quantities ("तीस किलो", "1,000 रुपये", "do hazaar")
 *  - spots schemes even when mispronounced ("pinshan" -> pension)
 *  - classifies yes / no and the caller's intent
 *  - fuzzy-matches the head-of-family name
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.NLU = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DEV_DIGITS = '०१२३४५६७८९';

  // ---------------------------------------------------------------- dialect
  // Regional forms mapped to one canonical form. Keys are already normalised
  // (lower-case, no nukta, chandrabindu -> anusvara).
  const DIALECT = {
    // how much
    kitto: 'kitna', kitro: 'kitna', ketna: 'kitna', kittu: 'kitna',
    'कित्तो': 'कितना', 'केतना': 'कितना', 'कितरो': 'कितना',
    // my
    mhara: 'mera', mharo: 'mera', mhari: 'meri', hamar: 'mera', hamra: 'mera', humra: 'mera', moro: 'mera',
    'म्हारो': 'मेरा', 'म्हारा': 'मेरा', 'म्हारी': 'मेरी', 'हमार': 'मेरा', 'हमरा': 'मेरा', 'मोरा': 'मेरा',
    // scheme names as people actually say them
    pinshan: 'pension', penshan: 'pension', pinsan: 'pension', pension: 'pension', penson: 'pension',
    'पिंशन': 'पेंशन', 'पेन्शन': 'पेंशन', 'पेंसन': 'पेंशन', 'पेनसन': 'पेंशन', 'पिनसन': 'पेंशन', 'पिन्सन': 'पेंशन',
    rasan: 'ration', rashan: 'ration', raasan: 'ration', rassan: 'ration',
    'रासन': 'राशन', 'रास्सन': 'राशन', 'रासण': 'राशन',
    narega: 'nrega', manrega: 'nrega', manarega: 'nrega', mgnrega: 'nrega',
    'नरेगा': 'मनरेगा', 'मनारेगा': 'मनरेगा',
    // no
    naa: 'nahi', nai: 'nahi', nahin: 'nahi', nhi: 'nahi', nahiin: 'nahi', na: 'nahi',
    koni: 'nahi', kona: 'nahi', 'कोनी': 'नहीं', 'कोनि': 'नहीं', 'कोन्या': 'नहीं',
    'नहि': 'नहीं', 'नही': 'नहीं', 'ना': 'नहीं', 'नइ': 'नहीं', 'नाहीं': 'नहीं',
    // yes
    ha: 'haan', han: 'haan', haa: 'haan', haanji: 'haan', hanji: 'haan', haanjee: 'haan',
    'हा': 'हां', 'हाँ': 'हां', 'हांजी': 'हां',
    // happened / came / got (Bhojpuri + Marwari forms)
    bhail: 'hua', bhayil: 'hua', 'भइल': 'हुआ', 'भईल': 'हुआ', 'भयो': 'हुआ',
    aail: 'aaya', aayil: 'aaya', aayo: 'aaya', aai: 'aaya', aayi: 'aaya', aaye: 'aaya', aya: 'aaya', ayi: 'aaya',
    'आइल': 'आया', 'आयो': 'आया', 'आई': 'आया', 'आए': 'आया', 'आये': 'आया', 'आयी': 'आया',
    milal: 'mila', milo: 'mila', mile: 'mila', mili: 'mila', milyo: 'mila',
    'मिलल': 'मिला', 'मिली': 'मिला', 'मिले': 'मिला', 'मिल्यो': 'मिला', 'मिलो': 'मिला',
    // English words that a Hindi speech engine may write in Devanagari ("आई वाज़ गिवन 15 केजी").
    // Only unambiguous words: "आई" is left out because in Hindi it means "came".
    'गिवन': 'given', 'गेव': 'gave', 'ड्यू': 'due', 'व्हाई': 'why', 'होल्ड': 'hold', 'वाज': 'was', 'बट': 'but', 'माय': 'my',
    'ऑन': 'on', 'इज': 'is', 'व्हाट': 'what', 'पेंडिंग': 'pending', 'रिसीव्ड': 'received', 'गॉट': 'got', 'डिड': 'did',
    'नॉट': 'not', 'यस': 'yes', 'थैंक': 'thank', 'थैंक्स': 'thanks', 'ओनली': 'only', 'मंथ': 'month', 'हाउस': 'house',
    'रुपीज': 'rupees', 'वेजेस': 'wages', 'स्टेटस': 'status', 'कम': 'कम', 'सिंस': 'since', 'अबाउट': 'about', 'हेल्प': 'help',
    'केजी': 'kg', 'किलोज': 'kg',
    // only
    sirf: 'sirf', bas: 'bas', khali: 'sirf', 'खाली': 'सिर्फ', 'सिरफ': 'सिर्फ', 'सिर्फ़': 'सिर्फ'
  };

  // multi-word phrases, applied after single-token mapping
  const PHRASES = [
    ['का हुआ', 'क्या हुआ'], ['ka hua', 'kya hua'],
    ['जी हां', 'हां'], ['ji haan', 'haan'],
    ['जी नहीं', 'नहीं'], ['ji nahi', 'nahi'],
    ['kya kya', 'kyakya'], ['क्या क्या', 'क्याक्या']
  ];

  function stripMarks(s) {
    return s
      .replace(/़/g, '') // nukta
      .replace(/ँ/g, 'ं'); // chandrabindu -> anusvara
  }

  /**
   * Normalise raw speech text. Returns { text, changes } where changes lists
   * dialect words that were mapped (shown in the judge panel).
   */
  function normalize(raw) {
    if (raw === null || raw === undefined) return { text: '', changes: [] };
    let t = stripMarks(String(raw).toLowerCase());
    t = t.replace(/[०-९]/g, (d) => String(DEV_DIGITS.indexOf(d)));
    // Bengali, Gurmukhi, Gujarati, Odia, Tamil, Telugu, Kannada, Malayalam digits
    t = t.replace(/[\u09E6-\u09EF\u0A66-\u0A6F\u0AE6-\u0AEF\u0B66-\u0B6F\u0BE6-\u0BEF\u0C66-\u0C6F\u0CE6-\u0CEF\u0D66-\u0D6F]/g,
      (d) => String((d.charCodeAt(0) - 0x0966) % 16 % 10));
    t = t.replace(/₹\s*/g, ' rupaye ');
    t = t.replace(/(\d),(\d{3})(?!\d)/g, '$1$2'); // 1,000 -> 1000
    t = t.replace(/(\d)\s*(kg|किलो)/g, '$1 $2'); // 30kg -> 30 kg
    t = t.replace(/[।॥|?!,.;:"'“”‘’()[\]{}\-–—_/\\]+/g, ' ');
    t = t.replace(/\s+/g, ' ').trim();
    const changes = [];
    let toks = t ? t.split(' ') : [];
    toks = toks.map((tok) => {
      if (Object.prototype.hasOwnProperty.call(DIALECT, tok) && DIALECT[tok] !== tok) {
        changes.push(tok + ' → ' + DIALECT[tok]);
        return DIALECT[tok];
      }
      return tok;
    });
    let joined = ' ' + toks.join(' ') + ' ';
    for (const [from, to] of PHRASES) {
      const pat = ' ' + from + ' ';
      while (joined.includes(pat)) joined = joined.replace(pat, ' ' + to + ' ');
    }
    return { text: joined.trim(), changes };
  }

  function tokens(raw) {
    const n = normalize(raw).text;
    return n ? n.split(' ') : [];
  }

  function hasAny(toks, set) {
    for (const t of toks) if (set.has(t)) return true;
    return false;
  }

  function hasPhrase(normText, phrases) {
    const padded = ' ' + normText + ' ';
    return phrases.some((p) => padded.includes(' ' + p + ' '));
  }

  // ---------------------------------------------------------------- yes / no
  const YES = new Set(['haan', 'yes', 'yeah', 'yep', 'sahi', 'theek', 'thik', 'bilkul', 'ok', 'okay', 'correct', 'right', 'ji', 'sure',
    'हां', 'जी', 'सही', 'ठीक', 'बिल्कुल', 'बिलकुल', 'ओके', 'हम्म']);
  const NO = new Set(['nahi', 'no', 'nope', 'galat', 'wrong', 'mat', 'नहीं', 'गलत', 'मत', 'नको', 'नाही', 'incorrect',
    'not', 'never', 'didn', 'didnt', 'don', 'dont', 'haven', 'havent', 'hasn', 'hasnt', 'wasn', 'wasnt']);
  const AFFIRM_PHRASES = ['kar do', 'bhej do', 'likh do', 'kar dijiye', 'bhej dijiye', 'send it', 'go ahead',
    'कर दो', 'भेज दो', 'लिख दो', 'कर दीजिए', 'भेज दीजिए', 'कर दीजिये', 'भेज दीजिये'];

  /** 'yes' | 'no' | null. A negation always wins ("sahi nahi hai" = no). */
  function yesNo(raw) {
    const { text } = normalize(raw);
    const toks = text ? text.split(' ') : [];
    if (hasAny(toks, NO)) return 'no';
    if (hasAny(toks, YES) || hasPhrase(text, AFFIRM_PHRASES)) return 'yes';
    return null;
  }

  // ---------------------------------------------------------------- numbers
  const DIGIT_WORDS = {
    zero: 0, shunya: 0, sunya: 0, oh: 0, ek: 1, one: 1, do: 2, two: 2, teen: 3, tin: 3, three: 3,
    char: 4, chaar: 4, four: 4, paanch: 5, panch: 5, five: 5, chhe: 6, chhah: 6, che: 6, chha: 6, six: 6,
    saat: 7, sat: 7, seven: 7, aath: 8, aat: 8, eight: 8, nau: 9, nine: 9,
    'शून्य': 0, 'जीरो': 0, 'एक': 1, 'दो': 2, 'तीन': 3, 'चार': 4, 'पांच': 5, 'छह': 6, 'छः': 6, 'छे': 6, 'छ': 6,
    'सात': 7, 'आठ': 8, 'नौ': 9
  };
  const REPEATERS = { double: 2, dabal: 2, 'डबल': 2, triple: 3, tripal: 3, 'ट्रिपल': 3 };
  // "बता दो", "कर दो" — here दो is a verb, not the digit 2
  const VERB_BEFORE_DO = new Set(['kar', 'bata', 'bhej', 'de', 'likh', 'sun', 'कर', 'बता', 'भेज', 'दे', 'लिख', 'सुन']);
  const NOT_DIGIT_AFTER = new Set(['baar', 'bar', 'बार']); // "एक बार" = once

  /** All digits the caller spoke, in order, as a string. */
  function extractDigits(raw) {
    const toks = tokens(raw);
    let out = '';
    let repeat = 1;
    for (let i = 0; i < toks.length; i++) {
      const tok = toks[i];
      if (Object.prototype.hasOwnProperty.call(REPEATERS, tok)) { repeat = REPEATERS[tok]; continue; }
      let d = null;
      if (/^\d+$/.test(tok)) d = tok;
      else if (Object.prototype.hasOwnProperty.call(DIGIT_WORDS, tok)) {
        if ((tok === 'do' || tok === 'दो') && i > 0 && VERB_BEFORE_DO.has(toks[i - 1])) continue;
        if ((tok === 'ek' || tok === 'एक') && i + 1 < toks.length && NOT_DIGIT_AFTER.has(toks[i + 1])) continue;
        d = String(DIGIT_WORDS[tok]);
      }
      if (d === null) continue;
      out += repeat > 1 ? d[0].repeat(repeat) + d.slice(1) : d;
      repeat = 1;
    }
    return out;
  }

  const NUMBER_WORDS = Object.assign({}, DIGIT_WORDS, {
    das: 10, dus: 10, ten: 10, 'दस': 10, pandrah: 15, 'पंद्रह': 15, bees: 20, twenty: 20, 'बीस': 20,
    pachchees: 25, pachees: 25, pachis: 25, 'पच्चीस': 25, tees: 30, tis: 30, thirty: 30, 'तीस': 30,
    paintees: 35, pentis: 35, paitis: 35, 'पैंतीस': 35, chalees: 40, chalis: 40, forty: 40, 'चालीस': 40,
    pachaas: 50, pachas: 50, fifty: 50, 'पचास': 50, saath: 60, 'साठ': 60, sau: 100, hundred: 100, 'सौ': 100
  });
  const MULTIPLIERS = { sau: 100, 'सौ': 100, hundred: 100, hazaar: 1000, hazar: 1000, thousand: 1000, 'हजार': 1000 };
  const KG = new Set(['kilo', 'kg', 'kgs', 'kilogram', 'किलो', 'केजी']);
  const INR = new Set(['rupaye', 'rupee', 'rupees', 'rs', 'rupay', 'रुपये', 'रुपए', 'रुपया', 'रूपये', 'रुपैया']);
  const SHORT = new Set(['kam', 'less', 'short', 'कम']);

  /**
   * First quantity in the utterance.
   * Returns { value, unit: 'kg'|'inr'|null, shortfall: bool } or null.
   */
  function parseQuantity(raw) {
    const toks = tokens(raw);
    const shortfall = hasAny(toks, SHORT);
    for (let i = 0; i < toks.length; i++) {
      const tok = toks[i];
      let v = null;
      if (/^\d+$/.test(tok)) v = parseInt(tok, 10);
      else if (Object.prototype.hasOwnProperty.call(NUMBER_WORDS, tok)) {
        if ((tok === 'do' || tok === 'दो') && i > 0 && VERB_BEFORE_DO.has(toks[i - 1])) continue;
        // Roman "do" is usually the English verb ("what can I do"): only a number before a unit or "hazaar/sau".
        if (tok === 'do') {
          const next = toks[i + 1];
          if (!(next && (KG.has(next) || INR.has(next) || Object.prototype.hasOwnProperty.call(MULTIPLIERS, next)))) continue;
        }
        if ((tok === 'ek' || tok === 'एक') && i + 1 < toks.length && NOT_DIGIT_AFTER.has(toks[i + 1])) continue;
        if (Object.prototype.hasOwnProperty.call(MULTIPLIERS, tok)) continue; // bare "sau" handled below
        v = NUMBER_WORDS[tok];
      } else if (Object.prototype.hasOwnProperty.call(MULTIPLIERS, tok)) {
        v = MULTIPLIERS[tok]; // "हजार रुपये" on its own
      }
      if (v === null) continue;
      let j = i + 1;
      while (j < toks.length && Object.prototype.hasOwnProperty.call(MULTIPLIERS, toks[j])) { v *= MULTIPLIERS[toks[j]]; j++; }
      let unit = null;
      for (let k = j; k < Math.min(toks.length, j + 3); k++) {
        if (KG.has(toks[k])) { unit = 'kg'; break; }
        if (INR.has(toks[k])) { unit = 'inr'; break; }
      }
      if (!unit) {
        if (hasAny(toks, KG)) unit = 'kg';
        else if (hasAny(toks, INR)) unit = 'inr';
      }
      return { value: v, unit, shortfall };
    }
    return null;
  }

  // ---------------------------------------------------------------- ordinals
  const ORDINALS = {
    pehla: 1, pahla: 1, first: 1, doosra: 2, dusra: 2, second: 2, teesra: 3, tisra: 3, third: 3,
    chautha: 4, chotha: 4, fourth: 4, paanchva: 5, panchva: 5, fifth: 5, chhatha: 6, chhata: 6, sixth: 6,
    saatva: 7, satva: 7, seventh: 7, aathva: 8, athva: 8, eighth: 8, nauva: 9, nauvan: 9, ninth: 9,
    dasva: 10, dasvan: 10, tenth: 10, aakhri: 10, last: 10,
    '1st': 1, '2nd': 2, '3rd': 3, '4th': 4, '5th': 5, '6th': 6, '7th': 7, '8th': 8, '9th': 9, '10th': 10,
    'फर्स्ट': 1, 'सेकंड': 2, 'थर्ड': 3, 'फोर्थ': 4, 'फिफ्थ': 5, 'लास्ट': 10,
    'पहला': 1, 'पहली': 1, 'दूसरा': 2, 'दूसरी': 2, 'तीसरा': 3, 'तीसरी': 3, 'चौथा': 4, 'चौथी': 4,
    'पांचवा': 5, 'पांचवां': 5, 'पांचवी': 5, 'छठा': 6, 'छठी': 6, 'सातवा': 7, 'सातवां': 7, 'सातवी': 7,
    'आठवा': 8, 'आठवां': 8, 'आठवी': 8, 'नौवा': 9, 'नौवां': 9, 'नौवी': 9, 'दसवा': 10, 'दसवां': 10, 'दसवी': 10, 'आखिरी': 10
  };

  /**
   * "teesra number 5 nahi 9 hai" -> { position: 3, digit: '9' }
   * Returns null when no single-digit correction is found.
   */
  function parseCorrection(raw) {
    const toks = tokens(raw);
    let position = null;
    for (const t of toks) {
      if (Object.prototype.hasOwnProperty.call(ORDINALS, t)) { position = ORDINALS[t]; break; }
    }
    if (position === null) return null;
    const digitAt = [];
    toks.forEach((t, i) => {
      if (/^\d$/.test(t)) digitAt.push({ i, d: t });
      else if (Object.prototype.hasOwnProperty.call(DIGIT_WORDS, t) && !(t === 'do' || t === 'दो') ) digitAt.push({ i, d: String(DIGIT_WORDS[t]) });
      else if ((t === 'do' || t === 'दो') && !(i > 0 && VERB_BEFORE_DO.has(toks[i - 1]))) digitAt.push({ i, d: '2' });
    });
    if (!digitAt.length) return { position, digit: null };
    // "nahi, teesra number 5 nahi 2 hai": the new digit follows the LAST "nahi" that has a digit after it.
    const negs = [];
    toks.forEach((t, i) => { if (NO.has(t)) negs.push(i); });
    for (let k = negs.length - 1; k >= 0; k--) {
      const after = digitAt.find((x) => x.i > negs[k]);
      if (after) return { position, digit: after.d };
    }
    return { position, digit: digitAt[digitAt.length - 1].d };
  }

  // ---------------------------------------------------------------- schemes
  const SCHEMES = {
    ration: ['ration', 'pds', 'anaj', 'anaaj', 'gehu', 'gehun', 'chawal', 'grain', 'राशन', 'अनाज', 'गेहूं', 'गेहू', 'चावल'],
    pension: ['pension', 'vridha', 'vidhwa', 'widow', 'budhapa', 'पेंशन', 'वृद्धा', 'वृद्धावस्था', 'विधवा', 'बुढ़ापा', 'बुढापा'],
    pmkisan: ['kisan', 'pmkisan', 'ekyc', 'kyc', 'केवाईसी', 'ईकेवाईसी', 'samman', 'nidhi', 'kist', 'installment', 'instalment', 'किसान', 'सम्मान', 'निधि', 'किस्त'],
    mgnrega: ['nrega', 'mazdoori', 'majdoori', 'wages', 'wage', 'मनरेगा', 'मजदूरी', 'मज़दूरी', 'दिहाड़ी', 'दिहाडी']
  };
  const SCHEME_LIST = Object.keys(SCHEMES);

  function levenshtein(a, b) {
    const A = Array.from(a);
    const B = Array.from(b);
    const m = A.length;
    const n = B.length;
    if (!m) return n;
    if (!n) return m;
    let prev = new Array(n + 1);
    let cur = new Array(n + 1);
    for (let j = 0; j <= n; j++) prev[j] = j;
    for (let i = 1; i <= m; i++) {
      cur[0] = i;
      for (let j = 1; j <= n; j++) {
        const cost = A[i - 1] === B[j - 1] ? 0 : 1;
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      }
      [prev, cur] = [cur, prev];
    }
    return prev[n];
  }

  function similarity(a, b) {
    if (!a && !b) return 1;
    const len = Math.max(Array.from(a).length, Array.from(b).length);
    return 1 - levenshtein(a, b) / len;
  }

  /**
   * Which schemes were mentioned. Returns a ranked list of
   * { scheme, exact: bool, score } — exact matches score 2, fuzzy ones 1.
   */
  function detectSchemes(raw) {
    const toks = tokens(raw);
    const found = {};
    for (const s of SCHEME_LIST) {
      for (const kw of SCHEMES[s]) {
        const kwN = stripMarks(kw);
        for (const t of toks) {
          if (t === kwN) { found[s] = Math.max(found[s] || 0, 2); continue; }
          const len = Array.from(kwN).length;
          if (len < 4 || Array.from(t).length < 4) continue;
          const allowed = len >= 7 ? 2 : 1;
          if (levenshtein(t, kwN) <= allowed) found[s] = Math.max(found[s] || 0, 1);
        }
      }
    }
    return Object.keys(found)
      .map((s) => ({ scheme: s, exact: found[s] === 2, score: found[s] }))
      .sort((a, b) => b.score - a.score);
  }

  // ---------------------------------------------------------------- language
  const EN_WORDS = new Set(['i', 'my', 'me', 'what', 'how', 'much', 'did', 'get', 'got', 'received', 'receive', 'was', 'the', 'a',
    'of', 'this', 'month', 'check', 'has', 'have', 'not', 'yes', 'please', 'want', 'file', 'lodge', 'tell', 'about', 'all',
    'everything', 'it', 'only', 'less', 'come', 'came', 'arrived', 'hello', 'thanks', 'thank', 'you', 'household', 'house',
    'due', 'happened', 'status', 'repeat', 'again', 'number', 'wrong', 'correct', 'no', 'should', 'were', 'did', 'name',
    'why', 'is', 'are', 'on', 'hold', 'pending', 'wages', 'money', 'where', 'which', 'will', 'can', 'do', 'does', 'yet', 'still',
    'any', 'there', 'our', 'your', 'been', 'given', 'paid', 'complaint', 'complain', 'help', 'yes', 'okay', 'thank', 'thanks', 'and', 'but', 'since', 'for', 'to', 'in']);
  const HI_ROMAN = new Set(['mera', 'meri', 'mujhe', 'kya', 'kyakya', 'hai', 'tha', 'thi', 'nahi', 'haan', 'kitna', 'mila', 'aaya',
    'ghar', 'mein', 'ke', 'ki', 'ka', 'mahine', 'sirf', 'kam', 'bolo', 'boliye', 'shikayat', 'hua', 'kar', 'do', 'bhej', 'aana',
    'phir', 'se', 'dobara', 'sahi', 'galat', 'naam', 'hamara', 'apna', 'theek', 'ji', 'kab', 'kyun']);

  /** 'en' when the caller mostly spoke English, otherwise 'hi'. */
  function detectLang(raw) {
    const toks = tokens(raw);
    if (/[\u0900-\u097F]/.test(String(raw || ''))) {
      // Devanagari, but mostly English words written in it? Then reply in English.
      const en = toks.filter((t) => EN_WORDS.has(t)).length;
      const dev = toks.filter((t) => /[\u0900-\u097F]/.test(t)).length;
      return en >= 3 && en >= dev ? 'en' : 'hi';
    }
    let en = 0;
    let hi = 0;
    for (const t of toks) {
      if (EN_WORDS.has(t)) en++;
      if (HI_ROMAN.has(t)) hi++;
    }
    return en >= 2 && en > hi ? 'en' : 'hi';
  }

  // ---------------------------------------------------------------- intents
  const REPEAT_P = ['phir se', 'dobara', 'repeat', 'again', 'फिर से', 'दोबारा', 'फिर से बोलो', 'once more'];
  const BYE = new Set(['bye', 'goodbye', 'thanks', 'thank', 'dhanyavaad', 'dhanyawad', 'shukriya', 'धन्यवाद', 'शुक्रिया', 'अलविदा']);
  const BYE_P = ['bas itna', 'bas ho gaya', 'band karo', 'phone rakh', 'that is all', 'thats all', 'बस इतना', 'बस हो गया', 'बंद करो', 'फोन रख'];
  const COMPLAINT = new Set(['shikayat', 'complaint', 'complain', 'शिकायत', 'कंप्लेंट', 'कम्प्लेंट', 'शिकायत']);
  const STATUS_P = ['kya hua', 'status', 'kahan tak', 'क्या हुआ', 'कहां तक', 'स्टेटस'];
  const HELPLINE_W = new Set(['helpline', 'हेल्पलाइन', 'tollfree', 'टोलफ्री']);
  const HELPLINE_P = ['kahan shikayat', 'kaha shikayat', 'कहां शिकायत', 'कहाँ शिकायत', 'kis number', 'किस नंबर', 'phone number', 'फोन नंबर', 'which number', 'where to complain', 'toll free',
    'where do i complain', 'where can i complain', 'where should i complain', 'who do i complain to', 'whom to complain', 'who to call', 'number to call', 'kahan complain', 'कहां कंप्लेंट',
    'शिकायत कहां', 'शिकायत कहाँ', 'शिकायत कहा ', 'shikayat kahan', 'shikayat kaha', 'complaint kahan', 'कंप्लेंट कहां', 'कहाँ करूँ', 'कहां करूं', 'कहाँ करें', 'कहां करें'];
  const REMEDY_W = new Set(['upaay', 'upay', 'upaye', 'upai', 'उपाय', 'samadhan', 'समाधान', 'solution', 'help', 'madad', 'मदद', 'salah', 'सलाह', 'ilaaj', 'इलाज', 'rasta', 'रास्ता']);
  const PENDING_W = new Set(['pending', 'baaki', 'baki', 'बाकी', 'बकाया', 'bakaya', 'ruka', 'ruki', 'रुका', 'रुकी', 'atka', 'atki', 'अटका', 'अटकी', 'due']);
  const MONEY_W = new Set(['paisa', 'paise', 'पैसा', 'पैसे', 'money', 'khata', 'khate', 'खाता', 'खाते', 'account']);
  const WHY_W = new Set(['kyun', 'kyon', 'kyu', 'kyo', 'kyoon', 'क्यों', 'क्यूं', 'क्यो', 'why', 'kaahe', 'काहे']);
  const REMEDY_P = ['kya karu', 'kya karun', 'kya karen', 'kya kare', 'kya karna', 'क्या करूं', 'क्या करू', 'क्या करें', 'क्या करे', 'क्या करना',
    'what can i do', 'what should i do', 'what do i do', 'how to get', 'how do i get', 'how can i get', 'how to do', 'how do i do', 'how to complete', 'steps', 'process', 'procedure',
    'kaise karaye', 'kaise karwaye', 'kaise karwau', 'kaise hoga', 'कैसे कराएं', 'कैसे करवाएं', 'कैसे करवाऊं', 'कैसे करवाऊँ', 'कैसे होगा', 'कैसे होगी', 'कैसे करें', 'तरीका', 'प्रक्रिया', 'kaise milega', 'kaise milegi', 'कैसे मिलेगा', 'कैसे मिलेगी', 'kaha jau', 'kahan jau', 'कहां जाऊं', 'कहाँ जाऊं'];
  const RECEIVED = new Set(['mila', 'aaya', 'got', 'received', 'get', 'came', 'arrived', 'given', 'gave', 'give', 'paid', 'only',
    'मिला', 'आया', 'पाया', 'diya', 'diye', 'दिया', 'दिए', 'दिये', 'paya', 'payo']);
  const QUESTION_P = ['ki nahi', 'ya nahi', 'or not', 'कि नहीं', 'की नहीं', 'या नहीं'];
  const QUESTION_W = new Set(['kya', 'kitna', 'kab', 'kyun', 'what', 'how', 'when', 'क्या', 'कितना', 'कब', 'क्यों', 'kyakya', 'क्याक्या']);
  const ALL_W = new Set(['kyakya', 'क्याक्या', 'sab', 'sabhi', 'सब', 'सभी', 'hisaab', 'hisab', 'हिसाब', 'everything', 'all', 'ghar', 'घर', 'household', 'house', 'home']);
  const DUE_P = ['aana tha', 'आना था', 'milna tha', 'मिलना था', 'was due', 'what all', 'due this month'];
  const FULL_W = new Set(['poora', 'pura', 'पूरा', 'full', 'everything', 'sab', 'सब']);

  /**
   * Classify what the caller wants.
   * Returns { intent, schemes, quantity, yesNo, lang, changes }.
   * intent is one of: repeat, bye, complaint_status, helpline, remedy, report_gap, complaint,
   * check_one, check_all, yes, no, unknown.
   */
  function classify(raw) {
    const norm = normalize(raw);
    const text = norm.text;
    const toks = text ? text.split(' ') : [];
    const schemes = detectSchemes(raw);
    const quantity = parseQuantity(raw);
    const yn = yesNo(raw);
    // "did" makes a question only at the start ("did my pension come?"), not in "I did not get it".
    const isQuestion = hasPhrase(text, QUESTION_P) || hasAny(toks, QUESTION_W) || ['did', 'has', 'is', 'was'].includes(toks[0]);
    const negated = hasAny(toks, NO);
    const received = hasAny(toks, RECEIVED);
    const base = { schemes, quantity, yesNo: yn, lang: detectLang(raw), changes: norm.changes, text };

    if (!toks.length) return Object.assign(base, { intent: 'empty' });
    if (hasPhrase(text, REPEAT_P)) return Object.assign(base, { intent: 'repeat' });
    if (hasAny(toks, BYE) || hasPhrase(text, BYE_P)) return Object.assign(base, { intent: 'bye' });
    if (hasAny(toks, COMPLAINT) && hasPhrase(text, STATUS_P)) return Object.assign(base, { intent: 'complaint_status' });
    if (hasAny(toks, HELPLINE_W) || hasPhrase(text, HELPLINE_P)) return Object.assign(base, { intent: 'helpline' });
    // "What can I do about it?" — but if they also told us an amount, treat it as a gap report first.
    const unitQty = quantity && quantity.unit;
    if ((hasAny(toks, REMEDY_W) || hasPhrase(text, REMEDY_P)) && !unitQty) return Object.assign(base, { intent: 'remedy' });
    // "Why didn't my pension come?" — explain the likely reason and what to do.
    if (hasAny(toks, WHY_W) && !unitQty) return Object.assign(base, { intent: 'remedy' });
    if (quantity && (received || quantity.shortfall) && !hasPhrase(text, QUESTION_P) && !(toks.includes('kitna') || toks.includes('कितना'))) {
      return Object.assign(base, { intent: 'report_gap' });
    }
    if (negated && received && !isQuestion) return Object.assign(base, { intent: 'report_gap' });
    // "राशन कम मिला" — less, but no amount yet: ask how much.
    if (hasAny(toks, SHORT) && (received || schemes.length) && !isQuestion) return Object.assign(base, { intent: 'report_gap', needAmount: true });
    // "my wages are pending" — use what the records say was paid.
    if (hasAny(toks, PENDING_W) && schemes.length && !isQuestion && !toks.includes('was')) return Object.assign(base, { intent: 'report_gap', pending: true });
    if (hasAny(toks, COMPLAINT)) return Object.assign(base, { intent: 'complaint' });
    if (schemes.length && (isQuestion || received || toks.length <= 3 || !yn)) return Object.assign(base, { intent: 'check_one' });
    if (hasAny(toks, ALL_W) && (isQuestion || hasPhrase(text, DUE_P) || toks.length <= 4)) {
      if (received && hasAny(toks, FULL_W) && !isQuestion) return Object.assign(base, { intent: 'yes' });
      return Object.assign(base, { intent: 'check_all' });
    }
    if (hasPhrase(text, DUE_P)) return Object.assign(base, { intent: 'check_all' });
    // "मेरे खाते में पैसे आए या नहीं?" — a question about money arriving, no scheme named.
    if (hasPhrase(text, QUESTION_P) && (received || hasAny(toks, MONEY_W))) return Object.assign(base, { intent: 'check_all' });
    if (yn === 'yes') return Object.assign(base, { intent: 'yes' });
    if (yn === 'no') return Object.assign(base, { intent: 'no' });
    return Object.assign(base, { intent: 'unknown' });
  }

  // ---------------------------------------------------------------- names
  const NAME_FILLER = new Set(['ji', 'जी', 'shri', 'shrimati', 'smt', 'श्री', 'श्रीमती', 'mera', 'meri', 'naam', 'name', 'hai', 'is',
    'मेरा', 'मेरी', 'नाम', 'है', 'mukhiya', 'मुखिया', 'ka', 'ki', 'का', 'की', 'my', 'the', 'head', 'of', 'family', 'parivar', 'परिवार']);

  function cleanName(raw) {
    return tokens(raw).filter((t) => !NAME_FILLER.has(t)).join(' ');
  }

  /**
   * How well a spoken name matches a record name ({ hi, en }).
   * Returns a score between 0 and 1.
   */
  function nameScore(spoken, record) {
    const s = cleanName(spoken);
    if (!s) return 0;
    let best = 0;
    for (const variant of [record.hi, record.en]) {
      if (!variant) continue;
      const r = cleanName(variant);
      const full = similarity(s.replace(/ /g, ''), r.replace(/ /g, ''));
      const sFirst = s.split(' ')[0];
      const rFirst = r.split(' ')[0];
      const first = similarity(sFirst, rFirst) * 0.95;
      best = Math.max(best, full, first);
    }
    return best;
  }

  /** Group a card number for reading back: 4729153068 -> "4 7 2, 9 1 5, 3 0 6 8" */
  function groupDigits(digits) {
    const d = String(digits);
    const parts = d.length === 10 ? [d.slice(0, 3), d.slice(3, 6), d.slice(6)] : d.match(/.{1,3}/g) || [];
    return parts.map((p) => p.split('').join(' ')).join(', ');
  }

  return {
    normalize, tokens, yesNo, extractDigits, parseQuantity, parseCorrection, detectSchemes, detectLang,
    classify, nameScore, groupDigits, levenshtein, similarity, SCHEME_LIST
  };
});
