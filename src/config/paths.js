import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** Absolute path to the static frontend served by Express. */
export const publicDir = path.join(__dirname, '..', '..', 'public');
