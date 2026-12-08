/** TV90 remote bridge — Cloudflare Workers + Durable Objects (WebSocket Hibernation). */
const ROOM_TTL = 7 * 24 * 60 * 60 * 1000;
const COMMANDS = new Set(['power','play','back','menu','ok','chup','chdown','next','prev','volup','voldown','mute','digit','modes','info','clock','shortcut','numpad','how','shortcuts','achievements','credits','tvfs','fs']);

function json(data, status = 200, origin = '*') {
  return new Response(JSON.stringify(data), { status, headers: cors(origin, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }) });
}
function cors(origin, extra = {}) {
  return { ...extra, 'access-control-allow-origin': origin || '*', 'access-control-allow-methods': 'GET,POST,OPTIONS', 'access-control-allow-headers': 'Content-Type', 'access-control-max-age': '86400', 'vary': 'Origin' };
}
function randomHex(bytes = 12) { const b = new Uint8Array(bytes); crypto.getRandomValues(b); return [...b].map(x => x.toString(16).padStart(2,'0')).join(''); }
function randomCode() { return String(1000 + Math.floor(Math.random() * 9000)); }
function getOrigin(req) { return req.headers.get('origin') || '*'; }

export default {
  async fetch(request, env) {
    const url = new URL(request.url), origin = getOrigin(request);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(origin) });
    if (!url.pathname.startsWith('/ponte/')) return json({ error: 'not found' }, 404, origin);

    if (url.pathname === '/ponte/create' && request.method === 'POST') {
      const registry = env.TV90_REGISTRY.get(env.TV90_REGISTRY.idFromName('global'));
      const r = await registry.fetch('https://registry/create', { method: 'POST', headers: { 'x-client-ip': request.headers.get('cf-connecting-ip') || 'unknown' } });
      return new Response(await r.text(), { status: r.status, headers: cors(origin, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }) });
    }
    if (url.pathname === '/ponte/code' && request.method === 'GET') {
      const registry = env.TV90_REGISTRY.get(env.TV90_REGISTRY.idFromName('global'));
      const r = await registry.fetch('https://registry/code?c=' + encodeURIComponent(url.searchParams.get('c') || ''));
      return new Response(await r.text(), { status: r.status, headers: cors(origin, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }) });
    }

    const t = url.searchParams.get('t') || '';
    if (!/^[a-f0-9]{24}$/.test(t)) return json({ erro: 'sala não encontrada' }, 404, origin);
    const room = env.TV90_ROOMS.get(env.TV90_ROOMS.idFromName(t));
    const target = new URL(request.url); target.pathname = url.pathname.slice('/ponte'.length) || '/';
    const r = await room.fetch(new Request(target, request));
    const headers = new Headers(r.headers);
    for (const [k,v] of Object.entries(cors(origin))) headers.set(k,v);
    if (r.status === 101) return r;
    return new Response(r.body, { status: r.status, headers });
  }
};

export class TV90Registry {
  constructor(state, env) { this.state = state; this.env = env; }
  async fetch(request) {
    const u = new URL(request.url);
    if (u.pathname === '/create' && request.method === 'POST') {
      const ip = request.headers.get('x-client-ip') || 'unknown';
      const previous = await this.state.storage.get('device:' + ip);
      if (previous && previous.t && Date.now() - previous.used < ROOM_TTL) {
        const old = await this.state.storage.get('room:' + previous.t);
        if (old && Date.now() - old.used < ROOM_TTL) {
          const oldRoom = this.env.TV90_ROOMS.get(this.env.TV90_ROOMS.idFromName(previous.t));
          const status = await oldRoom.fetch('https://room/sala');
          const statusData = await status.json().catch(() => ({}));
          if (statusData.ok && !statusData.tv) {
            old.used = Date.now();
            previous.used = old.used;
            await this.state.storage.put({ ['room:' + previous.t]: old, ['device:' + ip]: previous });
            return json({ t: previous.t, k: old.k, code: old.code });
          }
        }
      }
      let code, t, k;
      for (let tries = 0; tries < 100; tries++) {
        code = randomCode();
        const occupied = await this.state.storage.get('code:' + code);
        if (!occupied) break;
        const stale = await this.state.storage.get('room:' + occupied);
        if (!stale || Date.now() - (stale.used || 0) > ROOM_TTL) {
          await this.state.storage.delete('code:' + code);
          break;
        }
        code = null;
      }
      if (!code) return json({ erro: 'não foi possível gerar código' }, 503);
      t = randomHex(12); k = randomHex(12);
      const now = Date.now();
      await this.state.storage.put({ ['code:' + code]: t, ['room:' + t]: { code, k, created: now, used: now }, ['device:' + ip]: { t, used: now } });
      const room = this.env.TV90_ROOMS.get(this.env.TV90_ROOMS.idFromName(t));
      await room.fetch('https://room/init', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, k }) });
      return json({ t, k, code });
    }
    if (u.pathname === '/code') {
      const code = String(u.searchParams.get('c') || '').replace(/\D/g, '');
      const t = await this.state.storage.get('code:' + code);
      return t ? json({ t }) : json({ erro: 'código não encontrado' }, 404);
    }
    return json({ erro: 'rota' }, 404);
  }
}

export class TV90Room {
  constructor(state, env) { this.state = state; this.env = env; }
  async fetch(request) {
    const u = new URL(request.url), path = u.pathname;
    if (path === '/init' && request.method === 'POST') {
      const data = await request.json();
      await this.state.storage.put({ code: data.code, k: data.k, used: Date.now(), tvState: null });
      return json({ ok: 1 });
    }
    const data = await this.state.storage.get(['code','k','used','tvState']);
    if (!data.code || Date.now() - (data.used || 0) > ROOM_TTL) return json({ erro: 'sala não encontrada' }, 404);
    if (path === '/join' && request.method === 'POST') {
      await this.state.storage.put('used', Date.now());
      return json({ ok: 1, code: data.code });
    }
    if (path === '/sala' && request.method === 'GET') return json({ ok: 1, tv: this.state.getWebSockets('tv').length > 0, code: data.code });
    if (path === '/ws' || path === '/cel') {
      if (request.headers.get('Upgrade') !== 'websocket') return json({ erro: 'websocket required' }, 426);
      const role = path === '/ws' ? 'tv' : 'cell';
      if (role === 'tv' && u.searchParams.get('k') !== data.k) return json({ erro: 'não autorizado' }, 403);
      const pair = new WebSocketPair(), client = pair[0], server = pair[1];
      this.state.acceptWebSocket(server, [role]);
      server.serializeAttachment({ role });
      await this.state.storage.put('used', Date.now());
      if (role === 'tv') {
        for (const ws of this.state.getWebSockets('tv')) if (ws !== server) { try { ws.close(4000, 'outra TV assumiu'); } catch {} }
        this.broadcastCells({ tv: true });
        if (this.state.getWebSockets('cell').length) this.send(server, { n: this.state.getWebSockets('cell').length, cmds: [['hello']] });
      } else {
        this.send(server, { tv: this.state.getWebSockets('tv').length > 0, code: data.code, st: data.tvState || null });
        const tv = this.state.getWebSockets('tv')[0]; if (tv) this.send(tv, { n: this.state.getWebSockets('cell').length, cmds: [['hello']] });
      }
      return new Response(null, { status: 101, webSocket: client });
    }
    return json({ erro: 'rota' }, 404);
  }
  send(ws, value) { try { ws.send(typeof value === 'string' ? value : JSON.stringify(value)); } catch {} }
  broadcastCells(value) { for (const ws of this.state.getWebSockets('cell')) this.send(ws, value); }
  async webSocketMessage(ws, message) {
    const role = (ws.deserializeAttachment() || {}).role;
    const raw = typeof message === 'string' ? message : new TextDecoder().decode(message);
    if (raw === 'ping') { this.send(ws, 'pong'); return; }
    let m; try { m = JSON.parse(raw); } catch { return; }
    await this.state.storage.put('used', Date.now());
    if (role === 'tv') {
      if (m && m.st && typeof m.st === 'object') {
        await this.state.storage.put('tvState', m.st);
        this.broadcastCells({ st: m.st });
      }
      return;
    }
    if (!m || !COMMANDS.has(m.c)) return;
    const attachment = ws.deserializeAttachment() || { role: 'cell' };
    const now = Date.now();
    if (!attachment.rateAt || now - attachment.rateAt >= 1000) { attachment.rateAt = now; attachment.rateCount = 0; }
    if (++attachment.rateCount > 30) return;
    ws.serializeAttachment(attachment);
    const tv = this.state.getWebSockets('tv')[0];
    if (!tv) { this.send(ws, { tv: false }); return; }
    const cells = this.state.getWebSockets('cell').length;
    const arg = m.a == null ? undefined : String(m.a).slice(0, 32);
    this.send(tv, { n: cells, cmds: [arg === undefined ? [m.c] : [m.c, arg]] });
  }
  async webSocketClose(ws) {
    const role = (ws.deserializeAttachment() || {}).role;
    if (role === 'tv') this.broadcastCells({ tv: false });
    else {
      const tv = this.state.getWebSockets('tv')[0];
      if (tv) this.send(tv, { n: this.state.getWebSockets('cell').length });
    }
  }
  async webSocketError(ws) { await this.webSocketClose(ws); }
}
