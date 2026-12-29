import { describe, expect, it } from 'vitest';
import { clientIdHint, clientSecretHint, parseClientJson, validClientId } from './driveClient';

const ID = '123456-abc_d.apps.googleusercontent.com';

describe('klient-id til Google Drev', () => {
  it('læser JSON-filen fra Google', () => {
    expect(parseClientJson(JSON.stringify({ installed: { client_id: ID, client_secret: 'GOCSPX-x' } }))).toEqual({ clientId: ID, clientSecret: 'GOCSPX-x' });
    expect(parseClientJson(JSON.stringify({ installed: { client_id: ID } }))).toEqual({ clientId: ID, clientSecret: '' });
    for (const t of [ID, '', '{}', 'null', '[]', '{"type":"service_account"}']) expect(parseClientJson(t), t).toBeUndefined();
  });
  it('fanger ombyttede og ufuldstændige værdier', () => {
    expect(validClientId(` ${ID} `)).toBe(true);
    expect(clientIdHint('')).toBeUndefined();
    expect(clientIdHint(ID)).toBeUndefined();
    expect(clientIdHint('GOCSPX-x')).toMatch(/hemmeligheden/);
    expect(clientIdHint('123456')).toMatch(/slutter på/);
    expect(clientSecretHint(ID)).toMatch(/Client ID/);
    expect(clientSecretHint('****abcd')).toMatch(/Add secret/);
    expect(clientSecretHint('GOCSPX-x')).toBeUndefined();
  });
});
