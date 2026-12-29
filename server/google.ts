/**
 * Google Drive over HTTPS (ingen SDK): login med enhedskode og de få Drive-kald, synkroniseringen bruger.
 *
 *  · Login: "TVs and Limited Input devices" – man godkender på google.com/device med en kort kode. Kræver ingen
 *    redirect-adresse og virker derfor ens på Mac, Raspberry Pi (finstate.local) og telefon.
 *  · Adgang: kun drive.file – Finstate kan kun se filer, den selv har lavet, ikke resten af dit Drive.
 */
export type Fetch = typeof fetch;

const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const OAUTH = 'https://oauth2.googleapis.com';
const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
const FIELDS = 'id,md5Checksum,modifiedTime,createdTime,trashed,appProperties';

export class DriveError extends Error {
  /** reconnect: adgangen er væk – brugeren skal forbinde igen. password: forkert eller for kort adgangskode til Drev. */
  kind?: 'reconnect' | 'password';
  constructor(message: string, kind?: 'reconnect' | 'password') { super(message); this.kind = kind; }
}

export interface Credentials { clientId: string; clientSecret: string }
export interface DeviceCode { deviceCode: string; userCode: string; url: string; interval: number; expiresIn: number }
export interface RemoteFile { id: string; path: string; md5: string; modifiedAt: string; trashed: boolean; deleted: boolean; device?: string }

const form = (o: Record<string, string>) => ({ method: 'POST', body: new URLSearchParams(o), signal: AbortSignal.timeout(20_000) });
type Json = Record<string, any>;
const readJson = (r: Response) => r.json().catch(() => ({})) as Promise<Json>;

async function net<T>(p: Promise<T>): Promise<T> {
  try { return await p; } catch (e) {
    if (e instanceof DriveError) throw e;
    throw new DriveError('Kan ikke få fat i Google lige nu – er der internet? Prøver igen automatisk.');
  }
}

function oauthError(j: Json): DriveError {
  const code = String(j.error ?? j.error_code ?? '');
  if (code === 'invalid_client' || code === 'unauthorized_client') return new DriveError('Google kender ikke klient-id/-hemmelighed. Tjek dem, og at typen er "TVs and Limited Input devices".');
  if (code === 'access_denied') return new DriveError('Adgangen blev afvist hos Google. Står appen i "Testing", skal din konto være tilføjet som testbruger.');
  if (code === 'expired_token') return new DriveError('Koden er udløbet – start forfra.');
  if (code === 'admin_policy_enforced' || code === 'org_internal') return new DriveError('Din Google-organisation tillader ikke denne app.');
  return new DriveError(`Google afviste forespørgslen (${j.error_description ?? code ?? 'ukendt fejl'}).`);
}

export async function startDevice(f: Fetch, clientId: string): Promise<DeviceCode> {
  const r = await net(f(`${OAUTH}/device/code`, form({ client_id: clientId, scope: SCOPE })));
  const j = await readJson(r);
  if (!r.ok) throw oauthError(j);
  return { deviceCode: j.device_code, userCode: j.user_code, url: j.verification_url ?? 'https://www.google.com/device', interval: Number(j.interval ?? 5), expiresIn: Number(j.expires_in ?? 1800) };
}

/** undefined = brugeren har ikke godkendt endnu. */
export async function pollDevice(f: Fetch, c: Credentials, deviceCode: string): Promise<string | 'slow_down' | undefined> {
  const r = await net(f(`${OAUTH}/token`, form({ client_id: c.clientId, client_secret: c.clientSecret, device_code: deviceCode, grant_type: 'urn:ietf:params:oauth:grant-type:device_code' })));
  const j = await readJson(r);
  if (j.error === 'authorization_pending') return undefined;
  if (j.error === 'slow_down') return 'slow_down';
  if (!r.ok) throw oauthError(j);
  if (!String(j.scope ?? '').split(' ').includes(SCOPE)) throw new DriveError('Finstate fik ikke lov til at gemme i Google Drev. Prøv igen, og sæt flueben ved adgangen.');
  if (!j.refresh_token) throw new DriveError('Google gav ingen varig adgang – prøv igen.');
  return String(j.refresh_token);
}

export class DriveApi {
  private f: Fetch;
  private cred: Credentials;
  private refreshToken: string;
  private access?: { token: string; expires: number };
  /** Fra en webside (telefonen): send i ét kald, hvor det kan lade sig gøre – browseren må ikke nødvendigvis se svarets "Location". */
  private web: boolean;
  constructor(f: Fetch, cred: Credentials, refreshToken: string, web = false) { this.f = f; this.cred = cred; this.refreshToken = refreshToken; this.web = web; }

  private async token(): Promise<string> {
    if (this.access && this.access.expires > Date.now()) return this.access.token;
    const r = await net(this.f(`${OAUTH}/token`, form({ client_id: this.cred.clientId, client_secret: this.cred.clientSecret, refresh_token: this.refreshToken, grant_type: 'refresh_token' })));
    const j = await readJson(r);
    if (j.error === 'invalid_grant') throw new DriveError('Adgangen til Google Drev er udløbet eller fjernet – forbind igen.', 'reconnect');
    if (r.status >= 500) throw new DriveError('Google svarer ikke lige nu. Prøver igen automatisk.');
    if (!r.ok) throw oauthError(j);
    this.access = { token: String(j.access_token), expires: Date.now() + (Number(j.expires_in ?? 3600) - 60) * 1000 };
    return this.access.token;
  }

  /** Kald med adgangstoken. Udløbet token og forbigående fejl prøves igen. 404 returneres til kalderen. */
  private async call(url: string, init: RequestInit = {}, timeout = 30_000): Promise<Response> {
    for (let attempt = 0; ; attempt++) {
      const headers = { ...(init.headers as Record<string, string>), Authorization: `Bearer ${await this.token()}` };
      const r = await net(this.f(url, { ...init, headers, signal: AbortSignal.timeout(timeout) }));
      if (r.ok || r.status === 404) return r;
      const j = await readJson(r);
      const reason = String(j.error?.errors?.[0]?.reason ?? '');
      if (r.status === 401 && attempt === 0) { this.access = undefined; continue; }
      if ((r.status >= 500 || r.status === 429 || /rateLimitExceeded/i.test(reason)) && attempt < 2) { await new Promise((ok) => setTimeout(ok, 1000 * 2 ** attempt)); continue; }
      if (reason === 'accessNotConfigured') throw new DriveError('Google Drive API er ikke slået til i dit Google Cloud-projekt. Slå det til, vent et par minutter, og synkronisér igen.');
      if (reason === 'storageQuotaExceeded') throw new DriveError('Dit Google Drev er fyldt – der er ikke plads til at gemme.');
      throw new DriveError(`Google Drev svarede med en fejl (${j.error?.message ?? r.status}).`);
    }
  }

  async email(): Promise<string | undefined> {
    const j = await readJson(await this.call(`${API}/about?fields=user(emailAddress)`));
    return j.user?.emailAddress;
  }

  private toFile(j: Json): RemoteFile {
    return { id: j.id, path: j.appProperties?.path ?? '', md5: j.md5Checksum ?? '', modifiedAt: j.modifiedTime ?? '', trashed: !!j.trashed, deleted: j.appProperties?.deleted === '1', device: j.appProperties?.device };
  }

  /** Alle Finstates filer (også i papirkurven), ældste først. */
  async list(): Promise<RemoteFile[]> {
    const out: RemoteFile[] = [];
    let page = '';
    do {
      const q = new URLSearchParams({ q: "appProperties has { key='finstate' and value='1' }", pageSize: '1000', orderBy: 'createdTime', fields: `nextPageToken,files(${FIELDS})`, ...(page ? { pageToken: page } : {}) });
      const j = await readJson(await this.call(`${API}/files?${q}`));
      // Uden en rigtig liste ville alt se ud til at mangle i Drive.
      if (!Array.isArray(j.files)) throw new DriveError('Google Drev gav et uventet svar. Prøver igen automatisk.');
      out.push(...j.files.map((x: Json) => this.toFile(x)));
      page = j.nextPageToken ?? '';
    } while (page);
    return out;
  }

  async meta(id: string): Promise<RemoteFile | undefined> {
    const r = await this.call(`${API}/files/${id}?fields=${FIELDS}`);
    return r.status === 404 ? undefined : this.toFile(await readJson(r));
  }

  async download(id: string): Promise<string> {
    const r = await this.call(`${API}/files/${id}?alt=media`, {}, 300_000);
    if (!r.ok) throw new DriveError('Filen findes ikke længere i Google Drev.');
    return net(r.text());
  }

  async createFolder(name: string, path: string, parent?: string): Promise<string> {
    const r = await this.call(`${API}/files?fields=id`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, mimeType: 'application/vnd.google-apps.folder', appProperties: { finstate: '1', path }, ...(parent ? { parents: [parent] } : {}) }) });
    const id = (await readJson(r)).id;
    if (!id) throw new DriveError('Mappen kunne ikke oprettes i Google Drev.');
    return id;
  }

  /** Opret eller overskriv en fil ("resumable" klarer også store filer). Kontrolsummen fra Google tjekkes. */
  async upload(o: { id?: string; name: string; path: string; parent: string; text: string; md5: string; device: string }): Promise<string> {
    const body = new TextEncoder().encode(o.text);
    const meta = { appProperties: { finstate: '1', path: o.path, device: o.device }, ...(o.id ? {} : { name: o.name, parents: [o.parent] }) };
    const check = (j: Json): string => {
      if (!j.id || j.md5Checksum !== o.md5) throw new DriveError('Filen blev ikke gemt korrekt i Google Drev. Prøver igen automatisk.');
      return j.id;
    };
    if (this.web && body.length <= 5_000_000) {
      const mark = `finstate-${o.md5}`;
      return check(await readJson(await this.call(`${UPLOAD}${o.id ? `/${o.id}` : ''}?uploadType=multipart&fields=id,md5Checksum`, {
        method: o.id ? 'PATCH' : 'POST',
        headers: { 'Content-Type': `multipart/related; boundary=${mark}` },
        body: `--${mark}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${mark}\r\nContent-Type: application/json\r\n\r\n${o.text}\r\n--${mark}--`,
      }, 300_000)));
    }
    const start = await this.call(`${UPLOAD}${o.id ? `/${o.id}` : ''}?uploadType=resumable&fields=id,md5Checksum`, {
      method: o.id ? 'PATCH' : 'POST',
      headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': 'application/json', 'X-Upload-Content-Length': String(body.length) },
      body: JSON.stringify(meta),
    });
    const location = start.headers.get('location');
    if (!location) throw new DriveError('Google Drev tog ikke imod filen. Prøver igen automatisk.');
    return check(await readJson(await this.call(location, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body }, 300_000)));
  }

  /** Slet = læg i Drevs papirkurv (kan hentes frem i 30 dage) med et mærke, så de andre enheder også sletter. */
  async trash(id: string): Promise<void> {
    await this.call(`${API}/files/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trashed: true, appProperties: { deleted: '1' } }) });
  }
}
