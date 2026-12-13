(function (root) {
  const GL = (root.GL3D = root.GL3D || {});
  const {
    BOARD_TILES, CAREER_CARDS, HOUSE_CARDS, ACTION_CARDS,
    LIFE_TOKEN_POOL, CAR_TYPES, normalizeCarToken, formatEur
  } = GL;

  const INITIAL_CASH = 200000;
  const TUITION_COST = 100000;
  const LOAN_AMOUNT = 20000;
  const LOAN_REPAY = 25000;
  const SPIN_WIN_PRIZE = 50000;
  const WEDDING_LUXURY_COST = 30000;
  const WEDDING_GIFT = 10000;
  const BABY_BONUS = 10000;
  const COUNTRY_ESTATE_BONUS = 60000;
  const MILLIONAIRE_VILLA_BONUS = 100000;

  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function cloneState(s) { return JSON.parse(JSON.stringify(s)); }

  class LifeEngine {
    constructor() {
      this.state = {
        status: 'LOBBY', phase: 'LOBBY', mapId: 'classic_city', turnNumber: 1, currentPlayerIdx: 0,
        players: [], lastSpin: null,
        decks: { careersGrad: [], careersBase: [], houses: [], actions: [], lifeTokens: [] },
        pendingChoice: null, pendingAction: null, pendingSpinToWin: null, rankings: [], log: []
      };
      this._events = [];
    }

    loadState(newState) { this.state = cloneState(newState); }
    getPlayer(id) { return this.state.players.find(p => p.id === id) || null; }
    getActivePlayer() { return this.state.players[this.state.currentPlayerIdx] || null; }

    addLog(msg) {
      this.state.log.unshift({ ts: Date.now(), msg });
      if (this.state.log.length > 40) this.state.log.length = 40;
    }

    adjustCash(player, delta, reason = '') {
      const amount = Math.round(Number(delta) || 0);
      if (!player || amount === 0) return;
      if (amount < 0 && player.cash + amount < 0) {
        const shortfall = -(player.cash + amount);
        const loansNeeded = Math.ceil(shortfall / LOAN_AMOUNT);
        const loanTotal = loansNeeded * LOAN_AMOUNT;
        player.loans += loansNeeded;
        player.cash += loanTotal;
        this._events.push({ type: 'LOAN_TAKEN', playerId: player.id, count: loansNeeded, amount: loanTotal });
        this._events.push({
          type: 'BALANCE_CHANGED', playerId: player.id, delta: loanTotal,
          balance: player.cash, reason: `Prestito Bancario (${loansNeeded}x)`
        });
        this.addLog(`🏦 ${player.name} ottiene ${loansNeeded} prestit${loansNeeded > 1 ? 'i' : 'o'} (+${formatEur(loanTotal)})`);
      }
      player.cash += amount;
      this._events.push({ type: 'BALANCE_CHANGED', playerId: player.id, delta: amount, balance: player.cash, reason });
    }

    awardLifeToken(player, count = 1) {
      for (let i = 0; i < count; i++) {
        if (!this.state.decks.lifeTokens.length) this.state.decks.lifeTokens = shuffle(LIFE_TOKEN_POOL);
        player.lifeTokens.push(this.state.decks.lifeTokens.pop());
      }
      this._events.push({ type: 'LIFE_TOKEN_GAINED', playerId: player.id, count });
    }

    drawCareers(degreeRequired, count = 2) {
      const key = degreeRequired ? 'careersGrad' : 'careersBase';
      const source = CAREER_CARDS.filter(c => c.degreeRequired === degreeRequired);
      const out = [];
      for (let i = 0; i < count; i++) {
        if (!this.state.decks[key].length) this.state.decks[key] = shuffle(source.map(c => c.id));
        const id = this.state.decks[key].pop();
        const card = CAREER_CARDS.find(c => c.id === id);
        if (card) out.push({ ...card });
      }
      return out;
    }

    drawHouses(count = 2) {
      const out = [];
      for (let i = 0; i < count; i++) {
        if (!this.state.decks.houses.length) {
          const ownedIds = new Set(this.state.players.flatMap(p => p.houses.map(h => h.id)));
          const avail = HOUSE_CARDS.filter(h => !ownedIds.has(h.id));
          this.state.decks.houses = shuffle((avail.length ? avail : HOUSE_CARDS).map(h => h.id));
        }
        const id = this.state.decks.houses.pop();
        const card = HOUSE_CARDS.find(h => h.id === id);
        if (card) out.push({ ...card });
      }
      return out;
    }

    drawActionCard() {
      if (!this.state.decks.actions.length) this.state.decks.actions = shuffle(ACTION_CARDS.map(a => a.id));
      const id = this.state.decks.actions.pop();
      return { ...ACTION_CARDS.find(a => a.id === id) };
    }

    startGame(roster, opts = {}) {
      const chosenMap = GL.normalizeMapId ? GL.normalizeMapId(opts.mapId) : (opts.mapId || 'classic_city');
      this._events = [];
      const usedCars = new Set();
      const players = roster.map((r, idx) => {
        let carId = normalizeCarToken(r.token);
        if (usedCars.has(carId)) {
          const free = CAR_TYPES.find(c => !usedCars.has(c.id));
          if (free) carId = free.id;
        }
        usedCars.add(carId);
        const carMeta = CAR_TYPES.find(c => c.id === carId) || CAR_TYPES[idx % CAR_TYPES.length];
        return {
          id: r.id, name: r.name || `Giocatore ${idx + 1}`, token: carMeta.id, color: carMeta.color,
          isAI: !!r.isAI, cash: INITIAL_CASH, loans: 0, tileId: 0, chosenNext: null,
          started: false, hasDegree: false, career: null, spouse: false, children: 0,
          houses: [], lifeTokens: [], retired: false, retirementPlace: null
        };
      });

      this.state = {
        status: 'PLAYING', phase: 'START_CHOICE', mapId: chosenMap, turnNumber: 1, currentPlayerIdx: 0,
        players, lastSpin: null,
        decks: {
          careersGrad: shuffle(CAREER_CARDS.filter(c => c.degreeRequired).map(c => c.id)),
          careersBase: shuffle(CAREER_CARDS.filter(c => !c.degreeRequired).map(c => c.id)),
          houses: shuffle(HOUSE_CARDS.map(h => h.id)),
          actions: shuffle(ACTION_CARDS.map(a => a.id)),
          lifeTokens: shuffle(LIFE_TOKEN_POOL)
        },
        pendingChoice: null, pendingAction: null, pendingSpinToWin: null, rankings: [], log: []
      };
      this.addLog(`🚗 Partita iniziata! Capitale iniziale: ${formatEur(INITIAL_CASH)} ciascuno.`);
      return this._snapshot();
    }

    _snapshot() {
      const evs = this._events.slice();
      this._events = [];
      return { state: cloneState(this.state), events: evs };
    }

    dispatch(action) {
      this._events = [];
      if (this.state.status !== 'PLAYING') return this._snapshot();
      const active = this.getActivePlayer();
      if (!active || (action.playerId && action.playerId !== active.id)) return this._snapshot();

      switch (action.type) {
        case 'TAKE_LOAN':         this._handleTakeLoan(active); break;
        case 'REPAY_LOAN':        this._handleRepayLoan(active); break;
        case 'CHOOSE_START_PATH': this._handleStartPath(active, action.path); break;
        case 'CHOOSE_CAREER':     this._handleChooseCareer(active, action.careerId, action.keepRaise); break;
        case 'SPIN_WHEEL':        this._handleSpinMove(active, action.spin); break;
        case 'RESOLVE_ACTION':    this._handleResolveAction(active); break;
        case 'SPIN_TO_WIN_PLAY':  this._handleSpinToWin(active, action.numbers, action.spin); break;
        case 'CHOOSE_MARRIAGE':   this._handleMarriage(active, action.style); break;
        case 'CHOOSE_BRANCH':     this._handleChooseBranch(active, action.branchIdx); break;
        case 'CHOOSE_HOUSE':      this._handleChooseHouse(active, action.houseId); break;
        case 'CHOOSE_RETIREMENT': this._handleRetirement(active, action.place); break;
      }
      return this._snapshot();
    }

    _handleTakeLoan(player) {
      player.loans += 1;
      player.cash += LOAN_AMOUNT;
      this._events.push({ type: 'LOAN_TAKEN', playerId: player.id, count: 1, amount: LOAN_AMOUNT });
      this._events.push({ type: 'BALANCE_CHANGED', playerId: player.id, delta: LOAN_AMOUNT, balance: player.cash, reason: 'Prestito Bancario' });
      this.addLog(`🏦 ${player.name} chiede un prestito (+${formatEur(LOAN_AMOUNT)})`);
    }

    _handleRepayLoan(player) {
      if (player.loans <= 0 || player.cash < LOAN_REPAY) return;
      player.loans -= 1;
      player.cash -= LOAN_REPAY;
      this._events.push({ type: 'BALANCE_CHANGED', playerId: player.id, delta: -LOAN_REPAY, balance: player.cash, reason: 'Estinzione Prestito' });
      this.addLog(`✅ ${player.name} estingue un prestito (-${formatEur(LOAN_REPAY)})`);
    }

    _handleStartPath(player, path) {
      if (this.state.phase !== 'START_CHOICE') return;
      player.started = true;
      if (path === 'uni') {
        player.chosenNext = 1;
        this.adjustCash(player, -TUITION_COST, 'Tasse Universitarie');
        this.addLog(`🎓 ${player.name} sceglie l'Università (-${formatEur(TUITION_COST)})`);
        this.state.phase = 'TURN_START';
      } else {
        player.chosenNext = 11;
        this.state.pendingChoice = { kind: 'START_CAREER', options: this.drawCareers(false, 2) };
        this.state.phase = 'CHOOSE_CAREER';
        this.addLog(`💼 ${player.name} sceglie Lavoro Subito!`);
      }
    }

    _handleChooseCareer(player, careerId, keepRaise = false) {
      if (this.state.phase !== 'CHOOSE_CAREER' || !this.state.pendingChoice) return;
      const choice = this.state.pendingChoice;
      if (keepRaise && player.career) {
        const nextSal = Math.min(player.career.maxSalary, player.career.salary + 20000);
        const diff = nextSal - player.career.salary;
        player.career.salary = nextSal;
        this.addLog(`📈 ${player.name} ottiene un aumento di ${formatEur(diff)}! Stipendio: ${formatEur(nextSal)}`);
      } else {
        const picked = choice.options.find(c => c.id === careerId) || choice.options[0];
        if (picked) {
          player.career = { ...picked };
          if (choice.kind === 'GRAD_CAREER') player.hasDegree = true;
          this.addLog(`👔 ${player.name} diventa ${picked.title} (${formatEur(picked.salary)})`);
        }
      }
      const wasStart = choice.kind === 'START_CAREER';
      this.state.pendingChoice = null;
      if (wasStart) this.state.phase = 'TURN_START';
      else this._advanceTurn();
    }

    _handleSpinMove(player, forcedSpin) {
      if (this.state.phase !== 'TURN_START') return;
      const spin = (forcedSpin >= 1 && forcedSpin <= 10) ? Math.round(forcedSpin) : (Math.floor(Math.random() * 10) + 1);
      this.state.lastSpin = spin;
      this._events.push({ type: 'WHEEL_SPUN', playerId: player.id, spin, mode: 'move' });
      this.addLog(`🎡 ${player.name} gira la ruota: esce ${spin}!`);

      const path = [player.tileId];
      let currId = player.tileId;
      let stoppedOnStop = false;

      for (let step = 0; step < spin; step++) {
        const currTile = BOARD_TILES[currId];
        if (!currTile || !currTile.next || !currTile.next.length) break;
        let nextId;
        if (player.chosenNext !== null && currTile.next.includes(player.chosenNext)) {
          nextId = player.chosenNext;
          player.chosenNext = null;
        } else {
          nextId = currTile.next[0];
        }
        currId = nextId;
        path.push(currId);
        const tile = BOARD_TILES[currId];

        if (tile.type === 'payday' && player.career) {
          this.adjustCash(player, player.career.salary, 'Giorno di Paga');
          this._events.push({ type: 'PAYDAY', playerId: player.id, amount: player.career.salary });
          this.addLog(`💶 Giorno di Paga! ${player.name} incassa ${formatEur(player.career.salary)}`);
        }
        if (tile.isStop) { stoppedOnStop = true; break; }
      }

      const fromId = player.tileId;
      player.tileId = currId;
      this._events.push({ type: 'CAR_MOVED', playerId: player.id, from: fromId, to: currId, path, stoppedOnStop });
      this._resolveLanding(player, BOARD_TILES[currId]);
    }

    _resolveLanding(player, tile) {
      if (!tile) { this._advanceTurn(); return; }
      switch (tile.type) {
        case 'payday': this._advanceTurn(); break;
        case 'action': {
          const card = this.drawActionCard();
          this.state.pendingAction = { kind: 'ACTION_CARD', playerId: player.id, tileLabel: tile.label, card };
          this.state.phase = 'ACTION_MODAL';
          this._events.push({ type: 'ACTION_DRAWN', playerId: player.id, card, tileLabel: tile.label });
          break;
        }
        case 'baby':
        case 'twins': {
          const count = tile.babies || (tile.type === 'twins' ? 2 : 1);
          const bonus = count * BABY_BONUS;
          const card = {
            id: 'baby_' + tile.id,
            title: count === 2 ? 'Sono nati due Gemelli!' : 'Fiocco in Arrivo!',
            icon: count === 2 ? '👶👶' : '👶',
            delta: bonus, type: 'baby', babies: count,
            text: count === 2
              ? `Doppia festa in auto! Aggiungi 2 peg figli, ricevi ${formatEur(bonus)} di bonus bebè e un Gettone Vita!`
              : `Benvenuto in famiglia! Aggiungi 1 peg figlio nell'auto, ricevi ${formatEur(bonus)} di bonus bebè e un Gettone Vita!`
          };
          this.state.pendingAction = { kind: 'BABY_EVENT', playerId: player.id, tileLabel: tile.label, card };
          this.state.phase = 'ACTION_MODAL';
          this._events.push({ type: 'ACTION_DRAWN', playerId: player.id, card, tileLabel: tile.label });
          break;
        }
        case 'spin_to_win':
          this.state.pendingSpinToWin = { playerId: player.id, prize: SPIN_WIN_PRIZE };
          this.state.phase = 'SPIN_TO_WIN_PICK';
          this.addLog(`🎯 ${player.name} atterra su Gira per Vincere (${formatEur(SPIN_WIN_PRIZE)})!`);
          break;
        case 'stop_grad':
          this.state.pendingChoice = { kind: 'GRAD_CAREER', options: this.drawCareers(true, 2) };
          this.state.phase = 'CHOOSE_CAREER';
          this.addLog(`🎓 ${player.name} si laurea! Sceglie tra 2 Carriere Laureate.`);
          break;
        case 'stop_marriage':
          this.state.phase = 'MARRIAGE_CHOICE';
          this.addLog(`💍 ${player.name} arriva allo STOP Matrimonio!`);
          break;
        case 'stop_family':
          this.state.pendingChoice = {
            kind: 'BRANCH', tileId: tile.id,
            options: tile.next.map((nextId, idx) => ({
              branchIdx: idx, nextId,
              label: tile.branchLabels?.[idx] || `Percorso ${idx + 1}`,
              desc: tile.branchDescs?.[idx] || ''
            }))
          };
          this.state.phase = 'CHOOSE_BRANCH';
          break;
        case 'stop_house':
          this.state.pendingChoice = { kind: 'HOUSE', options: this.drawHouses(2) };
          this.state.phase = 'HOUSE_CHOICE';
          this.addLog(`🏡 ${player.name} visita l'agenzia immobiliare!`);
          break;
        case 'stop_career':
          this.state.pendingChoice = {
            kind: 'CAREER_BOOST', options: this.drawCareers(player.hasDegree, 2),
            canKeepRaise: !!player.career && player.career.salary < player.career.maxSalary
          };
          this.state.phase = 'CHOOSE_CAREER';
          this.addLog(`📈 ${player.name} arriva allo STOP Scatto Carriera!`);
          break;
        case 'retire':
          this.state.phase = 'RETIRE_CHOICE';
          this.addLog(`🏆 ${player.name} raggiunge la Pensione!`);
          break;
        default: this._advanceTurn();
      }
    }

    _handleResolveAction(player) {
      if (this.state.phase !== 'ACTION_MODAL' || !this.state.pendingAction) return;
      const { card } = this.state.pendingAction;
      this.state.pendingAction = null;

      if (card.type === 'baby') {
        player.children += card.babies;
        this.adjustCash(player, card.delta, card.title);
        this.awardLifeToken(player, 1);
        this._events.push({ type: 'PEGS_UPDATED', playerId: player.id, spouse: player.spouse, children: player.children });
      } else if (card.type === 'collect_all') {
        const others = this.state.players.filter(p => p.id !== player.id);
        let total = 0;
        for (const o of others) { this.adjustCash(o, -card.delta, `Regalo a ${player.name}`); total += card.delta; }
        if (total > 0) this.adjustCash(player, total, card.title);
        this.awardLifeToken(player, 1);
      } else if (card.type === 'pay_all') {
        const others = this.state.players.filter(p => p.id !== player.id);
        const each = Math.abs(card.delta);
        const total = each * others.length;
        if (total > 0) this.adjustCash(player, -total, card.title);
        for (const o of others) this.adjustCash(o, each, `Regalo da ${player.name}`);
        this.awardLifeToken(player, 1);
      } else {
        this.adjustCash(player, card.delta, card.title);
        this.awardLifeToken(player, 1);
      }
      this._advanceTurn();
    }

    _handleSpinToWin(player, numbers, forcedSpin) {
      if (this.state.phase !== 'SPIN_TO_WIN_PICK') return;
      const picks = Array.isArray(numbers)
        ? [...new Set(numbers.map(n => Math.round(n)).filter(n => n >= 1 && n <= 10))].slice(0, 2)
        : [3, 7];
      const spin = (forcedSpin >= 1 && forcedSpin <= 10) ? Math.round(forcedSpin) : (Math.floor(Math.random() * 10) + 1);

      this.state.lastSpin = spin;
      this.state.pendingSpinToWin = null;
      this._events.push({ type: 'WHEEL_SPUN', playerId: player.id, spin, mode: 'spin_to_win', picks });

      const won = picks.includes(spin);
      if (won) {
        this.adjustCash(player, SPIN_WIN_PRIZE, 'Gira per Vincere!');
        this._events.push({ type: 'SPIN_TO_WIN_RESULT', playerId: player.id, won: true, spin, picks, prize: SPIN_WIN_PRIZE });
        this.addLog(`🎊 Gira per Vincere: esce ${spin}! ${player.name} vince ${formatEur(SPIN_WIN_PRIZE)}!`);
      } else {
        this._events.push({ type: 'SPIN_TO_WIN_RESULT', playerId: player.id, won: false, spin, picks, prize: 0 });
        this.addLog(`😅 Gira per Vincere: esce ${spin} (scelti ${picks.join(' e ')}). Ritenta!`);
      }
      this._advanceTurn();
    }

    _handleMarriage(player, style) {
      if (this.state.phase !== 'MARRIAGE_CHOICE') return;
      player.spouse = true;
      if (style === 'luxury') {
        this.adjustCash(player, -WEDDING_LUXURY_COST, 'Matrimonio Sfarzoso');
        this.awardLifeToken(player, 2);
      } else {
        this.awardLifeToken(player, 1);
      }
      const others = this.state.players.filter(p => p.id !== player.id);
      let gifts = 0;
      for (const o of others) { this.adjustCash(o, -WEDDING_GIFT, `Regalo nozze a ${player.name}`); gifts += WEDDING_GIFT; }
      if (gifts > 0) this.adjustCash(player, gifts, 'Regali di Nozze');
      this._events.push({ type: 'PEGS_UPDATED', playerId: player.id, spouse: true, children: player.children });
      this._advanceTurn();
    }

    _handleChooseBranch(player, branchIdx) {
      if (this.state.phase !== 'CHOOSE_BRANCH' || !this.state.pendingChoice) return;
      const opt = this.state.pendingChoice.options[branchIdx] || this.state.pendingChoice.options[0];
      player.chosenNext = opt.nextId;
      this.state.pendingChoice = null;
      this.addLog(`🧭 ${player.name} sceglie: ${opt.label}`);
      this._advanceTurn();
    }

    _handleChooseHouse(player, houseId) {
      if (this.state.phase !== 'HOUSE_CHOICE' || !this.state.pendingChoice) return;
      const options = this.state.pendingChoice.options || [];
      this.state.pendingChoice = null;
      if (houseId) {
        const house = options.find(h => h.id === houseId);
        if (house) {
          this.adjustCash(player, -house.price, `Acquisto ${house.title}`);
          player.houses.push({ ...house });
          this.addLog(`🏡 ${player.name} acquista ${house.title} (${formatEur(house.price)})`);
        }
      } else {
        this.addLog(`👋 ${player.name} passa l'acquisto casa.`);
      }
      this._advanceTurn();
    }

    _handleRetirement(player, place) {
      if (this.state.phase !== 'RETIRE_CHOICE') return;
      player.retired = true;
      player.retirementPlace = place === 'villa' ? 'villa' : 'tenuta';
      if (player.retirementPlace === 'tenuta') {
        this.adjustCash(player, COUNTRY_ESTATE_BONUS, 'Rendita Tenuta di Campagna');
        this.addLog(`🌿 ${player.name} sceglie Tenuta di Campagna (+${formatEur(COUNTRY_ESTATE_BONUS)})`);
      } else {
        this.addLog(`🏰 ${player.name} entra nella Villa dei Milionari!`);
      }
      if (this.state.players.every(p => p.retired)) this._finalizeGame();
      else this._advanceTurn();
    }

    _advanceTurn() {
      const n = this.state.players.length;
      if (this.state.players.every(p => p.retired)) { this._finalizeGame(); return; }
      let nextIdx = this.state.currentPlayerIdx;
      for (let i = 1; i <= n; i++) {
        const cand = (this.state.currentPlayerIdx + i) % n;
        if (!this.state.players[cand].retired) {
          nextIdx = cand;
          if (cand <= this.state.currentPlayerIdx) this.state.turnNumber += 1;
          break;
        }
      }
      this.state.currentPlayerIdx = nextIdx;
      const nextPlayer = this.state.players[nextIdx];
      this.state.phase = nextPlayer.started ? 'TURN_START' : 'START_CHOICE';
    }

    _finalizeGame() {
      const villaPlayers = this.state.players.filter(p => p.retirementPlace === 'villa');
      let maxVillaTokens = -1;
      for (const vp of villaPlayers) {
        if (vp.lifeTokens.length > maxVillaTokens) maxVillaTokens = vp.lifeTokens.length;
      }

      const rankings = this.state.players.map(p => {
        const housesTotal = p.houses.reduce((sum, h) => sum + h.sellValue, 0);
        const tokensTotal = p.lifeTokens.reduce((sum, v) => sum + v, 0);
        const loansCost = p.loans * LOAN_REPAY;
        const villaBonus = (p.retirementPlace === 'villa' && p.lifeTokens.length === maxVillaTokens && maxVillaTokens > 0)
          ? MILLIONAIRE_VILLA_BONUS : 0;
        const netWorth = p.cash + housesTotal + tokensTotal + villaBonus - loansCost;

        return {
          id: p.id, name: p.name, color: p.color, token: p.token,
          cash: p.cash, housesCount: p.houses.length, housesTotal,
          lifeTokens: p.lifeTokens.slice(), tokensTotal,
          loans: p.loans, loansCost, retirementPlace: p.retirementPlace,
          villaBonus, children: p.children, spouse: p.spouse,
          careerTitle: p.career?.title || 'Nessuna', netWorth
        };
      }).sort((a, b) => b.netWorth - a.netWorth);

      this.state.rankings = rankings;
      this.state.status = 'GAME_OVER';
      this.state.phase = 'GAME_OVER';
      this._events.push({ type: 'GAME_OVER', rankings });
    }
  }

  function chooseLifeAIAction(engine, aiId) {
    const s = engine.state;
    const p = engine.getActivePlayer();
    if (!p || p.id !== aiId || !p.isAI || s.status !== 'PLAYING') return null;

    switch (s.phase) {
      case 'START_CHOICE':
        return { type: 'CHOOSE_START_PATH', playerId: aiId, path: Math.random() < 0.55 ? 'uni' : 'work' };
      case 'TURN_START':
        if (p.loans > 0 && p.cash >= LOAN_REPAY + 60000) return { type: 'REPAY_LOAN', playerId: aiId };
        return { type: 'SPIN_WHEEL', playerId: aiId };
      case 'CHOOSE_CAREER': {
        const ch = s.pendingChoice;
        if (!ch) return null;
        const best = ch.options.slice().sort((a, b) => b.salary - a.salary)[0];
        if (ch.canKeepRaise && p.career && (p.career.salary + 20000) >= (best?.salary || 0)) {
          return { type: 'CHOOSE_CAREER', playerId: aiId, keepRaise: true };
        }
        return { type: 'CHOOSE_CAREER', playerId: aiId, careerId: best?.id };
      }
      case 'ACTION_MODAL':
        return { type: 'RESOLVE_ACTION', playerId: aiId };
      case 'SPIN_TO_WIN_PICK': {
        const n1 = Math.floor(Math.random() * 10) + 1;
        let n2 = Math.floor(Math.random() * 10) + 1;
        while (n2 === n1) n2 = (n2 % 10) + 1;
        return { type: 'SPIN_TO_WIN_PLAY', playerId: aiId, numbers: [n1, n2] };
      }
      case 'MARRIAGE_CHOICE':
        return { type: 'CHOOSE_MARRIAGE', playerId: aiId, style: p.cash >= 90000 ? 'luxury' : 'simple' };
      case 'CHOOSE_BRANCH':
        return { type: 'CHOOSE_BRANCH', playerId: aiId, branchIdx: p.cash < 120000 ? 1 : (Math.random() < 0.55 ? 0 : 1) };
      case 'HOUSE_CHOICE': {
        const opts = (s.pendingChoice?.options || []).slice().sort((a, b) => (b.sellValue - b.price) - (a.sellValue - a.price));
        const affordable = opts.find(h => h.price <= p.cash + 40000);
        return { type: 'CHOOSE_HOUSE', playerId: aiId, houseId: affordable ? affordable.id : null };
      }
      case 'RETIRE_CHOICE':
        return { type: 'CHOOSE_RETIREMENT', playerId: aiId, place: p.lifeTokens.length >= 4 ? 'villa' : 'tenuta' };
      default:
        return null;
    }
  }

  GL.LIFE_CONSTANTS = {
    INITIAL_CASH, TUITION_COST, LOAN_AMOUNT, LOAN_REPAY,
    SPIN_WIN_PRIZE, WEDDING_LUXURY_COST, WEDDING_GIFT,
    BABY_BONUS, COUNTRY_ESTATE_BONUS, MILLIONAIRE_VILLA_BONUS
  };
  GL.LifeEngine = LifeEngine;
  GL.chooseLifeAIAction = chooseLifeAIAction;
})(window);
