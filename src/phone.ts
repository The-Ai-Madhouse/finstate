/**
 * Telefon-udgaven (npm run build:phone): en ren webside uden Finstates server. Data hentes krypteret fra dit Google Drev og
 * låses op på telefonen, og ændringer sendes krypteret tilbage.
 */
declare const __PHONE__: boolean | undefined;

export const PHONE: boolean = typeof __PHONE__ !== 'undefined' && !!__PHONE__;

/** Her ligger telefon-udgaven (GitHub Pages, se .github/workflows/telefon.yml). */
export const PHONE_URL = 'https://the-ai-madhouse.github.io/finstate/';
