#!/usr/bin/env node
// Monta a pasta .nuvem/ com só o que o site precisa no ar (Cloudflare Workers).
// Fica de fora: scripts Python, servidor Node, ferramentas, git, node_modules etc.
// Usado por "npm run deploy" e "npm run dev" (veja package.json).

import { cpSync, rmSync, readdirSync, statSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DESTINO = path.join(RAIZ, '.nuvem');

const FORA = new Set(['.git', '.github', '.wrangler', '.nuvem', 'node_modules', 'servidor', 'cloudflare', 'ferramentas',
  'tv90-remote', 'cover.png', 'Dockerfile', 'docker-compose.yml', 'package.json', 'package-lock.json', 'wrangler.jsonc']);
const foraPorNome = (nome) => FORA.has(nome) || nome.startsWith('.') || /\.(py|md|tsv)$/i.test(nome);

rmSync(DESTINO, { recursive: true, force: true });
mkdirSync(DESTINO);
let n = 0;
function copia(rel) {
  for (const nome of readdirSync(path.join(RAIZ, rel))) {
    if (foraPorNome(nome)) continue;
    const r = path.join(rel, nome);
    if (statSync(path.join(RAIZ, r)).isDirectory()) copia(r);
    else { cpSync(path.join(RAIZ, r), path.join(DESTINO, r), { recursive: true }); n++; }
  }
}
copia('');
console.log(`.nuvem/ pronta com ${n} arquivos`);
