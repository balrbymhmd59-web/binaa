// net.js — shared world + players over a WebSocket relay (Cloudflare Worker + Durable Object)
// Leave SERVER_URL empty to play offline. Set it to wss://<worker-host>/ws when the relay is deployed.

export const SERVER_URL = 'wss://binaa-relay.balrbymhmd59.workers.dev/ws';
export const ROOM = 'binaa-main';
export const WORLD_SEED = 20261231;   // every player generates the same terrain

export class Net {
  constructor(opts) {
    this.url = opts.url;
    this.room = opts.room || ROOM;
    this.onEdit = opts.onEdit || (() => {});
    this.onPeer = opts.onPeer || (() => {});
    this.onPeers = opts.onPeers || (() => {});
    this.onStatus = opts.onStatus || (() => {});
    this.peers = new Map();
    this.id = null;
    this.ws = null;
    this.tries = 0;
    this.ready = false;
    this.rx = {};
  }

  get enabled() { return !!this.url; }

  connect(name) {
    if (!this.enabled) return;
    this.name = name || 'لاعب';
    const url = this.url + '?room=' + encodeURIComponent(this.room);
    let ws;
    try { ws = new WebSocket(url); } catch (e) { this.onStatus('offline'); return; }
    this.ws = ws;
    this.onStatus('connecting');

    ws.onopen = () => {
      this.tries = 0;
      this.onStatus('online');
      this.send({ t: 'n', name: this.name });
    };
    ws.onclose = () => {
      this.ready = false;
      this.onStatus('offline');
      this.peers.clear();
      this.onPeers(this.peers);
      const wait = Math.min(15000, 800 * Math.pow(2, Math.min(4, this.tries++)));
      setTimeout(() => this.connect(this.name), wait);
    };
    ws.onerror = () => { try { ws.close(); } catch (e) {} };
    ws.onmessage = (ev) => {
      let m;
      try { m = JSON.parse(ev.data); } catch (e) { return; }
      this.rx[m.t] = (this.rx[m.t] || 0) + 1;
      if (m.t === 'hello') {
        this.id = m.id;
        this.ready = true;
        this.send({ t: 'n', name: this.name || 'لاعب' });
        for (const e of (m.edits || [])) this.onEdit(e[0], e[1], true);
        this.peers.clear();
        for (const p of (m.peers || [])) this.peers.set(p.id, { name: p.name, x: 0, y: -999, z: 0, r: 0 });
        this.onPeers(this.peers);
      } else if (m.t === 'e') {
        this.onEdit(m.i, m.b, true);
      } else if (m.t === 'p') {
        const p = this.peers.get(m.id) || { name: 'لاعب' };
        p.x = m.x; p.y = m.y; p.z = m.z; p.r = m.r; p.seen = Date.now();
        this.peers.set(m.id, p);
        this.onPeers(this.peers);
      } else if (m.t === 'n') {
        const p = this.peers.get(m.id) || { x: 0, y: -999, z: 0, r: 0 };
        p.name = m.name;
        this.peers.set(m.id, p);
        this.onPeers(this.peers);
      } else if (m.t === 'join') {
        if (!this.peers.has(m.id)) this.peers.set(m.id, { name: m.name, x: 0, y: -999, z: 0, r: 0 });
        this.onPeers(this.peers);
      } else if (m.t === 'left') {
        this.peers.delete(m.id);
        this.onPeers(this.peers);
      }
    };
  }

  send(obj) {
    if (!this.ws || this.ws.readyState !== 1) return;
    try { this.ws.send(JSON.stringify(obj)); } catch (e) {}
  }

  setName(name) {
    this.name = name;
    this.send({ t: 'n', name });
  }

  sendEdit(i, b) { this.send({ t: 'e', i, b }); }

  sendPos(x, y, z, yaw) { this.send({ t: 'p', x: +x.toFixed(2), y: +y.toFixed(2), z: +z.toFixed(2), r: +yaw.toFixed(2) }); }
}
