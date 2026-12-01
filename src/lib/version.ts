// The running version, read once from package.json so the Settings page and /health always tell the truth about what is deployed.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
let v = 'unknown';
try { v = String((JSON.parse(readFileSync(join(fileURLToPath(import.meta.url), '..', '..', '..', 'package.json'), 'utf8')) as { version?: string }).version || 'unknown'); } catch { /* not fatal */ }
export const VERSION = v;
