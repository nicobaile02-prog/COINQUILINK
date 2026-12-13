(function (root) {
  const QZ = (root.QZ3D = root.QZ3D || {});
  const { CATEGORIES, ROUND_MODES, AVATAR_TYPES, normalizeAvatar, QUESTIONS } = QZ;

  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = a[i];
      a[i] = a[j];
      a[j] = tmp;
    }
    return a;
  }

  function clone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  const TOTAL_ROUNDS = 3;
  const QUESTIONS_PER_ROUND = 3;
  const VOTE_DURATION_MS = 10000;
  const INTRO_DURATION_MS = 2600;

  class QuizEngine {
    constructor() {
      this.state = this._emptyState();
      this._usedQuestionIds = new Set();
      this._events = [];
    }

    _emptyState() {
      return {
        status: 'LOBBY', // LOBBY | CATEGORY_VOTE | QUESTION_INTRO | ANSWERING | REVEAL | LEADERBOARD | PODIUM
        roomCode: '',
        players: [],
        roundIndex: 0,           // 0..2
        totalRounds: TOTAL_ROUNDS,
        questionInRound: 0,      // 0..2
        questionsPerRound: QUESTIONS_PER_ROUND,
        roundMode: ROUND_MODES[0],
        voteOptions: [],         // 3 categorie proposte
        votes: {},               // playerId -> catId
        voteStartedAt: 0,
        voteEndsAt: 0,
        chosenCategory: null,
        roundQuestions: [],      // 3 domande del round corrente (solo host)
        currentQuestion: null,   // { id, cat, q, a, ok }
        questionStartedAt: 0,
        questionEndsAt: 0,
        questionDurationMs: 15000,
        answers: {},             // playerId -> { choiceIdx, elapsedMs, correct, points }
        revealSummary: null,     // { okIdx, counts: [0,0,0,0], fastestId, fastestMs }
        rankings: []
      };
    }

    loadState(newState) {
      this.state = clone(newState);
    }

    getPlayer(id) {
      return this.state.players.find(p => p.id === id) || null;
    }

    /**
     * Sanitizza lo stato da inviare ai client durante ANSWERING
     * (nasconde la risposta corretta `ok` finché non si entra in REVEAL).
     */
    getPublicState() {
      const s = clone(this.state);
      s.roundQuestions = [];
      if (s.currentQuestion && (s.status === 'QUESTION_INTRO' || s.status === 'ANSWERING')) {
        s.currentQuestion = {
          id: s.currentQuestion.id,
          cat: s.currentQuestion.cat,
          q: s.currentQuestion.q,
          a: s.currentQuestion.a
        };
      }
      return s;
    }

    _snapshot() {
      const evs = this._events.slice();
      this._events = [];
      return { state: clone(this.state), events: evs };
    }

    // ========================================================================
    // GESTIONE GIOCATORI & DISCONNESSIONI
    // ========================================================================
    upsertPlayer({ id, name, token, isAI = false, peerId = null }) {
      this._events = [];
      const existing = this.getPlayer(id);
      const avId = normalizeAvatar(token);
      const avMeta = AVATAR_TYPES.find(a => a.id === avId) || AVATAR_TYPES[0];

      if (existing) {
        existing.name = name || existing.name;
        existing.token = avMeta.id;
        existing.emoji = avMeta.emoji;
        existing.color = avMeta.color;
        existing.connected = true;
        if (peerId) existing.peerId = peerId;
      } else {
        if (this.state.players.length >= 12) return this._snapshot();
        this.state.players.push({
          id,
          name: name || `Giocatore ${this.state.players.length + 1}`,
          token: avMeta.id,
          emoji: avMeta.emoji,
          color: avMeta.color,
          isAI: !!isAI,
          peerId,
          connected: true,
          score: 0,
          prevScore: 0,
          lastDelta: 0,
          streak: 0,
          maxStreak: 0,
          correctCount: 0
        });
        this._events.push({ type: 'PLAYER_JOINED', playerId: id });
      }
      return this._snapshot();
    }

    addBot() {
      const botNames = ['Luna AI', 'Milo AI', 'Koko AI', 'Zoe AI', 'Leo AI', 'Maya AI'];
      const usedNames = new Set(this.state.players.map(p => p.name));
      const usedAvs = new Set(this.state.players.map(p => p.token));
      const name = botNames.find(n => !usedNames.has(n)) || `Bot ${this.state.players.length + 1}`;
      const av = AVATAR_TYPES.find(a => !usedAvs.has(a.id)) || AVATAR_TYPES[this.state.players.length % AVATAR_TYPES.length];
      return this.upsertPlayer({
        id: 'bot_' + Math.random().toString(36).slice(2, 7),
        name,
        token: av.id,
        isAI: true
      });
    }

    removeBot(botId) {
      this._events = [];
      this.state.players = this.state.players.filter(p => p.id !== botId);
      return this._snapshot();
    }

    setPlayerConnected(playerIdOrPeerId, connected) {
      this._events = [];
      const p = this.state.players.find(x => x.id === playerIdOrPeerId || x.peerId === playerIdOrPeerId);
      if (p && !p.isAI) {
        p.connected = !!connected;
        this._events.push({ type: connected ? 'PLAYER_RECONNECTED' : 'PLAYER_DISCONNECTED', playerId: p.id });
        // Se stavamo aspettando solo lui in ANSWERING o CATEGORY_VOTE, sblocca subito
        if (!connected && this.state.status === 'ANSWERING' && this.allActiveAnswered()) {
          return this.revealCurrentQuestion();
        }
        if (!connected && this.state.status === 'CATEGORY_VOTE' && this.allActiveVoted()) {
          return this.finalizeCategoryVote();
        }
      }
      return this._snapshot();
    }

    getConnectedPlayers() {
      return this.state.players.filter(p => p.connected !== false);
    }

    allActiveVoted() {
      const active = this.getConnectedPlayers();
      return active.length > 0 && active.every(p => !!this.state.votes[p.id]);
    }

    allActiveAnswered() {
      const active = this.getConnectedPlayers();
      return active.length > 0 && active.every(p => !!this.state.answers[p.id]);
    }

    // ========================================================================
    // AVVIO PARTITA & NUOVA PARTITA (STESSI GIOCATORI)
    // ========================================================================
    startGame() {
      this._events = [];
      if (this.state.players.length === 0) return this._snapshot();
      this._usedQuestionIds.clear();

      for (const p of this.state.players) {
        p.score = 0;
        p.prevScore = 0;
        p.lastDelta = 0;
        p.streak = 0;
        p.maxStreak = 0;
        p.correctCount = 0;
      }

      this.state.roundIndex = 0;
      this.state.questionInRound = 0;
      this.state.rankings = [];
      return this._startCategoryVote();
    }

    rematchSamePlayers() {
      return this.startGame();
    }

    // ========================================================================
    // VOTAZIONE CATEGORIA (PRIMA DI OGNI ROUND)
    // ========================================================================
    _startCategoryVote() {
      const now = Date.now();
      const roundMode = ROUND_MODES[this.state.roundIndex] || ROUND_MODES[0];
      const options = shuffle(CATEGORIES).slice(0, 3);

      this.state.status = 'CATEGORY_VOTE';
      this.state.roundMode = roundMode;
      this.state.voteOptions = options;
      this.state.votes = {};
      this.state.voteStartedAt = now;
      this.state.voteEndsAt = now + VOTE_DURATION_MS;
      this.state.chosenCategory = null;
      this.state.currentQuestion = null;
      this.state.revealSummary = null;

      this._events.push({ type: 'CATEGORY_VOTE_STARTED', roundIndex: this.state.roundIndex, roundMode });
      return this._snapshot();
    }

    castCategoryVote(playerId, catId) {
      this._events = [];
      if (this.state.status !== 'CATEGORY_VOTE') return this._snapshot();
      const p = this.getPlayer(playerId);
      if (!p || !this.state.voteOptions.some(c => c.id === catId)) return this._snapshot();

      this.state.votes[playerId] = catId;
      this._events.push({ type: 'VOTE_CAST', playerId, catId });

      if (this.allActiveVoted()) {
        return this.finalizeCategoryVote();
      }
      return this._snapshot();
    }

    finalizeCategoryVote() {
      this._events = [];
      if (this.state.status !== 'CATEGORY_VOTE') return this._snapshot();

      const tally = {};
      for (const opt of this.state.voteOptions) tally[opt.id] = 0;
      for (const catId of Object.values(this.state.votes)) {
        if (tally[catId] !== undefined) tally[catId] += 1;
      }

      const maxVotes = Math.max(...Object.values(tally));
      const tied = this.state.voteOptions.filter(o => tally[o.id] === maxVotes);
      const chosen = tied[Math.floor(Math.random() * tied.length)] || this.state.voteOptions[0];

      this.state.chosenCategory = chosen;
      this.state.questionInRound = 0;

      // Pesca 3 domande inedite della categoria scelta
      let pool = QUESTIONS.filter(q => q.cat === chosen.id && !this._usedQuestionIds.has(q.id));
      if (pool.length < QUESTIONS_PER_ROUND) {
        pool = QUESTIONS.filter(q => q.cat === chosen.id);
      }
      const picked = shuffle(pool).slice(0, QUESTIONS_PER_ROUND);
      picked.forEach(q => this._usedQuestionIds.add(q.id));
      this.state.roundQuestions = picked;

      this._events.push({ type: 'CATEGORY_CHOSEN', category: chosen });
      return this._beginQuestionIntro();
    }

    // ========================================================================
    // INTRO DOMANDA -> ANSWERING (SINCRONIZZATO) -> REVEAL -> LEADERBOARD
    // ========================================================================
    _beginQuestionIntro() {
      const q = this.state.roundQuestions[this.state.questionInRound];
      if (!q) return this._finishMatch();

      this.state.status = 'QUESTION_INTRO';
      this.state.currentQuestion = clone(q);
      this.state.answers = {};
      this.state.revealSummary = null;
      this.state.questionDurationMs = (this.state.roundMode?.timeSec || 15) * 1000;
      this._events.push({ type: 'QUESTION_INTRO', questionIndex: this.state.questionInRound });
      return this._snapshot();
    }

    beginAnswering() {
      this._events = [];
      if (this.state.status !== 'QUESTION_INTRO') return this._snapshot();
      const now = Date.now();
      this.state.status = 'ANSWERING';
      this.state.questionStartedAt = now;
      this.state.questionEndsAt = now + this.state.questionDurationMs;
      this._events.push({
        type: 'ANSWERING_STARTED',
        startedAt: now,
        endsAt: this.state.questionEndsAt,
        durationMs: this.state.questionDurationMs
      });
      return this._snapshot();
    }

    submitAnswer(playerId, choiceIdx, clientTimestamp = null) {
      this._events = [];
      if (this.state.status !== 'ANSWERING') return this._snapshot();
      const p = this.getPlayer(playerId);
      if (!p || this.state.answers[playerId]) return this._snapshot();

      const idx = Number(choiceIdx);
      if (idx < 0 || idx > 3) return this._snapshot();

      const now = Date.now();
      const rawElapsed = now - this.state.questionStartedAt;
      const elapsedMs = Math.max(120, Math.min(this.state.questionDurationMs, rawElapsed));
      const remainingRatio = Math.max(0, 1 - elapsedMs / this.state.questionDurationMs);

      const q = this.state.currentQuestion;
      const correct = idx === q.ok;
      let points = 0;

      if (correct) {
        const nextStreak = p.streak + 1;
        const streakMult = 1 + Math.min(nextStreak - 1, 5) * 0.15; // fino a 1.75x
        const roundMult = this.state.roundMode?.mult || 1.0;
        const basePlusSpeed = 1000 + Math.round(remainingRatio * 500);
        points = Math.round(basePlusSpeed * streakMult * roundMult);
      }

      this.state.answers[playerId] = {
        choiceIdx: idx,
        elapsedMs,
        correct,
        points
      };
      this._events.push({ type: 'PLAYER_ANSWERED', playerId, totalAnswered: Object.keys(this.state.answers).length });

      // Passaggio anticipato a REVEAL appena tutti i giocatori connessi hanno risposto
      if (this.allActiveAnswered()) {
        return this.revealCurrentQuestion();
      }
      return this._snapshot();
    }

    revealCurrentQuestion() {
      this._events = [];
      if (this.state.status !== 'ANSWERING') return this._snapshot();

      const q = this.state.currentQuestion;
      const counts = [0, 0, 0, 0];
      let fastestId = null;
      let fastestMs = Infinity;

      for (const p of this.state.players) {
        p.prevScore = p.score;
        const ans = this.state.answers[p.id];
        if (ans && ans.choiceIdx >= 0 && ans.choiceIdx <= 3) {
          counts[ans.choiceIdx] += 1;
        }
        if (ans && ans.correct) {
          p.score += ans.points;
          p.lastDelta = ans.points;
          p.streak += 1;
          p.correctCount += 1;
          if (p.streak > p.maxStreak) p.maxStreak = p.streak;
          if (ans.elapsedMs < fastestMs) {
            fastestMs = ans.elapsedMs;
            fastestId = p.id;
          }
        } else {
          p.lastDelta = 0;
          p.streak = 0;
        }
      }

      this.state.revealSummary = {
        okIdx: q.ok,
        counts,
        fastestId,
        fastestMs: fastestId ? fastestMs : null
      };
      this.state.rankings = this._computeRankings();
      this.state.status = 'REVEAL';
      this._events.push({ type: 'QUESTION_REVEALED', summary: this.state.revealSummary });
      return this._snapshot();
    }

    showLeaderboard() {
      this._events = [];
      if (this.state.status !== 'REVEAL') return this._snapshot();
      this.state.rankings = this._computeRankings();
      this.state.status = 'LEADERBOARD';
      this._events.push({ type: 'LEADERBOARD_SHOWN' });
      return this._snapshot();
    }

    nextStepAfterLeaderboard() {
      this._events = [];
      if (this.state.status !== 'LEADERBOARD' && this.state.status !== 'REVEAL') return this._snapshot();

      if (this.state.questionInRound + 1 < QUESTIONS_PER_ROUND) {
        this.state.questionInRound += 1;
        return this._beginQuestionIntro();
      }
      if (this.state.roundIndex + 1 < TOTAL_ROUNDS) {
        this.state.roundIndex += 1;
        this.state.questionInRound = 0;
        return this._startCategoryVote();
      }
      return this._finishMatch();
    }

    _finishMatch() {
      this.state.rankings = this._computeRankings();
      this.state.status = 'PODIUM';
      this._events.push({ type: 'PODIUM_SHOWN', rankings: this.state.rankings });
      return this._snapshot();
    }

    _computeRankings() {
      return this.state.players
        .slice()
        .sort((a, b) => b.score - a.score || b.correctCount - a.correctCount || b.maxStreak - a.maxStreak)
        .map((p, idx) => ({
          rank: idx + 1,
          id: p.id,
          name: p.name,
          emoji: p.emoji,
          color: p.color,
          score: p.score,
          prevScore: p.prevScore,
          lastDelta: p.lastDelta,
          streak: p.streak,
          maxStreak: p.maxStreak,
          correctCount: p.correctCount,
          connected: p.connected !== false
        }));
    }
  }

  // Helper AI per voti e risposte realistiche nei test in solitaria
  function chooseQuizAIVote(engine, botId) {
    const opts = engine.state.voteOptions || [];
    if (!opts.length) return null;
    return opts[Math.floor(Math.random() * opts.length)].id;
  }

  function chooseQuizAIAnswer(engine, botId) {
    const q = engine.state.currentQuestion;
    if (!q) return 0;
    // I bot rispondono correttamente ~68% delle volte
    if (Math.random() < 0.68) return q.ok;
    const wrong = [0, 1, 2, 3].filter(i => i !== q.ok);
    return wrong[Math.floor(Math.random() * wrong.length)];
  }

  QZ.QUIZ_CONFIG = { TOTAL_ROUNDS, QUESTIONS_PER_ROUND, VOTE_DURATION_MS, INTRO_DURATION_MS };
  QZ.QuizEngine = QuizEngine;
  QZ.chooseQuizAIVote = chooseQuizAIVote;
  QZ.chooseQuizAIAnswer = chooseQuizAIAnswer;
})(window);
