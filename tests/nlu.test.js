'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const NLU = require('../public/js/nlu.js');

test('card digits: numerals, Hindi words, Devanagari digits, double', () => {
  assert.equal(NLU.extractDigits('4 7 2 9 1 5 3 0 6 8'), '4729153068');
  assert.equal(NLU.extractDigits('472 915 3068'), '4729153068');
  assert.equal(NLU.extractDigits('चार सात दो नौ एक पांच तीन शून्य छह आठ'), '4729153068');
  assert.equal(NLU.extractDigits('४७२९१५३०६८'), '4729153068');
  assert.equal(NLU.extractDigits('char saat do nau ek paanch teen zero chhe aath'), '4729153068');
  assert.equal(NLU.extractDigits('double 5 6'), '556');
  assert.equal(NLU.extractDigits('मेरा नंबर है 47 29 15 30 68'), '4729153068');
});

test('card digits: verb "do" and "ek baar" are not digits', () => {
  assert.equal(NLU.extractDigits('नंबर लिख दो 4 7'), '47');
  assert.equal(NLU.extractDigits('ek baar phir 1 2 3'), '123');
});

test('quantities with units', () => {
  assert.deepEqual(NLU.parseQuantity('मुझे सिर्फ 30 किलो मिला'), { value: 30, unit: 'kg', shortfall: false });
  assert.deepEqual(NLU.parseQuantity('mujhe sirf tees kilo mila'), { value: 30, unit: 'kg', shortfall: false });
  assert.deepEqual(NLU.parseQuantity('1,000 रुपये आए'), { value: 1000, unit: 'inr', shortfall: false });
  assert.deepEqual(NLU.parseQuantity('do hazaar rupaye mile'), { value: 2000, unit: 'inr', shortfall: false });
  assert.deepEqual(NLU.parseQuantity('पांच किलो कम मिला'), { value: 5, unit: 'kg', shortfall: true });
  assert.deepEqual(NLU.parseQuantity('₹1500 mile'), { value: 1500, unit: 'inr', shortfall: false });
  assert.equal(NLU.parseQuantity('pension nahi aayi'), null);
});

test('yes / no, with negation winning', () => {
  assert.equal(NLU.yesNo('हाँ'), 'yes');
  assert.equal(NLU.yesNo('हां जी सही है'), 'yes');
  assert.equal(NLU.yesNo('haan ji'), 'yes');
  assert.equal(NLU.yesNo('bhej do'), 'yes');
  assert.equal(NLU.yesNo('नहीं गलत है'), 'no');
  assert.equal(NLU.yesNo('sahi nahi hai'), 'no');
  assert.equal(NLU.yesNo('जी नहीं'), 'no');
  assert.equal(NLU.yesNo('naa'), 'no');
  assert.equal(NLU.yesNo('pata nahi kya'), 'no');
  assert.equal(NLU.yesNo('राशन'), null);
});

test('digit corrections', () => {
  assert.deepEqual(NLU.parseCorrection('तीसरा नंबर 5 नहीं 9 है'), { position: 3, digit: '9' });
  assert.deepEqual(NLU.parseCorrection('teesra number paanch nahi nau hai'), { position: 3, digit: '9' });
  assert.deepEqual(NLU.parseCorrection('आखिरी 4 है'), { position: 10, digit: '4' });
  assert.equal(NLU.parseCorrection('pata nahi'), null);
});

test('schemes: exact, dialect and mispronounced', () => {
  assert.equal(NLU.detectSchemes('मेरी पेंशन आई कि नहीं')[0].scheme, 'pension');
  assert.equal(NLU.detectSchemes('pinshan aayi ki nahi')[0].scheme, 'pension');
  assert.equal(NLU.detectSchemes('पिंशन')[0].scheme, 'pension');
  assert.equal(NLU.detectSchemes('rasan kitto milyo')[0].scheme, 'ration');
  assert.equal(NLU.detectSchemes('narega ki majdoori')[0].scheme, 'mgnrega');
  const fuzzy = NLU.detectSchemes('penshun aayi');
  assert.equal(fuzzy[0].scheme, 'pension');
  assert.equal(fuzzy[0].exact, false);
});

test('dialect normalisation is reported', () => {
  const n = NLU.normalize('म्हारो राशन कित्तो');
  assert.equal(n.text, 'मेरा राशन कितना');
  assert.ok(n.changes.length >= 2);
});

test('intents', () => {
  const I = (s) => NLU.classify(s).intent;
  assert.equal(I('इस महीने घर में क्या-क्या आना था?'), 'check_all');
  assert.equal(I('is mahine ghar mein kya kya aana tha'), 'check_all');
  assert.equal(I('what was due to my house this month'), 'check_all');
  assert.equal(I('मेरी पेंशन आई कि नहीं?'), 'check_one');
  assert.equal(I('did my pension come'), 'check_one');
  assert.equal(I('मुझे सिर्फ 30 किलो मिला'), 'report_gap');
  assert.equal(I('पेंशन नहीं आई'), 'report_gap');
  assert.equal(I('5 kilo kam mila'), 'report_gap');
  assert.equal(I('शिकायत कर दो'), 'complaint');
  assert.equal(I('मेरी शिकायत का क्या हुआ'), 'complaint_status');
  assert.equal(I('हमार शिकायत का भइल'), 'complaint_status');
  assert.equal(I('फिर से बोलो'), 'repeat');
  assert.equal(I('बस धन्यवाद'), 'bye');
  assert.equal(I('हां सब मिला'), 'yes');
  assert.equal(I('नहीं'), 'no');
  assert.equal(I('आज मौसम कैसा है'), 'unknown');
  assert.equal(I(''), 'empty');
});

test('language detection', () => {
  assert.equal(NLU.detectLang('did my pension come this month'), 'en');
  assert.equal(NLU.detectLang('meri pension aayi ki nahi'), 'hi');
  assert.equal(NLU.detectLang('मेरी pension आई'), 'hi');
});

test('name matching', () => {
  const rec = { hi: 'कमला देवी', en: 'Kamla Devi' };
  assert.ok(NLU.nameScore('कमला देवी', rec) >= 0.8);
  assert.ok(NLU.nameScore('मुखिया का नाम कमला देवी जी', rec) >= 0.8);
  assert.ok(NLU.nameScore('kamla devi', rec) >= 0.8);
  assert.ok(NLU.nameScore('कमला', rec) >= 0.8);
  const near = NLU.nameScore('कमल देवी', rec);
  assert.ok(near >= 0.55, 'near miss should be at least "maybe": ' + near);
  assert.ok(NLU.nameScore('सुरेश कुमार', rec) < 0.55);
});

test('digit grouping for read-back', () => {
  assert.equal(NLU.groupDigits('4729153068'), '4 7 2, 9 1 5, 3 0 6 8');
});

test('helpline questions', () => {
  assert.equal(NLU.classify('राशन की शिकायत कहां करें, हेल्पलाइन नंबर बताओ').intent, 'helpline');
  assert.equal(NLU.classify('kis number pe shikayat karu').intent, 'helpline');
});

test('"what can I do" questions', () => {
  const I = (s) => NLU.classify(s).intent;
  assert.equal(I('विधवा पेंशन के लिए कोई उपाय है'), 'remedy');
  assert.equal(I('pension nahi aayi to kya karu'), 'remedy');
  assert.equal(I('मेरी पेंशन कैसे मिलेगी'), 'remedy');
  assert.equal(I('what can i do about my pension'), 'remedy');
  assert.equal(I('मुझे 30 किलो मिला क्या करूं'), 'report_gap');
});

test('"why" questions get the reason and next steps', () => {
  const I = (s) => NLU.classify(s).intent;
  assert.equal(I('विधवा पेंशन क्यों नहीं आई?'), 'remedy');
  assert.equal(I('pension kyun nahi aayi'), 'remedy');
  assert.equal(I('why did my pension not come'), 'remedy');
  assert.equal(I('पीएम किसान की किस्त क्यों रुकी है'), 'remedy');
});

test('more natural phrasings', () => {
  const I = (s) => NLU.classify(s).intent;
  const cases = [
    ['इस बार राशन कम मिला', 'report_gap'], ['dealer ne 5 kilo kam diya', 'report_gap'], ['राशन वाले ने पूरा राशन नहीं दिया', 'report_gap'],
    ['meri pension kab aayegi', 'check_one'], ['mera paisa nahi aaya', 'report_gap'], ['नरेगा की मजदूरी अभी तक नहीं मिली', 'report_gap'],
    ['मेरे खाते में पैसे आए या नहीं', 'check_all'], ['sab batao', 'check_all'], ['shikayat darj karo', 'complaint'],
    ['मेरी शिकायत कहां तक पहुंची', 'complaint_status'], ['helpline number kya hai', 'helpline'], ['ना जी', 'no'],
    ['my wages are pending', 'report_gap'], ['I did not get my pension', 'report_gap'], ['did my pension come', 'check_one'],
    ['why is my ration less', 'remedy'], ['ration kam kyu mila', 'remedy']
  ];
  for (const [s, want] of cases) assert.equal(I(s), want, s);
});
