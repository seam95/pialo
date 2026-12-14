import type { Locale } from '../runtime';

export const partLoadFailedI18n = {
  en: {
    'partLoadFailed.title': "Part of Pialo didn't load",
    'partLoadFailed.description': 'Save your work, then reload.',
    'partLoadFailed.reload': 'Reload',
  },
  de: {
    'partLoadFailed.title': 'Ein Teil von Pialo wurde nicht geladen',
    'partLoadFailed.description': 'Sichere deine Arbeit und lade dann neu.',
    'partLoadFailed.reload': 'Neu laden',
  },
  fr: {
    'partLoadFailed.title': "Une partie de Pialo ne s'est pas chargée",
    'partLoadFailed.description': 'Enregistrez votre travail, puis rechargez.',
    'partLoadFailed.reload': 'Recharger',
  },
  nl: {
    'partLoadFailed.title': 'Een deel van Pialo is niet geladen',
    'partLoadFailed.description': 'Sla je werk op en laad daarna opnieuw.',
    'partLoadFailed.reload': 'Herladen',
  },
  'zh-CN': {
    'partLoadFailed.title': 'Pialo 的部分内容未能加载',
    'partLoadFailed.description': '请先保存你的工作，然后重新加载。',
    'partLoadFailed.reload': '重新加载',
  },
  'zh-TW': {
    'partLoadFailed.title': 'Pialo 的部分內容未能載入',
    'partLoadFailed.description': '請先儲存你的工作，然後重新載入。',
    'partLoadFailed.reload': '重新載入',
  },
  uk: {
    'partLoadFailed.title': 'Частина Pialo не завантажилась',
    'partLoadFailed.description': 'Збережіть роботу, потім перезавантажте.',
    'partLoadFailed.reload': 'Перезавантажити',
  },
  es: {
    'partLoadFailed.title': 'Una parte de Pialo no se cargó',
    'partLoadFailed.description': 'Guarda tu trabajo y luego recarga.',
    'partLoadFailed.reload': 'Recargar',
  },
  'pt-BR': {
    'partLoadFailed.title': 'Uma parte do Pialo não carregou',
    'partLoadFailed.description': 'Salve seu trabalho e depois recarregue.',
    'partLoadFailed.reload': 'Recarregar',
  },
  ko: {
    'partLoadFailed.title': 'Pialo 일부를 불러오지 못했습니다',
    'partLoadFailed.description': '작업을 저장한 뒤 새로고침하세요.',
    'partLoadFailed.reload': '새로고침',
  },
  ja: {
    'partLoadFailed.title': 'Pialo の一部を読み込めませんでした',
    'partLoadFailed.description': '作業を保存してから再読み込みしてください。',
    'partLoadFailed.reload': '再読み込み',
  },
  pl: {
    'partLoadFailed.title': 'Część Pialo się nie wczytała',
    'partLoadFailed.description': 'Zapisz swoją pracę, a potem odśwież.',
    'partLoadFailed.reload': 'Odśwież',
  },
  tr: {
    'partLoadFailed.title': "Pialo'nun bir kısmı yüklenemedi",
    'partLoadFailed.description': 'Çalışmanızı kaydedin, ardından yeniden yükleyin.',
    'partLoadFailed.reload': 'Yeniden yükle',
  },
  ar: {
    'partLoadFailed.title': 'تعذّر تحميل جزء من Pialo',
    'partLoadFailed.description': 'احفظ عملك، ثم أعد التحميل.',
    'partLoadFailed.reload': 'إعادة التحميل',
  },
  he: {
    'partLoadFailed.title': 'חלק מ-Pialo לא נטען',
    'partLoadFailed.description': 'שמרו את העבודה ואז טענו מחדש.',
    'partLoadFailed.reload': 'טען מחדש',
  },
};

export const startupLoadFailedI18n: Record<Locale, { startupLoadFailed: string; reload: string }> = {
  en: { startupLoadFailed: "Pialo didn't load", reload: 'Reload' },
  de: { startupLoadFailed: 'Pialo wurde nicht geladen', reload: 'Neu laden' },
  fr: { startupLoadFailed: "Pialo ne s'est pas chargé", reload: 'Recharger' },
  nl: { startupLoadFailed: 'Pialo is niet geladen', reload: 'Herladen' },
  'zh-CN': { startupLoadFailed: 'Pialo 未能加载', reload: '重新加载' },
  'zh-TW': { startupLoadFailed: 'Pialo 未能載入', reload: '重新載入' },
  uk: { startupLoadFailed: 'Pialo не завантажився', reload: 'Перезавантажити' },
  es: { startupLoadFailed: 'Pialo no se cargó', reload: 'Recargar' },
  'pt-BR': { startupLoadFailed: 'O Pialo não carregou', reload: 'Recarregar' },
  ko: { startupLoadFailed: 'Pialo를 불러오지 못했습니다', reload: '새로고침' },
  ja: { startupLoadFailed: 'Pialo を読み込めませんでした', reload: '再読み込み' },
  pl: { startupLoadFailed: 'Pialo się nie wczytał', reload: 'Odśwież' },
  tr: { startupLoadFailed: 'Pialo yüklenemedi', reload: 'Yeniden yükle' },
  ar: { startupLoadFailed: 'تعذّر تحميل Pialo', reload: 'إعادة التحميل' },
  he: { startupLoadFailed: 'Pialo לא נטען', reload: 'טען מחדש' },
};
