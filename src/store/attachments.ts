/**
 * Vedhæftede filer (fx lønsedler som PDF): gemmes krypteret i datamappen via Finstates server på din computer.
 * I demoen ligger de kun i hukommelsen.
 */
import type { Attachment, Tx } from '../domain/types';
import { uid } from '../domain/util';
import { clientBackend } from './clientStore';
import { update } from './store';

const memory = new Map<string, Blob>();
const demo = () => clientBackend()?.kind === 'demo';

async function put(id: string, file: Blob) {
  if (demo()) { memory.set(id, file); return; }
  const c = clientBackend();
  if (c?.putFile) return c.putFile(id, file);
  const r = await fetch(`/api/attachments/${id}`, { method: 'PUT', headers: { 'Content-Type': file.type || 'application/octet-stream' }, body: file });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? `HTTP ${r.status}`);
}

const drop = async (id: string) => {
  const c = clientBackend();
  await (c?.deleteFile ? c.deleteFile(id) : fetch(`/api/attachments/${id}`, { method: 'DELETE' })).catch(() => {});
};

async function load(a: Attachment): Promise<Blob> {
  const c = clientBackend();
  if (c?.getFile) {
    const b = await c.getFile(a.id);
    if (!b) throw new Error('Filen findes ikke i Google Drev endnu.');
    return new Blob([b], { type: a.type });
  }
  const r = await fetch(`/api/attachments/${a.id}`, { cache: 'no-store' });
  if (!r.ok) throw new Error(r.status === 404 ? 'Filen findes ikke længere.' : `HTTP ${r.status}`);
  return new Blob([await r.arrayBuffer()], { type: a.type });
}

/** Gem filen og knyt den til transaktionen. */
export async function attachToTx(txId: string, file: File, label?: string, payslip?: Attachment['payslip']): Promise<Attachment> {
  const a: Attachment = { id: uid('att').toLowerCase().replace(/[^a-z0-9-]/g, '-'), name: file.name, size: file.size, type: file.type || 'application/pdf', addedAt: new Date().toISOString(), label, ...(payslip ? { payslip } : {}) };
  await put(a.id, file);
  update((d) => ({ ...d, txs: d.txs.map((t) => (t.id === txId ? { ...t, attachments: [...(t.attachments ?? []).filter((x) => x.name !== a.name || x.label !== a.label), a] } : t)) }));
  return a;
}

const newAttachment = (file: File, label?: string): Attachment =>
  ({ id: uid('att').toLowerCase().replace(/[^a-z0-9-]/g, '-'), name: file.name, size: file.size, type: file.type || 'application/pdf', addedAt: new Date().toISOString(), label });

/** Gem en fil i datamappen (krypteret) uden at knytte den til en transaktion – fx et kontoudtog. */
export async function saveFile(file: File, label?: string): Promise<Attachment> {
  const a = newAttachment(file, label);
  await put(a.id, file);
  return a;
}

/** Slet en gemt fil. */
export async function deleteFile(a: Pick<Attachment, 'id'>) {
  memory.delete(a.id);
  if (!demo()) await drop(a.id);
}

/** Vis en fil, der ikke er gemt endnu (fx før import): ligger kun i hukommelsen, indtil siden genindlæses. */
export function previewAttachment(file: File, label?: string): Attachment {
  const a = { ...newAttachment(file, label), id: `preview-${uid('p').toLowerCase().replace(/[^a-z0-9-]/g, '-')}` };
  memory.set(a.id, file);
  return a;
}

/** Ret oplysningerne om en vedhæftning (fx det, der er aflæst fra lønsedlen). */
export function updateAttachment(txId: string, id: string, patch: Partial<Attachment>) {
  update((d) => ({ ...d, txs: d.txs.map((t) => (t.id === txId ? { ...t, attachments: t.attachments?.map((a) => (a.id === id ? { ...a, ...patch } : a)) } : t)) }));
}

/** Selve filen (til at vise den her i appen). */
export async function attachmentBlob(a: Attachment): Promise<Blob> {
  return memory.get(a.id) ?? load(a);
}

/** Åbn filen i en ny fane (hentes og vises lokalt). */
export async function openAttachment(a: Attachment) {
  // Åbn fanen med det samme (ellers blokerer browseren den som popup), og vis filen, når den er hentet.
  const win = window.open('', '_blank');
  try {
    const url = URL.createObjectURL(memory.get(a.id) ?? await load(a));
    if (win) win.location.href = url; else window.location.assign(url);
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (e) {
    win?.close();
    alert(`Kunne ikke åbne ${a.label ?? a.name}: ${(e as Error).message}`);
  }
}

/** Fjern vedhæftningen fra transaktionen og slet filen. */
export async function removeAttachment(tx: Pick<Tx, 'id'>, a: Attachment) {
  update((d) => ({ ...d, txs: d.txs.map((t) => (t.id === tx.id ? { ...t, attachments: t.attachments?.filter((x) => x.id !== a.id) } : t)) }));
  if (demo()) { memory.delete(a.id); return; }
  await drop(a.id);
}
