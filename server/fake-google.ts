/** Et falskt Google Drev i hukommelsen – kun til test (samme svar som de kald, server/google.ts bruger). */
import { md5 } from './files.ts';
import type { Fetch } from './google.ts';

interface File { id: string; name: string; parents?: string[]; appProperties: Record<string, string>; trashed: boolean; text?: string; createdTime: string; modifiedTime: string }

export class FakeGoogle {
  files = new Map<string, File>();
  approved = true;
  offline = false;
  revoked = false;
  /** Alt, der er sendt som filindhold (for at tjekke, at intet er i klartekst). */
  sent: string[] = [];
  private n = 0;
  private uploads = new Map<string, { id?: string; meta: Partial<File> }>();

  byPath(path: string) { return [...this.files.values()].find((f) => f.appProperties.path === path && !f.trashed); }

  fetch: Fetch = async (input, init = {}) => {
    if (this.offline) throw new TypeError('fetch failed');
    const url = new URL(String(input));
    const json = (o: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(o), { status, headers });
    const method = init.method ?? 'GET';
    if (url.host === 'oauth2.googleapis.com') {
      const b = new URLSearchParams(String(init.body));
      if (url.pathname === '/device/code') return json({ device_code: 'dev', user_code: 'ABCD-EFGH', verification_url: 'https://www.google.com/device', interval: 5, expires_in: 1800 });
      if (b.get('grant_type') === 'refresh_token') return this.revoked ? json({ error: 'invalid_grant' }, 400) : json({ access_token: 'at', expires_in: 3600 });
      if (!this.approved) return json({ error: 'authorization_pending' }, 428);
      return json({ access_token: 'at', refresh_token: 'hemmeligt-refresh-token', scope: 'https://www.googleapis.com/auth/drive.file', expires_in: 3600 });
    }
    if ((init.headers as Record<string, string>)?.Authorization !== 'Bearer at') return json({ error: {} }, 401);
    const now = new Date(Date.now() + this.n).toISOString();
    const view = (f: File) => ({ ...f, text: undefined, md5Checksum: f.text === undefined ? undefined : md5(f.text) });
    const write = (id: string | undefined, meta: Partial<File>, text?: string) => {
      const old = id ? this.files.get(id) : undefined;
      const f: File = { name: '', trashed: false, createdTime: now, ...old, ...meta, id: id ?? `f${++this.n}`, modifiedTime: now, appProperties: { ...old?.appProperties, ...meta.appProperties }, text: text ?? old?.text };
      this.files.set(f.id, f);
      return json(view(f));
    };
    if (url.pathname === '/drive/v3/about') return json({ user: { emailAddress: 'test@example.com' } });
    if (url.pathname === '/drive/v3/files' && method === 'GET') return json({ files: [...this.files.values()].map(view) });
    if (url.pathname === '/drive/v3/files' && method === 'POST') return write(undefined, JSON.parse(String(init.body)));
    const up = url.pathname.match(/^\/upload\/drive\/v3\/files(?:\/(.+))?$/);
    if (up && url.searchParams.get('uploadType') === 'multipart') {
      const mark = /boundary=(.+)$/.exec((init.headers as Record<string, string>)['Content-Type'])![1];
      const [meta, text] = String(init.body).split(`--${mark}`).slice(1, 3).map((p) => p.slice(p.indexOf('\r\n\r\n') + 4, -2));
      this.sent.push(text);
      return write(up[1], JSON.parse(meta), text);
    }
    if (up && method !== 'PUT') {
      const key = `u${++this.n}`;
      this.uploads.set(key, { id: up[1], meta: JSON.parse(String(init.body)) });
      return json({}, 200, { location: `https://www.googleapis.com/upload/drive/v3/files?upload_id=${key}` });
    }
    if (up) {
      const u = this.uploads.get(url.searchParams.get('upload_id')!)!;
      const text = Buffer.from(init.body as Uint8Array).toString('utf8');
      this.sent.push(text);
      return write(u.id, u.meta, text);
    }
    const f = this.files.get(url.pathname.split('/').pop()!);
    if (!f) return json({ error: { message: 'not found' } }, 404);
    if (method === 'PATCH') return write(f.id, JSON.parse(String(init.body)));
    return url.searchParams.get('alt') === 'media' ? new Response(f.text) : json(view(f));
  };
}
