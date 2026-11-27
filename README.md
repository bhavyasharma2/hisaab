# Hisaab

**Hisaab lets a family check, by voice and in their own dialect, whether they received everything they were owed under welfare schemes. When something is missing, it files a complaint, also by voice.**

India Runs on Voice hackathon · Round 2 · Theme: Public infrastructure and civic services · Rajasthan

---

## Run it (one command)

```bash
docker compose up --build
```

Then open **http://localhost:3000** in **Chrome or Edge** and allow the microphone.

- No API keys. No `.env` file needed (`.env.example` lists the only optional settings).
- Without Docker: `node server.js` (Node 18 or newer, no `npm install` needed: there are no dependencies).
- Speech recognition uses the browser's built-in Web Speech API, which needs an internet connection in Chrome/Edge.
- No microphone, or using Firefox/Safari? Use **"Type what the caller says"** in the right-hand panel. It drives exactly the same conversation.

## Try this call

| Test card number | Head of family | What to try |
|---|---|---|
| 472 915 3068 | कमला देवी (Kamla Devi) | Records say 35 kg ration given. Say you only got 30. |
| 618 302 7451 | रमेश मीणा (Ramesh Meena) | MGNREGA wages pending. Ask "मेरी शिकायत का क्या हुआ?" |
| 305 671 8294 | फातिमा बानो (Fatima Bano) | PM Kisan on hold (e-KYC). Ration short in the records. |

1. Press **Start call**. Say: *"इस महीने घर में क्या-क्या आना था?"*
2. Say the card number digit by digit: *"चार सात दो नौ एक पांच तीन शून्य छह आठ"*. It is read back. Say *"हाँ"*.
3. Say the name: *"कमला देवी"*. You hear every scheme: what was due and what the records show.
4. Say *"मुझे सिर्फ़ 30 किलो मिला"*. It confirms the 5 kg gap and points out that the records claim 35 kg was given.
5. Say *"हाँ"* twice. The complaint is read back, filed, and you hear a complaint number digit by digit.

Also try: *"म्हारो राशन कित्तो आयो"* (Marwari), *"हमार शिकायत का भइल"* (Bhojpuri), *"pinshan aayi ki nahi"*, *"did my pension come this month"*, *"तीसरा नंबर 5 नहीं 2 है"* to fix one digit, *"फिर से बोलो"* to hear the last reply again slowly, and the **market noise** switch.

## What makes it different: it never guesses silently

Speech tools often mishear dialects and say nothing. For a card number or a ration amount, a silent wrong guess costs a family real money. So Hisaab:

- **Reads back every card number, amount and name** before acting on it. Numbers are read in groups (4 7 2, 9 1 5, 3 0 6 8).
- **Fixes one digit by position.** "तीसरा नंबर 5 नहीं 9 है" changes only the third digit.
- **Asks an either-or question when unsure.** A mispronounced scheme name, or anything under 75% confidence: "क्या आपने पेंशन कहा या राशन?"
- **Never picks the closest record.** An unknown card number is reported as not found, never matched to a similar one.
- **Checks the head-of-family name** before revealing any household details. A wrong name reveals nothing.
- **Handles noise.** "मुझे ठीक से सुनाई नहीं दिया" on unclear audio. After two misses it offers the on-screen keypad.
- **Handles silence.** It asks once if you are there, then ends the call politely.
- **Understands dialect words** (कित्तो, म्हारो, भइल, आयो, pinshan, rasan, narega…), Hinglish, Devanagari or Roman script, and "double 5". The panel shows every word it mapped.
- **Replies in English** when the caller mostly speaks English.

## How it is built

```
public/js/nlu.js     Language rules: dialect mapping, digits, amounts, schemes, yes/no, intents, names
public/js/dialog.js  Conversation engine (state machine). Pure logic, no I/O. Shared by browser and tests.
public/js/voice.js   Browser speech in/out (Web Speech API, hi-IN) + generated market noise
public/js/app.js     Phone screen, keypad, demo panel, conversation loop, barge-in
src/store.js         Mock records office: card + name check, session tokens, complaints
server.js            Zero-dependency Node HTTP server: static files + JSON API
data/households.json Sample households shaped like PDS / NSAP / PM-KISAN / NREGA portal data
tests/               31 tests: language rules, full conversations, API
```

API (all JSON): `POST /api/verify-card`, `POST /api/verify-name` (returns a session token), `GET /api/household?token=`, `POST /api/complaints`, `GET /api/complaints?token=`, `GET /api/health`, `GET /api/config`.

Run tests: `npm test` (Node's built-in test runner, no install).

## Honest limits of this prototype

- The records are **sample data**. Real scheme portals need OTP and captcha and offer no open API. The full version needs a partnership with a state food or welfare department.
- Speech recognition and the Hindi voice come from the browser (Chrome/Edge). Quality depends on the device. The design allows swapping in an Indic speech service (for example Sarvam or Bhashini) behind the same `voice.js` interface.
- The dialect word list is a starting set. It is meant to grow from real calls.

## License

MIT
