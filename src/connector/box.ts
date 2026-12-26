import { Connector, ConnectorError } from './connector.ts';

export interface BoxFile { id: string; name: string; sha1: string; size: number }

const MAX_DOWNLOAD = 20 * 1024 * 1024;
const id = (value: string) => {
  if (!/^\d{1,20}$/.test(value)) throw new ConnectorError('That is not a Box ID.', 0);
  return value;
};

export async function sha1(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-1', bytes)), (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * The whole Box surface this agent has: list a folder, download a file, upload a redline.
 * There is no method for deleting, sharing or browsing, so no code path can be talked into one.
 */
export class Box {
  private readonly connector: Connector;
  private apiPrefix: string | null = null;
  private uploadPrefix: string | null = null;

  constructor(connector: Connector) { this.connector = connector; }

  private async json(path: string): Promise<Record<string, unknown>> {
    // The gateway docs leave the path root to the connector's own usage example, so find it once.
    const prefixes = this.apiPrefix === null ? ['/2.0', ''] : [this.apiPrefix];
    let last: Response | null = null;
    for (const prefix of prefixes) {
      last = await this.connector.request(prefix + path);
      if (last.ok) { this.apiPrefix = prefix; return await last.json() as Record<string, unknown>; }
      if (last.status !== 404) break;
    }
    throw await failure(last!, 'Box did not answer the request');
  }

  async list(folderId: string): Promise<BoxFile[]> {
    const files: BoxFile[] = [];
    for (let offset = 0; ;) {
      const page = await this.json(`/folders/${id(folderId)}/items?fields=id,type,name,sha1,size&limit=1000&offset=${offset}`);
      const entries = Array.isArray(page.entries) ? page.entries as Record<string, unknown>[] : null;
      if (!entries) throw new ConnectorError('Box sent a folder listing without entries.', 0, page);
      for (const e of entries) {
        if (e.type === 'file') files.push({ id: String(e.id), name: String(e.name), sha1: String(e.sha1 ?? ''), size: Number(e.size ?? 0) });
      }
      offset += entries.length;
      if (!entries.length || offset >= Number(page.total_count ?? 0)) return files;
    }
  }

  async download(file: BoxFile): Promise<Uint8Array<ArrayBuffer>> {
    if (file.size > MAX_DOWNLOAD) throw new ConnectorError(`${file.name} is larger than 20 MB.`, 0);
    const prefix = this.apiPrefix ?? '/2.0';
    const response = await this.connector.request(`${prefix}/files/${id(file.id)}/content`);
    if (response.status >= 300 && response.status < 400) throw new ConnectorError('The gateway sent a redirect instead of the file.', response.status);
    if (!response.ok) throw await failure(response, `Could not download ${file.name}`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (file.sha1 && await sha1(bytes) !== file.sha1) throw new ConnectorError(`${file.name} did not match the checksum Box lists for it.`, 0);
    return bytes;
  }

  /** Safe to repeat: the same name in the same folder becomes a new version, never a second file. */
  async upload(folderId: string, name: string, bytes: Uint8Array<ArrayBuffer>): Promise<BoxFile> {
    const attributes = { name, parent: { id: id(folderId) } };
    let response = await this.send('/files/content', attributes, bytes);
    if (response.status === 409) {
      const body = await response.json().catch(() => null) as { context_info?: { conflicts?: { id?: string } | { id?: string }[] } } | null;
      const conflict = [body?.context_info?.conflicts].flat()[0]?.id;
      if (!conflict) throw new ConnectorError(`${name} already exists and Box did not say where.`, 409, body);
      response = await this.send(`/files/${id(conflict)}/content`, { name }, bytes);
    }
    if (!response.ok) throw await failure(response, `Could not save ${name}`);
    const entry = ((await response.json()) as { entries?: Record<string, unknown>[] }).entries?.[0];
    if (!entry) throw new ConnectorError('Box accepted the upload but returned no file.', 0);
    if (entry.sha1 && entry.sha1 !== await sha1(bytes)) throw new ConnectorError(`${name} arrived in Box damaged.`, 0);
    return { id: String(entry.id), name: String(entry.name), sha1: String(entry.sha1 ?? ''), size: bytes.length };
  }

  private async send(path: string, attributes: object, bytes: Uint8Array<ArrayBuffer>): Promise<Response> {
    const digest = await sha1(bytes);
    // A 404 here means the route does not exist, so nothing was stored and the next one is safe to try.
    const prefixes = this.uploadPrefix === null ? ['/api/2.0', '/2.0', ''] : [this.uploadPrefix];
    let response!: Response;
    for (const prefix of prefixes) {
      const form = new FormData();
      form.append('attributes', JSON.stringify(attributes));
      form.append('file', new Blob([bytes]), 'redline.docx');
      response = await this.connector.request(prefix + path, { method: 'POST', body: form, headers: { 'content-md5': digest } });
      if (response.status !== 404) { this.uploadPrefix = prefix; break; }
    }
    return response;
  }
}

async function failure(response: Response, what: string): Promise<ConnectorError> {
  const body = (await response.text().catch(() => '')).slice(0, 500);
  return new ConnectorError(`${what} (${response.status}).`, response.status, body);
}
