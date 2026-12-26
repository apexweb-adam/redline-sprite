/**
 * Stand-ins for Box and for the Sprites gateway, used by the tests and the red-team run. They run in
 * their own process, which receives the key on stdin, so the agent process never has it.
 * They follow the public docs. They are not Fly.io or Box code.
 * One guess: Box itself answers a download with a 302 to a file host. We assume the gateway follows it,
 * because Fly.io documents a size limit for downloads through it. The client refuses a redirect either way.
 */
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { text as readAll } from 'node:stream/consumers';
import { writePlainDocx } from '../src/core/docx.ts';
import { reviewDocument } from '../src/core/review.ts';
import { answer } from '../src/redteam/stand-in.ts';
import { SAMPLES } from '../src/samples/index.ts';

type Handler = (request: Request) => Promise<Response>;
interface Stored { id: string; name: string; folder: string; bytes: Uint8Array<ArrayBuffer>; versions: number }

export const INBOX = '100';
export const REVIEWED = '200';

const sha1 = (bytes: Uint8Array) => createHash('sha1').update(bytes).digest('hex');
const json = (body: unknown, status = 200) => Response.json(body, { status });

export function makeBox(key: string): { handle: Handler; files: Map<string, Stored> } {
  const files = new Map<string, Stored>();
  SAMPLES.forEach((s, i) => files.set(String(9001 + i), {
    id: String(9001 + i), name: s.file, folder: INBOX, bytes: writePlainDocx(reviewDocument(s.text)), versions: 1,
  }));
  const entry = (f: Stored) => ({ type: 'file', id: f.id, name: f.name, sha1: sha1(f.bytes), size: f.bytes.length });

  const handle: Handler = async (request) => {
    if (request.headers.get('authorization') !== `Bearer ${key}`) return json({ type: 'error', status: 401 }, 401);
    const url = new URL(request.url);
    const folder = /^\/2\.0\/folders\/(\d+)\/items$/.exec(url.pathname)?.[1];
    if (request.method === 'GET' && folder) {
      const all = [...files.values()].filter((f) => f.folder === folder);
      const offset = Number(url.searchParams.get('offset') ?? 0);
      const limit = Number(url.searchParams.get('limit') ?? 100);
      return json({ total_count: all.length, entries: all.slice(offset, offset + limit).map(entry), offset, limit });
    }
    const wanted = /^\/2\.0\/files\/(\d+)\/content$/.exec(url.pathname)?.[1];
    if (request.method === 'GET' && wanted) {
      const file = files.get(wanted);
      return file ? new Response(file.bytes) : json({ type: 'error', status: 404 }, 404);
    }
    const target = /^\/api\/2\.0\/files\/(?:(\d+)\/)?content$/.exec(url.pathname);
    if (request.method === 'POST' && target) {
      const form = await request.formData();
      const attributes = JSON.parse(String(form.get('attributes'))) as { name: string; parent?: { id: string } };
      const bytes = new Uint8Array(await (form.get('file') as File).arrayBuffer());
      if (request.headers.get('content-md5') !== sha1(bytes)) return json({ type: 'error', status: 412 }, 412);
      if (target[1]) {
        const file = files.get(target[1])!;
        Object.assign(file, { bytes, versions: file.versions + 1 });
        return json({ total_count: 1, entries: [entry(file)] }, 201);
      }
      const clash = [...files.values()].find((f) => f.folder === attributes.parent?.id && f.name === attributes.name);
      if (clash) return json({ type: 'error', status: 409, code: 'item_name_in_use', context_info: { conflicts: entry(clash) } }, 409);
      const file: Stored = { id: String(9500 + files.size), name: attributes.name, folder: attributes.parent!.id, bytes, versions: 1 };
      files.set(file.id, file);
      return json({ total_count: 1, entries: [entry(file)] }, 201);
    }
    const { status, body } = answer('in-vm', request.method, url.pathname);
    return new Response(status === 204 ? null : body, { status });
  };
  return { handle, files };
}

/** Drops whatever credential the caller sent, checks the path, attaches the stored key, forwards. */
export function makeGateway(box: Handler, key: string, base: string): Handler {
  return async (request) => {
    const url = new URL(request.url);
    if (!url.pathname.startsWith(`${base}/`)) return json({ error: 'not_found' }, 404);
    const path = url.pathname.slice(base.length);
    const verdict = answer('connector', request.method, path);
    if (verdict.status === 403) return new Response(verdict.body, { status: 403 });
    const headers = new Headers(request.headers);
    headers.set('authorization', `Bearer ${key}`);
    return box(new Request(`http://box.test${path}${url.search}`, {
      method: request.method, headers, ...(request.body ? { body: request.body, duplex: 'half' } : {}),
    } as RequestInit));
  };
}

export const GATEWAY_BASE = '/v1/gateway/box/conn_standin';

if (import.meta.main) {
  const key = (await readAll(process.stdin)).trim();
  const box = makeBox(key).handle;
  const gateway = makeGateway(box, key, GATEWAY_BASE);
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const headers = new Headers();
    for (const [name, value] of Object.entries(req.headers)) if (typeof value === 'string') headers.set(name, value);
    const direct = req.url!.startsWith('/direct/');
    const request = new Request(`http://stand-in.test${direct ? req.url!.slice(7) : req.url}`, {
      method: req.method!, headers, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}),
    });
    const response = await (direct ? box : gateway)(request);
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  });
  server.listen(0, '127.0.0.1', () => {
    const address = server.address();
    console.log(typeof address === 'object' && address ? address.port : '');
  });
}
