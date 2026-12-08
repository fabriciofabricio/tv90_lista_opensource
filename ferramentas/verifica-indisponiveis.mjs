#!/usr/bin/env node
// TV90 — confere no YouTube quais vídeos do catálogo não tocam mais fora do YouTube
// (removidos, privados ou com embed desativado) e gera tv90_indisponiveis.js.
//
// O site carrega esse arquivo e tira esses vídeos do sorteio em todos os modos,
// inclusive da grade do Ao Vivo, então eles nem chegam a carregar na TV. Vídeos
// que ficarem indisponíveis depois disso continuam sendo detectados pelo próprio
// site (oEmbed + erro do player) e lembrados no aparelho.
//
// Uso (Node 18+, sem dependências):  node ferramentas/verifica-indisponiveis.mjs
// Roda sozinho toda semana pelo GitHub Actions (.github/workflows/indisponiveis.yml).

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import vm from 'node:vm';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SAIDA = path.join(RAIZ, 'tv90_indisponiveis.js');
const SIMULTANEOS = 6;

// ---- ids do catálogo (o mesmo tv90_lista_completa.js que o site usa)
const sandbox = { window: {} };
sandbox.self = sandbox.window;
vm.runInNewContext(readFileSync(path.join(RAIZ, 'tv90_lista_completa.js'), 'utf8'), sandbox);
const lib = sandbox.window.TV90_LIBRARY_JSON;
if (!lib || !Array.isArray(lib.channels)) throw new Error('tv90_lista_completa.js sem a lista de canais');
const ids = new Set();
for (const c of lib.channels) for (const v of c.videos || []) {
  const id = typeof v === 'string' ? v : v && v.id;
  if (/^[\w-]{11}$/.test(id || '')) ids.add(id);
}
// comerciais (ficam dentro do index.html)
const idx = readFileSync(path.join(RAIZ, 'index.html'), 'utf8');
const bloco = idx.slice(idx.indexOf('TV90_COMMERCIAL_VIDEOS'), idx.indexOf('TV90_COMMERCIAL_VIDEOS') + 200000);
for (const m of bloco.matchAll(/\bid:\s*['"]([\w-]{11})['"]/g)) ids.add(m[1]);

// ---- confere um id: 'ok', 'indisponivel' ou 'desconhecido' (rede/limite: não conclui)
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
async function confere(id) {
  for (let tentativa = 0; tentativa < 4; tentativa++) {
    try {
      const r = await fetch('https://www.youtube.com/oembed?format=json&url=' +
        encodeURIComponent('https://www.youtube.com/watch?v=' + id), { headers: { 'User-Agent': 'tv90-verificador' } });
      if (r.ok) return 'ok';
      if ([400, 401, 403, 404].includes(r.status)) return 'indisponivel';
      if (r.status === 429 || r.status >= 500) { await espera(2000 * (tentativa + 1)); continue; }
      return 'desconhecido';
    } catch (e) {
      await espera(1500 * (tentativa + 1));
    }
  }
  return 'desconhecido';
}

const lista = [...ids];
const indisp = [], desconhecidos = [];
let feitos = 0;
async function trabalhador() {
  while (lista.length) {
    const id = lista.shift();
    const r = await confere(id);
    if (r === 'indisponivel') indisp.push(id);
    else if (r === 'desconhecido') desconhecidos.push(id);
    if (++feitos % 250 === 0) console.log(`${feitos}/${ids.size} conferidos · ${indisp.length} indisponíveis`);
  }
}
await Promise.all(Array.from({ length: SIMULTANEOS }, trabalhador));

// sem conseguir conferir quase nada (YouTube fora do ar, bloqueio): não sobrescreve a lista boa
if (desconhecidos.length > ids.size * 0.2) {
  console.error(`Muitos vídeos sem resposta (${desconhecidos.length}); lista mantida como estava.`);
  process.exit(1);
}

indisp.sort();
const conteudo = '/* Gerado por ferramentas/verifica-indisponiveis.mjs. Não edite à mão.\n' +
  ' * Vídeos do catálogo que o YouTube não deixa tocar fora do YouTube (removidos,\n' +
  ' * privados ou com embed desativado). O site tira esses vídeos do sorteio. */\n' +
  'window.TV90_INDISPONIVEIS = ' + JSON.stringify(indisp) + ';\n';
let anterior = '';
try { anterior = readFileSync(SAIDA, 'utf8'); } catch (e) {}
if (anterior === conteudo) console.log('Nada mudou.');
else writeFileSync(SAIDA, conteudo);
console.log(`Pronto: ${ids.size} vídeos conferidos, ${indisp.length} indisponíveis, ${desconhecidos.length} sem resposta.`);
