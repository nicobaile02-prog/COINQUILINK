(function (root) {
  const GL = (root.GL3D = root.GL3D || {});
  const { CAR_TYPES, LIFE_MAPS, BOARD_TILES, formatEur, formatDeltaEur, getShareableLink } = GL;

  class LifeUI {
    constructor(rootEl, handlers) {
      this.root = rootEl;
      this.h = handlers;
      this.portfolioOpen = false;
      this.selectedSpinNums = [];
      this.toastTimer = null;

      this.root.innerHTML = `
        <div class="gl-canvas-wrap"></div>
        <div class="gl-topbar"></div>
        <div class="gl-toast"></div>
        <div class="gl-overlay"></div>
        <div class="gl-modal-layer"></div>
        <div class="gl-bottombar"></div>
      `;
      this.canvasEl = this.root.querySelector('.gl-canvas-wrap');
      this.topEl = this.root.querySelector('.gl-topbar');
      this.toastEl = this.root.querySelector('.gl-toast');
      this.overlayEl = this.root.querySelector('.gl-overlay');
      this.modalEl = this.root.querySelector('.gl-modal-layer');
      this.bottomEl = this.root.querySelector('.gl-bottombar');
    }

    showToast(msg) {
      this.toastEl.textContent = msg;
      this.toastEl.classList.add('show');
      clearTimeout(this.toastTimer);
      this.toastTimer = setTimeout(() => this.toastEl.classList.remove('show'), 2300);
    }

    notifyBalanceChange(playerId, delta) {
      const chip = this.topEl.querySelector(`.gl-pchip[data-pid="${playerId}"]`);
      if (!chip || !delta) return;
      const badge = document.createElement('span');
      badge.className = `gl-float-delta ${delta > 0 ? 'pos' : 'neg'}`;
      badge.textContent = formatDeltaEur(delta);
      chip.appendChild(badge);
      setTimeout(() => badge.remove(), 1450);
    }

    showActionModal(card, { autoCloseMs = 0, showButton = true, waitText = '' } = {}) {
      return new Promise(resolve => {
        const isGain = (card.delta || 0) >= 0;
        const wrap = document.createElement('div');
        wrap.className = 'gl-modal-backdrop';
        wrap.innerHTML = `
          <div class="gl-modal gl-action-card">
            <div class="gl-card-icon">${card.icon || '✨'}</div>
            <h3>${card.title}</h3>
            <p class="gl-card-desc">${card.text}</p>
            <div class="gl-card-pills">
              <span class="gl-pill ${isGain ? 'pos' : 'neg'}">${formatDeltaEur(card.delta || 0)}</span>
              <span class="gl-pill gold">🪙 +1 Gettone Vita</span>
            </div>
            ${showButton
              ? `<button class="gl-btn primary full" id="gl-act-ok">OK / Continua</button>`
              : `<div class="gl-wait-txt">${waitText}</div>`}
          </div>
        `;
        this.modalEl.innerHTML = '';
        this.modalEl.appendChild(wrap);

        const done = () => { wrap.remove(); resolve(); };
        const btn = wrap.querySelector('#gl-act-ok');
        if (btn) btn.onclick = done;
        if (autoCloseMs > 0) setTimeout(done, autoCloseMs);
      });
    }

    renderLobby(lobby) {
      this.topEl.innerHTML = `
        <button class="gl-icon-btn" id="gl-close">✕</button>
        <div class="gl-brand">🚗 IL GIOCO DELLA VITA 3D</div>
        <button class="gl-icon-btn" id="gl-cam">🎥</button>
      `;
      this.topEl.querySelector('#gl-close').onclick = () => this.h.onClose();
      this.topEl.querySelector('#gl-cam').onclick = () => this.h.onResetCamera();
      this.bottomEl.innerHTML = '';

      const mapsHtml = (LIFE_MAPS || []).map(m => `
        <button type="button" class="gl-map-opt ${lobby.selectedMap === m.id ? 'sel' : ''}" data-map="${m.id}"
                style="--map-accent:${m.accent}" ${!lobby.vsAI && !lobby.isHost ? 'disabled' : ''}>
          <div class="gl-map-art" style="background:${m.bgGrad}">
            <span class="gl-map-emoji">${m.emoji}</span>
            <span class="gl-map-badge">${m.badge}</span>
          </div>
          <strong>${m.name}</strong>
          <small>${m.desc}</small>
        </button>
      `).join('');

      const carsHtml = CAR_TYPES.map(c => `
        <button class="gl-car-opt ${lobby.myToken === c.id ? 'sel' : ''}" data-car="${c.id}" style="--car:${c.color}">
          <span>${c.emoji}</span><small>${c.name.split(' ')[1]}</small>
        </button>
      `).join('');

      this.overlayEl.innerHTML = `
        <div class="gl-lobby-card">
          <h2>Nuova Partita</h2>
          <div class="gl-field">
            <label>Il tuo nome</label>
            <input id="gl-name-in" type="text" maxlength="16" value="${lobby.myName}">
          </div>
          <div class="gl-field">
            <label>Scegli lo Scenario 3D</label>
            <div class="gl-map-grid">${mapsHtml}</div>
          </div>
          <div class="gl-field">
            <label>Scegli la tua Auto 3D</label>
            <div class="gl-car-grid">${carsHtml}</div>
          </div>
          <div class="gl-mode-tabs">
            <button class="gl-tab ${lobby.vsAI ? 'active' : ''}" id="gl-tab-ai">🤖 Solo vs AI</button>
            <button class="gl-tab ${!lobby.vsAI ? 'active' : ''}" id="gl-tab-mp">🌐 Online PeerJS</button>
          </div>
          ${lobby.vsAI ? `
            <div class="gl-ai-row">
              <span>Avversari Bot:</span>
              <div class="gl-seg">
                ${[1, 2, 3].map(n => `<button class="${lobby.aiCount === n ? 'active' : ''}" data-aic="${n}">${n}</button>`).join('')}
              </div>
            </div>
            <button class="gl-btn primary full" id="gl-start-btn" ${lobby.sceneLoading ? 'disabled' : ''}>
              ${lobby.sceneLoading ? 'Caricamento Plancia 3D…' : '🚀 Inizia Partita'}
            </button>
          ` : `
            ${lobby.roomCode ? `
              <div class="gl-room-box">
                <div>Codice Stanza: <strong class="gl-code">${lobby.roomCode}</strong></div>
                <button class="gl-btn sm" id="gl-copy-link">📋 Copia Link</button>
              </div>
              <div class="gl-roster">
                ${lobby.players.map(p => `<span class="gl-roster-pill">${p.name}</span>`).join('')}
              </div>
              ${lobby.isHost ? `<button class="gl-btn primary full" id="gl-start-btn" ${lobby.players.length < 2 ? 'disabled' : ''}>🚀 Avvia (${lobby.players.length} gioc.)</button>` : `<div class="gl-wait-txt">In attesa dell'Host…</div>`}
            ` : `
              <button class="gl-btn primary full" id="gl-create-room">✨ Crea Stanza Online</button>
              <div class="gl-join-row">
                <input id="gl-join-code" placeholder="Codice stanza" maxlength="6" value="${lobby.pendingJoinCode || ''}">
                <button class="gl-btn" id="gl-join-btn">Entra</button>
              </div>
            `}
          `}
          ${lobby.error ? `<div class="gl-err">${lobby.error}</div>` : ''}
        </div>
      `;

      const nameIn = this.overlayEl.querySelector('#gl-name-in');
      nameIn.oninput = () => this.h.onSetName(nameIn.value.trim() || 'Giocatore', true);
      this.overlayEl.querySelectorAll('[data-map]').forEach(b => b.onclick = () => this.h.onPickMap?.(b.dataset.map));
      this.overlayEl.querySelectorAll('[data-car]').forEach(b => b.onclick = () => this.h.onPickToken(b.dataset.car));
      this.overlayEl.querySelector('#gl-tab-ai').onclick = () => { if (!lobby.vsAI) this.h.onToggleAI(); };
      this.overlayEl.querySelector('#gl-tab-mp').onclick = () => { if (lobby.vsAI) this.h.onToggleAI(); };
      this.overlayEl.querySelectorAll('[data-aic]').forEach(b => b.onclick = () => this.h.onSetAICount(Number(b.dataset.aic)));
      const startBtn = this.overlayEl.querySelector('#gl-start-btn');
      if (startBtn) startBtn.onclick = () => this.h.onStartMatch();
      const createBtn = this.overlayEl.querySelector('#gl-create-room');
      if (createBtn) createBtn.onclick = () => this.h.onCreateRoom();
      const joinBtn = this.overlayEl.querySelector('#gl-join-btn');
      if (joinBtn) joinBtn.onclick = () => this.h.onJoinRoom(this.overlayEl.querySelector('#gl-join-code').value);
      const copyBtn = this.overlayEl.querySelector('#gl-copy-link');
      if (copyBtn) copyBtn.onclick = () => {
        navigator.clipboard?.writeText(getShareableLink(lobby.roomCode));
        this.showToast('Link stanza copiato!');
      };
    }

    renderGame(engine, localId, busy) {
      const s = engine.state;
      const active = engine.getActivePlayer();
      const me = engine.getPlayer(localId) || s.players[0];
      const isMyTurn = active && active.id === localId && !active.isAI && !busy;

      this.topEl.innerHTML = `
        <button class="gl-icon-btn" id="gl-close">✕</button>
        <div class="gl-players-strip">
          ${s.players.map(p => `
            <div class="gl-pchip ${active?.id === p.id ? 'active' : ''} ${p.retired ? 'retired' : ''}" data-pid="${p.id}" style="border-color:${p.color}">
              <span class="gl-dot" style="background:${p.color}"></span>
              <div class="gl-pinfo">
                <strong>${p.name}</strong>
                <span>${formatEur(p.cash)}</span>
              </div>
              <small class="gl-pmeta">${p.career ? p.career.icon : '🎓'} 👥${1 + (p.spouse ? 1 : 0) + p.children}</small>
            </div>
          `).join('')}
        </div>
        <button class="gl-icon-btn" id="gl-port">💼</button>
        <button class="gl-icon-btn" id="gl-cam">🎥</button>
      `;
      this.topEl.querySelector('#gl-close').onclick = () => this.h.onClose();
      this.topEl.querySelector('#gl-cam').onclick = () => this.h.onResetCamera();
      this.topEl.querySelector('#gl-port').onclick = () => { this.portfolioOpen = !this.portfolioOpen; this.h.onRefresh(); };

      this.overlayEl.innerHTML = '';
      if (s.status === 'GAME_OVER') {
        this._renderGameOver(s.rankings);
      } else if (this.portfolioOpen && me) {
        this._renderPortfolio(me, isMyTurn && s.phase === 'TURN_START');
      } else if (isMyTurn) {
        this._renderTurnDecision(s, active);
      }

      const tile = active ? BOARD_TILES[active.tileId] : null;
      this.bottomEl.innerHTML = `
        <div class="gl-status-row">
          <span>Turno ${s.turnNumber} · <strong>${active?.name || ''}</strong></span>
          <span class="gl-tile-pill">${tile ? tile.label : ''}</span>
        </div>
        <div class="gl-actions-row">
          ${s.status === 'PLAYING' && isMyTurn && s.phase === 'TURN_START'
            ? `<button class="gl-btn primary lg" id="gl-spin-btn">🎡 Gira la Ruota (1–10)</button>`
            : `<div class="gl-turn-hint">${busy ? 'Animazione in corso…' : (isMyTurn ? 'Scegli nella finestra sopra' : `Attendi il turno di ${active?.name || '…'}`)}</div>`}
        </div>
      `;
      const spinBtn = this.bottomEl.querySelector('#gl-spin-btn');
      if (spinBtn) spinBtn.onclick = () => this.h.onAction({ type: 'SPIN_WHEEL' });
    }

    _renderTurnDecision(s, p) {
      if (s.phase === 'START_CHOICE') {
        this.overlayEl.innerHTML = `
          <div class="gl-choice-card">
            <h3>🚦 Turno 1: Scegli il tuo Percorso</h3>
            <p>Hai <strong>200.000 €</strong> di capitale iniziale. Come inizi la tua vita?</p>
            <div class="gl-choice-grid">
              <button class="gl-opt-btn" id="gl-go-uni">
                <strong>🎓 Università</strong>
                <span>Paga 100.000 € (prestiti 20.000 € disponibili). Alla Laurea scegli tra 2 Carriere Top!</span>
              </button>
              <button class="gl-opt-btn" id="gl-go-work">
                <strong>💼 Lavoro Subito</strong>
                <span>Zero debiti! Scegli subito una Carriera base e incassa gli stipendi da subito.</span>
              </button>
            </div>
          </div>`;
        this.overlayEl.querySelector('#gl-go-uni').onclick = () => this.h.onAction({ type: 'CHOOSE_START_PATH', path: 'uni' });
        this.overlayEl.querySelector('#gl-go-work').onclick = () => this.h.onAction({ type: 'CHOOSE_START_PATH', path: 'work' });
      } else if (s.phase === 'CHOOSE_CAREER' && s.pendingChoice) {
        const ch = s.pendingChoice;
        this.overlayEl.innerHTML = `
          <div class="gl-choice-card">
            <h3>${ch.kind === 'GRAD_CAREER' ? '🎓 Complimenti! Scegli la Carriera Laureata' : '💼 Scegli la tua Carriera'}</h3>
            <div class="gl-choice-grid">
              ${ch.options.map(c => `
                <button class="gl-opt-btn" data-cid="${c.id}">
                  <strong>${c.icon} ${c.title}</strong>
                  <span>Stipendio: <b>${formatEur(c.salary)}</b> (Max ${formatEur(c.maxSalary)})</span>
                  <small>${c.desc}</small>
                </button>`).join('')}
            </div>
            ${ch.canKeepRaise ? `<button class="gl-btn primary full" id="gl-keep-raise">📈 Mantieni ${p.career.title} (+20.000 €)</button>` : ''}
          </div>`;
        this.overlayEl.querySelectorAll('[data-cid]').forEach(b => b.onclick = () => this.h.onAction({ type: 'CHOOSE_CAREER', careerId: b.dataset.cid }));
        const kr = this.overlayEl.querySelector('#gl-keep-raise');
        if (kr) kr.onclick = () => this.h.onAction({ type: 'CHOOSE_CAREER', keepRaise: true });
      } else if (s.phase === 'SPIN_TO_WIN_PICK') {
        this.overlayEl.innerHTML = `
          <div class="gl-choice-card">
            <h3>🎯 Gira per Vincere — 50.000 €!</h3>
            <p>Scegli <strong>2 numeri</strong> sulla ruota (1–10) e tenta la fortuna:</p>
            <div class="gl-num-grid">
              ${[1,2,3,4,5,6,7,8,9,10].map(n => `
                <button class="gl-num-btn ${this.selectedSpinNums.includes(n) ? 'sel' : ''}" data-n="${n}">${n}</button>
              `).join('')}
            </div>
            <button class="gl-btn primary full" id="gl-stw-go" ${this.selectedSpinNums.length !== 2 ? 'disabled' : ''}>
              🎡 Gira la Ruota (${this.selectedSpinNums.join(' & ') || 'scegli 2'})
            </button>
          </div>`;
        this.overlayEl.querySelectorAll('[data-n]').forEach(b => {
          b.onclick = () => {
            const n = Number(b.dataset.n);
            if (this.selectedSpinNums.includes(n)) this.selectedSpinNums = this.selectedSpinNums.filter(x => x !== n);
            else if (this.selectedSpinNums.length < 2) this.selectedSpinNums.push(n);
            this.h.onRefresh();
          };
        });
        const go = this.overlayEl.querySelector('#gl-stw-go');
        if (go) go.onclick = () => {
          const nums = this.selectedSpinNums.slice();
          this.selectedSpinNums = [];
          this.h.onAction({ type: 'SPIN_TO_WIN_PLAY', numbers: nums });
        };
      } else if (s.phase === 'MARRIAGE_CHOICE') {
        this.overlayEl.innerHTML = `
          <div class="gl-choice-card">
            <h3>💍 STOP Matrimonio!</h3>
            <p>Aggiungi il peg coniuge in auto e ricevi <strong>10.000 €</strong> di regalo da ogni giocatore!</p>
            <div class="gl-choice-grid">
              <button class="gl-opt-btn" id="gl-wed-simple"><strong>💐 Rito Semplice</strong><span>Costo: 0 € · +1 Gettone Vita</span></button>
              <button class="gl-opt-btn" id="gl-wed-lux"><strong>🥂 Rito Sfarzoso</strong><span>Costo: 30.000 € · +2 Gettoni Vita</span></button>
            </div>
          </div>`;
        this.overlayEl.querySelector('#gl-wed-simple').onclick = () => this.h.onAction({ type: 'CHOOSE_MARRIAGE', style: 'simple' });
        this.overlayEl.querySelector('#gl-wed-lux').onclick = () => this.h.onAction({ type: 'CHOOSE_MARRIAGE', style: 'luxury' });
      } else if (s.phase === 'CHOOSE_BRANCH' && s.pendingChoice) {
        this.overlayEl.innerHTML = `
          <div class="gl-choice-card">
            <h3>🧭 STOP Bivio! Scegli la Strada</h3>
            <div class="gl-choice-grid">
              ${s.pendingChoice.options.map(o => `
                <button class="gl-opt-btn" data-bidx="${o.branchIdx}">
                  <strong>${o.label}</strong><span>${o.desc}</span>
                </button>`).join('')}
            </div>
          </div>`;
        this.overlayEl.querySelectorAll('[data-bidx]').forEach(b => b.onclick = () => this.h.onAction({ type: 'CHOOSE_BRANCH', branchIdx: Number(b.dataset.bidx) }));
      } else if (s.phase === 'HOUSE_CHOICE' && s.pendingChoice) {
        this.overlayEl.innerHTML = `
          <div class="gl-choice-card">
            <h3>🏡 STOP Acquisto Casa</h3>
            <p>Puoi comprare una casa (anche con prestiti automatici da 20.000 €) oppure passare.</p>
            <div class="gl-choice-grid">
              ${s.pendingChoice.options.map(h => `
                <button class="gl-opt-btn" data-hid="${h.id}">
                  <strong>${h.icon} ${h.title}</strong>
                  <span>Acquisto: <b>${formatEur(h.price)}</b> · Rivendita: <b class="pos">${formatEur(h.sellValue)}</b></span>
                  <small>${h.desc}</small>
                </button>`).join('')}
            </div>
            <button class="gl-btn full" id="gl-house-pass">Passa senza comprare</button>
          </div>`;
        this.overlayEl.querySelectorAll('[data-hid]').forEach(b => b.onclick = () => this.h.onAction({ type: 'CHOOSE_HOUSE', houseId: b.dataset.hid }));
        this.overlayEl.querySelector('#gl-house-pass').onclick = () => this.h.onAction({ type: 'CHOOSE_HOUSE', houseId: null });
      } else if (s.phase === 'RETIRE_CHOICE') {
        this.overlayEl.innerHTML = `
          <div class="gl-choice-card">
            <h3>🏆 Traguardo Pensione!</h3>
            <p>Hai <strong>${p.lifeTokens.length} Gettoni Vita</strong> segreti. Dove ti ritiri?</p>
            <div class="gl-choice-grid">
              <button class="gl-opt-btn" id="gl-ret-villa"><strong>🏰 Villa dei Milionari</strong><span>Chi ha più Gettoni Vita in Villa vince +100.000 €!</span></button>
              <button class="gl-opt-btn" id="gl-ret-tenuta"><strong>🌿 Tenuta di Campagna</strong><span>Rendita sicura garantita di +60.000 € subito!</span></button>
            </div>
          </div>`;
        this.overlayEl.querySelector('#gl-ret-villa').onclick = () => this.h.onAction({ type: 'CHOOSE_RETIREMENT', place: 'villa' });
        this.overlayEl.querySelector('#gl-ret-tenuta').onclick = () => this.h.onAction({ type: 'CHOOSE_RETIREMENT', place: 'tenuta' });
      }
    }

    _renderPortfolio(p, canManageLoans) {
      this.overlayEl.innerHTML = `
        <div class="gl-choice-card gl-portfolio">
          <div class="gl-port-head">
            <h3>💼 Portafoglio di ${p.name}</h3>
            <button class="gl-icon-btn sm" id="gl-port-close">✕</button>
          </div>
          <div class="gl-port-sec">
            <strong>👔 Carriera:</strong> ${p.career ? `${p.career.icon} ${p.career.title} (${formatEur(p.career.salary)} / max ${formatEur(p.career.maxSalary)})` : 'Studente Universitario'}
          </div>
          <div class="gl-port-sec">
            <strong>🏡 Case (${p.houses.length}):</strong>
            ${p.houses.length ? p.houses.map(h => `<div>${h.icon} ${h.title} — Rivendita ${formatEur(h.sellValue)}</div>`).join('') : '<div>Nessuna casa</div>'}
          </div>
          <div class="gl-port-sec">
            <strong>🪙 Gettoni Vita:</strong> ${p.lifeTokens.length} gettoni segreti (svelati a fine partita)
          </div>
          <div class="gl-port-sec">
            <strong>🏦 Prestiti Bancari:</strong> ${p.loans} (rimborso: ${formatEur(p.loans * 25000)})
            ${canManageLoans ? `
              <div class="gl-loan-btns">
                <button class="gl-btn sm" id="gl-take-loan">+ Chiedi 20.000 €</button>
                <button class="gl-btn sm primary" id="gl-repay-loan" ${p.loans === 0 || p.cash < 25000 ? 'disabled' : ''}>Estingui (-25.000 €)</button>
              </div>` : ''}
          </div>
        </div>`;
      this.overlayEl.querySelector('#gl-port-close').onclick = () => { this.portfolioOpen = false; this.h.onRefresh(); };
      const tl = this.overlayEl.querySelector('#gl-take-loan');
      if (tl) tl.onclick = () => this.h.onAction({ type: 'TAKE_LOAN' });
      const rl = this.overlayEl.querySelector('#gl-repay-loan');
      if (rl) rl.onclick = () => this.h.onAction({ type: 'REPAY_LOAN' });
    }

    _renderGameOver(rankings) {
      this.overlayEl.innerHTML = `
        <div class="gl-choice-card gl-gameover">
          <h2>🏆 Classifica Finale</h2>
          <div class="gl-rank-list">
            ${rankings.map((r, i) => `
              <div class="gl-rank-row ${i === 0 ? 'winner' : ''}">
                <div class="gl-rank-top">
                  <span>#${i + 1} <strong>${r.name}</strong> (${r.careerTitle})</span>
                  <strong class="gl-net">${formatEur(r.netWorth)}</strong>
                </div>
                <small>
                  Contanti ${formatEur(r.cash)} · Case +${formatEur(r.housesTotal)} ·
                  Gettoni (${r.lifeTokens.length}) +${formatEur(r.tokensTotal)}
                  ${r.villaBonus ? ` · Villa +${formatEur(r.villaBonus)}` : ''}
                  ${r.loansCost ? ` · Prestiti -${formatEur(r.loansCost)}` : ''}
                </small>
              </div>`).join('')}
          </div>
          <button class="gl-btn primary full" id="gl-exit-btn">Torna a Coinquilink</button>
        </div>`;
      this.overlayEl.querySelector('#gl-exit-btn').onclick = () => this.h.onClose();
    }
  }

  GL.LifeUI = LifeUI;
})(window);
