import type { LanguageCode } from '../types/vision';

export interface LanguageConfig {
  code: LanguageCode;
  nativeLabel: string;
  englishName: string;
  bcp47: string;
  rtl: boolean;
  /** Prompt instruction telling Gemini the exact native language & script to write natively without translation errors. */
  aiInstruction: string;
  /** Spoken immediately when the user selects this language. */
  languageSelectedSpeech: string;
  ui: {
    subtitle: string;
    cameraOff: string;
    cameraOn: string;
    startCamera: string;
    stopCamera: string;
    askByVoice: string;
    stopListening: string;
    processingVoice: string;
    describeNow: string;
    analyzing: string;
    latestDescription: string;
    idlePrompt: string;
    safetyAndDirection: string;
    facialReaction: string;
    detectedText: string;
    colorsAndObjects: string;
    placeLocation: string;
    voiceHistory: string;
    switchCamera: string;
    voiceOutputOn: string;
    voiceOutputOff: string;
    autoDescribeOn: string;
    autoDescribeOff: string;
    uploadPhoto: string;
    askPlaceholder: string;
    send: string;
    repeatAudio: string;
    noTextFound: string;
    noPeopleFound: string;
    hazardClear: string;
    hazardCaution: string;
    hazardDanger: string;
    cameraPermissionDenied: string;
    micPermissionDenied: string;
    noFrameForQuestion: string;
    youAsked: string;
    speechSpeed: string;
  };
}

export const LANGUAGES: Record<LanguageCode, LanguageConfig> = {
  am: {
    code: 'am',
    nativeLabel: 'አማርኛ (Amharic)',
    englishName: 'Amharic',
    bcp47: 'am-ET',
    rtl: false,
    aiInstruction:
      'Amharic (አማርኛ) written strictly in Ge’ez script (ፊደል). Think and compose naturally as a native Amharic speaker in Ethiopia. Never mix English words unless reading an exact English sign verbatim, and never produce literal awkward machine-translation grammar.',
    languageSelectedSpeech:
      'አማርኛ ተመርጧል። የማየውን ነገር ሁሉ፣ ጽሑፎችን፣ የሰው ፊት ስሜትን፣ ቀለማትን እና የመንገድ አቅጣጫን በፍጥነት በአማርኛ እገልጽልዎታለሁ።',
    ui: {
      subtitle: 'ለማየት ችግር ላለባቸው ሰዎች የድምፅ ረዳት',
      cameraOff: 'ካሜራ ጠፍቷል',
      cameraOn: 'ካሜራ በርቷል',
      startCamera: 'ካሜራ ጀምር',
      stopCamera: 'ካሜራ አጥፋ',
      askByVoice: 'በድምፅ ጠይቅ',
      stopListening: 'እያዳመጥኩ ነው... ለመላክ ይጫኑ',
      processingVoice: 'ጥያቄዎን እየመለስኩ ነው...',
      describeNow: 'አሁን ግለጽ',
      analyzing: 'እየተመለከትኩ ነው...',
      latestDescription: 'የቅርብ ጊዜ ገለጻ',
      idlePrompt: 'ካሜራ ጀምርን ይጫኑ። የማየውን ሁሉ በዝርዝር እገልጻለሁ።',
      safetyAndDirection: 'አቅጣጫ እና ጥንቃቄ',
      facialReaction: 'ሰዎች፣ ፆታ እና የፊት ስሜት',
      detectedText: 'የተነበበ ጽሑፍ',
      colorsAndObjects: 'ቀለማት እና ዕቃዎች',
      placeLocation: 'ቦታ እና አካባቢ',
      voiceHistory: 'የድምፅ ጥያቄ እና ታሪክ',
      switchCamera: 'ካሜራ ቀይር',
      voiceOutputOn: 'ድምፅ በርቷል',
      voiceOutputOff: 'ድምፅ ጠፍቷል',
      autoDescribeOn: 'ቀጣይነት ያለው ገለጻ: በርቷል',
      autoDescribeOff: 'ቀጣይነት ያለው ገለጻ: ጠፍቷል',
      uploadPhoto: 'ፎቶ በመጫን ሞክር',
      askPlaceholder: 'ወይም ጥያቄዎን እዚህ ይጻፉ...',
      send: 'ላክ',
      repeatAudio: 'ድገም',
      noTextFound: 'ምንም ጽሑፍ አልታየም',
      noPeopleFound: 'ማንም ሰው አልታየም',
      hazardClear: 'መንገዱ ክፍት ነው',
      hazardCaution: 'ጥንቃቄ ያስፈልጋል',
      hazardDanger: 'ማስጠንቀቂያ — እንቅፋት አለ',
      cameraPermissionDenied:
        'የካሜራ ፈቃድ አልተሰጠም። እባክዎ የካሜራ ፈቃድ ይፍቀዱ ወይም ፎቶ ይጫኑ።',
      micPermissionDenied:
        'የማይክሮፎን ፈቃድ አልተሰጠም። እባክዎ ፈቃድ ይስጡ ወይም በጽሑፍ ይጠይቁ።',
      noFrameForQuestion: 'ጥያቄ ከመጠየቅዎ በፊት እባክዎ ካሜራውን ያብሩ ወይም ፎቶ ይጫኑ።',
      youAsked: 'የጠየቁት',
      speechSpeed: 'የድምፅ ፍጥነት',
    },
  },
  en: {
    code: 'en',
    nativeLabel: 'English',
    englishName: 'English',
    bcp47: 'en-US',
    rtl: false,
    aiInstruction:
      'Natural, clear, concise English spoken like a calm, attentive human guide.',
    languageSelectedSpeech:
      'English selected. I will clearly and quickly describe everything I see, including text, facial expressions, colors, obstacles, and safe directions.',
    ui: {
      subtitle: 'Real-time voice vision assistant for the visually impaired',
      cameraOff: 'Camera is off',
      cameraOn: 'Camera is active',
      startCamera: 'Start Camera',
      stopCamera: 'Stop Camera',
      askByVoice: 'Ask by Voice',
      stopListening: 'Listening... Tap to send',
      processingVoice: 'Answering your question...',
      describeNow: 'Describe Now',
      analyzing: 'Analyzing scene...',
      latestDescription: 'Latest Description',
      idlePrompt: 'Press Start Camera. I will describe everything I see in detail.',
      safetyAndDirection: 'Direction & Obstacles',
      facialReaction: 'People, Gender & Facial Expressions',
      detectedText: 'Text Read',
      colorsAndObjects: 'Colors & Objects',
      placeLocation: 'Place & Surroundings',
      voiceHistory: 'Voice Q&A & History',
      switchCamera: 'Flip Camera',
      voiceOutputOn: 'Voice On',
      voiceOutputOff: 'Voice Muted',
      autoDescribeOn: 'Live Narration: On',
      autoDescribeOff: 'Live Narration: Off',
      uploadPhoto: 'Test with Photo',
      askPlaceholder: 'Or type a question about what is ahead...',
      send: 'Send',
      repeatAudio: 'Replay',
      noTextFound: 'No visible text detected',
      noPeopleFound: 'No people visible',
      hazardClear: 'Path Clear',
      hazardCaution: 'Caution Ahead',
      hazardDanger: 'Obstacle Warning',
      cameraPermissionDenied:
        'Camera permission was denied. Please allow camera access or upload a photo to test.',
      micPermissionDenied:
        'Microphone permission was denied. Please allow microphone access or type your question.',
      noFrameForQuestion: 'Please start the camera or upload a photo before asking a question.',
      youAsked: 'You asked',
      speechSpeed: 'Voice Speed',
    },
  },
  om: {
    code: 'om',
    nativeLabel: 'Afaan Oromoo (Afan Oromo)',
    englishName: 'Afan Oromo',
    bcp47: 'om-ET',
    rtl: false,
    aiInstruction:
      'Afaan Oromoo written in standard Qubee Latin orthography. Write naturally and idiomatically as a fluent native Afan Oromo speaker. Never use awkward word-for-word translation.',
    languageSelectedSpeech:
      'Afaan Oromoo filatameera. Waanan argu hunda, barreeffama, haala fuula namaa, halluu fi kallattii daandii saffisaan Afaan Oromoon isiniif ibsa.',
    ui: {
      subtitle: 'Gargaaraa Sagalee Namoota Agartuun Rakkataniif',
      cameraOff: 'Kaameraan Cufameera',
      cameraOn: 'Kaameraan Banameera',
      startCamera: 'Kaameraa Bani',
      stopCamera: 'Kaameraa Cufi',
      askByVoice: 'Sagaleedhaan Gaafadhu',
      stopListening: 'Dhaggeeffachaan jira... Erguuf tuqi',
      processingVoice: 'Gaaffii keessan deebisaan jira...',
      describeNow: 'Amma Ibsi',
      analyzing: 'Ilaalaan jira...',
      latestDescription: 'Ibsa Dhiyoo',
      idlePrompt: 'Kaameraa Bani tuqaa. Waanan argu hunda bal’inaan isiniif ibsa.',
      safetyAndDirection: 'Kallattii fi Of-eeggannoo',
      facialReaction: 'Namoota, Saalaa fi Haala Fuulaa',
      detectedText: 'Barreeffama Dubbifame',
      colorsAndObjects: 'Halluuwwanii fi Meeshaalee',
      placeLocation: 'Bakkaa fi Naannoo',
      voiceHistory: 'Gaaffii Sagalee fi Seenaa',
      switchCamera: 'Kaameraa Jijjiiri',
      voiceOutputOn: 'Sagaleen Banaadha',
      voiceOutputOff: 'Sagaleen Cufaadha',
      autoDescribeOn: 'Ibsa Itti Fufiinsa Qabu: Banaa',
      autoDescribeOff: 'Ibsa Itti Fufiinsa Qabu: Cufaa',
      uploadPhoto: 'Suuraa Olkaa’uun Yaali',
      askPlaceholder: 'Yookiin gaaffii keessan asitti barreessaa...',
      send: 'Ergi',
      repeatAudio: 'Irra Deebi’i',
      noTextFound: 'Barreeffamni hin argamne',
      noPeopleFound: 'Namni hin mul’atu',
      hazardClear: 'Daandiin Banaadha',
      hazardCaution: 'Of-eeggannoo Godhaa',
      hazardDanger: 'Akeekkachiisa — Gufuun Jira',
      cameraPermissionDenied:
        'Eeyyamni kaameraa hin kennamne. Maaloo eeyyama kennaa yookiin suuraa olkaa’aa.',
      micPermissionDenied:
        'Eeyyamni maayikiroofoonii hin kennamne. Maaloo eeyyama kennaa yookiin barreeffamaan gaafadhaa.',
      noFrameForQuestion: 'Gaaffii gaafachuun dura kaameraa banaa yookiin suuraa olkaa’aa.',
      youAsked: 'Gaaffii keessan',
      speechSpeed: 'Saffisa Sagalee',
    },
  },
  ti: {
    code: 'ti',
    nativeLabel: 'ትግርኛ (Tigrigna)',
    englishName: 'Tigrigna',
    bcp47: 'ti-ET',
    rtl: false,
    aiInstruction:
      'Tigrigna (ትግርኛ) written strictly in Ge’ez script (ፊደል). Compose naturally as a native Tigrigna speaker with accurate Tigrigna grammar and vocabulary, never mixing Amharic or broken literal translations.',
    languageSelectedSpeech:
      'ትግርኛ ተመሪጹ ኣሎ። ዝርእዮ ኩሉ፣ ጽሑፋት፣ ስምዒት ገጽ ሰባት፣ ሕብርታትን ኣንፈት መንገድን ብቅልጡፍ ብትግርኛ ክገልጸልኩም እየ።',
    ui: {
      subtitle: 'ናይ ድምጺ ሓጋዚ ንናይ ምርኣይ ጸገም ዘለዎም ሰባት',
      cameraOff: 'ካሜራ ጠፊኡ ኣሎ',
      cameraOn: 'ካሜራ ተወሊዑ ኣሎ',
      startCamera: 'ካሜራ ጀምር',
      stopCamera: 'ካሜራ ኣጥፍእ',
      askByVoice: 'ብድምጺ ሕተት',
      stopListening: 'ይሰምዕ ኣለኹ... ንምልኣኽ ጠውቑ',
      processingVoice: 'ሕቶኹም ይምልስ ኣለኹ...',
      describeNow: 'ሕጂ ግለጽ',
      analyzing: 'ይርኢ ኣለኹ...',
      latestDescription: 'ናይ ቀረባ መግለጺ',
      idlePrompt: 'ካሜራ ጀምር ጠውቑ። ዝርእዮ ኩሉ ብዝርዝር ክገልጸልኩም እየ።',
      safetyAndDirection: 'ኣንፈትን ጥንቃቐን',
      facialReaction: 'ሰባት፣ ጾታን ስምዒት ገጽን',
      detectedText: 'ዝተነበበ ጽሑፍ',
      colorsAndObjects: 'ሕብርታትን ኣቕሑን',
      placeLocation: 'ቦታን ከባብን',
      voiceHistory: 'ሕቶ ድምጽን ታሪኽን',
      switchCamera: 'ካሜራ ቀይር',
      voiceOutputOn: 'ድምጺ ክፉት እዩ',
      voiceOutputOff: 'ድምጺ ዕጹው እዩ',
      autoDescribeOn: 'ቀጻሊ መግለጺ: ክፉት',
      autoDescribeOff: 'ቀጻሊ መግለጺ: ዕጹው',
      uploadPhoto: 'ስእሊ ብምጽዓን ፈትን',
      askPlaceholder: 'ወይ ሕቶኹም ኣብዚ ጽሓፉ...',
      send: 'ስደድ',
      repeatAudio: 'ድገም',
      noTextFound: 'ዝኾነ ጽሑፍ ኣይተራእየን',
      noPeopleFound: 'ዝኾነ ሰብ ኣይተራእየን',
      hazardClear: 'መንገዲ ክፉት እዩ',
      hazardCaution: 'ጥንቃቐ የድሊ',
      hazardDanger: 'መጠንቀቕታ — ዕንቅፋት ኣሎ',
      cameraPermissionDenied:
        'ፍቓድ ካሜራ ኣይተዋህበን። በጃኹም ፍቓድ ሃቡ ወይ ስእሊ ጽዓኑ።',
      micPermissionDenied:
        'ፍቓድ ማይክሮፎን ኣይተዋህበን። በጃኹም ፍቓድ ሃቡ ወይ ብጽሑፍ ሕተቱ።',
      noFrameForQuestion: 'ቅድሚ ምሕታትኩም በጃኹም ካሜራ ወልዑ ወይ ስእሊ ጽዓኑ።',
      youAsked: 'ዝሓተትኩምዎ',
      speechSpeed: 'ፍጥነት ድምጺ',
    },
  },
  gam: {
    code: 'gam',
    nativeLabel: 'Gambelic (Dha Anywaa)',
    englishName: 'Gambelic (Dha Anywaa / Gambella)',
    bcp47: 'en-ET',
    rtl: false,
    aiInstruction:
      'Dha Anywaa (Gambelic / Anuak language spoken in Gambella, Ethiopia). Write cleanly and naturally in Dha Anywaa so a native Gambella speaker understands every detail effortlessly (obstacles, direction, faces, colors, and any visible text).',
    languageSelectedSpeech:
      'Dha Anywaa nyooth. Gïn a nääna piny bɛ̈t, waraga, wïïc jiy, kïïdi, ki yo ma cëëdh a ba cäny ki dha Anywaa ni rɛɛc.',
    ui: {
      subtitle: 'Kony Dha Këël Jiy Ma Këëre Pëëk',
      cameraOff: 'Kamera Thoo',
      cameraOn: 'Kamera Tïï',
      startCamera: 'Cak Kamera',
      stopCamera: 'Gïïr Kamera',
      askByVoice: 'Pïc Ki Dha',
      stopListening: 'A winyo... Dïïr ka cwayo',
      processingVoice: 'A dwoko pïïc peri...',
      describeNow: 'Cäny Nïnï',
      analyzing: 'A nääno...',
      latestDescription: 'Cäny Ma Nïnï',
      idlePrompt: 'Dïïr Cak Kamera. Gïn a nääna piny bɛ̈t, a ba cäny.',
      safetyAndDirection: 'Yo Ki Gwök',
      facialReaction: 'Jiy, Cwöw Ki Wïïc',
      detectedText: 'Waraga Ma Kwän',
      colorsAndObjects: 'Kïïdi Ki Gïïg',
      placeLocation: 'Kaar Ki Piny',
      voiceHistory: 'Pïïc Ki Cäny Ma Cöön',
      switchCamera: 'Lök Kamera',
      voiceOutputOn: 'Dha Tïï',
      voiceOutputOff: 'Dha Thoo',
      autoDescribeOn: 'Cäny Bɛ̈t: Tïï',
      autoDescribeOff: 'Cäny Bɛ̈t: Thoo',
      uploadPhoto: 'Kɛɛl Pica',
      askPlaceholder: 'Kɛɛn cöö pïïc peri kany...',
      send: 'Cway',
      repeatAudio: 'Cäny Bɛ̈ɛ̈n',
      noTextFound: 'Waraga pɛ̈ɛ̈th',
      noPeopleFound: 'Ngat pɛ̈ɛ̈th',
      hazardClear: 'Yo Cëëdh Tïï',
      hazardCaution: 'Gwök Rïï',
      hazardDanger: 'Gwök — Gïn Tïï Nyïm',
      cameraPermissionDenied: 'Kamera kïïc yïï. Yïï kamera kɛɛn kɛɛl pica.',
      micPermissionDenied: 'Maayikirofön kïïc yïï. Pïc ki cööt.',
      noFrameForQuestion: 'Cak kamera kɛɛn kɛɛl pica ka nyïm pïïc.',
      youAsked: 'Pïïc peri',
      speechSpeed: 'Rɛɛc Dha',
    },
  },
  ar: {
    code: 'ar',
    nativeLabel: 'العربية (Arabic)',
    englishName: 'Arabic',
    bcp47: 'ar-SA',
    rtl: true,
    aiInstruction:
      'Clear, natural Modern Standard Arabic (العربية الفصحى المبسطة). Write directly as a native Arabic speaker with zero awkward translation artifacts.',
    languageSelectedSpeech:
      'تم اختيار اللغة العربية. سأصف لك كل ما أراه بوضوح وسرعة، بما في ذلك النصوص، وتعابير الوجوه، والألوان، والعوائق والاتجاهات.',
    ui: {
      subtitle: 'مساعد بصري صوتي فوري للمكفوفين وضعاف البصر',
      cameraOff: 'الكاميرا متوقفة',
      cameraOn: 'الكاميرا نشطة',
      startCamera: 'تشغيل الكاميرا',
      stopCamera: 'إيقاف الكاميرا',
      askByVoice: 'اسأل بالصوت',
      stopListening: 'جاري الاستماع... اضغط للإرسال',
      processingVoice: 'جاري الإجابة على سؤالك...',
      describeNow: 'صِف الآن',
      analyzing: 'جاري التحليل...',
      latestDescription: 'أحدث وصف',
      idlePrompt: 'اضغط على تشغيل الكاميرا. سأصف لك كل ما أراه بالتفصيل.',
      safetyAndDirection: 'الاتجاه والحماية من العوائق',
      facialReaction: 'الأشخاص والجنس وتعابير الوجه',
      detectedText: 'النص المقروء',
      colorsAndObjects: 'الألوان والأشياء',
      placeLocation: 'المكان والمحيط',
      voiceHistory: 'الأسئلة الصوتية والسجل',
      switchCamera: 'تبديل الكاميرا',
      voiceOutputOn: 'الصوت مفعل',
      voiceOutputOff: 'الصوت مكتوم',
      autoDescribeOn: 'الوصف التلقائي: مفعل',
      autoDescribeOff: 'الوصف التلقائي: متوقف',
      uploadPhoto: 'تجربة بصورة',
      askPlaceholder: 'أو اكتب سؤالك هنا...',
      send: 'إرسال',
      repeatAudio: 'إعادة',
      noTextFound: 'لا يوجد نص مرئي',
      noPeopleFound: 'لا يوجد أشخاص ظاهرون',
      hazardClear: 'الطريق سالك',
      hazardCaution: 'انتبه أمامك',
      hazardDanger: 'تحذير — يوجد عائق',
      cameraPermissionDenied:
        'تم رفض إذن الكاميرا. يرجى السماح بالوصول أو رفع صورة للتجربة.',
      micPermissionDenied:
        'تم رفض إذن الميكروفون. يرجى السماح بالوصول أو كتابة سؤالك.',
      noFrameForQuestion: 'يرجى تشغيل الكاميرا أو رفع صورة قبل طرح السؤال.',
      youAsked: 'سؤالك',
      speechSpeed: 'سرعة الصوت',
    },
  },
  es: {
    code: 'es',
    nativeLabel: 'Español (Spanish)',
    englishName: 'Spanish',
    bcp47: 'es-ES',
    rtl: false,
    aiInstruction:
      'Natural, clear, fluent Spanish (Español). Write directly as a native Spanish speaker with zero translation artifacts.',
    languageSelectedSpeech:
      'Español seleccionado. Te describiré todo lo que veo con claridad y rapidez, incluyendo textos, expresiones faciales, colores, obstáculos y direcciones seguras.',
    ui: {
      subtitle: 'Asistente visual por voz en tiempo real para personas con discapacidad visual',
      cameraOff: 'Cámara apagada',
      cameraOn: 'Cámara activa',
      startCamera: 'Iniciar Cámara',
      stopCamera: 'Apagar Cámara',
      askByVoice: 'Preguntar por Voz',
      stopListening: 'Escuchando... Toca para enviar',
      processingVoice: 'Respondiendo tu pregunta...',
      describeNow: 'Describir Ahora',
      analyzing: 'Analizando escena...',
      latestDescription: 'Última Descripción',
      idlePrompt: 'Pulsa Iniciar Cámara. Describiré todo lo que veo en detalle.',
      safetyAndDirection: 'Dirección y Obstáculos',
      facialReaction: 'Personas, Género y Expresiones',
      detectedText: 'Texto Leído',
      colorsAndObjects: 'Colores y Objetos',
      placeLocation: 'Lugar y Entorno',
      voiceHistory: 'Preguntas por Voz e Historial',
      switchCamera: 'Cambiar Cámara',
      voiceOutputOn: 'Voz Activada',
      voiceOutputOff: 'Voz Silenciada',
      autoDescribeOn: 'Narración Continua: Activada',
      autoDescribeOff: 'Narración Continua: Desactivada',
      uploadPhoto: 'Probar con Foto',
      askPlaceholder: 'O escribe una pregunta sobre lo que hay delante...',
      send: 'Enviar',
      repeatAudio: 'Repetir',
      noTextFound: 'No se detectó texto visible',
      noPeopleFound: 'No se ven personas',
      hazardClear: 'Camino Despejado',
      hazardCaution: 'Precaución Adelante',
      hazardDanger: 'Alerta de Obstáculo',
      cameraPermissionDenied:
        'Se denegó el permiso de cámara. Permite el acceso o sube una foto para probar.',
      micPermissionDenied:
        'Se denegó el permiso del micrófono. Permite el acceso o escribe tu pregunta.',
      noFrameForQuestion: 'Inicia la cámara o sube una foto antes de hacer una pregunta.',
      youAsked: 'Preguntaste',
      speechSpeed: 'Velocidad de Voz',
    },
  },
};

export const LANGUAGE_LIST: LanguageConfig[] = [
  LANGUAGES.am,
  LANGUAGES.en,
  LANGUAGES.om,
  LANGUAGES.ti,
  LANGUAGES.gam,
  LANGUAGES.ar,
  LANGUAGES.es,
];
