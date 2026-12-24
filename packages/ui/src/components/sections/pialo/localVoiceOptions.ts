export interface LocalTtsModelState {
    id: string;
    description?: string;
    downloadBytes?: number;
    speakers?: string[];
    languages?: string[];
    licenseId?: string;
    licenseUrl?: string;
    licenseAccepted?: boolean;
    installed: boolean;
    downloading: boolean;
    downloadProgress: number | null;
    downloadError: string | null;
}

export interface LocalTtsVoiceOption {
    modelId: string;
    speakerId: number;
    label: string;
    language?: string;
}

export const LOCAL_STT_MODELS = [
    {
        id: 'parakeet-tdt-0.6b-v2-int8',
        labelKey: 'settings.voice.page.stt.model.parakeetV2',
        badgeKey: 'settings.voice.page.stt.badge.bestForEnglish',
        accuracy: 5,
        speed: 5,
        size: '460 MB',
        languageHint: false,
    },
    {
        id: 'parakeet-ultra-int8',
        labelKey: 'settings.voice.page.stt.model.parakeetUltra',
        badgeKey: 'settings.voice.page.stt.badge.bestForMultilingual',
        accuracy: 5,
        speed: 4,
        size: '485 MB',
        languageHint: false,
    },
    {
        id: 'parakeet-tdt-0.6b-v3-int8',
        labelKey: 'settings.voice.page.stt.model.parakeetV3',
        badgeKey: null,
        accuracy: 4,
        speed: 4,
        size: '465 MB',
        languageHint: false,
    },
    {
        id: 'whisper-large-v3-turbo-int8',
        labelKey: 'settings.voice.page.stt.model.whisperTurbo',
        badgeKey: null,
        accuracy: 4,
        speed: 1,
        size: '1 GB',
        languageHint: true,
    },
    {
        id: 'qwen3-asr-0.6b-int8',
        labelKey: 'settings.voice.page.stt.model.qwen3Asr',
        badgeKey: null,
        accuracy: 4,
        speed: 3,
        size: '1 GB',
        languageHint: true,
    },
    {
        id: 'whisper-tiny-int8',
        labelKey: 'settings.voice.page.stt.model.whisperTiny',
        badgeKey: null,
        accuracy: 2,
        speed: 4,
        size: '115 MB',
        languageHint: true,
    },
] as const;

export const LOCAL_TTS_MODEL_ID = 'kokoro-en-v0_19';
export const KOKORO_MULTI_LANG_MODEL_ID = 'kokoro-multi-lang-v1_1';

export const KOKORO_VOICE_OPTIONS = [
    { id: 0, label: 'Alloy (af)' },
    { id: 1, label: 'Bella (af)' },
    { id: 2, label: 'Nicole (af)' },
    { id: 3, label: 'Sarah (af)' },
    { id: 4, label: 'Sky (af)' },
    { id: 5, label: 'Adam (am)' },
    { id: 6, label: 'Michael (am)' },
    { id: 7, label: 'Emma (bf)' },
    { id: 8, label: 'Isabella (bf)' },
    { id: 9, label: 'George (bm)' },
    { id: 10, label: 'Lewis (bm)' },
];

export const KOKORO_MULTI_LANG_VOICE_OPTIONS = [
    { id: 0, label: 'Maple (af)' },
    { id: 1, label: 'Sol (af)' },
    { id: 2, label: 'Vale (bf)' },
    { id: 3, label: 'Xiaoxiao (zf)' },
    { id: 58, label: 'Yunxi (zm)' },
];

export const LANGUAGE_PREVIEW_SAMPLES: ReadonlyMap<string, string> = new Map(Object.entries({
    en: 'I found the problem. Should I open the file?',
    zh: '我找到问题了。要我打开文件吗？',
    ja: '原因がわかりました。ファイルを開きましょうか？',
    ko: '문제를 찾았어요. 파일을 열까요?',
    uk: 'Я знайшов проблему. Відкрити файл?',
    de: 'Ich habe das Problem gefunden. Soll ich die Datei öffnen?',
    fr: 'J\'ai trouvé le problème. Tu veux que j\'ouvre le fichier ?',
    es: 'Ya encontré el problema. ¿Quieres que abra el archivo?',
    it: 'Ho trovato il problema. Vuoi che apra il file?',
    pt: 'Encontrei o problema. Quer que eu abra o arquivo?',
    pl: 'Znalazłem problem. Otworzyć plik?',
    ru: 'Я нашёл проблему. Открыть файл?',
    nl: 'Ik heb het probleem gevonden. Zal ik het bestand openen?',
    cs: 'Našel jsem problém. Mám soubor otevřít?',
    tr: 'Sorunu buldum. Dosyayı açayım mı?',
    sv: 'Jag hittade problemet. Ska jag öppna filen?',
    ar: 'وجدت المشكلة. هل أفتح الملف؟',
    el: 'Βρήκα το πρόβλημα. Να ανοίξω το αρχείο;',
    he: 'מצאתי את הבעיה. לפתוח את הקובץ?',
    th: 'พบปัญหาแล้ว ให้เปิดไฟล์ไหม',
    bg: 'Намерих проблема. Да отворя ли файла?',
    da: 'Jeg fandt problemet. Skal jeg åbne filen?',
    et: 'Leidsin probleemi. Kas avan faili?',
    fi: 'Löysin ongelman. Avaanko tiedoston?',
    hi: 'मुझे समस्या मिल गई। क्या मैं फ़ाइल खोलूँ?',
    hr: 'Pronašao sam problem. Da otvorim datoteku?',
    hu: 'Megtaláltam a problémát. Megnyissam a fájlt?',
    id: 'Saya menemukan masalahnya. Apakah saya harus membuka berkasnya?',
    lt: 'Radau problemą. Ar atidaryti failą?',
    lv: 'Es atradu problēmu. Vai atvērt failu?',
    ro: 'Am găsit problema. Să deschid fișierul?',
    sk: 'Našiel som problém. Mám otvoriť súbor?',
    sl: 'Našel sem težavo. Naj odprem datoteko?',
    vi: 'Tôi đã tìm thấy vấn đề. Tôi có nên mở tệp không?',
}));

export const localTtsVoiceKey = (modelId: string, speakerId: number): string => `${modelId}:${speakerId}`;

function localTtsModelShortName(model: LocalTtsModelState): string {
    if (model.id === 'supertonic-3') return 'Supertonic 3';
    if (model.id === 'qwen3-tts-0.6b') return 'Qwen3-TTS 0.6B';
    return model.description ?? model.id;
}

export const buildLocalTtsVoiceOptions = (models: LocalTtsModelState[]): LocalTtsVoiceOption[] => {
    const options: LocalTtsVoiceOption[] = KOKORO_VOICE_OPTIONS.map((voice) => ({
        modelId: LOCAL_TTS_MODEL_ID,
        speakerId: voice.id,
        label: voice.label,
        language: 'en',
    }));
    for (const model of models) {
        if (model.id === LOCAL_TTS_MODEL_ID || !model.installed) continue;
        if (model.id === KOKORO_MULTI_LANG_MODEL_ID) {
            for (const voice of KOKORO_MULTI_LANG_VOICE_OPTIONS) {
                options.push({
                    modelId: model.id,
                    speakerId: voice.id,
                    label: `${voice.label} · Kokoro zh/en`,
                    language: voice.id < 3 ? 'en' : 'zh',
                });
            }
            continue;
        }
        if (model.speakers && model.speakers.length > 0) {
            const name = localTtsModelShortName(model);
            for (const [index, speaker] of model.speakers.entries()) {
                options.push({
                    modelId: model.id,
                    speakerId: index,
                    label: `${speaker} · ${name}`,
                    language: model.languages?.length === 1 ? model.languages[0] : undefined,
                });
            }
            continue;
        }
        options.push({
            modelId: model.id,
            speakerId: 0,
            label: model.description ?? model.id,
            language: model.languages?.length === 1 ? model.languages[0] : undefined,
        });
    }
    return options;
};
