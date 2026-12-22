import type { Lang } from "./types";

export const LANGS: Lang[] = ["en", "pl", "de", "es", "fr", "it", "pt", "nl"];

export const LANG_LABELS: Record<Lang, string> = {
  en: "English",
  pl: "Polski",
  de: "Deutsch",
  es: "Español",
  fr: "Français",
  it: "Italiano",
  pt: "Português",
  nl: "Nederlands",
};

const FUNCTION_WORDS: Record<Lang, Set<string>> = {
  en: new Set(
    "the and of to in is for with on this that you are it as at be by from or an we will why how what stock stocks market share shares".split(" "),
  ),
  pl: new Set(
    "i w na z się sie nie do że ze jest to jak co o a za od po przez dla ale czy już juz tylko bardzo oraz tym tego które ktore który ktory przy bez może moze są sa być byc ma mają maja ten ta te cię cie mnie".split(" "),
  ),
  de: new Set(
    "der die das und ist nicht mit von zu den dem ein eine einen einem einer für fur auf sich des als auch werden wird sind bei aus nach über uber nur oder aber wie warum was aktie aktien markt".split(" "),
  ),
  es: new Set(
    "el la los las de que y en un una por para con del se es al lo como pero más mas este esta entre cuando porque acción accion acciones mercado".split(" "),
  ),
  fr: new Set(
    "le la les des et est une un pour dans que qui avec sur pas du au aux ce cette ces sont mais ou où comme plus action actions marché marche".split(" "),
  ),
  it: new Set(
    "il lo la gli le di che e è un una per con non del dello della dei degli delle sono ma come più piu anche questo questa dopo nel nella sul sulla azione azioni mercato".split(" "),
  ),
  pt: new Set(
    "o a os as de que e em um uma para com não nao do da dos das por no na nos nas como mas mais seu sua este esta ação acao ações mercado".split(" "),
  ),
  nl: new Set(
    "de het een en van is dat op te voor met niet zijn er maar om als aan ook wordt worden naar bij uit over deze dit na nog wel geen heeft hebben kan kunnen moet meer zeer door tussen tegen onder sinds omdat aandeel aandelen markt".split(" "),
  ),
};

function countMatches(text: string, regex: RegExp): number {
  return text.match(regex)?.length ?? 0;
}

function diacriticScore(lang: Lang, text: string): number {
  switch (lang) {
    case "pl":
      return countMatches(text, /[ąćęłńśźż]/gi) * 2 + countMatches(text, /ó/gi) * 0.5;
    case "de":
      return countMatches(text, /[äöüß]/gi) * 2;
    case "es":
      return countMatches(text, /[ñ¿¡]/g) * 2;
    case "fr":
      return countMatches(text, /[œæêëîïûù]/gi) * 2 + countMatches(text, /[çèàé]/gi) * 0.75;
    case "it":
      return countMatches(text, /[ìòù]/gi) * 1.5;
    case "pt":
      return countMatches(text, /[ãõ]/gi) * 2 + countMatches(text, /[çáâê]/gi) * 0.75;
    case "nl":
      return countMatches(text, /\bij\b/gi) * 0.5;
    default:
      return 0;
  }
}

/**
 * Detekcja języka z tytułów/opisów: słowa funkcyjne + znaki diakrytyczne.
 * Bez wyraźnych sygnałów zwraca angielski (język domyślny).
 */
export function detectLanguage(text: string): Lang {
  const sample = text.slice(0, 8000);
  if (!sample.trim()) return "en";
  const tokens = sample.toLowerCase().match(/[\p{L}]+/gu) ?? [];
  if (!tokens.length) return "en";

  let bestLang: Lang = "en";
  let bestScore = 0.5; // minimalny próg, żeby przypadkowy token nie zmieniał języka
  for (const lang of LANGS) {
    const words = FUNCTION_WORDS[lang];
    let hits = 0;
    for (const token of tokens) {
      if (words.has(token)) hits++;
    }
    const score = hits + diacriticScore(lang, sample);
    if (score > bestScore) {
      bestScore = score;
      bestLang = lang;
    }
  }
  return bestLang;
}

export function isLang(value: string | null | undefined): value is Lang {
  return Boolean(value && (LANGS as string[]).includes(value));
}
