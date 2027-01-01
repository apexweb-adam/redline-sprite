import { Connector, ConnectorError } from './connector.ts';
import type { BoxFile } from './box.ts';

export interface DocumentStore {
  list(folder: string): Promise<BoxFile[]>;
  download(file: BoxFile): Promise<Uint8Array<ArrayBuffer>>;
  upload(folder: string, name: string, bytes: Uint8Array<ArrayBuffer>): Promise<BoxFile>;
}

const MAX_DOWNLOAD = 20 * 1024 * 1024;
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const SHA_RE = /^[a-f0-9]{40}$/i;
const cleanPath = (value: string) => {
  const trimmed = value.replace(/^\/+|\/+$/g, '');
  if (!trimmed || trimmed.includes('..') || trimmed.includes('\\')) {
    throw new ConnectorError('Unsafe GitHub folder path.', 0);
  }
  return trimmed;
};

/**
 * GitHub repository folder adapter over the Fly.io Sprites GitHub connector.
 * Watches one repo path for incoming contracts/invoices and commits redlined .docx files
 * to another path without any GitHub token ever entering the Sprite.
 */
export class GitHubStore implements DocumentStore {
  private readonly connector: Connector;
  private readonly repo: string;
  private readonly branch: string;

  constructor(connector: Connector, repo: string, branch = 'main') {
    if (!REPO_RE.test(repo)) throw new ConnectorError('GITHUB_REPO must be owner/repo.', 0);
    this.connector = connector;
    this.repo = repo;
    this.branch = branch;
  }

  private headers(): Record<string, string> {
    return { accept: 'application/vnd.github+json', 'user-agent': 'RedlineSprite/1.0' };
  }

  async list(folder: string): Promise<BoxFile[]> {
    const dir = cleanPath(folder);
    const encoded = dir.split('/').map(encodeURIComponent).join('/');
    const res = await this.connector.request(
      `/repos/${this.repo}/contents/${encoded}?ref=${encodeURIComponent(this.branch)}`,
      { headers: this.headers() },
    );
    if (!res.ok) throw await failure(res, `Could not list ${this.repo}/${dir}`);
    const body = await res.json();
    if (!Array.isArray(body)) throw new ConnectorError('GitHub path is not a directory.', 0, body);
    const files: BoxFile[] = [];
    for (const e of body as Record<string, unknown>[]) {
      if (e.type === 'file' && typeof e.sha === 'string' && typeof e.name === 'string') {
        files.push({ id: e.sha, name: e.name, sha1: e.sha, size: Number(e.size ?? 0) });
      }
    }
    return files;
  }

  async download(file: BoxFile): Promise<Uint8Array<ArrayBuffer>> {
    if (file.size > MAX_DOWNLOAD) throw new ConnectorError(`${file.name} is larger than 20 MB.`, 0);
    if (!SHA_RE.test(file.id)) throw new ConnectorError('Invalid GitHub blob SHA.', 0);
    const res = await this.connector.request(`/repos/${this.repo}/git/blobs/${file.id}`, { headers: this.headers() });
    if (!res.ok) throw await failure(res, `Could not download ${file.name}`);
    const body = await res.json() as { content?: unknown; encoding?: unknown };
    if (typeof body.content !== 'string' || body.encoding !== 'base64') {
      throw new ConnectorError(`Unexpected GitHub blob encoding for ${file.name}.`, 0);
    }
    const buf = Buffer.from(body.content.replace(/\s+/g, ''), 'base64');
    const out = new Uint8Array(new ArrayBuffer(buf.byteLength));
    out.set(buf);
    return out;
  }

  async upload(folder: string, name: string, bytes: Uint8Array<ArrayBuffer>): Promise<BoxFile> {
    const dir = cleanPath(folder);
    const safeName = name.replace(/[\/\\]/g, '_');
    const fullPath = `${dir}/${safeName}`;
    const encoded = fullPath.split('/').map(encodeURIComponent).join('/');
    let existingSha: string | undefined;
    const probe = await this.connector.request(
      `/repos/${this.repo}/contents/${encoded}?ref=${encodeURIComponent(this.branch)}`,
      { headers: this.headers() },
    );
    if (probe.ok) {
      const existing = await probe.json() as { sha?: unknown };
      if (typeof existing.sha === 'string') existingSha = existing.sha;
    }
    const payload: Record<string, unknown> = {
      message: `RedlineSprite: add redline ${safeName}`,
      content: Buffer.from(bytes).toString('base64'),
      branch: this.branch,
    };
    if (existingSha) payload.sha = existingSha;
    const put = await this.connector.request(`/repos/${this.repo}/contents/${encoded}`, {
      method: 'PUT',
      headers: { ...this.headers(), 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!put.ok) throw await failure(put, `Could not upload ${safeName}`);
    const saved = await put.json() as { content?: { sha?: string; name?: string; size?: number } };
    const sha = saved.content?.sha ?? '';
    return { id: sha, name: saved.content?.name ?? safeName, sha1: sha, size: saved.content?.size ?? bytes.length };
  }
}

async function failure(response: Response, what: string): Promise<ConnectorError> {
  const body = (await response.text().catch(() => '')).slice(0, 500);
  return new ConnectorError(`${what} (${response.status}).`, response.status, body);
}
