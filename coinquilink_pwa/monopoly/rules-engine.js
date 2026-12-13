(function (root) {
  const MP = (root.MP3D = root.MP3D || {});
  const { SPACES, COLOR_GROUPS, CHANCE_CARDS, CHEST_CARDS } = MP;

  const clone = (o) => JSON.parse(JSON.stringify(o));

  function shuffle(arr) {
    const copy = [...arr];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  class MonopolyEngine {
    constructor(initialState = null) {
      this.state = initialState ? clone(initialState) : this.createEmptyState();
      this.events = [];
    }

    createEmptyState() {
      const properties = {};
      for (const s of SPACES) {
        if (s.price) properties[s.id] = { ownerId: null, houses: 0, mortgaged: false };
      }
      return {
        status: 'LOBBY',
        players: [],
        properties,
        chanceDeck: shuffle((MP.mazzoImprevisti || CHANCE_CARDS).map(c => c.id)),
        chestDeck: shuffle((MP.mazzoProbabilita || CHEST_CARDS).map(c => c.id)),
        housesAvailable: 32,
        hotelsAvailable: 12,
        turnIndex: 0,
        phase: 'ROLL',
        lastDice: [1, 1],
        doublesCount: 0,
        canRollAgain: false,
        pendingSpace: null,
        pendingDebt: null,
        auction: null,
        pendingTrade: null,
        pendingCard: null,
        pendingDiceSum: 0,
        lastCard: null,
        winnerId: null,
        log: [],
        version: 0
      };
    }

    loadState(state) {
      this.state = clone(state);
    }

    /**
     * Aggiorna in modo atomico il saldo di un giocatore nello stato
     * ed emette BALANCE_CHANGED per sincronizzare istantaneamente l'HUD.
     */
    adjustCash(player, delta, reason = '') {
      if (!player) return 0;
      const amount = Math.round(Number(delta) || 0);
      if (amount === 0) return 0;
      const prev = Number(player.cash) || 0;
      const next = Math.max(0, prev + amount);
      const actualDelta = next - prev;
      player.cash = next;
      if (actualDelta !== 0) {
        this.emit('BALANCE_CHANGED', {
          playerId: player.id,
          delta: actualDelta,
          balance: player.cash,
          reason
        });
      }
      return actualDelta;
    }

    startGame(playerConfigs) {
      this.state = this.createEmptyState();
      this.state.status = 'PLAYING';
      this.state.players = playerConfigs.map((cfg, idx) => ({
        id: cfg.id,
        name: cfg.name,
        token: cfg.token,
        colorIndex: idx % 6,
        isAI: !!cfg.isAI,
        cash: 1500,
        position: 0,
        inJail: false,
        jailTurns: 0,
        goojfCards: [],
        bankrupt: false
      }));
      this.pushLog(`Partita iniziata con ${this.state.players.length} giocatori!`);
      this.state.version++;
      return this.snapshot();
    }

    snapshot() {
      const evs = this.events;
      this.events = [];
      return { state: clone(this.state), events: evs };
    }

    pushLog(msg) {
      this.state.log.unshift({ t: Date.now(), msg });
      if (this.state.log.length > 40) this.state.log.pop();
    }

    emit(type, payload = {}) {
      this.events.push({ type, ...payload });
    }

    getPlayer(id) {
      return this.state.players.find(p => p.id === id);
    }

    getActivePlayer() {
      return this.state.players[this.state.turnIndex];
    }

    ownsFullGroup(playerId, group) {
      const ids = COLOR_GROUPS[group]?.ids || [];
      return ids.length > 0 && ids.every(id => this.state.properties[id].ownerId === playerId);
    }

    groupHasMortgaged(group) {
      return COLOR_GROUPS[group].ids.some(id => this.state.properties[id].mortgaged);
    }

    groupHasHouses(group) {
      return COLOR_GROUPS[group].ids.some(id => this.state.properties[id].houses > 0);
    }

    canBuildOn(playerId, spaceId) {
      const space = SPACES[spaceId];
      const prop = this.state.properties[spaceId];
      const player = this.getPlayer(playerId);
      if (!space || space.type !== 'property' || !prop || !player) return false;
      if (prop.ownerId !== playerId || !this.ownsFullGroup(playerId, space.group)) return false;
      if (this.groupHasMortgaged(space.group)) return false;
      if (prop.houses >= 5 || player.cash < space.houseCost) return false;

      const minHouses = Math.min(...COLOR_GROUPS[space.group].ids.map(id => this.state.properties[id].houses));
      if (prop.houses > minHouses) return false;

      if (prop.houses === 4) return this.state.hotelsAvailable > 0;
      return this.state.housesAvailable > 0;
    }

    canSellOn(playerId, spaceId) {
      const space = SPACES[spaceId];
      const prop = this.state.properties[spaceId];
      if (!space || space.type !== 'property' || !prop) return false;
      if (prop.ownerId !== playerId || prop.houses <= 0) return false;
      const maxHouses = Math.max(...COLOR_GROUPS[space.group].ids.map(id => this.state.properties[id].houses));
      if (prop.houses < maxHouses) return false;
      if (prop.houses === 5 && this.state.housesAvailable < 4) return false;
      return true;
    }

    canMortgage(playerId, spaceId) {
      const space = SPACES[spaceId];
      const prop = this.state.properties[spaceId];
      if (!space?.price || !prop || prop.ownerId !== playerId || prop.mortgaged) return false;
      if (space.type === 'property' && this.groupHasHouses(space.group)) return false;
      return true;
    }

    canUnmortgage(playerId, spaceId) {
      const space = SPACES[spaceId];
      const prop = this.state.properties[spaceId];
      const player = this.getPlayer(playerId);
      if (!space?.price || !prop || !player || prop.ownerId !== playerId || !prop.mortgaged) return false;
      const cost = Math.ceil(space.mortgage * 1.1);
      return player.cash >= cost;
    }

    calculateRent(spaceId, diceSum, specialMult = 1) {
      const space = SPACES[spaceId];
      const prop = this.state.properties[spaceId];
      if (!prop || !prop.ownerId || prop.mortgaged) return 0;

      if (space.type === 'railroad') {
        const count = [5, 15, 25, 35].filter(id => this.state.properties[id].ownerId === prop.ownerId).length;
        return 25 * Math.pow(2, count - 1) * specialMult;
      }
      if (space.type === 'utility') {
        const count = [12, 28].filter(id => this.state.properties[id].ownerId === prop.ownerId).length;
        const mult = specialMult > 1 ? specialMult : (count === 2 ? 10 : 4);
        return diceSum * mult;
      }
      if (space.type === 'property') {
        if (prop.houses === 0 && this.ownsFullGroup(prop.ownerId, space.group)) {
          return space.rent[0] * 2;
        }
        return space.rent[prop.houses];
      }
      return 0;
    }

    dispatch(action) {
      if (this.state.status !== 'PLAYING') return this.snapshot();
      const active = this.getActivePlayer();
      const actor = this.getPlayer(action.playerId || active.id);
      if (!actor || actor.bankrupt) return this.snapshot();

      switch (action.type) {
        case 'ROLL_DICE':
          if (actor.id !== active.id) break;
          if (this.state.phase !== 'ROLL' && !(this.state.phase === 'ACTION' && this.state.canRollAgain)) break;
          this.handleRoll(actor, action.dice);
          break;

        case 'JAIL_PAY':
          if (actor.id !== active.id || this.state.phase !== 'ROLL' || !actor.inJail) break;
          if (actor.cash >= 50) {
            this.adjustCash(actor, -50, 'Cauzione Prigione');
            actor.inJail = false;
            actor.jailTurns = 0;
            this.pushLog(`${actor.name} paga 50 € ed esce di Prigione.`);
            this.emit('SFX', { name: 'cash' });
          }
          break;

        case 'JAIL_USE_CARD':
          if (actor.id !== active.id || this.state.phase !== 'ROLL' || !actor.inJail) break;
          if (actor.goojfCards.length > 0) {
            const card = actor.goojfCards.pop();
            const isImprevisti = card.mazzo === 'imprevisti' || card.deck === 'chance';
            if (isImprevisti) this.state.chanceDeck.push(card.id);
            else this.state.chestDeck.push(card.id);
            actor.inJail = false;
            actor.jailTurns = 0;
            this.pushLog(`${actor.name} ha usato Uscite gratis di prigione!`);
          }
          break;

        case 'BUY_PROPERTY':
          if (actor.id !== active.id || this.state.phase !== 'DECISION') break;
          this.handleBuy(actor);
          break;

        case 'DECLINE_PROPERTY':
          if (actor.id !== active.id || this.state.phase !== 'DECISION') break;
          this.startAuction(this.state.pendingSpace);
          break;

        case 'AUCTION_BID':
          if (this.state.phase !== 'AUCTION') break;
          this.handleAuctionBid(actor, action.amount);
          break;

        case 'AUCTION_PASS':
          if (this.state.phase !== 'AUCTION') break;
          this.handleAuctionPass(actor);
          break;

        case 'BUILD_HOUSE':
          if (this.canBuildOn(actor.id, action.spaceId)) {
            const sp = SPACES[action.spaceId];
            const prop = this.state.properties[action.spaceId];
            this.adjustCash(actor, -sp.houseCost, `Costruzione su ${sp.name}`);
            if (prop.houses === 4) {
              prop.houses = 5;
              this.state.housesAvailable += 4;
              this.state.hotelsAvailable -= 1;
              this.pushLog(`${actor.name} costruisce un Albergo su ${sp.name} (-${sp.houseCost} €).`);
            } else {
              prop.houses += 1;
              this.state.housesAvailable -= 1;
              this.pushLog(`${actor.name} costruisce una casa su ${sp.name} (-${sp.houseCost} €).`);
            }
            this.emit('BUILD_UPDATED');
          }
          break;

        case 'SELL_HOUSE':
          if (this.canSellOn(actor.id, action.spaceId)) {
            const sp = SPACES[action.spaceId];
            const prop = this.state.properties[action.spaceId];
            const refund = Math.floor(sp.houseCost / 2);
            this.adjustCash(actor, refund, `Vendita edificio su ${sp.name}`);
            if (prop.houses === 5) {
              prop.houses = 4;
              this.state.hotelsAvailable += 1;
              this.state.housesAvailable -= 4;
              this.pushLog(`${actor.name} vende l'Albergo su ${sp.name} (+${refund} €).`);
            } else {
              prop.houses -= 1;
              this.state.housesAvailable += 1;
              this.pushLog(`${actor.name} vende una casa su ${sp.name} (+${refund} €).`);
            }
            this.emit('BUILD_UPDATED');
          }
          break;

        case 'MORTGAGE':
          if (this.canMortgage(actor.id, action.spaceId)) {
            const sp = SPACES[action.spaceId];
            this.state.properties[action.spaceId].mortgaged = true;
            this.adjustCash(actor, sp.mortgage, `Ipoteca ${sp.name}`);
            this.pushLog(`${actor.name} ipoteca ${sp.name} (+${sp.mortgage} €).`);
          }
          break;

        case 'UNMORTGAGE':
          if (this.canUnmortgage(actor.id, action.spaceId)) {
            const sp = SPACES[action.spaceId];
            const cost = Math.ceil(sp.mortgage * 1.1);
            this.state.properties[action.spaceId].mortgaged = false;
            this.adjustCash(actor, -cost, `Disipoteca ${sp.name}`);
            this.pushLog(`${actor.name} disipoteca ${sp.name} (-${cost} €).`);
          }
          break;

        case 'PROPOSE_TRADE':
          if (!this.state.pendingTrade && action.trade && action.trade.toId !== actor.id) {
            if (this.validateTrade(actor.id, action.trade)) {
              const sanitized = {
                id: 'tr_' + Date.now(),
                fromId: actor.id,
                toId: action.trade.toId,
                offerCash: Math.max(0, Math.round(Number(action.trade.offerCash) || 0)),
                requestCash: Math.max(0, Math.round(Number(action.trade.requestCash) || 0)),
                offerProps: [...new Set((action.trade.offerProps || []).map(Number))],
                requestProps: [...new Set((action.trade.requestProps || []).map(Number))],
                offerCards: Math.max(0, Math.round(Number(action.trade.offerCards) || 0)),
                requestCards: Math.max(0, Math.round(Number(action.trade.requestCards) || 0))
              };
              this.state.pendingTrade = sanitized;
              const target = this.getPlayer(sanitized.toId);
              this.pushLog(`${actor.name} ha inviato una proposta di scambio a ${target.name}.`);
            }
          }
          break;

        case 'RESPOND_TRADE':
          if (this.state.pendingTrade && this.state.pendingTrade.toId === actor.id) {
            this.resolveTrade(!!action.accept);
          }
          break;

        case 'PAY_DEBT':
          if (this.state.phase === 'DEBT' && this.state.pendingDebt?.playerId === actor.id) {
            const debt = this.state.pendingDebt;
            if (actor.cash >= debt.amount) {
              this.adjustCash(actor, -debt.amount, debt.reason);
              if (debt.payAllAmount) {
                const others = this.state.players.filter(p => !p.bankrupt && p.id !== actor.id);
                others.forEach(o => this.adjustCash(o, debt.payAllAmount, debt.reason));
              } else if (debt.creditorId) {
                const cred = this.getPlayer(debt.creditorId);
                if (cred && !cred.bankrupt) this.adjustCash(cred, debt.amount, debt.reason);
              }
              this.pushLog(`${actor.name} salda il debito di ${debt.amount} € (${debt.reason}).`);
              const afterMove = debt.afterDebtMove;
              this.state.pendingDebt = null;
              if (afterMove) {
                actor.inJail = false;
                actor.jailTurns = 0;
                this.advancePlayer(actor, afterMove, afterMove);
              } else {
                this.state.phase = 'ACTION';
              }
            }
          }
          break;

        case 'DECLARE_BANKRUPTCY':
          if (this.state.phase === 'DEBT' && this.state.pendingDebt?.playerId === actor.id) {
            this.handleBankruptcy(actor, this.state.pendingDebt.creditorId, !!this.state.pendingDebt.payAllAmount);
          }
          break;

        case 'RESOLVE_CARD':
        case 'DISMISS_CARD':
          if (this.state.phase === 'CARD' && this.state.pendingCard) {
            const card = this.state.pendingCard;
            const diceSum = this.state.pendingDiceSum || (this.state.lastDice[0] + this.state.lastDice[1]);
            this.state.pendingCard = null;
            this.state.lastCard = null;
            this.applicaEffettoCarta(actor, card, diceSum);
          } else {
            this.state.lastCard = null;
          }
          break;

        case 'END_TURN':
          if (actor.id !== active.id || this.state.phase !== 'ACTION') break;
          if (this.state.canRollAgain && !actor.inJail) break;
          this.advanceTurn();
          break;
      }

      this.state.version++;
      return this.snapshot();
    }

    handleRoll(player, forcedDice) {
      const d1 = forcedDice ? forcedDice[0] : (1 + Math.floor(Math.random() * 6));
      const d2 = forcedDice ? forcedDice[1] : (1 + Math.floor(Math.random() * 6));
      const sum = d1 + d2;
      const isDoubles = d1 === d2;

      this.state.lastDice = [d1, d2];
      this.state.pendingDiceSum = sum;
      this.state.canRollAgain = false;
      this.emit('DICE_ROLLED', { playerId: player.id, dice: [d1, d2] });

      if (player.inJail) {
        if (isDoubles) {
          player.inJail = false;
          player.jailTurns = 0;
          this.pushLog(`${player.name} ha fatto doppio (${d1}+${d2}) ed esce di Prigione!`);
          this.advancePlayer(player, sum, sum);
        } else {
          player.jailTurns += 1;
          if (player.jailTurns >= 3) {
            this.pushLog(`${player.name} ha fallito il 3° tentativo in Prigione — paga 50 €.`);
            if (player.cash >= 50) {
              this.adjustCash(player, -50, 'Cauzione Prigione');
              player.inJail = false;
              player.jailTurns = 0;
              this.advancePlayer(player, sum, sum);
            } else {
              this.chargePlayer(player, 50, null, 'Cauzione Prigione', sum);
            }
          } else {
            this.pushLog(`${player.name} ha tirato ${d1}+${d2} — resta in Prigione (${player.jailTurns}/3).`);
            this.state.phase = 'ACTION';
          }
        }
        return;
      }

      this.pushLog(`${player.name} ha tirato ${d1}+${d2} (${sum}).`);
      this.advancePlayer(player, sum, sum);
    }

    advancePlayer(player, steps, diceSum, specialMult = 1) {
      const from = player.position;
      const to = (from + steps + 40) % 40;
      if (steps > 0 && from + steps >= 40) {
        this.adjustCash(player, 200, 'Passaggio dal VIA!');
        this.pushLog(`${player.name} passa dal VIA! e ritira +200 €.`);
      }
      player.position = to;
      this.emit('TOKEN_MOVED', { playerId: player.id, from, to, direct: steps < 0 });
      this.resolveSpace(player, diceSum, specialMult);
    }

    movePlayerTo(player, target, collectGo, diceSum, specialMult = 1) {
      const from = player.position;
      if (collectGo && target <= from) {
        this.adjustCash(player, 200, 'Passaggio dal VIA!');
        this.pushLog(`${player.name} passa dal VIA! e ritira +200 €.`);
      }
      player.position = target;
      this.emit('TOKEN_MOVED', { playerId: player.id, from, to: target, direct: false });
      this.resolveSpace(player, diceSum, specialMult);
    }

    sendToJail(player) {
      const from = player.position;
      player.position = 10;
      player.inJail = true;
      player.jailTurns = 0;
      this.state.canRollAgain = false;
      this.state.doublesCount = 0;
      this.emit('TOKEN_MOVED', { playerId: player.id, from, to: 10, direct: true });
    }

    resolveSpace(player, diceSum, specialMult = 1) {
      const space = SPACES[player.position];
      switch (space.type) {
        case 'go':
        case 'jail':
        case 'free':
          this.state.phase = 'ACTION';
          break;

        case 'gotojail':
          this.pushLog(`${player.name} finisce su Andate in Prigione!`);
          this.sendToJail(player);
          this.state.phase = 'ACTION';
          break;

        case 'tax':
          this.pushLog(`${player.name} paga ${space.amount} € per ${space.name}.`);
          this.chargePlayer(player, space.amount, null, space.name);
          break;

        case 'chance':
          this.drawCard(player, 'chance', diceSum);
          break;

        case 'chest':
          this.drawCard(player, 'chest', diceSum);
          break;

        case 'property':
        case 'railroad':
        case 'utility': {
          const prop = this.state.properties[space.id];
          if (!prop.ownerId) {
            this.state.pendingSpace = space.id;
            this.state.phase = 'DECISION';
          } else if (prop.ownerId === player.id) {
            this.state.phase = 'ACTION';
          } else if (prop.mortgaged) {
            this.pushLog(`${space.name} è ipotecata — nessun affitto dovuto.`);
            this.state.phase = 'ACTION';
          } else {
            const rent = this.calculateRent(space.id, diceSum, specialMult);
            const owner = this.getPlayer(prop.ownerId);
            this.pushLog(`${player.name} deve ${rent} € di affitto a ${owner.name} (${space.name}).`);
            this.chargePlayer(player, rent, owner.id, `Affitto: ${space.name}`);
          }
          break;
        }
      }
    }

    pescaCarta(tipoMazzo) {
      const isImprevisti = tipoMazzo === 'imprevisti' || tipoMazzo === 'chance';
      const deckIds = isImprevisti ? this.state.chanceDeck : this.state.chestDeck;
      const source = isImprevisti ? (MP.mazzoImprevisti || CHANCE_CARDS) : (MP.mazzoProbabilita || CHEST_CARDS);

      const cardId = deckIds.shift();
      const card = source.find(c => c.id === cardId);

      if (card && card.tipo !== 'goojf') {
        deckIds.push(cardId);
      }

      return { ...card };
    }

    drawCard(player, deckName, diceSum) {
      const tipoMazzo = deckName === 'chance' ? 'imprevisti' : 'probabilita';
      const card = this.pescaCarta(tipoMazzo);

      this.state.pendingCard = card;
      this.state.pendingDiceSum = diceSum;
      this.state.lastCard = card;
      this.state.phase = 'CARD';

      const nomeMazzo = tipoMazzo === 'imprevisti' ? 'Imprevisti' : 'Probabilità';
      this.pushLog(`${player.name} pesca ${nomeMazzo}: ${card.testo}`);
      this.emit('CARD_DRAWN', { playerId: player.id, card });
    }

    applicaEffettoCarta(player, card, diceSum) {
      switch (card.tipo) {
        case 'moveTo':
          this.movePlayerTo(player, card.target, !!card.extra?.passaDalVia, diceSum);
          break;

        case 'moveRel':
          this.advancePlayer(player, card.valore, diceSum);
          break;

        case 'nearest': {
          const isRailroad = card.extra?.categoria === 'railroad';
          const targets = isRailroad ? [5, 15, 25, 35] : [12, 28];
          const next = targets.find(t => t > player.position) ?? targets[0];
          const prop = this.state.properties[next];

          let effectiveDiceSum = diceSum;
          if (!isRailroad && prop?.ownerId && prop.ownerId !== player.id && !prop.mortgaged) {
            const u1 = 1 + Math.floor(Math.random() * 6);
            const u2 = 1 + Math.floor(Math.random() * 6);
            effectiveDiceSum = u1 + u2;
            this.state.lastDice = [u1, u2];
            this.pushLog(`${player.name} tira i dadi per la Società: ${u1}+${u2} = ${effectiveDiceSum} (paga ${effectiveDiceSum * 10} €).`);
            this.emit('DICE_ROLLED', { playerId: player.id, dice: [u1, u2] });
          }

          this.movePlayerTo(player, next, true, effectiveDiceSum, card.extra?.moltiplicatore || 1);
          break;
        }

        case 'cash':
          if (card.valore >= 0) {
            this.adjustCash(player, card.valore, card.testo);
            this.state.phase = 'ACTION';
          } else {
            this.chargePlayer(player, -card.valore, null, card.testo);
          }
          break;

        case 'goojf':
          player.goojfCards.push({
            id: card.id,
            mazzo: card.mazzo,
            deck: card.mazzo === 'imprevisti' ? 'chance' : 'chest'
          });
          this.state.phase = 'ACTION';
          break;

        case 'jail':
          this.sendToJail(player);
          this.state.phase = 'ACTION';
          break;

        case 'repairs': {
          let caseTotali = 0;
          let alberghiTotali = 0;
          for (const prop of Object.values(this.state.properties)) {
            if (prop.ownerId === player.id) {
              if (prop.houses === 5) alberghiTotali++;
              else caseTotali += prop.houses;
            }
          }
          const costoTotale = caseTotali * card.extra.casa + alberghiTotali * card.extra.albergo;
          if (costoTotale > 0) {
            this.chargePlayer(player, costoTotale, null, `Manutenzione edifici (${caseTotali} case, ${alberghiTotali} alberghi)`);
          } else {
            this.state.phase = 'ACTION';
          }
          break;
        }

        case 'payAll': {
          const altri = this.state.players.filter(p => !p.bankrupt && p.id !== player.id);
          const totale = altri.length * card.valore;
          if (player.cash >= totale) {
            this.adjustCash(player, -totale, 'Presidente CdA');
            altri.forEach(o => this.adjustCash(o, card.valore, `Bonus da ${player.name}`));
            this.state.phase = 'ACTION';
          } else {
            this.chargePlayer(player, totale, null, card.testo, null, card.valore);
          }
          break;
        }

        case 'collectAll': {
          const altri = this.state.players.filter(p => !p.bankrupt && p.id !== player.id);
          let raccolto = 0;
          altri.forEach(o => {
            const quota = Math.min(o.cash, card.valore);
            if (quota > 0) {
              this.adjustCash(o, -quota, `Regalo compleanno a ${player.name}`);
              raccolto += quota;
            }
          });
          if (raccolto > 0) {
            this.adjustCash(player, raccolto, 'Compleanno');
          }
          this.state.phase = 'ACTION';
          break;
        }
      }
    }

    chargePlayer(player, amount, creditorId, reason, afterDebtMove = null, payAllAmount = 0) {
      if (player.cash >= amount) {
        this.adjustCash(player, -amount, reason);
        if (payAllAmount) {
          const others = this.state.players.filter(p => !p.bankrupt && p.id !== player.id);
          others.forEach(o => this.adjustCash(o, payAllAmount, reason));
        } else if (creditorId) {
          const cred = this.getPlayer(creditorId);
          if (cred && !cred.bankrupt) this.adjustCash(cred, amount, reason);
        }
        if (afterDebtMove) {
          player.inJail = false;
          player.jailTurns = 0;
          this.advancePlayer(player, afterDebtMove, afterDebtMove);
        } else {
          this.state.phase = 'ACTION';
        }
      } else {
        this.state.pendingDebt = { playerId: player.id, amount, creditorId, reason, afterDebtMove, payAllAmount };
        this.state.phase = 'DEBT';
      }
    }

    handleBuy(player) {
      const space = SPACES[this.state.pendingSpace];
      if (!space || player.cash < space.price) return;
      this.adjustCash(player, -space.price, `Acquisto ${space.name}`);
      this.state.properties[space.id].ownerId = player.id;
      this.state.pendingSpace = null;
      this.state.phase = 'ACTION';
      this.pushLog(`${player.name} acquista ${space.name} per ${space.price} €.`);
      this.emit('BUILD_UPDATED');
    }

    startAuction(spaceId) {
      const activeBidders = this.state.players.filter(p => !p.bankrupt).map(p => p.id);
      this.state.pendingSpace = null;
      this.state.auction = {
        spaceId,
        highestBid: 0,
        highestBidderId: null,
        activeBidders,
        currentBidderIdx: 0
      };
      this.state.phase = 'AUCTION';
      this.pushLog(`Asta aperta per ${SPACES[spaceId].name}!`);
    }

    handleAuctionBid(player, amount) {
      const auc = this.state.auction;
      if (!auc || auc.activeBidders[auc.currentBidderIdx] !== player.id) return;
      const minBid = Math.max(10, auc.highestBid + 10);
      if (amount < minBid || amount > player.cash) return;

      auc.highestBid = amount;
      auc.highestBidderId = player.id;
      this.pushLog(`${player.name} offre ${amount} € per ${SPACES[auc.spaceId].name}.`);
      auc.currentBidderIdx = (auc.currentBidderIdx + 1) % auc.activeBidders.length;
      this.checkAuctionEnd();
    }

    handleAuctionPass(player) {
      const auc = this.state.auction;
      if (!auc || auc.activeBidders[auc.currentBidderIdx] !== player.id) return;
      auc.activeBidders.splice(auc.currentBidderIdx, 1);
      if (auc.activeBidders.length > 0) {
        auc.currentBidderIdx = auc.currentBidderIdx % auc.activeBidders.length;
      }
      this.checkAuctionEnd();
    }

    checkAuctionEnd() {
      const auc = this.state.auction;
      if (!auc) return;
      const oneLeftAndWinner = auc.activeBidders.length === 1 && auc.highestBidderId === auc.activeBidders[0];
      if (auc.activeBidders.length === 0 || oneLeftAndWinner) {
        if (auc.highestBidderId) {
          const winner = this.getPlayer(auc.highestBidderId);
          this.adjustCash(winner, -auc.highestBid, `Asta ${SPACES[auc.spaceId].name}`);
          this.state.properties[auc.spaceId].ownerId = winner.id;
          this.pushLog(`${winner.name} vince ${SPACES[auc.spaceId].name} all'asta per ${auc.highestBid} €!`);
          this.emit('BUILD_UPDATED');
        } else {
          this.pushLog(`Nessuna offerta — ${SPACES[auc.spaceId].name} resta alla Banca.`);
        }
        this.state.auction = null;
        this.state.phase = 'ACTION';
      }
    }

    validateTrade(fromId, t) {
      const from = this.getPlayer(fromId);
      const to = this.getPlayer(t.toId);
      if (!from || !to || from.bankrupt || to.bankrupt || fromId === t.toId) return false;

      const offerCash = Math.round(Number(t.offerCash) || 0);
      const requestCash = Math.round(Number(t.requestCash) || 0);
      if (offerCash < 0 || requestCash < 0) return false;
      if (offerCash > from.cash || requestCash > to.cash) return false;

      const offerProps = [...new Set((t.offerProps || []).map(Number))];
      const reqProps = [...new Set((t.requestProps || []).map(Number))];
      for (const id of offerProps) {
        const sp = SPACES[id];
        if (!sp || this.state.properties[id]?.ownerId !== fromId) return false;
        if (sp.type === 'property' && this.groupHasHouses(sp.group)) return false;
      }
      for (const id of reqProps) {
        const sp = SPACES[id];
        if (!sp || this.state.properties[id]?.ownerId !== to.id) return false;
        if (sp.type === 'property' && this.groupHasHouses(sp.group)) return false;
      }

      const offerCards = Math.round(Number(t.offerCards) || 0);
      const requestCards = Math.round(Number(t.requestCards) || 0);
      if (offerCards < 0 || requestCards < 0) return false;
      if (offerCards > from.goojfCards.length || requestCards > to.goojfCards.length) return false;

      // Impedisce scambi completamente vuoti (0 € e 0 beni da entrambi i lati)
      const hasAnyOffer = offerCash > 0 || offerProps.length > 0 || offerCards > 0;
      const hasAnyRequest = requestCash > 0 || reqProps.length > 0 || requestCards > 0;
      if (!hasAnyOffer && !hasAnyRequest) return false;

      return true;
    }

    resolveTrade(accept) {
      const t = this.state.pendingTrade;
      this.state.pendingTrade = null;
      const from = this.getPlayer(t.fromId);
      const to = this.getPlayer(t.toId);
      if (!accept || !this.validateTrade(t.fromId, t)) {
        this.pushLog(`${to.name} ha rifiutato lo scambio di ${from.name}.`);
        return;
      }
      const offerCash = Math.round(Number(t.offerCash) || 0);
      const requestCash = Math.round(Number(t.requestCash) || 0);
      const netFrom = requestCash - offerCash;
      if (netFrom !== 0) {
        this.adjustCash(from, netFrom, `Scambio con ${to.name}`);
        this.adjustCash(to, -netFrom, `Scambio con ${from.name}`);
      }
      (t.offerProps || []).forEach(id => { this.state.properties[id].ownerId = to.id; });
      (t.requestProps || []).forEach(id => { this.state.properties[id].ownerId = from.id; });
      for (let i = 0; i < (t.offerCards || 0); i++) to.goojfCards.push(from.goojfCards.pop());
      for (let i = 0; i < (t.requestCards || 0); i++) from.goojfCards.push(to.goojfCards.pop());
      this.pushLog(`Scambio completato tra ${from.name} e ${to.name}!`);
      this.emit('BUILD_UPDATED');
    }

    handleBankruptcy(player, creditorId, isPayAll = false) {
      player.bankrupt = true;
      const creditor = creditorId ? this.getPlayer(creditorId) : null;
      const remainingCash = Math.max(0, player.cash);
      if (remainingCash > 0) {
        this.adjustCash(player, -remainingCash, 'Bancarotta');
      }

      if (creditor && !creditor.bankrupt) {
        if (remainingCash > 0) this.adjustCash(creditor, remainingCash, `Bancarotta ${player.name}`);
        while (player.goojfCards.length) creditor.goojfCards.push(player.goojfCards.pop());
        for (const prop of Object.values(this.state.properties)) {
          if (prop.ownerId === player.id) {
            if (prop.houses === 5) { this.state.hotelsAvailable++; prop.houses = 0; }
            else if (prop.houses > 0) { this.state.housesAvailable += prop.houses; prop.houses = 0; }
            prop.ownerId = creditor.id;
          }
        }
        this.pushLog(`${player.name} è in bancarotta! Beni trasferiti a ${creditor.name}.`);
      } else {
        if (isPayAll && remainingCash > 0) {
          const others = this.state.players.filter(p => !p.bankrupt && p.id !== player.id);
          const share = others.length ? Math.floor(remainingCash / others.length) : 0;
          if (share > 0) {
            others.forEach(o => this.adjustCash(o, share, `Liquidazione ${player.name}`));
          }
        }
        while (player.goojfCards.length) {
          const card = player.goojfCards.pop();
          const isImprevisti = card.mazzo === 'imprevisti' || card.deck === 'chance';
          if (isImprevisti) this.state.chanceDeck.push(card.id);
          else this.state.chestDeck.push(card.id);
        }
        for (const prop of Object.values(this.state.properties)) {
          if (prop.ownerId === player.id) {
            if (prop.houses === 5) this.state.hotelsAvailable++;
            else this.state.housesAvailable += prop.houses;
            prop.ownerId = null;
            prop.houses = 0;
            prop.mortgaged = false;
          }
        }
        this.pushLog(`${player.name} è in bancarotta verso la Banca.`);
      }
      this.state.pendingDebt = null;
      this.emit('BUILD_UPDATED');

      const alive = this.state.players.filter(p => !p.bankrupt);
      if (alive.length <= 1) {
        this.state.status = 'GAME_OVER';
        this.state.phase = 'GAME_OVER';
        this.state.winnerId = alive[0]?.id || null;
        this.pushLog(`${alive[0]?.name || 'Nessuno'} vince la partita!`);
      } else {
        this.advanceTurn();
      }
    }

    advanceTurn() {
      this.state.doublesCount = 0;
      this.state.canRollAgain = false;
      this.state.lastCard = null;
      this.state.phase = 'ROLL';
      const n = this.state.players.length;
      for (let i = 1; i <= n; i++) {
        const idx = (this.state.turnIndex + i) % n;
        if (!this.state.players[idx].bankrupt) {
          this.state.turnIndex = idx;
          return;
        }
      }
    }
  }

  function chooseAIAction(engine, aiId) {
    const s = engine.state;
    const ai = engine.getPlayer(aiId);
    if (!ai || ai.bankrupt) return null;

    if (s.pendingTrade && s.pendingTrade.toId === aiId) {
      const t = s.pendingTrade;
      const valOffer = (t.offerCash || 0) + (t.offerProps || []).reduce((a, id) => a + SPACES[id].price, 0) + (t.offerCards || 0) * 50;
      const valReq = (t.requestCash || 0) + (t.requestProps || []).reduce((a, id) => a + SPACES[id].price * 1.15, 0) + (t.requestCards || 0) * 60;
      return { type: 'RESPOND_TRADE', playerId: aiId, accept: valOffer >= valReq };
    }

    if (s.phase === 'AUCTION' && s.auction) {
      const cur = s.auction.activeBidders[s.auction.currentBidderIdx];
      if (cur !== aiId) return null;
      const sp = SPACES[s.auction.spaceId];
      const maxWilling = Math.min(ai.cash - 120, Math.floor(sp.price * 0.9));
      const nextBid = Math.max(10, s.auction.highestBid + 10);
      if (nextBid <= maxWilling) return { type: 'AUCTION_BID', playerId: aiId, amount: nextBid };
      return { type: 'AUCTION_PASS', playerId: aiId };
    }

    if (s.phase === 'DEBT' && s.pendingDebt?.playerId === aiId) {
      if (ai.cash >= s.pendingDebt.amount) return { type: 'PAY_DEBT', playerId: aiId };
      for (const sp of SPACES) {
        if (engine.canSellOn(aiId, sp.id)) return { type: 'SELL_HOUSE', playerId: aiId, spaceId: sp.id };
      }
      for (const sp of SPACES) {
        if (engine.canMortgage(aiId, sp.id)) return { type: 'MORTGAGE', playerId: aiId, spaceId: sp.id };
      }
      return { type: 'DECLARE_BANKRUPTCY', playerId: aiId };
    }

    const active = engine.getActivePlayer();
    if (active.id !== aiId) return null;

    if (s.phase === 'CARD') {
      return { type: 'RESOLVE_CARD', playerId: aiId };
    }

    if (s.phase === 'ROLL') {
      if (ai.inJail) {
        if (ai.goojfCards.length > 0) return { type: 'JAIL_USE_CARD', playerId: aiId };
        if (ai.cash >= 250) return { type: 'JAIL_PAY', playerId: aiId };
      }
      return { type: 'ROLL_DICE', playerId: aiId };
    }

    if (s.phase === 'DECISION') {
      const sp = SPACES[s.pendingSpace];
      if (ai.cash - sp.price >= 120) return { type: 'BUY_PROPERTY', playerId: aiId };
      return { type: 'DECLINE_PROPERTY', playerId: aiId };
    }

    if (s.phase === 'ACTION') {
      if (ai.cash > 350) {
        for (const sp of SPACES) {
          if (engine.canUnmortgage(aiId, sp.id) && ai.cash - Math.ceil(sp.mortgage * 1.1) > 250) {
            return { type: 'UNMORTGAGE', playerId: aiId, spaceId: sp.id };
          }
        }
        for (const sp of SPACES) {
          if (engine.canBuildOn(aiId, sp.id) && ai.cash - sp.houseCost > 250) {
            return { type: 'BUILD_HOUSE', playerId: aiId, spaceId: sp.id };
          }
        }
      }
      if (s.canRollAgain && !ai.inJail) return { type: 'ROLL_DICE', playerId: aiId };
      return { type: 'END_TURN', playerId: aiId };
    }
    return null;
  }

  MP.MonopolyEngine = MonopolyEngine;
  MP.chooseAIAction = chooseAIAction;
})(window);
