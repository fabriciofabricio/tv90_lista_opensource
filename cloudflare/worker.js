// TV90 na nuvem: Cloudflare Workers (plano gratuito).
//
// Faz o mesmo que o servidor/server.js, num endereço público com HTTPS:
//  - serve o site (arquivos estáticos do repositório, pelo binding ASSETS);
//  - injeta /cast/tv-extra.js no index.html (QR code na tela da TV, estado para o celular);
//  - implementa a "ponte" TV <-> celular do controle remoto, com o mesmo protocolo:
//      POST /ponte/create          -> { t, k, code }   (a TV pede uma sala)
//      GET  /ponte/code?c=1234     -> { t }            (o celular digita o código)
//      GET  /ponte/sala?t=         -> { ok, tv, code }
//      POST /ponte/join            -> { ok, code }
//      POST /ponte/diag            -> registra o diagnóstico (?diag=1) no log do Worker
//      WS   /ponte/ws?t=&k=        -> TV.     Recebe {n}, {cmds:[[cmd,arg]]}, 'pong'. Envia {st}, 'ping'.
//      WS   /ponte/cel?t=          -> celular. Recebe {tv, st, code}. Envia {c, a}.
//
// Cada sala é um Durable Object (TV90Sala) com WebSocket Hibernation: enquanto
// ninguém aperta botão, nada fica rodando nem consumindo a cota gratuita. Um Durable
// Object único (TV90Registro) guarda código -> sala e a última sala de cada IP (uma
// TV que recarrega a página recebe o mesmo código, como no servidor Node).

const ROOM_TTL = 7 * 24 * 3600 * 1000; // sala sem uso some depois de 7 dias
const CMDS = new Set(['power', 'play', 'back', 'menu', 'ok', 'chup', 'chdown', 'next', 'prev', 'volup', 'voldown',
  'mute', 'digit', 'modes', 'info', 'clock', 'shortcut', 'numpad', 'how', 'shortcuts', 'achievements', 'credits', 'tvfs', 'fs']);

const json = (obj, status = 200) => new Response(JSON.stringify(obj), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
});
const hex = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, '0')).join('');
const salaValida = (t) => /^[a-f0-9]{24}$/.test(t || '');
const registro = (env) => env.REGISTRO.get(env.REGISTRO.idFromName('registro'));
const sala = (env, t) => env.SALA.get(env.SALA.idFromName(t));

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const p = url.pathname;

    if (p.startsWith('/ponte/')) return ponte(request, env, url);

    // ---- mesmas rotas especiais do servidor/server.js
    if (p === '/cast' || p === '/cast/' || p === '/cast/index.html') return Response.redirect(new URL('/?sala&tv=1', url), 302);
    if (p === '/cast/relay.php') return json({ erro: 'use a ponte' }, 404); // sem long-poll: o index.html usa a ponte
    if (p === '/cast/versao.json') return json({ v: 0 });
    if (p === '/stats.php') return new Response(null, { status: 204 });
    if (p === '/controle' || p === '/controle/') return Response.redirect(new URL('/qr', url), 302);
    if (p === '/qr' || p === '/qr/') return env.ASSETS.fetch(new Request(new URL('/qr/index.html', url), request));

    if (p === '/' || p === '/index.html') {
      const r = await env.ASSETS.fetch(new Request(new URL('/index.html', url), request));
      if (!r.ok || !(r.headers.get('content-type') || '').includes('text/html')) return r;
      // o index.html do repositório + o script extra do modo TV
      return new HTMLRewriter()
        .on('body', { element(el) { el.append('<script src="/cast/tv-extra.js"></script>', { html: true }); } })
        .transform(r);
    }
    return env.ASSETS.fetch(request);
  }
};

async function ponte(request, env, url) {
  const p = url.pathname;
  const t = url.searchParams.get('t') || '';

  if (p === '/ponte/ws' || p === '/ponte/cel') {
    if (request.headers.get('Upgrade') !== 'websocket') return json({ erro: 'websocket' }, 426);
    if (!salaValida(t)) return new Response('Not Found', { status: 404 });
    return sala(env, t).fetch(request);
  }
  if (p === '/ponte/code' && request.method === 'GET') {
    return registro(env).fetch('https://registro/code?c=' + encodeURIComponent(url.searchParams.get('c') || ''));
  }
  if (p === '/ponte/sala' && request.method === 'GET') {
    if (!salaValida(t)) return json({ erro: 'sala não encontrada' }, 404);
    return sala(env, t).fetch('https://sala/estado');
  }
  if (request.method !== 'POST') return json({ erro: 'método' }, 405);
  let d = {};
  try {
    const corpo = await request.text();
    if (corpo.length > 64 * 1024) return json({ erro: 'grande demais' }, 413);
    d = JSON.parse(corpo || '{}') || {};
  } catch (e) {}

  if (p === '/ponte/create') {
    const ip = request.headers.get('cf-connecting-ip') || 'desconhecido';
    return registro(env).fetch('https://registro/create', { method: 'POST', body: JSON.stringify({ ip }) });
  }
  if (p === '/ponte/join') {
    const tt = String(d.t || '');
    if (!salaValida(tt)) return json({ erro: 'sala não encontrada' }, 404);
    return sala(env, tt).fetch('https://sala/join', { method: 'POST' });
  }
  if (p === '/ponte/diag') {
    console.log('diag ' + (request.headers.get('cf-connecting-ip') || '?') + ': ' + String(d.m || '').slice(0, 1500));
    return json({ ok: 1 });
  }
  return json({ erro: 'rota' }, 404);
}

// ---------------------------------------------------------------- registro
// chaves: "code:1234" -> t · "sala:<t>" -> { code, ip, uso } · "ip:<ip>" -> t
export class TV90Registro {
  constructor(state, env) {
    this.state = state;
    this.env = env;
  }

  async fetch(request) {
    const u = new URL(request.url);
    const st = this.state.storage;

    if (u.pathname === '/code') {
      const code = String(u.searchParams.get('c') || '').replace(/\D/g, '');
      const t = code && await st.get('code:' + code);
      const info = t && await st.get('sala:' + t);
      if (!t || !info || Date.now() - info.uso > ROOM_TTL) return json({ erro: 'código não encontrado' }, 404);
      return json({ t });
    }

    if (u.pathname === '/create') {
      const { ip } = await request.json();
      const agora = Date.now();
      // Uma TV que recarrega a página pede uma sala nova. Se o mesmo IP já tem uma sala
      // sem TV conectada, devolve a mesma: o código não muda e os celulares continuam pareados.
      const anterior = await st.get('ip:' + ip);
      if (anterior) {
        const info = await st.get('sala:' + anterior);
        if (info && agora - info.uso < ROOM_TTL) {
          const r = await sala(this.env, anterior).fetch('https://sala/estado');
          const e = r.ok ? await r.json() : null;
          if (e && e.ok && !e.tv && e.k) {
            info.uso = agora;
            await st.put('sala:' + anterior, info);
            return json({ t: anterior, k: e.k, code: info.code });
          }
        }
      }
      const code = await this.novoCodigo(agora);
      const t = hex(12), k = hex(12);
      await sala(this.env, t).fetch('https://sala/init', { method: 'POST', body: JSON.stringify({ code, k }) });
      await st.put({ ['code:' + code]: t, ['sala:' + t]: { code, ip, uso: agora }, ['ip:' + ip]: t });
      return json({ t, k, code });
    }
    return json({ erro: 'rota' }, 404);
  }

  async novoCodigo(agora) {
    const st = this.state.storage;
    for (let i = 0; i < 200; i++) {
      const c = String(1000 + Math.floor(Math.random() * 9000));
      const t = await st.get('code:' + c);
      if (!t) return c;
      const info = await st.get('sala:' + t);
      if (!info || agora - info.uso > ROOM_TTL) { // código de sala abandonada: libera
        await st.delete(['code:' + c, 'sala:' + t]);
        return c;
      }
    }
    return String(100000 + Math.floor(Math.random() * 900000));
  }
}

// ---------------------------------------------------------------- sala
export class TV90Sala {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    // 'ping' -> 'pong' sem acordar o Durable Object
    try { state.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong')); } catch (e) {}
  }

  tvs() { return this.state.getWebSockets('tv'); }
  cels() { return this.state.getWebSockets('cel'); }
  envia(ws, obj) { try { ws.send(typeof obj === 'string' ? obj : JSON.stringify(obj)); } catch (e) {} }
  paraCels(obj) { const j = JSON.stringify(obj); for (const c of this.cels()) this.envia(c, j); }
  contaParaTv(extra) { const tv = this.tvs()[0]; if (tv) this.envia(tv, Object.assign({ n: this.cels().length }, extra || {})); }
  async usou() { await this.state.storage.put('uso', Date.now()); }

  async fetch(request) {
    const u = new URL(request.url);
    const st = this.state.storage;

    if (u.pathname === '/init') {
      const { code, k } = await request.json();
      await st.put({ code, k, uso: Date.now(), st: null });
      return json({ ok: 1 });
    }
    const d = await st.get(['code', 'k', 'uso', 'st']);
    const code = d.get('code'), k = d.get('k'), uso = d.get('uso') || 0;
    if (!code || Date.now() - uso > ROOM_TTL) return json({ erro: 'sala não encontrada' }, 404);

    if (u.pathname === '/estado') return json({ ok: 1, tv: this.tvs().length > 0, code, k });
    if (u.pathname === '/join') { await this.usou(); return json({ ok: 1, code }); }

    if (u.pathname === '/ponte/ws' || u.pathname === '/ponte/cel') {
      const ehTv = u.pathname === '/ponte/ws';
      if (ehTv && u.searchParams.get('k') !== k) return new Response('Not Found', { status: 404 });
      const [cliente, servidor] = Object.values(new WebSocketPair());
      this.state.acceptWebSocket(servidor, [ehTv ? 'tv' : 'cel']);
      servidor.serializeAttachment({ papel: ehTv ? 'tv' : 'cel', janela: 0, qtd: 0 });
      await this.usou();
      if (ehTv) {
        for (const outra of this.tvs()) if (outra !== servidor) { try { outra.close(4000, 'outra TV assumiu'); } catch (e) {} }
        const n = this.cels().length;
        this.envia(servidor, n ? { n, cmds: [['hello']] } : { n });
        this.paraCels({ tv: true });
      } else {
        this.envia(servidor, { tv: this.tvs().length > 0, code, st: d.get('st') || null });
        this.contaParaTv({ cmds: [['hello']] });
      }
      return new Response(null, { status: 101, webSocket: cliente });
    }
    return json({ erro: 'rota' }, 404);
  }

  async webSocketMessage(ws, raw) {
    const m = typeof raw === 'string' ? raw : new TextDecoder().decode(raw);
    if (m === 'ping') return this.envia(ws, 'pong');
    let j;
    try { j = JSON.parse(m); } catch (e) { return; }
    const a = ws.deserializeAttachment() || {};

    if (a.papel === 'tv') {
      if (j && j.st && typeof j.st === 'object') {
        await this.state.storage.put('st', j.st);
        this.paraCels({ st: j.st });
      }
      return;
    }
    if (!j || !CMDS.has(j.c)) return;
    // limite simples: 30 comandos por segundo por celular
    const agora = Date.now();
    if (agora - (a.janela || 0) > 1000) { a.janela = agora; a.qtd = 0; }
    if (++a.qtd > 30) return;
    ws.serializeAttachment(a);
    const tv = this.tvs()[0];
    if (!tv) return this.envia(ws, { tv: false });
    const arg = j.a === undefined || j.a === null ? undefined : String(j.a).slice(0, 32);
    this.envia(tv, { n: this.cels().length, cmds: [arg === undefined ? [j.c] : [j.c, arg]] });
  }

  async webSocketClose(ws) {
    const a = ws.deserializeAttachment() || {};
    try { ws.close(1000, 'fim'); } catch (e) {}
    await this.usou();
    if (a.papel === 'tv') {
      if (!this.tvs().some((x) => x !== ws)) this.paraCels({ tv: false });
    } else {
      const n = this.cels().filter((x) => x !== ws).length;
      const tv = this.tvs()[0];
      if (tv) this.envia(tv, { n });
    }
  }

  async webSocketError(ws) { await this.webSocketClose(ws); }
}
