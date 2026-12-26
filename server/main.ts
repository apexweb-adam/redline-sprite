import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Box } from '../src/connector/box.ts';
import { Connector, discover } from '../src/connector/connector.ts';
import { Agent } from './agent.ts';
import { createApp } from './app.ts';

const env = process.env;
if (env.BOX_ACCESS_TOKEN) {
  console.error('BOX_ACCESS_TOKEN is set. RedlineSprite must never see a Box key. Remove it and use the Sprites connector.');
  process.exit(1);
}

const onSprite = existsSync('/.fly') || existsSync('/.sprite');
const isPublic = env.REDLINE_PUBLIC === '1';
const connector = await discover('box', fetch, env.SPRITES_CONNECTOR_URL);
const { BOX_INBOX_FOLDER: inbox, BOX_REVIEWED_FOLDER: reviewed } = env;
const agent = connector.state === 'connected' && inbox && reviewed && !isPublic
  ? new Agent({ box: new Box(new Connector(connector.baseUrl)), inbox, reviewed, dataDir: env.DATA_DIR ?? fileURLToPath(new URL('../.data', import.meta.url)) })
  : null;

const port = Number(env.PORT ?? 8080);
// Loopback by default. sprite/service.json sets 0.0.0.0, which the Sprite proxy needs.
const host = env.HOST ?? '127.0.0.1';
createApp({ dist: fileURLToPath(new URL('../dist', import.meta.url)), connector, agent, isPublic, onSprite })
  .listen(port, host, () => console.log(`RedlineSprite on http://${host}:${port}, Box connector: ${connector.state}${connector.state === 'connected' ? '' : ` (${connector.help})`}`));

if (agent) {
  const seconds = Math.max(15, Number(env.POLL_SECONDS) || 60);
  const pass = () => agent.tick().then(
    (added) => { for (const e of added) console.log(`${e.name}: ${e.state === 'reviewed' ? `${e.verdict}, ${e.findings} findings` : e.reason}`); },
    (error: unknown) => console.error('Inbox pass failed:', error instanceof Error ? error.message : error),
  );
  void pass();
  setInterval(pass, seconds * 1000);
}
