// Copies the app (and only the app) into server/public, which the Worker serves as static assets.
import { cpSync, rmSync, mkdirSync, copyFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = `${root}server/public`;
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
cpSync(`${root}public`, out, { recursive: true });
copyFileSync(`${out}/heresy.html`, `${out}/index.html`);
console.log('Staged app into server/public');
