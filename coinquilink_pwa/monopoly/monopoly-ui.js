(function (root) {
  const MP = (root.MP3D = root.MP3D || {});
  const { SPACES, COLOR_GROUPS, TOKEN_TYPES, PLAYER_COLORS, getShareableLink } = MP;

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, m => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[m]));
  const fmtEur = (n) => `${Math.round(Number(n) || 0)} €`;

  class MonopolyUI {
    constructor(rootEl, handlers) {
      this.root = rootEl;
      this.h = handlers;
      this.drawerOpen = false;
      this.tradeOpen = false;
      this.tradeDraft = null;
      this.cashDeltas = new Map();
      this._lastEngine = null;
      this._lastLocalId = null;
      this._lastBusy = false;
      this.buildShell();
    }

    buildShell() {
      this.root.innerHTML = `
        <div class="mp-canvas-wrap"></div>
        <div class="mp-topbar">
          <button class="mp-icon-btn" data-act="close" aria-label="Exit">✕</button>
          <div class="mp-players-strip"></div>
          <button class="mp-icon-btn" data-act="overview" aria-label="Reset View">🎯</button>
        </div>
        <div class="mp-toast"></div>
        <div class="mp-actionbar"></div>
        <div class="mp-modal-layer"></div>
      `;
      this.canvasEl = this.root.querySelector('.mp-canvas-wrap');
      this.stripEl = this.root.querySelector('.mp-players-strip');
      this.toastEl = this.root.querySelector('.mp-toast');
      this.actionEl = this.root.querySelector('.mp-actionbar');
      this.modalEl = this.root.querySelector('.mp-modal-layer');

      this.root.addEventListener('click', e => {
        const btn = e.target.closest('[data-act]');
        if (!btn) return;
        this.handleClick(btn);
      });

      this.root.addEventListener('change', e => {
        if (e.target.id === 'mp-tr-to') {
          this.initTradeDraft(e.target.value);
          this.refreshTradeModalOnly();
        } else if (e.target.name === 'tr-op' || e.target.name === 'tr-rp') {
          this.syncTradeDraftFromDom();
          this.updateTradeSummaryUI();
        }
      });

      this.root.addEventListener('input', e => {
        if (e.target.id === 'mp-tr-ocash' || e.target.id === 'mp-tr-rcash') {
          this.syncTradeDraftFromDom(false);
          this.updateTradeSummaryUI();
        }
      });
    }

    /**
     * Registra una variazione di saldo (+/- €) e aggiorna immediatamente l'HUD
     * mostrando una pillola animata sopra il chip del giocatore.
     */
    notifyBalanceChange(playerId, delta) {
      const amount = Math.round(Number(delta) || 0);
      if (!playerId || amount === 0) return;

      const prev = this.cashDeltas.get(playerId);
      const combined = (prev && prev.expiresAt > Date.now()) ? prev.delta + amount : amount;
      this.cashDeltas.set(playerId, { delta: combined, expiresAt: Date.now() + 2600 });

      clearTimeout(this._deltaCleanupTimer);
      this._deltaCleanupTimer = setTimeout(() => {
        const now = Date.now();
        for (const [pid, info] of this.cashDeltas.entries()) {
          if (info.expiresAt <= now) this.cashDeltas.delete(pid);
        }
        if (this._lastEngine && this._lastEngine.state.status !== 'LOBBY') {
          this.renderPlayersStrip(this._lastEngine);
        }
      }, 2650);

      if (this._lastEngine && this._lastEngine.state.status !== 'LOBBY') {
        this.renderPlayersStrip(this._lastEngine);
      }
    }

    initTradeDraft(partnerId = null) {
      const partners = this._lastEngine
        ? this._lastEngine.state.players.filter(p => !p.bankrupt && p.id !== this._lastLocalId)
        : [];
      const chosen = partners.find(p => p.id === partnerId) || partners[0] || null;
      this.tradeDraft = {
        toId: chosen?.id || null,
        offerCash: 0,
        requestCash: 0,
        offerProps: new Set(),
        requestProps: new Set(),
        offerCards: 0,
        requestCards: 0
      };
    }

    syncTradeDraftFromDom(clampInputs = true) {
      if (!this.tradeDraft || !this._lastEngine) return;
      const engine = this._lastEngine;
      const me = engine.getPlayer(this._lastLocalId);
      const partner = engine.getPlayer(this.tradeDraft.toId);
      if (!me || !partner) return;

      const oInput = this.modalEl.querySelector('#mp-tr-ocash');
      const rInput = this.modalEl.querySelector('#mp-tr-rcash');
      if (oInput) {
        let v = Math.max(0, Math.floor(Number(oInput.value) || 0));
        if (clampInputs && v > me.cash) { v = me.cash; oInput.value = String(v); }
        this.tradeDraft.offerCash = v;
      }
      if (rInput) {
        let v = Math.max(0, Math.floor(Number(rInput.value) || 0));
        if (clampInputs && v > partner.cash) { v = partner.cash; rInput.value = String(v); }
        this.tradeDraft.requestCash = v;
      }

      this.tradeDraft.offerProps = new Set(
        [...this.modalEl.querySelectorAll('input[name="tr-op"]:checked')].map(i => Number(i.value))
      );
      this.tradeDraft.requestProps = new Set(
        [...this.modalEl.querySelectorAll('input[name="tr-rp"]:checked')].map(i => Number(i.value))
      );
    }

    refreshTradeModalOnly() {
      if (this._lastEngine && this.tradeOpen) {
        this.renderGame(this._lastEngine, this._lastLocalId, this._lastBusy);
      }
    }

    updateTradeSummaryUI() {
      const summaryEl = this.modalEl.querySelector('#mp-tr-summary');
      const sendBtn = this.modalEl.querySelector('[data-act="trade-send"]');
      if (!summaryEl || !this.tradeDraft || !this._lastEngine) return;

      const engine = this._lastEngine;
      const me = engine.getPlayer(this._lastLocalId);
      const partner = engine.getPlayer(this.tradeDraft.toId);
      if (!me || !partner) return;

      const d = this.tradeDraft;
      const offerList = [];
      if (d.offerCash > 0) offerList.push(`<strong>${fmtEur(d.offerCash)}</strong>`);
      d.offerProps.forEach(id => offerList.push(esc(SPACES[id].name)));
      if (d.offerCards > 0) offerList.push(`${d.offerCards}× Uscita Prigione`);

      const reqList = [];
      if (d.requestCash > 0) reqList.push(`<strong>${fmtEur(d.requestCash)}</strong>`);
      d.requestProps.forEach(id => reqList.push(esc(SPACES[id].name)));
      if (d.requestCards > 0) reqList.push(`${d.requestCards}× Uscita Prigione`);

      const netCash = d.requestCash - d.offerCash;
      const netLabel = netCash === 0
        ? 'Saldo neutro (0 €)'
        : netCash > 0
          ? `<span class="mp-pos">+${fmtEur(netCash)}</span>`
          : `<span class="mp-neg">${fmtEur(netCash)}</span>`;

      let errorMsg = '';
      if (d.offerCash > me.cash) errorMsg = `Saldo insufficiente (hai ${fmtEur(me.cash)})`;
      else if (d.requestCash > partner.cash) errorMsg = `${partner.name} ha solo ${fmtEur(partner.cash)}`;
      else if (!offerList.length && !reqList.length) errorMsg = 'Seleziona almeno un importo, una proprietà o una carta.';

      summaryEl.innerHTML = `
        <div class="mp-tr-sum-row"><span>Offri:</span><span>${offerList.length ? offerList.join(' • ') : '<em>Nulla</em>'}</span></div>
        <div class="mp-tr-sum-row"><span>Chiedi:</span><span>${reqList.length ? reqList.join(' • ') : '<em>Nulla</em>'}</span></div>
        <div class="mp-tr-sum-row mp-tr-net"><span>Bilancio cassa:</span><span>${netLabel}</span></div>
        ${errorMsg ? `<div class="mp-tr-warn">${esc(errorMsg)}</div>` : ''}
      `;

      if (sendBtn) sendBtn.disabled = !!errorMsg;
    }

    syncNameInput() {
      const val = this.modalEl.querySelector('#mp-name-input')?.value?.trim();
      if (val) this.h.onSetName(val, true);
    }

    handleClick(btn) {
      const act = btn.dataset.act;
      const id = btn.dataset.id ? Number(btn.dataset.id) : null;

      if (act === 'close') return this.h.onClose();
      if (act === 'overview') return this.h.onResetCamera();
      if (act === 'toggle-props') {
        this.drawerOpen = !this.drawerOpen;
        this.tradeOpen = false;
        this.h.onRefresh();
        return;
      }
      if (act === 'open-trade') {
        this.tradeOpen = true;
        this.drawerOpen = false;
        this.initTradeDraft(this.tradeDraft?.toId || null);
        this.h.onRefresh();
        return;
      }
      if (act === 'close-modal') {
        this.drawerOpen = false;
        this.tradeOpen = false;
        this.tradeDraft = null;
        this.h.onRefresh();
        return;
      }

      if (act === 'lobby-create') { this.syncNameInput(); return this.h.onCreateRoom(); }
      if (act === 'lobby-join') {
        this.syncNameInput();
        const code = this.modalEl.querySelector('#mp-join-code')?.value || '';
        return this.h.onJoinRoom(code);
      }
      if (act === 'lobby-copy') {
        const link = getShareableLink(btn.dataset.code);
        if (navigator.share) navigator.share({ title: 'Join 3D Monopoly', url: link }).catch(() => {});
        else navigator.clipboard?.writeText(link);
        this.showToast('Link stanza copiato!');
        return;
      }
      if (act === 'lobby-start') { this.syncNameInput(); return this.h.onStartMatch(); }
      if (act === 'lobby-pick-token') { this.syncNameInput(); return this.h.onPickToken(btn.dataset.token); }
      if (act === 'lobby-toggle-ai') { this.syncNameInput(); return this.h.onToggleAI(); }
      if (act === 'lobby-ai-count') { this.syncNameInput(); return this.h.onSetAICount(Number(btn.dataset.count)); }
      if (act === 'lobby-set-name') {
        const val = this.modalEl.querySelector('#mp-name-input')?.value?.trim();
        if (val) this.h.onSetName(val, false);
        return;
      }

      if (act === 'roll') return this.h.onAction({ type: 'ROLL_DICE' });
      if (act === 'jail-pay') return this.h.onAction({ type: 'JAIL_PAY' });
      if (act === 'jail-card') return this.h.onAction({ type: 'JAIL_USE_CARD' });
      if (act === 'buy') return this.h.onAction({ type: 'BUY_PROPERTY' });
      if (act === 'decline') return this.h.onAction({ type: 'DECLINE_PROPERTY' });
      if (act === 'end-turn') return this.h.onAction({ type: 'END_TURN' });
      if (act === 'build') return this.h.onAction({ type: 'BUILD_HOUSE', spaceId: id });
      if (act === 'sell') return this.h.onAction({ type: 'SELL_HOUSE', spaceId: id });
      if (act === 'mortgage') return this.h.onAction({ type: 'MORTGAGE', spaceId: id });
      if (act === 'unmortgage') return this.h.onAction({ type: 'UNMORTGAGE', spaceId: id });
      if (act === 'pay-debt') return this.h.onAction({ type: 'PAY_DEBT' });
      if (act === 'bankrupt') return this.h.onAction({ type: 'DECLARE_BANKRUPTCY' });
      if (act === 'dismiss-card') return this.h.onAction({ type: 'DISMISS_CARD' });
      if (act === 'auc-bid') return this.h.onAction({ type: 'AUCTION_BID', amount: Number(btn.dataset.amt) });
      if (act === 'auc-pass') return this.h.onAction({ type: 'AUCTION_PASS' });
      if (act === 'trade-accept') return this.h.onAction({ type: 'RESPOND_TRADE', accept: true });
      if (act === 'trade-reject') return this.h.onAction({ type: 'RESPOND_TRADE', accept: false });

      if (act === 'trade-cash-preset' && this.tradeDraft && this._lastEngine) {
        const side = btn.dataset.side;
        const delta = Number(btn.dataset.delta || 0);
        const me = this._lastEngine.getPlayer(this._lastLocalId);
        const partner = this._lastEngine.getPlayer(this.tradeDraft.toId);
        if (side === 'offer' && me) {
          const next = delta === 0 ? 0 : Math.min(me.cash, this.tradeDraft.offerCash + delta);
          this.tradeDraft.offerCash = next;
          const inp = this.modalEl.querySelector('#mp-tr-ocash');
          if (inp) inp.value = String(next);
        } else if (side === 'request' && partner) {
          const next = delta === 0 ? 0 : Math.min(partner.cash, this.tradeDraft.requestCash + delta);
          this.tradeDraft.requestCash = next;
          const inp = this.modalEl.querySelector('#mp-tr-rcash');
          if (inp) inp.value = String(next);
        }
        this.updateTradeSummaryUI();
        return;
      }

      if (act === 'trade-card-step' && this.tradeDraft && this._lastEngine) {
        const side = btn.dataset.side;
        const step = Number(btn.dataset.step || 0);
        const me = this._lastEngine.getPlayer(this._lastLocalId);
        const partner = this._lastEngine.getPlayer(this.tradeDraft.toId);
        if (side === 'offer' && me) {
          this.tradeDraft.offerCards = Math.max(0, Math.min(me.goojfCards.length, this.tradeDraft.offerCards + step));
        } else if (side === 'request' && partner) {
          this.tradeDraft.requestCards = Math.max(0, Math.min(partner.goojfCards.length, this.tradeDraft.requestCards + step));
        }
        this.refreshTradeModalOnly();
        return;
      }

      if (act === 'trade-send') {
        this.syncTradeDraftFromDom(true);
        const d = this.tradeDraft;
        if (!d || !d.toId) return;
        const payload = {
          toId: d.toId,
          offerCash: d.offerCash,
          requestCash: d.requestCash,
          offerProps: [...d.offerProps],
          requestProps: [...d.requestProps],
          offerCards: d.offerCards,
          requestCards: d.requestCards
        };
        this.tradeOpen = false;
        this.tradeDraft = null;
        return this.h.onAction({ type: 'PROPOSE_TRADE', trade: payload });
      }
    }

    showToast(msg) {
      this.toastEl.textContent = msg;
      this.toastEl.classList.add('show');
      clearTimeout(this._toastTimer);
      this._toastTimer = setTimeout(() => this.toastEl.classList.remove('show'), 2800);
    }

    chiudiModaleCarta() {
      if (this._cardTimer) {
        clearTimeout(this._cardTimer);
        this._cardTimer = null;
      }
      if (this._cardResolve) {
        const res = this._cardResolve;
        this._cardResolve = null;
        this.modalEl.innerHTML = '';
        res();
      }
    }

    mostraModaleCarta(carta, { autoCloseMs = 0, showButton = true, waitText = '' } = {}) {
      this.chiudiModaleCarta();

      const isImprevisti = carta.mazzo === 'imprevisti' || carta.deck === 'chance';
      const titolo = isImprevisti ? '❓ IMPREVISTI' : '📦 PROBABILITÀ';
      const testo = carta.testo || carta.text || '';

      return new Promise((resolve) => {
        const chiudi = () => {
          if (this._cardTimer) {
            clearTimeout(this._cardTimer);
            this._cardTimer = null;
          }
          this._cardResolve = null;
          this.modalEl.innerHTML = '';
          resolve();
        };

        this._cardResolve = chiudi;

        this.modalEl.innerHTML = `
          <div class="mp-modal mp-card-pop ${isImprevisti ? 'imprevisti' : 'probabilita'}" role="dialog" aria-modal="true">
            <div class="mp-card-badge">${titolo}</div>
            <p class="mp-card-text">${esc(testo)}</p>
            ${showButton
              ? `<button type="button" class="mp-btn ${isImprevisti ? 'mp-btn-warn' : 'mp-btn-pri'} mp-full" data-act="card-continue">OK / Continua</button>`
              : `<div class="mp-muted">${esc(waitText || 'In attesa di conferma…')}</div>`
            }
          </div>
        `;

        if (showButton) {
          const btn = this.modalEl.querySelector('[data-act="card-continue"]');
          btn?.focus();
          btn?.addEventListener('click', chiudi, { once: true });
        }

        if (autoCloseMs > 0) {
          this._cardTimer = setTimeout(chiudi, autoCloseMs);
        }
      });
    }

    renderLobby(lobby) {
      this.stripEl.innerHTML = `<div class="mp-brand">🎲 3D MONOPOLY ARENA</div>`;
      this.actionEl.innerHTML = '';

      const tokensHtml = TOKEN_TYPES.map(t => `
        <button class="mp-token-chip ${lobby.myToken === t.id ? 'active' : ''}" data-act="lobby-pick-token" data-token="${t.id}">
          <span>${t.emoji}</span><small>${t.label}</small>
        </button>
      `).join('');

      const playersHtml = lobby.players.map((p, idx) => {
        const tk = TOKEN_TYPES.find(t => t.id === p.token)?.emoji || '🎲';
        return `<div class="mp-lobby-row">
          <span class="mp-dot" style="background:${PLAYER_COLORS[idx % 6]}"></span>
          <span>${tk} ${esc(p.name)}</span>
          <span class="mp-tag">${p.isAI ? 'AI' : (p.isHost ? 'HOST' : 'READY')}</span>
        </div>`;
      }).join('');

      this.modalEl.innerHTML = `
        <div class="mp-modal mp-lobby-card">
          <h2>3D Monopoly Lobby</h2>
          ${lobby.sceneLoading ? `<div class="mp-muted">⏳ Caricamento tabellone 3D…</div>` : ''}
          <div class="mp-field-row">
            <input id="mp-name-input" class="mp-input" value="${esc(lobby.myName)}" maxlength="16" placeholder="Il tuo nome" />
            <button class="mp-btn mp-btn-sec" data-act="lobby-set-name">Salva</button>
          </div>

          <div class="mp-label">Scegli Pedina 3D</div>
          <div class="mp-token-grid">${tokensHtml}</div>

          <div class="mp-toggle-row">
            <button class="mp-btn ${lobby.vsAI ? 'mp-btn-pri' : 'mp-btn-sec'} mp-full" data-act="lobby-toggle-ai">
              ${lobby.vsAI ? '🤖 Modalità: Solo vs. AI' : '🌐 Modalità: Stanza Multiplayer'}
            </button>
          </div>

          ${lobby.vsAI ? `
            <div class="mp-ai-picker">
              <span>Avversari:</span>
              ${[1, 2, 3].map(n => `
                <button class="mp-pill ${lobby.aiCount === n ? 'active' : ''}" data-act="lobby-ai-count" data-count="${n}">${n} AI</button>
              `).join('')}
            </div>
            <button class="mp-btn mp-btn-go mp-full" data-act="lobby-start">Avvia Partita 3D</button>
          ` : (lobby.roomCode ? `
            <div class="mp-room-box">
              <div><small>CODICE STANZA</small><div class="mp-code">${esc(lobby.roomCode)}</div></div>
              <button class="mp-btn mp-btn-sec" data-act="lobby-copy" data-code="${esc(lobby.roomCode)}">Condividi Link</button>
            </div>
            <div class="mp-lobby-list">${playersHtml}</div>
            ${lobby.isHost
              ? `<button class="mp-btn mp-btn-go mp-full" data-act="lobby-start" ${lobby.players.length < 2 ? 'disabled' : ''}>Avvia (${lobby.players.length}/6)</button>`
              : `<div class="mp-muted">In attesa che l’host avvii la partita…</div>`}
          ` : `
            <button class="mp-btn mp-btn-pri mp-full" data-act="lobby-create">Crea Stanza Privata</button>
            <div class="mp-divider">OPPURE ENTRA CON CODICE</div>
            <div class="mp-field-row">
              <input id="mp-join-code" class="mp-input mp-upper" maxlength="6" placeholder="CODICE 6 CAR." value="${esc(lobby.pendingJoinCode || '')}" />
              <button class="mp-btn mp-btn-go" data-act="lobby-join">Entra</button>
            </div>
          `)}
          ${lobby.error ? `<div class="mp-err">${esc(lobby.error)}</div>` : ''}
        </div>
      `;
    }

    renderPlayersStrip(engine) {
      const s = engine.state;
      const active = engine.getActivePlayer();
      const now = Date.now();

      this.stripEl.innerHTML = s.players.map(p => {
        const tk = TOKEN_TYPES.find(t => t.id === p.token)?.emoji || '🎲';
        const isTurn = active?.id === p.id;
        const deltaInfo = this.cashDeltas.get(p.id);
        const showDelta = deltaInfo && deltaInfo.expiresAt > now && deltaInfo.delta !== 0;
        const deltaHtml = showDelta
          ? `<span class="mp-cash-delta ${deltaInfo.delta > 0 ? 'pos' : 'neg'}">${deltaInfo.delta > 0 ? '+' : ''}${deltaInfo.delta} €</span>`
          : '';

        return `<div class="mp-pchip ${isTurn ? 'active' : ''} ${p.bankrupt ? 'out' : ''}" style="border-color:${PLAYER_COLORS[p.colorIndex]}">
          <span>${tk} ${esc(p.name.slice(0, 8))}</span>
          <strong>${fmtEur(p.cash)}</strong>
          ${p.goojfCards?.length ? `<em title="Uscite gratis di prigione">🎟️${p.goojfCards.length}</em>` : ''}
          ${p.inJail ? '<em>⛓️</em>' : ''}
          ${deltaHtml}
        </div>`;
      }).join('');
    }

    renderGame(engine, localId, busy) {
      this._lastEngine = engine;
      this._lastLocalId = localId;
      this._lastBusy = busy;

      const s = engine.state;
      const me = engine.getPlayer(localId);
      const active = engine.getActivePlayer();
      const isMyTurn = active?.id === localId && !busy;

      this.renderPlayersStrip(engine);

      let btns = '';
      if (s.phase === 'ROLL' && isMyTurn) {
        if (me.inJail) {
          btns += `<button class="mp-btn mp-btn-go" data-act="roll">🎲 Tira Doppi</button>`;
          if (me.cash >= 50) btns += `<button class="mp-btn mp-btn-sec" data-act="jail-pay">Paga 50 €</button>`;
          if (me.goojfCards.length) btns += `<button class="mp-btn mp-btn-pri" data-act="jail-card">Usa Carta</button>`;
        } else {
          btns += `<button class="mp-btn mp-btn-go" data-act="roll">🎲 Tira i Dadi</button>`;
        }
      } else if (s.phase === 'DECISION' && isMyTurn) {
        const sp = SPACES[s.pendingSpace];
        btns += `<div class="mp-inline-info">${esc(sp.name)} • ${fmtEur(sp.price)}</div>`;
        if (me.cash >= sp.price) btns += `<button class="mp-btn mp-btn-go" data-act="buy">Compra ${fmtEur(sp.price)}</button>`;
        btns += `<button class="mp-btn mp-btn-warn" data-act="decline">Asta</button>`;
      } else if (s.phase === 'DEBT' && s.pendingDebt?.playerId === localId) {
        const d = s.pendingDebt;
        btns += `<div class="mp-inline-info">Debito ${fmtEur(d.amount)} (${esc(d.reason)})</div>`;
        if (me.cash >= d.amount) btns += `<button class="mp-btn mp-btn-go" data-act="pay-debt">Paga ${fmtEur(d.amount)}</button>`;
        btns += `<button class="mp-btn mp-btn-sec" data-act="toggle-props">Vendi / Ipoteca</button>`;
        btns += `<button class="mp-btn mp-btn-danger" data-act="bankrupt">Bancarotta</button>`;
      } else if (s.phase === 'ACTION' && isMyTurn) {
        if (s.canRollAgain && !me.inJail) {
          btns += `<button class="mp-btn mp-btn-go" data-act="roll">🎲 Tira Ancora!</button>`;
        } else {
          btns += `<button class="mp-btn mp-btn-pri" data-act="end-turn">Fine Turno</button>`;
        }
      } else {
        btns += `<div class="mp-inline-info">${busy ? 'Lancio dadi…' : `Turno di ${esc(active?.name)}`}</div>`;
      }

      if (me && !me.bankrupt && s.status === 'PLAYING') {
        const otherAlive = s.players.some(p => !p.bankrupt && p.id !== localId);
        btns += `<button class="mp-btn mp-btn-sec" data-act="toggle-props">🏠 Proprietà</button>`;
        if (otherAlive) {
          btns += `<button class="mp-btn mp-btn-sec" data-act="open-trade">🤝 Scambia</button>`;
        }
      }

      const lastLog = s.log[0]?.msg || '';
      this.actionEl.innerHTML = `
        <div class="mp-log-line">${esc(lastLog)}</div>
        <div class="mp-btn-row">${btns}</div>
      `;

      if (s.status === 'GAME_OVER') {
        const winner = engine.getPlayer(s.winnerId);
        const tk = TOKEN_TYPES.find(t => t.id === winner?.token)?.emoji || '🏆';
        this.modalEl.innerHTML = `
          <div class="mp-modal mp-center">
            <div style="font-size:3rem">${tk}</div>
            <h2>${esc(winner?.name || 'Vincitore')} Vince!</h2>
            <p class="mp-muted">Cassa finale: ${fmtEur(winner?.cash || 0)}</p>
            <button class="mp-btn mp-btn-go mp-full" data-act="close">Torna in Arena</button>
          </div>`;
        return;
      }

      if (s.phase === 'AUCTION' && s.auction) {
        const auc = s.auction;
        const sp = SPACES[auc.spaceId];
        const curId = auc.activeBidders[auc.currentBidderIdx];
        const curP = engine.getPlayer(curId);
        const leader = auc.highestBidderId ? engine.getPlayer(auc.highestBidderId).name : 'Nessuno';
        const minBid = Math.max(10, auc.highestBid + 10);
        this.modalEl.innerHTML = `
          <div class="mp-modal">
            <h3>🔨 Asta: ${esc(sp.name)}</h3>
            <p class="mp-muted">Valore ${fmtEur(sp.price)} • Offerta: <strong>${fmtEur(auc.highestBid)}</strong> (${esc(leader)})</p>
            <p>Tocca a: <strong>${esc(curP?.name)}</strong></p>
            ${curId === localId ? `
              <div class="mp-btn-row">
                ${[minBid, minBid + 20, minBid + 50].filter(v => v <= me.cash).map(v =>
                  `<button class="mp-btn mp-btn-go" data-act="auc-bid" data-amt="${v}">Offri ${fmtEur(v)}</button>`
                ).join('')}
                <button class="mp-btn mp-btn-danger" data-act="auc-pass">Passo</button>
              </div>
            ` : `<div class="mp-muted">In attesa di ${esc(curP?.name)}…</div>`}
          </div>`;
        return;
      }

      if (s.pendingTrade && s.pendingTrade.toId === localId) {
        const t = s.pendingTrade;
        const from = engine.getPlayer(t.fromId);
        const renderItemBadges = (cash, propIds, cardsCount) => {
          const items = [];
          if (cash > 0) items.push(`<span class="mp-tr-pill cash">💶 ${fmtEur(cash)}</span>`);
          (propIds || []).forEach(pid => {
            const sp = SPACES[pid];
            const col = sp.group ? COLOR_GROUPS[sp.group].hex : '#64748B';
            items.push(`<span class="mp-tr-pill"><i style="background:${col}"></i>${esc(sp.name)}</span>`);
          });
          if (cardsCount > 0) items.push(`<span class="mp-tr-pill">🎟️ ${cardsCount}× Uscita Prigione</span>`);
          return items.length ? items.join('') : '<span class="mp-muted">Nulla</span>';
        };

        this.modalEl.innerHTML = `
          <div class="mp-modal">
            <h3>🤝 Proposta da ${esc(from.name)}</h3>
            <div class="mp-trade-box">
              <div class="mp-tr-incoming-block">
                <div class="mp-label">Ricevi</div>
                <div class="mp-tr-pills">${renderItemBadges(t.offerCash, t.offerProps, t.offerCards)}</div>
              </div>
              <div class="mp-tr-incoming-block">
                <div class="mp-label">Cedi</div>
                <div class="mp-tr-pills">${renderItemBadges(t.requestCash, t.requestProps, t.requestCards)}</div>
              </div>
            </div>
            <div class="mp-btn-row">
              <button class="mp-btn mp-btn-go" data-act="trade-accept">Accetta Scambio</button>
              <button class="mp-btn mp-btn-danger" data-act="trade-reject">Rifiuta</button>
            </div>
          </div>`;
        return;
      }

      if (this._cardResolve) {
        if (s.phase === 'CARD') return;
        this.chiudiModaleCarta();
      }

      if (this.drawerOpen && me) {
        const owned = SPACES.filter(sp => sp.price && s.properties[sp.id].ownerId === localId);
        const rows = owned.length ? owned.map(sp => {
          const prop = s.properties[sp.id];
          const col = sp.group ? COLOR_GROUPS[sp.group].hex : '#64748B';
          const bld = prop.houses === 5 ? '🏨' : '🏠'.repeat(prop.houses);
          return `<div class="mp-prop-row">
            <span class="mp-swatch" style="background:${col}"></span>
            <div class="mp-prop-meta">
              <strong>${esc(sp.name)} ${bld}</strong>
              <small>${prop.mortgaged ? 'IPOTECATA' : `Affitto ${fmtEur(engine.calculateRent(sp.id, 7))}`}</small>
            </div>
            <div class="mp-mini-acts">
              ${engine.canBuildOn(localId, sp.id) ? `<button class="mp-mini" data-act="build" data-id="${sp.id}">+${sp.houseCost}€</button>` : ''}
              ${engine.canSellOn(localId, sp.id) ? `<button class="mp-mini" data-act="sell" data-id="${sp.id}">-🏠</button>` : ''}
              ${engine.canMortgage(localId, sp.id) ? `<button class="mp-mini" data-act="mortgage" data-id="${sp.id}">Ipot.</button>` : ''}
              ${engine.canUnmortgage(localId, sp.id) ? `<button class="mp-mini" data-act="unmortgage" data-id="${sp.id}">Risc.</button>` : ''}
            </div>
          </div>`;
        }).join('') : '<div class="mp-muted">Non possiedi ancora proprietà.</div>';

        this.modalEl.innerHTML = `
          <div class="mp-modal mp-drawer">
            <div class="mp-drawer-hd">
              <h3>Portafoglio (${fmtEur(me.cash)})</h3>
              <button class="mp-icon-btn" data-act="close-modal">✕</button>
            </div>
            <div class="mp-scroll">${rows}</div>
          </div>`;
        return;
      }

      if (this.tradeOpen && me) {
        const partners = s.players.filter(p => !p.bankrupt && p.id !== localId);
        if (!partners.length) {
          this.tradeOpen = false;
          this.modalEl.innerHTML = '';
          return;
        }
        if (!this.tradeDraft || !partners.some(p => p.id === this.tradeDraft.toId)) {
          this.initTradeDraft(partners[0].id);
        }
        const selectedPartner = partners.find(p => p.id === this.tradeDraft.toId) || partners[0];
        this.tradeDraft.toId = selectedPartner.id;

        const myProps = SPACES.filter(sp => sp.price && s.properties[sp.id].ownerId === localId);
        const theirProps = SPACES.filter(sp => sp.price && s.properties[sp.id].ownerId === selectedPartner.id);

        const renderPropList = (propsList, inputName, selectedSet) => {
          if (!propsList.length) return `<div class="mp-tr-empty">Nessuna proprietà</div>`;
          return propsList.map(sp => {
            const prop = s.properties[sp.id];
            const lockedByHouses = sp.type === 'property' && engine.groupHasHouses(sp.group);
            const col = sp.group ? COLOR_GROUPS[sp.group].hex : '#64748B';
            const checked = !lockedByHouses && selectedSet.has(sp.id) ? 'checked' : '';
            return `
              <label class="mp-tr-prop ${lockedByHouses ? 'locked' : ''}" title="${lockedByHouses ? 'Vendi prima gli edifici del gruppo' : esc(sp.name)}">
                <input type="checkbox" name="${inputName}" value="${sp.id}" ${checked} ${lockedByHouses ? 'disabled' : ''}>
                <span class="mp-tr-dot" style="background:${col}"></span>
                <span class="mp-tr-pname">${esc(sp.name)}</span>
                <small class="mp-tr-pval">${lockedByHouses ? '🏠' : (prop.mortgaged ? 'IPOT.' : `${sp.price}€`)}</small>
              </label>
            `;
          }).join('');
        };

        const d = this.tradeDraft;
        this.modalEl.innerHTML = `
          <div class="mp-modal mp-trade-modal">
            <div class="mp-drawer-hd">
              <h3>🤝 Proponi Scambio</h3>
              <button class="mp-icon-btn" data-act="close-modal">✕</button>
            </div>

            <div class="mp-tr-partner-bar">
              <label class="mp-label" for="mp-tr-to">Controparte</label>
              <select id="mp-tr-to" class="mp-input">
                ${partners.map(p => `<option value="${esc(p.id)}" ${p.id === selectedPartner.id ? 'selected' : ''}>${esc(p.name)} (${fmtEur(p.cash)})</option>`).join('')}
              </select>
            </div>

            <div class="mp-scroll mp-tr-body">
              <div class="mp-trade-cols">
                <div class="mp-tr-col offer">
                  <div class="mp-tr-col-hd">
                    <span>Tu offri</span>
                    <small>Max ${fmtEur(me.cash)}</small>
                  </div>
                  <div class="mp-tr-cash-wrap">
                    <input id="mp-tr-ocash" type="number" inputmode="numeric" min="0" max="${me.cash}" step="10" value="${d.offerCash}" class="mp-input mp-tr-cash-inp" />
                    <span class="mp-tr-eur">€</span>
                  </div>
                  <div class="mp-tr-presets">
                    <button type="button" class="mp-tr-chip" data-act="trade-cash-preset" data-side="offer" data-delta="50">+50</button>
                    <button type="button" class="mp-tr-chip" data-act="trade-cash-preset" data-side="offer" data-delta="100">+100</button>
                    <button type="button" class="mp-tr-chip" data-act="trade-cash-preset" data-side="offer" data-delta="0">0</button>
                  </div>
                  ${me.goojfCards.length > 0 ? `
                    <div class="mp-tr-card-row">
                      <span>🎟️ Uscita Prigione (${me.goojfCards.length})</span>
                      <div class="mp-tr-stepper">
                        <button type="button" data-act="trade-card-step" data-side="offer" data-step="-1">−</button>
                        <strong>${d.offerCards}</strong>
                        <button type="button" data-act="trade-card-step" data-side="offer" data-step="1">+</button>
                      </div>
                    </div>
                  ` : ''}
                  <div class="mp-tr-proplist">${renderPropList(myProps, 'tr-op', d.offerProps)}</div>
                </div>

                <div class="mp-tr-col request">
                  <div class="mp-tr-col-hd">
                    <span>Tu chiedi</span>
                    <small>Max ${fmtEur(selectedPartner.cash)}</small>
                  </div>
                  <div class="mp-tr-cash-wrap">
                    <input id="mp-tr-rcash" type="number" inputmode="numeric" min="0" max="${selectedPartner.cash}" step="10" value="${d.requestCash}" class="mp-input mp-tr-cash-inp" />
                    <span class="mp-tr-eur">€</span>
                  </div>
                  <div class="mp-tr-presets">
                    <button type="button" class="mp-tr-chip" data-act="trade-cash-preset" data-side="request" data-delta="50">+50</button>
                    <button type="button" class="mp-tr-chip" data-act="trade-cash-preset" data-side="request" data-delta="100">+100</button>
                    <button type="button" class="mp-tr-chip" data-act="trade-cash-preset" data-side="request" data-delta="0">0</button>
                  </div>
                  ${selectedPartner.goojfCards.length > 0 ? `
                    <div class="mp-tr-card-row">
                      <span>🎟️ Uscita Prigione (${selectedPartner.goojfCards.length})</span>
                      <div class="mp-tr-stepper">
                        <button type="button" data-act="trade-card-step" data-side="request" data-step="-1">−</button>
                        <strong>${d.requestCards}</strong>
                        <button type="button" data-act="trade-card-step" data-side="request" data-step="1">+</button>
                      </div>
                    </div>
                  ` : ''}
                  <div class="mp-tr-proplist">${renderPropList(theirProps, 'tr-rp', d.requestProps)}</div>
                </div>
              </div>
            </div>

            <div id="mp-tr-summary" class="mp-tr-summary"></div>
            <button class="mp-btn mp-btn-go mp-full" data-act="trade-send" disabled>Invia Offerta</button>
          </div>`;

        this.updateTradeSummaryUI();
        return;
      }

      this.modalEl.innerHTML = '';
    }
  }

  MP.MonopolyUI = MonopolyUI;
})(window);
