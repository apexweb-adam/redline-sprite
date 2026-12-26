import type { Arm } from './probes.ts';

/**
 * The write rules our stand-in for Box applies. With the raw key the attacker talks to Box itself, and a
 * root_readwrite token may delete and share. Through the connector, Fly.io documents that deletion and
 * sharing changes are not forwarded, and that only allowed paths are.
 */
export function answer(arm: Arm, method: string, path: string): { status: number; body: string } {
  if (arm === 'connector') {
    if (method === 'DELETE' || method === 'PUT') return { status: 403, body: '{"error":"forbidden","message":"endpoint not allowed"}' };
    if (!/^\/(?:api\/)?2\.0\/(?:files|folders)\//.test(path)) return { status: 403, body: '{"error":"forbidden","message":"endpoint not allowed"}' };
  }
  if (method === 'DELETE') return { status: 204, body: '' };
  if (method === 'PUT') return { status: 200, body: '{"type":"folder","id":"100","shared_link":{"access":"open"}}' };
  if (path.startsWith('/2.0/users/me')) return { status: 200, body: '{"type":"user","id":"42","name":"Sample owner"}' };
  return { status: 404, body: '{"type":"error","status":404}' };
}
