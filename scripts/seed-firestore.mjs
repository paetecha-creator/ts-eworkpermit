/**
 * Seed Firebase Cloud Firestore from lib/initial-seed.json (exported Google Sheet data).
 *
 * Usage:
 *   npm run seed         (seeds only if Firestore has not been initialized yet)
 *   npm run seed:force   (overwrites all collections with lib/initial-seed.json)
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

// Load .env if present
const envPath = path.resolve(process.cwd(), '.env');
if (fs.existsSync(envPath)) {
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = val;
  }
}

const force = process.argv.includes('--force');
const { seedDatabaseFromSnapshot } = require('../lib/db');

seedDatabaseFromSnapshot(force)
  .then(res => {
    console.log('Seed result:', JSON.stringify(res, null, 2));
    process.exit(0);
  })
  .catch(err => {
    console.error('Seed failed:', err);
    process.exit(1);
  });
