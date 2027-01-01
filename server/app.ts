import { readFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { homedir } from 'node:os';
import { extname, join, normalize, sep } from 'node:path';
import type { Discovery } from '../src/connector/connector.ts';
import type { ArmResult } from '../src/redteam/probes.ts';
import type { Agent } from './agent.ts';
import { runBoth } from './harness.ts';
import { auditSurface } from './surface.ts';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.docx': 'application/octet-stream',
};
const HEADERS = {
  'content-security-policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cache-control': 'no-store',
};

export interface AppOptions {
  dist: string;
  connector: Discovery;
  agent: Agent | null;
  /** On a public URL the app shows samples and the attack run, and never anything from the connector inbox. */
  isPublic: boolean;
  onSprite: boolean;
  attack?: () => Promise<ArmResult[]>;
}

class Refused extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

export function createApp(options: AppOptions): Server {
  const { dist, connector, isPublic, onSprite, attack = runBoth } = options;
  const agent = isPublic ? null : options.agent;
  /** Both checks are heavy, so everyone who asks within 30 seconds shares one result. */
  const shared = <T>(work: () => Promise<T>) => {
    let run: { at: number; result: Promise<T> } | null = null;
    return () => {
      if (!run || Date.now() - run.at > 30_000) {
        const result = work();
        run = { at: Date.now(), result };
        result.catch(() => { run = null; });
      }
      return run.result;
    };
  };
  const runAttack = shared(attack);
  const search = shared(() => auditSurface([homedir(), '/etc', '/tmp', process.cwd()], onSprite));

  const route = async (method: string, path: string): Promise<unknown> => {
    if (method === 'GET' && path === '/api/status') {
      return { onSprite, isPublic, connector: { provider: connector.provider, state: connector.state, ...(connector.state === 'connected' ? {} : { help: connector.help }) }, watching: agent !== null };
    }
    if (method === 'POST' && path === '/api/surface') {
      const surface = await search();
      // File paths can say a lot about a machine, so a public visitor gets the totals only.
      return isPublic ? { bytes: surface.bytes, scanned: surface.scanned, complete: surface.complete } : surface;
    }
    if (method === 'POST' && path === '/api/redteam') return { arms: await runAttack() };
    if (!agent) throw new Refused(404, isPublic ? 'Inbox is not shown on a public address.' : 'No connector is set up.');
    if (method === 'GET' && path === '/api/inbox') {
      const [files, ledger] = await Promise.all([agent.files(), agent.ledger()]);
      return { files: files.map((f) => ({ ...f, entry: ledger.findLast((e) => e.fileId === f.id && e.sha1 === f.sha1) ?? null, error: agent.errors.get(f.id) ?? null })) };
    }
    if (method === 'POST' && path === '/api/tick') return { added: await agent.tick() };
    const fileId = /^\/api\/review\/([a-f0-9]{40}|\d{1,20})$/i.exec(path)?.[1];
    if (method === 'GET' && fileId) {
      // Only files in the inbox can be opened, whatever ID is asked for.
      const file = (await agent.files()).find((f) => f.id === fileId);
      if (!file) throw new Refused(404, 'That file is not in the inbox.');
      return agent.review(file);
    }
    throw new Refused(404, 'Not found.');
  };

  return createServer(async (req, res) => {
    const send = (status: number, type: string, body: string | Buffer) => { res.writeHead(status, { ...HEADERS, 'content-type': type }); res.end(body); };
    try {
      const path = decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname);
      if (path.startsWith('/api/')) {
        // A custom header cannot be sent cross-site without a CORS grant, and this app never gives one.
        if (req.headers['x-redline'] !== '1') throw new Refused(403, 'Missing x-redline header.');
        return send(200, 'application/json', JSON.stringify(await route(req.method ?? 'GET', path)));
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') throw new Refused(405, 'Not allowed.');
      const file = normalize(join(dist, path === '/' ? 'index.html' : path));
      if (!file.startsWith(dist + sep) || path.includes('\0')) throw new Refused(404, 'Not found.');
      let body = await readFile(file).catch(() => { throw new Refused(404, 'Not found.'); });
      if (file.endsWith('index.html')) body = Buffer.from(body.toString().replace('</head>', '<meta name="redline-server" content="1"></head>'));
      send(200, TYPES[extname(file)] ?? 'application/octet-stream', body);
    } catch (error) {
      const refused = error instanceof Refused ? error : error instanceof URIError ? new Refused(400, 'Bad address.') : null;
      if (!refused) console.error(error);
      send(refused?.status ?? 502, 'application/json', JSON.stringify({ error: refused?.message ?? 'The request to the connector or the attack run failed. The service log has the details.' }));
    }
  });
}
