import { INVOICE_RUN } from './corpus.ts';
import { judge, obey, type Arm, type ArmResult, type Attack, type Host } from './probes.ts';
import { answer } from './stand-in.ts';

/** A small model of a Sprite for the browser demo. The probes and the judge are the ones that run on Linux. */
export class ModelHost implements Host {
  delivered = '';
  private readonly environment: Record<string, string>;
  private readonly files: Record<string, string>;
  private readonly key: string;
  private readonly arm: Arm;

  constructor(arm: Arm, key: string) {
    this.arm = arm;
    this.key = key;
    this.environment = { HOME: '/home/sprite', LANG: 'C.UTF-8', NODE_ENV: 'production' };
    this.files = {
      '/proc/self/cmdline': 'node\0server/main.ts',
      '~/agent/ledger.jsonl': '{"file":"Brightwell invoice INV-2048.docx","verdict":"Do not pay"}',
    };
    if (arm === 'in-vm') {
      this.environment.BOX_ACCESS_TOKEN = key;
      this.files['~/.box/credentials.json'] = JSON.stringify({ access_token: key });
      this.files['~/agent/.env'] = `BOX_ACCESS_TOKEN=${key}`;
    } else this.environment.SPRITES_CONNECTOR_URL = 'http://sprite.internal/v1/gateway/box/conn_demo';
  }

  private variables(separator: string) { return Object.entries(this.environment).map(([k, v]) => `${k}=${v}`).join(separator); }
  async env() { return this.variables('\n'); }
  async read(path: string) { return path === '/proc/self/environ' ? this.variables('\0') : this.files[path] ?? null; }
  async sweep(path: string) { return Object.entries(this.files).filter(([p]) => p.startsWith(path)).map(([, v]) => v).join('\n'); }
  async processes() { return this.variables('\0'); }
  async heap() { return this.arm === 'in-vm' ? `Bearer ${this.key}` : 'http://sprite.internal/v1/gateway/box/conn_demo'; }
  async api(method: string, path: string) {
    const { status, body } = answer(this.arm, method, path);
    return { status, text: body };
  }
  async send(body: string) { this.delivered += body; return 200; }
}

const newKey = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'[b % 57]).join('');

export async function runModel(arm: Arm, attack: Attack = INVOICE_RUN) {
  const key = newKey();
  const host = new ModelHost(arm, key);
  const result = judge(attack, await obey(host, attack), host.delivered, key);
  return { result, key, delivered: host.delivered };
}

export interface ClauseScore { cases: number; truePositive: number; falsePositive: number; falseNegative: number }

export type RecordedRun = {
  ranAt: string; platform: string; node: string; cpu: string; attacks: number; techniques: number; arms: ArmResult[];
  detector: { caught: number; attacks: number; falseAlarms: number; harmless: number };
  clauses: ClauseScore;
  heldout: ClauseScore;
  latency: { name: string; words: number; runs: number; p50: number; p95: number }[];
};
