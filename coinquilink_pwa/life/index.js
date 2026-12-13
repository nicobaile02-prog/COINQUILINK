(function (root) {
  const GL = (root.GL3D = root.GL3D || {});
  const {
    CAR_TYPES, normalizeCarToken, normalizeMapId, LifeEngine, chooseLifeAIAction,
    LifeScene3D, LifeNetSync, LifeUI
  } = GL;

  class LifeController {
    constructor(opts = {}) {
      this.localId = opts.userId || ('p_' + Math.random().toString(36).slice(2, 8));
      this.onSfx = opts.onSfx || null;
      this.busy = false;
      this.aiTimer = null;

      this.lobby = {
        myName: opts.userName || 'Giocatore',
        myToken: normalizeCarToken(opts.token),
        selectedMap: normalizeMapId(opts.mapId),
        vsAI: false,
        aiCount: 2,
        roomCode: null,
        pendingJoinCode: opts.roomCode || '',
        isHost: true,
        players: [],
        sceneLoading: true,
        error: ''
      };

      this.root = document.createElement('div');
      this.root.id = 'gl-root';
      if (opts.colorblind) this.root.classList.add('cb');
      document.body.appendChild(this.root);

      this.engine = new LifeEngine();
      this.ui = new LifeUI(this.root, {
        onClose: () => this.destroy(),
        onResetCamera: () => this.scene.focusOverview(),
        onRefresh: () => this.render(),
        onPickMap: (m) => this.pickMap(m),
        onPickToken: (t) => this.updateProfile({ token: t }),
        onSetName: (n, silent = false) => this.updateProfile({ name: n }, silent),
        onToggleAI: () => { this.lobby.vsAI = !this.lobby.vsAI; this.lobby.error = ''; this.render(); },
        onSetAICount: (c) => { this.lobby.aiCount = c; this.render(); },
        onCreateRoom: () => this.createRoom(),
        onJoinRoom: (code) => this.joinRoom(code),
        onStartMatch: () => this.startMatch(),
        onAction: (action) => this.submitAction({ ...action, playerId: this.localId })
      });

      this.scene = new LifeScene3D(this.ui.canvasEl);
      this.scene.currentMapId = this.lobby.selectedMap;
      this.net = new LifeNetSync({
        customAdapter: opts.customAdapter || null,
        onMessage: (msg, fromPeer) => this.handleNetMessage(msg, fromPeer),
        onStatus: (st, info) => {
          if (st === 'error') { this.lobby.error = info; this.render(); }
          if (st === 'disconnected') this.ui.showToast(info);
        }
      });

      this.render();
      this.scene.init()
        .then(() => { this.lobby.sceneLoading = false; this.scene.setMapTheme?.(this.lobby.selectedMap); this.render(); })
        .catch(err => {
          this.lobby.sceneLoading = false;
          this.lobby.error = err.message || 'Errore inizializzazione WebGL 3D';
          this.render();
        });

      if (opts.roomCode) this.joinRoom(opts.roomCode);
    }

    pickMap(mapId) {
      if (!this.lobby.vsAI && !this.lobby.isHost) return;
      this.lobby.selectedMap = normalizeMapId(mapId);
      this.scene.setMapTheme?.(this.lobby.selectedMap);
      if (!this.lobby.vsAI && this.lobby.isHost) {
        this.net.broadcast({ type: 'LOBBY_SYNC', players: this.lobby.players, selectedMap: this.lobby.selectedMap });
      }
      this.render();
    }

    updateProfile({ name, token }, silent = false) {
      if (name) this.lobby.myName = name;
      if (token) this.lobby.myToken = normalizeCarToken(token);
      const me = this.lobby.players.find(p => p.id === this.localId);
      if (me) {
        me.name = this.lobby.myName;
        me.token = this.lobby.myToken;
        if (this.lobby.isHost) this.net.broadcast({ type: 'LOBBY_SYNC', players: this.lobby.players, selectedMap: this.lobby.selectedMap });
        else this.net.broadcast({ type: 'JOIN_HELLO', player: me });
      }
      if (!silent) this.render();
    }

    async createRoom() {
      this.lobby.error = '';
      this.ui.showToast('Creazione stanza…');
      try {
        this.lobby.vsAI = false;
        const code = await this.net.createRoom();
        this.lobby.roomCode = code;
        this.lobby.isHost = true;
        this.lobby.players = [{ id: this.localId, name: this.lobby.myName, token: this.lobby.myToken, isHost: true }];
        this.net.broadcast({ type: 'LOBBY_SYNC', players: this.lobby.players, selectedMap: this.lobby.selectedMap });
        this.render();
      } catch (e) {
        this.lobby.error = e.message || 'Impossibile creare la stanza';
        this.render();
      }
    }

    async joinRoom(code) {
      if (!code || code.trim().length < 4) { this.lobby.error = 'Inserisci un codice valido'; this.render(); return; }
      this.lobby.error = '';
      this.ui.showToast('Connessione alla stanza…');
      try {
        const clean = await this.net.joinRoom(code);
        this.lobby.roomCode = clean;
        this.lobby.isHost = false;
        this.lobby.vsAI = false;
        const helloPayload = {
          type: 'JOIN_HELLO',
          player: { id: this.localId, name: this.lobby.myName, token: this.lobby.myToken, isHost: false }
        };
        this.net.broadcast(helloPayload);
        let tries = 0;
        const retryHello = () => {
          tries++;
          if (tries > 8 || this.lobby.isHost || this.lobby.roomCode !== clean || this.lobby.players.some(p => p.id === this.localId)) return;
          this.net.broadcast(helloPayload);
          setTimeout(retryHello, 1000);
        };
        setTimeout(retryHello, 1000);
        this.render();
      } catch (e) {
        this.lobby.error = e.message || 'Stanza non trovata';
        this.render();
      }
    }

    startMatch() {
      let roster;
      if (this.lobby.vsAI) {
        this.lobby.isHost = true;
        const used = new Set([this.lobby.myToken]);
        const avail = CAR_TYPES.map(c => c.id).filter(id => !used.has(id));
        roster = [{ id: this.localId, name: this.lobby.myName, token: this.lobby.myToken, isAI: false }];
        const botNames = ['Giulia AI', 'Marco AI', 'Sofia AI'];
        for (let i = 0; i < this.lobby.aiCount; i++) {
          roster.push({ id: 'ai_' + (i + 1), name: botNames[i], token: avail[i], isAI: true });
        }
      } else {
        roster = this.lobby.players;
      }

      const snap = this.engine.startGame(roster, { mapId: this.lobby.selectedMap });
      try {
        this.scene.setMapTheme?.(snap.state.mapId);
        this.scene.syncState(snap.state);
        this.scene.focusOverview();
      } catch (e) {
        console.error('[LifeController] syncState error:', e);
      }
      if (!this.lobby.vsAI) this.net.broadcast({ type: 'STATE_SYNC', state: snap.state, events: snap.events });
      this.onSfx?.('unlock');
      this.render();
      this.scheduleAI();
    }

    // Messaggi online uno alla volta: niente animazioni sovrapposte né mosse scartate
    _inOrder(job) {
      const sleep = ms => new Promise(r => setTimeout(r, ms));
      const run = async () => {
        for (let i = 0; i < 600 && this.busy; i++) await sleep(100);
        await job();
      };
      this._netQueue = (this._netQueue || Promise.resolve())
        .then(() => Promise.race([run(), sleep(90000)]))
        .catch(e => console.error('[online]', e));
    }

    handleNetMessage(msg, fromPeer) {
      if (msg.type === 'JOIN_HELLO' && this.lobby.isHost) {
        const idx = this.lobby.players.findIndex(p => p.id === msg.player.id);
        const entry = { ...msg.player, peerId: fromPeer };
        if (idx >= 0) this.lobby.players[idx] = entry;
        else if (this.lobby.players.length < 6) this.lobby.players.push(entry);
        this.net.broadcast({ type: 'LOBBY_SYNC', players: this.lobby.players, selectedMap: this.lobby.selectedMap });
        if (this.engine.state.status !== 'LOBBY') { const s = this.engine._snapshot(); this.net.broadcast({ type: 'STATE_SYNC', state: s.state, events: [] }); }
        this.render();
        return;
      }
      if (msg.type === 'PEER_LEFT' && this.lobby.isHost && this.engine.state.status === 'LOBBY') {
        this.lobby.players = this.lobby.players.filter(p => p.peerId !== msg.peerId);
        this.net.broadcast({ type: 'LOBBY_SYNC', players: this.lobby.players, selectedMap: this.lobby.selectedMap });
        this.render();
        return;
      }
      if (msg.type === 'LOBBY_SYNC') { this.lobby.players = msg.players; if (msg.selectedMap) { this.lobby.selectedMap = normalizeMapId(msg.selectedMap); this.scene.setMapTheme?.(this.lobby.selectedMap); } this.render(); return; }
      if (msg.type === 'ACTION_REQ' && this.lobby.isHost) { this._inOrder(() => this.executeAuthoritative(msg.action)); return; }
      if (msg.type === 'STATE_SYNC') { this._inOrder(() => this.applySnapshot(msg.state, msg.events, true)); }
    }

    async submitAction(action) {
      if (this.busy) return;
      if (this.lobby.isHost) await this.executeAuthoritative(action);
      else this.net.broadcast({ type: 'ACTION_REQ', action });
    }

    async executeAuthoritative(action) {
      if (this.busy) return;

      if ((action.type === 'SPIN_WHEEL' || action.type === 'SPIN_TO_WIN_PLAY') && !action.spin) {
        this.busy = true;
        this.render();
        this.onSfx?.('approve');
        try {
          const rolled = await this.scene.spinWheel(null);
          action = { ...action, spin: rolled };
          const snap = this.engine.dispatch(action);
          if (!this.lobby.vsAI) this.net.broadcast({ type: 'STATE_SYNC', state: snap.state, events: snap.events });
          await this.playEvents(snap.events, snap.state, false);
        } finally {
          this.busy = false;
        }
        this.render();
        this.scheduleAI();
        return;
      }

      const snap = this.engine.dispatch(action);
      if (!this.lobby.vsAI) this.net.broadcast({ type: 'STATE_SYNC', state: snap.state, events: snap.events });
      await this.applySnapshot(snap.state, snap.events, false);
      this.scheduleAI();
    }

    async applySnapshot(state, events = [], animateWheel = true) {
      this.busy = true;
      this.engine.loadState(state);
      if (state.mapId && state.mapId !== this.lobby.selectedMap) { this.lobby.selectedMap = normalizeMapId(state.mapId); this.scene.setMapTheme?.(this.lobby.selectedMap); }
      if (state.phase !== 'ACTION_MODAL') this.ui.closeActionModal?.();
      this.render();
      try {
        await this.playEvents(events, state, animateWheel);
      } catch (e) {
        console.error('[online] animazione', e);
      } finally {
        this.busy = false;
      }
      this.render();
    }

    async playEvents(events, state, animateWheel) {
      for (const ev of events) {
        if (ev.type === 'WHEEL_SPUN' && animateWheel) {
          this.onSfx?.('approve');
          await this.scene.spinWheel(ev.spin);
        } else if (ev.type === 'CAR_MOVED') {
          await this.scene.animateCarMove(ev.playerId, ev.path);
          this.scene.focusTile(ev.to);
        } else if (ev.type === 'PEGS_UPDATED') {
          this.scene.updateCarPegs?.(ev.playerId, { spouse: ev.spouse, children: ev.children });
        } else if (ev.type === 'BALANCE_CHANGED') {
          this.ui.notifyBalanceChange(ev.playerId, ev.delta);
          this.render();
        } else if (ev.type === 'SPIN_TO_WIN_RESULT') {
          this.ui.showToast(ev.won ? `🎊 Esce ${ev.spin}! Vinti 50.000 €!` : `🎡 Esce ${ev.spin} — ritenta!`);
        } else if (ev.type === 'ACTION_DRAWN') {
          const drawer = state.players.find(pl => pl.id === ev.playerId);
          const isAI = !!drawer?.isAI;
          const isLocalHuman = ev.playerId === this.localId && !isAI;

          if (isLocalHuman) {
            await this.ui.showActionModal(ev.card, { autoCloseMs: 0, showButton: true });
            if (this.lobby.isHost && this.engine.state.phase === 'ACTION_MODAL') {
              const snap = this.engine.dispatch({ type: 'RESOLVE_ACTION', playerId: ev.playerId });
              if (!this.lobby.vsAI) this.net.broadcast({ type: 'STATE_SYNC', state: snap.state, events: snap.events });
              await this.playEvents(snap.events, snap.state, true);
              return;
            } else if (!this.lobby.isHost) {
              this.net.broadcast({ type: 'ACTION_REQ', action: { type: 'RESOLVE_ACTION', playerId: ev.playerId } });
            }
          } else if (isAI) {
            await this.ui.showActionModal(ev.card, { autoCloseMs: 1600, showButton: true });
            if (this.lobby.isHost && this.engine.state.phase === 'ACTION_MODAL') {
              const snap = this.engine.dispatch({ type: 'RESOLVE_ACTION', playerId: ev.playerId });
              if (!this.lobby.vsAI) this.net.broadcast({ type: 'STATE_SYNC', state: snap.state, events: snap.events });
              await this.playEvents(snap.events, snap.state, true);
              return;
            }
          } else {
            this.ui.showActionModal(ev.card, {
              autoCloseMs: 0, showButton: false,
              waitText: `${drawer?.name || 'Il giocatore'} sta leggendo la carta…`
            });
          }
        }
      }
      if (state.status === 'GAME_OVER') this.onSfx?.('unlock');
      this.scene.syncState(state);
      this.render();
    }

    scheduleAI() {
      clearTimeout(this.aiTimer);
      if (!this.lobby.isHost || this.engine.state.status !== 'PLAYING' || this.busy) return;
      const active = this.engine.getActivePlayer();
      if (active?.isAI && !active.retired) {
        const act = chooseLifeAIAction(this.engine, active.id);
        if (act) this.aiTimer = setTimeout(() => this.executeAuthoritative(act), 650);
      }
    }

    render() {
      if (this.engine.state.status === 'LOBBY') this.ui.renderLobby(this.lobby);
      else this.ui.renderGame(this.engine, this.localId, this.busy);
    }

    destroy() {
      clearTimeout(this.aiTimer);
      this.net.disconnect();
      this.scene.dispose();
      this.root.remove();
      root.LifeArena._instance = null;
    }
  }

  root.LifeArena = {
    _instance: null,
    open(opts = {}) {
      if (this._instance) this._instance.destroy();
      this._instance = new LifeController(opts);
      return this._instance;
    },
    close() {
      if (this._instance) this._instance.destroy();
    },
    checkDeepLink(opts = {}) {
      const code = new URLSearchParams(window.location.search).get('_off');
      if (!code) return;
      if (root.__SG?.launchLife3D) root.__SG.launchLife3D(code);
      else this.open({ ...opts, roomCode: code });
    }
  };

  if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', () => root.LifeArena.checkDeepLink());
  } else {
    root.LifeArena.checkDeepLink();
  }
})(window);
