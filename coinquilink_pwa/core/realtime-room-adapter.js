(function (root) {
  const SUPABASE_CDNS = [
    'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.min.js',
    'https://unpkg.com/@supabase/supabase-js@2/dist/umd/supabase.min.js'
  ];

  let sbLoadPromise = null;
  let sbClient = null;

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => { s.remove(); reject(new Error('Impossibile caricare ' + src)); };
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
      realtime: { params: { eventsPerSecond: 12 } }
    });
    return sbClient;
  }

  /**
   * Adapter multiplayer online su Supabase Realtime Broadcast + Presence
   * + persistenza snapshot su tabella public.game_rooms per riconnessioni sicure.
   * Compatibile al 100% con l'interfaccia customAdapter di Monopoly, Vita, UNO e Quiz TV.
   */
  class SupabaseRoomAdapter {
    constructor(gameType = 'game', opts = {}) {
      this.gameType = gameType;
      this.houseId = opts.houseId || null;
      this.userId = opts.userId || ('u_' + Math.random().toString(36).slice(2, 8));
      this.clientId = this.userId + '_' + Math.random().toString(36).slice(2, 6);
      this.channel = null;
      this.roomCode = null;
      this.isHost = false;
      this.onMessage = null;
      this.sb = null;
      this._presentPeers = new Set();
    }

    async connect(roomCode, isHost, onMessage) {
      await this.disconnect();
      this.roomCode = String(roomCode || '').trim().toUpperCase();
      this.isHost = !!isHost;
      this.onMessage = onMessage;

      const sb = await ensureSupabaseClient();
      if (!sb) throw new Error('Supabase non configurato in core/cloud-config.js');
      this.sb = sb;

      const topic = `cql-room-${this.gameType}-${this.roomCode}`;
      const ch = sb.channel(topic, {
        config: {
          broadcast: { self: false, ack: false },
          presence: { key: this.clientId }
        }
      });

      ch.on('broadcast', { event: 'msg' }, ({ payload }) => {
        if (!payload || payload._from === this.clientId) return;
        if (payload._to && payload._to !== this.clientId) return;
        try {
          this.onMessage?.(payload.data, payload._from);
        } catch (err) {
          console.error('[SupabaseRoomAdapter] onMessage error:', err);
        }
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
        if (key && key !== this.clientId) this._presentPeers.add(key);
      });

      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Timeout connessione stanza online')), 10000);
        ch.subscribe(async (status) => {
          if (status === 'SUBSCRIBED') {
            clearTimeout(timer);
            try { await ch.track({ userId: this.userId, isHost: this.isHost, joinedAt: Date.now() }); } catch (_) {}
            resolve();
          } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
            clearTimeout(timer);
            reject(new Error('Errore canale Supabase Realtime (' + status + ')'));
          }
        });
      });

      this.channel = ch;

      // Registra o recupera la stanza persistente in game_rooms
      if (this.isHost) {
        this._upsertRoomRecord({ status: 'LOBBY', state_json: {} });
      } else {
        this._tryHydrateRoom();
      }
    }

    async _upsertRoomRecord(patch) {
      if (!this.sb || !this.roomCode) return;
      try {
        const row = {
          room_code: this.roomCode,
          game_type: this.gameType,
          host_id: this.userId,
          house_id: this.houseId || null,
          status: patch.status || 'PLAYING',
          state_json: patch.state_json || {},
          updated_at: new Date().toISOString()
        };
        await this.sb.from('game_rooms').upsert(row, { onConflict: 'room_code' });
      } catch (e) {
        console.warn('[SupabaseRoomAdapter] game_rooms upsert skipped:', e.message || e);
      }
    }

    async _tryHydrateRoom() {
      if (!this.sb || !this.roomCode) return;
      try {
        const { data } = await this.sb
          .from('game_rooms')
          .select('status, state_json')
          .eq('room_code', this.roomCode)
          .maybeSingle();
        if (data && data.status === 'PLAYING' && data.state_json && Object.keys(data.state_json).length > 0) {
          setTimeout(() => {
            this.onMessage?.({ type: 'STATE_SYNC', state: data.state_json, events: [] }, 'host');
          }, 350);
        }
      } catch (_) {}
    }

    send(payload) {
      if (!this.channel) return;
      this.channel.send({
        type: 'broadcast',
        event: 'msg',
        payload: { _from: this.clientId, data: payload }
      });

      if (this.isHost && payload && payload.type === 'STATE_SYNC' && payload.state) {
        this._upsertRoomRecord({
          status: payload.state.status || 'PLAYING',
          state_json: payload.state
        });
      }
    }

    sendTo(peerId, payload) {
      if (!this.channel) return;
      this.channel.send({
        type: 'broadcast',
        event: 'msg',
        payload: { _from: this.clientId, _to: peerId, data: payload }
      });
    }

    async disconnect() {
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
    createRoomAdapter(gameType, opts = {}) {
      if (!isCloudConfigured()) return null;
      return new SupabaseRoomAdapter(gameType, opts);
    }
  };
})(window);
