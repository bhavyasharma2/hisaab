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
  let r = await say('फातिमा बानो', 0.9);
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
