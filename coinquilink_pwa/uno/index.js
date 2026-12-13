(function (root) {
  const U = (root.UNO3D = root.UNO3D || {});
  const {
    AVATAR_TYPES, normalizeAvatar, UnoEngine, chooseUnoAIAction,
    UnoScene3D, UnoNetSync, UnoUI
  } = U;

  class UnoController {
    constructor(opts = {}) {
      this.localId = opts.userId || ('p_' + Math.random().toString(36).slice(2, 8));
      this.colorblind = !!opts.colorblind;
      this.onSfx = opts.onSfx || null;
      this.busy = false;
      this.aiTimer = null;
      this.contestTimer = null;
      this.pendingWildCardId = null;

      this.lobby = {
        myName: opts.userName || 'UNOLover',
        myToken: normalizeAvatar(opts.token),
        vsAI: false,
        aiCount: 3,
        roomCode: null,
        pendingJoinCode: opts.roomCode || '',
        isHost: true,
        players: [],
        sceneLoading: true,
        error: ''
      };

      this.root = document.createElement('div');
      this.root.id = 'uno-root';
      if (this.colorblind) this.root.classList.add('cb');
      document.body.appendChild(this.root);

      this.engine = new UnoEngine();
      this.ui = new UnoUI(this.root, {
        onClose: () => this.destroy(),
        onResetCamera: () => this.scene.focusOverview(),
        onRefresh: () => this.render(),
        onPickToken: (t) => this.updateProfile({ token: t }),
        onSetName: (n, silent = false) => this.updateProfile({ name: n }, silent),
        onToggleAI: () => { this.lobby.vsAI = !this.lobby.vsAI; this.lobby.error = ''; this.render(); },
        onSetAICount: (c) => { this.lobby.aiCount = c; this.render(); },
        onCreateRoom: () => this.createRoom(),
        onJoinRoom: (code) => this.joinRoom(code),
        onStartMatch: () => this.startMatch(),
        onAction: (action) => this.submitAction({ ...action, playerId: this.localId }),
        onStartWild3D: (cardId) => this.openWildColorPicker3D(cardId, true),
        onCancelWild: () => this.cancelWildColorPicker3D()
      }, { colorblind: this.colorblind });

      this.scene = new UnoScene3D(this.ui.canvasEl, {
        colorblind: this.colorblind,
        onDeckClick: () => {
          const s = this.engine.state;
          const active = this.engine.getActivePlayer();
          if (s.status === 'PLAYING' && s.phase === 'PLAY' && active?.id === this.localId && !this.busy && !this.ui.pickingWild3D) {
            this.submitAction({ type: 'DRAW_CARD', playerId: this.localId });
          }
        }
      });

      this.net = new UnoNetSync({
        customAdapter: opts.customAdapter || null,
        onMessage: (msg, fromPeer) => this.handleNetMessage(msg, fromPeer),
        onStatus: (st, info) => {
          if (st === 'error') { this.lobby.error = info; this.render(); }
          if (st === 'disconnected') this.ui.showToast(info);
        }
      });

      this.render();
      this.scene.init()
        .then(() => { this.lobby.sceneLoading = false; this.render(); })
        .catch(err => {
          this.lobby.sceneLoading = false;
          this.lobby.error = err.message || 'Errore inizializzazione WebGL 3D';
          this.render();
        });

      if (opts.roomCode) this.joinRoom(opts.roomCode);
    }

    openWildColorPicker3D(cardId, canCancel) {
      this.pendingWildCardId = cardId;
      this.ui.pickingWild3D = true;
      this.ui.canCancelWild = !!canCancel;
      this.scene.focusOverview();
      this.scene.showColorPicker3D((chosenColor) => {
        const cid = this.pendingWildCardId;
        this.pendingWildCardId = null;
        this.ui.pickingWild3D = false;
        this.ui.canCancelWild = false;
        if (this.engine.state.phase === 'CHOOSE_COLOR') {
          this.submitAction({ type: 'CHOOSE_COLOR', color: chosenColor, playerId: this.localId });
        } else if (cid) {
          this.submitAction({ type: 'PLAY_CARD', cardId: cid, chosenColor, playerId: this.localId });
        }
      });
      this.render();
    }

    cancelWildColorPicker3D() {
      this.pendingWildCardId = null;
      this.ui.pickingWild3D = false;
      this.ui.canCancelWild = false;
      this.scene.hideColorPicker3D();
      this.render();
    }

    updateProfile({ name, token }, silent = false) {
      if (name) this.lobby.myName = name;
      if (token) this.lobby.myToken = normalizeAvatar(token);
      const me = this.lobby.players.find(p => p.id === this.localId);
      if (me) {
        me.name = this.lobby.myName;
        me.token = this.lobby.myToken;
        if (this.lobby.isHost) this.net.broadcast({ type: 'LOBBY_SYNC', players: this.lobby.players });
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
        this.net.broadcast({ type: 'LOBBY_SYNC', players: this.lobby.players });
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

    _broadcastSanitizedState(events) {
      if (this.lobby.vsAI || !this.lobby.isHost) return;
      for (const lp of this.lobby.players) {
        if (!lp.peerId || lp.id === this.localId) continue;
        this.net.sendToPeer(lp.peerId, {
          type: 'STATE_SYNC',
          state: this.engine.getSanitizedStateFor(lp.id),
          events: this.engine.sanitizeEventsFor(events, lp.id)
        });
      }
    }

    startMatch() {
      let roster;
      if (this.lobby.vsAI) {
        this.lobby.isHost = true;
        const used = new Set([this.lobby.myToken]);
        const avail = AVATAR_TYPES.map(a => a.id).filter(id => !used.has(id));
        roster = [{ id: this.localId, name: this.lobby.myName, token: this.lobby.myToken, isAI: false }];
        const botNames = ['AI Dusty', 'AI Luna', 'AI Pudding'];
        for (let i = 0; i < this.lobby.aiCount; i++) {
          roster.push({ id: 'ai_' + (i + 1), name: botNames[i], token: avail[i], isAI: true });
        }
      } else {
        roster = this.lobby.players;
      }

      const snap = this.engine.startGame(roster);
      this.scene.syncState(snap.state, this.localId);
      this.scene.focusOverview();
      this._broadcastSanitizedState(snap.events);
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
        else if (this.lobby.players.length < 4) this.lobby.players.push(entry);
        this.net.broadcast({ type: 'LOBBY_SYNC', players: this.lobby.players });
        if (this.engine.state.status !== 'LOBBY') this._broadcastSanitizedState([]);
        this.render();
        return;
      }
      if (msg.type === 'PEER_LEFT' && this.lobby.isHost && this.engine.state.status === 'LOBBY') {
        this.lobby.players = this.lobby.players.filter(p => p.peerId !== msg.peerId);
        this.net.broadcast({ type: 'LOBBY_SYNC', players: this.lobby.players });
        this.render();
        return;
      }
      if (msg.type === 'LOBBY_SYNC') { this.lobby.players = msg.players; this.render(); return; }
      if (msg.type === 'ACTION_REQ' && this.lobby.isHost) { if (msg.action.type === 'CALL_UNO' || msg.action.type === 'CONTEST_UNO') this.executeAuthoritative(msg.action);
        else this._inOrder(() => this.executeAuthoritative(msg.action)); return; }
      if (msg.type === 'STATE_SYNC') { this._inOrder(() => this.applySnapshot(msg.state, msg.events)); }
    }

    async submitAction(action) {
      if (this.busy && action.type !== 'CALL_UNO' && action.type !== 'CONTEST_UNO') return;
      if (this.lobby.isHost) await this.executeAuthoritative(action);
      else this.net.broadcast({ type: 'ACTION_REQ', action });
    }

    async executeAuthoritative(action) {
      const isUrgent = action.type === 'CALL_UNO' || action.type === 'CONTEST_UNO';
      if (this.busy && !isUrgent) return;

      const snap = this.engine.dispatch(action);
      this._broadcastSanitizedState(snap.events);
      await this.applySnapshot(snap.state, snap.events);
      this.scheduleAI();
    }

    async applySnapshot(state, events = []) {
      this.busy = true;
      this.engine.loadState(state);
      this.render();
      try {
        await this.playEvents(events, state);
      } catch (e) {
        console.error('[online] animazione', e);
      } finally {
        this.busy = false;
      }
      if (state.phase === 'CHOOSE_COLOR' && this.engine.getActivePlayer()?.id === this.localId && !this.ui.pickingWild3D) {
        this.openWildColorPicker3D(state.pendingWildCardId, false);
      }
      this.render();
    }

    async playEvents(events, state) {
      for (const ev of events) {
        if (ev.type === 'CARD_PLAYED') {
          this.onSfx?.('approve');
          await this.scene.animatePlayCard(ev.playerId, ev.card);
        } else if (ev.type === 'CARD_DRAWN') {
          this.onSfx?.('chore');
          const n = Math.min(3, ev.count || 1);
          for (let i = 0; i < n; i++) {
            await this.scene.animateDrawCard(ev.playerId);
          }
        } else if (ev.type === 'UNO_CALLED') {
          const p = state.players.find(x => x.id === ev.playerId);
          this.onSfx?.('unlock');
          this.ui.showToast(`📣 ${p?.name || 'Giocatore'} grida UNO!`);
        } else if (ev.type === 'UNO_CONTESTED') {
          const t = state.players.find(x => x.id === ev.targetId);
          this.onSfx?.('report');
          this.ui.showToast(`🚨 Contesta UNO! ${t?.name || ''} pesca +2 carte!`);
        } else if (ev.type === 'DECK_RESHUFFLED') {
          this.ui.showToast('🔄 Mazzo rimescolato dagli scarti!');
        }
      }
      if (state.status === 'GAME_OVER') {
        this.scene.hideColorPicker3D();
        this.onSfx?.('unlock');
      }
      this.scene.syncState(state, this.localId);
      this.render();
    }

    scheduleAI() {
      clearTimeout(this.aiTimer);
      clearTimeout(this.contestTimer);
      if (!this.lobby.isHost || this.engine.state.status !== 'PLAYING' || this.busy) return;

      const s = this.engine.state;
      if (s.unoVulnerableId) {
        const vuln = this.engine.getPlayer(s.unoVulnerableId);
        const aiChallenger = s.players.find(p => p.isAI && p.id !== s.unoVulnerableId);
        if (vuln && !vuln.isAI && aiChallenger) {
          this.contestTimer = setTimeout(() => {
            if (this.engine.state.unoVulnerableId === vuln.id && !this.busy) {
              this.executeAuthoritative({ type: 'CONTEST_UNO', playerId: aiChallenger.id });
            }
          }, 2600);
        }
      }

      const active = this.engine.getActivePlayer();
      if (active?.isAI) {
        const act = chooseUnoAIAction(this.engine, active.id);
        if (act) {
          const delay = s.unoVulnerableId === this.localId ? 1500 : 850;
          this.aiTimer = setTimeout(() => this.executeAuthoritative(act), delay);
        }
      }
    }

    render() {
      if (this.engine.state.status === 'LOBBY') this.ui.renderLobby(this.lobby);
      else this.ui.renderGame(this.engine, this.localId, this.busy);
    }

    destroy() {
      clearTimeout(this.aiTimer);
      clearTimeout(this.contestTimer);
      this.net.disconnect();
      this.scene.dispose();
      this.root.remove();
      root.UnoArena._instance = null;
    }
  }

  root.UnoArena = {
    _instance: null,
    open(opts = {}) {
      if (this._instance) this._instance.destroy();
      this._instance = new UnoController(opts);
      return this._instance;
    },
    close() {
      if (this._instance) this._instance.destroy();
    },
    checkDeepLink(opts = {}) {
      const code = new URLSearchParams(window.location.search).get('_off');
      if (!code) return;
      if (root.__SG?.launchUno3D) root.__SG.launchUno3D(code);
      else this.open({ ...opts, roomCode: code });
    }
  };

  if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', () => root.UnoArena.checkDeepLink());
  } else {
    root.UnoArena.checkDeepLink();
  }
})(window);
