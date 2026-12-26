import type { LedgerEntry } from '../../server/agent.ts';
import type { Review } from '../core/types.ts';
import type { ArmResult } from '../redteam/probes.ts';

/** The Sprite's own server adds this tag. A static copy of the page has no server to ask. */
export const hasServer = document.querySelector('meta[name="redline-server"]') !== null;

async function call<T>(path: string, method = 'GET'): Promise<T> {
  const response = await fetch(`api/${path}`, { method, headers: { 'x-redline': '1' } });
  const body = await response.json().catch(() => ({})) as T & { error?: string };
  if (!response.ok) throw new Error(body.error ?? `The Sprite answered ${response.status}.`);
  return body;
}

export interface Status {
  onSprite: boolean; isPublic: boolean; watching: boolean;
  connector: { provider: string; state: string; help?: string };
}
export interface InboxFile { id: string; name: string; entry: LedgerEntry | null; error: string | null }

export const getStatus = () => call<Status>('status');
export const getInbox = () => call<{ files: InboxFile[] }>('inbox');
export const getReview = (id: string) => call<Review>(`review/${id}`);
export const runOnServer = () => call<{ arms: ArmResult[] }>('redteam', 'POST');
export const getSurface = () => call<{ bytes: number; complete: boolean; scanned: { variables: number; processes: number; files: number } }>('surface', 'POST');
