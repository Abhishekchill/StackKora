// The server: reads its settings, starts the database, the queue and the webhook receiver.
import { buildApp } from './app.ts';
import { loadAppKey } from './appKey.ts';
import { loadConfig } from './config.ts';
import { createDb, createPool, migrate } from './db.ts';
import { startQueue } from './queue.ts';

let config;
try {
  config = loadConfig(process.env);
} catch (error) {
  // The message names the settings that are wrong, never their values.
  console.error(`stackkora server cannot start: ${(error as Error).message}`);
  process.exit(1);
}

try {
  // Checked before anything else starts: a missing, unreadable or world-readable key stops the server.
  // Step 4 hands the key to the GitHub App authentication (`GitHubAppAuth`).
  loadAppKey(config.appKeyPath);
} catch (error) {
  console.error(`stackkora server cannot start: ${(error as Error).message}`);
  process.exit(1);
}

const db = createDb(createPool(config.databaseUrl));
await migrate(db);
const boss = await startQueue(config.databaseUrl);
const app = buildApp({ secret: config.webhookSecret, db, boss });
await app.listen({ port: config.port, host: '0.0.0.0' });

const stop = async () => {
  await app.close();
  await boss.stop();
  await db.destroy();
  process.exit(0);
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
