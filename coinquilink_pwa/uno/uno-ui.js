(function (root) {
  const U = (root.UNO3D = root.UNO3D || {});
  const { COLORS, PLAY_COLORS, AVATAR_TYPES, cardSymbol, getShareableLink } = U;

  class UnoUI {
    constructor(rootEl, handlers, { colorblind = false } = {}) {
      this.root = rootEl;
      this.h = handlers;
      this.colorblind = !!colorblind;
      this.pickingWild3D = false;
      this.canCancelWild = false;
      this.toastTimer = null;

      this.root.innerHTML = `
        <div class="u-canvas-wrap"></div>
        <div class="u-hud-controls"></div>
        <div class="u-seats-layer"></div>
        <div class="u-toast"></div>
        <div class="u-overlay"></div>
        <div class="u-corner-uno"></div>
        <div class="u-hand-dock"></div>
      `;
      this.canvasEl = this.root.querySelector('.u-canvas-wrap');
      this.ctrlEl = this.root.querySelector('.u-hud-controls');
      this.seatsEl = this.root.querySelector('.u-seats-layer');
      this.toastEl = this.root.querySelector('.u-toast');
      this.overlayEl = this.root.querySelector('.u-overlay');
      this.cornerEl = this.root.querySelector('.u-corner-uno');
      this.dockEl = this.root.querySelector('.u-hand-dock');
    }

    showToast(msg) {
      this.toastEl.textContent = msg;
      this.toastEl.classList.add('show');
      clearTimeout(this.toastTimer);
      this.toastTimer = setTimeout(() => this.toastEl.classList.remove('show'), 2300);
    }

    renderLobby(lobby) {
      this.ctrlEl.innerHTML = `
        <button class="u-icon-btn" id="u-close">✕</button>
        <div class="u-brand">🃏 UNO 3D ARENA</div>
        <button class="u-icon-btn" id="u-cam">🎥</button>
      `;
      this.ctrlEl.querySelector('#u-close').onclick = () => this.h.onClose();
      this.ctrlEl.querySelector('#u-cam').onclick = () => this.h.onResetCamera();
      this.seatsEl.innerHTML = '';
      this.cornerEl.innerHTML = '';
      this.dockEl.innerHTML = '';

      const avHtml = AVATAR_TYPES.map(a => `
        <button class="u-av-opt ${lobby.myToken === a.id ? 'sel' : ''}" data-av="${a.id}" style="--av:${a.color}">
          <span>${a.emoji}</span><small>${a.label}</small>
        </button>
      `).join('');

      this.overlayEl.innerHTML = `
        <div class="u-lobby-card">
          <h2>Nuova Partita UNO</h2>
          <div class="u-field">
            <label>Il tuo nome</label>
            <input id="u-name-in" type="text" maxlength="16" value="${lobby.myName}">
          </div>
          <div class="u-field">
            <label>Scegli il tuo Avatar</label>
            <div class="u-av-grid">${avHtml}</div>
          </div>
          <div class="u-mode-tabs">
            <button class="u-tab ${lobby.vsAI ? 'active' : ''}" id="u-tab-ai">🤖 Solo vs AI</button>
            <button class="u-tab ${!lobby.vsAI ? 'active' : ''}" id="u-tab-mp">🌐 Online PeerJS</button>
          </div>
          ${lobby.vsAI ? `
            <div class="u-ai-row">
              <span>Avversari Bot:</span>
              <div class="u-seg">
                ${[1, 2, 3].map(n => `<button class="${lobby.aiCount === n ? 'active' : ''}" data-aic="${n}">${n}</button>`).join('')}
              </div>
            </div>
            <button class="u-btn primary full" id="u-start-btn" ${lobby.sceneLoading ? 'disabled' : ''}>
              ${lobby.sceneLoading ? 'Caricamento Tavolo 3D…' : '🚀 Distribuisci le Carte'}
            </button>
          ` : `
            ${lobby.roomCode ? `
              <div class="u-room-box">
                <div>Codice Stanza: <strong class="u-code">${lobby.roomCode}</strong></div>
                <button class="u-btn sm" id="u-copy-link">📋 Copia Link</button>
              </div>
              <div class="u-roster">
                ${lobby.players.map(p => `<span class="u-roster-pill">${p.name}</span>`).join('')}
              </div>
              ${lobby.isHost
                ? `<button class="u-btn primary full" id="u-start-btn" ${lobby.players.length < 2 ? 'disabled' : ''}>🚀 Avvia (${lobby.players.length} gioc.)</button>`
                : `<div class="u-wait-txt">In attesa dell'Host…</div>`}
            ` : `
              <button class="u-btn primary full" id="u-create-room">✨ Crea Stanza Online</button>
              <div class="u-join-row">
                <input id="u-join-code" placeholder="Codice stanza" maxlength="6" value="${lobby.pendingJoinCode || ''}">
                <button class="u-btn" id="u-join-btn">Entra</button>
              </div>
            `}
          `}
          ${lobby.error ? `<div class="u-err">${lobby.error}</div>` : ''}
        </div>
      `;

      const nameIn = this.overlayEl.querySelector('#u-name-in');
      nameIn.oninput = () => this.h.onSetName(nameIn.value.trim() || 'Giocatore', true);
      this.overlayEl.querySelectorAll('[data-av]').forEach(b => b.onclick = () => this.h.onPickToken(b.dataset.av));
      this.overlayEl.querySelector('#u-tab-ai').onclick = () => { if (!lobby.vsAI) this.h.onToggleAI(); };
      this.overlayEl.querySelector('#u-tab-mp').onclick = () => { if (lobby.vsAI) this.h.onToggleAI(); };
      this.overlayEl.querySelectorAll('[data-aic]').forEach(b => b.onclick = () => this.h.onSetAICount(Number(b.dataset.aic)));
      const startBtn = this.overlayEl.querySelector('#u-start-btn');
      if (startBtn) startBtn.onclick = () => this.h.onStartMatch();
      const createBtn = this.overlayEl.querySelector('#u-create-room');
      if (createBtn) createBtn.onclick = () => this.h.onCreateRoom();
      const joinBtn = this.overlayEl.querySelector('#u-join-btn');
      if (joinBtn) joinBtn.onclick = () => this.h.onJoinRoom(this.overlayEl.querySelector('#u-join-code').value);
      const copyBtn = this.overlayEl.querySelector('#u-copy-link');
      if (copyBtn) copyBtn.onclick = () => {
        navigator.clipboard?.writeText(getShareableLink(lobby.roomCode));
        this.showToast('Link stanza copiato!');
      };
    }

    _orderedSeats(players, localId) {
      const n = players.length;
      const myIdx = Math.max(0, players.findIndex(p => p.id === localId));
      const ordered = [];
      for (let i = 0; i < n; i++) ordered.push(players[(myIdx + i) % n]);

      const slotsByCount = {
        2: ['bottom', 'top'],
        3: ['bottom', 'left', 'right'],
        4: ['bottom', 'left', 'top', 'right']
      };
      const slots = slotsByCount[n] || slotsByCount[4];
      return ordered.map((p, i) => ({ player: p, slot: slots[i] || 'top' }));
    }

    renderGame(engine, localId, busy) {
      const s = engine.state;
      const active = engine.getActivePlayer();
      const me = engine.getPlayer(localId) || s.players[0];
      const isMyTurn = active && active.id === localId && !active.isAI && !busy && s.status === 'PLAYING';
      const colMeta = COLORS[s.activeColor] || COLORS.rosso;
      const dirSym = s.direction === 1 ? '↻' : '↺';

      // 1. Controlli minimali in alto a sinistra + indicatore colore/direzione compatto
      this.ctrlEl.innerHTML = `
        <div class="u-ctrl-left">
          <button class="u-icon-btn" id="u-close" title="Esci">✕</button>
          <button class="u-icon-btn" id="u-cam" title="Centra camera">🎥</button>
          <div class="u-dir-pill" style="background:${colMeta.hex}">
            <span>${dirSym}</span>
            <span>${this.colorblind ? `${colMeta.cbIcon} ` : ''}${colMeta.label}</span>
          </div>
          <span class="u-deck-pill">Mazzo ${s.drawPileCount}</span>
        </div>
      `;
      this.ctrlEl.querySelector('#u-close').onclick = () => this.h.onClose();
      this.ctrlEl.querySelector('#u-cam').onclick = () => this.h.onResetCamera();

      // 2. 4 Schede Avatar Fluttuanti attorno al Tavolo (Sinistra, Alto-Destra, Destra, Basso-Sinistra)
      const seatList = this._orderedSeats(s.players, localId);
      this.seatsEl.innerHTML = seatList.map(({ player: p, slot }) => {
        const cnt = p.handCount ?? p.hand?.length ?? 0;
        const isTurn = active?.id === p.id && s.status === 'PLAYING';
        return `
          <div class="u-seat seat-${slot} ${isTurn ? 'active' : ''}">
            <div class="u-seat-name">${p.name}</div>
            <div class="u-seat-body">
              <div class="u-seat-avatar" style="--avc:${p.color}">
                <span>${p.emoji || '🐧'}</span>
              </div>
              <div class="u-seat-count ${cnt === 1 ? 'one' : ''}">
                <span class="u-mini-cards">🃏</span>
                <strong>${cnt}</strong>
              </div>
            </div>
            ${p.saidUno && cnt <= 1 ? `<div class="u-uno-tag">UNO!</div>` : ''}
          </div>
        `;
      }).join('');

      // 3. Overlay solo per Fine Partita (il Selettore Colore è ora in 3D sopra gli scarti!)
      this.overlayEl.innerHTML = '';
      if (s.status === 'GAME_OVER') {
        this._renderGameOver(s.rankings);
      }

      // 4. Angolo Basso-Destra: Logo/Pulsante UNO!, Contesta UNO!, Pesca / Passa
      const myHand = Array.isArray(me?.hand) ? me.hand : [];
      const canCallUno = s.status === 'PLAYING' && me && !me.saidUno && (
        myHand.length === 1 || (myHand.length === 2 && isMyTurn)
      );
      const canContest = s.status === 'PLAYING' && s.unoVulnerableId && s.unoVulnerableId !== localId;
      const vulnPlayer = canContest ? engine.getPlayer(s.unoVulnerableId) : null;

      this.cornerEl.innerHTML = `
        <div class="u-corner-stack">
          ${canContest ? `<button class="u-btn danger pulse" id="u-contest-btn">🚨 Contesta (${vulnPlayer?.name || ''})</button>` : ''}
          ${isMyTurn && s.phase === 'PLAY' && !this.pickingWild3D ? `<button class="u-btn draw-btn" id="u-draw-btn">➕ Pesca</button>` : ''}
          ${isMyTurn && s.phase === 'DRAWN_DECISION' && !this.pickingWild3D ? `
            <button class="u-btn primary" id="u-play-drawn">▶ Gioca</button>
            <button class="u-btn" id="u-pass-btn">⏭️ Passa</button>
          ` : ''}
          <button class="u-uno-emblem ${canCallUno ? 'callable pulse' : ''}" id="u-uno-btn" ${canCallUno ? '' : 'disabled'}>
            <span>UNO</span>
          </button>
        </div>
      `;

      const unoBtn = this.cornerEl.querySelector('#u-uno-btn');
      if (unoBtn && canCallUno) unoBtn.onclick = () => this.h.onAction({ type: 'CALL_UNO' });
      const contestBtn = this.cornerEl.querySelector('#u-contest-btn');
      if (contestBtn) contestBtn.onclick = () => this.h.onAction({ type: 'CONTEST_UNO' });
      const drawBtn = this.cornerEl.querySelector('#u-draw-btn');
      if (drawBtn) drawBtn.onclick = () => this.h.onAction({ type: 'DRAW_CARD' });
      const passBtn = this.cornerEl.querySelector('#u-pass-btn');
      if (passBtn) passBtn.onclick = () => this.h.onAction({ type: 'PASS_TURN' });
      const playDrawnBtn = this.cornerEl.querySelector('#u-play-drawn');
      if (playDrawnBtn && s.drawnCardId) {
        const dc = myHand.find(c => c.id === s.drawnCardId);
        playDrawnBtn.onclick = () => this._onCardTap(dc);
      }

      // 5. Mano del Giocatore Locale in basso al centro (primo piano nitido)
      const playableIds = new Set(
        isMyTurn && !this.pickingWild3D ? engine.getPlayableCards(localId).map(c => c.id) : []
      );
      const compact = myHand.length >= 9;

      this.dockEl.innerHTML = `
        ${this.pickingWild3D ? `
          <div class="u-wild-banner">
            <span>🌈 Tocca uno spicchio 3D al centro per scegliere il colore</span>
            ${this.canCancelWild ? `<button class="u-btn sm" id="u-wild-cancel">Annulla</button>` : ''}
          </div>
        ` : (s.log[0] ? `<div class="u-status-pill">${s.log[0].msg}</div>` : '')}
        <div class="u-hand-scroll ${compact ? 'compact' : ''}">
          ${myHand.map(card => {
            const cMeta = COLORS[card.color] || COLORS.wild;
            const sym = cardSymbol(card);
            const canPlay = playableIds.has(card.id);
            const isDrawn = s.phase === 'DRAWN_DECISION' && s.drawnCardId === card.id;
            return `
              <button class="u-card ${card.color} ${canPlay ? 'playable' : 'dim'} ${isDrawn ? 'just-drawn' : ''}"
                      data-cid="${card.id}" style="--c1:${cMeta.hex};--c2:${cMeta.dark}" ${canPlay ? '' : 'disabled'}>
                <span class="u-c-oval"></span>
                <span class="u-c-top">${sym}${this.colorblind && card.color !== 'wild' ? ` ${cMeta.cbIcon}` : ''}</span>
                <span class="u-c-center">${sym}</span>
                <span class="u-c-bot">${this.colorblind && card.color !== 'wild' ? cMeta.cbIcon : sym}</span>
              </button>
            `;
          }).join('')}
        </div>
      `;

      const cancelWild = this.dockEl.querySelector('#u-wild-cancel');
      if (cancelWild) cancelWild.onclick = () => this.h.onCancelWild?.();

      this.dockEl.querySelectorAll('.u-card.playable').forEach(btn => {
        btn.onclick = () => {
          const card = myHand.find(c => c.id === btn.dataset.cid);
          if (card) this._onCardTap(card);
        };
      });
    }

    _onCardTap(card) {
      if (!card) return;
      if (card.color === 'wild') {
        this.h.onStartWild3D?.(card.id);
      } else {
        this.h.onAction({ type: 'PLAY_CARD', cardId: card.id });
      }
    }

    _renderGameOver(rankings) {
      const winner = rankings[0];
      this.overlayEl.innerHTML = `
        <div class="u-choice-card u-gameover">
          <h2>🏆 ${winner?.name || 'Vincitore'} Vince UNO!</h2>
          <p class="u-win-sub">Punti totalizzati dalle carte rimaste agli avversari: <strong>+${winner?.score || 0} pt</strong></p>
          <div class="u-rank-list">
            ${rankings.map((r, i) => `
              <div class="u-rank-row ${r.isWinner ? 'winner' : ''}">
                <span>#${i + 1} ${r.emoji || '🃏'} <strong>${r.name}</strong></span>
                <span>${r.isWinner ? `🏆 +${r.score} pt` : `${r.cardsLeft} carte (${r.handPoints} pt)`}</span>
              </div>
            `).join('')}
          </div>
          <button class="u-btn primary full" id="u-exit-btn">Torna a Coinquilink</button>
        </div>
      `;
      this.overlayEl.querySelector('#u-exit-btn').onclick = () => this.h.onClose();
    }
  }

  U.UnoUI = UnoUI;
})(window);
