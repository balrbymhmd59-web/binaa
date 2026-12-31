// binaa relay — Cloudflare Worker + Durable Object room for shared worlds
// Client: wss://binaa-relay.balrbymhmd59.workers.dev/ws?room=<id>

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/ws') {
      const room = (url.searchParams.get('room') || 'main').slice(0, 40);
      const id = env.ROOMS.idFromName(room);
      return env.ROOMS.get(id).fetch(request);
    }
    if (url.pathname === '/health') {
      return new Response(JSON.stringify({ ok: true }), {
        headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' },
      });
    }
    return new Response('binaa relay', { status: 200 });
  },
};

export class Room {
  constructor(state, env) {
    this.state = state;
    this.sessions = new Map();   // peerId -> WebSocket
    this.names = new Map();      // peerId -> name
    this.edits = new Map();      // world index -> block id (deduped, persisted)
    this.loaded = false;
    this.next = 1;
    this.lastSeen = new Map();
    this.dirty = false;
    this.flushTimer = null;
  }

  async load() {
    if (this.loaded) return;
    this.loaded = true;
    try {
      const stored = await this.state.storage.get('edits');
      if (Array.isArray(stored)) {
        for (const e of stored) this.edits.set(e[0], e[1]);
      }
    } catch (e) { /* fresh room */ }
  }

  persist() {
    this.dirty = true;
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      if (!this.dirty) return;
      this.dirty = false;
      const arr = [];
      for (const [i, b] of this.edits) arr.push([i, b]);
      this.state.storage.put('edits', arr).catch(() => {});
    }, 1500);
  }

  async fetch(request) {
    await this.load();
    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('expected websocket', { status: 400 });
    }
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    server.accept();

    this.prune();
    const id = this.next++;
    this.sessions.set(id, server);
    this.names.set(id, 'لاعب');
    this.lastSeen.set(id, Date.now());

    const edits = [];
    for (const [i, b] of this.edits) edits.push([i, b]);

    server.send(JSON.stringify({
      t: 'hello',
      id,
      peers: [...this.sessions.keys()].filter((k) => k !== id).map((k) => ({ id: k, name: this.names.get(k) })),
      edits,
    }));
    this.broadcast({ t: 'join', id, name: this.names.get(id) }, id);

    server.addEventListener('message', (ev) => {
      this.lastSeen.set(id, Date.now());
      let m;
      try { m = JSON.parse(ev.data); } catch (e) { return; }
      if (m.t === 'e') {                       // world edit
        const i = m.i | 0, b = m.b | 0;
        this.edits.delete(i);                  // keep insertion order fresh
        this.edits.set(i, b);
        if (this.edits.size > 30000) {
          const first = this.edits.keys().next().value;
          this.edits.delete(first);
        }
        this.persist();
        this.broadcast({ t: 'e', i, b }, id);
      } else if (m.t === 'p') {                // position/orientation
        this.broadcast({ t: 'p', id, x: m.x, y: m.y, z: m.z, r: m.r }, id);
      } else if (m.t === 'n') {                // display name
        const name = String(m.name || '').slice(0, 16) || 'لاعب';
        this.names.set(id, name);
        this.broadcast({ t: 'n', id, name }, id);
      }
    });

    const drop = () => {
      this.sessions.delete(id);
      this.names.delete(id);
      this.lastSeen.delete(id);
      this.broadcast({ t: 'left', id }, id);
    };
    server.addEventListener('close', drop);
    server.addEventListener('error', drop);

    return new Response(null, { status: 101, webSocket: client });
  }

  prune() {
    const now = Date.now();
    for (const [id, ws] of [...this.sessions]) {
      if (now - (this.lastSeen.get(id) || 0) > 60000) {
        try { ws.close(); } catch (e) {}
        this.sessions.delete(id);
        this.names.delete(id);
        this.lastSeen.delete(id);
      }
    }
  }

  broadcast(msg, except) {
    this.prune();
    const s = JSON.stringify(msg);
    for (const [id, ws] of this.sessions) {
      if (id === except) continue;
      try { ws.send(s); } catch (e) { /* dead socket */ }
    }
  }
}
