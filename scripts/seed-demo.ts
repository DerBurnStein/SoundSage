// Seeds (or tops up) the public demo account from the built-in catalogue.
//
//   npx tsx scripts/seed-demo.ts            # seed if empty, otherwise top up
//   npx tsx scripts/seed-demo.ts --reset    # regenerate the whole window
//
// Uses DATABASE_URL / REDIS_URL from the environment (.env.local by
// default). In production the 15-minute sync cron does this on its own;
// the script is for local development and one-off resets.

import { loadEnvConfig } from '@next/env';
loadEnvConfig(process.cwd());

async function main() {
  const { ensureDemo } = await import('../lib/demo');
  const started = Date.now();
  const result = await ensureDemo({ reset: process.argv.includes('--reset') });
  console.log(`[seed-demo] ${result.action}: +${result.inserted} plays, -${result.pruned} pruned in ${Date.now() - started}ms`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    const { db } = await import('../lib/db');
    const { redis } = await import('../lib/redis');
    await db.$disconnect();
    redis.disconnect();
  });
