(function (root) {
  const QZ = (root.QZ3D = root.QZ3D || {});
  const {
    QUIZ_CONFIG, normalizeAvatar, QuizEngine, chooseQuizAIVote, chooseQuizAIAnswer,
    QuizNetSync, QuizUI, castToTV
  } = QZ;

  // ============================================================================
  // SINTETIZZATORE WEB AUDIO API (ZERO FILE ESTERNI) + VOCE PRESENTATORE (TTS)
  // ============================================================================
  class QuizAudioEngine {
    constructor() {
      this.ctx = null;
      this.ttsEnabled = true;
    }

    _ensureCtx() {
      if (!this.ctx) {
        const AC = root.AudioContext || root.webkitAudioContext;
        if (AC) this.ctx = new AC();
      }
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    }

    _tone(freq, startOffset, dur, type = 'triangle', vol = 0.14, endFreq = null) {
      const ctx = this._ensureCtx();
      if (!ctx) return;
      const t0 = ctx.currentTime + startOffset;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t0);
      if (endFreq) osc.frequency.exponentialRampToValueAtTime(endFreq, t0 + dur);
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(vol, t0 + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + dur + 0.02);
    }

    playTick(secLeft) {
      // Tick-tock di tensione negli ultimi 5 secondi
      const hi = secLeft % 2 === 1;
      const urgent = secLeft <= 3;
      this._tone(hi ? (urgent ? 980 : 780) : (urgent ? 720 : 580), 0, 0.075, 'square', urgent ? 0.09 : 0.06);
    }

    playJoin() {
      // Gong / chime caldo all'ingresso di un giocatore
      this._tone(523.25, 0.00, 0.14, 'sine', 0.13);
      this._tone(659.25, 0.07, 0.16, 'sine', 0.13);
      this._tone(1046.5, 0.14, 0.28, 'triangle', 0.12);
    }

    playRevealFanfare() {
      // Gong/fanfara televisiva al Reveal
      this._tone(392.00, 0.00, 0.12, 'triangle', 0.14);
      this._tone(523.25, 0.09, 0.14, 'triangle', 0.14);
      this._tone(659.25, 0.18, 0.16, 'triangle', 0.15);
      this._tone(783.99, 0.27, 0.42, 'sine', 0.16);
    }

    playCorrect() {
      // Accordo positivo ascendente
      this._tone(523.25, 0.00, 0.10, 'triangle', 0.14);
      this._tone(659.25, 0.07, 0.11, 'triangle', 0.14);
      this._tone(783.99, 0.14, 0.12, 'triangle', 0.14);
      this._tone(1046.5, 0.21, 0.30, 'sine', 0.16);
    }

    playWrong() {
      // Buzzer grave dissonante
      this._tone(185, 0.00, 0.22, 'sawtooth', 0.10, 145);
      this._tone(138, 0.16, 0.32, 'sawtooth', 0.11, 110);
    }

    speak(text) {
      if (!this.ttsEnabled || !text || !root.speechSynthesis) return;
      try {
        root.speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(text);
        u.lang = 'it-IT';
        u.rate = 1.04;
        u.pitch = 1.02;
        const voices = root.speechSynthesis.getVoices?.() || [];
        const itVoice = voices.find(v => /^it/i.test(v.lang));
        if (itVoice) u.voice = itVoice;
        root.speechSynthesis.speak(u);
      } catch (_) {}
    }

    stopSpeech() {
      try { root.speechSynthesis?.cancel(); } catch (_) {}
    }

    dispose() {
      this.stopSpeech();
      try { this.ctx?.close(); } catch (_) {}
      this.ctx = null;
    }
  }

  function vibrate(pattern) {
    try { navigator.vibrate?.(pattern); } catch (_) {}
  }

  class QuizController {
    constructor(opts = {}) {
      this.localId = opts.userId || ('p_' + Math.random().toString(36).slice(2, 8));
      this.colorblind = !!opts.colorblind;
      this.onSfx = opts.onSfx || null;
      this.phaseTimer = null;
      this.botTimers = [];
      this.audio = new QuizAudioEngine();

      // Statistiche per i titoli speciali di fine serata (senza modificare quiz-engine.js)
      this.matchStats = {
        fastestWins: {},     // playerId -> count
        bestComeback: {},    // playerId -> max rank jump
        prevRanks: {}        // playerId -> rank
      };

      this.ctx = {
        role: null,
        localId: this.localId,
        myName: opts.userName || 'Giocatore',
        myToken: normalizeAvatar(opts.token),
        roomCode: '',
        pendingJoinCode: opts.roomCode || '',
        connected: false,
        netMode: 'online',
        ttsEnabled: true,
        awards: [],
        error: ''
      };

      this.root = document.createElement('div');
      this.root.id = 'qz-root';
      if (this.colorblind) this.root.classList.add('cb');
      document.body.appendChild(this.root);

      this.engine = new QuizEngine();
      this.ui = new QuizUI(this.root, {
        onClose: () => this.destroy(),
        onPickToken: (t) => { this.ctx.myToken = normalizeAvatar(t); this.render(); },
        onSetName: (n, silent = false) => { this.ctx.myName = n; if (!silent) this.render(); },
        onChooseRole: (role) => this.chooseRole(role),
        onJoinAsPhone: (code) => this.joinAsPhone(code),
        onCastToTV: () => this.triggerCast(),
        onToggleTTS: () => this.toggleTTS(),
        onAddBot: () => this.addBot(),
        onRemoveBot: (id) => this.removeBot(id),
        onStartGame: () => this.startHostGame(),
        onVipStartGame: () => this.net.broadcast({ type: 'VIP_START_GAME', playerId: this.localId }),
        onVipRematch: () => this.net.broadcast({ type: 'VIP_REMATCH', playerId: this.localId }),
        onVoteCategory: (catId) => this.sendVote(catId),
        onSubmitAnswer: (choiceIdx) => this.sendAnswer(choiceIdx),
        onTimerTick: (sec) => this.audio.playTick(sec),
        onTVAdvance: () => this.hostAdvance(),
        onRematch: () => this.hostRematch()
      }, { colorblind: this.colorblind });

      this.net = new QuizNetSync({
        customAdapter: opts.customAdapter || null,
        onMessage: (msg, fromPeer) => this.handleNetMessage(msg, fromPeer),
        onStatus: (st, info) => {
          if (st === 'local_only') {
            this.ctx.netMode = 'local_only';
            this.render();
          } else if (st === 'disconnected') {
            this.ctx.connected = false;
            this.ui.showToast(info || 'Disconnesso dalla TV');
            this.render();
          }
        }
      });

      if (opts.tvMode) {
        this.openAsTV(opts.roomCode || undefined);
      } else if (opts.roomCode) {
        this.joinAsPhone(opts.roomCode);
      } else {
        this.render();
      }
    }

    _resetMatchStats() {
      this.matchStats = { fastestWins: {}, bestComeback: {}, prevRanks: {} };
      this.ctx.awards = [];
    }

    _recordRevealStats() {
      const s = this.engine.state;
      const fid = s.revealSummary?.fastestId;
      if (fid) {
        this.matchStats.fastestWins[fid] = (this.matchStats.fastestWins[fid] || 0) + 1;
      }
      for (const r of s.rankings || []) {
        const oldRank = this.matchStats.prevRanks[r.id];
        if (typeof oldRank === 'number') {
          const jump = oldRank - r.rank;
          if (jump > (this.matchStats.bestComeback[r.id] || 0)) {
            this.matchStats.bestComeback[r.id] = jump;
          }
        }
        this.matchStats.prevRanks[r.id] = r.rank;
      }
    }

    _computeSpecialAwards() {
      const ranks = this.engine.state.rankings || [];
      if (!ranks.length) return [];
      const awards = [];

      // 1. Il Genio del Salotto (vincitore / più risposte corrette)
      const genius = ranks.slice().sort((a, b) => b.correctCount - a.correctCount || b.score - a.score)[0];
      if (genius) {
        awards.push({
          icon: '🧠',
          title: 'Il Genio del Salotto',
          winnerName: genius.name,
          emoji: genius.emoji,
          detail: `${genius.correctCount} risposte esatte`
        });
      }

      // 2. Dito più Veloce
      const fastest = ranks.slice().sort((a, b) => (this.matchStats.fastestWins[b.id] || 0) - (this.matchStats.fastestWins[a.id] || 0))[0];
      if (fastest) {
        const cnt = this.matchStats.fastestWins[fastest.id] || 0;
        awards.push({
          icon: '⚡',
          title: 'Dito più Veloce',
          winnerName: fastest.name,
          emoji: fastest.emoji,
          detail: cnt > 0 ? `${cnt} volte il più rapido` : 'Riflessi fulminei'
        });
      }

      // 3. Campione di Rimonta (o Re della Serie se pari)
      const comeback = ranks.slice().sort((a, b) =>
        (this.matchStats.bestComeback[b.id] || 0) - (this.matchStats.bestComeback[a.id] || 0) || b.maxStreak - a.maxStreak
      )[0];
      if (comeback) {
        const jmp = this.matchStats.bestComeback[comeback.id] || 0;
        awards.push({
          icon: '🚀',
          title: 'Campione di Rimonta',
          winnerName: comeback.name,
          emoji: comeback.emoji,
          detail: jmp > 0 ? `+${jmp} posizioni recuperate` : `Serie migliore: ${comeback.maxStreak}×`
        });
      }
      return awards;
    }

    toggleTTS() {
      this.ctx.ttsEnabled = !this.ctx.ttsEnabled;
      this.audio.ttsEnabled = this.ctx.ttsEnabled;
      if (!this.ctx.ttsEnabled) this.audio.stopSpeech();
      this.ui.showToast(this.ctx.ttsEnabled ? '🎙️ Voce Presentatore attiva' : '🔇 Voce Presentatore disattivata');
      this.render();
    }

    _clearTimers() {
      clearTimeout(this.phaseTimer);
      this.phaseTimer = null;
      for (const t of this.botTimers) clearTimeout(t);
      this.botTimers.length = 0;
    }

    async chooseRole(role) {
      this.ctx.error = '';
      if (role === 'tv') await this.openAsTV();
      else if (role === 'phone') { this.ctx.role = 'phone'; this.ctx.connected = false; this.render(); }
      else if (role === 'single') this.startSingleDeviceMode();
    }

    async openAsTV(forcedCode) {
      this.ctx.role = 'tv';
      this.ctx.error = '';
      this.ui.showToast('Avvio Studio TV…');
      try {
        const code = await this.net.createRoom(forcedCode);
        this.ctx.roomCode = code;
        this.ctx.connected = true;
        this.engine.state.roomCode = code;
        this.audio.playJoin();
        this.render();
      } catch (e) {
        this.ctx.error = e.message || 'Errore apertura stanza TV';
        this.render();
      }
    }

    async joinAsPhone(code) {
      const clean = (code || '').trim().toUpperCase();
      if (clean.length < 4) {
        this.ctx.error = 'Inserisci un codice stanza valido (6 caratteri)';
        this.render();
        return;
      }
      this.ctx.role = 'phone';
      this.ctx.pendingJoinCode = clean;
      this.ctx.error = '';
      this.ui.showToast('Connessione allo Studio TV…');
      try {
        await this.net.joinRoom(clean);
        this.ctx.roomCode = clean;
        this.ctx.connected = true;
        const qHello = {
          type: 'PLAYER_HELLO',
          player: { id: this.localId, name: this.ctx.myName, token: this.ctx.myToken }
        };
        this.net.broadcast(qHello);
        let qTries = 0;
        const retryQHello = () => {
          qTries++;
          if (qTries > 7 || this.ctx.role !== 'phone' || this.ctx.roomCode !== clean) return;
          if ((this.engine.state?.players || []).some(p => p.id === this.localId)) return;
          this.net.broadcast(qHello);
          setTimeout(retryQHello, Math.min(8000, 600 * 2 ** qTries));
        };
        setTimeout(retryQHello, 900);
        vibrate(35);
        this.audio.playJoin();
        this.render();
      } catch (e) {
        this.ctx.connected = false;
        this.ctx.error = e.message || 'Stanza TV non trovata';
        this.render();
      }
    }

    startSingleDeviceMode() {
      this._clearTimers();
      this.ctx.role = 'single';
      this.ctx.roomCode = 'SOLO';
      this.ctx.connected = true;
      this.engine.state.players = [];
      this.engine.upsertPlayer({ id: this.localId, name: this.ctx.myName, token: this.ctx.myToken, isAI: false });
      this.engine.addBot();
      this.engine.addBot();
      this.engine.addBot();
      this.startHostGame();
    }

    async triggerCast() {
      if (!this.ctx.roomCode) return;
      const res = await castToTV(this.ctx.roomCode);
      if (res.ok) {
        this.ui.showToast('📡 Trasmesso sullo schermo TV!');
      } else {
        navigator.clipboard?.writeText(res.fallbackUrl);
        this.ui.showToast('Link TV copiato negli appunti!');
      }
    }

    addBot() {
      if (this.ctx.role !== 'tv') return;
      this.engine.addBot();
      this.audio.playJoin();
      this._syncStateToAll();
      this.render();
    }

    removeBot(botId) {
      if (this.ctx.role !== 'tv') return;
      this.engine.removeBot(botId);
      this._syncStateToAll();
      this.render();
    }

    // ========================================================================
    // RETE TV <-> SMARTPHONE (INCLUSI COMANDI VIP HOST)
    // ========================================================================
    handleNetMessage(msg, fromPeer) {
      if (!msg || !msg.type) return;

      if (this.ctx.role === 'tv') {
        if (msg.type === 'BC_PING') { this.net.replyPong(fromPeer); return; }
        if (msg.type === 'PLAYER_HELLO') {
          this.engine.upsertPlayer({ ...msg.player, isAI: false, peerId: fromPeer });
          this.audio.playJoin();
          this._syncStateToAll();
          this.render();
          return;
        }
        if (msg.type === 'PEER_LEFT') {
          this.engine.setPlayerConnected(fromPeer, false);
          this._syncStateToAll();
          this.render();
          return;
        }
        if (msg.type === 'VIP_START_GAME' && this.engine.state.status === 'LOBBY') {
          const vip = this.engine.state.players.find(p => !p.isAI && p.connected !== false);
          if (vip && vip.id === msg.playerId) this.startHostGame();
          return;
        }
        if (msg.type === 'VIP_REMATCH' && this.engine.state.status === 'PODIUM') {
          const vip = this.engine.state.players.find(p => !p.isAI && p.connected !== false);
          if (vip && vip.id === msg.playerId) this.hostRematch();
          return;
        }
        if (msg.type === 'CAST_VOTE') {
          const prevStatus = this.engine.state.status;
          this.engine.castCategoryVote(msg.playerId, msg.catId);
          this._onHostStateChanged(prevStatus);
          return;
        }
        if (msg.type === 'SUBMIT_ANSWER') {
          const prevStatus = this.engine.state.status;
          this.engine.submitAnswer(msg.playerId, msg.choiceIdx, msg.ts);
          this._onHostStateChanged(prevStatus);
          return;
        }
        return;
      }

      if (this.ctx.role === 'phone' && msg.type === 'STATE_SYNC') {
        const prevStatus = this.engine.state.status;
        this.engine.loadState(msg.state);
        if (prevStatus !== msg.state.status) {
          if (msg.state.status === 'REVEAL') {
            const myAns = msg.state.answers?.[this.localId];
            if (myAns?.correct) {
              vibrate([45, 55, 75]); // doppia vibrazione positiva
              this.audio.playCorrect();
            } else {
              vibrate(220); // vibrazione lunga errore
              this.audio.playWrong();
            }
          } else if (msg.state.status === 'PODIUM') {
            vibrate([60, 50, 60, 50, 120]);
            this.audio.playRevealFanfare();
          }
        }
        this.render();
      }
    }

    _syncStateToAll() {
      if (this.ctx.role !== 'tv') return;
      this.net.broadcast({ type: 'STATE_SYNC', state: this.engine.getPublicState() });
    }

    startHostGame() {
      if (this.ctx.role !== 'tv' && this.ctx.role !== 'single') return;
      if (!this.engine.state.players.length) return;
      this._clearTimers();
      this._resetMatchStats();
      this.engine.startGame();
      this.audio.playRevealFanfare();
      this._onHostStateChanged('LOBBY');
    }

    hostRematch() {
      if (this.ctx.role !== 'tv' && this.ctx.role !== 'single') return;
      this._clearTimers();
      this._resetMatchStats();
      this.engine.rematchSamePlayers();
      this.audio.playRevealFanfare();
      this._onHostStateChanged('PODIUM');
    }

    sendVote(catId) {
      vibrate(35);
      if (this.ctx.role === 'phone') {
        this.net.broadcast({ type: 'CAST_VOTE', playerId: this.localId, catId });
        this.audio.playJoin();
      } else if (this.ctx.role === 'single') {
        const prev = this.engine.state.status;
        this.engine.castCategoryVote(this.localId, catId);
        this.audio.playJoin();
        this._onHostStateChanged(prev);
      }
    }

    sendAnswer(choiceIdx) {
      vibrate(35);
      if (this.ctx.role === 'phone') {
        this.net.broadcast({ type: 'SUBMIT_ANSWER', playerId: this.localId, choiceIdx, ts: Date.now() });
        this.engine.state.answers[this.localId] = { choiceIdx };
        this.render();
      } else if (this.ctx.role === 'single') {
        const prev = this.engine.state.status;
        this.engine.submitAnswer(this.localId, choiceIdx, Date.now());
        this._onHostStateChanged(prev);
      }
    }

    hostAdvance() {
      if (this.ctx.role !== 'tv' && this.ctx.role !== 'single') return;
      const st = this.engine.state.status;
      this._clearTimers();
      if (st === 'REVEAL') {
        this.engine.showLeaderboard();
        this._onHostStateChanged('REVEAL');
      } else if (st === 'LEADERBOARD') {
        this.engine.nextStepAfterLeaderboard();
        this._onHostStateChanged('LEADERBOARD');
      }
    }

    _onHostStateChanged(prevStatus) {
      const s = this.engine.state;
      this._syncStateToAll();
      this.render();

      if (s.status === prevStatus) return;
      this._clearTimers();

      if (s.status === 'CATEGORY_VOTE') {
        if (this.ctx.role === 'tv') {
          this.audio.speak(`Round ${s.roundIndex + 1}, ${s.roundMode.name}. Votate la categoria sui vostri telefoni!`);
        }
        this._scheduleBotVotes();
        this.phaseTimer = setTimeout(() => {
          if (this.engine.state.status === 'CATEGORY_VOTE') {
            this.engine.finalizeCategoryVote();
            this._onHostStateChanged('CATEGORY_VOTE');
          }
        }, QUIZ_CONFIG.VOTE_DURATION_MS);
      } else if (s.status === 'QUESTION_INTRO') {
        if (this.ctx.role === 'tv') {
          this.audio.speak(`${s.chosenCategory?.name || ''}. Domanda ${s.questionInRound + 1}.`);
        }
        this.phaseTimer = setTimeout(() => {
          if (this.engine.state.status === 'QUESTION_INTRO') {
            this.engine.beginAnswering();
            this._onHostStateChanged('QUESTION_INTRO');
          }
        }, QUIZ_CONFIG.INTRO_DURATION_MS);
      } else if (s.status === 'ANSWERING') {
        if (this.ctx.role === 'tv' && s.currentQuestion?.q) {
          this.audio.speak(s.currentQuestion.q);
        }
        this._scheduleBotAnswers();
        this.phaseTimer = setTimeout(() => {
          if (this.engine.state.status === 'ANSWERING') {
            this.engine.revealCurrentQuestion();
            this._onHostStateChanged('ANSWERING');
          }
        }, s.questionDurationMs + 150);
      } else if (s.status === 'REVEAL') {
        this._recordRevealStats();
        this.audio.stopSpeech();
        if (this.ctx.role === 'single') {
          const myAns = s.answers?.[this.localId];
          if (myAns?.correct) { vibrate([45, 55, 75]); this.audio.playCorrect(); }
          else { vibrate(220); this.audio.playWrong(); }
        } else {
          this.audio.playRevealFanfare();
        }
      } else if (s.status === 'PODIUM') {
        this.ctx.awards = this._computeSpecialAwards();
        this.audio.playRevealFanfare();
        if (this.ctx.role === 'tv' && s.rankings[0]) {
          this.audio.speak(`Complimenti! Il vincitore della serata è ${s.rankings[0].name}!`);
        }
        this.render();
      }
    }

    _scheduleBotVotes() {
      const bots = this.engine.state.players.filter(p => p.isAI);
      for (const b of bots) {
        const delay = 1200 + Math.random() * 2800;
        this.botTimers.push(setTimeout(() => {
          if (this.engine.state.status !== 'CATEGORY_VOTE') return;
          const catId = chooseQuizAIVote(this.engine, b.id);
          if (catId) {
            const prev = this.engine.state.status;
            this.engine.castCategoryVote(b.id, catId);
            this._onHostStateChanged(prev);
          }
        }, delay));
      }
    }

    _scheduleBotAnswers() {
      const bots = this.engine.state.players.filter(p => p.isAI);
      const maxDelay = Math.max(2500, this.engine.state.questionDurationMs - 2400);
      for (const b of bots) {
        const delay = 1400 + Math.random() * (maxDelay - 1200);
        this.botTimers.push(setTimeout(() => {
          if (this.engine.state.status !== 'ANSWERING') return;
          const ans = chooseQuizAIAnswer(this.engine, b.id);
          const prev = this.engine.state.status;
          this.engine.submitAnswer(b.id, ans, Date.now());
          this._onHostStateChanged(prev);
        }, delay));
      }
    }

    render() {
      if (!this.ctx.role) this.ui.renderRoleSelect(this.ctx);
      else this.ui.renderGame(this.engine, this.ctx);
    }

    destroy() {
      this._clearTimers();
      this.ui.stopTimerLoop();
      this.ui.stopConfetti();
      this.audio.dispose();
      this.net.disconnect();
      this.root.remove();
      root.QuizArena._instance = null;
    }
  }

  root.QuizArena = {
    _instance: null,
    open(opts = {}) {
      if (this._instance) this._instance.destroy();
      this._instance = new QuizController(opts);
      return this._instance;
    },
    close() {
      if (this._instance) this._instance.destroy();
    },
    checkDeepLink(opts = {}) {
      const params = new URLSearchParams('');
      const tvCode = params.get('quizTV');
      const roomCode = params.get('quizRoom');
      if (tvCode) {
        if (root.__SG?.launchQuizArena) root.__SG.launchQuizArena({ roomCode: tvCode, tvMode: true });
        else this.open({ ...opts, roomCode: tvCode, tvMode: true });
      } else if (roomCode) {
        if (root.__SG?.launchQuizArena) root.__SG.launchQuizArena({ roomCode, tvMode: false });
        else this.open({ ...opts, roomCode, tvMode: false });
      }
    }
  };

  if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', () => root.QuizArena.checkDeepLink());
  } else {
    root.QuizArena.checkDeepLink();
  }
})(window);
