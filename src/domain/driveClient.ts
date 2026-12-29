/** Klient-id til Google Drev: læs det, man indsætter eller henter som fil hos Google – og fang de typiske fejl med det samme. */

export interface DriveClient { clientId: string; clientSecret: string }

/** Filen fra "Download JSON" (eller dens indhold, indsat i feltet). undefined = ikke sådan en fil. */
export function parseClientJson(text: string): DriveClient | undefined {
  try {
    const o = JSON.parse(text) as Record<string, { client_id?: unknown; client_secret?: unknown } | undefined>;
    const c = o.installed ?? o.web ?? (o as { client_id?: unknown; client_secret?: unknown });
    if (typeof c.client_id !== 'string') return undefined;
    return { clientId: c.client_id.trim(), clientSecret: typeof c.client_secret === 'string' ? c.client_secret.trim() : '' };
  } catch { return undefined; }
}

export const validClientId = (id: string) => /^[\w-]+\.apps\.googleusercontent\.com$/.test(id.trim());

/** Hjælp til feltet med klient-id – undefined, når det er tomt eller rigtigt. */
export function clientIdHint(id: string): string | undefined {
  const t = id.trim();
  if (!t || validClientId(t)) return undefined;
  if (/^GOCSPX-/.test(t)) return 'Det ligner hemmeligheden (Client secret) – den hører til i feltet nedenunder.';
  return 'Et Client ID slutter på .apps.googleusercontent.com – tjek, at du fik det hele med.';
}
export function clientSecretHint(secret: string): string | undefined {
  const t = secret.trim();
  if (validClientId(t)) return 'Det er Client ID – her skal Client secret stå (den starter som regel med GOCSPX-).';
  if (/^[*•.]{3,}/.test(t)) return 'Google viser kun de sidste tegn. Lav en ny under klienten med "Add secret".';
  return undefined;
}
