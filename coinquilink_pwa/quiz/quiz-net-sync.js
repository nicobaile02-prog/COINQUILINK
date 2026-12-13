(function (root) {
  const QZ = (root.QZ3D = root.QZ3D || {});
  const PREFIX = 'cql-quiz-';
  const BC_PREFIX = 'cql-quiz-bc-';
  const PEER_CDNS = [
    'https://cdn.jsdelivr.net/npm/peerjs@1.5.4/dist/peerjs.min.js',
    'https://unpkg.com/peerjs@1.5.4/dist/peerjs.min.js'
  ];

  let peerLoadPromise = null;

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => { s.remove(); reject(new Error('Failed to load ' + src)); };
      document.head.appendChild(s);
    });
  }

  async function ensurePeerJS() {
    if (root.Peer) return root.Peer;
    if (!peerLoadPromise) {
      peerLoadPromise = (async () => {
        for (const url of PEER_CDNS) {
          try { await loadScript(url); if (root.Peer) return root.Peer; } catch (_) {}
        }
        peerLoadPromise = null;
        throw new Error('PeerJS non raggiungibile');
      })();
    }
    return peerLoadPromise;
  }

  function generateRoomCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
    let out = '';
    for (let i = 0; i < 6; i++) out += chars[Math.floor(Math.random() * chars.length)];
    return out;
  }

  function buildQuizUrl(param, code) {
    const clean = String(code || '').trim().toUpperCase();
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete('quizRoom');
      url.searchParams.delete('quizTV');
      url.searchParams.set('game', 'quiz');
      url.searchParams.set('room', clean);
      if (param === 'quizTV') url.searchParams.set('tv', '1');
      else url.searchParams.delete('tv');
      return url.toString();
    } catch (_) {
      return `?game=quiz&room=${clean}${param === 'quizTV' ? '&tv=1' : ''}`;
    }
  }

  function getJoinUrl(code) { return buildQuizUrl('quizRoom', code); }
  function getTVUrl(code) { return buildQuizUrl('quizTV', code); }

  // ============================================================================
  // GENERATORE QR CODE ISO/IEC 18004 PURO (ECC LEVEL L, BYTE MODE, V1..V6)
  // 100% scansionabile da qualsiasi fotocamera iOS / Android su <canvas>
  // ============================================================================
  const QR_SPEC = [
    null,
    { size: 21, total: 26,  data: 19,  ecc: 7,  align: [] },
    { size: 25, total: 44,  data: 34,  ecc: 10, align: [6, 18] },
    { size: 29, total: 70,  data: 55,  ecc: 15, align: [6, 22] },
    { size: 33, total: 100, data: 80,  ecc: 20, align: [6, 26] },
    { size: 37, total: 134, data: 108, ecc: 26, align: [6, 30] },
    { size: 41, total: 172, data: 136, ecc: 18, blocks: 2, align: [6, 34] }
  ];

  // GF(256) per Reed-Solomon (polinomio 0x11d)
  const GF_EXP = new Uint8Array(512);
  const GF_LOG = new Uint8Array(256);
  (function initGF() {
    let x = 1;
    for (let i = 0; i < 255; i++) {
      GF_EXP[i] = x;
      GF_LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
  })();

  function gfMul(a, b) {
    return (a === 0 || b === 0) ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]];
  }

  function rsGenerator(deg) {
    let poly = [1];
    for (let i = 0; i < deg; i++) {
      const next = new Array(poly.length + 1).fill(0);
      const factor = GF_EXP[i];
      for (let j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], factor);
      }
      poly = next;
    }
    return poly;
  }

  function rsEncode(dataBytes, eccCount) {
    const gen = rsGenerator(eccCount);
    const res = new Uint8Array(eccCount);
    for (let i = 0; i < dataBytes.length; i++) {
      const factor = dataBytes[i] ^ res[0];
      for (let j = 0; j < eccCount - 1; j++) res[j] = res[j + 1];
      res[eccCount - 1] = 0;
      if (factor !== 0) {
        for (let j = 0; j < eccCount; j++) {
          res[j] ^= gfMul(gen[j + 1], factor);
        }
      }
    }
    return res;
  }

  function encodeQRMatrix(text) {
    const utf8 = Array.from(new TextEncoder().encode(text));
    let ver = 1;
    for (let v = 1; v < QR_SPEC.length; v++) {
      if (utf8.length + 2 <= QR_SPEC[v].data) { ver = v; break; }
      ver = v;
    }
    const spec = QR_SPEC[ver];
    const maxBytes = Math.min(utf8.length, spec.data - 2);

    // 1. Bit stream: Mode Byte (0100), Length (8 bit), Payload, Terminator, Padding
    const bits = [];
    const pushBits = (val, len) => {
      for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
    };
    pushBits(0b0100, 4);
    pushBits(maxBytes, 8);
    for (let i = 0; i < maxBytes; i++) pushBits(utf8[i], 8);
    pushBits(0, Math.min(4, spec.data * 8 - bits.length));
    while (bits.length % 8 !== 0) bits.push(0);

    const dataCodewords = [];
    for (let i = 0; i < bits.length; i += 8) {
      let b = 0;
      for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
      dataCodewords.push(b);
    }
    let padToggle = 0;
    while (dataCodewords.length < spec.data) {
      dataCodewords.push(padToggle++ % 2 === 0 ? 0xEC : 0x11);
    }

    // 2. Reed-Solomon ECC (1 blocco per V1..V5, 2 blocchi per V6)
    const blocks = spec.blocks || 1;
    const perBlock = spec.data / blocks;
    const dBlocks = [];
    const eBlocks = [];
    for (let b = 0; b < blocks; b++) {
      const slice = dataCodewords.slice(b * perBlock, (b + 1) * perBlock);
      dBlocks.push(slice);
      eBlocks.push(rsEncode(slice, spec.ecc));
    }
    const finalBytes = [];
    for (let i = 0; i < perBlock; i++) {
      for (let b = 0; b < blocks; b++) finalBytes.push(dBlocks[b][i]);
    }
    for (let i = 0; i < spec.ecc; i++) {
      for (let b = 0; b < blocks; b++) finalBytes.push(eBlocks[b][i]);
    }

    // 3. Matrice QR
    const n = spec.size;
    const mod = Array.from({ length: n }, () => new Int8Array(n)); // 0=vuoto, 1=bianco, 2=nero
    const isFunc = Array.from({ length: n }, () => new Uint8Array(n));

    const setMod = (r, c, dark, func = false) => {
      if (r < 0 || c < 0 || r >= n || c >= n) return;
      mod[r][c] = dark ? 2 : 1;
      if (func) isFunc[r][c] = 1;
    };

    const drawFinder = (r0, c0) => {
      for (let dr = -1; dr <= 7; dr++) {
        for (let dc = -1; dc <= 7; dc++) {
          const r = r0 + dr, c = c0 + dc;
          if (r < 0 || c < 0 || r >= n || c >= n) continue;
          const inBox = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
          const dark = inBox && (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
          setMod(r, c, dark, true);
        }
      }
    };
    drawFinder(0, 0);
    drawFinder(0, n - 7);
    drawFinder(n - 7, 0);

    // Alignment patterns
    for (const ar of spec.align) {
      for (const ac of spec.align) {
        if (isFunc[ar][ac]) continue;
        for (let dr = -2; dr <= 2; dr++) {
          for (let dc = -2; dc <= 2; dc++) {
            const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
            setMod(ar + dr, ac + dc, dark, true);
          }
        }
      }
    }

    // Timing patterns
    for (let i = 8; i < n - 8; i++) {
      setMod(6, i, i % 2 === 0, true);
      setMod(i, 6, i % 2 === 0, true);
    }

    // Dark module + riserva format info
    setMod(n - 8, 8, true, true);
    for (let i = 0; i < 9; i++) {
      if (!isFunc[8][i]) setMod(8, i, false, true);
      if (!isFunc[i][8]) setMod(i, 8, false, true);
    }
    for (let i = 0; i < 8; i++) {
      setMod(8, n - 1 - i, false, true);
      setMod(n - 1 - i, 8, false, true);
    }

    // 4. Posizionamento dati a zig-zag con Mask 0 ((r + c) % 2 === 0)
    let bitIdx = 0;
    const totalBits = finalBytes.length * 8;
    for (let right = n - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      const upward = (((n - 1 - right) >> 1) & 1) === 0;
      for (let step = 0; step < n; step++) {
        const r = upward ? (n - 1 - step) : step;
        for (let dx = 0; dx < 2; dx++) {
          const c = right - dx;
          if (isFunc[r][c]) continue;
          let bit = 0;
          if (bitIdx < totalBits) {
            bit = (finalBytes[bitIdx >> 3] >>> (7 - (bitIdx & 7))) & 1;
          }
          bitIdx++;
          const masked = ((r + c) % 2 === 0) ? (bit ^ 1) : bit;
          setMod(r, c, masked === 1, false);
        }
      }
    }

    // 5. Format Info per ECC Level L (01) + Mask 0 (000) => 15-bit precalcolato: 0x77C4
    const fmt = 0x77C4;
    const fmtBit = (i) => ((fmt >>> i) & 1) === 1;
    const coords1 = [
      [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
      [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]
    ];
    for (let i = 0; i < 15; i++) {
      const dark = fmtBit(14 - i);
      setMod(coords1[i][0], coords1[i][1], dark, true);
    }
    for (let i = 0; i < 8; i++) setMod(8, n - 1 - i, fmtBit(i), true);
    for (let i = 0; i < 7; i++) setMod(n - 7 + i, 8, fmtBit(14 - i), true);

    return mod;
  }

  function drawQRCodeToCanvas(canvas, text, { size = 210, dark = '#0F172A', light = '#FFFFFF' } = {}) {
    if (!canvas) return;
    const mod = encodeQRMatrix(text);
    const n = mod.length;
    const quiet = 3;
    const total = n + quiet * 2;
    const scale = Math.max(2, Math.floor(size / total));
    const px = total * scale;

    canvas.width = px;
    canvas.height = px;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = light;
    ctx.fillRect(0, 0, px, px);
    ctx.fillStyle = dark;
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (mod[r][c] === 2) {
          ctx.fillRect((c + quiet) * scale, (r + quiet) * scale, scale, scale);
        }
      }
    }
  }

  // ============================================================================
  // PRESENTATION API (CAST SU CHROMECAST / SMART TV COMPATIBILI)
  // ============================================================================
  async function castToTV(roomCode) {
    const tvUrl = getTVUrl(roomCode);
    const PresReq = root.PresentationRequest || (root.navigator?.presentation && root.PresentationRequest);
    if (!PresReq) {
      return { ok: false, fallbackUrl: tvUrl, reason: 'Presentation API non supportata su questo browser' };
    }
    try {
      const req = new PresReq([tvUrl]);
      const conn = await req.start();
      return { ok: true, connection: conn, url: tvUrl };
    } catch (err) {
      return { ok: false, fallbackUrl: tvUrl, reason: err?.message || 'Trasmissione annullata' };
    }
  }

  // ============================================================================
  // MOTORE DI RETE TV <-> SMARTPHONE (PeerJS + Fallback BroadcastChannel)
  // ============================================================================
  class QuizNetSync {
    constructor({ onMessage, onStatus, customAdapter = null }) {
      this.onMessage = onMessage;
      this.onStatus = onStatus;
      this.customAdapter = customAdapter;
      this.peer = null;
      this.conns = new Map();
      this.hostConn = null;
      this.bc = null;
      this.bcPeers = new Set();
      this.isHost = false;
      this.roomCode = null;
      this.clientId = 'c_' + Math.random().toString(36).slice(2, 8);
    }

    _openBroadcastChannel(code) {
      if (typeof root.BroadcastChannel === 'undefined') return;
      try {
        this.bc = new root.BroadcastChannel(BC_PREFIX + code);
        this.bc.onmessage = (ev) => {
          const pkt = ev.data;
          if (!pkt || pkt.sender === this.clientId) return;
          if (this.isHost) {
            if (pkt.target && pkt.target !== 'host') return;
            this.bcPeers.add(pkt.sender);
            this.onMessage(pkt.payload, 'bc:' + pkt.sender);
          } else {
            if (pkt.target && pkt.target !== this.clientId) return;
            this.onMessage(pkt.payload, 'host');
          }
        };
      } catch (_) {}
    }

    async createRoom(code = generateRoomCode()) {
      this.disconnect();
      this.roomCode = code.toUpperCase();
      this.isHost = true;

      if (this.customAdapter) {
        try {
          await this.customAdapter.connect(this.roomCode, true, (msg, fromPeer) => this.onMessage(msg, fromPeer));
          this.onStatus?.('connected', this.roomCode);
          return this.roomCode;
        } catch (err) {
          console.warn('[Quiz] Supabase fallback -> PeerJS:', err?.message || err);
          try { await this.customAdapter.disconnect?.(); } catch (_) {}
          this.customAdapter = null;
          root.CQLCloudCore?.showTransport?.('🟡 Online P2P');
        }
      }

      // Apre subito BroadcastChannel per test multi-scheda immediati
      this._openBroadcastChannel(this.roomCode);

      // Tenta anche PeerJS per smartphone esterni su internet
      try {
        const PeerCtor = await ensurePeerJS();
        await new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('Timeout PeerJS')), 5500);
          this.peer = new PeerCtor(PREFIX + this.roomCode, { debug: 0 });
          this.peer.on('open', () => {
            clearTimeout(timer);
            this.onStatus?.('connected', this.roomCode);
            resolve();
          });
          this.peer.on('connection', conn => {
            conn.on('open', () => this.conns.set(conn.peer, conn));
            conn.on('data', data => this.onMessage(data, conn.peer));
            conn.on('close', () => {
              this.conns.delete(conn.peer);
              this.onMessage({ type: 'PEER_LEFT', peerId: conn.peer }, conn.peer);
            });
          });
          this.peer.on('error', err => {
            clearTimeout(timer);
            reject(err);
          });
        });
      } catch (_) {
        // Fallback offline/locale: resta attiva via BroadcastChannel
        this.onStatus?.('local_only', this.roomCode);
      }

      return this.roomCode;
    }

    async joinRoom(code) {
      this.disconnect();
      this.roomCode = code.trim().toUpperCase();
      this.isHost = false;

      if (this.customAdapter) {
        try {
          await this.customAdapter.connect(this.roomCode, false, (msg, fromPeer) => this.onMessage(msg, fromPeer));
          this.onStatus?.('connected', this.roomCode);
          return this.roomCode;
        } catch (err) {
          console.warn('[Quiz] Supabase fallback -> PeerJS:', err?.message || err);
          try { await this.customAdapter.disconnect?.(); } catch (_) {}
          this.customAdapter = null;
          root.CQLCloudCore?.showTransport?.('🟡 Online P2P');
        }
      }

      // 1. Verifica istantanea se esiste una TV Host aperta su un'altra scheda via BroadcastChannel
      const bcFound = await new Promise(resolve => {
        if (typeof root.BroadcastChannel === 'undefined') return resolve(false);
        this._openBroadcastChannel(this.roomCode);
        let settled = false;
        const origOnMsg = this.bc.onmessage;
        const timer = setTimeout(() => {
          if (!settled) { settled = true; resolve(false); }
        }, 320);

        this.bc.onmessage = (ev) => {
          const pkt = ev.data;
          if (!settled && pkt && pkt.sender !== this.clientId && pkt.payload?.type === 'BC_PONG') {
            settled = true;
            clearTimeout(timer);
            this.bc.onmessage = origOnMsg;
            resolve(true);
            return;
          }
          origOnMsg?.(ev);
        };
        this.bc.postMessage({ sender: this.clientId, target: 'host', payload: { type: 'BC_PING' } });
      });

      if (bcFound) {
        this.onStatus?.('connected', this.roomCode);
        return this.roomCode;
      }

      // 2. Connessione reale via PeerJS verso la TV remota
      const PeerCtor = await ensurePeerJS();
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Stanza TV non trovata (controlla il codice)')), 7000);
        this.peer = new PeerCtor(undefined, { debug: 0 });
        this.peer.on('open', () => {
          const conn = this.peer.connect(PREFIX + this.roomCode, { reliable: true });
          this.hostConn = conn;
          conn.on('open', () => {
            clearTimeout(timer);
            this.onStatus?.('connected', this.roomCode);
            resolve(this.roomCode);
          });
          conn.on('data', data => this.onMessage(data, 'host'));
          conn.on('close', () => this.onStatus?.('disconnected', 'La TV ha chiuso la stanza'));
          conn.on('error', err => {
            clearTimeout(timer);
            reject(err);
          });
        });
        this.peer.on('error', err => {
          clearTimeout(timer);
          reject(err);
        });
      });
    }

    replyPong(fromPeer) {
      if (this.bc && fromPeer?.startsWith('bc:')) {
        const target = fromPeer.slice(3);
        this.bc.postMessage({ sender: this.clientId, target, payload: { type: 'BC_PONG' } });
      }
    }

    broadcast(payload) {
      if (this.customAdapter) {
        this.customAdapter.send(payload);
        return;
      }
      if (this.isHost) {
        for (const conn of this.conns.values()) {
          if (conn.open) conn.send(payload);
        }
        if (this.bc) {
          this.bc.postMessage({ sender: this.clientId, target: null, payload });
        }
      } else {
        if (this.hostConn?.open) {
          this.hostConn.send(payload);
        } else if (this.bc) {
          this.bc.postMessage({ sender: this.clientId, target: 'host', payload });
        }
      }
    }

    disconnect() {
      if (this.customAdapter?.disconnect) this.customAdapter.disconnect();
      for (const c of this.conns.values()) { try { c.close(); } catch (_) {} }
      this.conns.clear();
      try { this.hostConn?.close(); } catch (_) {}
      this.hostConn = null;
      try { this.peer?.destroy(); } catch (_) {}
      this.peer = null;
      try { this.bc?.close(); } catch (_) {}
      this.bc = null;
      this.bcPeers.clear();
    }
  }

  QZ.generateRoomCode = generateRoomCode;
  QZ.getJoinUrl = getJoinUrl;
  QZ.getTVUrl = getTVUrl;
  QZ.drawQRCodeToCanvas = drawQRCodeToCanvas;
  QZ.castToTV = castToTV;
  QZ.QuizNetSync = QuizNetSync;
})(window);
