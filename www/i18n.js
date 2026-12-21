// The app's own language. Texts are written in English in the code, as tr('some text {0}', value); lang/<code>.js maps them to
// another language, and anything missing there stays English. To add a language: copy lang/de.js, translate it, list it here.
export const LANGS = { en: 'English', de: 'Deutsch' };
let chosen = null; try { chosen = JSON.parse(localStorage.getItem('lamplit-prefs') || '{}').lang; } catch (e) {}
// what the browser asks for: the first of its languages that we have
export const browserLang = (navigator.languages || [navigator.language || 'en']).map((l) => l.toLowerCase().split('-')[0]).find((l) => LANGS[l]) || 'en';
export let lang = LANGS[chosen] ? chosen : browserLang;
let texts = {};
if (lang !== 'en') { try { texts = (await import('./lang/' + lang + '.js')).default; } catch (e) { lang = 'en'; } }
document.documentElement.lang = lang;
export const tr = (s, ...v) => (texts[s] ?? s).replace(/\{(\d)\}/g, (m, i) => v[i]);
export const num = (n, digits = 0) => n.toLocaleString(lang, { minimumFractionDigits: digits, maximumFractionDigits: digits });
