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
  const shops = new Map((data.shops || []).map((s) => [s.id, s]));
  const complaints = data.complaints.map((c) => Object.assign({}, c, { filedAt: new Date(c.filedAt).toISOString() }));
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
    return { card: h.card, head: h.head, village: h.village, state: h.state || 'RJ', month: data.month, schemes: h.schemes };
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
    // One open complaint per family, scheme and month: repeat calls must not
    // inflate a shop's count in the officials' view.
    const existing = complaints.find((x) => x.card === card && x.scheme === b.scheme && x.month === data.month && !/resolved/i.test(x.status.en));
    if (existing) return { id: existing.id, duplicate: true };
    const h = households.get(card);
    const c = {
      id: newComplaintId(),
      card,
      shop: h.shop || null,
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

  const maskCard = (card) => 'XXXXXX' + String(card).slice(-4);

  /** One complaint, for the printable slip. Only for the caller who filed it. */
  function getComplaint(token, id) {
    const card = cardForToken(token);
    if (!card) return null;
    const c = complaints.find((x) => x.id === String(id) && x.card === card);
    if (!c) return null;
    const h = households.get(card);
    return Object.assign({}, c, {
      card: maskCard(card),
      head: h.head,
      village: h.village,
      state: h.state || 'RJ',
      shopName: c.shop && shops.has(c.shop) ? shops.get(c.shop).name : null
    });
  }

  /**
   * Officials' view: complaints grouped by ration shop. Card numbers are
   * masked and no caller names are included, so the view can be shared
   * with a block office without exposing who complained.
   */
  function officialsSummary() {
    const byShop = new Map();
    for (const c of complaints) {
      const key = c.shop || 'unknown';
      if (!byShop.has(key)) byShop.set(key, { shop: key, name: shops.has(key) ? shops.get(key).name : { hi: key, en: key }, total: 0, rationShort: 0, kgShort: 0, open: 0, schemes: {}, last: null });
      const s = byShop.get(key);
      s.total++;
      s.schemes[c.scheme] = (s.schemes[c.scheme] || 0) + 1;
      if (!/resolved|हल/i.test(c.status.en)) s.open++;
      if (c.scheme === 'ration' && c.unit === 'kg' && c.due !== null && c.received !== null && c.received < c.due) {
        s.rationShort++;
        s.kgShort += c.due - c.received;
      }
      if (!s.last || c.filedAt > s.last) s.last = c.filedAt;
    }
    const shopsOut = Array.from(byShop.values())
      .map((s) => Object.assign(s, { flag: s.rationShort >= 3 }))
      .sort((a, b) => (b.flag - a.flag) || (b.rationShort - a.rationShort) || (b.total - a.total));
    const recent = complaints.slice()
      .sort((a, b) => (a.filedAt < b.filedAt ? 1 : -1))
      .slice(0, 15)
      .map((c) => ({
        id: c.id, card: maskCard(c.card), scheme: c.scheme, shop: c.shop,
        shopName: c.shop && shops.has(c.shop) ? shops.get(c.shop).name : null,
        due: c.due, received: c.received, recordGiven: c.recordGiven, unit: c.unit, filedAt: c.filedAt, status: c.status
      }));
    const schemes = {};
    for (const c of complaints) schemes[c.scheme] = (schemes[c.scheme] || 0) + 1;
    return { total: complaints.length, month: data.month, shops: shopsOut, schemes, recent };
  }

  /** Words to prime the speech engine with: names and places in the records. */
  function keyterms() {
    const out = [];
    for (const h of data.households) out.push(h.head.hi, h.village.hi.split(',')[0]);
    for (const s of data.shops || []) out.push(s.village.hi);
    return out;
  }

  /** Sample callers shown in the judge panel so anyone can test the flow. */
  function demoCallers() {
    return data.households.map((h) => ({ card: h.card, head: h.head, village: h.village }));
  }

  return { verifyCard, verifyName, getHousehold, fileComplaint, listComplaints, getComplaint, officialsSummary, keyterms, demoCallers };
}

module.exports = { createStore };
