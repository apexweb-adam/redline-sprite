import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Box } from '../src/connector/box.ts';
import { Connector, discover } from '../src/connector/connector.ts';
import { GitHubStore } from '../src/connector/github.ts';
import { Agent } from './agent.ts';
import { createApp } from './app.ts';

const env = process.env;
if (env.BOX_ACCESS_TOKEN) {
  console.error('BOX_ACCESS_TOKEN is set. RedlineSprite must never see a Box key. Remove it and use the Sprites connector.');
  process.exit(1);
}
if (env.GITHUB_TOKEN || env.GH_TOKEN) {
  console.error('GITHUB_TOKEN/GH_TOKEN is set. RedlineSprite must never see a GitHub key. Remove it and use the Sprites connector.');
  process.exit(1);
}

const onSprite = existsSync('/.fly');
const isPublic = env.REDLINE_PUBLIC === '1';
const dataDir = env.DATA_DIR ?? fileURLToPath(new URL('../.data', import.meta.url));

const boxConn = await discover('box', fetch, env.SPRITES_CONNECTOR_URL);
const ghConn = boxConn.state === 'connected' ? null : await discover('github', fetch, env.SPRITES_GITHUB_CONNECTOR_URL);
const connector = boxConn.state === 'connected' ? boxConn : (ghConn?.state === 'connected' ? ghConn : boxConn);

const { BOX_INBOX_FOLDER: inbox, BOX_REVIEWED_FOLDER: reviewed } = env;
const { GITHUB_REPO: ghRepo, GITHUB_INBOX_PATH: ghInbox, GITHUB_REVIEWED_PATH: ghReviewed, GITHUB_BRANCH: ghBranch } = env;

let agent: Agent | null = null;
if (!isPublic) {
  if (connector.state === 'connected' && connector.provider === 'box' && inbox && reviewed) {
    agent = new Agent({ box: new Box(new Connector(connector.baseUrl)), inbox, reviewed, dataDir });
  } else if (connector.state === 'connected' && connector.provider === 'github' && ghRepo && ghInbox && ghReviewed) {
    agent = new Agent({ box: new GitHubStore(new Connector(connector.baseUrl), ghRepo, ghBranch || 'main'), inbox: ghInbox, reviewed: ghReviewed, dataDir });
  }
}

const port = Number(env.PORT ?? 8080);
// Loopback by default. scripts/deploy-sprite.sh sets 0.0.0.0, which the Sprite proxy needs.
const host = env.HOST ?? '127.0.0.1';
createApp({ dist: fileURLToPath(new URL('../dist', import.meta.url)), connector, agent, isPublic, onSprite })
  .listen(port, host, () => console.log(`RedlineSprite on http://${host}:${port}, ${connector.provider} connector: ${connector.state}${connector.state === 'connected' ? '' : ` (${connector.help})`}`));

if (agent) {
  const seconds = Math.max(15, Number(env.POLL_SECONDS) || 60);
  const pass = () => agent.tick().then(
    (added) => { for (const e of added) console.log(`${e.name}: ${e.state === 'reviewed' ? `${e.verdict}, ${e.findings} findings` : e.reason}`); },
    (error: unknown) => console.error('Inbox pass failed:', error instanceof Error ? error.message : error),
  );
  void pass();
  setInterval(pass, seconds * 1000);
}
