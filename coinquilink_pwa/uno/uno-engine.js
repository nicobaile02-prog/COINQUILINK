(function (root) {
  const U = (root.UNO3D = root.UNO3D || {});
  const {
    COLORS, PLAY_COLORS, AVATAR_TYPES, normalizeAvatar,
    createOfficialDeck, shuffleFisherYates, cardPoints, formatCardLabel
  } = U;

  function clone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  class UnoEngine {
    constructor() {
      this.state = {
        status: 'LOBBY',
        phase: 'LOBBY',
        turnNumber: 1,
        currentPlayerIdx: 0,
        direction: 1, // 1 = orario (↻), -1 = antiorario (↺)
        activeColor: 'rosso',
        players: [],
        drawPile: [],
        drawPileCount: 0,
        discardPile: [],
        drawnCardId: null,
        pendingWildCardId: null,
        unoVulnerableId: null,
        winnerId: null,
        rankings: [],
        log: []
      };
      this._events = [];
    }

    loadState(newState) {
      this.state = clone(newState);
    }

    getPlayer(id) {
      return this.state.players.find(p => p.id === id) || null;
    }

    getActivePlayer() {
      return this.state.players[this.state.currentPlayerIdx] || null;
    }

    getTopDiscard() {
      const pile = this.state.discardPile;
      return pile.length ? pile[pile.length - 1] : null;
    }

    addLog(msg) {
      this.state.log.unshift({ ts: Date.now(), msg });
      if (this.state.log.length > 40) this.state.log.length = 40;
    }

    _syncCounts() {
      this.state.drawPileCount = this.state.drawPile.length;
      for (const p of this.state.players) {
        if (Array.isArray(p.hand) && p.hand.length > 0) {
          p.handCount = p.hand.length;
        } else if (typeof p.handCount !== 'number') {
          p.handCount = 0;
        }
      }
    }

    _snapshot() {
      this._syncCounts();
      const evs = this._events.slice();
      this._events = [];
      return { state: clone(this.state), events: evs };
    }

    /**
     * Anti-Cheating Multiplayer:
     * Maschera le carte nelle mani degli altri giocatori lasciando solo `handCount`
     * e maschera il mazzo di pesca lasciando solo `drawPileCount`.
     */
    getSanitizedStateFor(viewerId) {
      this._syncCounts();
      const s = clone(this.state);
      s.drawPileCount = s.drawPile.length;
      s.drawPile = [];
      s.players = s.players.map(p => {
        const count = p.hand.length;
        if (p.id === viewerId || s.status === 'GAME_OVER') {
          return { ...p, handCount: count };
        }
        return { ...p, hand: [], handCount: count };
      });
      if (s.drawnCardId && s.players[s.currentPlayerIdx]?.id !== viewerId) {
        s.drawnCardId = null;
      }
      return s;
    }

    sanitizeEventsFor(events, viewerId) {
      return (events || []).map(ev => {
        if (ev.type === 'CARD_DRAWN' && ev.playerId !== viewerId) {
          return { type: 'CARD_DRAWN', playerId: ev.playerId, count: ev.count || 1 };
        }
        return clone(ev);
      });
    }

    // ========================================================================
    // PREPARAZIONE PARTITA (108 CARTE, FISHER-YATES, 7 CARTE A TESTA)
    // ========================================================================
    startGame(roster) {
      this._events = [];
      const deck = shuffleFisherYates(createOfficialDeck());
      const usedAvatars = new Set();

      const players = roster.map((r, idx) => {
        let avId = normalizeAvatar(r.token);
        if (usedAvatars.has(avId)) {
          const free = AVATAR_TYPES.find(a => !usedAvatars.has(a.id));
          if (free) avId = free.id;
        }
        usedAvatars.add(avId);
        const avMeta = AVATAR_TYPES.find(a => a.id === avId) || AVATAR_TYPES[idx % AVATAR_TYPES.length];
        const hand = [];
        for (let c = 0; c < 7; c++) hand.push(deck.pop());
        return {
          id: r.id,
          name: r.name || `Giocatore ${idx + 1}`,
          token: avMeta.id,
          emoji: avMeta.emoji,
          color: avMeta.color,
          isAI: !!r.isAI,
          hand,
          handCount: hand.length,
          saidUno: false
        };
      });

      // Scopri la prima carta NON-Jolly come base della pila scarti
      let firstCard = null;
      for (let i = deck.length - 1; i >= 0; i--) {
        if (deck[i].color !== 'wild') {
          firstCard = deck.splice(i, 1)[0];
          break;
        }
      }
      if (!firstCard) firstCard = deck.pop();

      this.state = {
        status: 'PLAYING',
        phase: 'PLAY',
        turnNumber: 1,
        currentPlayerIdx: 0,
        direction: 1,
        activeColor: firstCard.color === 'wild' ? 'rosso' : firstCard.color,
        players,
        drawPile: deck,
        drawPileCount: deck.length,
        discardPile: [firstCard],
        drawnCardId: null,
        pendingWildCardId: null,
        unoVulnerableId: null,
        winnerId: null,
        rankings: [],
        log: []
      };

      this.addLog(`🃏 Partita iniziata! Prima carta: ${formatCardLabel(firstCard)}.`);

      // Effetto iniziale se la prima carta scoperta è speciale
      if (firstCard.type === 'skip') {
        const skipped = this.state.players[0];
        this.addLog(`⊘ Carta iniziale Salta: ${skipped.name} salta il primo turno!`);
        this.state.currentPlayerIdx = this._nextIndex(0, 1);
      } else if (firstCard.type === 'reverse') {
        if (this.state.players.length === 2) {
          this.addLog(`⇄ Carta iniziale Inverti (2 giocatori): ${this.state.players[0].name} salta!`);
          this.state.currentPlayerIdx = 1;
        } else {
          this.state.direction = -1;
          this.addLog(`↺ Carta iniziale Inverti: si gioca in senso antiorario!`);
        }
      } else if (firstCard.type === 'draw2') {
        const target = this.state.players[0];
        this._drawCardsFor(target, 2);
        this.addLog(`+2 Carta iniziale Pesca Due: ${target.name} pesca 2 carte e salta!`);
        this.state.currentPlayerIdx = this._nextIndex(0, 1);
      }

      return this._snapshot();
    }

    _nextIndex(fromIdx, steps = 1) {
      const n = this.state.players.length;
      return ((fromIdx + this.state.direction * steps) % n + n) % n;
    }

    // ========================================================================
    // RIMESCOLAMENTO AUTOMATICO MAZZO DI PESCA
    // ========================================================================
    _ensureDrawPile() {
      if (this.state.drawPile.length > 0) return true;
      if (this.state.discardPile.length <= 1) return false;

      const top = this.state.discardPile.pop();
      const recycled = shuffleFisherYates(this.state.discardPile);
      this.state.discardPile = [top];
      this.state.drawPile = recycled;
      this.state.drawPileCount = recycled.length;
      this._events.push({ type: 'DECK_RESHUFFLED', count: recycled.length });
      this.addLog(`🔄 Mazzo esaurito: rimescolate ${recycled.length} carte dagli scarti!`);
      return true;
    }

    _drawCardsFor(player, count) {
      const drawn = [];
      for (let i = 0; i < count; i++) {
        if (!this._ensureDrawPile()) break;
        const card = this.state.drawPile.pop();
        if (card) {
          player.hand.push(card);
          drawn.push(card);
        }
      }
      player.handCount = player.hand.length;
      if (player.hand.length > 1) {
        player.saidUno = false;
        if (this.state.unoVulnerableId === player.id) this.state.unoVulnerableId = null;
      }
      if (drawn.length > 0) {
        this._events.push({ type: 'CARD_DRAWN', playerId: player.id, count: drawn.length, cards: drawn });
      }
      return drawn;
    }

    isCardPlayable(card) {
      if (!card) return false;
      if (card.color === 'wild') return true;
      const top = this.getTopDiscard();
      if (!top) return true;
      if (card.color === this.state.activeColor) return true;
      if (card.value === top.value) return true;
      return false;
    }

    getPlayableCards(playerId) {
      const p = this.getPlayer(playerId);
      if (!p || !Array.isArray(p.hand)) return [];
      if (this.state.phase === 'DRAWN_DECISION' && this.state.drawnCardId) {
        const c = p.hand.find(x => x.id === this.state.drawnCardId);
        return c && this.isCardPlayable(c) ? [c] : [];
      }
      return p.hand.filter(c => this.isCardPlayable(c));
    }

    // ========================================================================
    // DISPATCH AZIONI AUTOREVOLE
    // ========================================================================
    dispatch(action) {
      this._events = [];
      if (this.state.status !== 'PLAYING') return this._snapshot();
      const actor = this.getPlayer(action.playerId);
      if (!actor) return this._snapshot();

      // Azioni asincrone (UNO! e Contesta UNO!) consentite fuori turno
      if (action.type === 'CALL_UNO') {
        this._handleCallUno(actor);
        return this._snapshot();
      }
      if (action.type === 'CONTEST_UNO') {
        this._handleContestUno(actor);
        return this._snapshot();
      }

      const active = this.getActivePlayer();
      if (!active || active.id !== actor.id) return this._snapshot();

      switch (action.type) {
        case 'PLAY_CARD':
          this._handlePlayCard(actor, action.cardId, action.chosenColor);
          break;
        case 'CHOOSE_COLOR':
          this._handleChooseColor(actor, action.color);
          break;
        case 'DRAW_CARD':
          this._handleDrawCard(actor);
          break;
        case 'PASS_TURN':
          this._handlePassTurn(actor);
          break;
      }

      return this._snapshot();
    }

    _clearExpiredUnoVulnerability(actingPlayerId) {
      if (this.state.unoVulnerableId && this.state.unoVulnerableId !== actingPlayerId) {
        this.state.unoVulnerableId = null;
      }
    }

    _handleCallUno(player) {
      const active = this.getActivePlayer();
      const canArmAtTwo = player.hand.length === 2 && active && active.id === player.id;
      if (player.hand.length === 1 || canArmAtTwo) {
        if (!player.saidUno) {
          player.saidUno = true;
          if (this.state.unoVulnerableId === player.id) {
            this.state.unoVulnerableId = null;
          }
          this._events.push({ type: 'UNO_CALLED', playerId: player.id });
          this.addLog(`📣 ${player.name} grida UNO!`);
        }
      }
    }

    _handleContestUno(challenger) {
      const targetId = this.state.unoVulnerableId;
      if (!targetId || targetId === challenger.id) return;
      const target = this.getPlayer(targetId);
      if (!target || target.hand.length !== 1 || target.saidUno) {
        this.state.unoVulnerableId = null;
        return;
      }
      this.state.unoVulnerableId = null;
      this._drawCardsFor(target, 2);
      this._events.push({ type: 'UNO_CONTESTED', challengerId: challenger.id, targetId: target.id, penalty: 2 });
      this.addLog(`🚨 ${challenger.name} contesta UNO! ${target.name} pesca +2 carte di penalità!`);
    }

    _handlePlayCard(player, cardId, chosenColor) {
      if (this.state.phase !== 'PLAY' && this.state.phase !== 'DRAWN_DECISION') return;
      if (this.state.phase === 'DRAWN_DECISION' && cardId !== this.state.drawnCardId) return;

      const idx = player.hand.findIndex(c => c.id === cardId);
      if (idx < 0) return;
      const card = player.hand[idx];
      if (!this.isCardPlayable(card)) return;

      // Il giocatore successivo ha appena giocato: la finestra di contestazione precedente si chiude
      this._clearExpiredUnoVulnerability(player.id);

      player.hand.splice(idx, 1);
      player.handCount = player.hand.length;
      this.state.discardPile.push(card);
      this.state.drawnCardId = null;
      this.state.phase = 'PLAY';

      this._events.push({ type: 'CARD_PLAYED', playerId: player.id, card });

      // Controlla stato UNO!
      if (player.hand.length === 1) {
        if (!player.saidUno) {
          this.state.unoVulnerableId = player.id;
        }
      } else {
        player.saidUno = false;
        if (this.state.unoVulnerableId === player.id) this.state.unoVulnerableId = null;
      }

      // Se è un Jolly senza colore già scelto, chiedi il colore prima di completare
      if (card.color === 'wild' && !PLAY_COLORS.includes(chosenColor)) {
        if (player.hand.length === 0) {
          this.state.activeColor = 'rosso';
          this._finalizeGame(player);
          return;
        }
        this.state.pendingWildCardId = card.id;
        this.state.phase = 'CHOOSE_COLOR';
        return;
      }

      this._resolvePlayedCard(player, card, card.color === 'wild' ? chosenColor : card.color);
    }

    _handleChooseColor(player, color) {
      if (this.state.phase !== 'CHOOSE_COLOR' || !PLAY_COLORS.includes(color)) return;
      const top = this.getTopDiscard();
      this.state.pendingWildCardId = null;
      this.state.phase = 'PLAY';
      this._resolvePlayedCard(player, top, color);
    }

    _resolvePlayedCard(player, card, nextColor) {
      this.state.activeColor = nextColor;
      this._events.push({ type: 'COLOR_CHANGED', color: nextColor });

      // Vittoria immediata se il giocatore ha 0 carte
      if (player.hand.length === 0) {
        this.addLog(`🏆 ${player.name} gioca ${formatCardLabel(card)} e chiude la mano!`);
        this._finalizeGame(player);
        return;
      }

      const n = this.state.players.length;
      const nextIdx = this._nextIndex(this.state.currentPlayerIdx, 1);
      const nextPlayer = this.state.players[nextIdx];

      if (card.type === 'skip') {
        this.addLog(`⊘ ${player.name} gioca Salta ${COLORS[nextColor].label}: ${nextPlayer.name} salta il turno!`);
        this._events.push({ type: 'PLAYER_SKIPPED', playerId: nextPlayer.id });
        this._advanceTurn(2);
      } else if (card.type === 'reverse') {
        if (n === 2) {
          // Regola ufficiale 2 giocatori: Inverti agisce esattamente come Salta
          this.addLog(`⇄ ${player.name} gioca Inverti (2 giocatori = Salta!): tocca ancora a ${player.name}!`);
          this._events.push({ type: 'DIRECTION_CHANGED', direction: this.state.direction, twoPlayerSkip: true });
          this._advanceTurn(2);
        } else {
          this.state.direction *= -1;
          this.addLog(`${this.state.direction === 1 ? '↻' : '↺'} ${player.name} inverte il giro!`);
          this._events.push({ type: 'DIRECTION_CHANGED', direction: this.state.direction });
          this._advanceTurn(1);
        }
      } else if (card.type === 'draw2') {
        this._drawCardsFor(nextPlayer, 2);
        this.addLog(`+2 ${player.name} gioca Pesca Due! ${nextPlayer.name} pesca 2 carte e salta.`);
        this._events.push({ type: 'PLAYER_SKIPPED', playerId: nextPlayer.id, penalty: 2 });
        this._advanceTurn(2);
      } else if (card.type === 'wild4') {
        this._drawCardsFor(nextPlayer, 4);
        this.addLog(`+4 ${player.name} gioca Jolly +4 (${COLORS[nextColor].label})! ${nextPlayer.name} pesca 4 carte e salta.`);
        this._events.push({ type: 'PLAYER_SKIPPED', playerId: nextPlayer.id, penalty: 4 });
        this._advanceTurn(2);
      } else if (card.type === 'wild') {
        this.addLog(`🌈 ${player.name} gioca Jolly e sceglie ${COLORS[nextColor].label}!`);
        this._advanceTurn(1);
      } else {
        this.addLog(`🃏 ${player.name} gioca ${formatCardLabel(card)}.`);
        this._advanceTurn(1);
      }
    }

    _handleDrawCard(player) {
      if (this.state.phase !== 'PLAY') return;
      this._clearExpiredUnoVulnerability(player.id);

      const drawn = this._drawCardsFor(player, 1);
      if (!drawn.length) {
        this.addLog(`⚠️ Nessuna carta pescabile: ${player.name} passa.`);
        this._advanceTurn(1);
        return;
      }

      const card = drawn[0];
      if (this.isCardPlayable(card)) {
        this.state.drawnCardId = card.id;
        this.state.phase = 'DRAWN_DECISION';
        this.addLog(`🃏 ${player.name} pesca una carta giocabile!`);
      } else {
        this.addLog(`🃏 ${player.name} pesca 1 carta e passa il turno.`);
        this._advanceTurn(1);
      }
    }

    _handlePassTurn(player) {
      if (this.state.phase !== 'DRAWN_DECISION') return;
      this.state.drawnCardId = null;
      this.state.phase = 'PLAY';
      this.addLog(`⏭️ ${player.name} tiene la carta pescata e passa.`);
      this._advanceTurn(1);
    }

    _advanceTurn(steps = 1) {
      this.state.currentPlayerIdx = this._nextIndex(this.state.currentPlayerIdx, steps);
      this.state.turnNumber += 1;
      this.state.phase = 'PLAY';
      this.state.drawnCardId = null;
    }

    _finalizeGame(winner) {
      let totalWonPoints = 0;
      const breakdown = this.state.players.map(p => {
        const handPoints = p.hand.reduce((sum, c) => sum + cardPoints(c), 0);
        if (p.id !== winner.id) totalWonPoints += handPoints;
        return {
          id: p.id,
          name: p.name,
          emoji: p.emoji,
          color: p.color,
          isWinner: p.id === winner.id,
          cardsLeft: p.hand.length,
          handPoints
        };
      });

      const rankings = breakdown.map(r => ({
        ...r,
        score: r.isWinner ? totalWonPoints : -r.handPoints
      })).sort((a, b) => (b.isWinner ? 1 : 0) - (a.isWinner ? 1 : 0) || a.handPoints - b.handPoints);

      this.state.winnerId = winner.id;
      this.state.rankings = rankings;
      this.state.status = 'GAME_OVER';
      this.state.phase = 'GAME_OVER';
      this.state.unoVulnerableId = null;
      this._events.push({ type: 'GAME_OVER', winnerId: winner.id, totalWonPoints, rankings });
    }
  }

  // ============================================================================
  // INTELLIGENZA ARTIFICIALE BOT (chooseUnoAIAction)
  // ============================================================================
  function chooseBestColor(hand) {
    const counts = { rosso: 0, verde: 0, blu: 0, giallo: 0 };
    for (const c of hand) {
      if (counts[c.color] !== undefined) counts[c.color] += 1;
    }
    return PLAY_COLORS.slice().sort((a, b) => counts[b] - counts[a])[0] || 'rosso';
  }

  function chooseUnoAIAction(engine, aiId) {
    const s = engine.state;
    if (s.status !== 'PLAYING') return null;

    const ai = engine.getPlayer(aiId);
    if (!ai || !ai.isAI) return null;

    // Se l'AI è a 1 carta vulnerabile, si ricorda di premere UNO! con alta probabilità
    if (s.unoVulnerableId === aiId && Math.random() < 0.78) {
      return { type: 'CALL_UNO', playerId: aiId };
    }

    const active = engine.getActivePlayer();
    if (!active || active.id !== aiId) return null;

    if (s.phase === 'CHOOSE_COLOR') {
      return { type: 'CHOOSE_COLOR', playerId: aiId, color: chooseBestColor(ai.hand) };
    }

    if (s.phase === 'DRAWN_DECISION' && s.drawnCardId) {
      const drawn = ai.hand.find(c => c.id === s.drawnCardId);
      if (drawn && engine.isCardPlayable(drawn)) {
        const chosenColor = drawn.color === 'wild' ? chooseBestColor(ai.hand) : undefined;
        return { type: 'PLAY_CARD', playerId: aiId, cardId: drawn.id, chosenColor };
      }
      return { type: 'PASS_TURN', playerId: aiId };
    }

    const playable = engine.getPlayableCards(aiId);
    if (!playable.length) {
      return { type: 'DRAW_CARD', playerId: aiId };
    }

    // Se l'AI ha 2 carte e sta per scendere a 1, grida UNO! l'80% delle volte (20% dimentica per far contestare l'umano)
    if (ai.hand.length === 2 && !ai.saidUno && Math.random() < 0.80) {
      return { type: 'CALL_UNO', playerId: aiId };
    }

    // Priorità strategica: prima carte colorate di alto punteggio/azione, conserva Jolly/+4 per ultimi
    const nextIdx = engine._nextIndex(s.currentPlayerIdx, 1);
    const nextUrgent = (s.players[nextIdx]?.handCount || 7) <= 2;

    const scored = playable.map(card => {
      let score = cardPoints(card);
      if (card.color === 'wild') score -= 45;
      if (nextUrgent && (card.type === 'draw2' || card.type === 'skip' || card.type === 'wild4')) {
        score += 40;
      }
      return { card, score };
    }).sort((a, b) => b.score - a.score);

    const best = scored[0].card;
    const chosenColor = best.color === 'wild' ? chooseBestColor(ai.hand) : undefined;
    return { type: 'PLAY_CARD', playerId: aiId, cardId: best.id, chosenColor };
  }

  U.UnoEngine = UnoEngine;
  U.chooseUnoAIAction = chooseUnoAIAction;
})(window);
