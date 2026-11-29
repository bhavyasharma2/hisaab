# Hisaab

**Hisaab lets a family check, by voice and in their own dialect, whether they received everything they were owed under welfare schemes. When something is missing, it files a complaint, also by voice.**

India Runs on Voice hackathon · Round 2 · Theme: Public infrastructure and civic services · Rajasthan

- **Demo video:** https://youtu.be/PfFMEH_28_o
- **Live link:** https://hisaab-kll9.onrender.com (open in Chrome and allow the microphone; the free server may take up to a minute to wake up on the first visit)

---

## Run it (one command)

```bash
docker compose up --build
```

Then open **http://localhost:3000** in **Chrome or Edge** and allow the microphone. The product page is at **http://localhost:3000/about.html**.

- No API keys. No `.env` file needed (`.env.example` lists the optional settings).
- **Optional: Sarvam AI speech recognition.** Run `SARVAM_API_KEY=your_key docker compose up --build` (or put the key in `.env` when running with Node). The settings panel switches to Sarvam automatically. Without a key, the panel shows "Key not set" and the browser's recognition is used.
- Without Docker: `node server.js` (Node 18 or newer, no `npm install` needed: there are no dependencies).
- Speech recognition uses the browser's built-in Web Speech API, which needs an internet connection in Chrome/Edge.
- No microphone, or using Firefox/Safari? Press **⌨️** on the phone and type instead. It drives exactly the same conversation. The **📋 Try it** button on the phone lists the test numbers and things to say.

## Try this call

| Test card number | Head of family | Language | What to try |
|---|---|---|---|
| 472 915 3068 | कमला देवी (Kamla Devi) | Hindi | Records say 35 kg given: say "मुझे सिर्फ़ 30 किलो मिला". Ask "विधवा पेंशन क्यों नहीं आई?" |
| 618 302 7451 | रमेश मीणा (Ramesh Meena) | Hindi | MGNREGA wages pending. Ask "मेरी शिकायत का क्या हुआ?" |
| 305 671 8294 | Senthil Kumar (Pollachi, Tamil Nadu) | English | "I was given 15 kg but 20 kg was due." Ask "why is my PM Kisan on hold?" — the helplines read out are Tamil Nadu's (1100), not Rajasthan's |
| 734 096 8215 | सुरेश गुर्जर (Suresh Gurjar) | Hinglish | MGNREGA not paid at all: "narega ki majdoori nahi mili" |
| 825 160 3947 | गीता बैरवा (Geeta Bairwa) | Hindi | Everything arrived: try "sab mila" |
| 916 372 0584 | Abdul Rashid | English | All fine: "did my PM Kisan come?" |
| 247 813 5096 | प्रकाश जाट (Prakash Jat) | Marwari | "म्हारी पेंशन कोनी आई". PM Kisan held because the bank account is not linked |

1. Press **Start call**. Say: *"इस महीने घर में क्या-क्या आना था?"*
2. Say the card number digit by digit: *"चार सात दो नौ एक पांच तीन शून्य छह आठ"*. It is read back. Say *"हाँ"*.
3. Say the name: *"कमला देवी"*. You hear every scheme: what was due and what the records show.
4. Say *"मुझे सिर्फ़ 30 किलो मिला"*. It confirms the 5 kg gap and points out that the records claim 35 kg was given.
5. Say *"हाँ"* twice. The complaint is read back, filed, and you hear a complaint number digit by digit.

6. A slip appears in the chat: **Complaint slip** opens a printable page with the complaint number, the gap, and the helpline to call if it is not resolved (1967 for ration and 155261 for PM Kisan everywhere; for pension, MGNREGA and the ration back-up line, the family's own state helpline).

### State-aware helplines
Each family's record carries its state, so after the card check the helplines and advice match where the caller lives: Rajasthan Sampark 181 and e-Mitra for Rajasthan families, the Tamil Nadu CM Helpline 1100 and e-Sevai centres for Tamil Nadu, and so on (Uttar Pradesh 1076, Madhya Pradesh 181, Andhra Pradesh 1902). Before the card check, **Settings → Caller's state** decides. A state whose number we have not verified gets "your state's CM helpline, or pgportal.gov.in" rather than a guessed number.

### Market background noise
**Settings → Play market background noise** plays a bazaar made live in the browser with WebAudio (no audio files): distant traffic, about nine people talking around you, a vendor calling out, and random horns, a passing motorbike, a cycle bell and steel utensils. Turn it on to show the speech recognition working through street noise.
7. Open **Officials' view** (top right). The complaint appears within 5 seconds, grouped under the family's ration shop. Fair Price Shop 7, Kalwar is flagged **Inspect** because several families report less ration than its records claim.

Also try: *"राशन की शिकायत किस नंबर पर करें"*, *"म्हारो राशन कित्तो आयो"* (Marwari), *"हमार शिकायत का भइल"* (Bhojpuri), *"pinshan aayi ki nahi"*, *"did my pension come this month"*, *"तीसरा नंबर 5 नहीं 2 है"* to fix one digit, *"फिर से बोलो"* to hear the last reply again slowly, and the **market noise** switch.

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
- **No double counting.** A second complaint for the same scheme and month returns the existing complaint number.

## Speak in your own language

The language picker at the top of the phone switches the caller's language: हिन्दी, English, বাংলা, தமிழ், తెలుగు, ગુજરાતી, ਪੰਜਾਬੀ, ଓଡ଼ିଆ, ಕನ್ನಡ, മലയാളം, मराठी.

- The phone's labels (helpline title, buttons, prompts) change instantly, with or without a key.
- With a Sarvam key, the whole conversation runs in that language: Sarvam transcribes the caller's speech, Sarvam Translate turns it into Hindi, the same conversation engine handles it (same read-back and confirmation rules), and the reply is translated back and spoken with Sarvam's Bulbul voice.
- Card and complaint numbers keep their digit-by-digit spacing after translation, and digits in Bengali, Tamil, Telugu, Gujarati, Gurmukhi, Odia, Kannada and Malayalam script are understood.
- Without a key, choosing another language shows a note and the conversation stays in Hindi.

## Speech engines

| | Browser (default) | Sarvam AI (optional) |
|---|---|---|
| Key needed | No | `SARVAM_API_KEY` on the server (never sent to the browser) |
| Browsers | Chrome, Edge | Any browser that can record audio (Chrome, Edge, Firefox, Safari) |
| Indian accents and dialects | Good for standard Hindi | Built for Indian languages, code-mixed speech and regional accents |
| Domain words | No hints | Primed with `keyterms`: scheme names, family names and villages from the records |
| Confidence score | Per sentence (when the browser gives one) | Not provided, so the read-back rule matters even more |
| If it fails | Typed / keypad fallback | Falls back to the browser engine automatically, mid-call |

How Sarvam mode works: the browser records one utterance (voice-activity detection waits for speech and stops after about 1.2 seconds of quiet), sends it to `/api/stt` on our server, and the server calls Sarvam's speech-to-text API (`saaras:v4`, `codemix` mode, `keyterms`). Cost at Sarvam's listed rate of ₹30 per hour of audio is about ₹1.50 for a 3-minute call.

## Officials' view

`/officials.html` groups every complaint by ration shop, totals the kilograms reported short and flags any shop with 3 or more short-ration complaints for inspection. Card numbers are masked (XXXXXX3068) and caller names are never shown, so a family's identity is not exposed to the dealer. In production this page would sit behind an official login.

## How it is built

```
public/js/nlu.js     Language rules: dialect mapping, digits, amounts, schemes, yes/no, intents, names
public/js/dialog.js  Conversation engine (state machine). Pure logic, no I/O. Shared by browser and tests.
public/js/voice.js   Speech in/out: browser recognition, or recording + voice-activity detection for Sarvam; market noise
public/about.html    Landing page (product overview, links to the demo)
public/slip.html     Printable complaint slip
public/officials.html Officials' view: complaints by ration shop, repeat-pattern flags
src/sarvam.js        Optional Sarvam client (server side, key from env): speech-to-text, translation, voice
public/js/i18n.js    Caller languages and the phone screen's labels in 11 languages
public/js/app.js     Phone screen, keypad, demo panel, conversation loop, barge-in
src/store.js         Mock records office: card + name check, session tokens, complaints
server.js            Zero-dependency Node HTTP server: static files + JSON API
data/households.json Sample households shaped like PDS / NSAP / PM-KISAN / NREGA portal data
tests/               50 tests: language rules, full conversations, API, Sarvam client (mocked), slip, officials view
```

API (JSON): `POST /api/verify-card`, `POST /api/verify-name` (returns a session token), `GET /api/household?token=`, `POST /api/complaints`, `GET /api/complaints?token=`, `GET /api/complaints/slip?id=&token=`, `GET /api/officials/summary`, `POST /api/stt?lang=` (audio in, transcript out), `POST /api/translate`, `POST /api/tts` (all three return 503 "key_not_set" without a Sarvam key), `GET /api/health`, `GET /api/config`.

Run tests: `npm test` (Node's built-in test runner, no install).

## Honest limits of this prototype

- The records are **sample data**. Real scheme portals need OTP and captcha and offer no open API. The full version needs a partnership with a state food or welfare department.
- Without a Sarvam key, speech recognition and the Hindi voice come from the browser (Chrome/Edge), and quality depends on the device. Replies are always spoken by the browser's voice.
- The officials' view is open in this prototype for demo purposes.
- The dialect word list is a starting set. It is meant to grow from real calls.

## License

MIT
