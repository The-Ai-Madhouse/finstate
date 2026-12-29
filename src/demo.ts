/**
 * Demo-tilstand (npm run demo): samme app, men med fiktive data, der kun ligger i hukommelsen i denne fane.
 * Intet læses fra eller gemmes i din datamappe – og serveren svarer ikke på nogen /api-kald i demo-tilstand.
 */
declare const __DEMO__: boolean | undefined;

export const DEMO: boolean = typeof __DEMO__ !== 'undefined' && !!__DEMO__;
