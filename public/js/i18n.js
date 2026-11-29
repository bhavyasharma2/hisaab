/*
 * i18n.js — caller languages and the phone screen's labels in each.
 *
 * Hindi is the conversation engine's own language. For the other Indian
 * languages, what the caller says is translated to Hindi, handled by the
 * same engine (same read-back and confirmation rules), and the reply is
 * translated back and spoken with Sarvam's voice. Needs SARVAM_API_KEY.
 */
(function (root) {
  'use strict';

  // ui: helpline title, description, start, listening, speaking, idle, thinking,
  //     transcribing, end, tablet, exitTablet, slip, onCall, ended, translating
  const LANGS = [
    { code: 'hi', bcp: 'hi-IN', name: 'हिन्दी', ui: ['हिसाब हेल्पलाइन', 'राशन, पेंशन, पीएम किसान और मनरेगा के बारे में अपनी भाषा में पूछिए।', 'कॉल करें', 'बोलिए… बोल चुके हों तो ✕ दबाएँ', 'बोल रहे हैं — रोकने के लिए दबाएँ', 'बोलने के लिए दबाएँ', 'देख रहे हैं…', 'सुन कर लिख रहे हैं…', 'कॉल बंद', 'टैबलेट व्यू', 'टैबलेट व्यू बंद', 'शिकायत पर्ची देखें / प्रिंट करें', 'कॉल चल रही है', 'कॉल समाप्त', 'अनुवाद हो रहा है…'] },
    { code: 'en', bcp: 'en-IN', name: 'English', ui: ['Hisaab helpline', 'Ask about ration, pension, PM Kisan and MGNREGA — in your own language.', 'Start call', 'Speak, then press ✕ when done', 'Speaking — tap to interrupt', 'Tap to speak', 'Checking…', 'Transcribing…', 'End call', 'Tablet view', 'Exit tablet view', 'Complaint slip — view or print', 'On call', 'Call ended', 'Translating…'] },
    { code: 'bn', bcp: 'bn-IN', name: 'বাংলা', ui: ['হিসাব হেল্পলাইন', 'রেশন, পেনশন, পিএম কিষাণ আর মনরেগা নিয়ে নিজের ভাষায় জিজ্ঞেস করুন।', 'কল করুন', 'বলুন… বলা হয়ে গেলে ✕ টিপুন', 'বলছে — থামাতে টিপুন', 'বলতে টিপুন', 'দেখছি…', 'শুনে লিখছি…', 'কল শেষ', 'ট্যাবলেট ভিউ', 'ট্যাবলেট ভিউ বন্ধ', 'অভিযোগের রসিদ দেখুন / প্রিন্ট করুন', 'কল চলছে', 'কল শেষ হয়েছে', 'অনুবাদ হচ্ছে…'] },
    { code: 'ta', bcp: 'ta-IN', name: 'தமிழ்', ui: ['ஹிசாப் உதவி எண்', 'ரேஷன், ஓய்வூதியம், பிஎம் கிசான், 100 நாள் வேலை பற்றி உங்கள் மொழியில் கேளுங்கள்.', 'அழைக்கவும்', 'பேசுங்கள்… முடிந்ததும் ✕ அழுத்துங்கள்', 'பேசுகிறது — நிறுத்த அழுத்துங்கள்', 'பேச அழுத்துங்கள்', 'சரிபார்க்கிறது…', 'கேட்டு எழுதுகிறது…', 'அழைப்பை முடி', 'டேப்லெட் காட்சி', 'டேப்லெட் காட்சியை மூடு', 'புகார் ரசீதைப் பார்க்க / அச்சிட', 'அழைப்பில்', 'அழைப்பு முடிந்தது', 'மொழிபெயர்க்கிறது…'] },
    { code: 'te', bcp: 'te-IN', name: 'తెలుగు', ui: ['హిసాబ్ హెల్ప్‌లైన్', 'రేషన్, పెన్షన్, పీఎం కిసాన్, ఉపాధి హామీ గురించి మీ భాషలో అడగండి.', 'కాల్ చేయండి', 'మాట్లాడండి… అయిపోయాక ✕ నొక్కండి', 'మాట్లాడుతోంది — ఆపడానికి నొక్కండి', 'మాట్లాడటానికి నొక్కండి', 'చూస్తోంది…', 'విని రాస్తోంది…', 'కాల్ ముగించు', 'టాబ్లెట్ వ్యూ', 'టాబ్లెట్ వ్యూ మూసివేయి', 'ఫిర్యాదు రసీదు చూడండి / ప్రింట్ చేయండి', 'కాల్‌లో ఉంది', 'కాల్ ముగిసింది', 'అనువదిస్తోంది…'] },
    { code: 'gu', bcp: 'gu-IN', name: 'ગુજરાતી', ui: ['હિસાબ હેલ્પલાઇન', 'રેશન, પેન્શન, પીએમ કિસાન અને મનરેગા વિશે તમારી ભાષામાં પૂછો.', 'કૉલ કરો', 'બોલો… બોલી લો પછી ✕ દબાવો', 'બોલી રહ્યું છે — રોકવા દબાવો', 'બોલવા માટે દબાવો', 'જોઈ રહ્યા છીએ…', 'સાંભળીને લખી રહ્યા છીએ…', 'કૉલ બંધ', 'ટેબ્લેટ વ્યૂ', 'ટેબ્લેટ વ્યૂ બંધ', 'ફરિયાદની પાવતી જુઓ / પ્રિન્ટ કરો', 'કૉલ ચાલુ છે', 'કૉલ પૂરો થયો', 'અનુવાદ થઈ રહ્યો છે…'] },
    { code: 'pa', bcp: 'pa-IN', name: 'ਪੰਜਾਬੀ', ui: ['ਹਿਸਾਬ ਹੈਲਪਲਾਈਨ', 'ਰਾਸ਼ਨ, ਪੈਨਸ਼ਨ, ਪੀਐਮ ਕਿਸਾਨ ਅਤੇ ਮਨਰੇਗਾ ਬਾਰੇ ਆਪਣੀ ਭਾਸ਼ਾ ਵਿੱਚ ਪੁੱਛੋ।', 'ਕਾਲ ਕਰੋ', 'ਬੋਲੋ… ਬੋਲ ਲਿਆ ਤਾਂ ✕ ਦਬਾਓ', 'ਬੋਲ ਰਿਹਾ ਹੈ — ਰੋਕਣ ਲਈ ਦਬਾਓ', 'ਬੋਲਣ ਲਈ ਦਬਾਓ', 'ਵੇਖ ਰਹੇ ਹਾਂ…', 'ਸੁਣ ਕੇ ਲਿਖ ਰਹੇ ਹਾਂ…', 'ਕਾਲ ਬੰਦ', 'ਟੈਬਲੇਟ ਵਿਊ', 'ਟੈਬਲੇਟ ਵਿਊ ਬੰਦ', 'ਸ਼ਿਕਾਇਤ ਦੀ ਪਰਚੀ ਵੇਖੋ / ਪ੍ਰਿੰਟ ਕਰੋ', 'ਕਾਲ ਚੱਲ ਰਹੀ ਹੈ', 'ਕਾਲ ਖਤਮ', 'ਅਨੁਵਾਦ ਹੋ ਰਿਹਾ ਹੈ…'] },
    { code: 'or', bcp: 'od-IN', name: 'ଓଡ଼ିଆ', ui: ['ହିସାବ ହେଲ୍ପଲାଇନ', 'ରାସନ, ପେନସନ, ପିଏମ କିଷାନ ଓ ମନରେଗା ବିଷୟରେ ନିଜ ଭାଷାରେ ପଚାରନ୍ତୁ।', 'କଲ କରନ୍ତୁ', 'କୁହନ୍ତୁ… କହିସାରିଲେ ✕ ଦବାନ୍ତୁ', 'କହୁଛି — ବନ୍ଦ କରିବାକୁ ଦବାନ୍ତୁ', 'କହିବାକୁ ଦବାନ୍ତୁ', 'ଦେଖୁଛି…', 'ଶୁଣି ଲେଖୁଛି…', 'କଲ ବନ୍ଦ', 'ଟାବଲେଟ ଭ୍ୟୁ', 'ଟାବଲେଟ ଭ୍ୟୁ ବନ୍ଦ', 'ଅଭିଯୋଗ ରସିଦ ଦେଖନ୍ତୁ / ପ୍ରିଣ୍ଟ କରନ୍ତୁ', 'କଲ ଚାଲିଛି', 'କଲ ଶେଷ', 'ଅନୁବାଦ ହେଉଛି…'] },
    { code: 'kn', bcp: 'kn-IN', name: 'ಕನ್ನಡ', ui: ['ಹಿಸಾಬ್ ಸಹಾಯವಾಣಿ', 'ಪಡಿತರ, ಪಿಂಚಣಿ, ಪಿಎಂ ಕಿಸಾನ್ ಮತ್ತು ನರೇಗಾ ಬಗ್ಗೆ ನಿಮ್ಮ ಭಾಷೆಯಲ್ಲಿ ಕೇಳಿ.', 'ಕರೆ ಮಾಡಿ', 'ಮಾತನಾಡಿ… ಮುಗಿದ ಮೇಲೆ ✕ ಒತ್ತಿ', 'ಮಾತನಾಡುತ್ತಿದೆ — ನಿಲ್ಲಿಸಲು ಒತ್ತಿ', 'ಮಾತನಾಡಲು ಒತ್ತಿ', 'ಪರಿಶೀಲಿಸುತ್ತಿದೆ…', 'ಕೇಳಿ ಬರೆಯುತ್ತಿದೆ…', 'ಕರೆ ಮುಗಿಸಿ', 'ಟ್ಯಾಬ್ಲೆಟ್ ವೀಕ್ಷಣೆ', 'ಟ್ಯಾಬ್ಲೆಟ್ ವೀಕ್ಷಣೆ ಮುಚ್ಚಿ', 'ದೂರಿನ ರಸೀದಿ ನೋಡಿ / ಮುದ್ರಿಸಿ', 'ಕರೆಯಲ್ಲಿದೆ', 'ಕರೆ ಮುಗಿದಿದೆ', 'ಅನುವಾದಿಸುತ್ತಿದೆ…'] },
    { code: 'ml', bcp: 'ml-IN', name: 'മലയാളം', ui: ['ഹിസാബ് ഹെൽപ്‌ലൈൻ', 'റേഷൻ, പെൻഷൻ, പിഎം കിസാൻ, തൊഴിലുറപ്പ് എന്നിവയെക്കുറിച്ച് നിങ്ങളുടെ ഭാഷയിൽ ചോദിക്കൂ.', 'വിളിക്കുക', 'സംസാരിക്കൂ… കഴിഞ്ഞാൽ ✕ അമർത്തൂ', 'സംസാരിക്കുന്നു — നിർത്താൻ അമർത്തൂ', 'സംസാരിക്കാൻ അമർത്തൂ', 'പരിശോധിക്കുന്നു…', 'കേട്ട് എഴുതുന്നു…', 'കോൾ അവസാനിപ്പിക്കുക', 'ടാബ്‌ലെറ്റ് കാഴ്ച', 'ടാബ്‌ലെറ്റ് കാഴ്ച അടയ്ക്കുക', 'പരാതി രസീത് കാണുക / പ്രിന്റ് ചെയ്യുക', 'കോളിലാണ്', 'കോൾ അവസാനിച്ചു', 'വിവർത്തനം ചെയ്യുന്നു…'] },
    { code: 'mr', bcp: 'mr-IN', name: 'मराठी', ui: ['हिसाब हेल्पलाइन', 'रेशन, पेन्शन, पीएम किसान आणि मनरेगाबद्दल तुमच्या भाषेत विचारा.', 'कॉल करा', 'बोला… बोलून झाल्यावर ✕ दाबा', 'बोलत आहे — थांबवण्यासाठी दाबा', 'बोलण्यासाठी दाबा', 'तपासत आहे…', 'ऐकून लिहित आहे…', 'कॉल बंद', 'टॅबलेट व्ह्यू', 'टॅबलेट व्ह्यू बंद', 'तक्रारीची पावती पाहा / प्रिंट करा', 'कॉल सुरू आहे', 'कॉल संपला', 'भाषांतर होत आहे…'] }
  ];

  const KEYS = ['helpline', 'desc', 'start', 'listening', 'speaking', 'idle', 'thinking', 'transcribing', 'end', 'tablet', 'exitTablet', 'slip', 'onCall', 'ended', 'translating'];
  const EN = LANGS[1].ui;

  function get(code) {
    return LANGS.find((l) => l.code === code) || LANGS[0];
  }

  /** Label in the chosen language, with English after it (except for English itself). */
  function t(code, key, withEnglish) {
    const lang = get(code);
    const i = KEYS.indexOf(key);
    const native = lang.ui[i];
    if (lang.code === 'en' || withEnglish === false) return native;
    return native + ' · ' + EN[i];
  }

  /** Languages that go through translation (everything except Hindi and English). */
  function needsPivot(code) {
    return code !== 'hi' && code !== 'en';
  }

  /**
   * Translation can run digits together ("4 7 2" -> "472"). Card and complaint
   * numbers must still be read digit by digit, so restore their spacing.
   */
  function restoreDigits(hindiLine, translated) {
    const spaced = (hindiLine.match(/\d(?:[ ,]+\d){2,}/g) || []);
    let out = translated;
    for (const group of spaced) {
      const digits = group.replace(/\D/g, '');
      out = out.replace(/\d[\d ,]*\d/g, (run) => (run.replace(/\D/g, '') === digits ? group : run));
    }
    return out;
  }

  root.I18N = { LANGS, get, t, needsPivot, restoreDigits };
})(typeof self !== 'undefined' ? self : this);
