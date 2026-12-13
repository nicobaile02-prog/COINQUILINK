(function (root) {
  const SUPABASE_CDNS = [
    'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.min.js',
    'https://unpkg.com/@supabase/supabase-js@2/dist/umd/supabase.min.js',
    'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.4/dist/umd/supabase.min.js'
  ];

  let sbLoadPromise = null;
  let sbClient = null;

  function loadScript(src, timeoutMs = 9000) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      let done = false;
      const timer = setTimeout(() => {
        if (done) return;
        done = true;
        s.remove();
        reject(new Error('Timeout caricamento ' + src));
      }, timeoutMs);
      s.src = src;
      s.async = true;
      s.onload = () => { if (!done) { done = true; clearTimeout(timer); resolve(); } };
      s.onerror = () => { if (!done) { done = true; clearTimeout(timer); s.remove(); reject(new Error('Impossibile caricare ' + src)); } };
      document.head.appendChild(s);
    });
  }

  function isCloudConfigured() {
    const cfg = root.CQL_CLOUD_CONFIG || {};
    const u = String(cfg.SUPABASE_URL || '').trim();
    const k = String(cfg.SUPABASE_ANON_KEY || '').trim();
    return u.startsWith('https://') && u.includes('.supabase.co') && k.length > 20 && !k.includes('INCOLLA_QUI');
  }

  async function ensureSupabaseClient() {
    if (sbClient) return sbClient;
    if (!isCloudConfigured()) return null;

    if (!root.supabase?.createClient) {
      if (!sbLoadPromise) {
        sbLoadPromise = (async () => {
          for (const url of SUPABASE_CDNS) {
            try {
              await loadScript(url);
              if (root.supabase?.createClient) return root.supabase;
            } catch (_) {}
          }
          sbLoadPromise = null;
          throw new Error('Supabase SDK non raggiungibile');
        })();
      }
      await sbLoadPromise;
    }

    const cfg = root.CQL_CLOUD_CONFIG;
    sbClient = root.supabase.createClient(cfg.SUPABASE_URL.trim(), cfg.SUPABASE_ANON_KEY.trim(), {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false
      },
      realtime: { params: { eventsPerSecond: 20 } }
    });
    return sbClient;
  }

  function getGameInviteUrl(gameType, roomCode) {
    try {
      const u = new URL(window.location.origin + window.location.pathname);
      u.searchParams.set('game', String(gameType || '').toLowerCase());
      u.searchParams.set('room', String(roomCode || '').trim().toUpperCase());
      return u.toString();
    } catch (_) {
      return `?game=${encodeURIComponent(gameType)}&room=${encodeURIComponent(roomCode)}`;
    }
  }

  function showTransport(text) {
    let el = document.getElementById('cql-transport');
    if (!text) return el?.remove();
    if (!el) {
      el = document.body.appendChild(document.createElement('div'));
      el.id = 'cql-transport';
      el.style.cssText = 'position:fixed;left:8px;bottom:calc(8px + env(safe-area-inset-bottom));z-index:99999;padding:5px 9px;border-radius:99px;background:#0f172a;color:#fff;font:600 11px system-ui;pointer-events:none;box-shadow:0 4px 12px rgba(0,0,0,.35)';
    }
    el.textContent = text;
  }

  class SupabaseRoomAdapter {
    constructor(gameType = 'game', opts = {}) {
      this.gameType = gameType;
      this.houseId = opts.houseId || null;
      this.userId = opts.userId || ('u_' + Math.random().toString(36).slice(2, 8));
      this.clientId = this.userId + '_' + Math.random().toString(36).slice(2, 6);
      this.channel = null;
      this.bc = null;
      this.roomCode = null;
      this.isHost = false;
      this.onMessage = null;
      this.sb = null;
      this._presentPeers = new Set();
      this._lastLobbySnapshot = null;
      this._lastStateSnapshot = null;
      this._closing = null;
      this._queue = Promise.resolve();
    }

    async connect(roomCode, isHost, onMessage) {
      try {
        await this._connect(roomCode, isHost, onMessage);
      } catch (e) {
        console.warn('[CQL-ROOM] Supabase connect error:', e.message || e);
        await this.disconnect();
        throw e;
      }
    }

    _openLocalBridge(topic) {
      if (typeof root.BroadcastChannel === 'undefined') return;
      try {
        this.bc = new root.BroadcastChannel(topic);
        this.bc.onmessage = (ev) => {
          const payload = ev.data;
          if (!payload || payload._from === this.clientId) return;
          if (payload._to && payload._to !== this.clientId) return;
          this._handleIncoming(payload.data, payload._from);
        };
      } catch (_) {}
    }

    _handleIncoming(data, fromPeer) {
      if (!data) return;
      if (this.isHost && data.type === 'SYNC_REQ') {
        if (this._lastLobbySnapshot) this.sendTo(fromPeer, this._lastLobbySnapshot);
        else if (this._lastStateSnapshot && this.gameType !== 'uno') this.sendTo(fromPeer, this._lastStateSnapshot);
        return;
      }
      try {
        this.onMessage?.(data, fromPeer);
      } catch (err) {
        console.error('[SupabaseRoomAdapter] onMessage error:', err);
      }
    }

    async _connect(roomCode, isHost, onMessage) {
      await this.disconnect();
      if (this._closing) await this._closing;
      this.roomCode = String(roomCode || '').trim().toUpperCase();
      this.isHost = !!isHost;
      this.onMessage = onMessage;

      const sb = await ensureSupabaseClient();
      if (!sb) throw new Error('Supabase non configurato in core/cloud-config.js');
      this.sb = sb;

      const topic = `cql-room-${this.gameType}-${this.roomCode}`;
      this._openLocalBridge(topic);

      const ch = sb.channel(topic, {
        config: {
          broadcast: { self: false, ack: false },
          presence: { key: this.clientId }
        }
      });

      ch.on('broadcast', { event: 'msg' }, ({ payload }) => {
        if (!payload || payload._from === this.clientId) return;
        if (payload._to && payload._to !== this.clientId) return;
        this._handleIncoming(payload.data, payload._from);
      });

      ch.on('presence', { event: 'leave' }, ({ key }) => {
        if (!key || key === this.clientId) return;
        if (this._presentPeers.has(key)) {
          this._presentPeers.delete(key);
          if (this.isHost) {
            this.onMessage?.({ type: 'PEER_LEFT', peerId: key }, key);
          }
        }
      });

      ch.on('presence', { event: 'join' }, ({ key }) => {
        if (!key || key === this.clientId) return;
        this._presentPeers.add(key);
        if (this.isHost) {
          setTimeout(() => {
            if (this._lastLobbySnapshot) this.sendTo(key, this._lastLobbySnapshot);
            else if (this._lastStateSnapshot && this.gameType !== 'uno') this.sendTo(key, this._lastStateSnapshot);
          }, 220);
        }
      });

      // Assegna subito così un eventuale timeout/errore rimuove sempre il canale
      this.channel = ch;

      await new Promise((resolve, reject) => {
        let settled = false;
        const timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          reject(new Error('Timeout connessione stanza online'));
        }, 9000);
        ch.subscribe(async (status) => {
          if (settled) return;
          if (status === 'SUBSCRIBED') {
            settled = true;
            clearTimeout(timer);
            try { await ch.track({ userId: this.userId, isHost: this.isHost, joinedAt: Date.now() }); } catch (_) {}
            resolve();
          } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
            settled = true;
            clearTimeout(timer);
            reject(new Error('Errore canale Supabase Realtime (' + status + ')'));
          }
        });
      });

      // Persistenza su game_rooms STRICTLY BEST-EFFORT (non blocca MAI il gioco se RLS o schema differiscono)
      if (this.isHost) {
        this._upsertRoomRecord({
          status: 'LOBBY',
          state_json: { _phase: 'LOBBY', players: [{ id: this.userId, isHost: true }] }
        }).catch(() => {});
      } else {
        this._tryHydrateRoom().catch(() => {});
        // Richiedi subito lo stato corrente all'host via Realtime
        setTimeout(() => {
          if (this.channel) this.send({ type: 'SYNC_REQ' });
        }, 180);
      }

      showTransport('🟢 Online Realtime');
      console.log('[CQL-ROOM]', this.isHost ? 'stanza creata' : 'ingresso', this.gameType, this.roomCode);
    }

    _upsertRoomRecord(patch) {
      const code = this.roomCode;
      this._queue = (this._queue || Promise.resolve()).then(() => this._write(code, patch)).catch(() => {});
      return this._queue;
    }

    async _write(code, patch) {
      if (!this.sb || !code) return;
      try {
        const row = {
          room_code: code,
          game_type: this.gameType,
          host_id: this.userId,
          house_id: this.houseId || null,
          status: patch.status || 'PLAYING',
          state_json: patch.state_json || {},
          updated_at: new Date().toISOString()
        };
        let { error } = await this.sb.from('game_rooms').upsert(row, { onConflict: 'room_code' });
        if (error && row.house_id) {
          // Retry senza house_id se FK/UUID fallisce
          row.house_id = null;
          ({ error } = await this.sb.from('game_rooms').upsert(row, { onConflict: 'room_code' }));
        }
        if (error) console.warn('[SupabaseRoomAdapter] game_rooms (non bloccante):', error.message);
      } catch (e) {
        console.warn('[SupabaseRoomAdapter] game_rooms skip:', e.message || e);
      }
    }

    async _tryHydrateRoom() {
      if (!this.sb || !this.roomCode) return;
      try {
        const { data, error } = await this.sb
          .from('game_rooms')
          .select('game_type, status, state_json')
          .eq('room_code', this.roomCode)
          .maybeSingle();
        if (error || !data || !data.state_json) return;
        if (data.game_type && data.game_type !== this.gameType) return;

        if (data.status === 'LOBBY' && Array.isArray(data.state_json.players) && data.state_json.players.length > 0) {
          setTimeout(() => {
            this.onMessage?.({
              type: 'LOBBY_SYNC',
              players: data.state_json.players,
              selectedMap: data.state_json.selectedMap
            }, 'host');
          }, 220);
        } else if (data.status === 'PLAYING' && this.gameType !== 'uno' && Object.keys(data.state_json).length > 0 && !data.state_json._phase) {
          setTimeout(() => {
            this.onMessage?.({ type: 'STATE_SYNC', state: data.state_json, events: [] }, 'host');
          }, 260);
        }
      } catch (_) {}
    }

    send(payload) {
      const env = { _from: this.clientId, data: payload };
      if (this.channel) {
        try {
          this.channel.send({ type: 'broadcast', event: 'msg', payload: env });
        } catch (_) {}
      }
      if (this.bc) {
        try { this.bc.postMessage(env); } catch (_) {}
      }

      if (this.isHost && payload?.type === 'LOBBY_SYNC') {
        this._lastLobbySnapshot = payload;
        this._upsertRoomRecord({
          status: 'LOBBY',
          state_json: {
            _phase: 'LOBBY',
            players: payload.players || [],
            selectedMap: payload.selectedMap || null
          }
        });
      }

      if (this.isHost && payload?.type === 'STATE_SYNC' && payload.state) {
        if (payload.state.status !== 'LOBBY') this._lastLobbySnapshot = null;
        this._lastStateSnapshot = payload;
        this._upsertRoomRecord({
          status: payload.state.status || 'PLAYING',
          state_json: payload.state
        });
      }
    }

    sendTo(peerId, payload) {
      const env = { _from: this.clientId, _to: peerId, data: payload };
      if (this.isHost && this.gameType === 'uno' && payload?.type === 'STATE_SYNC') {
        this._lastLobbySnapshot = null;
        this._upsertRoomRecord({ status: 'PLAYING', state_json: {} });
      }
      if (this.channel) {
        try {
          this.channel.send({ type: 'broadcast', event: 'msg', payload: env });
        } catch (_) {}
      }
      if (this.bc) {
        try { this.bc.postMessage(env); } catch (_) {}
      }
    }

    disconnect() {
      showTransport(null);
      if (this.channel || this.bc) this._closing = this._close();
      return this._closing || Promise.resolve();
    }

    async _close() {
      this._lastLobbySnapshot = null;
      this._lastStateSnapshot = null;
      if (this.bc) {
        try { this.bc.close(); } catch (_) {}
        this.bc = null;
      }
      if (this.channel && this.sb) {
        const ch = this.channel;
        this.channel = null;
        try { await ch.untrack(); } catch (_) {}
        try { await this.sb.removeChannel(ch); } catch (_) {}
      }
      this._presentPeers.clear();
    }
  }

  root.CQLCloudCore = {
    isCloudConfigured,
    ensureSupabaseClient,
    getGameInviteUrl,
    showTransport,
    createRoomAdapter(gameType, opts = {}) {
      if (!isCloudConfigured()) return null;
      return new SupabaseRoomAdapter(gameType, opts);
    }
  };
})(window);
