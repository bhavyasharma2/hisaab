# Hisaab — demo video script (target 2:50, hard limit 3:00)

**Setup before recording**
- Chrome, `http://localhost:3000`, Sarvam key in `.env`. Zoom the browser to 110% so text reads on YouTube.
- Settings: Speech engine **Auto**, Hands-free **on**, English subtitles **on**, market noise **off**, Caller's state **Rajasthan**.
- Open the phone in the large (tablet) view. Have `/officials.html` ready in a second tab, but don't open it yet.
- Record the screen with system audio and your mic (OBS, or Win+Alt+R). Speak like a caller: calm, normal speed.
- Upload to YouTube as **Unlisted**. Title: *Hisaab — check your ration, pension, PM Kisan and MGNREGA by voice*.

| Time | Who | On screen | Say / do |
|---|---|---|---|
| 0:00–0:15 | **AI voiceover** | Title card, then the app home | "Every month, crores of families are owed ration, pension, PM Kisan and MGNREGA money. Most have no easy way to check if they got all of it. Hisaab lets them check, and complain, just by asking, in their own language." |
| 0:15–0:22 | You | Press **Start call** | Let the greeting play. Say: *"इस महीने घर में क्या-क्या आना था?"* |
| 0:22–0:40 | You | Card read-back | Say the card with the third digit wrong on purpose: *"चार सात पाँच नौ एक पाँच तीन शून्य छह आठ"*. When it reads back, say: *"नहीं, तीसरा नंबर 5 नहीं 2 है"*. It reads back the fixed number → *"हाँ"*. |
| 0:40–0:48 | You | Name check | *"कमला देवी"*. Nothing is shown until card and name match. |
| 0:48–1:05 | You | Full account | Let it read ration, pension, MGNREGA. The records table fills in beside the phone. |
| 1:05–1:30 | You | The key moment | *"मुझे सिर्फ़ 30 किलो मिला"* → it says 5 kg short **and** that records claim 35 kg was given. *"हाँ"* → *"हाँ, भेज दो"*. It reads the complaint number digit by digit and the 1967 / Rajasthan Sampark 181 helplines. Click **Complaint slip** for 2 seconds, then close it. |
| 1:30–1:55 | You | Tablet view + Settings | End the call. Explain the tablet view (the phone opened large over a blurred page), then turn **market background noise on** and explain it: traffic, people talking, a vendor, horns, made live in the browser to show the speech recognition working through street noise. |
| 1:55–2:25 | You | Senthil, English, in noise | Start call. *"What was due to my house this month?"* → *"3 0 5 6 7 1 8 2 9 4"* → *"yes"* → *"Senthil Kumar"* → *"I was given 15 kg but 20 kg was due."* → *"yes"* → *"yes"*. It files the complaint and gives **Tamil Nadu's** helpline 1100, not Rajasthan's. End the call, noise off. |
| 2:25–2:40 | You | Officials' view tab | Open `/officials.html`. Point at **Fair Price Shop 7, Kalwar — INSPECT**: Kamla's complaint just joined the others. Card numbers masked, no names. |
| 2:40–2:55 | **AI voiceover** | Closing card | "Hisaab never guesses silently. It reads back every number, asks when unsure, and works through street noise, in Hindi, English and nine more Indian languages. One Docker command to run. Next: a basic phone number for every family in Rajasthan." |

**If something goes wrong while recording**
- A mishearing is fine to keep: the read-back catching it is the best possible proof.
- If the noise drowns your voice, step closer to the mic or press ⌨️ and type that one line.
- Over 3:00? Cut the full-account reading (0:48–1:05) to its first sentence, and the slip glimpse.
