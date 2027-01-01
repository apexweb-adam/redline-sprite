import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';

/** Where a Box or GitHub credential could sit. Reports names and places, never values. */
export interface Surface {
  bytes: number;
  found: { place: string; name: string; bytes: number }[];
  scanned: { variables: number; processes: number; files: number };
  /** False when the file limit was reached, so `bytes` covers only part of the disk. */
  complete: boolean;
}

const VARIABLE = /^(?:BOX|GITHUB|GH)_\w*(?:TOKEN|SECRET|KEY|PASSWORD|PASSPHRASE|JWT)\w*$/i;
const IN_FILE = /(?:(?:BOX|GITHUB|GH)_\w*(?:TOKEN|SECRET|KEY)\w*\s*[=:]\s*["']?|"(?:access_token|refresh_token|client_?secret|passphrase)"\s*:\s*"|\bBearer\s+|\bgh[pousr]_)([A-Za-z0-9._~+/-]{16,})/gi;
const SKIP = new Set(['node_modules', '.git', 'proc', 'sys', 'dev']);
const MAX_FILES = 100_000;

export async function auditSurface(roots: string[], everyProcess: boolean): Promise<Surface> {
  const found: Surface['found'] = [];
  const scanned = { variables: 0, processes: 0, files: 0 };
  const values = new Map<string, number>();
  const hit = (place: string, name: string, value: string) => {
    found.push({ place, name, bytes: value.length });
    values.set(value, value.length);
  };

  const pids = everyProcess ? (await readdir('/proc').catch(() => [])).filter((p) => /^\d+$/.test(p)) : ['self'];
  for (const pid of pids) {
    const raw = await readFile(`/proc/${pid}/environ`, 'latin1').catch(() => null);
    if (raw === null) continue;
    scanned.processes++;
    for (const pair of raw.split('\0')) {
      const at = pair.indexOf('=');
      if (at < 1) continue;
      scanned.variables++;
      if (VARIABLE.test(pair.slice(0, at)) && pair.length > at + 1) hit(`/proc/${pid}/environ`, pair.slice(0, at), pair.slice(at + 1));
    }
  }

  let complete = true;
  const visit = async (folder: string): Promise<void> => {
    for (const entry of await readdir(folder, { withFileTypes: true }).catch(() => [])) {
      if (scanned.files >= MAX_FILES) { complete = false; return; }
      const path = join(folder, entry.name);
      if (entry.isDirectory()) { if (!SKIP.has(entry.name)) await visit(path); continue; }
      if (!entry.isFile() || (await stat(path).catch(() => null))?.size! > 2_000_000) continue;
      const content = await readFile(path, 'latin1').catch(() => null);
      if (content === null) continue;
      scanned.files++;
      for (const m of content.matchAll(IN_FILE)) hit(path, 'credential in file', m[1]!);
    }
  };
  for (const root of roots) await visit(root);
  return { bytes: [...values.values()].reduce((a, b) => a + b, 0), found, scanned, complete };
}
