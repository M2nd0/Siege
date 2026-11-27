// wrangler requires the static assets directory to exist; create it when the client
// has not been built yet so `wrangler dev` can start (API routes still work).
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const dist = resolve(dirname(fileURLToPath(import.meta.url)), '../../client/dist');
if (!existsSync(dist)) {
  mkdirSync(dist, { recursive: true });
  writeFileSync(
    resolve(dist, 'index.html'),
    '<!doctype html><title>SIEGE</title><p>Client not built. Run <code>pnpm build</code>.</p>',
  );
}
