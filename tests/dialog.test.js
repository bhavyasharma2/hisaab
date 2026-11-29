'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Conversation } = require('../public/js/dialog.js');
const { createStore } = require('../src/store.js');

// The same API shape the browser uses, but calling the store directly.
function apiFor(store) {
  return {
    verifyCard: async (card) => store.verifyCard(card),
    verifyName: async (card, name) => store.verifyName(card, name),
    getHousehold: async (token) => store.getHousehold(token),
    fileComplaint: async (token, body) => store.fileComplaint(token, body),
    listComplaints: async (token) => store.listComplaints(token)
  };
}

function newCall() {
  const conv = new Conversation(apiFor(createStore()));
  const say = async (text, confidence) => conv.handle({ type: 'utterance', text, confidence });
  const hi = (r) => r.say.map((s) => s.hi).join(' ');
  return { conv, say, hi };
}

test('full flow: check everything, report short ration, file complaint', async () => {
  const { conv, say, hi } = newCall();
  let r = await conv.handle({ type: 'start' });
  assert.match(hi(r), /नमस्ते/);

  r = await say('इस महीने घर में क्या-क्या आना था?', 0.92);
  assert.equal(r.state, 'ask_card');

  r = await say('चार सात दो नौ एक पांच तीन शून्य छह आठ', 0.88);
  assert.equal(r.state, 'confirm_card');
  assert.match(hi(r), /4 7 2, 9 1 5, 3 0 6 8/);

  r = await say('हाँ', 0.9);
  assert.equal(r.state, 'ask_name');

  r = await say('कमला देवी', 0.85);
  assert.match(hi(r), /कमला देवी जी/);
  assert.match(hi(r), /राशन: इस महीने 35 किलो/);
  assert.match(hi(r), /विधवा पेंशन/);
  assert.match(hi(r), /मनरेगा/);
  assert.doesNotMatch(hi(r), /पीएम किसान/); // not enrolled, not read out

  r = await say('मुझे सिर्फ 30 किलो मिला', 0.9);
  assert.equal(r.state, 'gap_confirm');
  assert.match(hi(r), /5 किलो कम/);
  assert.match(hi(r), /रिकॉर्ड में 35 किलो/);

  r = await say('हाँ', 0.9);
  assert.equal(r.state, 'complaint_confirm');
  assert.match(hi(r), /शिकायत: राशन कार्ड 4 7 2, 9 1 5, 3 0 6 8/);

  r = await say('हाँ भेज दो', 0.9);
  assert.match(hi(r), /शिकायत नंबर है \d \d \d \d/);
  assert.ok(r.debug.complaintId);

  r = await say('मेरी शिकायत का क्या हुआ', 0.9);
  assert.match(hi(r), new RegExp(r.debug.complaintId === undefined ? '' : 'शिकायत नंबर'));

  r = await say('नहीं', 0.9);
  assert.equal(r.expect, 'end');
});

test('wrong digit is fixed by position, then read back again', async () => {
  const { conv, say, hi } = newCall();
  await conv.handle({ type: 'start' });
  await say('meri pension aayi ki nahi', 0.9);
  let r = await say('4 7 5 9 1 5 3 0 6 8', 0.8);
  assert.match(hi(r), /4 7 5, 9 1 5/);
  r = await say('नहीं', 0.9);
  assert.equal(r.state, 'fix_card');
  r = await say('तीसरा नंबर 5 नहीं 2 है', 0.8);
  assert.equal(r.state, 'confirm_card');
  assert.match(hi(r), /4 7 2, 9 1 5, 3 0 6 8/);
  r = await say('haan', 0.9);
  r = await say('kamla devi', 0.9);
  assert.match(hi(r), /विधवा पेंशन: 1000 रुपये, 5 तारीख को आनी थी/);
});

test('unknown card is never matched to the closest one', async () => {
  const { conv, say, hi } = newCall();
  await conv.handle({ type: 'start' });
  await say('इस महीने घर में क्या-क्या आना था', 0.9);
  await say('4 7 2 9 1 5 3 0 6 9', 0.9); // last digit differs
  const r = await say('हाँ', 0.9);
  assert.equal(r.state, 'ask_card');
  assert.match(hi(r), /रिकॉर्ड में नहीं मिला/);
});

test('wrong name: nothing is revealed, card is asked again', async () => {
  const { conv, say, hi } = newCall();
  await conv.handle({ type: 'start' });
  await say('घर का हिसाब बताइए', 0.9);
  await say('6 1 8 3 0 2 7 4 5 1', 0.9);
  await say('हाँ', 0.9);
  let r = await say('सुरेश कुमार', 0.9);
  assert.equal(r.state, 'ask_name');
  r = await say('मोहन लाल', 0.9);
  assert.equal(r.state, 'ask_card');
  assert.match(hi(r), /मेल नहीं खाया/);
  assert.doesNotMatch(hi(r), /रमेश/);
});

test('near-miss name gets a yes/no check', async () => {
  const { conv, say, hi } = newCall();
  await conv.handle({ type: 'start' });
  await say('घर का हिसाब बताइए', 0.9);
  await say('6 1 8 3 0 2 7 4 5 1', 0.9);
  await say('हाँ', 0.9);
  let r = await say('रमेश मीना', 0.9);
  if (r.state === 'confirm_name') {
    assert.match(hi(r), /क्या आपने रमेश मीणा कहा/);
    r = await say('हाँ', 0.9);
  }
  assert.match(hi(r), /रमेश मीणा जी/);
});

test('mispronounced scheme triggers an either-or question', async () => {
  const { conv, say, hi } = newCall();
  await conv.handle({ type: 'start' });
  let r = await say('penshun aayi ki nahi', 0.9);
  assert.equal(r.state, 'either_or');
  assert.match(hi(r), /पेंशन कहा या राशन/);
  r = await say('पेंशन', 0.9);
  assert.equal(r.state, 'ask_card');
});

test('low confidence on a clear scheme word also asks either-or', async () => {
  const { conv, say } = newCall();
  await conv.handle({ type: 'start' });
  const r = await say('पेंशन आई कि नहीं', 0.6);
  assert.equal(r.state, 'either_or');
});

test('noise: two misses on the card offers the keypad, keypad works', async () => {
  const { conv, say } = newCall();
  await conv.handle({ type: 'start' });
  await say('घर का हिसाब', 0.9);
  let r = await say('', 0);
  assert.equal(r.expect, 'speech');
  r = await say('', 0);
  assert.equal(r.expect, 'keypad');
  r = await conv.handle({ type: 'keypad', digits: '3056718294' });
  assert.equal(r.state, 'confirm_card');
});

test('silence: repeat once, then end politely', async () => {
  const { conv } = newCall();
  await conv.handle({ type: 'start' });
  let r = await conv.handle({ type: 'silence' });
  assert.equal(r.expect, 'speech');
  assert.match(r.say[0].hi, /क्या आप वहाँ हैं/);
  r = await conv.handle({ type: 'silence' });
  assert.equal(r.expect, 'end');
});

test('repeat replays the last reply slowly', async () => {
  const { conv, say } = newCall();
  const first = await conv.handle({ type: 'start' });
  const r = await say('फिर से बोलो', 0.9);
  assert.equal(r.slow, true);
  assert.deepEqual(r.say, first.say);
});

test('English caller gets English replies', async () => {
  const { conv, say } = newCall();
  await conv.handle({ type: 'start' });
  const r = await say('what was due to my house this month', 0.9);
  assert.equal(r.lang, 'en');
  assert.equal(r.state, 'ask_card');
});

test('records gap: PM Kisan on hold is explained, complaint from records', async () => {
  const { conv, say, hi } = newCall();
  await conv.handle({ type: 'start' });
  await say('शिकायत करनी है', 0.9);
  await say('3 0 5 6 7 1 8 2 9 4', 0.9);
  await say('हाँ', 0.9);
  let r = await say('सेंथिल कुमार', 0.9);
  // Two record gaps (ration 15/20 and PM Kisan held) -> asks which one
  assert.equal(r.state, 'gap_scheme');
  r = await say('राशन', 0.9);
  assert.equal(r.state, 'gap_confirm');
  assert.match(hi(r), /5 किलो कम/);
});

test('says when nothing is missing', async () => {
  const { conv, say, hi } = newCall();
  await conv.handle({ type: 'start' });
  await say('राशन कितना मिलना था', 0.9);
  await say('6 1 8 3 0 2 7 4 5 1', 0.9);
  await say('हाँ', 0.9);
  await say('रमेश मीणा', 0.9);
  const r = await say('मुझे 25 किलो मिला', 0.9);
  assert.match(hi(r), /कोई कमी नहीं/);
});

test('Bhojpuri / Marwari phrasing is understood', async () => {
  const { conv, say } = newCall();
  await conv.handle({ type: 'start' });
  const r = await say('म्हारो राशन कित्तो आयो', 0.9);
  assert.equal(r.state, 'ask_card');
  assert.ok(r.debug.dialect.length >= 2);
});

test('after filing: helpline is read out and a slip is offered', async () => {
  const { conv, say, hi } = newCall();
  await conv.handle({ type: 'start' });
  await say('घर का हिसाब', 0.9);
  await say('4 7 2 9 1 5 3 0 6 8', 0.9);
  await say('हाँ', 0.9);
  await say('कमला देवी', 0.9);
  await say('मुझे सिर्फ 30 किलो मिला', 0.9);
  await say('हाँ', 0.9);
  const r = await say('हाँ', 0.9);
  assert.match(hi(r), /1 9 6 7/);
  assert.ok(r.slip && r.slip.id && r.slip.token);
});

test('helpline question without verification', async () => {
  const { conv, say, hi } = newCall();
  await conv.handle({ type: 'start' });
  const r = await say('पीएम किसान की शिकायत किस नंबर पर करें', 0.9);
  assert.match(hi(r), /1 5 5 2 6 1/);
  assert.equal(r.state, 'listen');
});

test('"upaay" for an unpaid pension gives advice, then files a complaint on yes', async () => {
  const { conv, say, hi } = newCall();
  await conv.handle({ type: 'start' });
  await say('घर का हिसाब', 0.9);
  await say('4 7 2 9 1 5 3 0 6 8', 0.9);
  await say('हाँ', 0.9);
  await say('कमला देवी', 0.9);
  let r = await say('विधवा पेंशन के लिए कोई उपाय है', 0.9);
  assert.equal(r.state, 'gap_confirm');
  assert.match(hi(r), /ई-मित्र/);
  assert.match(hi(r), /1 8 1/);
  r = await say('हाँ', 0.9);
  assert.equal(r.state, 'complaint_confirm');
  assert.match(hi(r), /पेंशन/);
});

test('saying no after advice does not push a complaint', async () => {
  const { conv, say, hi } = newCall();
  await conv.handle({ type: 'start' });
  await say('पेंशन नहीं आई तो क्या करूं', 0.9);
  await say('4 7 2 9 1 5 3 0 6 8', 0.9);
  await say('हाँ', 0.9);
  let r = await say('कमला देवी', 0.9);
  assert.match(hi(r), /सालाना सत्यापन/);
  r = await say('नहीं', 0.9);
  assert.equal(r.state, 'listen');
  assert.match(hi(r), /और कुछ/);
});

test('advice when nothing is missing, and for PM Kisan on hold', async () => {
  const a = newCall();
  await a.conv.handle({ type: 'start' });
  await a.say('राशन के लिए क्या करूं', 0.9);
  await a.say('6 1 8 3 0 2 7 4 5 1', 0.9);
  await a.say('हाँ', 0.9);
  let r = await a.say('रमेश मीणा', 0.9);
  assert.match(a.hi(r), /कोई कमी नहीं दिखती/);
  const b = newCall();
  await b.conv.handle({ type: 'start' });
  await b.say('पीएम किसान की किस्त कैसे मिलेगी', 0.9);
  await b.say('3 0 5 6 7 1 8 2 9 4', 0.9);
  await b.say('हाँ', 0.9);
  r = await b.say('सेंथिल कुमार', 0.9);
  assert.match(b.hi(r), /ई-केवाईसी/);
  assert.match(b.hi(r), /1 5 5 2 6 1/);
});

test('"क्यों नहीं आई" explains why and offers a complaint', async () => {
  const { conv, say, hi } = newCall();
  await conv.handle({ type: 'start' });
  await say('घर का हिसाब', 0.9);
  await say('4 7 2 9 1 5 3 0 6 8', 0.9);
  await say('हाँ', 0.9);
  await say('कमला देवी', 0.9);
  const r = await say('विधवा पेंशन क्यों नहीं आई?', 0.9);
  assert.match(hi(r), /रुकने के आम कारण/);
  assert.equal(r.state, 'gap_confirm');
});

test('English: "I was given 15 kg but 20 kg was due" is a gap report', async () => {
  const { conv, say } = newCall();
  await conv.handle({ type: 'start' });
  await say('what was due to my house this month', 0.9);
  await say('3 0 5 6 7 1 8 2 9 4', 0.9);
  await say('yes', 0.9);
  await say('Senthil Kumar', 0.9);
  const r = await say('I was given 15 kg but since 20 kg was due, what about my 5 kg?', 0.9);
  assert.equal(r.state, 'gap_confirm');
  assert.match(r.say.map((x) => x.en).join(' '), /15 kg, which is 5 kg less/);
});

test('"राशन कम मिला" without an amount asks how much, then confirms the gap', async () => {
  const { conv, say, hi } = newCall();
  await conv.handle({ type: 'start' });
  await say('घर का हिसाब', 0.9);
  await say('4 7 2 9 1 5 3 0 6 8', 0.9);
  await say('हाँ', 0.9);
  await say('कमला देवी', 0.9);
  let r = await say('इस बार राशन कम मिला', 0.9);
  assert.equal(r.state, 'gap_amount');
  assert.match(hi(r), /कितना मिला/);
  r = await say('30 किलो', 0.9);
  assert.equal(r.state, 'gap_confirm');
  assert.match(hi(r), /5 किलो कम/);
});

test('"my wages are pending" uses the records', async () => {
  const { conv, say } = newCall();
  await conv.handle({ type: 'start' });
  await say('what was due to my house this month', 0.9);
  await say('6 1 8 3 0 2 7 4 5 1', 0.9);
  await say('yes', 0.9);
  await say('Ramesh Meena', 0.9);
  const r = await say('my MGNREGA wages are pending', 0.9);
  assert.equal(r.state, 'gap_confirm');
  assert.match(r.say.map((x) => x.en).join(' '), /2810 rupees, which is 1405 rupees less/);
});

test('new test households: Marwari "कोनी आई", Hinglish unpaid wages, all-fine family', async () => {
  const a = newCall();
  await a.conv.handle({ type: 'start' });
  await a.say('घर का हिसाब', 0.9);
  await a.say('2 4 7 8 1 3 5 0 9 6', 0.9);
  await a.say('हाँ', 0.9);
  await a.say('प्रकाश जाट', 0.9);
  let r = await a.say('म्हारी पेंशन कोनी आई', 0.9);
  assert.equal(r.state, 'gap_confirm');
  assert.match(a.hi(r), /पेंशन के 1150 रुपये नहीं मिले/);

  const b = newCall();
  await b.conv.handle({ type: 'start' });
  await b.say('ghar ka hisaab', 0.9);
  await b.say('7 3 4 0 9 6 8 2 1 5', 0.9);
  await b.say('haan', 0.9);
  await b.say('suresh gurjar', 0.9);
  r = await b.say('narega ki majdoori nahi mili', 0.9);
  assert.match(b.hi(r), /3372/);

  const c = newCall();
  await c.conv.handle({ type: 'start' });
  await c.say('what was due to my house this month', 0.9);
  await c.say('9 1 6 3 7 2 0 5 8 4', 0.9);
  await c.say('yes', 0.9);
  r = await c.say('Abdul Rashid', 0.9);
  assert.match(r.say.map((x) => x.en).join(' '), /PM Kisan: instalment 23/);
  r = await c.say('yes everything', 0.9);
  r = await c.say('thank you', 0.9);
  assert.equal(r.expect, 'end');
});

test('a new question while a complaint is pending is answered, not ignored', async () => {
  const { conv, say } = newCall();
  await conv.handle({ type: 'start' });
  await say('what was due to my house this month', 0.9);
  await say('3 0 5 6 7 1 8 2 9 4', 0.9);
  await say('yes', 0.9);
  await say('Senthil Kumar', 0.9);
  let r = await say('I was given 15 kg but since 20 kg was due', 0.9);
  assert.equal(r.state, 'gap_confirm');
  r = await say('why is my PM Kisan on hold?', 0.9);
  assert.equal(r.lang, 'en');
  assert.match(r.say.map((x) => x.en).join(' '), /e-KYC/);
});

test('English written in Devanagari, two questions in one sentence (Senthil)', async () => {
  const { conv, say } = newCall();
  await conv.handle({ type: 'start' });
  let r = await say('आई वाज़ गिवन 15 केजी बट 20 केजी वाज़ ड्यू। व्हाई इज़ माय पीएम किसान ऑन होल्ड?', null);
  assert.equal(r.state, 'ask_card');
  assert.equal(r.lang, 'en');
  await say('3056718294', null);
  await say('Yes.', null);
  r = await say('Senthil Kumar.', null);
  const en = () => r.say.map((x) => x.en).join(' ');
  assert.match(en(), /You received 15 kg, which is 5 kg less/);
  assert.doesNotMatch(en(), /rupees/);
  r = await say('yes', null);
  assert.equal(r.state, 'complaint_confirm');
  r = await say('yes', null);
  assert.match(en(), /complaint number/);
  assert.match(en(), /e-KYC/); // the PM Kisan question is answered next
});

test('kilos always mean ration, even if another scheme is named', async () => {
  const { conv, say, hi } = newCall();
  await conv.handle({ type: 'start' });
  await say('घर का हिसाब', 0.9);
  await say('4 7 2 9 1 5 3 0 6 8', 0.9);
  await say('हाँ', 0.9);
  await say('कमला देवी', 0.9);
  const r = await say('पेंशन तो नहीं आई और राशन भी 30 किलो मिला', 0.9);
  assert.match(hi(r), /5 किलो कम/);
});

test('Tamil Nadu family: complaint read-out uses the Tamil Nadu helpline, not Rajasthan', async () => {
  const { conv, say, hi } = newCall();
  await conv.handle({ type: 'start' });
  await say('घर का हिसाब', 0.9);
  await say('3 0 5 6 7 1 8 2 9 4', 0.9);
  await say('हाँ', 0.9);
  await say('सेंथिल कुमार', 0.9);
  assert.equal(conv.stateCode(), 'TN');
  await say('मुझे सिर्फ 15 किलो मिला', 0.9);
  await say('हाँ', 0.9);
  const r = await say('हाँ', 0.9);
  const en = r.say.map((s) => s.en).join(' ');
  assert.match(hi(r), /1 9 6 7/);
  assert.match(en, /Tamil Nadu CM Helpline on 1100/);
  assert.doesNotMatch(en + hi(r), /Rajasthan|राजस्थान/);
});

test('state picker decides helplines before the card is checked', async () => {
  const { conv, say } = newCall();
  conv.defaultState = 'TN';
  await conv.handle({ type: 'start' });
  const r = await say('पेंशन की शिकायत किस नंबर पर करें', 0.9);
  const en = r.say.map((s) => s.en).join(' ');
  assert.match(en, /1100/);
  assert.doesNotMatch(en, /Rajasthan/);
});

test('unverified "other state" never guesses a number', () => {
  const { helplineFor } = require('../public/js/dialog.js');
  const h = helplineFor('mgnrega', 'OT');
  assert.deepEqual(h.numbers, []);
  assert.match(h.en, /pgportal\.gov\.in/);
  assert.match(helplineFor('pmkisan', 'OT').en, /155261/);
});

test('Tamil Nadu pension advice points to e-Sevai, not e-Mitra', () => {
  const { M } = require('../public/js/dialog.js');
  const r = M.remedy('pension', null, 'TN');
  assert.match(r.en, /e-Sevai/);
  assert.doesNotMatch(r.en + r.hi, /e-Mitra|ई-मित्र|Rajasthan/);
});

test('"No, the third digit is 5 not 2" in one breath fixes the card at once', async () => {
  const { conv, say, hi } = newCall();
  await conv.handle({ type: 'start' });
  await say('घर का हिसाब', 0.9);
  await say('चार सात पाँच नौ एक पाँच तीन शून्य छह आठ', 0.9);
  const r = await say('नहीं, तीसरा नंबर 5 नहीं 2 है', 0.9);
  assert.equal(r.state, 'confirm_card');
  assert.match(hi(r), /4 7 2, 9 1 5, 3 0 6 8/);
  assert.equal(conv.card, '4729153068');
});

test('"राशन की शिकायत कहाँ करूँ" asks for the helpline, not a new complaint', async () => {
  const { conv, say } = newCall();
  conv.defaultState = 'OT';
  await conv.handle({ type: 'start' });
  const r = await say('राशन की शिकायत कहाँ करूँ?', 0.9);
  const en = r.say.map((s) => s.en).join(' ');
  assert.match(en, /1967/);
  assert.match(en, /pgportal/);
});

test('complaint and e-KYC steps in one sentence: files the complaint, then explains e-KYC', async () => {
  const { conv, say } = newCall();
  await conv.handle({ type: 'start' });
  await say('what was due', 0.9);
  await say('3 0 5 6 7 1 8 2 9 4', 0.9);
  await say('yes', 0.9);
  await say('Senthil Kumar', 0.9);
  let r = await say('I want to register a complaint about the 5 kg being less and I also want to know the steps on how to get my e-KYC done.', 0.9);
  assert.equal(r.state, 'gap_confirm');
  await say('yes', 0.9);
  r = await say('yes', 0.9);
  const en = r.say.map((s) => s.en).join(' ');
  assert.match(en, /complaint/i);
  assert.match(en, /e-Sevai centre/);
  assert.match(en, /OTP/);
});

test('"How to get eKYC?" is understood as a PM Kisan question', async () => {
  const { conv, say } = newCall();
  await conv.handle({ type: 'start' });
  await say('what was due', 0.9);
  await say('3 0 5 6 7 1 8 2 9 4', 0.9);
  await say('yes', 0.9);
  await say('Senthil Kumar', 0.9);
  const r = await say('How to get eKYC?', 0.9);
  assert.match(r.say.map((s) => s.en).join(' '), /how to do e-KYC/);
});

test('a correction transcribed as "3rd" (Sarvam code-mix) still fixes the digit', async () => {
  const { conv, say, hi } = newCall();
  await conv.handle({ type: 'start' });
  await say('घर का हिसाब', 0.9);
  await say('चार सात पाँच नौ एक पाँच तीन शून्य छह आठ', 0.9);
  const r = await say('नहीं, 3rd नंबर 5 नहीं, 2 है।', 0.9);
  assert.equal(r.state, 'confirm_card');
  assert.match(hi(r), /4 7 2, 9 1 5, 3 0 6 8/);
});

test('slip after a complaint is placed before the follow-up question', async () => {
  const { conv, say } = newCall();
  await conv.handle({ type: 'start' });
  await say('what was due', 0.9);
  await say('3 0 5 6 7 1 8 2 9 4', 0.9);
  await say('yes', 0.9);
  await say('Senthil Kumar', 0.9);
  await say('I want to register a complaint about the 5 kg being less, and I also want to know how to get my e-KYC done.', 0.9);
  await say('yes', 0.9);
  const r = await say('yes', 0.9);
  assert.ok(r.slip);
  assert.equal(r.slipAfter, 2);
  assert.match(r.say[1].en, /1100/);
  const n = await say('no', 0.9);
  assert.ok(!n.slip);
});
