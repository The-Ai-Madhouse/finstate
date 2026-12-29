/**
 * Applås til Mac-appen: Finstate åbnes kun, når du har godkendt med Touch ID eller din Mac-adgangskode.
 *
 * Mac-appen (scripts/mac/finstate-launch.sh) starter serveren med FINSTATE_APP_LOCK=1 og en hemmelig FINSTATE_APP_TOKEN,
 * som kun den kender. Efter Touch ID beder den serveren om en engangskode (grant) og åbner vinduet med koden (unlock),
 * så netop det vindue får en cookie. Alt andet under /api afvises uden den – også fra andre faner og programmer.
 * Uden aktivitet i FINSTATE_LOCK_MINUTES minutter (standard 15) låses Finstate igen. Alt ligger kun i hukommelsen:
 * når Finstate afsluttes, er alle oplåsninger væk.
 */
import { randomBytes, timingSafeEqual } from 'node:crypto';

export const APP_COOKIE = 'finstate_app';
const CODE_MS = 60_000;

export class AppLock {
  readonly enabled: boolean;
  readonly idleMs: number;
  private token: Buffer;
  private codes = new Map<string, number>();
  /** Oplåste vinduer: id → sidst aktiv. */
  private sessions = new Map<string, number>();
  private now: () => number;

  constructor(env: Record<string, string | undefined> = process.env, now: () => number = Date.now) {
    const token = env.FINSTATE_APP_TOKEN ?? '';
    this.enabled = env.FINSTATE_APP_LOCK === '1' && token.length >= 32;
    this.token = Buffer.from(token);
    this.idleMs = Math.max(1, Number(env.FINSTATE_LOCK_MINUTES) || 15) * 60_000;
    this.now = now;
  }

  /** Mac-appen (efter Touch ID): gør en engangskode gyldig i et minut. */
  grant(token: string | undefined, code: string): boolean {
    const t = Buffer.from(token ?? '');
    if (t.length !== this.token.length || !timingSafeEqual(t, this.token)) return false;
    if (!/^[0-9a-f]{32,128}$/.test(code)) return false;
    for (const [c, at] of this.codes) if (this.now() - at > CODE_MS) this.codes.delete(c);
    this.codes.set(code, this.now());
    return true;
  }

  /** Vinduet åbnes med koden: den kan kun bruges én gang, og giver vinduet en oplåsning. */
  redeem(code: string | null): string | undefined {
    const at = code ? this.codes.get(code) : undefined;
    if (code) this.codes.delete(code);
    if (at === undefined || this.now() - at > CODE_MS) return undefined;
    const id = randomBytes(32).toString('hex');
    this.sessions.set(id, this.now());
    return id;
  }

  /** Er vinduet låst op? Tæller som aktivitet (udskyder den automatiske lås). */
  touch(id: string | undefined): boolean {
    if (!id) return false;
    const at = this.sessions.get(id);
    if (at === undefined) return false;
    if (this.now() - at > this.idleMs) { this.sessions.delete(id); return false; }
    this.sessions.set(id, this.now());
    return true;
  }

  /** Som touch, men tæller ikke som aktivitet. */
  peek(id: string | undefined): boolean {
    const at = id ? this.sessions.get(id) : undefined;
    return at !== undefined && this.now() - at <= this.idleMs;
  }

  /** Er nogen vinduer låst op lige nu? (Så kan Mac-appen bare vise vinduet igen.) */
  anyUnlocked(): boolean {
    for (const [id, at] of this.sessions) if (this.now() - at > this.idleMs) this.sessions.delete(id);
    return this.sessions.size > 0;
  }

  lock(id: string | undefined) { if (id) this.sessions.delete(id); }
  lockAll() { this.sessions.clear(); }
}
