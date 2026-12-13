(function (root) {
  const QZ = (root.QZ3D = root.QZ3D || {});
  const { ANSWER_META, AVATAR_TYPES, drawQRCodeToCanvas, getJoinUrl } = QZ;

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, m => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[m]));
  const RING_CIRC = 2 * Math.PI * 44; // r = 44 => ~276.46

  class QuizUI {
    constructor(rootEl, handlers, { colorblind = false } = {}) {
      this.root = rootEl;
      this.h = handlers;
      this.colorblind = !!colorblind;
      this.toastTimer = null;
      this.timerRaf = 0;
      this.confettiRaf = 0;
      this._lastTickSec = -1;
      this._prevRankOrder = new Map(); // playerId -> previous index for FLIP
      this._knownPlayerIds = new Set();

      this.root.innerHTML = `
        <div class="qz-studio-bg" aria-hidden="true">
          <div class="qz-beams"></div>
          <div class="qz-particles"></div>
        </div>
        <canvas class="qz-confetti-canvas" id="qz-confetti" aria-hidden="true"></canvas>
        <div class="qz-topbar"></div>
        <div class="qz-toast"></div>
        <div class="qz-stage"></div>
      `;
      this.topEl = this.root.querySelector('.qz-topbar');
      this.toastEl = this.root.querySelector('.qz-toast');
      this.stageEl = this.root.querySelector('.qz-stage');
      this.confettiCanvas = this.root.querySelector('#qz-confetti');
    }

    showToast(msg) {
      this.toastEl.textContent = msg;
      this.toastEl.classList.add('show');
      clearTimeout(this.toastTimer);
      this.toastTimer = setTimeout(() => this.toastEl.classList.remove('show'), 2500);
    }

    stopTimerLoop() {
      if (this.timerRaf) {
        cancelAnimationFrame(this.timerRaf);
        this.timerRaf = 0;
      }
      this._lastTickSec = -1;
    }

    stopConfetti() {
      if (this.confettiRaf) {
        cancelAnimationFrame(this.confettiRaf);
        this.confettiRaf = 0;
      }
      if (this.confettiCanvas) {
        const ctx = this.confettiCanvas.getContext('2d');
        ctx?.clearRect(0, 0, this.confettiCanvas.width, this.confettiCanvas.height);
        this.confettiCanvas.style.display = 'none';
      }
    }

    _startConfetti() {
      this.stopConfetti();
      const canvas = this.confettiCanvas;
      if (!canvas) return;
      canvas.style.display = 'block';
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = this.root.clientWidth || window.innerWidth;
      const h = this.root.clientHeight || window.innerHeight;
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      const ctx = canvas.getContext('2d');
      ctx.scale(dpr, dpr);

      const palette = ['#FACC15', '#38BDF8', '#10B981', '#F43F5E', '#A855F7', '#FB923C'];
      const pieces = Array.from({ length: 75 }, () => ({
        x: Math.random() * w,
        y: -20 - Math.random() * h * 0.6,
        vx: (Math.random() - 0.5) * 1.4,
        vy: 1.8 + Math.random() * 2.8,
        w: 7 + Math.random() * 6,
        h: 10 + Math.random() * 8,
        rot: Math.random() * Math.PI * 2,
        vr: (Math.random() - 0.5) * 0.14,
        col: palette[Math.floor(Math.random() * palette.length)]
      }));

      const loop = () => {
        ctx.clearRect(0, 0, w, h);
        for (let i = 0; i < pieces.length; i++) {
          const p = pieces[i];
          p.x += p.vx + Math.sin(p.y * 0.025) * 0.5;
          p.y += p.vy;
          p.rot += p.vr;
          if (p.y > h + 20) {
            p.y = -20;
            p.x = Math.random() * w;
          }
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          ctx.fillStyle = p.col;
          ctx.fillRect(-p.w * 0.5, -p.h * 0.5, p.w, p.h);
          ctx.restore();
        }
        this.confettiRaf = requestAnimationFrame(loop);
      };
      this.confettiRaf = requestAnimationFrame(loop);
    }

    _startLiveTimer(endsAt, durationMs, enableTicks = false) {
      this.stopTimerLoop();
      this._lastTickSec = Math.ceil(durationMs / 1000) + 1;

      const tick = () => {
        const numEl = this.stageEl.querySelector('#qz-timer-num');
        const ringEl = this.stageEl.querySelector('#qz-timer-ring');
        const wrapEl = this.stageEl.querySelector('#qz-timer-wrap');
        const barEl = this.stageEl.querySelector('#qz-timer-bar');
        if (!numEl && !ringEl && !barEl) return;

        const leftMs = Math.max(0, endsAt - Date.now());
        const sec = Math.ceil(leftMs / 1000);
        const ratio = Math.max(0, Math.min(1, leftMs / Math.max(1, durationMs)));

        // Cambio colore fluido: Ciano (>7s) -> Ambra (4..7s) -> Rosso pulsante (<=3s)
        const stateCls = sec <= 3 ? 'danger' : (sec <= 7 ? 'warn' : 'safe');

        if (numEl) numEl.textContent = String(sec);
        if (wrapEl) {
          wrapEl.classList.remove('safe', 'warn', 'danger');
          wrapEl.classList.add(stateCls);
        }
        if (ringEl) {
          ringEl.style.strokeDashoffset = (RING_CIRC * (1 - ratio)).toFixed(2);
        }
        if (barEl) {
          barEl.style.width = (ratio * 100).toFixed(1) + '%';
          barEl.classList.remove('safe', 'warn', 'danger');
          barEl.classList.add(stateCls);
        }

        // Tick-tock di tensione negli ultimi 5 secondi
        if (enableTicks && sec > 0 && sec <= 5 && sec < this._lastTickSec) {
          this._lastTickSec = sec;
          this.h.onTimerTick?.(sec);
        } else if (sec < this._lastTickSec) {
          this._lastTickSec = sec;
        }

        if (leftMs > 0) this.timerRaf = requestAnimationFrame(tick);
      };
      this.timerRaf = requestAnimationFrame(tick);
    }

    _animateCounters() {
      const els = this.stageEl.querySelectorAll('[data-count-to]');
      if (!els.length) return;
      const start = performance.now();
      const dur = 820;
      const step = (now) => {
        const t = Math.min(1, (now - start) / dur);
        const ease = 1 - Math.pow(1 - t, 3);
        els.forEach(el => {
          const from = Number(el.dataset.countFrom) || 0;
          const to = Number(el.dataset.countTo) || 0;
          el.textContent = Math.round(from + (to - from) * ease).toLocaleString('it-IT') + ' pt';
        });
        if (t < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    }

    // FLIP Animation reale per il riordino fluido delle righe classifica
    _runLeaderboardFLIP(rankings) {
      const rows = this.stageEl.querySelectorAll('.qz-lb-row[data-pid]');
      if (!rows.length) return;
      const rowHeight = 68;
      rows.forEach((row, newIdx) => {
        const pid = row.dataset.pid;
        const oldIdx = this._prevRankOrder.has(pid) ? this._prevRankOrder.get(pid) : newIdx;
        const deltaY = (oldIdx - newIdx) * rowHeight;
        if (deltaY !== 0) {
          row.style.transition = 'none';
          row.style.transform = `translateY(${deltaY}px)`;
          requestAnimationFrame(() => {
            requestAnimationFrame(() => {
              row.style.transition = 'transform 680ms cubic-bezier(0.22, 1, 0.36, 1)';
              row.style.transform = 'translateY(0)';
            });
          });
        }
      });
      this._prevRankOrder.clear();
      rankings.forEach((r, idx) => this._prevRankOrder.set(r.id, idx));
    }

    // ========================================================================
    // 1. SCHERMATA SCELTA RUOLO
    // ========================================================================
    renderRoleSelect(ctx) {
      this.stopTimerLoop();
      this.stopConfetti();
      this.root.classList.remove('mode-tv', 'mode-phone', 'mode-single');

      this.topEl.innerHTML = `
        <button class="qz-icon-btn" id="qz-close">✕</button>
        <div class="qz-brand">📺 SERATA QUIZ ARENA</div>
        <div class="qz-spacer"></div>
      `;
      this.topEl.querySelector('#qz-close').onclick = () => this.h.onClose();

      const avHtml = AVATAR_TYPES.map(a => `
        <button class="qz-av-opt ${ctx.myToken === a.id ? 'sel' : ''}" data-av="${a.id}" style="--av:${a.color}">
          <span>${a.emoji}</span><small>${a.label}</small>
        </button>
      `).join('');

      this.stageEl.innerHTML = `
        <div class="qz-role-wrap">
          <div class="qz-card qz-hero-card">
            <div class="qz-live-kicker">● GAME SHOW INTERATTIVO DUAL-SCREEN</div>
            <h2>Scegli come vuoi partecipare</h2>
            <p class="qz-sub">Trasforma il televisore in uno studio TV e usa gli smartphone come buzzer tattili a zero latenza.</p>

            <div class="qz-role-grid">
              <button class="qz-role-btn tv" id="qz-pick-tv">
                <span class="qz-role-ic">📺</span>
                <strong>Schermo TV (Regia)</strong>
                <small>Grafica Broadcast 16:9, QR Code neon, Voce Presentatore e classifica animata.</small>
              </button>

              <button class="qz-role-btn phone" id="qz-pick-phone">
                <span class="qz-role-ic">📱</span>
                <strong>Controller Smartphone</strong>
                <small>Pulsantiera gigante A/B/C/D a tutto schermo con vibrazione aptica.</small>
              </button>

              <button class="qz-role-btn single" id="qz-pick-single">
                <span class="qz-role-ic">🎮</span>
                <strong>Schermo Singolo</strong>
                <small>Gioca subito su questo dispositivo contro 3 Bot AI senza TV esterna.</small>
              </button>
            </div>
          </div>

          <div class="qz-card qz-profile-card">
            <div class="qz-field">
              <label>Il tuo nome</label>
              <input id="qz-name-in" type="text" maxlength="16" value="${esc(ctx.myName)}">
            </div>
            <div class="qz-field">
              <label>Il tuo Avatar</label>
              <div class="qz-av-grid">${avHtml}</div>
            </div>
            <div class="qz-join-quick">
              <input id="qz-code-in" class="qz-code-inp" maxlength="6" placeholder="CODICE 6 CAR." value="${esc(ctx.pendingJoinCode || '')}">
              <button class="qz-btn primary" id="qz-join-now">Entra col Codice</button>
            </div>
            ${ctx.error ? `<div class="qz-err">${esc(ctx.error)}</div>` : ''}
          </div>
        </div>
      `;

      const nameIn = this.stageEl.querySelector('#qz-name-in');
      nameIn.oninput = () => this.h.onSetName(nameIn.value.trim() || 'Giocatore', true);
      this.stageEl.querySelectorAll('[data-av]').forEach(b => b.onclick = () => this.h.onPickToken(b.dataset.av));
      this.stageEl.querySelector('#qz-pick-tv').onclick = () => this.h.onChooseRole('tv');
      this.stageEl.querySelector('#qz-pick-phone').onclick = () => {
        const code = this.stageEl.querySelector('#qz-code-in').value.trim();
        if (code.length >= 4) this.h.onJoinAsPhone(code);
        else this.h.onChooseRole('phone');
      };
      this.stageEl.querySelector('#qz-pick-single').onclick = () => this.h.onChooseRole('single');
      this.stageEl.querySelector('#qz-join-now').onclick = () => {
        this.h.onJoinAsPhone(this.stageEl.querySelector('#qz-code-in').value.trim());
      };
    }

    // ========================================================================
    // 2. ROUTER PRINCIPALE (TV | PHONE | SINGLE)
    // ========================================================================
    renderGame(engine, ctx) {
      this.stopTimerLoop();
      const s = engine.state;
      this.root.classList.toggle('mode-tv', ctx.role === 'tv');
      this.root.classList.toggle('mode-phone', ctx.role === 'phone');
      this.root.classList.toggle('mode-single', ctx.role === 'single');

      if (s.status !== 'PODIUM') this.stopConfetti();

      if (ctx.role === 'tv') {
        this._renderTV(engine, ctx);
      } else if (ctx.role === 'phone') {
        this._renderPhone(engine, ctx);
      } else {
        this._renderSingle(engine, ctx);
      }

      const playTicks = ctx.role === 'tv' || ctx.role === 'single';
      if (s.status === 'ANSWERING' && s.questionEndsAt > Date.now()) {
        this._startLiveTimer(s.questionEndsAt, s.questionDurationMs, playTicks);
      } else if (s.status === 'CATEGORY_VOTE' && s.voteEndsAt > Date.now()) {
        this._startLiveTimer(s.voteEndsAt, s.voteEndsAt - s.voteStartedAt, false);
      }

      if (s.status === 'LEADERBOARD' && (ctx.role === 'tv' || ctx.role === 'single')) {
        this._animateCounters();
        this._runLeaderboardFLIP(s.rankings);
      }
      if (s.status === 'PODIUM' && (ctx.role === 'tv' || ctx.role === 'single')) {
        this._startConfetti();
      }
    }

    // ========================================================================
    // 3. REGIA VISIVA SCHERMO TV (16:9 LANDSCAPE BROADCAST UI)
    // ========================================================================
    _renderTV(engine, ctx) {
      const s = engine.state;
      const code = ctx.roomCode || s.roomCode || '------';
      const totalQ = s.totalRounds * s.questionsPerRound;
      const globalQ = s.roundIndex * s.questionsPerRound + s.questionInRound + 1;
      const connectedCount = engine.getConnectedPlayers().length;
      const vipPlayer = s.players.find(p => !p.isAI && p.connected !== false);

      // Header Broadcast Televisivo
      this.topEl.innerHTML = `
        <div class="qz-bc-left">
          <button class="qz-icon-btn" id="qz-close" title="Esci">✕</button>
          <div class="qz-live-pill"><span class="qz-live-dot"></span>LIVE • STANZA <strong>${esc(code)}</strong></div>
        </div>
        <div class="qz-bc-center">
          ${s.status === 'LOBBY'
            ? `<span class="qz-bc-meta">SALA D'ATTESA • SERATA QUIZ</span>`
            : `<span class="qz-bc-meta">Round ${s.roundIndex + 1}/${s.totalRounds} • Domanda ${Math.min(globalQ, totalQ)}/${totalQ}</span>`}
          <span class="qz-bc-count">👥 ${connectedCount} conness${connectedCount === 1 ? 'o' : 'i'}</span>
        </div>
        <div class="qz-bc-right">
          <button class="qz-btn sm ${ctx.ttsEnabled ? 'tts-on' : ''}" id="qz-tts-btn" title="Voce Presentatore">
            ${ctx.ttsEnabled ? '🎙️ Voce ON' : '🔇 Voce OFF'}
          </button>
          <button class="qz-btn sm cast-btn" id="qz-cast-btn">📡 Cast</button>
        </div>
      `;
      this.topEl.querySelector('#qz-close').onclick = () => this.h.onClose();
      this.topEl.querySelector('#qz-tts-btn').onclick = () => this.h.onToggleTTS();
      this.topEl.querySelector('#qz-cast-btn').onclick = () => this.h.onCastToTV();

      // --- LOBBY TV SPETTACOLARE ---
      if (s.status === 'LOBBY') {
        const joinUrl = getJoinUrl(code);
        this.stageEl.innerHTML = `
          <div class="qz-tv-lobby">
            <div class="qz-tv-qr-panel">
              <div class="qz-kicker">UNISCITI CON LO SMARTPHONE</div>
              <div class="qz-qr-neon-frame">
                <canvas id="qz-qr-canvas" class="qz-qr-canvas"></canvas>
              </div>
              <div class="qz-big-code">${esc(code)}</div>
              <div class="qz-steps-box">
                <span><strong>1.</strong> Inquadra il QR con la fotocamera</span>
                <span><strong>2.</strong> Scegli il tuo avatar e premi Entra</span>
              </div>
              <div class="qz-tv-links">
                <button class="qz-btn sm" id="qz-copy-join">📋 Copia Link</button>
                <button class="qz-btn sm" id="qz-open-ctrl-tab">📱 Test Controller</button>
              </div>
            </div>

            <div class="qz-tv-players-panel">
              <div class="qz-panel-head">
                <div>
                  <h3>Concorrenti in Studio (${s.players.length}/12)</h3>
                  <small class="qz-sub">${vipPlayer ? `👑 VIP Host: ${esc(vipPlayer.name)} può avviare dal telefono` : 'In attesa del primo giocatore…'}</small>
                </div>
                <button class="qz-btn sm" id="qz-add-bot">+ Bot AI</button>
              </div>
              <div class="qz-lobby-grid">
                ${s.players.length ? s.players.map(p => {
                  const isNew = !this._knownPlayerIds.has(p.id);
                  const isVip = vipPlayer && vipPlayer.id === p.id;
                  return `
                    <div class="qz-avatar-tile ${isNew ? 'pop-in' : ''} ${p.connected === false ? 'off' : ''}" style="--av:${p.color}">
                      ${isVip ? `<span class="qz-vip-badge">👑 VIP</span>` : ''}
                      <span class="qz-av-emo">${p.emoji}</span>
                      <strong>${esc(p.name)}</strong>
                      <span class="qz-ready-badge">PRONTO</span>
                      ${p.isAI ? `<button class="qz-rm-bot" data-rmbot="${p.id}" title="Rimuovi bot">✕</button>` : ''}
                    </div>
                  `;
                }).join('') : `<div class="qz-empty-lobby">Inquadra il QR Code per entrare nello studio TV,<br>oppure aggiungi un Bot AI per provare subito!</div>`}
              </div>
              <button class="qz-btn primary xl full" id="qz-start-tv" ${s.players.length < 1 ? 'disabled' : ''}>
                🚀 Inizia Serata Quiz (${s.players.length} gioc.)
              </button>
            </div>
          </div>
        `;
        s.players.forEach(p => this._knownPlayerIds.add(p.id));

        const canvas = this.stageEl.querySelector('#qz-qr-canvas');
        drawQRCodeToCanvas(canvas, joinUrl, { size: 220 });
        this.stageEl.querySelector('#qz-copy-join').onclick = () => {
          navigator.clipboard?.writeText(joinUrl);
          this.showToast('Link giocatori copiato!');
        };
        this.stageEl.querySelector('#qz-open-ctrl-tab').onclick = () => window.open(joinUrl, '_blank');
        this.stageEl.querySelector('#qz-add-bot').onclick = () => this.h.onAddBot();
        this.stageEl.querySelectorAll('[data-rmbot]').forEach(b => b.onclick = () => this.h.onRemoveBot(b.dataset.rmbot));
        this.stageEl.querySelector('#qz-start-tv').onclick = () => this.h.onStartGame();
        return;
      }

      // --- VOTAZIONE CATEGORIA ---
      if (s.status === 'CATEGORY_VOTE') {
        const tally = {};
        s.voteOptions.forEach(o => tally[o.id] = 0);
        Object.values(s.votes).forEach(cid => { if (tally[cid] !== undefined) tally[cid]++; });
        const votedCount = Object.keys(s.votes).length;

        this.stageEl.innerHTML = `
          <div class="qz-tv-center">
            <div class="qz-round-pill">Round ${s.roundIndex + 1}/${s.totalRounds} • <strong>${esc(s.roundMode.name)}</strong> (${esc(s.roundMode.badge)})</div>
            <h1 class="qz-tv-h1">🗳️ Votate la Categoria sui Telefoni!</h1>
            <div class="qz-timer-bar-wrap"><div id="qz-timer-bar" class="qz-timer-bar safe"></div></div>
            <div class="qz-cat-grid">
              ${s.voteOptions.map(c => `
                <div class="qz-cat-card" style="--cat:${c.color}">
                  <span class="qz-cat-emo">${c.emoji}</span>
                  <strong>${esc(c.name)}</strong>
                  <span class="qz-vote-count">${tally[c.id]} vot${tally[c.id] === 1 ? 'o' : 'i'}</span>
                </div>
              `).join('')}
            </div>
            <div class="qz-ans-pills">
              ${s.players.map(p => `<span class="qz-av-pill ${s.votes[p.id] ? 'lit' : ''}">${p.emoji} ${esc(p.name)}</span>`).join('')}
            </div>
            <div class="qz-sub-info">${votedCount}/${connectedCount} hanno votato</div>
          </div>
        `;
        return;
      }

      // --- INTRO DOMANDA ---
      if (s.status === 'QUESTION_INTRO') {
        const cat = s.chosenCategory;
        this.stageEl.innerHTML = `
          <div class="qz-tv-center qz-intro-pop">
            <div class="qz-round-pill">${esc(s.roundMode.name)} • ${esc(s.roundMode.badge)}</div>
            <div class="qz-intro-emo">${cat?.emoji || '⚡'}</div>
            <h1 class="qz-tv-h1">${esc(cat?.name || '')}</h1>
            <div class="qz-intro-qnum">Domanda ${s.questionInRound + 1} di ${s.questionsPerRound}</div>
            <p class="qz-sub">${esc(s.roundMode.desc)}</p>
          </div>
        `;
        return;
      }

      // --- SCHERMATA DOMANDA TV (TIMER CIRCOLARE SVG + PILLOLE AVATAR + 2x2) ---
      if (s.status === 'ANSWERING') {
        const q = s.currentQuestion;
        const answeredCnt = Object.keys(s.answers).length;
        const initSec = Math.ceil(s.questionDurationMs / 1000);

        this.stageEl.innerHTML = `
          <div class="qz-tv-question-screen">
            <div class="qz-tv-qhead">
              <div class="qz-qhead-left">
                <span class="qz-round-pill">${s.chosenCategory?.emoji || ''} ${esc(s.chosenCategory?.name || '')} • ${esc(s.roundMode.badge)}</span>
                <div class="qz-ans-progress">
                  <span class="qz-ans-label"><strong>${answeredCnt}/${connectedCount}</strong> hanno risposto</span>
                  <div class="qz-ans-pills">
                    ${s.players.filter(p => p.connected !== false).map(p => `
                      <span class="qz-av-pill ${s.answers[p.id] ? 'lit' : ''}" title="${esc(p.name)}">${p.emoji}</span>
                    `).join('')}
                  </div>
                </div>
              </div>

              <div class="qz-svg-timer safe" id="qz-timer-wrap">
                <svg viewBox="0 0 100 100">
                  <circle class="qz-ring-bg" cx="50" cy="50" r="44"></circle>
                  <circle class="qz-ring-fg" id="qz-timer-ring" cx="50" cy="50" r="44"
                          stroke-dasharray="${RING_CIRC.toFixed(2)}" stroke-dashoffset="0"></circle>
                </svg>
                <span id="qz-timer-num">${initSec}</span>
              </div>
            </div>

            <div class="qz-tv-qbox">${esc(q.q)}</div>

            <div class="qz-tv-opts">
              ${q.a.map((opt, idx) => {
                const m = ANSWER_META[idx];
                const bg = this.colorblind ? m.cbHex : m.hex;
                return `
                  <div class="qz-tv-opt" style="--opt:${bg}">
                    <span class="qz-opt-badge">${m.shape} ${m.letter}</span>
                    <span class="qz-opt-txt">${esc(opt)}</span>
                  </div>
                `;
              }).join('')}
            </div>
          </div>
        `;
        return;
      }

      // --- REVEAL CON ESPLOSIONE SMERALDO + BARRE PERCENTUALI + PIÙ VELOCE ---
      if (s.status === 'REVEAL') {
        const q = s.currentQuestion;
        const rev = s.revealSummary;
        const totalVotes = (rev?.counts || []).reduce((a, b) => a + b, 0) || 1;
        const fastest = rev?.fastestId ? engine.getPlayer(rev.fastestId) : null;
        const fastestPts = rev?.fastestId ? (s.answers?.[rev.fastestId]?.points || 0) : 0;

        this.stageEl.innerHTML = `
          <div class="qz-tv-question-screen">
            <div class="qz-tv-qhead">
              <span class="qz-round-pill">✅ Risposta Esatta</span>
              ${fastest
                ? `<span class="qz-fast-pill">⚡ Più veloce: <strong>${esc(fastest.name)}</strong> (+${fastestPts.toLocaleString('it-IT')} pt • ${(rev.fastestMs / 1000).toFixed(2)}s)</span>`
                : `<span class="qz-fast-pill">Nessuno ha indovinato stavolta!</span>`}
              <button class="qz-btn primary" id="qz-tv-next-lb">Classifica →</button>
            </div>

            <div class="qz-tv-qbox small">${esc(q.q)}</div>

            <div class="qz-tv-opts reveal-mode">
              ${q.a.map((opt, idx) => {
                const m = ANSWER_META[idx];
                const bg = this.colorblind ? m.cbHex : m.hex;
                const isOk = idx === rev?.okIdx;
                const cnt = rev?.counts?.[idx] || 0;
                const pct = Math.round((cnt / totalVotes) * 100);
                return `
                  <div class="qz-tv-opt ${isOk ? 'correct-burst' : 'wrong-dim'}" style="--opt:${bg}">
                    <div class="qz-opt-pct-fill" style="width:${pct}%"></div>
                    <span class="qz-opt-badge">${m.shape} ${m.letter}</span>
                    <span class="qz-opt-txt">${esc(opt)}</span>
                    <span class="qz-opt-pct-tag">${pct}% (${cnt})</span>
                  </div>
                `;
              }).join('')}
            </div>
          </div>
        `;
        this.stageEl.querySelector('#qz-tv-next-lb').onclick = () => this.h.onTVAdvance();
        return;
      }

      // --- CLASSIFICA ANIMATA (FLIP + CONTATORI CRESCENTI + SERIE FUOCO) ---
      if (s.status === 'LEADERBOARD') {
        this.stageEl.innerHTML = `
          <div class="qz-tv-center">
            <h1 class="qz-tv-h1">🏆 Classifica Studio</h1>
            <div class="qz-lb-list">
              ${s.rankings.slice(0, 8).map(r => `
                <div class="qz-lb-row ${r.rank === 1 ? 'top' : ''}" data-pid="${r.id}">
                  <span class="qz-lb-rank">#${r.rank}</span>
                  <span class="qz-lb-av">${r.emoji}</span>
                  <span class="qz-lb-name">
                    ${esc(r.name)}
                    ${r.streak >= 2 ? `<em class="qz-streak">🔥 x${r.streak}</em>` : ''}
                  </span>
                  ${r.lastDelta > 0 ? `<span class="qz-lb-delta">+${r.lastDelta.toLocaleString('it-IT')}</span>` : ''}
                  <strong class="qz-lb-score" data-count-from="${r.prevScore}" data-count-to="${r.score}">${r.prevScore.toLocaleString('it-IT')} pt</strong>
                </div>
              `).join('')}
            </div>
            <button class="qz-btn primary xl" id="qz-tv-continue">Prossima Sfida →</button>
          </div>
        `;
        this.stageEl.querySelector('#qz-tv-continue').onclick = () => this.h.onTVAdvance();
        return;
      }

      if (s.status === 'PODIUM') {
        this._renderPodium(s.rankings, ctx.awards || [], true);
      }
    }

    // ========================================================================
    // 4. CONTROLLER SMARTPHONE ERGONOMICO (BUZZER 75% SCHERMO + ESITO TINTA)
    // ========================================================================
    _renderPhone(engine, ctx) {
      const s = engine.state;
      const me = engine.getPlayer(ctx.localId);
      const sorted = s.rankings?.length ? s.rankings : engine._computeRankings();
      const myRankObj = sorted.find(r => r.id === ctx.localId);
      const myRank = myRankObj?.rank || '-';
      const leaderScore = sorted[0]?.score || 0;
      const gapFromFirst = Math.max(0, leaderScore - (me?.score || 0));
      const vipPlayer = s.players.find(p => !p.isAI && p.connected !== false);
      const isVip = vipPlayer && vipPlayer.id === ctx.localId;

      this.topEl.innerHTML = `
        <button class="qz-icon-btn" id="qz-close">✕</button>
        <div class="qz-phone-hdr">
          <span class="qz-ph-av">${me?.emoji || '🐧'}</span>
          <div class="qz-ph-meta">
            <strong>${esc(me?.name || ctx.myName)}</strong>
            <small>Posizione #${myRank}${me?.streak >= 2 ? ` • 🔥 x${me.streak}` : ''}</small>
          </div>
        </div>
        <div class="qz-my-score-pill">${(me?.score || 0).toLocaleString('it-IT')} pt</div>
      `;
      this.topEl.querySelector('#qz-close').onclick = () => this.h.onClose();

      if (!ctx.connected) {
        this.stageEl.innerHTML = `
          <div class="qz-card qz-phone-connect">
            <h3>Connetti alla TV</h3>
            <p class="qz-sub">Inserisci il codice a 6 caratteri mostrato sullo schermo del salotto.</p>
            <input id="qz-phone-code" class="qz-code-inp" maxlength="6" placeholder="CODICE" value="${esc(ctx.pendingJoinCode || '')}">
            <button class="qz-btn primary full xl" id="qz-phone-join">🚀 Entra in Studio</button>
            ${ctx.error ? `<div class="qz-err">${esc(ctx.error)}</div>` : ''}
          </div>
        `;
        this.stageEl.querySelector('#qz-phone-join').onclick = () => {
          this.h.onJoinAsPhone(this.stageEl.querySelector('#qz-phone-code').value.trim());
        };
        return;
      }

      if (s.status === 'LOBBY') {
        this.stageEl.innerHTML = `
          <div class="qz-phone-center">
            ${isVip ? `<span class="qz-vip-pill">👑 SEI IL VIP HOST</span>` : ''}
            <div class="qz-phone-av-big">${me?.emoji || '🐧'}</div>
            <h2>Sei in Studio, ${esc(me?.name || ctx.myName)}!</h2>
            <p class="qz-sub">Stanza <strong>${esc(ctx.roomCode)}</strong> • ${s.players.length} concorrenti pronti.</p>
            ${isVip
              ? `<button class="qz-btn primary xl full" id="qz-vip-start">🚀 Inizia Serata Quiz</button>`
              : `<p class="qz-sub">Guarda lo schermo TV, si parte tra poco!</p>`}
          </div>
        `;
        const vipBtn = this.stageEl.querySelector('#qz-vip-start');
        if (vipBtn) vipBtn.onclick = () => this.h.onVipStartGame();
        return;
      }

      if (s.status === 'CATEGORY_VOTE') {
        const myVote = s.votes?.[ctx.localId];
        this.stageEl.innerHTML = `
          <div class="qz-phone-pad">
            <div class="qz-phone-banner">🗳️ Vota la Categoria del Round ${s.roundIndex + 1}</div>
            ${myVote ? `
              <div class="qz-phone-center">
                <div class="qz-phone-av-big">✅</div>
                <h3>Voto registrato!</h3>
                <p class="qz-sub">Guarda la TV per la categoria scelta…</p>
              </div>
            ` : `
              <div class="qz-phone-vote-list">
                ${s.voteOptions.map(c => `
                  <button class="qz-vote-btn" data-cat="${c.id}" style="--cat:${c.color}">
                    <span>${c.emoji}</span>
                    <strong>${esc(c.name)}</strong>
                  </button>
                `).join('')}
              </div>
            `}
          </div>
        `;
        this.stageEl.querySelectorAll('[data-cat]').forEach(b => b.onclick = () => this.h.onVoteCategory(b.dataset.cat));
        return;
      }

      if (s.status === 'QUESTION_INTRO') {
        this.stageEl.innerHTML = `
          <div class="qz-phone-center">
            <div class="qz-round-pill">${esc(s.roundMode?.name || '')} • ${esc(s.roundMode?.badge || '')}</div>
            <div class="qz-phone-av-big">👀</div>
            <h2>Occhi sulla TV!</h2>
            <p class="qz-sub">Prepara le dita sui pulsanti A / B / C / D…</p>
          </div>
        `;
        return;
      }

      if (s.status === 'ANSWERING') {
        const myAns = s.answers?.[ctx.localId];
        if (myAns) {
          const picked = ANSWER_META[myAns.choiceIdx];
          this.stageEl.innerHTML = `
            <div class="qz-phone-center locked-tint">
              <div class="qz-phone-av-big">🔒</div>
              <h2>Risposta ${picked ? `${picked.shape} ${picked.letter}` : ''} inviata!</h2>
              <p class="qz-sub">Guarda la TV: risultato in arrivo…</p>
            </div>
          `;
          return;
        }

        // Buzzer 2x2 Gigante (75%+ dello schermo)
        this.stageEl.innerHTML = `
          <div class="qz-buzzer-screen">
            <div class="qz-buzzer-top">
              <div class="qz-timer-bar-wrap"><div id="qz-timer-bar" class="qz-timer-bar safe"></div></div>
              <div class="qz-phone-banner">
                <span>${me?.streak >= 2 ? `🔥 Serie x${me.streak}` : 'PREMI IL TUO BUZZER!'}</span>
                <strong id="qz-timer-num">${Math.ceil(s.questionDurationMs / 1000)}</strong>
              </div>
            </div>
            <div class="qz-keypad-grid">
              ${ANSWER_META.map(m => {
                const bg = this.colorblind ? m.cbHex : m.hex;
                return `
                  <button class="qz-key-btn" data-ans="${m.idx}" style="--opt:${bg}">
                    <span class="qz-key-shape">${m.shape}</span>
                    <strong class="qz-key-letter">${m.letter}</strong>
                  </button>
                `;
              }).join('')}
            </div>
          </div>
        `;
        this.stageEl.querySelectorAll('[data-ans]').forEach(b => b.onclick = () => this.h.onSubmitAnswer(Number(b.dataset.ans)));
        return;
      }

      if (s.status === 'REVEAL' || s.status === 'LEADERBOARD') {
        const myAns = s.answers?.[ctx.localId];
        const ok = !!myAns?.correct;
        this.stageEl.innerHTML = `
          <div class="qz-phone-outcome ${ok ? 'is-ok' : 'is-ko'}">
            <div class="qz-outcome-ic">${ok ? '✅' : '❌'}</div>
            <h1>${ok ? `+${(myAns.points || 0).toLocaleString('it-IT')} pt!` : 'Risposta Errata'}</h1>
            <p class="qz-outcome-gap">
              ${myRank === 1
                ? '👑 Sei in testa alla classifica!'
                : `Sei #${myRank} • a -${gapFromFirst.toLocaleString('it-IT')} pt dal 1° posto`}
            </p>
            <div class="qz-phone-stats">
              <span>Totale: <strong>${(me?.score || 0).toLocaleString('it-IT')} pt</strong></span>
              <span>Serie: <strong>🔥 x${me?.streak || 0}</strong></span>
            </div>
          </div>
        `;
        return;
      }

      if (s.status === 'PODIUM') {
        this.stageEl.innerHTML = `
          <div class="qz-phone-center">
            <div class="qz-phone-av-big">${myRank === 1 ? '🏆' : (myRank <= 3 ? '🏅' : '👏')}</div>
            <h2>Classifica Finale: #${myRank}</h2>
            <p class="qz-sub">Punteggio: <strong>${(me?.score || 0).toLocaleString('it-IT')} pt</strong></p>
            ${isVip
              ? `<button class="qz-btn primary xl full" id="qz-vip-rematch">🔄 Nuova Partita (Stessi Giocatori)</button>`
              : `<p class="qz-sub">Guarda il podio e i premi sulla TV!</p>`}
          </div>
        `;
        const vr = this.stageEl.querySelector('#qz-vip-rematch');
        if (vr) vr.onclick = () => this.h.onVipRematch();
      }
    }

    // ========================================================================
    // 5. MODALITÀ SCHERMO SINGOLO (FALLBACK)
    // ========================================================================
    _renderSingle(engine, ctx) {
      const s = engine.state;
      const me = engine.getPlayer(ctx.localId);

      this.topEl.innerHTML = `
        <button class="qz-icon-btn" id="qz-close">✕</button>
        <div class="qz-brand">🎮 SERATA QUIZ SINGOLO</div>
        <div class="qz-my-score-pill">${(me?.score || 0).toLocaleString('it-IT')} pt</div>
      `;
      this.topEl.querySelector('#qz-close').onclick = () => this.h.onClose();

      if (s.status === 'CATEGORY_VOTE') {
        this.stageEl.innerHTML = `
          <div class="qz-tv-center">
            <div class="qz-round-pill">Round ${s.roundIndex + 1}/${s.totalRounds} • ${esc(s.roundMode.name)} (${esc(s.roundMode.badge)})</div>
            <h2>🗳️ Scegli la Categoria</h2>
            <div class="qz-phone-vote-list">
              ${s.voteOptions.map(c => `
                <button class="qz-vote-btn" data-cat="${c.id}" style="--cat:${c.color}">
                  <span>${c.emoji}</span><strong>${esc(c.name)}</strong>
                </button>
              `).join('')}
            </div>
          </div>
        `;
        this.stageEl.querySelectorAll('[data-cat]').forEach(b => b.onclick = () => this.h.onVoteCategory(b.dataset.cat));
        return;
      }

      if (s.status === 'QUESTION_INTRO') {
        const cat = s.chosenCategory;
        this.stageEl.innerHTML = `
          <div class="qz-tv-center qz-intro-pop">
            <div class="qz-round-pill">${esc(s.roundMode.name)} • ${esc(s.roundMode.badge)}</div>
            <div class="qz-intro-emo">${cat?.emoji || '⚡'}</div>
            <h2>${esc(cat?.name || '')}</h2>
            <div class="qz-intro-qnum">Domanda ${s.questionInRound + 1} di ${s.questionsPerRound}</div>
          </div>
        `;
        return;
      }

      if (s.status === 'ANSWERING') {
        const q = s.currentQuestion;
        const myAns = s.answers?.[ctx.localId];
        const initSec = Math.ceil(s.questionDurationMs / 1000);
        this.stageEl.innerHTML = `
          <div class="qz-single-wrap">
            <div class="qz-tv-qhead">
              <span class="qz-round-pill">${s.chosenCategory?.emoji || ''} Q${s.questionInRound + 1}/${s.questionsPerRound}</span>
              <div class="qz-svg-timer compact safe" id="qz-timer-wrap">
                <svg viewBox="0 0 100 100">
                  <circle class="qz-ring-bg" cx="50" cy="50" r="44"></circle>
                  <circle class="qz-ring-fg" id="qz-timer-ring" cx="50" cy="50" r="44"
                          stroke-dasharray="${RING_CIRC.toFixed(2)}" stroke-dashoffset="0"></circle>
                </svg>
                <span id="qz-timer-num">${initSec}</span>
              </div>
              <span class="qz-round-pill">${me?.streak >= 2 ? `🔥 x${me.streak}` : esc(s.roundMode.badge)}</span>
            </div>
            <div class="qz-tv-qbox small">${esc(q.q)}</div>
            <div class="qz-single-opts">
              ${q.a.map((opt, idx) => {
                const m = ANSWER_META[idx];
                const bg = this.colorblind ? m.cbHex : m.hex;
                return `
                  <button class="qz-tv-opt clickable ${myAns ? (myAns.choiceIdx === idx ? 'picked' : 'wrong-dim') : ''}"
                          data-ans="${idx}" style="--opt:${bg}" ${myAns ? 'disabled' : ''}>
                    <span class="qz-opt-badge">${m.shape} ${m.letter}</span>
                    <span class="qz-opt-txt">${esc(opt)}</span>
                  </button>
                `;
              }).join('')}
            </div>
          </div>
        `;
        this.stageEl.querySelectorAll('[data-ans]').forEach(b => b.onclick = () => this.h.onSubmitAnswer(Number(b.dataset.ans)));
        return;
      }

      if (s.status === 'REVEAL' || s.status === 'LEADERBOARD') {
        this._renderTV(engine, { ...ctx, roomCode: 'SOLO' });
        this.topEl.innerHTML = `
          <button class="qz-icon-btn" id="qz-close">✕</button>
          <div class="qz-brand">🎮 SERATA QUIZ SINGOLO</div>
          <div class="qz-my-score-pill">${(me?.score || 0).toLocaleString('it-IT')} pt</div>
        `;
        this.topEl.querySelector('#qz-close').onclick = () => this.h.onClose();
        return;
      }

      if (s.status === 'PODIUM') {
        this._renderPodium(s.rankings, ctx.awards || [], true);
      }
    }

    _renderPodium(rankings, awards, canRematch) {
      const top3 = [rankings[1], rankings[0], rankings[2]];
      this.stageEl.innerHTML = `
        <div class="qz-tv-center">
          <h1 class="qz-tv-h1">🏆 Podio Finale!</h1>
          <div class="qz-podium">
            ${top3.map((r, pos) => {
              if (!r) return `<div class="qz-pod-slot empty"></div>`;
              const cls = pos === 1 ? 'first' : (pos === 0 ? 'second' : 'third');
              const medal = pos === 1 ? '🥇' : (pos === 0 ? '🥈' : '🥉');
              return `
                <div class="qz-pod-slot ${cls}">
                  <div class="qz-pod-av">${r.emoji}</div>
                  <div class="qz-pod-name">${esc(r.name)}</div>
                  <div class="qz-pod-pts">${r.score.toLocaleString('it-IT')} pt</div>
                  <div class="qz-pod-step">${medal} ${r.rank}°</div>
                </div>
              `;
            }).join('')}
          </div>

          ${awards.length ? `
            <div class="qz-awards-grid">
              ${awards.map(aw => `
                <div class="qz-award-card">
                  <span class="qz-aw-ic">${aw.icon}</span>
                  <div>
                    <div class="qz-aw-title">${esc(aw.title)}</div>
                    <strong>${aw.emoji} ${esc(aw.winnerName)}</strong>
                    <small>${esc(aw.detail)}</small>
                  </div>
                </div>
              `).join('')}
            </div>
          ` : ''}

          <div class="qz-pod-actions">
            ${canRematch ? `<button class="qz-btn primary xl" id="qz-rematch">🔄 Nuova Partita (Stessi Giocatori)</button>` : ''}
            <button class="qz-btn xl" id="qz-exit-end">Torna a Coinquilink</button>
          </div>
        </div>
      `;
      const rem = this.stageEl.querySelector('#qz-rematch');
      if (rem) rem.onclick = () => this.h.onRematch();
      this.stageEl.querySelector('#qz-exit-end').onclick = () => this.h.onClose();
    }
  }

  QZ.QuizUI = QuizUI;
})(window);
