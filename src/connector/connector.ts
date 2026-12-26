/**
 * A thin client for the Sprites connector gateway. The gateway lives outside the VM, recognises the
 * calling Sprite and attaches the stored credential, so nothing in here ever holds one.
 * https://docs.fly.io/sprites/sprites-2/connectors
 */
export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export const GATEWAY_LIST = 'http://sprite.internal/v1/gateway/list';

export type Discovery =
  | { state: 'connected'; provider: string; baseUrl: string }
  | { state: 'restricted' | 'available' | 'none' | 'unreachable'; provider: string; help: string };

export class ConnectorError extends Error {
  status: number;
  body: unknown;
  constructor(message: string, status: number, body: unknown = null) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

interface Listed { provider?: unknown; gateway_base_url?: unknown; access_reason?: unknown; setup_url?: unknown }
const listed = (value: unknown): Listed[] => (Array.isArray(value) ? value.filter((v) => v && typeof v === 'object') : []);
const text = (value: unknown, fallback: string) => (typeof value === 'string' && value ? value : fallback);

/** Works for any provider in the Sprites catalogue, not only Box. */
export async function discover(provider: string, fetcher: Fetch = fetch, override?: string): Promise<Discovery> {
  if (override) return { state: 'connected', provider, baseUrl: override.replace(/\/+$/, '') };
  let body: Record<string, unknown>;
  try {
    const response = await fetcher(`${GATEWAY_LIST}?provider=${encodeURIComponent(provider)}`, { signal: AbortSignal.timeout(4000) });
    if (!response.ok) return { state: 'unreachable', provider, help: `The gateway answered ${response.status}.` };
    body = await response.json() as Record<string, unknown>;
  } catch {
    return { state: 'unreachable', provider, help: 'No Sprites gateway here. This only works inside a Sprite.' };
  }
  const is = (entry: Listed) => entry.provider === provider;
  const live = listed(body.connections).find((c) => is(c) && typeof c.gateway_base_url === 'string');
  if (live) return { state: 'connected', provider, baseUrl: String(live.gateway_base_url).replace(/\/+$/, '') };
  const denied = listed(body.restricted).find(is);
  if (denied) return { state: 'restricted', provider, help: text(denied.access_reason, 'The connector policy does not include this Sprite.') };
  const possible = listed(body.available).find(is);
  if (possible) return { state: 'available', provider, help: text(possible.setup_url, 'Add the connector in the Fly.io dashboard.') };
  return { state: 'none', provider, help: `No ${provider} connector is visible to this Sprite.` };
}

export class Connector {
  readonly baseUrl: string;
  private readonly fetcher: Fetch;

  constructor(baseUrl: string, fetcher: Fetch = fetch) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.fetcher = fetcher;
  }

  async request(path: string, init: RequestInit = {}): Promise<Response> {
    // Dot segments or a double slash could steer a request to another connector on the same gateway.
    let decoded = path;
    try { decoded = decodeURIComponent(path); } catch { /* A stray % is refused below. */ decoded = '..'; }
    if (!path.startsWith('/') || /\/\/|(?:^|\/)\.{1,2}(?:[/?#]|$)|\\/.test(decoded)) throw new ConnectorError('Refused an unsafe connector path.', 0);
    const headers = new Headers(init.headers);
    if (headers.has('authorization')) throw new ConnectorError('A connector call must not carry a credential.', 0);
    return this.fetcher(this.baseUrl + path, {
      ...init, headers,
      // Following a redirect would mean leaving the gateway for a signed download host.
      redirect: 'manual',
      signal: init.signal ?? AbortSignal.timeout(30_000),
    });
  }
}
