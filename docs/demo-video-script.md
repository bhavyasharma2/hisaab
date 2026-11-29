# Hisaab — demo video script (about 2:55, limit 3:00)

Narration is an AI voiceover (Indian English voice, e.g. ElevenLabs or Sarvam Bulbul).
The two calls are real people: Kamla Devi (Hindi) and Senthil Kumar (English).

## Scenes

**Scene 1 · 0:00–0:20 · Landing page (`/about.html`), slow scroll** — VO:
> "For a daily-wage family, five kilos of ration or one pension payment is a big deal. But when it doesn't come, how do they even check? Many can't read a government portal, many don't have a smartphone, and nobody tells them where to complain. That's why I built Hisaab. You just ask, out loud, in your own language. Let's see it in action."

Cut to the app (tablet view).

**Scene 2 · 0:20–0:27 · App home, phone in tablet view** — VO:
> "Meet Kamla Devi, a widow from a village near Jaipur. She's going to ask about her family's benefits this month, in Hindi."

**Scene 3 · 0:27–1:35 · Kamla's call (real voice, no VO)**
1. Start call: "इस महीने घर में क्या-क्या आना था?"
2. Card, 3rd digit wrong on purpose: "चार सात पाँच नौ एक पाँच तीन शून्य छह आठ"
3. Read-back: "नहीं, तीसरा नंबर 5 नहीं 2 है"
4. Fixed number: "हाँ"
5. "कमला देवी"
6. App reads her schemes.
7. "मुझे सिर्फ़ 30 किलो मिला" → "हाँ" → "हाँ, भेज दो"
8. Complaint slip open for 2 seconds, then End.

Optional VO laid over step 3's read-back (keep it short, under the app audio):
> "She got one digit wrong. Hisaab reads it back, and she fixes just that digit."

**Scene 4 · 1:35–1:58 · Tablet view, then market noise switched on** — VO:
> "One thing I kept in mind: nobody calls from a quiet room. So I added a market noise mode. Traffic, people talking, a vendor shouting, horns. Now let's try a harder one. Senthil Kumar, from Tamil Nadu, asking in English, with all of this going on in the background."

Keep the noise audible under the VO.

**Scene 5 · 1:58–2:32 · Senthil's call, in noise (real voice, no VO)**
1. Start call: "What was due to my house this month?"
2. "3 0 5 6 7 1 8 2 9 4" → "yes"
3. "Senthil Kumar"
4. "I want to register a complaint about the 5 kg being less, and I also want to know how to get my e-KYC done."
5. "yes" → type "yes" with ⌨️
6. App files it, gives Tamil Nadu's 1100 helpline, explains e-KYC. Answer the next question: "no"
7. End, noise off.

**Scene 6 · 2:32–2:45 · Officials' view (`/officials.html`)** — VO:
> "Every complaint also lands here, grouped by ration shop. This shop in Kalwar has several families saying they got less, while its records say full ration was given. So it's flagged for inspection. And no names are shown, so the dealer never knows who complained."

**Scene 7 · 2:45–2:57 · Back to the landing page or a closing card** — VO:
> "That's Hisaab. Right now it runs in any browser, by voice or by typing. Next, I want to put it on a regular phone number, so anyone with a basic phone can just call and ask."

## Recording order
1. Record Kamla's call and Senthil's call as separate clips (Settings: hands-free on, subtitles on, caller's state Rajasthan; restart the server before each take).
2. Record silent screen clips: landing page scroll, app home, tablet view + turning noise on, officials' view.
3. Generate the VO lines as separate audio files.
4. Assemble in CapCut: VO over the silent clips, call clips with their own audio. Lower the market noise to about 30% under the Scene 4 VO.
