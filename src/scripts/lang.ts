const LANG_KEY = "preferred-lang";

export function savePreferredLang(lang: string) {
  localStorage.setItem(LANG_KEY, lang);
}

export function getPreferredLang(): string | null {
  return localStorage.getItem(LANG_KEY);
}
