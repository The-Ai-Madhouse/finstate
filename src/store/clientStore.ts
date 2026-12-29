/**
 * Lager i browseren i stedet for datamappen. Bruges kun af demoen (npm run demo): fiktive data, der kun ligger i
 * hukommelsen i fanen. Normalt gemmes alt krypteret i datamappen via Finstates server på din egen computer.
 */

/** demo: fiktive data, der kun ligger i hukommelsen (npm run demo). */
/** phone: telefonen – krypteret kopi her, synkroniseret med Google Drev (src/phone). */
export type ClientKind = 'demo' | 'phone';

export interface ClientBackend {
  kind: ClientKind;
  /** Til visning. */
  label: string;
  read(): Promise<string | null>;
  write(text: string): Promise<void>;
  listVersions(): Promise<string[]>;
  getVersion(id: string): Promise<string | null>;
  putVersion(id: string, text: string): Promise<void>;
  deleteVersion(id: string): Promise<void>;
  /** Bilag (kun telefonen – demoen har dem i hukommelsen). */
  putFile?(id: string, file: Blob): Promise<void>;
  getFile?(id: string): Promise<Blob | null>;
  deleteFile?(id: string): Promise<void>;
}

let active: ClientBackend | undefined;
export const clientBackend = () => active;
export const setClientBackend = (b: ClientBackend | undefined) => { active = b; };

/**
 * Demo-tilstand (npm run demo): data og versioner ligger kun i hukommelsen i denne fane. Genindlæs siden for at starte forfra.
 * seed: det, appen starter med (i zustands gemmeformat), og evt. færdige versioner.
 */
export function demoBackend(seed: () => { state: string; versions: Record<string, string> }): ClientBackend {
  let data: string | null = null;
  let versions: Map<string, string> | undefined;
  const init = () => { if (!versions) { const s = seed(); data = s.state; versions = new Map(Object.entries(s.versions)); } return versions; };
  return {
    kind: 'demo',
    label: 'demo (kun i hukommelsen)',
    read: async () => { init(); return data; },
    write: async (text) => { JSON.parse(text); init(); data = text; },
    listVersions: async () => [...init().values()],
    getVersion: async (id) => init().get(id) ?? null,
    putVersion: async (id, text) => { init().set(id, text); },
    deleteVersion: async (id) => { init().delete(id); },
  };
}
