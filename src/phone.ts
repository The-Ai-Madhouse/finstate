/**
 * Telefon-udgaven (npm run build:phone): en ren webside uden Finstates server. Data hentes krypteret fra dit Google Drev og
 * låses op på telefonen. Kun visning – intet kan ændres eller sendes herfra.
 */
declare const __PHONE__: boolean | undefined;

export const PHONE: boolean = typeof __PHONE__ !== 'undefined' && !!__PHONE__;

/** Her ligger telefon-udgaven (GitHub Pages, se .github/workflows/telefon.yml). */
export const PHONE_URL = 'https://the-ai-madhouse.github.io/finstate/';

/** Siderne på telefonen. */
export const PHONE_VIEWS = ['overview', 'budget', 'goals', 'statement'] as const;
export const onPhone = (view: string) => (PHONE_VIEWS as readonly string[]).includes(view);
