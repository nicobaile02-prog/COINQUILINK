(function (root) {
  const U = (root.UNO3D = root.UNO3D || {});
  const PREFIX = 'cql-uno3d-';
  const PEER_CDNS = [
    'https://cdn.jsdelivr.net/npm/peerjs@1.5.4/dist/peerjs.min.js',
    'https://unpkg.com/peerjs@1.5.4/dist/peerjs.min.js'
  ];

  let peerLoadPromise = null;

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => { s.remove(); reject(new Error('Failed to load ' + src)); };
      document.head.appendChild(s);
    });
  }

  async function ensurePeerJS() {
    if (root.Peer) return root.Peer;
    if (!peerLoadPromise) {
      peerLoadPromise = (async () => {
        for (const url of PEER_CDNS) {
          try { await loadScript(url); if (root.Peer) return root.Peer; } catch (_) {}
        }
        peerLoadPromise = null;
        throw new Error('Multiplayer richiede connessione internet (PeerJS non raggiungibile)');
      })();
    }
    return peerLoadPromise;
  }

  function generateRoomCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
    let out = '';
    for (let i = 0; i < 6; i++) out += chars[Math.floor(Math.random() * chars.length)];
    return out;
  }

  function getShareableLink(code) {
    if (root.CQLCloudCore?.getGameInviteUrl) {
      return root.CQLCloudCore.getGameInviteUrl('uno', code);
    }
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('game', 'uno');
      url.searchParams.set('room', String(code || '').trim().toUpperCase());
      return url.toString();
    } catch (_) {
      return `?game=uno&room=${String(code || '').trim().toUpperCase()}`;
    }
  }

  class UnoNetSync {
    constructor({ onMessage, onStatus, customAdapter = null }) {
      this.onMessage = onMessage;
      this.onStatus = onStatus;
      this.customAdapter = customAdapter;
      this.peer = null;
      this.conns = new Map();
      this.hostConn = null;
      this.isHost = false;
      this.roomCode = null;
    }

    async createRoom(code = generateRoomCode()) {
      this.disconnect();
      this.roomCode = code.toUpperCase();
      this.isHost = true;

      if (this.customAdapter) {
        try {
          await this.customAdapter.connect(this.roomCode, true, (msg, fromPeer) => this.onMessage(msg, fromPeer));
          this.onStatus?.('connected', this.roomCode);
          return this.roomCode;
        } catch (err) {
          console.warn('[UNO] Supabase fallback -> PeerJS:', err?.message || err);
          try { await this.customAdapter.disconnect?.(); } catch (_) {}
          this.customAdapter = null;
          root.CQLCloudCore?.showTransport?.('🟡 Online P2P');
        }
      }

      const PeerCtor = await ensurePeerJS();
      return new Promise((resolve, reject) => {
        this.peer = new PeerCtor(PREFIX + this.roomCode, { debug: 0 });
        this.peer.on('open', () => { this.onStatus?.('connected', this.roomCode); resolve(this.roomCode); });
        this.peer.on('connection', conn => {
          conn.on('open', () => this.conns.set(conn.peer, conn));
          conn.on('data', data => this.onMessage(data, conn.peer));
          conn.on('close', () => {
            this.conns.delete(conn.peer);
            this.onMessage({ type: 'PEER_LEFT', peerId: conn.peer });
          });
        });
        this.peer.on('error', err => {
          this.onStatus?.('error', err.message || 'Errore connessione stanza');
          reject(err);
        });
      });
    }

    async joinRoom(code) {
      this.disconnect();
      this.roomCode = code.trim().toUpperCase();
      this.isHost = false;

      if (this.customAdapter) {
        try {
          await this.customAdapter.connect(this.roomCode, false, (msg, fromPeer) => this.onMessage(msg, fromPeer));
          this.onStatus?.('connected', this.roomCode);
          return this.roomCode;
        } catch (err) {
          console.warn('[UNO] Supabase fallback -> PeerJS:', err?.message || err);
          try { await this.customAdapter.disconnect?.(); } catch (_) {}
          this.customAdapter = null;
          root.CQLCloudCore?.showTransport?.('🟡 Online P2P');
        }
      }

      const PeerCtor = await ensurePeerJS();
      return new Promise((resolve, reject) => {
        this.peer = new PeerCtor(undefined, { debug: 0 });
        this.peer.on('open', () => {
          const conn = this.peer.connect(PREFIX + this.roomCode, { reliable: true });
          this.hostConn = conn;
          conn.on('open', () => { this.onStatus?.('connected', this.roomCode); resolve(this.roomCode); });
          conn.on('data', data => this.onMessage(data, 'host'));
          conn.on('close', () => this.onStatus?.('disconnected', 'Host ha chiuso la stanza'));
          conn.on('error', err => { this.onStatus?.('error', err.message || 'Stanza non trovata'); reject(err); });
        });
        this.peer.on('error', err => { this.onStatus?.('error', err.message || 'Connessione fallita'); reject(err); });
      });
    }

    sendToPeer(peerId, payload) {
      if (this.customAdapter) {
        if (this.customAdapter.sendTo) this.customAdapter.sendTo(peerId, payload);
        else this.customAdapter.send(payload);
        return;
      }
      const conn = this.conns.get(peerId);
      if (conn?.open) conn.send(payload);
    }

    broadcast(payload) {
      if (this.customAdapter) { this.customAdapter.send(payload); return; }
      if (this.isHost) {
        for (const conn of this.conns.values()) { if (conn.open) conn.send(payload); }
      } else if (this.hostConn?.open) {
        this.hostConn.send(payload);
      }
    }

    disconnect() {
      if (this.customAdapter?.disconnect) this.customAdapter.disconnect();
      for (const c of this.conns.values()) { try { c.close(); } catch (_) {} }
      this.conns.clear();
      try { this.hostConn?.close(); } catch (_) {}
      this.hostConn = null;
      try { this.peer?.destroy(); } catch (_) {}
      this.peer = null;
    }
  }

  U.UnoNetSync = UnoNetSync;
  U.getShareableLink = getShareableLink;
})(window);
