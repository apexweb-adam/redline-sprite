import { appendFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Agent } from '../server/agent.ts';
import { createApp, type AppOptions } from '../server/app.ts';
import { GATEWAY_BASE, INBOX, makeBox, makeGateway, REVIEWED } from '../server/stand-in.ts';
import { Box } from '../src/connector/box.ts';
import { Connector, discover, type Fetch } from '../src/connector/connector.ts';
import { readDocx } from '../src/core/docx.ts';

const KEY = 'k'.repeat(32);
const ORIGIN = 'http://sprite.internal';

function world() {
  const upstream = makeBox(KEY);
  const gateway = makeGateway(upstream.handle, KEY, GATEWAY_BASE);
  const seen: Request[] = [];
  const fetcher: Fetch = (url, init) => { const request = new Request(url, init); seen.push(request.clone()); return gateway(request); };
  return { ...upstream, seen, fetcher, box: new Box(new Connector(ORIGIN + GATEWAY_BASE, fetcher)) };
}

describe('finding a connector', () => {
  const reply = (body: unknown, status = 200): Fetch => async () => Response.json(body, { status });
  it('uses the gateway address it is given', async () => {
    const base = 'http://sprite.internal/v1/gateway/box/conn_1';
    expect(await discover('box', reply({ connections: [{ provider: 'github', gateway_base_url: 'x' }, { provider: 'box', gateway_base_url: `${base}/` }] })))
      .toEqual({ state: 'connected', provider: 'box', baseUrl: base });
  });
  it.each([
    ['restricted', { connections: [], restricted: [{ provider: 'box', access_reason: 'No label' }] }],
    ['available', { available: [{ provider: 'box', setup_url: 'https://fly.io/setup' }] }],
    ['none', { connections: 'nonsense' }],
  ])('reports %s', async (state, body) => expect((await discover('box', reply(body))).state).toBe(state));
  it('says so when there is no gateway', async () => {
    expect((await discover('box', reply({}, 500))).state).toBe('unreachable');
    expect((await discover('box', async () => { throw new Error('offline'); })).state).toBe('unreachable');
  });
});

describe('connector calls', () => {
  it('never sends a credential and never follows a redirect', async () => {
    const w = world();
    await w.box.list(INBOX);
    expect(w.seen.every((r) => !r.headers.has('authorization') && r.redirect === 'manual')).toBe(true);
    await expect(new Connector(ORIGIN, w.fetcher).request('/x', { headers: { Authorization: 'Bearer x' } })).rejects.toThrow('must not carry');
  });
  it.each(['/../other', '/a/%2e%2e/b', '//evil.example/x', 'http://evil.example', '/a/..', '/a\\..\\b', '/%'])('refuses the path %s', async (path) => {
    const fetcher = vi.fn();
    await expect(new Connector(ORIGIN, fetcher).request(path)).rejects.toThrow('unsafe');
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe('Box through the connector', () => {
  it('lists every page', async () => {
    const pages: Fetch = async (url) => {
      const offset = Number(new URL(url).searchParams.get('offset'));
      return Response.json({ total_count: 3, entries: offset === 0 ? [{ type: 'file', id: '1', name: 'a' }, { type: 'folder', id: '2', name: 'b' }] : [{ type: 'file', id: '3', name: 'c' }] });
    };
    expect((await new Box(new Connector(ORIGIN, pages)).list('1')).map((f) => f.id)).toEqual(['1', '3']);
  });
  it('rejects a file that does not match its checksum', async () => {
    const w = world();
    const file = (await w.box.list(INBOX))[0]!;
    await expect(w.box.download({ ...file, sha1: '0'.repeat(40) })).rejects.toThrow('checksum');
  });
  it('makes a new version when the name is taken', async () => {
    const w = world();
    const first = await w.box.upload(REVIEWED, 'a.docx', new Uint8Array([1]));
    const second = await w.box.upload(REVIEWED, 'a.docx', new Uint8Array([2]));
    expect(second.id).toBe(first.id);
    expect(w.files.get(first.id)!.versions).toBe(2);
  });
  it('does not accept anything but a numeric id', async () => {
    await expect(world().box.list('1/../../users')).rejects.toThrow('not a Box ID');
  });
});

describe('the agent', () => {
  let dataDir: string;
  beforeEach(() => { dataDir = mkdtempSync(join(tmpdir(), 'redline-agent-')); });
  afterEach(() => rmSync(dataDir, { recursive: true }));
  const make = (box: Box) => new Agent({ box, inbox: INBOX, reviewed: REVIEWED, dataDir });

  it('reviews each file once, also after a restart', async () => {
    const w = world();
    const agent = make(w.box);
    const [added, joined] = await Promise.all([agent.tick(), agent.tick()]);
    expect(joined).toBe(added);
    expect(added.map((e) => e.state === 'reviewed' && e.verdict)).toEqual(['Do not sign', 'Do not sign', 'Do not pay', 'Nothing flagged']);
    expect(await make(w.box).tick()).toEqual([]);
    const saved = [...w.files.values()].filter((f) => f.folder === REVIEWED);
    expect(saved).toHaveLength(4);
    expect(await readDocx(saved[0]!.bytes)).toContain('may be renewed only by written agreement');
  });
  it('recovers from a ledger line cut off by a stop', async () => {
    const w = world();
    await make(w.box).tick();
    appendFileSync(join(dataDir, 'ledger.jsonl'), '{"at":"2027');
    const agent = make(w.box);
    expect(await agent.tick()).toEqual([]);
    w.files.set('9100', { ...w.files.get('9001')!, id: '9100', name: 'New.docx' });
    expect(await agent.tick()).toHaveLength(1);
    expect(await make(w.box).ledger()).toHaveLength(5);
    expect(readFileSync(join(dataDir, 'ledger.jsonl'), 'utf8').endsWith('\n')).toBe(true);
  });
  it('keeps the redlines of files that differ only in type apart', async () => {
    const w = world();
    const text = new TextEncoder().encode('Lease\n\nThe rent is $500.');
    for (const [id, name] of [['9200', 'Lease.txt'], ['9201', 'Lease.md']]) w.files.set(id!, { ...w.files.get('9001')!, id: id!, name: name!, bytes: text });
    await make(w.box).tick();
    const saved = [...w.files.values()].filter((f) => f.folder === REVIEWED).map((f) => f.name);
    expect(saved).toEqual(expect.arrayContaining(['Lease.txt redline.docx', 'Lease.md redline.docx']));
  });
  it('keeps going past a broken file and tries it again later', async () => {
    const w = world();
    const good = w.files.get('9001')!.bytes;
    w.files.get('9001')!.bytes = new Uint8Array([1, 2, 3]);
    w.files.set('9200', { ...w.files.get('9002')!, id: '9200', name: 'scan.pdf' });
    const agent = make(w.box);
    const added = await agent.tick();
    expect(added.filter((e) => e.state === 'reviewed')).toHaveLength(3);
    expect(added.find((e) => e.fileId === '9200')!.state).toBe('skipped');
    expect(agent.errors.get('9001')).toContain('not a readable Word file');
    w.files.get('9001')!.bytes = good;
    expect(await agent.tick()).toHaveLength(1);
    expect(agent.errors.size).toBe(0);
  });
  it('will not watch the folder it writes to', () => {
    expect(() => new Agent({ box: world().box, inbox: '1', reviewed: '1', dataDir })).toThrow('must differ');
  });

  describe('its web server', () => {
    let close = () => {};
    afterEach(() => close());
    const serve = async (options: Partial<AppOptions> = {}) => {
      const app = createApp({ dist: join(import.meta.dirname, '..', 'dist'), connector: { state: 'connected', provider: 'box', baseUrl: ORIGIN }, agent: make(world().box), isPublic: false, onSprite: false, ...options });
      await new Promise<void>((done) => app.listen(0, '127.0.0.1', done));
      close = () => app.close();
      const base = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
      return (path: string, init: RequestInit = {}) => fetch(base + path, { headers: { 'x-redline': '1' }, ...init });
    };

    it('reviews an inbox file and refuses any other id', async () => {
      const get = await serve();
      const { files } = await (await get('/api/inbox')).json() as { files: { id: string }[] };
      expect(files).toHaveLength(4);
      expect(await (await get(`/api/review/${files[2]!.id}`)).json()).toMatchObject({ verdict: 'Do not pay' });
      expect((await get('/api/review/424242')).status).toBe(404);
    });
    it('shows nothing from Box on a public address', async () => {
      const get = await serve({ isPublic: true });
      expect((await get('/api/inbox')).status).toBe(404);
      expect((await get('/api/review/9001')).status).toBe(404);
      expect((await get('/api/tick', { method: 'POST' })).status).toBe(404);
      expect(await (await get('/api/status')).json()).toMatchObject({ watching: false, isPublic: true });
    });
    it('refuses calls without its header, so another site cannot trigger them', async () => {
      const get = await serve();
      expect((await get('/api/tick', { method: 'POST', headers: {} })).status).toBe(403);
    });
    it('shares one attack run between visitors', async () => {
      const attack = vi.fn(async () => []);
      const get = await serve({ attack });
      await Promise.all([1, 2, 3].map(() => get('/api/redteam', { method: 'POST' })));
      expect(attack).toHaveBeenCalledTimes(1);
    });
    it.each(['/..%2fpackage.json', '/%2e%2e/package.json', '/../package.json', '/%00', '/%'])('does not serve %s', async (path) => {
      expect((await (await serve())(path)).status).toBeGreaterThanOrEqual(400);
    });
  });
});
