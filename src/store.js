'use strict';
/*
 * store.js — the "records office" for the prototype.
 *
 * Holds mock households and complaints in memory. A caller only gets a
 * session token after the card number AND the head-of-family name check
 * pass, and household details are only given out against that token.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const NLU = require('../public/js/nlu.js');

const NAME_YES = 0.8;
const NAME_MAYBE = 0.55;
const TOKEN_TTL_MS = 30 * 60 * 1000;

function createStore(dataFile) {
  const file = dataFile || path.join(__dirname, '..', 'data', 'households.json');
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  const households = new Map(data.households.map((h) => [h.card, h]));
  const complaints = data.complaints.map((c) => Object.assign({}, c));
  const sessions = new Map();

  function cleanCard(card) {
    return String(card || '').replace(/\D/g, '');
  }

  function verifyCard(card) {
    return { found: households.has(cleanCard(card)) };
  }

  /** Check the spoken head-of-family name against the record. */
  function verifyName(card, spokenName) {
    const h = households.get(cleanCard(card));
    if (!h) return { match: 'no' };
    const score = NLU.nameScore(spokenName, h.head);
    if (score >= NAME_YES) {
      const token = crypto.randomUUID();
      sessions.set(token, { card: h.card, expires: Date.now() + TOKEN_TTL_MS });
      return { match: 'yes', score, token, name: h.head };
    }
    if (score >= NAME_MAYBE) return { match: 'maybe', score, candidate: h.head };
    return { match: 'no', score };
  }

  function cardForToken(token) {
    const s = sessions.get(token);
    if (!s) return null;
    if (s.expires < Date.now()) {
      sessions.delete(token);
      return null;
    }
    return s.card;
  }

  function getHousehold(token) {
    const card = cardForToken(token);
    if (!card) return null;
    const h = households.get(card);
    return { card: h.card, head: h.head, village: h.village, month: data.month, schemes: h.schemes };
  }

  function newComplaintId() {
    let id;
    do {
      id = String(1000 + crypto.randomInt(9000));
    } while (complaints.some((c) => c.id === id));
    return id;
  }

  const SCHEMES = new Set(NLU.SCHEME_LIST);

  function fileComplaint(token, body) {
    const card = cardForToken(token);
    if (!card) return { error: 'not_verified' };
    const b = body || {};
    if (!SCHEMES.has(b.scheme)) return { error: 'bad_scheme' };
    const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : null);
    const c = {
      id: newComplaintId(),
      card,
      scheme: b.scheme,
      unit: b.unit === 'kg' ? 'kg' : 'inr',
      due: num(b.due),
      received: num(b.received),
      recordGiven: num(b.recordGiven),
      month: data.month,
      filedAt: new Date().toISOString(),
      status: { hi: 'शिकायत दर्ज हो गई है, जांच के लिए भेजी गई', en: 'Registered and sent for review' }
    };
    complaints.push(c);
    return { id: c.id };
  }

  function listComplaints(token) {
    const card = cardForToken(token);
    if (!card) return null;
    return complaints.filter((c) => c.card === card).map((c) => ({ id: c.id, scheme: c.scheme, status: c.status }));
  }

  /** Sample callers shown in the judge panel so anyone can test the flow. */
  function demoCallers() {
    return data.households.map((h) => ({ card: h.card, head: h.head, village: h.village }));
  }

  return { verifyCard, verifyName, getHousehold, fileComplaint, listComplaints, demoCallers };
}

module.exports = { createStore };
