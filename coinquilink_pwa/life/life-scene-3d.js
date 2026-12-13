(function (root) {
  const GL = (root.GL3D = root.GL3D || {});
  const { BOARD_TILES, TILE_META, WHEEL_COLORS, normalizeMapId } = GL;

  const THREE_CDNS = [
    'https://cdn.jsdelivr.net/npm/three@0.147.0/build/three.min.js',
    'https://unpkg.com/three@0.147.0/build/three.min.js',
    'https://cdnjs.cloudflare.com/ajax/libs/three.js/r147/three.min.js'
  ];

  let threeLoadPromise = null;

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

  async function ensureThree() {
    if (root.THREE) return root.THREE;
    if (!threeLoadPromise) {
      threeLoadPromise = (async () => {
        for (const url of THREE_CDNS) {
          try {
            await loadScript(url);
            if (root.THREE) return root.THREE;
          } catch (_) {}
        }
        threeLoadPromise = null;
        throw new Error('Impossibile caricare motore 3D (Three.js). Controlla la connessione.');
      })();
    }
    return threeLoadPromise;
  }

  function setSRGB(tex, THREE) {
    if ('colorSpace' in tex && THREE.SRGBColorSpace) tex.colorSpace = THREE.SRGBColorSpace;
    else if ('encoding' in tex && THREE.sRGBEncoding) tex.encoding = THREE.sRGBEncoding;
  }

  function shortestAngleDelta(from, to) {
    let diff = ((to - from + Math.PI) % (Math.PI * 2)) - Math.PI;
    if (diff < -Math.PI) diff += Math.PI * 2;
    return diff;
  }

  function hash2(x, y) {
    const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
    return n - Math.floor(n);
  }

  function smoothstep(edge0, edge1, x) {
    const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
    return t * t * (3 - 2 * t);
  }

  const WHEEL_POS = { x: 6.75, y: 1.56, z: -4.75 };
  const ROAD_DECK_BASE_Y = 0.255;
  const WHEEL_RADIUS = 0.095;

  const BRIDGE_ELEVATIONS = {
    28: 0.12, 29: 0.44, 30: 0.44, 31: 0.12,
    40: 0.22, 41: 0.42, 42: 0.14
  };

  function getRoadDeckY(tileId) {
    return ROAD_DECK_BASE_Y + (BRIDGE_ELEVATIONS[tileId] || 0);
  }

  // ============================================================================
  // 1. STUDIO ENVIRONMENT & TEXTURE PROCEDURALI (ACQUA, LAVA, EDIFICI, RUOTA)
  // ============================================================================

  function createStudioEnvironment(THREE, renderer) {
    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();

    const envScene = new THREE.Scene();
    envScene.background = new THREE.Color(0x1e293b);

    const addPanel = (hex, intensity, x, y, z, w, h) => {
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(w, h),
        new THREE.MeshBasicMaterial({
          color: new THREE.Color(hex).multiplyScalar(intensity),
          side: THREE.DoubleSide
        })
      );
      m.position.set(x, y, z);
      m.lookAt(0, 0, 0);
      envScene.add(m);
    };

    addPanel(0xfffbeb, 2.5,  10, 14,  10, 12, 12);
    addPanel(0xe0f2fe, 1.7, -12,  8,  -8, 14,  9);
    addPanel(0xfef3c7, 1.5,   0, 16, -12, 16,  7);
    addPanel(0x334155, 0.8,   0, -8,   0, 24, 24);

    const rt = pmrem.fromScene(envScene, 0.04);
    envScene.traverse(o => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) o.material.dispose();
    });
    pmrem.dispose();
    return rt;
  }

  function createContactShadowTexture(THREE) {
    const c = document.createElement('canvas');
    c.width = 128; c.height = 128;
    const ctx = c.getContext('2d');
    const g = ctx.createRadialGradient(64, 64, 8, 64, 64, 62);
    g.addColorStop(0.0, 'rgba(15, 23, 42, 0.52)');
    g.addColorStop(0.55, 'rgba(15, 23, 42, 0.22)');
    g.addColorStop(1.0, 'rgba(15, 23, 42, 0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    const tex = new THREE.CanvasTexture(c);
    tex.needsUpdate = true;
    return tex;
  }

  /**
   * Texture PBR 512x512 seamless per roccia vulcanica / alpina / gotica:
   * - map: stratificazioni geologiche, venature e micro-grana organica (tinta via vertexColors)
   * - bumpMap: rilievi, fenditure e crepe naturali per luce morbida senza sfaccettature grezze
   * - roughnessMap: contrasto tra roccia opaca e venature minerali/umide satinate
   */
  function createMountainRockTextures(THREE, style = 'city') {
    const S = 256;
    const cMap = document.createElement('canvas'); cMap.width = S; cMap.height = S;
    const ctxM = cMap.getContext('2d');

    const cBump = document.createElement('canvas'); cBump.width = S; cBump.height = S;
    const ctxB = cBump.getContext('2d');

    const cRough = document.createElement('canvas'); cRough.width = S; cRough.height = S;
    const ctxR = cRough.getContext('2d');

    // Base neutra chiara per moltiplicarsi in modo pulito con vertexColors
    ctxM.fillStyle = '#E5E7EB';
    ctxM.fillRect(0, 0, S, S);
    ctxB.fillStyle = '#808080';
    ctxB.fillRect(0, 0, S, S);
    ctxR.fillStyle = style === 'volcano' ? '#D4D4D4' : '#C4C4C4';
    ctxR.fillRect(0, 0, S, S);

    // Stratificazioni geologiche ondulate seamless
    for (let i = 0; i < 28; i++) {
      const y = (i / 28) * S;
      const amp = 4 + hash2(i, 1.3) * 10;
      const freq = 2 + Math.floor(hash2(i, 4.7) * 3);
      const thick = 3 + hash2(i, 7.2) * 9;
      const shade = hash2(i, 9.5) > 0.5 ? 'rgba(255,255,255,0.16)' : 'rgba(15,23,42,0.18)';

      ctxM.strokeStyle = shade;
      ctxM.lineWidth = thick;
      ctxB.strokeStyle = hash2(i, 9.5) > 0.5 ? 'rgba(225,225,225,0.38)' : 'rgba(35,35,35,0.42)';
      ctxB.lineWidth = thick * 0.9;

      for (const oy of [-S, 0, S]) {
        ctxM.beginPath();
        ctxB.beginPath();
        for (let x = 0; x <= S; x += 16) {
          const dy = Math.sin((x / S) * Math.PI * 2 * freq + i) * amp;
          if (x === 0) {
            ctxM.moveTo(x, y + dy + oy);
            ctxB.moveTo(x, y + dy + oy);
          } else {
            ctxM.lineTo(x, y + dy + oy);
            ctxB.lineTo(x, y + dy + oy);
          }
        }
        ctxM.stroke();
        ctxB.stroke();
      }
    }

    // Venature di erosione verticali e micro-crepe
    for (let i = 0; i < 48; i++) {
      const x = hash2(i, 2.9) * S;
      const y = hash2(i, 6.1) * S;
      const len = 35 + hash2(i, 8.8) * 95;
      const w = 1.5 + hash2(i, 11.2) * 4.5;
      const dark = hash2(i, 14.4) > 0.35;

      ctxM.fillStyle = dark ? 'rgba(15,23,42,0.13)' : 'rgba(255,255,255,0.12)';
      ctxB.fillStyle = dark ? 'rgba(25,25,25,0.45)' : 'rgba(235,235,235,0.32)';
      ctxR.fillStyle = dark ? 'rgba(110,110,110,0.45)' : 'rgba(240,240,240,0.35)';
      for (const oy of [-S, 0, S]) {
        ctxM.fillRect(x, y + oy, w, len);
        ctxB.fillRect(x, y + oy, w, len);
        ctxR.fillRect(x, y + oy, w, len);
      }
    }

    // Grana minerale fine (basalto / granito)
    for (let i = 0; i < 220; i++) {
      const px = hash2(i, 3.7) * S;
      const py = hash2(i, 12.9) * S;
      const r = 1 + hash2(i, 18.2) * 2.8;
      ctxM.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.12)' : 'rgba(15,23,42,0.14)';
      ctxB.fillStyle = i % 2 === 0 ? 'rgba(240,240,240,0.35)' : 'rgba(40,40,40,0.35)';
      ctxM.beginPath(); ctxM.arc(px, py, r, 0, Math.PI * 2); ctxM.fill();
      ctxB.beginPath(); ctxB.arc(px, py, r, 0, Math.PI * 2); ctxB.fill();
    }

    const map = new THREE.CanvasTexture(cMap);
    map.wrapS = THREE.RepeatWrapping; map.wrapT = THREE.RepeatWrapping;
    map.repeat.set(3, 1.4); map.anisotropy = 4; setSRGB(map, THREE);

    const bumpMap = new THREE.CanvasTexture(cBump);
    bumpMap.wrapS = THREE.RepeatWrapping; bumpMap.wrapT = THREE.RepeatWrapping;
    bumpMap.repeat.set(3, 1.4); bumpMap.anisotropy = 4;

    const roughnessMap = new THREE.CanvasTexture(cRough);
    roughnessMap.wrapS = THREE.RepeatWrapping; roughnessMap.wrapT = THREE.RepeatWrapping;
    roughnessMap.repeat.set(3, 1.4);

    return { map, bumpMap, roughnessMap };
  }

  /**
   * Texture PBR acqua corrente 512x512 con bordi sfumati in alpha (zero spigoli duri!),
   * onde in bumpMap per riflessi speculari realistici, schiuma setosa e layer shimmer.
   */
  function createProWaterTextures(THREE, hexCore, hexDeep, hexFoam = '#FFFFFF') {
    const W = 128, H = 256;
    const cA = document.createElement('canvas'); cA.width = W; cA.height = H;
    const ctxA = cA.getContext('2d');

    const cB = document.createElement('canvas'); cB.width = W; cB.height = H;
    const ctxB = cB.getContext('2d');

    const cR = document.createElement('canvas'); cR.width = W; cR.height = H;
    const ctxR = cR.getContext('2d');

    const cSh = document.createElement('canvas'); cSh.width = W; cSh.height = H;
    const ctxSh = cSh.getContext('2d');

    ctxB.fillStyle = '#808080';
    ctxB.fillRect(0, 0, W, H);
    ctxR.fillStyle = '#181818'; // acqua lucida ~0.09 roughness
    ctxR.fillRect(0, 0, W, H);

    // Base acqua con sfumatura alpha organica sui bordi destro/sinistro
    const grad = ctxA.createLinearGradient(0, 0, W, 0);
    grad.addColorStop(0.00, 'rgba(255,255,255,0)');
    grad.addColorStop(0.11, hexFoam);
    grad.addColorStop(0.24, hexCore);
    grad.addColorStop(0.50, hexDeep);
    grad.addColorStop(0.76, hexCore);
    grad.addColorStop(0.89, hexFoam);
    grad.addColorStop(1.00, 'rgba(255,255,255,0)');
    ctxA.fillStyle = grad;
    ctxA.fillRect(0, 0, W, H);

    // Correnti sinuose e filamenti setosi seamless (ripetuti -H, 0, +H)
    for (let i = 0; i < 38; i++) {
      const sx = 14 + hash2(i, 1.7) * (W - 28);
      const sy = hash2(i, 5.3) * H;
      const sw = 2 + hash2(i, 9.1) * 5.5;
      const sh = 24 + hash2(i, 13.4) * 64;
      const edgeDist = 1 - Math.abs((sx / W) - 0.5) * 2;
      const alpha = (0.16 + hash2(i, 17.2) * 0.42) * Math.min(1, edgeDist * 1.8);

      for (const oy of [-H, 0, H]) {
        const gS = ctxA.createRadialGradient(sx, sy + oy, 1, sx, sy + oy, sh * 0.5);
        gS.addColorStop(0, hexFoam);
        gS.addColorStop(1, 'rgba(255,255,255,0)');
        ctxA.globalAlpha = alpha;
        ctxA.fillStyle = gS;
        ctxA.beginPath();
        ctxA.ellipse(sx, sy + oy, sw, sh * 0.5, 0, 0, Math.PI * 2);
        ctxA.fill();

        // Bump onda morbida
        ctxB.globalAlpha = 0.35;
        ctxB.fillStyle = i % 2 === 0 ? '#E8E8E8' : '#303030';
        ctxB.beginPath();
        ctxB.ellipse(sx, sy + oy, sw * 1.15, sh * 0.45, 0, 0, Math.PI * 2);
        ctxB.fill();

        // Roughness più alta sulla schiuma
        ctxR.globalAlpha = alpha * 0.7;
        ctxR.fillStyle = '#757575';
        ctxR.beginPath();
        ctxR.ellipse(sx, sy + oy, sw * 0.9, sh * 0.42, 0, 0, Math.PI * 2);
        ctxR.fill();
      }
    }

    // Layer shimmer trasparente per parallasse spumeggiante
    for (let i = 0; i < 30; i++) {
      const sx = 18 + hash2(i + 40, 2.5) * (W - 36);
      const sy = hash2(i + 40, 8.1) * H;
      const sw = 2 + hash2(i + 40, 11.4) * 6;
      const sh = 18 + hash2(i + 40, 15.9) * 48;
      ctxSh.globalAlpha = 0.25 + hash2(i, 4.4) * 0.45;
      ctxSh.fillStyle = hexFoam;
      for (const oy of [-H, 0, H]) {
        ctxSh.beginPath();
        ctxSh.ellipse(sx, sy + oy, sw, sh * 0.5, 0, 0, Math.PI * 2);
        ctxSh.fill();
      }
    }

    // Maschera alpha morbida finale sui bordi laterali
    ctxA.globalAlpha = 1.0;
    ctxA.globalCompositeOperation = 'destination-in';
    const maskG = ctxA.createLinearGradient(0, 0, W, 0);
    maskG.addColorStop(0.00, 'rgba(0,0,0,0)');
    maskG.addColorStop(0.12, 'rgba(0,0,0,0.92)');
    maskG.addColorStop(0.50, 'rgba(0,0,0,0.96)');
    maskG.addColorStop(0.88, 'rgba(0,0,0,0.92)');
    maskG.addColorStop(1.00, 'rgba(0,0,0,0)');
    ctxA.fillStyle = maskG;
    ctxA.fillRect(0, 0, W, H);
    ctxA.globalCompositeOperation = 'source-over';

    const prep = (canvas, isSRGB = false) => {
      const t = new THREE.CanvasTexture(canvas);
      t.wrapS = THREE.ClampToEdgeWrapping;
      t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = 4;
      if (isSRGB) setSRGB(t, THREE);
      return t;
    };

    return {
      map: prep(cA, true),
      bumpMap: prep(cB, false),
      roughnessMap: prep(cR, false),
      shimmerMap: prep(cSh, true)
    };
  }

  /**
   * Wrapper retrocompatibile per createFlowingWaterTexture (usato su cascata diga e monti).
   */
  function createFlowingWaterTexture(THREE, hexCore, hexDeep, hexFoam = '#FFFFFF') {
    const pack = createProWaterTextures(THREE, hexCore, hexDeep, hexFoam);
    pack.bumpMap.dispose();
    pack.roughnessMap.dispose();
    pack.shimmerMap.dispose();
    return pack.map;
  }

  /**
   * Texture PBR Magma/Lava fusa 512x256 seamless con bordi sfumati:
   * - map + emissiveMap: nucleo incandescente bianco-giallo-arancio + croste di basalto scuro
   * - bumpMap: croste rialzate vs fessure di magma fluido
   * - roughnessMap: magma vetroso lucido vs basalto ruvido opaco
   * - shimmerMap: vene di calore traslucide a velocità differenziata
   */
  function createProLavaTextures(THREE) {
    const W = 128, H = 256;
    const cA = document.createElement('canvas'); cA.width = W; cA.height = H;
    const ctxA = cA.getContext('2d');

    const cE = document.createElement('canvas'); cE.width = W; cE.height = H;
    const ctxE = cE.getContext('2d');

    const cB = document.createElement('canvas'); cB.width = W; cB.height = H;
    const ctxB = cB.getContext('2d');

    const cR = document.createElement('canvas'); cR.width = W; cR.height = H;
    const ctxR = cR.getContext('2d');

    const cSh = document.createElement('canvas'); cSh.width = W; cSh.height = H;
    const ctxSh = cSh.getContext('2d');

    // Nucleo incandescente al centro -> rosso profondo -> bordo basaltico scuro
    const gA = ctxA.createLinearGradient(0, 0, W, 0);
    gA.addColorStop(0.00, '#1C0A05');
    gA.addColorStop(0.14, '#7C2D12');
    gA.addColorStop(0.28, '#EA580C');
    gA.addColorStop(0.45, '#FACC15');
    gA.addColorStop(0.50, '#FEF9C3');
    gA.addColorStop(0.55, '#FACC15');
    gA.addColorStop(0.72, '#EA580C');
    gA.addColorStop(0.86, '#7C2D12');
    gA.addColorStop(1.00, '#1C0A05');
    ctxA.fillStyle = gA;
    ctxA.fillRect(0, 0, W, H);

    ctxE.drawImage(cA, 0, 0);
    ctxB.fillStyle = '#505050';
    ctxB.fillRect(0, 0, W, H);
    ctxR.fillStyle = '#2C2C2C'; // magma fluido vetroso
    ctxR.fillRect(0, 0, W, H);

    // Filamenti incandescenti ondulati nel nucleo
    for (let i = 0; i < 28; i++) {
      const lx = 18 + hash2(i, 3.1) * (W - 36);
      const ly = hash2(i, 8.7) * H;
      const lw = 2.5 + hash2(i, 12.2) * 7.5;
      const lh = 28 + hash2(i, 19.4) * 65;
      const col = i % 3 === 0 ? '#FEF9C3' : '#FB923C';

      for (const oy of [-H, 0, H]) {
        ctxA.globalAlpha = 0.58;
        ctxA.fillStyle = col;
        ctxA.beginPath(); ctxA.ellipse(lx, ly + oy, lw, lh * 0.5, 0, 0, Math.PI * 2); ctxA.fill();

        ctxE.globalAlpha = 0.72;
        ctxE.fillStyle = col;
        ctxE.beginPath(); ctxE.ellipse(lx, ly + oy, lw, lh * 0.5, 0, 0, Math.PI * 2); ctxE.fill();

        ctxSh.globalAlpha = 0.42;
        ctxSh.fillStyle = '#FEF08A';
        ctxSh.beginPath(); ctxSh.ellipse(lx, ly + oy, lw * 0.65, lh * 0.45, 0, 0, Math.PI * 2); ctxSh.fill();
      }
    }

    // Placche di basalto raffreddato trascinate dalla colata (più dense verso i margini)
    for (let i = 0; i < 42; i++) {
      const sideBias = hash2(i + 200, 1.9);
      const rx = sideBias < 0.35
        ? 8 + hash2(i + 200, 4.5) * 32
        : sideBias < 0.70
          ? W - 8 - hash2(i + 200, 4.5) * 32
          : 28 + hash2(i + 200, 4.5) * (W - 56);
      const ry = hash2(i + 200, 9.2) * H;
      const rw = 4.5 + hash2(i + 200, 14.1) * 10;
      const rh = 9 + hash2(i + 200, 18.8) * 20;
      const rot = (hash2(i, 2.2) - 0.5) * 0.45;

      for (const oy of [-H, 0, H]) {
        ctxA.globalAlpha = 0.82;
        ctxA.fillStyle = i % 2 === 0 ? '#1F0E08' : '#3B180C';
        ctxA.beginPath(); ctxA.ellipse(rx, ry + oy, rw * 0.5, rh * 0.5, rot, 0, Math.PI * 2); ctxA.fill();

        // Le croste scure non emettono luce
        ctxE.globalAlpha = 0.90;
        ctxE.fillStyle = '#080302';
        ctxE.beginPath(); ctxE.ellipse(rx, ry + oy, rw * 0.48, rh * 0.48, rot, 0, Math.PI * 2); ctxE.fill();

        // Croste rialzate nel bumpMap e opache nella roughnessMap
        ctxB.globalAlpha = 0.85;
        ctxB.fillStyle = '#EBEBEB';
        ctxB.beginPath(); ctxB.ellipse(rx, ry + oy, rw * 0.52, rh * 0.52, rot, 0, Math.PI * 2); ctxB.fill();

        ctxR.globalAlpha = 0.9;
        ctxR.fillStyle = '#E0E0E0';
        ctxR.beginPath(); ctxR.ellipse(rx, ry + oy, rw * 0.52, rh * 0.52, rot, 0, Math.PI * 2); ctxR.fill();
      }
    }

    // Sfumatura morbida dei bordi laterali per fusione naturale nella roccia
    ctxA.globalAlpha = 1.0;
    ctxA.globalCompositeOperation = 'destination-in';
    const maskG = ctxA.createLinearGradient(0, 0, W, 0);
    maskG.addColorStop(0.00, 'rgba(0,0,0,0)');
    maskG.addColorStop(0.10, 'rgba(0,0,0,1)');
    maskG.addColorStop(0.90, 'rgba(0,0,0,1)');
    maskG.addColorStop(1.00, 'rgba(0,0,0,0)');
    ctxA.fillStyle = maskG;
    ctxA.fillRect(0, 0, W, H);
    ctxA.globalCompositeOperation = 'source-over';

    const prep = (canvas, isSRGB = false) => {
      const t = new THREE.CanvasTexture(canvas);
      t.wrapS = THREE.ClampToEdgeWrapping;
      t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = 4;
      if (isSRGB) setSRGB(t, THREE);
      return t;
    };

    return {
      map: prep(cA, true),
      emissiveMap: prep(cE, true),
      bumpMap: prep(cB, false),
      roughnessMap: prep(cR, false),
      shimmerMap: prep(cSh, true)
    };
  }

  /**
   * Texture organica sfumata multi-lobo per bacini d'acqua e pozze di magma a terra
   * (elimina completamente i vecchi cilindri circolari rigidi!).
   */
  function createOrganicPuddleTexture(THREE, hexCenter, hexMid, hexEdge) {
    const S = 192;
    const c = document.createElement('canvas');
    c.width = S; c.height = S;
    const ctx = c.getContext('2d');
    const cx = S / 2, cy = S / 2;

    // Forma organica multi-lobo con sfumatura morbida radiale (100% Safari-safe, zero ctx.filter)
    const grad = ctx.createRadialGradient(cx, cy, 4, cx, cy, S * 0.44);
    grad.addColorStop(0.00, hexCenter);
    grad.addColorStop(0.38, hexMid);
    grad.addColorStop(0.72, hexEdge);
    grad.addColorStop(1.00, 'rgba(0,0,0,0)');

    ctx.save();
    ctx.beginPath();
    const steps = 48;
    for (let i = 0; i <= steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      const r = S * (0.42 + Math.sin(a * 3 + 0.5) * 0.038 + Math.cos(a * 5 - 0.8) * 0.025 + Math.sin(a * 7) * 0.012);
      const px = cx + Math.cos(a) * r;
      const py = cy + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.restore();

    const tex = new THREE.CanvasTexture(c);
    setSRGB(tex, THREE);
    return tex;
  }


  /**
   * Texture PBR 256x256 seamless per il terreno di ogni bioma (stesso livello tattile del vulcano):
   * - classic_city: prato verde intenso con ciuffi d'erba, sfumature muschio e micro-rilievo
   * - dino_volcano: terra vulcanica e muschio giungla con venature calde e ciottoli
   * - haunted_hills: prato notturno muschioso scuro con venature ardesia e bruma
   */
  function createBiomeGroundTextures(THREE, style = 'city') {
    const S = 256;
    const cM = document.createElement('canvas'); cM.width = S; cM.height = S;
    const ctxM = cM.getContext('2d');
    const cB = document.createElement('canvas'); cB.width = S; cB.height = S;
    const ctxB = cB.getContext('2d');

    const palettes = {
      city:    { base: '#3B9E48', patchA: '#2D7D3A', patchB: '#52B75B', fleck: '#86EFAC' },
      volcano: { base: '#588122', patchA: '#3F6212', patchB: '#73982E', fleck: '#B48844' },
      haunted: { base: '#1B3A32', patchA: '#122622', patchB: '#264F44', fleck: '#4C1D95' }
    };
    const pal = palettes[style] || palettes.city;

    ctxM.fillStyle = pal.base;
    ctxM.fillRect(0, 0, S, S);
    ctxB.fillStyle = '#808080';
    ctxB.fillRect(0, 0, S, S);

    // Macchie organiche di vegetazione/terreno seamless (wrapped 3x3)
    for (let i = 0; i < 42; i++) {
      const cx = hash2(i, 1.9) * S;
      const cy = hash2(i, 5.7) * S;
      const r = 16 + hash2(i, 9.3) * 32;
      const col = i % 2 === 0 ? pal.patchA : pal.patchB;
      ctxM.globalAlpha = 0.28 + hash2(i, 13.1) * 0.22;
      ctxB.globalAlpha = 0.28;
      for (const ox of [-S, 0, S]) {
        for (const oy of [-S, 0, S]) {
          if (cx + ox + r < 0 || cx + ox - r > S || cy + oy + r < 0 || cy + oy - r > S) continue;
          ctxM.fillStyle = col;
          ctxM.beginPath(); ctxM.arc(cx + ox, cy + oy, r, 0, Math.PI * 2); ctxM.fill();
          ctxB.fillStyle = i % 2 === 0 ? '#505050' : '#B2B2B2';
          ctxB.beginPath(); ctxB.arc(cx + ox, cy + oy, r * 0.85, 0, Math.PI * 2); ctxB.fill();
        }
      }
    }

    // Tratti sottili d'erba / granulosità tattile
    for (let i = 0; i < 420; i++) {
      const gx = hash2(i, 2.3) * S;
      const gy = hash2(i, 7.9) * S;
      const gh = 3 + hash2(i, 11.4) * 6;
      const gw = 1.4 + hash2(i, 15.2) * 1.6;
      ctxM.globalAlpha = 0.24 + hash2(i, 19.1) * 0.22;
      ctxM.fillStyle = i % 5 === 0 ? pal.fleck : (i % 2 === 0 ? pal.patchA : pal.patchB);
      ctxM.fillRect(gx, gy, gw, gh);
      ctxB.globalAlpha = 0.35;
      ctxB.fillStyle = i % 2 === 0 ? '#D8D8D8' : '#353535';
      ctxB.fillRect(gx, gy, gw, gh);
    }
    ctxM.globalAlpha = 1.0;
    ctxB.globalAlpha = 1.0;

    const map = new THREE.CanvasTexture(cM);
    map.wrapS = THREE.RepeatWrapping; map.wrapT = THREE.RepeatWrapping;
    map.repeat.set(0.38, 0.38); map.anisotropy = 4; setSRGB(map, THREE);

    const bumpMap = new THREE.CanvasTexture(cB);
    bumpMap.wrapS = THREE.RepeatWrapping; bumpMap.wrapT = THREE.RepeatWrapping;
    bumpMap.repeat.set(0.38, 0.38); bumpMap.anisotropy = 4;

    return { map, bumpMap };
  }

  /**
   * Texture PBR 256x256 per la superficie del fiume centrale (increspature animate).
   */
  function createRiverWaterTextures(THREE, hexBase, hexLight, hexDeep) {
    const S = 256;
    const cM = document.createElement('canvas'); cM.width = S; cM.height = S;
    const ctxM = cM.getContext('2d');
    const cB = document.createElement('canvas'); cB.width = S; cB.height = S;
    const ctxB = cB.getContext('2d');

    ctxM.fillStyle = hexBase;
    ctxM.fillRect(0, 0, S, S);
    ctxB.fillStyle = '#808080';
    ctxB.fillRect(0, 0, S, S);

    // Increspature orizzontali seamless
    for (let i = 0; i < 64; i++) {
      const x = hash2(i, 1.4) * S;
      const y = hash2(i, 4.8) * S;
      const w = 24 + hash2(i, 8.2) * 52;
      const h = 3 + hash2(i, 12.6) * 6;
      const bright = i % 2 === 0;
      ctxM.globalAlpha = bright ? 0.28 : 0.22;
      ctxM.fillStyle = bright ? hexLight : hexDeep;
      ctxB.globalAlpha = 0.42;
      ctxB.fillStyle = bright ? '#DEDEDE' : '#2C2C2C';
      for (const ox of [-S, 0, S]) {
        ctxM.beginPath(); ctxM.ellipse(x + ox, y, w * 0.5, h * 0.5, 0, 0, Math.PI * 2); ctxM.fill();
        ctxB.beginPath(); ctxB.ellipse(x + ox, y, w * 0.5, h * 0.5, 0, 0, Math.PI * 2); ctxB.fill();
      }
    }
    ctxM.globalAlpha = 1.0;
    ctxB.globalAlpha = 1.0;

    const map = new THREE.CanvasTexture(cM);
    map.wrapS = THREE.RepeatWrapping; map.wrapT = THREE.RepeatWrapping;
    map.repeat.set(7, 5); map.anisotropy = 4; setSRGB(map, THREE);

    const bumpMap = new THREE.CanvasTexture(cB);
    bumpMap.wrapS = THREE.RepeatWrapping; bumpMap.wrapT = THREE.RepeatWrapping;
    bumpMap.repeat.set(7, 5); bumpMap.anisotropy = 4;

    return { map, bumpMap };
  }

  /**
   * Texture PBR Asfalto stradale 256x256 (grana bituminosa + striscia centrale tratteggiata + bump).
   */
  function createRoadAsphaltTextures(THREE) {
    const W = 128, H = 256;
    const cM = document.createElement('canvas'); cM.width = W; cM.height = H;
    const ctxM = cM.getContext('2d');
    const cB = document.createElement('canvas'); cB.width = W; cB.height = H;
    const ctxB = cB.getContext('2d');

    ctxM.fillStyle = '#2B3544';
    ctxM.fillRect(0, 0, W, H);
    ctxB.fillStyle = '#808080';
    ctxB.fillRect(0, 0, W, H);

    // Leggera usura corsie (tracce ruote)
    ctxM.fillStyle = 'rgba(15, 23, 42, 0.18)';
    ctxM.fillRect(24, 0, 22, H);
    ctxM.fillRect(82, 0, 22, H);

    // Grana minerale asfalto
    for (let i = 0; i < 480; i++) {
      const px = hash2(i, 2.7) * W;
      const py = hash2(i, 9.1) * H;
      const s = 1 + hash2(i, 14.3) * 1.8;
      ctxM.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.14)';
      ctxM.fillRect(px, py, s, s);
      ctxB.fillStyle = i % 2 === 0 ? 'rgba(220,220,220,0.32)' : 'rgba(40,40,40,0.32)';
      ctxB.fillRect(px, py, s, s);
    }

    // Linea tratteggiata centrale elegante
    ctxM.fillStyle = 'rgba(248, 250, 252, 0.55)';
    ctxM.fillRect(W / 2 - 2.5, 18, 5, 86);
    ctxM.fillRect(W / 2 - 2.5, 146, 5, 86);

    const map = new THREE.CanvasTexture(cM);
    map.wrapS = THREE.ClampToEdgeWrapping; map.wrapT = THREE.RepeatWrapping;
    map.anisotropy = 4; setSRGB(map, THREE);

    const bumpMap = new THREE.CanvasTexture(cB);
    bumpMap.wrapS = THREE.ClampToEdgeWrapping; bumpMap.wrapT = THREE.RepeatWrapping;
    bumpMap.anisotropy = 4;

    return { map, bumpMap };
  }

  /**
   * Texture sfumata per il fascio luminoso del faro (intenso alla lanterna, svanisce verso l'esterno).
   */
  function createLighthouseBeamTexture(THREE) {
    const c = document.createElement('canvas');
    c.width = 64; c.height = 256;
    const ctx = c.getContext('2d');
    const g = ctx.createLinearGradient(0, 0, 0, 256);
    // In ConeGeometry v=1 (top canvas y=0) è l'apice vicino alla lanterna, v=0 (y=256) è la base larga esterna
    g.addColorStop(0.00, 'rgba(254, 249, 195, 0.72)');
    g.addColorStop(0.28, 'rgba(254, 240, 138, 0.38)');
    g.addColorStop(0.75, 'rgba(253, 224, 71, 0.12)');
    g.addColorStop(1.00, 'rgba(253, 224, 71, 0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 256);
    const tex = new THREE.CanvasTexture(c);
    setSRGB(tex, THREE);
    return tex;
  }

  function createSkyscraperTexture(THREE, windowLitA = '#BAE6FD', windowLitB = '#FEF08A', wallHex = '#1E293B') {
    const c = document.createElement('canvas');
    c.width = 128; c.height = 256;
    const ctx = c.getContext('2d');
    ctx.fillStyle = wallHex;
    ctx.fillRect(0, 0, 128, 256);

    ctx.fillStyle = 'rgba(255,255,255,0.14)';
    ctx.fillRect(0, 0, 6, 256);
    ctx.fillRect(122, 0, 6, 256);

    for (let row = 0; row < 12; row++) {
      for (let col = 0; col < 5; col++) {
        const lit = hash2(col + 3, row + 7) > 0.24;
        ctx.fillStyle = lit ? (hash2(row, col) > 0.48 ? windowLitA : windowLitB) : '#0F172A';
        ctx.fillRect(11 + col * 22, 10 + row * 20, 15, 11);
      }
    }
    const tex = new THREE.CanvasTexture(c);
    tex.anisotropy = 2;
    setSRGB(tex, THREE);
    return tex;
  }

  function createHelipadTexture(THREE) {
    const c = document.createElement('canvas');
    c.width = 128; c.height = 128;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#334155';
    ctx.fillRect(0, 0, 128, 128);

    ctx.strokeStyle = '#FACC15';
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.arc(64, 64, 48, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = '#F8FAFC';
    ctx.font = '900 56px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('H', 64, 66);

    const tex = new THREE.CanvasTexture(c);
    setSRGB(tex, THREE);
    return tex;
  }

  function createCheckeredBannerTexture(THREE) {
    const c = document.createElement('canvas');
    c.width = 256; c.height = 64;
    const ctx = c.getContext('2d');
    const sz = 16;
    for (let r = 0; r < 4; r++) {
      for (let col = 0; col < 16; col++) {
        ctx.fillStyle = (r + col) % 2 === 0 ? '#FFFFFF' : '#0F172A';
        ctx.fillRect(col * sz, r * sz, sz, sz);
      }
    }
    ctx.fillStyle = '#DC2626';
    ctx.fillRect(48, 14, 160, 36);
    ctx.strokeStyle = '#FACC15';
    ctx.lineWidth = 3;
    ctx.strokeRect(48, 14, 160, 36);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '900 22px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('TRAGUARDO', 128, 33);

    const tex = new THREE.CanvasTexture(c);
    setSRGB(tex, THREE);
    return tex;
  }

  function createClockTexture(THREE) {
    const c = document.createElement('canvas');
    c.width = 128; c.height = 128;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#FFFBEB';
    ctx.beginPath();
    ctx.arc(64, 64, 58, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 8;
    ctx.strokeStyle = '#B45309';
    ctx.stroke();

    ctx.strokeStyle = '#1E293B';
    ctx.lineWidth = 6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(64, 64); ctx.lineTo(64, 28);
    ctx.moveTo(64, 64); ctx.lineTo(90, 64);
    ctx.stroke();

    const tex = new THREE.CanvasTexture(c);
    setSRGB(tex, THREE);
    return tex;
  }

  function createStripedCanopyTexture(THREE, hexA, hexB) {
    const c = document.createElement('canvas');
    c.width = 256; c.height = 128;
    const ctx = c.getContext('2d');
    const stripes = 12;
    const sw = 256 / stripes;
    for (let i = 0; i < stripes; i++) {
      ctx.fillStyle = i % 2 === 0 ? hexA : hexB;
      ctx.fillRect(i * sw, 0, sw + 1, 128);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    setSRGB(tex, THREE);
    return tex;
  }

  function createTileTypeTexture(THREE, typeKey) {
    const S = 256;
    const c = document.createElement('canvas');
    c.width = S; c.height = S;
    const ctx = c.getContext('2d');

    if (typeKey === 'retire') {
      const cells = 4;
      const step = S / cells;
      for (let r = 0; r < cells; r++) {
        for (let col = 0; col < cells; col++) {
          ctx.fillStyle = (r + col) % 2 === 0 ? '#FFFFFF' : '#0F172A';
          ctx.fillRect(col * step, r * step, step, step);
        }
      }
      ctx.strokeStyle = '#FACC15';
      ctx.lineWidth = 14;
      ctx.strokeRect(7, 7, S - 14, S - 14);
      const tex = new THREE.CanvasTexture(c);
      tex.anisotropy = 4;
      setSRGB(tex, THREE);
      return tex;
    }

    const meta = TILE_META[typeKey] || TILE_META.action;
    const isStop = typeKey.startsWith('stop_');

    ctx.fillStyle = meta.color;
    ctx.fillRect(0, 0, S, S);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.fillRect(0, 0, S, S * 0.42);

    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 16;
    ctx.strokeRect(8, 8, S - 16, S - 16);

    if (isStop) {
      ctx.fillStyle = 'rgba(15, 23, 42, 0.32)';
      ctx.fillRect(16, 16, S - 32, 44);
      ctx.fillStyle = '#FEF08A';
      ctx.font = '900 28px "Plus Jakarta Sans", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('STOP', S / 2, 39);
    } else if (typeKey === 'start') {
      ctx.fillStyle = '#1E293B';
      ctx.font = '900 34px "Plus Jakarta Sans", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('START', S / 2, 42);
    }

    ctx.fillStyle = '#FFFFFF';
    ctx.font = isStop ? '86px sans-serif' : '96px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(meta.badge, S / 2, isStop ? 132 : 126);

    ctx.font = '800 26px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillStyle = typeKey === 'start' ? '#1E293B' : '#FFFFFF';
    ctx.fillText(meta.name.toUpperCase().slice(0, 13), S / 2, 212);

    const tex = new THREE.CanvasTexture(c);
    tex.anisotropy = 4;
    setSRGB(tex, THREE);
    return tex;
  }

  function createPlayerPinTexture(THREE, colorHex, emoji) {
    const S = 128;
    const c = document.createElement('canvas');
    c.width = S; c.height = S;
    const ctx = c.getContext('2d');

    ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
    ctx.shadowBlur = 10;
    ctx.shadowOffsetY = 4;

    const rx = 18, ry = 10, rw = 92, rh = 84, rad = 20;
    ctx.fillStyle = colorHex;
    ctx.beginPath();
    ctx.moveTo(rx + rad, ry);
    ctx.lineTo(rx + rw - rad, ry);
    ctx.quadraticCurveTo(rx + rw, ry, rx + rw, ry + rad);
    ctx.lineTo(rx + rw, ry + rh - rad);
    ctx.quadraticCurveTo(rx + rw, ry + rh, rx + rw - rad, ry + rh);
    ctx.lineTo(64 + 14, ry + rh);
    ctx.lineTo(64, 118);
    ctx.lineTo(64 - 14, ry + rh);
    ctx.lineTo(rx + rad, ry + rh);
    ctx.quadraticCurveTo(rx, ry + rh, rx, ry + rh - rad);
    ctx.lineTo(rx, ry + rad);
    ctx.quadraticCurveTo(rx, ry, rx + rad, ry);
    ctx.closePath();
    ctx.fill();

    ctx.shadowColor = 'transparent';
    ctx.lineWidth = 5;
    ctx.strokeStyle = '#FFFFFF';
    ctx.stroke();

    ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
    ctx.fillRect(rx + 10, ry + 10, rw - 20, rh - 20);

    ctx.font = '46px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(emoji || '🚗', 64, 53);

    const tex = new THREE.CanvasTexture(c);
    setSRGB(tex, THREE);
    return tex;
  }

  function createWheelTextures(THREE) {
    const S = 1024;
    const cx = S / 2;
    const cy = S / 2;
    const r = S * 0.485;
    const slice = (Math.PI * 2) / 10;

    const cA = document.createElement('canvas');
    cA.width = S; cA.height = S;
    const ctxA = cA.getContext('2d');

    const cB = document.createElement('canvas');
    cB.width = S; cB.height = S;
    const ctxB = cB.getContext('2d');
    ctxB.fillStyle = '#808080';
    ctxB.fillRect(0, 0, S, S);

    for (let i = 0; i < 10; i++) {
      const aCenter = i * slice;
      const a0 = aCenter - slice / 2;
      const a1 = aCenter + slice / 2;

      const grad = ctxA.createRadialGradient(cx, cy, r * 0.14, cx, cy, r);
      grad.addColorStop(0, '#FFFFFF');
      grad.addColorStop(0.16, WHEEL_COLORS[i]);
      grad.addColorStop(0.88, WHEEL_COLORS[i]);
      grad.addColorStop(1.0, '#0F172A');

      ctxA.beginPath();
      ctxA.moveTo(cx, cy);
      ctxA.arc(cx, cy, r, a0, a1);
      ctxA.closePath();
      ctxA.fillStyle = grad;
      ctxA.fill();

      ctxA.lineWidth = 7;
      ctxA.strokeStyle = '#F8FAFC';
      ctxA.stroke();

      ctxB.beginPath();
      ctxB.moveTo(cx, cy);
      ctxB.lineTo(cx + Math.cos(a0) * r, cy + Math.sin(a0) * r);
      ctxB.lineWidth = 10;
      ctxB.strokeStyle = '#E5E5E5';
      ctxB.stroke();

      const px = cx + Math.cos(a0) * (r * 0.91);
      const py = cy + Math.sin(a0) * (r * 0.91);
      const pg = ctxB.createRadialGradient(px, py, 2, px, py, 18);
      pg.addColorStop(0, '#FFFFFF');
      pg.addColorStop(0.7, '#B0B0B0');
      pg.addColorStop(1, '#808080');
      ctxB.fillStyle = pg;
      ctxB.beginPath();
      ctxB.arc(px, py, 18, 0, Math.PI * 2);
      ctxB.fill();

      ctxA.save();
      ctxA.translate(cx, cy);
      ctxA.rotate(aCenter);
      ctxA.font = '900 116px "Fredoka", "Plus Jakarta Sans", system-ui, sans-serif';
      ctxA.textAlign = 'center';
      ctxA.textBaseline = 'middle';
      ctxA.lineWidth = 10;
      ctxA.strokeStyle = 'rgba(15, 23, 42, 0.55)';
      ctxA.strokeText(String(i + 1), r * 0.65, 2);
      ctxA.fillStyle = '#FFFFFF';
      ctxA.fillText(String(i + 1), r * 0.65, 2);
      ctxA.restore();
    }

    const map = new THREE.CanvasTexture(cA);
    map.anisotropy = 4;
    setSRGB(map, THREE);

    const bumpMap = new THREE.CanvasTexture(cB);
    bumpMap.anisotropy = 4;

    return { map, bumpMap };
  }

  // ============================================================================
  // 2. GEOMETRIE FLUIDI 3D (CASCATE & COLATE LAVICHE), STRADA & MONTAGNE
  // ============================================================================

  /**
   * Genera un nastro fluido 3D curvo (cascata d'acqua o colata di lava) che segue
   * esattamente una curva nello spazio con larghezza variabile da monte a valle
   * e UV continue per animare lo scorrimento senza glitch.
   */
  function buildCurvedFluidRibbon(THREE, controlPoints, widthStart, widthEnd, segments = 24) {
    const curve = new THREE.CatmullRomCurve3(controlPoints, false, 'centripetal', 0.4);
    const pts = curve.getPoints(segments);
    const n = pts.length;

    const positions = new Float32Array(n * 2 * 3);
    const uvs = new Float32Array(n * 2 * 2);
    const indices = [];

    let accLen = 0;
    const up = new THREE.Vector3(0, 1, 0);
    const tang = new THREE.Vector3();
    const right = new THREE.Vector3();

    for (let i = 0; i < n; i++) {
      const p = pts[i];
      const uFrac = i / (n - 1);
      if (i > 0) accLen += p.distanceTo(pts[i - 1]);

      if (i === 0) tang.subVectors(pts[1], pts[0]);
      else if (i === n - 1) tang.subVectors(pts[n - 1], pts[n - 2]);
      else tang.subVectors(pts[i + 1], pts[i - 1]);
      tang.normalize();

      right.crossVectors(tang, up);
      if (right.lengthSq() < 0.001) right.set(1, 0, 0);
      else right.normalize();

      const halfW = (widthStart + (widthEnd - widthStart) * uFrac) * 0.5;
      const base = i * 6;
      positions[base]     = p.x - right.x * halfW;
      positions[base + 1] = p.y - right.y * halfW;
      positions[base + 2] = p.z - right.z * halfW;

      positions[base + 3] = p.x + right.x * halfW;
      positions[base + 4] = p.y + right.y * halfW;
      positions[base + 5] = p.z + right.z * halfW;

      const uBase = i * 4;
      uvs[uBase]     = 0;
      uvs[uBase + 1] = accLen * 0.65;
      uvs[uBase + 2] = 1;
      uvs[uBase + 3] = accLen * 0.65;

      if (i < n - 1) {
        const a = i * 2;
        indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }


  /**
   * Valutatore matematico condiviso del profilo organico della montagna/vulcano
   * sotto la Ruota 3D (u = 0: cima caldera, u = 1: piede collinare).
   * Scolpisce creste naturali e gole incavate esatte lungo i canali di lava/acqua
   * e rispetta i bordi della plancia senza tagli né compenetrazioni.
   */
  function evalWheelMountainProfile(ang, u, cfg) {
    const rTop = cfg.rTop || 1.48;
    const rBot = cfg.rBot || 2.02;
    const seed = cfg.seed || 2.7;

    // Curva concava naturale da stratovulcano / picco alpino + piede dolce
    let r = rTop + (rBot - rTop) * Math.pow(u, 1.15) + Math.pow(u, 2.45) * 0.30;

    // Labbro superiore arrotondato naturale (rim della caldera/altopiano)
    if (u < 0.16) {
      r += Math.sin((u / 0.16) * Math.PI) * 0.085;
    }

    // Creste rocciose organiche multi-ottava (morbide, zero facce piatte)
    const ridgeMask = Math.sin(Math.min(1, u) * Math.PI);
    const ridge = (
      Math.sin(ang * 5 + seed) * 0.072 +
      Math.cos(ang * 8 - u * 2.4 + seed * 1.6) * 0.044 +
      Math.sin(ang * 13 + u * 3.1 - seed) * 0.020
    ) * ridgeMask;
    r += ridge;

    // Scavo di gole naturali (ravines) lungo i canali di lava o cascate
    let carveFactor = 0;
    const channels = cfg.channels || [];
    for (let c = 0; c < channels.length; c++) {
      const ch = channels[c];
      const chAng = ((ch.deg + Math.sin(u * Math.PI * 1.5) * ch.wig) * Math.PI) / 180;
      const dAng = shortestAngleDelta(ang, chAng);
      const halfRad = ((ch.halfDeg || 13) * Math.PI) / 180;
      const g = Math.exp(-(dAng * dAng) / (halfRad * halfRad));
      const depthMask = 0.25 + 0.75 * Math.sin(Math.min(1, u * 1.05) * Math.PI * 0.85 + 0.10);
      const carve = g * (ch.depth || 0.14) * depthMask;
      r -= carve;
      if (g > carveFactor) carveFactor = g;
    }

    // Morbido contenimento entro i bordi della plancia (x <= 8.85, z >= -6.68)
    const cx = cfg.cx !== undefined ? cfg.cx : WHEEL_POS.x;
    const cz = cfg.cz !== undefined ? cfg.cz : WHEEL_POS.z;
    const cosA = Math.cos(ang);
    const sinA = Math.sin(ang);
    if (cosA > 0.05) {
      const maxR = (8.85 - cx) / cosA;
      if (r > maxR) r = maxR;
    }
    if (sinA < -0.05) {
      const maxR = (-6.68 - cz) / sinA;
      if (r > maxR) r = maxR;
    }

    return { r, carveFactor };
  }

  /**
   * Genera una montagna / vulcano 3D ad alta definizione con shading morbido (smooth normals,
   * 72x24 segmenti, ~3.400 triangoli), caldera scolpita che culla la Ruota 3D, gole naturali
   * incavate per lava/cascate e UV continue per texture PBR di roccia/basalto.
   */
  function buildOrganicWheelMountain(THREE, cfg) {
    const radialSeg = 72;
    const slopeRings = 24;
    const innerRings = 4; // Labbro interno arrotondato della caldera sotto la ruota
    const totalRings = innerRings + slopeRings + 1;
    const height = cfg.height || 1.38;
    const rTop = cfg.rTop || 1.48;

    const colBase = new THREE.Color(cfg.palette.base);
    const colMid = new THREE.Color(cfg.palette.mid);
    const colTop = new THREE.Color(cfg.palette.top);
    const colChannel = new THREE.Color(cfg.palette.channel || cfg.palette.mid);
    const colRim = new THREE.Color(cfg.palette.rim || cfg.palette.top);
    const tmp = new THREE.Color();

    const cols = radialSeg + 1;
    const vertCount = totalRings * cols;
    const positions = new Float32Array(vertCount * 3);
    const uvs = new Float32Array(vertCount * 2);
    const colors = new Float32Array(vertCount * 3);
    const indices = [];

    for (let ring = 0; ring < totalRings; ring++) {
      for (let seg = 0; seg < cols; seg++) {
        const vIdx = ring * cols + seg;
        const vFrac = seg / radialSeg;
        const ang = vFrac * Math.PI * 2;
        const cosA = Math.cos(ang);
        const sinA = Math.sin(ang);

        let r, y, uNorm = 0, carveFactor = 0;

        if (ring < innerRings) {
          // Conca interna arrotondata della caldera sotto la Ruota 3D
          const k = ring / innerRings; // 0 = centro interno, 1 = orlo caldera
          const rimProf = evalWheelMountainProfile(ang, 0, cfg);
          r = 0.85 + (rimProf.r - 0.85) * k;
          y = height - 0.10 + Math.sin(k * Math.PI * 0.5) * 0.14;
          uNorm = 0;
          carveFactor = rimProf.carveFactor * k;
        } else {
          // Pendio esterno organico dalla cima (u = 0) fino alla base (u = 1)
          const sRing = ring - innerRings;
          const u = sRing / slopeRings;
          uNorm = u;
          const prof = evalWheelMountainProfile(ang, u, cfg);
          r = prof.r;
          carveFactor = prof.carveFactor;
          // Curva verticale morbida (leggero rilievo dell'orlo caldera, base adagiata al terreno)
          const lipBump = Math.exp(-u * 14) * 0.04 * (1 - carveFactor * 0.85);
          y = height * (1 - u) + lipBump;
        }

        const p3 = vIdx * 3;
        positions[p3]     = cosA * r;
        positions[p3 + 1] = y;
        positions[p3 + 2] = sinA * r;

        const u2 = vIdx * 2;
        uvs[u2]     = vFrac;
        uvs[u2 + 1] = ring / (totalRings - 1);

        // Colorazione organica per quota + luce riflessa / umidità nei canali scavati
        if (ring < innerRings) {
          tmp.lerpColors(colRim, colTop, ring / innerRings);
        } else if (uNorm < 0.22) {
          tmp.lerpColors(colTop, colMid, uNorm / 0.22);
        } else if (uNorm < 0.72) {
          tmp.lerpColors(colMid, colBase, (uNorm - 0.22) / 0.50);
        } else {
          tmp.copy(colBase);
        }

        // Miscela delicata lungo le gole scolpite (bagliore caldo lava o pietra bagnata)
        if (carveFactor > 0.08) {
          tmp.lerp(colChannel, Math.min(0.72, carveFactor * 0.78));
        }

        colors[p3]     = tmp.r;
        colors[p3 + 1] = tmp.g;
        colors[p3 + 2] = tmp.b;
      }
    }

    for (let ring = 0; ring < totalRings - 1; ring++) {
      for (let seg = 0; seg < radialSeg; seg++) {
        const a = ring * cols + seg;
        const b = a + 1;
        const c = (ring + 1) * cols + seg;
        const d = c + 1;
        indices.push(a, b, c, b, d, c);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }

  /**
   * Genera un flusso fluido 3D VOLUMETRICO e SMOOTH-SHADED (7 vertici in sezione convessa
   * x 42 step longitudinali) perfettamente adagiato nella gola scavata della montagna,
   * con menisco centrale bombato, bordi immersi nella roccia e delta morbido a terra.
   */
  function buildVolumetricFluidStream(THREE, mtnCfg, streamCfg, liftOffset = 0.0) {
    const cx = mtnCfg.cx;
    const cz = mtnCfg.cz;
    const yBase = mtnCfg.yBase;
    const height = mtnCfg.height;

    const slopeSteps = 30;
    const flatSteps = 12;
    const totalRows = slopeSteps + flatSteps + 1;
    const crossCols = 7; // Sezione curva convessa 3D (menisco fluido realistico!)

    const positions = new Float32Array(totalRows * crossCols * 3);
    const uvs = new Float32Array(totalRows * crossCols * 2);
    const indices = [];

    const baseRad = (streamCfg.deg * Math.PI) / 180;
    const wigRad = (streamCfg.wig * Math.PI) / 180;
    const wTop = streamCfg.wTop;
    const wBot = streamCfg.wBot;
    const runout = streamCfg.runout || 0.34;
    const thickness = streamCfg.thickness || 0.068;

    let accLen = 0;
    let prevCX = 0, prevCY = 0, prevCZ = 0;

    for (let row = 0; row < totalRows; row++) {
      let cX, cY, cZ, ang, halfW, isFlat = false, flatV = 0;

      if (row <= slopeSteps) {
        const u = row / slopeSteps; // 0 = orlo caldera, 1 = piede montagna
        ang = baseRad + Math.sin(u * Math.PI * 1.5) * wigRad;
        const prof = evalWheelMountainProfile(ang, u, mtnCfg);
        // Il centro del fluido si posa sulla gola scavata + spessore
        const rCenter = prof.r + 0.032 + liftOffset;
        cX = cx + Math.cos(ang) * rCenter;
        cZ = cz + Math.sin(ang) * rCenter;
        // Leggera curva morbida in uscita dal labbro superiore e raccordo alla base
        const topPour = Math.exp(-u * 14) * 0.025;
        const botBlend = Math.pow(u, 8) * 0.02;
        cY = yBase + height * (1 - u) + topPour + botBlend + liftOffset * 0.5;
        halfW = (wTop + (wBot - wTop) * Math.pow(u, 0.9)) * 0.5;
      } else {
        isFlat = true;
        flatV = (row - slopeSteps) / flatSteps; // 0..1 sul terreno piano
        ang = baseRad + Math.sin(Math.PI * 1.5) * wigRad;
        const profFoot = evalWheelMountainProfile(ang, 1.0, mtnCfg);
        const rStart = profFoot.r + 0.032 + liftOffset;
        const rOut = rStart + flatV * runout;
        cX = cx + Math.cos(ang) * rOut;
        cZ = cz + Math.sin(ang) * rOut;
        // Si adagia dolcemente nel bacino a terra
        cY = yBase + 0.040 - flatV * 0.012 + liftOffset * 0.5;
        // Si allarga a ventaglio morbido per poi rastremarsi nella pozza
        const fan = 1 + Math.sin(flatV * Math.PI * 0.72) * 0.42;
        halfW = wBot * fan * 0.5;
      }

      if (row > 0) {
        accLen += Math.hypot(cX - prevCX, cY - prevCY, cZ - prevCZ);
      }
      prevCX = cX; prevCY = cY; prevCZ = cZ;

      const radX = Math.cos(ang);
      const radZ = Math.sin(ang);
      const tanX = -sinA_safe(ang);
      const tanZ =  cosA_safe(ang);

      for (let col = 0; col < crossCols; col++) {
        const s = (col / (crossCols - 1)) * 2 - 1; // -1 .. +1
        const dome = Math.cos(s * Math.PI * 0.5);  // 0 ai bordi, 1 al centro
        const edgeTuck = (1 - dome) * 0.045;       // i bordi si immergono morbidamente nella roccia!

        let vx, vy, vz;
        if (!isFlat) {
          const outPush = dome * thickness - edgeTuck;
          vx = cX + tanX * (s * halfW) + radX * outPush;
          vy = cY + dome * (thickness * 0.25);
          vz = cZ + tanZ * (s * halfW) + radZ * outPush;
        } else {
          const flatDome = dome * (thickness * (1 - flatV * 0.65));
          vx = cX + tanX * (s * halfW);
          vy = cY + flatDome - (1 - dome) * 0.014;
          vz = cZ + tanZ * (s * halfW);
        }

        const idx = (row * crossCols + col);
        const p3 = idx * 3;
        positions[p3]     = vx;
        positions[p3 + 1] = vy;
        positions[p3 + 2] = vz;

        const u2 = idx * 2;
        uvs[u2]     = col / (crossCols - 1);
        uvs[u2 + 1] = accLen * 0.78;
      }
    }

    for (let row = 0; row < totalRows - 1; row++) {
      for (let col = 0; col < crossCols - 1; col++) {
        const a = row * crossCols + col;
        const b = a + 1;
        const c = (row + 1) * crossCols + col;
        const d = c + 1;
        indices.push(a, b, c, b, d, c);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }

  function sinA_safe(a) { return Math.sin(a); }
  function cosA_safe(a) { return Math.cos(a); }

  function buildSolid3DRoad(THREE, points, mats, opts = {}) {
    const group = new THREE.Group();
    const n = points.length;
    if (n < 2) return { group, geos: [] };

    const trimStart = !!opts.trimStart;
    const trimEnd = !!opts.trimEnd;

    // Calcola lunghezza cumulata per UV continue e raccordo pulito dei cordoli ai bivi
    const cumDist = new Float32Array(n);
    for (let i = 1; i < n; i++) {
      cumDist[i] = cumDist[i - 1] + points[i].distanceTo(points[i - 1]);
    }
    const totalLen = cumDist[n - 1] || 1;

    const secCount = 6;
    const positions = new Float32Array(n * secCount * 3);
    const uvs = new Float32Array(n * secCount * 2);
    const uAcross = [0, 0, 0, 1, 1, 1];

    for (let i = 0; i < n; i++) {
      const curr = points[i];
      const prev = i > 0 ? points[i - 1] : curr;
      const next = i < n - 1 ? points[i + 1] : curr;

      let tx = next.x - prev.x;
      let tz = next.z - prev.z;
      const len = Math.hypot(tx, tz) || 1;
      tx /= len;
      tz /= len;

      const nx = -tz;
      const nz = tx;

      // Abbassa dolcemente i cordoli in prossimità dei bivi così non tagliano mai l'asfalto dell'incrocio
      let curbScale = 1.0;
      if (trimStart && cumDist[i] < 0.48) {
        curbScale = Math.min(curbScale, smoothstep(0.14, 0.48, cumDist[i]));
      }
      if (trimEnd && (totalLen - cumDist[i]) < 0.48) {
        curbScale = Math.min(curbScale, smoothstep(0.14, 0.48, totalLen - cumDist[i]));
      }
      const curbH = -0.012 + curbScale * 0.028; // da -0.012 (sotto l'asfalto) a +0.016 (cordolo rialzato)

      const offsets = [
        [-0.365, -0.080],
        [-0.335,  curbH],
        [-0.270,  0.000],
        [ 0.270,  0.000],
        [ 0.335,  curbH],
        [ 0.365, -0.080]
      ];

      const vCoord = cumDist[i] * 0.85;
      for (let s = 0; s < secCount; s++) {
        const [lat, dy] = offsets[s];
        const base = (i * secCount + s) * 3;
        positions[base]     = curr.x + nx * lat;
        positions[base + 1] = curr.y + dy;
        positions[base + 2] = curr.z + nz * lat;

        const uBase = (i * secCount + s) * 2;
        uvs[uBase]     = uAcross[s];
        uvs[uBase + 1] = vCoord;
      }
    }

    const buildStripIndices = (s0, s1) => {
      const idx = [];
      for (let i = 0; i < n - 1; i++) {
        const a = i * secCount + s0;
        const b = i * secCount + s1;
        const c = (i + 1) * secCount + s0;
        const d = (i + 1) * secCount + s1;
        idx.push(a, b, c, b, d, c);
      }
      return idx;
    };

    const makeSubMesh = (indices, mat, order) => {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
      geo.setIndex(indices);
      const nonIdx = geo.toNonIndexed();
      geo.dispose();
      nonIdx.computeVertexNormals();
      const m = new THREE.Mesh(nonIdx, mat);
      m.renderOrder = order;
      group.add(m);
      return nonIdx;
    };

    const g1 = makeSubMesh([...buildStripIndices(0, 1), ...buildStripIndices(4, 5)], mats.shoulder, 2);
    const g2 = makeSubMesh([...buildStripIndices(1, 2), ...buildStripIndices(3, 4)], mats.curb, 2);
    const g3 = makeSubMesh(buildStripIndices(2, 3), mats.asphalt, 2);

    return { group, geos: [g1, g2, g3] };
  }

  function createMountainMassifGeometry(THREE, peaks, baseW, baseD, segX, segZ, seed, palette, worldX, worldZ, roadSamples) {
    const geo = new THREE.PlaneGeometry(baseW, baseD, segX, segZ);
    geo.rotateX(-Math.PI / 2);

    const pos = geo.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    const colBase = new THREE.Color(palette.base);
    const colMid = new THREE.Color(palette.mid);
    const colTop = new THREE.Color(palette.top);
    const tmp = new THREE.Color();

    let maxH = 0.01;
    const heights = new Float32Array(pos.count);

    for (let i = 0; i < pos.count; i++) {
      let x = pos.getX(i);
      let z = pos.getZ(i);

      const edgeX = Math.abs(x) / (baseW * 0.5);
      const edgeZ = Math.abs(z) / (baseD * 0.5);
      const edgeFade = Math.max(0, 1 - Math.max(edgeX, edgeZ));

      if (edgeFade > 0.05) {
        x += (hash2(i + seed, 1.3) - 0.5) * 0.20 * edgeFade;
        z += (hash2(i + seed, 4.9) - 0.5) * 0.20 * edgeFade;
      }

      let h = 0;
      for (let p = 0; p < peaks.length; p++) {
        const pk = peaks[p];
        const dist = Math.hypot(x - pk.x, z - pk.z);
        const ridge = Math.max(0, 1 - dist / pk.r);
        const contrib = Math.pow(ridge, 1.28) * pk.h;
        if (contrib > h) h = contrib;
      }

      if (h > 0.06) {
        h += (hash2(x * 2.1 + seed, z * 2.1) - 0.5) * 0.18 * Math.min(1, h);
      }

      const wx = worldX + x;
      const wz = worldZ + z;
      let minRoadDist = 999;
      if (roadSamples && roadSamples.length) {
        for (let r = 0; r < roadSamples.length; r++) {
          const rs = roadSamples[r];
          const d = Math.hypot(wx - rs.x, wz - rs.z);
          if (d < minRoadDist) minRoadDist = d;
        }
      }
      const roadClearFactor = smoothstep(0.88, 1.52, minRoadDist);

      h = Math.max(0, h * Math.min(1, edgeFade * 2.8) * roadClearFactor);
      heights[i] = h;
      if (h > maxH) maxH = h;

      pos.setXYZ(i, x, h, z);
    }

    for (let i = 0; i < pos.count; i++) {
      const normH = heights[i] / maxH;
      const jitter = (hash2(i + seed, 8.1) - 0.5) * 0.08;
      if (normH + jitter > 0.65) {
        tmp.copy(colTop);
      } else if (normH > 0.28) {
        tmp.lerpColors(colBase, colMid, (normH - 0.28) / 0.37);
      } else {
        tmp.copy(colBase);
      }
      colors[i * 3] = tmp.r;
      colors[i * 3 + 1] = tmp.g;
      colors[i * 3 + 2] = tmp.b;
    }

    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();
    return geo;
  }

  // ============================================================================
  // 3. MODELLI 3D VEICOLI, PEG PERSONAGGIO & ASSET CONDIVISI
  // ============================================================================

  function createSharedAssets(THREE) {
    const pegPts = [
      new THREE.Vector2(0.001, 0.0),
      new THREE.Vector2(0.036, 0.0),
      new THREE.Vector2(0.042, 0.016),
      new THREE.Vector2(0.032, 0.085),
      new THREE.Vector2(0.048, 0.135),
      new THREE.Vector2(0.044, 0.158),
      new THREE.Vector2(0.022, 0.172),
      new THREE.Vector2(0.044, 0.198),
      new THREE.Vector2(0.045, 0.232),
      new THREE.Vector2(0.032, 0.256),
      new THREE.Vector2(0.001, 0.266)
    ];
    const pegGeo = new THREE.LatheGeometry(pegPts, 16);
    pegGeo.computeVertexNormals();

    const tireGeo = new THREE.CylinderGeometry(WHEEL_RADIUS, WHEEL_RADIUS, 0.076, 16);
    tireGeo.rotateZ(Math.PI / 2);
    const rimGeo = new THREE.CylinderGeometry(0.060, 0.060, 0.082, 12);
    rimGeo.rotateZ(Math.PI / 2);
    const spokeGeo = new THREE.BoxGeometry(0.088, 0.104, 0.016);
    const spokeGeo2 = new THREE.BoxGeometry(0.088, 0.016, 0.104);

    const steerWheelGeo = new THREE.TorusGeometry(0.048, 0.009, 6, 14);
    const steerColGeo = new THREE.CylinderGeometry(0.010, 0.013, 0.095, 6);

    const seatGeo = new THREE.BoxGeometry(0.125, 0.13, 0.10);
    const headrestGeo = new THREE.BoxGeometry(0.085, 0.055, 0.045);

    const mirrorGeo = new THREE.BoxGeometry(0.055, 0.032, 0.038);
    const exhaustGeo = new THREE.CylinderGeometry(0.016, 0.018, 0.08, 8);
    exhaustGeo.rotateX(Math.PI / 2);

    const socketGeo = new THREE.RingGeometry(0.026, 0.042, 12);
    socketGeo.rotateX(-Math.PI / 2);

    const carShadowGeo = new THREE.PlaneGeometry(0.96, 1.38);
    carShadowGeo.rotateX(-Math.PI / 2);

    return {
      pegGeo, tireGeo, rimGeo, spokeGeo, spokeGeo2,
      steerWheelGeo, steerColGeo, seatGeo, headrestGeo,
      mirrorGeo, exhaustGeo, socketGeo, carShadowGeo
    };
  }

  function buildCarBodyGeometry(THREE, styleId) {
    const s = new THREE.Shape();
    if (styleId === 'rossa' || styleId === 'gialla') {
      s.moveTo(-0.46, 0.06);
      s.lineTo(-0.44, 0.21);
      s.quadraticCurveTo(-0.35, 0.25, -0.22, 0.23);
      s.lineTo(-0.18, 0.135);
      s.lineTo(0.17, 0.135);
      s.lineTo(0.21, 0.215);
      s.quadraticCurveTo(0.38, 0.195, 0.48, 0.125);
      s.quadraticCurveTo(0.49, 0.07, 0.42, 0.05);
      s.lineTo(-0.46, 0.06);
    } else if (styleId === 'blu' || styleId === 'viola') {
      s.moveTo(-0.45, 0.06);
      s.lineTo(-0.44, 0.22);
      s.lineTo(-0.22, 0.23);
      s.lineTo(-0.19, 0.135);
      s.lineTo(0.18, 0.135);
      s.lineTo(0.22, 0.225);
      s.lineTo(0.43, 0.205);
      s.quadraticCurveTo(0.47, 0.14, 0.45, 0.06);
      s.lineTo(-0.45, 0.06);
    } else {
      s.moveTo(-0.42, 0.06);
      s.quadraticCurveTo(-0.46, 0.19, -0.35, 0.23);
      s.lineTo(-0.20, 0.23);
      s.lineTo(-0.17, 0.135);
      s.lineTo(0.17, 0.135);
      s.lineTo(0.20, 0.225);
      s.quadraticCurveTo(0.38, 0.225, 0.44, 0.14);
      s.quadraticCurveTo(0.45, 0.07, 0.40, 0.06);
      s.lineTo(-0.42, 0.06);
    }

    const geo = new THREE.ExtrudeGeometry(s, {
      depth: 0.42,
      bevelEnabled: true,
      bevelSegments: 3,
      steps: 1,
      bevelSize: 0.036,
      bevelThickness: 0.036,
      curveSegments: 8
    });
    geo.translate(0, 0, -0.21);
    geo.rotateY(-Math.PI / 2);
    geo.computeVertexNormals();
    return geo;
  }

  // ============================================================================
  // 4. CLASSE PRINCIPALE LifeScene3D
  // ============================================================================

  class LifeScene3D {
    constructor(containerEl) {
      this.container = containerEl;
      this.THREE = null;
      this.renderer = null;
      this.scene = null;
      this.camera = null;
      this.envRT = null;
      this.rafId = 0;
      this.disposed = false;

      this.currentMapId = 'classic_city';
      this.themeGroup = null;
      this.wheelMtnCfg = null;
      this._themeDisposables = [];
      this.roadSamples = [];

      this._v1 = null;
      this._v2 = null;
      this._v3 = null;
      this._v4 = null;
      this._camTarget = null;
      this._camGoalTarget = null;

      this.orbit = {
        theta: 0.10, phi: 0.84, radius: 16.4,
        goalTheta: 0.10, goalPhi: 0.84, goalRadius: 16.4
      };
      this._pointers = new Map();
      this._lastPinch = 0;
      this._isDragging = false;
      this._lastX = 0;
      this._lastY = 0;

      this.cars = new Map();
      this.tileTransforms = new Map();
      this.clouds = [];
      this.windBlades = [];
      this.animFluids = [];
      this.animRivers = [];     // { tex, speed }
      this.splashRings = [];    // { mesh, phase, baseScale }
      this.risingFx = [];       // { mesh, baseX, baseY, baseZ, maxH, speed, phase }
      this.floatingGhosts = [];
      this.floatingBoats = []; // { group, baseX, baseY, baseZ, rx, rz, speed, phase }
      this.lavaMaterials = [];
      this.lighthouseBeam = null;
      this.helipadBeacon = null;

      this.hemiLight = null;
      this.keyLight = null;
      this.fillLight = null;

      this.wheelDisc = null;
      this.wheelFlapper = null;
      this.wheelAngle = 0;
      this.flapperAngle = 0;
      this.wheelAnim = null;
      this.carAnim = null;
      this.pegAnims = [];
      this.lastFrameTime = 0;

      this.shadowTex = null;
      this.shared = null;
      this._disposables = [];

      this._onResize = this._handleResize.bind(this);
      this._loop = this._animate.bind(this);
    }

    _track(obj) {
      if (obj) this._disposables.push(obj);
      return obj;
    }

    _trackTheme(obj) {
      if (obj) this._themeDisposables.push(obj);
      return obj;
    }

    async init() {
      const THREE = await ensureThree();
      this.THREE = THREE;

      this._v1 = new THREE.Vector3();
      this._v2 = new THREE.Vector3();
      this._v3 = new THREE.Vector3();
      this._v4 = new THREE.Vector3();
      this._camTarget = new THREE.Vector3(0, 0.2, 0);
      this._camGoalTarget = new THREE.Vector3(0, 0.2, 0);

      const w = this.container.clientWidth || window.innerWidth;
      const h = this.container.clientHeight || window.innerHeight;

      this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      this.renderer.setSize(w, h);
      this.renderer.shadowMap.enabled = false;
      if ('outputColorSpace' in this.renderer && THREE.SRGBColorSpace) {
        this.renderer.outputColorSpace = THREE.SRGBColorSpace;
      } else if (THREE.sRGBEncoding) {
        this.renderer.outputEncoding = THREE.sRGBEncoding;
      }
      if ('toneMapping' in this.renderer && THREE.ACESFilmicToneMapping) {
        this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
        this.renderer.toneMappingExposure = 0.96;
      }

      this.container.innerHTML = '';
      this.container.appendChild(this.renderer.domElement);

      this.scene = new THREE.Scene();
      this.scene.background = new THREE.Color('#38BDF8');
      this.scene.fog = new THREE.Fog('#38BDF8', 28, 58);

      this.envRT = createStudioEnvironment(THREE, this.renderer);
      this.scene.environment = this.envRT.texture;

      this.camera = new THREE.PerspectiveCamera(40, w / h, 0.8, 110);
      this.shadowTex = this._track(createContactShadowTexture(THREE));
      this.shared = createSharedAssets(THREE);
      Object.values(this.shared).forEach(g => this._track(g));

      this._setupLights();
      this._buildStaticBoardAndRoad();
      this._buildWheel3D();
      this.setMapTheme(this.currentMapId);
      this._bindControls();

      window.addEventListener('resize', this._onResize);
      this.focusOverview();
      this.lastFrameTime = performance.now();
      this.rafId = requestAnimationFrame(this._loop);
    }

    _setupLights() {
      const THREE = this.THREE;
      this.hemiLight = new THREE.HemisphereLight('#FFFBEB', '#1E3A8A', 0.92);
      this.scene.add(this.hemiLight);

      this.keyLight = new THREE.DirectionalLight('#FFF7ED', 1.15);
      this.keyLight.position.set(11, 20, 10);
      this.scene.add(this.keyLight);

      this.fillLight = new THREE.DirectionalLight('#93C5FD', 0.48);
      this.fillLight.position.set(-13, 9, -9);
      this.scene.add(this.fillLight);
    }

    _buildStaticBoardAndRoad() {
      const THREE = this.THREE;

      const slateMat = this._track(new THREE.MeshStandardMaterial({ color: '#1E293B', roughness: 0.40, metalness: 0.30 }));
      const woodMat = this._track(new THREE.MeshStandardMaterial({ color: '#5C3A21', roughness: 0.54, metalness: 0.10 }));

      const plinth = new THREE.Mesh(this._track(new THREE.BoxGeometry(19.2, 0.52, 14.8)), slateMat);
      plinth.position.y = -0.38;
      this.scene.add(plinth);

      const woodTrim = new THREE.Mesh(this._track(new THREE.BoxGeometry(18.6, 0.18, 14.2)), woodMat);
      woodTrim.position.y = -0.11;
      this.scene.add(woodTrim);

      const asphaltPBR = createRoadAsphaltTextures(THREE);
      this._track(asphaltPBR.map);
      this._track(asphaltPBR.bumpMap);

      const roadMats = {
        shoulder: this._track(new THREE.MeshStandardMaterial({ color: '#1E293B', roughness: 0.88 })),
        curb:     this._track(new THREE.MeshStandardMaterial({ color: '#E2E8F0', roughness: 0.55, metalness: 0.05 })),
        asphalt:  this._track(new THREE.MeshStandardMaterial({
          map: asphaltPBR.map,
          bumpMap: asphaltPBR.bumpMap,
          bumpScale: 0.018,
          roughness: 0.76,
          metalness: 0.04,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1
        }))
      };

      const chainSpecs = [
        { ids: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 15], trimStart: true, trimEnd: true },
        { ids: [0, 11, 12, 13, 14, 15],                trimStart: true, trimEnd: true },
        { ids: [15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28], trimStart: true, trimEnd: true },
        { ids: [28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 49],     trimStart: true, trimEnd: true },
        { ids: [28, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49],             trimStart: true, trimEnd: true },
        { ids: [49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65], trimStart: true, trimEnd: true },
        { ids: [65, 66, 67, 68, 69, 70, 71, 78],       trimStart: true, trimEnd: true },
        { ids: [65, 72, 73, 74, 75, 76, 77, 78],       trimStart: true, trimEnd: true },
        { ids: [78, 79],                               trimStart: true, trimEnd: false }
      ];
      const chains = chainSpecs.map(c => c.ids);

      const prevMap = new Map();
      const nextMap = new Map();
      for (const chain of chains) {
        for (let i = 0; i < chain.length; i++) {
          const id = chain[i];
          if (i > 0 && !prevMap.has(id)) prevMap.set(id, chain[i - 1]);
          if (i < chain.length - 1 && !nextMap.has(id)) nextMap.set(id, chain[i + 1]);
        }
      }

      for (const tile of BOARD_TILES) {
        const pid = prevMap.get(tile.id);
        const nid = nextMap.get(tile.id);
        const pTile = pid !== undefined ? BOARD_TILES[pid] : tile;
        const nTile = nid !== undefined ? BOARD_TILES[nid] : tile;

        const dx = nTile.x - pTile.x;
        const dz = nTile.z - pTile.z;
        const dy = getRoadDeckY(nTile.id) - getRoadDeckY(pTile.id);
        const horiz = Math.hypot(dx, dz) || 1;

        this.tileTransforms.set(tile.id, {
          x: tile.x,
          y: getRoadDeckY(tile.id),
          z: tile.z,
          yaw: Math.atan2(dx, dz),
          pitch: -Math.atan2(dy, horiz)
        });
      }

      this.roadSamples = [];
      for (const spec of chainSpecs) {
        const chain = spec.ids;
        const rawPts = chain.map(id => {
          const t = BOARD_TILES[id];
          return new THREE.Vector3(t.x, getRoadDeckY(id), t.z);
        });
        const curve = new THREE.CatmullRomCurve3(rawPts, false, 'centripetal', 0.35);
        const sampled = curve.getPoints(chain.length * 7);
        for (let s = 0; s < sampled.length; s += 2) {
          this.roadSamples.push({ x: sampled[s].x, z: sampled[s].z });
        }
        const built = buildSolid3DRoad(THREE, sampled, roadMats, {
          trimStart: spec.trimStart,
          trimEnd: spec.trimEnd
        });
        built.geos.forEach(g => this._track(g));
        this.scene.add(built.group);
      }

      // Piazzole rotonde in asfalto sui bivi (0, 15, 28, 49, 65, 78) per raccordi 100% puliti senza cordoli incrociati!
      const juncPadGeo = this._track(new THREE.CylinderGeometry(0.32, 0.37, 0.08, 24));
      const juncRingGeo = this._track(new THREE.RingGeometry(0.305, 0.355, 24));
      juncRingGeo.rotateX(-Math.PI / 2);
      const juncAsphaltMat = this._track(new THREE.MeshStandardMaterial({
        color: '#2B3544', roughness: 0.78, metalness: 0.04,
        polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2
      }));
      for (const jId of [0, 15, 28, 49, 65, 78]) {
        const jt = BOARD_TILES[jId];
        if (!jt) continue;
        const jy = getRoadDeckY(jId);
        const pad = new THREE.Mesh(juncPadGeo, juncAsphaltMat);
        pad.position.set(jt.x, jy - 0.038, jt.z);
        pad.renderOrder = 2;
        const rim = new THREE.Mesh(juncRingGeo, roadMats.curb);
        rim.position.set(jt.x, jy - 0.002, jt.z);
        rim.renderOrder = 1;
        this.scene.add(pad, rim);
      }

      // Piloni dei 2 ponti sul fiume centrale
      const pierMat = this._track(new THREE.MeshStandardMaterial({ color: '#64748B', roughness: 0.65, metalness: 0.15 }));
      const pierGeo = this._track(new THREE.CylinderGeometry(0.11, 0.15, 0.72, 10));
      for (const pid of [29, 30, 40, 41]) {
        const t = BOARD_TILES[pid];
        const pier = new THREE.Mesh(pierGeo, pierMat);
        pier.position.set(t.x, 0.28, t.z);
        this.scene.add(pier);
      }

      // Arco trionfale a scacchi sul Traguardo (#79)
      const endTf = this.tileTransforms.get(79);
      if (endTf) {
        const archGrp = new THREE.Group();
        const postM = this._track(new THREE.MeshStandardMaterial({ color: '#F8FAFC', metalness: 0.6, roughness: 0.25 }));
        const pGeo = this._track(new THREE.CylinderGeometry(0.036, 0.044, 0.88, 10));
        const pL = new THREE.Mesh(pGeo, postM); pL.position.set(-0.42, 0.44, 0);
        const pR = new THREE.Mesh(pGeo, postM); pR.position.set( 0.42, 0.44, 0);
        const bannerTex = this._track(createCheckeredBannerTexture(THREE));
        const banner = new THREE.Mesh(
          this._track(new THREE.BoxGeometry(0.92, 0.22, 0.04)),
          this._track(new THREE.MeshStandardMaterial({ map: bannerTex, roughness: 0.35 }))
        );
        banner.position.set(0, 0.80, 0);
        archGrp.add(pL, pR, banner);
        archGrp.position.set(endTf.x, endTf.y, endTf.z);
        archGrp.rotation.y = endTf.yaw;
        this.scene.add(archGrp);
      }

      // Caselle incastonate nella carreggiata
      const groupsByType = new Map();
      for (const tile of BOARD_TILES) {
        const k = tile.type;
        if (!groupsByType.has(k)) groupsByType.set(k, []);
        groupsByType.get(k).push(tile);
      }

      const tileGeo = this._track(new THREE.BoxGeometry(0.48, 0.016, 0.56));
      const dummy = new THREE.Object3D();

      for (const [typeKey, tiles] of groupsByType.entries()) {
        const tex = this._track(createTileTypeTexture(THREE, typeKey));
        const mat = this._track(new THREE.MeshStandardMaterial({
          map: tex,
          roughness: 0.42,
          metalness: 0.04,
          polygonOffset: true,
          polygonOffsetFactor: -3,
          polygonOffsetUnits: -3
        }));
        const inst = this._track(new THREE.InstancedMesh(tileGeo, mat, tiles.length));
        inst.renderOrder = 3;

        tiles.forEach((tile, i) => {
          const tf = this.tileTransforms.get(tile.id);
          dummy.position.set(tf.x, tf.y + 0.011, tf.z);
          dummy.rotation.order = 'YXZ';
          dummy.rotation.set(tf.pitch, tf.yaw, 0);
          const sc = (tile.isStop || tile.type === 'start' || tile.type === 'retire') ? 1.08 : 1.0;
          dummy.scale.set(sc, 1, sc);
          dummy.updateMatrix();
          inst.setMatrixAt(i, dummy.matrix);
        });
        inst.instanceMatrix.needsUpdate = true;
        this.scene.add(inst);
      }

      // Cartelli STOP ottagonali 3D sul cordolo esterno
      const stopTiles = BOARD_TILES.filter(t => t.isStop && t.type !== 'retire');
      if (stopTiles.length > 0) {
        const postGeo = this._track(new THREE.CylinderGeometry(0.024, 0.024, 0.42, 6));
        const signGeo = this._track(new THREE.CylinderGeometry(0.10, 0.10, 0.024, 8));
        signGeo.rotateX(Math.PI / 2);
        const postMat = this._track(new THREE.MeshStandardMaterial({ color: '#E2E8F0', metalness: 0.7, roughness: 0.25 }));
        const signMat = this._track(new THREE.MeshStandardMaterial({ color: '#DC2626', roughness: 0.35 }));

        const posts = this._track(new THREE.InstancedMesh(postGeo, postMat, stopTiles.length));
        const signs = this._track(new THREE.InstancedMesh(signGeo, signMat, stopTiles.length));

        stopTiles.forEach((t, i) => {
          const tf = this.tileTransforms.get(t.id);
          const ox = Math.cos(tf.yaw) * 0.42;
          const oz = -Math.sin(tf.yaw) * 0.42;
          dummy.position.set(tf.x + ox, tf.y + 0.21, tf.z + oz);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.setScalar(1);
          dummy.updateMatrix();
          posts.setMatrixAt(i, dummy.matrix);

          dummy.position.set(tf.x + ox, tf.y + 0.43, tf.z + oz);
          dummy.rotation.set(0, tf.yaw + 0.3, 0);
          dummy.updateMatrix();
          signs.setMatrixAt(i, dummy.matrix);
        });
        posts.instanceMatrix.needsUpdate = true;
        signs.instanceMatrix.needsUpdate = true;
        this.scene.add(posts, signs);
      }
    }

    // ============================================================================
    // 5. COSTRUTTORI MODELLI 3D AMBIENTALI DI ALTA QUALITÀ
    // ============================================================================

    _addSplashPoolAndMist(g, x, y, z, radius, poolHex, foamHex, mistHex, mistCount = 5) {
      const THREE = this.THREE;
      // Pozza/bacino organico multi-lobo con bordi sfumati (zero cilindri spigolosi!)
      const puddleTex = this._trackTheme(createOrganicPuddleTexture(THREE, foamHex, poolHex, poolHex));
      const puddleMat = this._trackTheme(new THREE.MeshStandardMaterial({
        map: puddleTex,
        emissive: poolHex,
        emissiveMap: puddleTex,
        emissiveIntensity: 0.48,
        roughness: 0.14,
        metalness: 0.15,
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2
      }));
      const puddleGeo = this._trackTheme(new THREE.PlaneGeometry(radius * 2.55, radius * 2.55));
      puddleGeo.rotateX(-Math.PI / 2);
      const puddle = new THREE.Mesh(puddleGeo, puddleMat);
      puddle.position.set(x, y + 0.012, z);
      puddle.rotation.y = hash2(x, z) * Math.PI * 2;
      puddle.renderOrder = 4;
      g.add(puddle);

      // 2 anelli concentrici di increspatura/ribollimento morbidi
      const ringGeo = this._trackTheme(new THREE.RingGeometry(radius * 0.24, radius * 0.42, 28));
      ringGeo.rotateX(-Math.PI / 2);
      for (let r = 0; r < 2; r++) {
        const ringMat = this._trackTheme(new THREE.MeshBasicMaterial({
          color: foamHex, transparent: true, opacity: 0.58, depthWrite: false
        }));
        const ring = new THREE.Mesh(ringGeo, ringMat);
        ring.position.set(x, y + 0.022 + r * 0.004, z);
        ring.renderOrder = 5;
        g.add(ring);
        this.splashRings.push({ mesh: ring, phase: r * 0.5, baseScale: 1.0 });
      }

      // Particelle sferiche morbide di vapore / schizzi / scintille ascendenti
      const puffGeo = this._trackTheme(new THREE.SphereGeometry(0.062, 10, 8));
      const puffMat = this._trackTheme(new THREE.MeshBasicMaterial({
        color: mistHex, transparent: true, opacity: 0.68
      }));
      for (let m = 0; m < mistCount; m++) {
        const puff = new THREE.Mesh(puffGeo, puffMat);
        const angle = (m / mistCount) * Math.PI * 2;
        const dist = radius * 0.48 * hash2(m, x + z);
        const bx = x + Math.cos(angle) * dist;
        const bz = z + Math.sin(angle) * dist;
        puff.position.set(bx, y + 0.06, bz);
        g.add(puff);
        this.risingFx.push({
          mesh: puff,
          baseX: bx, baseY: y + 0.06, baseZ: bz,
          maxH: 0.58 + hash2(m, 3.3) * 0.48,
          speed: 0.44 + hash2(m, 7.1) * 0.34,
          phase: hash2(m, 9.7)
        });
      }
    }

    /**
     * Genera massi rocciosi arrotondati e organici (smooth-shaded) alla base della
     * montagna/vulcano per integrare il pendio con il terreno senza stacchi netti.
     */
    _addOrganicFoothillBoulders(g, mtnCfg, rockHex, count = 14) {
      const THREE = this.THREE;
      // Geometria roccia organica liscia riutilizzabile
      const bGeo = this._trackTheme(new THREE.SphereGeometry(1, 14, 10));
      const pos = bGeo.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
        const n = 1 + Math.sin(x * 3.1 + y * 2.4) * 0.14 + Math.cos(z * 3.5 - y * 2.1) * 0.11;
        pos.setXYZ(i, x * n, y * n * 0.68, z * n);
      }
      bGeo.computeVertexNormals();

      const bMat = this._trackTheme(new THREE.MeshStandardMaterial({
        color: rockHex, roughness: 0.82, metalness: 0.05
      }));

      const channels = mtnCfg.channels || [];
      for (let i = 0; i < count; i++) {
        const deg = 35 + (i / (count - 1)) * 165; // Lato frontale visibile dalla camera
        const ang = (deg * Math.PI) / 180;
        // Evita il centro esatto dei canali di lava/acqua
        let onStream = false;
        for (const ch of channels) {
          const endDeg = ch.deg + Math.sin(Math.PI * 1.5) * ch.wig;
          if (Math.abs(deg - endDeg) < 9) { onStream = true; break; }
        }
        if (onStream) continue;

        const prof = evalWheelMountainProfile(ang, 0.96, mtnCfg);
        const r = prof.r + 0.02 + hash2(i, 4.1) * 0.12;
        const bx = mtnCfg.cx + Math.cos(ang) * r;
        const bz = mtnCfg.cz + Math.sin(ang) * r;
        if (bx > 8.75 || bz < -6.55) continue;

        const sc = 0.16 + hash2(i, 7.7) * 0.18;
        const m = new THREE.Mesh(bGeo, bMat);
        m.position.set(bx, 0.18 + sc * 0.25, bz);
        m.scale.set(sc * 1.35, sc * 0.85, sc * 1.15);
        m.rotation.set(hash2(i, 1.1) * 0.3, hash2(i, 2.2) * Math.PI * 2, hash2(i, 3.3) * 0.3);
        g.add(m);
      }
    }

    /**
     * Pontile 3D ancorato alla sponda del fiume, stilizzato per bioma:
     * - 'city': pontile in legno caldo con lampione dorato e bitta in ferro
     * - 'volcano': pontile primitivo in tronchi legati con torcia infuocata
     * - 'haunted': molo spettrale fatiscente con assi sconnesse e lanterna verde/viola
     */
    _buildWoodenPier3D(g, x, z, rotY = 0, length = 0.68, ropeTarget = null, style = 'city') {
      const THREE = this.THREE;
      const pier = new THREE.Group();

      const isVolc = style === 'volcano';
      const isHaunted = style === 'haunted';

      const plankMatA = this._trackTheme(new THREE.MeshStandardMaterial({
        color: isVolc ? '#78350F' : (isHaunted ? '#334155' : '#92400E'), roughness: 0.85
      }));
      const plankMatB = this._trackTheme(new THREE.MeshStandardMaterial({
        color: isVolc ? '#92400E' : (isHaunted ? '#475569' : '#A16207'), roughness: 0.84
      }));
      const postMat = this._trackTheme(new THREE.MeshStandardMaterial({
        color: isVolc ? '#451A03' : (isHaunted ? '#1E293B' : '#5C3A21'), roughness: 0.90
      }));
      const ironMat = this._trackTheme(new THREE.MeshStandardMaterial({
        color: '#1E293B', metalness: 0.65, roughness: 0.40
      }));

      const deckY = 0.205;
      const pierW = 0.34;

      // 2 travi longitudinali sotto il piano di calpestio
      const beamGeo = this._trackTheme(new THREE.BoxGeometry(0.042, 0.045, length));
      for (const bx of [-0.115, 0.115]) {
        const beam = new THREE.Mesh(beamGeo, postMat);
        beam.position.set(bx, deckY - 0.032, length * 0.5);
        pier.add(beam);
      }

      // 6 palafitte infisse fino al fondale
      const pileGeo = this._trackTheme(new THREE.CylinderGeometry(0.026, 0.032, 0.32, 8));
      const pileZs = [0.08, length * 0.52, length - 0.05];
      pileZs.forEach((pz, pIdx) => {
        for (const px of [-0.145, 0.145]) {
          const pile = new THREE.Mesh(pileGeo, postMat);
          pile.position.set(px, 0.14, pz);
          if (isHaunted) {
            pile.rotation.z = (hash2(pIdx, px + x) - 0.5) * 0.22;
            pile.rotation.x = (hash2(px, pIdx + z) - 0.5) * 0.16;
          }
          pier.add(pile);
        }
      });

      // Tavole o tronchi trasversali
      const plankCount = Math.max(6, Math.round(length / 0.088));
      const plankGeo = isVolc
        ? this._trackTheme(new THREE.CylinderGeometry(0.030, 0.033, pierW + 0.02, 7))
        : this._trackTheme(new THREE.BoxGeometry(pierW, 0.024, 0.068));
      if (isVolc) plankGeo.rotateZ(Math.PI / 2);

      for (let i = 0; i < plankCount; i++) {
        // Nel molo spettrale lasciamo un'asse mancante per effetto antico/fatiscente
        if (isHaunted && i === Math.floor(plankCount * 0.55)) continue;
        const pz = 0.04 + (i / (plankCount - 1)) * (length - 0.08);
        const plank = new THREE.Mesh(plankGeo, i % 2 === 0 ? plankMatA : plankMatB);
        plank.position.set((hash2(i, x) - 0.5) * (isHaunted ? 0.032 : 0.014), deckY, pz);
        if (isHaunted) {
          plank.rotation.y = (hash2(i, z) - 0.5) * 0.16;
          plank.rotation.z = (hash2(z, i) - 0.5) * 0.08;
        }
        pier.add(plank);
      }

      // Illuminazione in punta: torcia infuocata (volcano), lanterna spettrale (haunted) o lampione (city)
      if (isVolc) {
        const torchPost = new THREE.Mesh(this._trackTheme(new THREE.CylinderGeometry(0.020, 0.026, 0.34, 7)), postMat);
        torchPost.position.set(-0.145, deckY + 0.16, length - 0.05);
        const bowl = new THREE.Mesh(this._trackTheme(new THREE.CylinderGeometry(0.046, 0.024, 0.055, 7)), postMat);
        bowl.position.set(-0.145, deckY + 0.33, length - 0.05);
        const flameMat = this._trackTheme(new THREE.MeshStandardMaterial({
          color: '#F97316', emissive: '#FF5500', emissiveIntensity: 1.45, roughness: 0.25
        }));
        this.lavaMaterials.push(flameMat);
        const flame = new THREE.Mesh(this._trackTheme(new THREE.ConeGeometry(0.045, 0.12, 7)), flameMat);
        flame.position.set(-0.145, deckY + 0.40, length - 0.05);
        pier.add(torchPost, bowl, flame);
      } else {
        const glowHex = isHaunted ? '#4ADE80' : '#FACC15';
        const coreHex = isHaunted ? '#BBF7D0' : '#FEF9C3';
        const lampGlowMat = this._trackTheme(new THREE.MeshStandardMaterial({
          color: coreHex, emissive: glowHex, emissiveIntensity: isHaunted ? 1.45 : 1.15, roughness: 0.2
        }));
        const lampPost = new THREE.Mesh(this._trackTheme(new THREE.CylinderGeometry(0.014, 0.018, 0.30, 8)), ironMat);
        lampPost.position.set(-0.145, deckY + 0.15, length - 0.05);
        if (isHaunted) lampPost.rotation.z = 0.12;
        const lantern = new THREE.Mesh(this._trackTheme(new THREE.SphereGeometry(0.038, 8, 8)), lampGlowMat);
        lantern.position.set(isHaunted ? -0.16 : -0.145, deckY + 0.30, length - 0.05);
        const cap = new THREE.Mesh(this._trackTheme(new THREE.ConeGeometry(0.050, 0.038, 8)), ironMat);
        cap.position.set(isHaunted ? -0.16 : -0.145, deckY + 0.34, length - 0.05);
        pier.add(lampPost, lantern, cap);
      }

      // Bitta d'ormeggio sulla punta destra
      const bollard = new THREE.Mesh(
        this._trackTheme(new THREE.CylinderGeometry(0.022, 0.026, 0.06, 8)),
        isVolc ? postMat : ironMat
      );
      bollard.position.set(0.13, deckY + 0.035, length - 0.06);
      pier.add(bollard);

      pier.position.set(x, 0, z);
      pier.rotation.y = rotY;
      g.add(pier);

      // Cima d'ormeggio curva dal pontile alla prua della barchetta/zattera
      if (ropeTarget) {
        const cosR = Math.cos(rotY);
        const sinR = Math.sin(rotY);
        const lx = 0.13, lz = length - 0.06;
        const startX = x + lx * cosR + lz * sinR;
        const startZ = z - lx * sinR + lz * cosR;
        const p0 = new THREE.Vector3(startX, deckY + 0.04, startZ);
        const p2 = new THREE.Vector3(ropeTarget.x, 0.12, ropeTarget.z);
        const p1 = new THREE.Vector3((p0.x + p2.x) * 0.5, 0.105, (p0.z + p2.z) * 0.5);
        const ropeMat = this._trackTheme(new THREE.MeshStandardMaterial({
          color: isHaunted ? '#64748B' : (isVolc ? '#A16207' : '#D6D3D1'), roughness: 0.9
        }));
        const ropeGeo = this._trackTheme(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([p0, p1, p2]), 10, 0.009, 5, false));
        g.add(new THREE.Mesh(ropeGeo, ropeMat));
      }
    }

    /**
     * Barchetta 3D stilizzata (a vela o a remi) con scafo affusolato scolpito,
     * increspatura d'acqua morbida e animazione fluida (dondolio o navigazione).
     */
    _buildBoat3D(g, opts) {
      const THREE = this.THREE;
      const boat = new THREE.Group();
      const body = new THREE.Group();
      boat.add(body);

      const hullMat = this._trackTheme(new THREE.MeshStandardMaterial({
        color: opts.hullHex || '#F8FAFC', roughness: 0.34, metalness: 0.08
      }));
      const stripeMat = this._trackTheme(new THREE.MeshStandardMaterial({
        color: opts.accentHex || '#EF4444', roughness: 0.36, metalness: 0.10
      }));
      const woodMat = this._trackTheme(new THREE.MeshStandardMaterial({
        color: '#92400E', roughness: 0.72
      }));

      // Scafo 3D a punta scolpito con ExtrudeGeometry (orientato lungo +Z = prua)
      const hullShape = new THREE.Shape();
      hullShape.moveTo(0.0,   0.26);  // Prua a punta
      hullShape.quadraticCurveTo( 0.13,  0.12,  0.11, -0.18);
      hullShape.lineTo( 0.075, -0.23);
      hullShape.lineTo(-0.075, -0.23);
      hullShape.lineTo(-0.11, -0.18);
      hullShape.quadraticCurveTo(-0.13,  0.12,  0.0,   0.26);
      hullShape.closePath();

      const hullGeo = this._trackTheme(new THREE.ExtrudeGeometry(hullShape, {
        depth: 0.068,
        bevelEnabled: true,
        bevelSegments: 2,
        bevelSize: 0.016,
        bevelThickness: 0.016
      }));
      hullGeo.rotateX(Math.PI / 2);
      const hullMesh = new THREE.Mesh(hullGeo, hullMat);
      hullMesh.position.y = 0.082;
      body.add(hullMesh);

      // Fascia decorativa colorata sul bordo superiore dello scafo
      const rimGeo = this._trackTheme(new THREE.ExtrudeGeometry(hullShape, {
        depth: 0.018, bevelEnabled: false
      }));
      rimGeo.rotateX(Math.PI / 2);
      const rimMesh = new THREE.Mesh(rimGeo, stripeMat);
      rimMesh.scale.set(1.03, 1, 1.02);
      rimMesh.position.y = 0.092;
      body.add(rimMesh);

      // Ponte interno in legno teak
      const deckGeo = this._trackTheme(new THREE.ExtrudeGeometry(hullShape, {
        depth: 0.012, bevelEnabled: false
      }));
      deckGeo.rotateX(Math.PI / 2);
      const deckMesh = new THREE.Mesh(deckGeo, woodMat);
      deckMesh.scale.set(0.84, 1, 0.86);
      deckMesh.position.y = 0.096;
      body.add(deckMesh);

      if (opts.kind === 'sail') {
        // Piccola cabina/tuga bianca + albero, boma, vela maestra e fiocco
        const cabin = new THREE.Mesh(this._trackTheme(new THREE.BoxGeometry(0.11, 0.048, 0.14)), hullMat);
        cabin.position.set(0, 0.118, -0.02);
        body.add(cabin);

        const mast = new THREE.Mesh(this._trackTheme(new THREE.CylinderGeometry(0.011, 0.014, 0.44, 8)), woodMat);
        mast.position.set(0, 0.30, 0.03);
        const boom = new THREE.Mesh(this._trackTheme(new THREE.CylinderGeometry(0.008, 0.009, 0.24, 6)), woodMat);
        boom.rotation.x = Math.PI / 2;
        boom.position.set(0, 0.16, -0.09);
        body.add(mast, boom);

        const sailMat = this._trackTheme(new THREE.MeshStandardMaterial({
          color: '#FFFBEB', roughness: 0.55, side: THREE.DoubleSide
        }));
        const jibMat = this._trackTheme(new THREE.MeshStandardMaterial({
          color: opts.accentHex || '#EF4444', roughness: 0.50, side: THREE.DoubleSide
        }));

        // Vela maestra triangolare leggermente gonfiata dal vento
        const mainShape = new THREE.Shape();
        mainShape.moveTo(0, 0);
        mainShape.lineTo(-0.22, 0.02);
        mainShape.quadraticCurveTo(-0.08, 0.19, 0, 0.34);
        mainShape.closePath();
        const mainGeo = this._trackTheme(new THREE.ShapeGeometry(mainShape, 5));
        mainGeo.rotateY(Math.PI / 2);
        const mainSail = new THREE.Mesh(mainGeo, sailMat);
        mainSail.position.set(0.012, 0.165, 0.025);
        mainSail.rotation.y = 0.14;
        body.add(mainSail);

        // Fiocco anteriore colorato
        const jibShape = new THREE.Shape();
        jibShape.moveTo(0, 0);
        jibShape.lineTo(0.18, 0.01);
        jibShape.lineTo(0, 0.28);
        jibShape.closePath();
        const jibGeo = this._trackTheme(new THREE.ShapeGeometry(jibShape, 4));
        jibGeo.rotateY(Math.PI / 2);
        const jibSail = new THREE.Mesh(jibGeo, jibMat);
        jibSail.position.set(-0.008, 0.155, 0.045);
        jibSail.rotation.y = -0.10;
        body.add(jibSail);

        // Bandierina in cima all'albero
        const flag = new THREE.Mesh(this._trackTheme(new THREE.BoxGeometry(0.008, 0.032, 0.075)), stripeMat);
        flag.position.set(0, 0.51, -0.01);
        body.add(flag);
      } else {
        // Barchetta a remi: 2 panche trasversali + coppia di remi con pale verniciate
        const benchGeo = this._trackTheme(new THREE.BoxGeometry(0.18, 0.016, 0.055));
        const b1 = new THREE.Mesh(benchGeo, woodMat); b1.position.set(0, 0.102,  0.04);
        const b2 = new THREE.Mesh(benchGeo, woodMat); b2.position.set(0, 0.102, -0.09);
        body.add(b1, b2);

        const oarShaftGeo = this._trackTheme(new THREE.CylinderGeometry(0.006, 0.006, 0.28, 6));
        const oarBladeGeo = this._trackTheme(new THREE.BoxGeometry(0.028, 0.006, 0.072));
        for (const side of [-1, 1]) {
          const oar = new THREE.Group();
          const shaft = new THREE.Mesh(oarShaftGeo, woodMat);
          shaft.rotation.z = Math.PI / 2;
          const blade = new THREE.Mesh(oarBladeGeo, stripeMat);
          blade.position.set(side * 0.145, 0, 0);
          oar.add(shaft, blade);
          oar.position.set(side * 0.10, 0.105, -0.01);
          oar.rotation.set(0, side * -0.42, side * -0.18);
          body.add(oar);
        }
      }

      // Increspatura ovale morbida attorno allo scafo a pelo d'acqua
      const wakeGeo = this._trackTheme(new THREE.RingGeometry(0.16, 0.24, 20));
      wakeGeo.rotateX(-Math.PI / 2);
      const wakeMat = this._trackTheme(new THREE.MeshBasicMaterial({
        color: '#E0F2FE', transparent: true, opacity: 0.45, depthWrite: false
      }));
      const wake = new THREE.Mesh(wakeGeo, wakeMat);
      wake.scale.set(0.85, 1, 1.45);
      wake.position.y = 0.012;
      wake.renderOrder = 3;
      boat.add(wake);

      const sc = opts.scale || 1.0;
      boat.scale.setScalar(sc);
      boat.position.set(opts.x, 0.06, opts.z);
      boat.rotation.y = opts.rotY || 0;
      g.add(boat);

      this.floatingBoats.push({
        group: boat,
        body,
        baseX: opts.x,
        baseY: 0.06,
        baseZ: opts.z,
        baseRotY: opts.rotY || 0,
        cruiseRx: opts.cruiseRx || 0,
        cruiseRz: opts.cruiseRz || 0,
        cruiseSpeed: opts.cruiseSpeed || 0,
        bobSpeed: opts.bobSpeed || 2.2,
        phase: opts.phase || 0
      });
    }

    /**
     * Imbarcazione preistorica 3D ('raft' = zattera in tronchi legati con vela in foglia/pelle,
     * 'canoe' = piroga scavata nel tronco con pagaia) animata sul fiume tropicale.
     */
    _buildPrehistoricBoat3D(g, opts) {
      const THREE = this.THREE;
      const boat = new THREE.Group();
      const body = new THREE.Group();
      boat.add(body);

      const barkMat = this._trackTheme(new THREE.MeshStandardMaterial({ color: '#6B3A1E', roughness: 0.88 }));
      const woodInMat = this._trackTheme(new THREE.MeshStandardMaterial({ color: '#9A5B2F', roughness: 0.82 }));
      const ropeMat = this._trackTheme(new THREE.MeshStandardMaterial({ color: '#D6B88D', roughness: 0.90 }));

      if (opts.kind === 'raft') {
        // 5 tronchi affiancati legati con traversi e corde
        const logGeo = this._trackTheme(new THREE.CylinderGeometry(0.032, 0.034, 0.42, 7));
        logGeo.rotateX(Math.PI / 2);
        for (let i = -2; i <= 2; i++) {
          const log = new THREE.Mesh(logGeo, i % 2 === 0 ? barkMat : woodInMat);
          log.position.set(i * 0.062, 0.045, (hash2(i, opts.x) - 0.5) * 0.03);
          body.add(log);
        }
        const crossGeo = this._trackTheme(new THREE.CylinderGeometry(0.018, 0.018, 0.34, 6));
        crossGeo.rotateZ(Math.PI / 2);
        for (const cz of [-0.12, 0.12]) {
          const cr = new THREE.Mesh(crossGeo, ropeMat);
          cr.position.set(0, 0.072, cz);
          body.add(cr);
        }

        // Albero in ramo grezzo + vela in foglia di palma o pelle conciata
        const mast = new THREE.Mesh(this._trackTheme(new THREE.CylinderGeometry(0.012, 0.016, 0.40, 6)), barkMat);
        mast.position.set(0, 0.25, 0.02);
        mast.rotation.z = 0.06;
        const yard = new THREE.Mesh(this._trackTheme(new THREE.CylinderGeometry(0.009, 0.010, 0.28, 6)), barkMat);
        yard.rotation.z = Math.PI / 2;
        yard.position.set(0.01, 0.36, 0.02);
        body.add(mast, yard);

        const sailMat = this._trackTheme(new THREE.MeshStandardMaterial({
          color: opts.sailHex || '#16A34A', roughness: 0.72, side: THREE.DoubleSide
        }));
        const sailShape = new THREE.Shape();
        sailShape.moveTo(-0.13, 0.22);
        sailShape.lineTo( 0.13, 0.22);
        sailShape.quadraticCurveTo(0.11, 0.08, 0.09, -0.02);
        sailShape.lineTo(-0.09, -0.02);
        sailShape.quadraticCurveTo(-0.11, 0.08, -0.13, 0.22);
        const sailMesh = new THREE.Mesh(this._trackTheme(new THREE.ShapeGeometry(sailShape, 5)), sailMat);
        sailMesh.position.set(0.01, 0.14, 0.032);
        sailMesh.rotation.x = 0.14;
        body.add(sailMesh);

        // Pennacchio tribale rosso in cima
        const pennant = new THREE.Mesh(
          this._trackTheme(new THREE.BoxGeometry(0.07, 0.028, 0.008)),
          this._trackTheme(new THREE.MeshStandardMaterial({ color: '#EA580C', roughness: 0.6 }))
        );
        pennant.position.set(0.04, 0.44, 0.02);
        body.add(pennant);
      } else {
        // Piroga / canoa scavata nel tronco con prua affusolata e pagaia
        const hullShape = new THREE.Shape();
        hullShape.moveTo(0.0,   0.29);
        hullShape.quadraticCurveTo( 0.10,  0.14,  0.09, -0.16);
        hullShape.quadraticCurveTo( 0.06, -0.25,  0.0,  -0.29);
        hullShape.quadraticCurveTo(-0.06, -0.25, -0.09, -0.16);
        hullShape.quadraticCurveTo(-0.10,  0.14,  0.0,   0.29);
        hullShape.closePath();

        const hullGeo = this._trackTheme(new THREE.ExtrudeGeometry(hullShape, {
          depth: 0.065, bevelEnabled: true, bevelSegments: 2, bevelSize: 0.015, bevelThickness: 0.015
        }));
        hullGeo.rotateX(Math.PI / 2);
        const hull = new THREE.Mesh(hullGeo, barkMat);
        hull.position.y = 0.082;
        body.add(hull);

        const cavityGeo = this._trackTheme(new THREE.ExtrudeGeometry(hullShape, { depth: 0.014, bevelEnabled: false }));
        cavityGeo.rotateX(Math.PI / 2);
        const cavity = new THREE.Mesh(cavityGeo, woodInMat);
        cavity.scale.set(0.76, 1, 0.80);
        cavity.position.y = 0.094;
        body.add(cavity);

        // Panca + pagaia primitiva appoggiata di traverso
        const bench = new THREE.Mesh(this._trackTheme(new THREE.BoxGeometry(0.14, 0.016, 0.05)), ropeMat);
        bench.position.set(0, 0.098, 0);
        const paddleShaft = new THREE.Mesh(this._trackTheme(new THREE.CylinderGeometry(0.007, 0.007, 0.34, 6)), ropeMat);
        paddleShaft.rotation.z = Math.PI / 2;
        paddleShaft.rotation.y = 0.45;
        paddleShaft.position.set(0.02, 0.112, 0.03);
        const paddleBlade = new THREE.Mesh(this._trackTheme(new THREE.BoxGeometry(0.075, 0.008, 0.042)), woodInMat);
        paddleBlade.rotation.y = 0.45;
        paddleBlade.position.set(0.16, 0.112, -0.04);
        body.add(bench, paddleShaft, paddleBlade);
      }

      const wakeGeo = this._trackTheme(new THREE.RingGeometry(0.16, 0.24, 20));
      wakeGeo.rotateX(-Math.PI / 2);
      const wakeMat = this._trackTheme(new THREE.MeshBasicMaterial({
        color: '#CFFAFE', transparent: true, opacity: 0.42, depthWrite: false
      }));
      const wake = new THREE.Mesh(wakeGeo, wakeMat);
      wake.scale.set(0.88, 1, 1.40);
      wake.position.y = 0.012;
      wake.renderOrder = 3;
      boat.add(wake);

      boat.scale.setScalar(opts.scale || 1.0);
      boat.position.set(opts.x, 0.06, opts.z);
      boat.rotation.y = opts.rotY || 0;
      g.add(boat);

      this.floatingBoats.push({
        group: boat, body,
        baseX: opts.x, baseY: 0.06, baseZ: opts.z, baseRotY: opts.rotY || 0,
        cruiseRx: opts.cruiseRx || 0, cruiseRz: opts.cruiseRz || 0, cruiseSpeed: opts.cruiseSpeed || 0,
        bobSpeed: opts.bobSpeed || 2.1, phase: opts.phase || 0
      });
    }

    /**
     * Barca fantasma / gondola di Caronte 3D per la Valle Stregata:
     * - 'gondola': scialuppa gotica in ebano con prua ricurva e lanterna spettrale accesa
     * - 'phantom_sail': barca fantasma con vela strappata traslucida luminescente
     */
    _buildGhostBoat3D(g, opts) {
      const THREE = this.THREE;
      const boat = new THREE.Group();
      const body = new THREE.Group();
      boat.add(body);

      const darkWood = this._trackTheme(new THREE.MeshStandardMaterial({ color: '#1E1B4B', roughness: 0.78, metalness: 0.12 }));
      const trimMat = this._trackTheme(new THREE.MeshStandardMaterial({ color: '#475569', roughness: 0.65, metalness: 0.25 }));
      const glowHex = opts.glowHex || '#4ADE80';
      const glowMat = this._trackTheme(new THREE.MeshStandardMaterial({
        color: '#F0FDF4', emissive: glowHex, emissiveIntensity: 1.5, roughness: 0.15
      }));

      // Scafo gotico affusolato
      const hullShape = new THREE.Shape();
      hullShape.moveTo(0.0,   0.30);
      hullShape.quadraticCurveTo( 0.12,  0.14,  0.10, -0.18);
      hullShape.quadraticCurveTo( 0.06, -0.26,  0.0,  -0.28);
      hullShape.quadraticCurveTo(-0.06, -0.26, -0.10, -0.18);
      hullShape.quadraticCurveTo(-0.12,  0.14,  0.0,   0.30);
      hullShape.closePath();

      const hullGeo = this._trackTheme(new THREE.ExtrudeGeometry(hullShape, {
        depth: 0.068, bevelEnabled: true, bevelSegments: 2, bevelSize: 0.015, bevelThickness: 0.015
      }));
      hullGeo.rotateX(Math.PI / 2);
      const hull = new THREE.Mesh(hullGeo, darkWood);
      hull.position.y = 0.084;
      body.add(hull);

      // Prua gotica alta ricurva
      const prowCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, 0.08, 0.26),
        new THREE.Vector3(0, 0.18, 0.33),
        new THREE.Vector3(0, 0.24, 0.29)
      ]);
      const prow = new THREE.Mesh(this._trackTheme(new THREE.TubeGeometry(prowCurve, 8, 0.016, 6, false)), trimMat);
      body.add(prow);

      // Lanterna spettrale appesa alla prua
      const bowLantern = new THREE.Mesh(this._trackTheme(new THREE.SphereGeometry(0.032, 8, 8)), glowMat);
      bowLantern.position.set(0, 0.21, 0.30);
      body.add(bowLantern);

      if (opts.kind === 'phantom_sail') {
        const mast = new THREE.Mesh(this._trackTheme(new THREE.CylinderGeometry(0.010, 0.014, 0.44, 6)), trimMat);
        mast.position.set(0, 0.29, 0.02);
        mast.rotation.z = -0.06;
        body.add(mast);

        // Vela spettrale traslucida e frastagliata
        const sailMat = this._trackTheme(new THREE.MeshStandardMaterial({
          color: '#E0E7FF',
          emissive: glowHex,
          emissiveIntensity: 0.72,
          transparent: true,
          opacity: 0.72,
          roughness: 0.35,
          side: THREE.DoubleSide
        }));
        const sShape = new THREE.Shape();
        sShape.moveTo(0, 0.02);
        sShape.lineTo(-0.07, 0.05);
        sShape.lineTo(-0.14, 0.00);
        sShape.lineTo(-0.22, 0.04);
        sShape.quadraticCurveTo(-0.10, 0.20, 0, 0.35);
        sShape.closePath();
        const sGeo = this._trackTheme(new THREE.ShapeGeometry(sShape, 5));
        sGeo.rotateY(Math.PI / 2);
        const sail = new THREE.Mesh(sGeo, sailMat);
        sail.position.set(0.01, 0.15, 0.02);
        sail.rotation.y = 0.14;
        body.add(sail);
      } else {
        // Panche + remi spettrali
        const benchGeo = this._trackTheme(new THREE.BoxGeometry(0.16, 0.016, 0.05));
        const b1 = new THREE.Mesh(benchGeo, trimMat); b1.position.set(0, 0.098,  0.03);
        const b2 = new THREE.Mesh(benchGeo, trimMat); b2.position.set(0, 0.098, -0.10);
        body.add(b1, b2);

        const oarGeo = this._trackTheme(new THREE.CylinderGeometry(0.006, 0.006, 0.28, 6));
        oarGeo.rotateZ(Math.PI / 2);
        for (const side of [-1, 1]) {
          const oar = new THREE.Mesh(oarGeo, trimMat);
          oar.position.set(side * 0.10, 0.105, -0.02);
          oar.rotation.set(0, side * -0.40, side * -0.16);
          body.add(oar);
        }
      }

      // Scia luminescente sull'acqua scura
      const wakeGeo = this._trackTheme(new THREE.RingGeometry(0.16, 0.25, 20));
      wakeGeo.rotateX(-Math.PI / 2);
      const wakeMat = this._trackTheme(new THREE.MeshBasicMaterial({
        color: glowHex, transparent: true, opacity: 0.34, depthWrite: false
      }));
      const wake = new THREE.Mesh(wakeGeo, wakeMat);
      wake.scale.set(0.85, 1, 1.48);
      wake.position.y = 0.012;
      wake.renderOrder = 3;
      boat.add(wake);

      boat.scale.setScalar(opts.scale || 1.0);
      boat.position.set(opts.x, 0.06, opts.z);
      boat.rotation.y = opts.rotY || 0;
      g.add(boat);

      this.floatingBoats.push({
        group: boat, body,
        baseX: opts.x, baseY: 0.06, baseZ: opts.z, baseRotY: opts.rotY || 0,
        cruiseRx: opts.cruiseRx || 0, cruiseRz: opts.cruiseRz || 0, cruiseSpeed: opts.cruiseSpeed || 0,
        bobSpeed: opts.bobSpeed || 1.8, phase: opts.phase || 0
      });
    }

    /**
     * Sassi arrotondati levigati dall'acqua e ciuffi di canneti (tife) lungo entrambe le
     * sponde del fiume nella mappa Città, renderizzati tramite InstancedMesh (3 draw call).
     */
    _buildRiverbankDetails3D(g, style = 'city') {
      const THREE = this.THREE;
      const dummy = new THREE.Object3D();
      const tmpCol = new THREE.Color();

      const isVolc = style === 'volcano';
      const isHaunted = style === 'haunted';

      const quadBez = (p0, p1, p2, t) => {
        const u = 1 - t;
        return {
          x: u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0],
          z: -(u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1])
        };
      };

      const southSegs = [
        [[9.1, -1.1], [5.6, -0.7], [2.2, -1.7]],
        [[2.2, -1.7], [-1.8, -2.2], [-4.5, -0.9]],
        [[-4.5, -0.9], [-7.2, -0.2], [-9.1, -1.2]]
      ];
      const northSegs = [
        [[-9.1, 0.2], [-4.8, -0.2], [-1.8, 0.2]],
        [[-1.8, 0.2], [2.4, 0.1], [7.8, -0.7]]
      ];

      // Zone di rispetto specifiche per ciascuno scenario (zero sovrapposizioni!)
      const clearZones = isVolc ? [
        [-0.35,  1.60, 0.78], // Pontile primitivo sud
        [ 3.25,  0.35, 0.78], // Pontile primitivo nord
        [ 1.60,  0.80, 0.95], // Plesiosauro in laguna
        [-2.15, -0.35, 1.05], // Brachiosauro verde
        [ 5.67,  0.15, 1.15], // Ponte interno
        [ 6.97, -0.65, 1.15]  // Ponte esterno
      ] : isHaunted ? [
        [ 0.55,  1.60, 0.78], // Molo spettrale sud
        [ 3.25,  0.35, 0.78], // Molo spettrale nord
        [-2.15, -0.35, 1.05], // Fontana spettrale
        [ 5.67,  0.15, 1.15], // Ponte interno
        [ 6.97, -0.65, 1.15]  // Ponte esterno
      ] : [
        [-4.10,  0.54, 1.35], // Diga
        [-3.55,  0.56, 0.85], // Bacino diga
        [ 0.55,  1.60, 0.72], // Pontile sud
        [ 3.25,  0.35, 0.72], // Pontile nord
        [-1.75, -0.18, 1.15], // Downtown
        [ 5.67,  0.15, 1.15], // Ponte interno
        [ 6.97, -0.65, 1.15]  // Ponte esterno
      ];

      const isBankFree = (x, z) => {
        if (x < -7.5 || x > 4.65) return false;
        for (let i = 0; i < clearZones.length; i++) {
          const [cx, cz, cr] = clearZones[i];
          if (Math.hypot(x - cx, z - cz) < cr) return false;
        }
        for (let i = 0; i < this.roadSamples.length; i++) {
          if (Math.hypot(x - this.roadSamples[i].x, z - this.roadSamples[i].z) < 0.72) return false;
        }
        return true;
      };

      const stoneItems = [];
      const reedItems = [];

      const sampleBank = (segs, isSouth, seedOffset) => {
        for (let s = 0; s < segs.length; s++) {
          const [p0, p1, p2] = segs[s];
          const steps = 14;
          for (let i = 1; i < steps; i++) {
            const pt = quadBez(p0, p1, p2, i / steps);
            if (!isBankFree(pt.x, pt.z)) continue;
            const h = hash2(pt.x * 2.3 + seedOffset, pt.z * 3.1);
            const bankDir = isSouth ? 1 : -1;

            if (h > 0.28) {
              const count = h > 0.70 ? 3 : 2;
              for (let k = 0; k < count; k++) {
                const ox = (hash2(i + k * 7, s + seedOffset) - 0.5) * 0.28;
                const oz = (hash2(k * 5, i + seedOffset) - 0.35) * 0.18 * bankDir;
                const baseScale = isVolc ? 1.18 : 1.0;
                const sc = (k === 0 ? (0.095 + hash2(i, k + 2) * 0.085) : (0.055 + hash2(k, i + 4) * 0.055)) * baseScale;
                stoneItems.push({
                  x: pt.x + ox,
                  y: 0.115 + sc * 0.28,
                  z: pt.z + oz,
                  sx: sc * (1.15 + hash2(i, k) * 0.35),
                  sy: sc * (0.58 + hash2(k, i) * 0.25),
                  sz: sc * (0.95 + hash2(i + 3, k) * 0.35),
                  ry: hash2(i + 9, k) * Math.PI * 2,
                  colIdx: Math.floor(hash2(i * 3, k + seedOffset) * 4)
                });
              }
            }

            if (h < 0.40 || (h > 0.66 && h < 0.82)) {
              for (let r = 0; r < 3; r++) {
                const rx = pt.x + (hash2(r + 11, i + seedOffset) - 0.5) * 0.20;
                const rz = pt.z + bankDir * (0.05 + hash2(i, r + 15) * 0.14);
                reedItems.push({
                  x: rx,
                  z: rz,
                  h: (isVolc ? 0.24 : 0.20) + hash2(r, i + 2) * 0.15,
                  tiltX: (hash2(i, r + 3) - 0.5) * (isHaunted ? 0.42 : 0.28),
                  tiltZ: (hash2(r + 5, i) - 0.5) * (isHaunted ? 0.42 : 0.28),
                  hasHead: r < 2,
                  glowAlt: (i + r) % 2 === 0
                });
              }
            }
          }
        }
      };

      sampleBank(southSegs, true, isVolc ? 3.1 : (isHaunted ? 5.7 : 1.3));
      sampleBank(northSegs, false, isVolc ? 9.4 : (isHaunted ? 11.2 : 7.9));

      // 1) Sassi arrotondati (basalto preistorico / ardesia spettrale / ciottoli chiari)
      if (stoneItems.length > 0) {
        const stoneGeo = this._trackTheme(new THREE.SphereGeometry(1, 10, 8));
        const pos = stoneGeo.attributes.position;
        for (let i = 0; i < pos.count; i++) {
          const px = pos.getX(i), py = pos.getY(i), pz = pos.getZ(i);
          const n = 1 + Math.sin(px * 3.2 + py * 2.1) * 0.12 + Math.cos(pz * 3.0) * 0.10;
          pos.setXYZ(i, px * n, py * n, pz * n);
        }
        stoneGeo.computeVertexNormals();

        const stoneMat = this._trackTheme(new THREE.MeshStandardMaterial({
          color: '#FFFFFF', roughness: isVolc ? 0.84 : 0.72, metalness: 0.06
        }));
        const stonesMesh = this._trackTheme(new THREE.InstancedMesh(stoneGeo, stoneMat, stoneItems.length));
        const stoneCols = isVolc
          ? ['#44403C', '#57534E', '#3F2E21', '#292524']
          : isHaunted
            ? ['#1E293B', '#334155', '#312E81', '#475569']
            : ['#94A3B8', '#64748B', '#A8A29E', '#78716C'];

        stoneItems.forEach((st, i) => {
          dummy.position.set(st.x, st.y, st.z);
          dummy.rotation.set(0, st.ry, 0);
          dummy.scale.set(st.sx, st.sy, st.sz);
          dummy.updateMatrix();
          stonesMesh.setMatrixAt(i, dummy.matrix);
          tmpCol.set(stoneCols[st.colIdx % stoneCols.length]);
          stonesMesh.setColorAt(i, tmpCol);
        });
        stonesMesh.instanceMatrix.needsUpdate = true;
        if (stonesMesh.instanceColor) stonesMesh.instanceColor.needsUpdate = true;
        g.add(stonesMesh);
      }

      // 2) Vegetazione fluviale tematica (canneti giungla / spore luminescenti / tife)
      if (reedItems.length > 0) {
        const stalkGeo = this._trackTheme(new THREE.CylinderGeometry(0.008, 0.014, 1.0, 5));
        stalkGeo.translate(0, 0.5, 0);
        const stalkMat = this._trackTheme(new THREE.MeshStandardMaterial({
          color: isVolc ? '#3F6212' : (isHaunted ? '#1E293B' : '#15803D'),
          roughness: 0.82
        }));
        const stalks = this._trackTheme(new THREE.InstancedMesh(stalkGeo, stalkMat, reedItems.length));

        const headItems = reedItems.filter(r => r.hasHead);
        const headGeo = isHaunted
          ? this._trackTheme(new THREE.SphereGeometry(0.026, 7, 6))
          : this._trackTheme(new THREE.CapsuleGeometry(0.018, 0.055, 4, 6));
        const headMat = isHaunted
          ? this._trackTheme(new THREE.MeshStandardMaterial({
              color: '#F5D0FE', emissive: '#D946EF', emissiveIntensity: 1.25, roughness: 0.25
            }))
          : this._trackTheme(new THREE.MeshStandardMaterial({
              color: isVolc ? '#D97706' : '#78350F', roughness: 0.86
            }));
        const heads = headItems.length
          ? this._trackTheme(new THREE.InstancedMesh(headGeo, headMat, headItems.length))
          : null;

        let hIdx = 0;
        reedItems.forEach((rd, i) => {
          dummy.position.set(rd.x, 0.13, rd.z);
          dummy.rotation.set(rd.tiltX, 0, rd.tiltZ);
          dummy.scale.set(1, rd.h, 1);
          dummy.updateMatrix();
          stalks.setMatrixAt(i, dummy.matrix);

          if (rd.hasHead && heads) {
            const topY = 0.13 + rd.h * 0.84;
            dummy.position.set(
              rd.x + Math.sin(rd.tiltZ) * -rd.h * 0.78,
              topY,
              rd.z + Math.sin(rd.tiltX) * rd.h * 0.78
            );
            dummy.rotation.set(rd.tiltX, 0, rd.tiltZ);
            dummy.scale.setScalar(1);
            dummy.updateMatrix();
            heads.setMatrixAt(hIdx, dummy.matrix);
            if (isHaunted) {
              tmpCol.set(rd.glowAlt ? '#E879F9' : '#4ADE80');
              heads.setColorAt(hIdx, tmpCol);
            }
            hIdx++;
          }
        });
        stalks.instanceMatrix.needsUpdate = true;
        g.add(stalks);
        if (heads) {
          heads.instanceMatrix.needsUpdate = true;
          if (heads.instanceColor) heads.instanceColor.needsUpdate = true;
          g.add(heads);
        }
      }
    }

    _buildHouse3D(g, x, z, rotY, wallHex, roofHex, scale = 1.0) {
      const THREE = this.THREE;
      const h = new THREE.Group();

      const stoneMat = this._trackTheme(new THREE.MeshStandardMaterial({ color: '#64748B', roughness: 0.85 }));
      const wallMat = this._trackTheme(new THREE.MeshStandardMaterial({ color: wallHex, roughness: 0.62 }));
      const roofMat = this._trackTheme(new THREE.MeshStandardMaterial({ color: roofHex, roughness: 0.52 }));
      const doorMat = this._trackTheme(new THREE.MeshStandardMaterial({ color: '#78350F', roughness: 0.7 }));
      const winMat = this._trackTheme(new THREE.MeshStandardMaterial({ color: '#FEF08A', emissive: '#FDE047', emissiveIntensity: 0.45, roughness: 0.2 }));
      const hedgeMat = this._trackTheme(new THREE.MeshStandardMaterial({ color: '#15803D', roughness: 0.88 }));

      // Fondazione in pietra
      const found = new THREE.Mesh(this._trackTheme(new THREE.BoxGeometry(0.68, 0.08, 0.58)), stoneMat);
      found.position.y = 0.04;

      // Corpo principale casa
      const body = new THREE.Mesh(this._trackTheme(new THREE.BoxGeometry(0.62, 0.38, 0.52)), wallMat);
      body.position.y = 0.27;

      // Tetto a due falde con sporgenza (ExtrudeGeometry)
      const roofShape = new THREE.Shape();
      roofShape.moveTo(-0.38, 0);
      roofShape.lineTo(0.38, 0);
      roofShape.lineTo(0, 0.30);
      roofShape.closePath();
      const roofGeo = this._trackTheme(new THREE.ExtrudeGeometry(roofShape, { depth: 0.60, bevelEnabled: false }));
      roofGeo.translate(0, 0, -0.30);
      const roof = new THREE.Mesh(roofGeo, roofMat);
      roof.position.y = 0.45;

      // Comignolo
      const chim = new THREE.Mesh(this._trackTheme(new THREE.BoxGeometry(0.09, 0.26, 0.09)), stoneMat);
      chim.position.set(0.18, 0.58, -0.10);

      // Porta d'ingresso + pensilina
      const door = new THREE.Mesh(this._trackTheme(new THREE.BoxGeometry(0.13, 0.22, 0.03)), doorMat);
      door.position.set(0, 0.19, 0.265);
      const porch = new THREE.Mesh(this._trackTheme(new THREE.BoxGeometry(0.22, 0.03, 0.10)), roofMat);
      porch.position.set(0, 0.32, 0.30);

      // Finestre illuminate (fronte e lati)
      const winGeo = this._trackTheme(new THREE.BoxGeometry(0.11, 0.11, 0.025));
      for (const wx of [-0.18, 0.18]) {
        const wf = new THREE.Mesh(winGeo, winMat);
        wf.position.set(wx, 0.28, 0.265);
        h.add(wf);
      }
      const winSideGeo = this._trackTheme(new THREE.BoxGeometry(0.025, 0.11, 0.11));
      for (const sx of [-0.315, 0.315]) {
        const ws = new THREE.Mesh(winSideGeo, winMat);
        ws.position.set(sx, 0.28, 0);
        h.add(ws);
      }

      // Siepi del giardino
      const hedgeGeo = this._trackTheme(new THREE.BoxGeometry(0.22, 0.09, 0.08));
      const hL = new THREE.Mesh(hedgeGeo, hedgeMat); hL.position.set(-0.22, 0.045, 0.34);
      const hR = new THREE.Mesh(hedgeGeo, hedgeMat); hR.position.set( 0.22, 0.045, 0.34);

      h.add(found, body, roof, chim, door, porch, hL, hR);
      h.scale.setScalar(scale);
      h.position.set(x, 0.18, z);
      h.rotation.y = rotY;
      g.add(h);
    }

    _buildBrachiosaurus3D(g, x, z, rotY, bodyHex, bellyHex, scale = 1.0) {
      const THREE = this.THREE;
      const d = new THREE.Group();
      const mat = this._trackTheme(new THREE.MeshStandardMaterial({ color: bodyHex, roughness: 0.58, flatShading: true }));
      const bellyMat = this._trackTheme(new THREE.MeshStandardMaterial({ color: bellyHex, roughness: 0.65, flatShading: true }));
      const eyeMat = this._trackTheme(new THREE.MeshBasicMaterial({ color: '#0F172A' }));

      // Torso arrotondato + ventre
      const torso = new THREE.Mesh(this._trackTheme(new THREE.CapsuleGeometry(0.24, 0.52, 6, 10)), mat);
      torso.rotation.x = Math.PI / 2 - 0.14;
      torso.position.set(0, 0.48, 0);

      const belly = new THREE.Mesh(this._trackTheme(new THREE.SphereGeometry(0.21, 10, 8)), bellyMat);
      belly.scale.set(0.9, 0.85, 1.35);
      belly.position.set(0, 0.40, 0);

      // 4 zampe robuste con piede allargato
      const legGeo = this._trackTheme(new THREE.CylinderGeometry(0.065, 0.085, 0.42, 8));
      const footGeo = this._trackTheme(new THREE.CylinderGeometry(0.095, 0.105, 0.06, 8));
      for (const [lx, lz, hMul] of [[-0.14, 0.22, 1.08], [0.14, 0.22, 1.08], [-0.14, -0.20, 0.94], [0.14, -0.20, 0.94]]) {
        const leg = new THREE.Mesh(legGeo, mat);
        leg.scale.y = hMul;
        leg.position.set(lx, 0.21 * hMul, lz);
        const foot = new THREE.Mesh(footGeo, bellyMat);
        foot.position.set(lx, 0.03, lz);
        d.add(leg, foot);
      }

      // Collo curvo sinuoso ad S tramite TubeGeometry
      const neckCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, 0.54, 0.28),
        new THREE.Vector3(0, 0.88, 0.44),
        new THREE.Vector3(0, 1.24, 0.52),
        new THREE.Vector3(0, 1.44, 0.62)
      ]);
      const neck = new THREE.Mesh(this._trackTheme(new THREE.TubeGeometry(neckCurve, 12, 0.095, 8, false)), mat);

      // Testa scolpita con cresta cefalica e occhi
      const head = new THREE.Mesh(this._trackTheme(new THREE.BoxGeometry(0.15, 0.13, 0.25)), mat);
      head.position.set(0, 1.44, 0.72);
      const crest = new THREE.Mesh(this._trackTheme(new THREE.SphereGeometry(0.075, 8, 6)), mat);
      crest.position.set(0, 1.51, 0.67);
      const eyeGeo = this._trackTheme(new THREE.SphereGeometry(0.022, 6, 6));
      const eL = new THREE.Mesh(eyeGeo, eyeMat); eL.position.set(-0.075, 1.46, 0.75);
      const eR = new THREE.Mesh(eyeGeo, eyeMat); eR.position.set( 0.075, 1.46, 0.75);

      // Coda curva affusolata
      const tailCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, 0.44, -0.28),
        new THREE.Vector3(0, 0.34, -0.60),
        new THREE.Vector3(0.06, 0.22, -0.92)
      ]);
      const tail = new THREE.Mesh(this._trackTheme(new THREE.TubeGeometry(tailCurve, 10, 0.075, 7, false)), mat);

      d.add(torso, belly, neck, head, crest, eL, eR, tail);
      d.scale.setScalar(scale);
      d.position.set(x, 0.18, z);
      d.rotation.y = rotY;
      g.add(d);
    }

    _buildStegosaurus3D(g, x, z, rotY, bodyHex, plateHex, scale = 1.0) {
      const THREE = this.THREE;
      const d = new THREE.Group();
      const mat = this._trackTheme(new THREE.MeshStandardMaterial({ color: bodyHex, roughness: 0.60, flatShading: true }));
      const plateMat = this._trackTheme(new THREE.MeshStandardMaterial({ color: plateHex, roughness: 0.45, flatShading: true }));
      const spikeMat = this._trackTheme(new THREE.MeshStandardMaterial({ color: '#FEF3C7', roughness: 0.4 }));
      const eyeMat = this._trackTheme(new THREE.MeshBasicMaterial({ color: '#0F172A' }));

      // Dorso arcuato robusto
      const body = new THREE.Mesh(this._trackTheme(new THREE.SphereGeometry(0.32, 12, 8)), mat);
      body.scale.set(0.85, 0.92, 1.55);
      body.position.set(0, 0.38, 0);

      // 4 zampe corte e forti
      const legGeo = this._trackTheme(new THREE.CylinderGeometry(0.06, 0.075, 0.30, 8));
      for (const [lx, lz] of [[-0.17, 0.22], [0.17, 0.22], [-0.17, -0.22], [0.17, -0.22]]) {
        const leg = new THREE.Mesh(legGeo, mat);
        leg.position.set(lx, 0.15, lz);
        d.add(leg);
      }

      // Collo corto + testa bassa
      const neck = new THREE.Mesh(this._trackTheme(new THREE.CylinderGeometry(0.065, 0.10, 0.28, 7)), mat);
      neck.position.set(0, 0.32, 0.50);
      neck.rotation.x = 1.25;
      const head = new THREE.Mesh(this._trackTheme(new THREE.BoxGeometry(0.12, 0.10, 0.22)), mat);
      head.position.set(0, 0.27, 0.66);
      const eyeGeo = this._trackTheme(new THREE.SphereGeometry(0.018, 6, 6));
      const eL = new THREE.Mesh(eyeGeo, eyeMat); eL.position.set(-0.06, 0.29, 0.70);
      const eR = new THREE.Mesh(eyeGeo, eyeMat); eR.position.set( 0.06, 0.29, 0.70);

      // Coda con 4 aculei (Thagomizer)
      const tail = new THREE.Mesh(this._trackTheme(new THREE.ConeGeometry(0.11, 0.62, 7)), mat);
      tail.rotation.x = -Math.PI / 2 + 0.18;
      tail.position.set(0, 0.30, -0.68);

      const spikeGeo = this._trackTheme(new THREE.ConeGeometry(0.025, 0.18, 5));
      for (const [sx, sz, rz] of [[-0.08, -0.78, 0.75], [0.08, -0.78, -0.75], [-0.07, -0.90, 0.85], [0.07, -0.90, -0.85]]) {
        const sp = new THREE.Mesh(spikeGeo, spikeMat);
        sp.position.set(sx, 0.30, sz);
        sp.rotation.z = rz;
        d.add(sp);
      }

      // Doppia fila di placche dorsali a rombo smussato
      const pShape = new THREE.Shape();
      pShape.moveTo(0, 0);
      pShape.lineTo(0.075, 0.09);
      pShape.lineTo(0, 0.22);
      pShape.lineTo(-0.075, 0.09);
      pShape.closePath();
      const plateGeo = this._trackTheme(new THREE.ExtrudeGeometry(pShape, { depth: 0.024, bevelEnabled: false }));
      plateGeo.rotateY(Math.PI / 2);

      const plateRows = [
        [-0.05, 0.36, 0.66, 0.75], [0.05, 0.22, 0.70, 0.95],
        [-0.05, 0.06, 0.72, 1.12], [0.05, -0.10, 0.70, 1.05],
        [-0.05, -0.26, 0.65, 0.85], [0.05, -0.42, 0.56, 0.68]
      ];
      for (const [px, pz, py, sc] of plateRows) {
        const pl = new THREE.Mesh(plateGeo, plateMat);
        pl.position.set(px, py - 0.10, pz);
        pl.scale.setScalar(sc);
        d.add(pl);
      }

      d.add(body, neck, head, eL, eR, tail);
      d.scale.setScalar(scale);
      d.position.set(x, 0.18, z);
      d.rotation.y = rotY;
      g.add(d);
    }

    _buildPlesiosaurus3D(g, x, z, rotY) {
      const THREE = this.THREE;
      const p = new THREE.Group();
      const mat = this._trackTheme(new THREE.MeshStandardMaterial({ color: '#EA580C', roughness: 0.32, metalness: 0.12 }));
      const eyeMat = this._trackTheme(new THREE.MeshBasicMaterial({ color: '#FEF08A' }));

      // Dorso che affiora dall'acqua
      const hump = new THREE.Mesh(this._trackTheme(new THREE.SphereGeometry(0.28, 12, 8)), mat);
      hump.scale.set(0.95, 0.65, 1.45);
      hump.position.set(0, 0.04, 0);

      // Lungo collo acquatico ad arco
      const neckCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, 0.08, 0.25),
        new THREE.Vector3(0, 0.44, 0.42),
        new THREE.Vector3(0, 0.66, 0.34),
        new THREE.Vector3(0, 0.72, 0.48)
      ]);
      const neck = new THREE.Mesh(this._trackTheme(new THREE.TubeGeometry(neckCurve, 12, 0.068, 8, false)), mat);

      const head = new THREE.Mesh(this._trackTheme(new THREE.BoxGeometry(0.13, 0.09, 0.22)), mat);
      head.position.set(0, 0.72, 0.57);
      const eyeGeo = this._trackTheme(new THREE.SphereGeometry(0.018, 6, 6));
      const eL = new THREE.Mesh(eyeGeo, eyeMat); eL.position.set(-0.065, 0.74, 0.60);
      const eR = new THREE.Mesh(eyeGeo, eyeMat); eR.position.set( 0.065, 0.74, 0.60);

      // 4 pinne laterali a pelo d'acqua
      const finGeo = this._trackTheme(new THREE.BoxGeometry(0.32, 0.03, 0.14));
      for (const [fx, fz, ry] of [[-0.28, 0.14, -0.35], [0.28, 0.14, 0.35], [-0.24, -0.18, 0.3], [0.24, -0.18, -0.3]]) {
        const fin = new THREE.Mesh(finGeo, mat);
        fin.position.set(fx, 0.03, fz);
        fin.rotation.y = ry;
        p.add(fin);
      }

      p.add(hump, neck, head, eL, eR);
      p.position.set(x, 0.05, z);
      p.rotation.y = rotY;
      g.add(p);

      // Cerchi d'acqua increspata attorno al plesiosauro
      const ringGeo = this._trackTheme(new THREE.RingGeometry(0.36, 0.46, 18));
      ringGeo.rotateX(-Math.PI / 2);
      const ringMat = this._trackTheme(new THREE.MeshBasicMaterial({ color: '#E0F2FE', transparent: true, opacity: 0.55, depthWrite: false }));
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.position.set(x, 0.072, z);
      g.add(ring);
      this.splashRings.push({ mesh: ring, phase: 0.2, baseScale: 1.15 });
    }

    _buildPalmTree3D(g, x, z, scale = 1.0, rotY = 0) {
      const THREE = this.THREE;
      const p = new THREE.Group();
      const trunkMat = this._trackTheme(new THREE.MeshStandardMaterial({ color: '#92400E', roughness: 0.88 }));
      const frondMat = this._trackTheme(new THREE.MeshStandardMaterial({ color: '#16A34A', roughness: 0.72, flatShading: true, side: THREE.DoubleSide }));
      const cocoMat = this._trackTheme(new THREE.MeshStandardMaterial({ color: '#451A03', roughness: 0.8 }));

      // Tronco curvo tropicale
      const trunkCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(0.08, 0.38, 0.04),
        new THREE.Vector3(0.18, 0.78, 0.08)
      ]);
      const trunk = new THREE.Mesh(this._trackTheme(new THREE.TubeGeometry(trunkCurve, 8, 0.052, 6, false)), trunkMat);
      p.add(trunk);

      // 6 fronde di palma arcuate
      const frondShape = new THREE.Shape();
      frondShape.moveTo(0, 0);
      frondShape.quadraticCurveTo(0.22, 0.08, 0.44, -0.02);
      frondShape.quadraticCurveTo(0.22, -0.06, 0, 0);
      const frondGeo = this._trackTheme(new THREE.ShapeGeometry(frondShape, 5));
      frondGeo.rotateX(Math.PI / 2);

      for (let i = 0; i < 6; i++) {
        const fr = new THREE.Mesh(frondGeo, frondMat);
        fr.position.set(0.18, 0.78, 0.08);
        fr.rotation.order = 'YXZ';
        fr.rotation.y = (i / 6) * Math.PI * 2;
        fr.rotation.z = -0.35;
        p.add(fr);
      }

      // Noci di cocco
      const cocoGeo = this._trackTheme(new THREE.SphereGeometry(0.036, 6, 6));
      for (const [cx, cz] of [[0.14, 0.06], [0.22, 0.06], [0.18, 0.12]]) {
        const coco = new THREE.Mesh(cocoGeo, cocoMat);
        coco.position.set(cx, 0.74, cz);
        p.add(coco);
      }

      p.scale.setScalar(scale);
      p.position.set(x, 0.18, z);
      p.rotation.y = rotY;
      g.add(p);
    }

    _buildDinoFossil3D(g, x, z, rotY) {
      const THREE = this.THREE;
      const f = new THREE.Group();
      const boneMat = this._trackTheme(new THREE.MeshStandardMaterial({ color: '#F5F5F4', roughness: 0.75 }));

      // Spina dorsale
      const spine = new THREE.Mesh(this._trackTheme(new THREE.CylinderGeometry(0.035, 0.025, 1.35, 8)), boneMat);
      spine.rotation.z = Math.PI / 2;
      spine.position.y = 0.06;
      f.add(spine);

      // 5 coppie di costole ad arco appoggiate sulla sabbia (senza bucare il terreno)
      const ribGeo = this._trackTheme(new THREE.TorusGeometry(0.16, 0.020, 6, 12, Math.PI));
      for (let i = 0; i < 5; i++) {
        const rib = new THREE.Mesh(ribGeo, boneMat);
        const sc = 1.0 - Math.abs(i - 2) * 0.14;
        rib.scale.set(sc, sc * 0.85, sc);
        rib.position.set(-0.34 + i * 0.17, 0.02, 0);
        rib.rotation.y = Math.PI / 2;
        f.add(rib);
      }

      // Teschio fossile
      const skull = new THREE.Mesh(this._trackTheme(new THREE.BoxGeometry(0.28, 0.16, 0.18)), boneMat);
      skull.position.set(0.76, 0.10, 0);
      f.add(skull);

      f.position.set(x, 0.19, z);
      f.rotation.y = rotY;
      g.add(f);
    }

    _buildGhost3D(g, x, y, z, rx, rz, speed, phase, scale = 1.0) {
      const THREE = this.THREE;
      const gh = new THREE.Group();

      // Mantello sinuoso tornito con orlo svasato (LatheGeometry)
      const ghostPts = [
        new THREE.Vector2(0.18, 0.00),
        new THREE.Vector2(0.14, 0.08),
        new THREE.Vector2(0.12, 0.22),
        new THREE.Vector2(0.13, 0.34),
        new THREE.Vector2(0.11, 0.43),
        new THREE.Vector2(0.05, 0.49),
        new THREE.Vector2(0.001, 0.51)
      ];
      const bodyGeo = this._trackTheme(new THREE.LatheGeometry(ghostPts, 16));
      const ghostMat = this._trackTheme(new THREE.MeshStandardMaterial({
        color: '#E0F2FE',
        emissive: '#38BDF8',
        emissiveIntensity: 0.55,
        roughness: 0.25,
        transparent: true,
        opacity: 0.86
      }));
      const body = new THREE.Mesh(bodyGeo, ghostMat);

      // Braccine spettrali protese
      const armGeo = this._trackTheme(new THREE.CapsuleGeometry(0.032, 0.10, 4, 6));
      const aL = new THREE.Mesh(armGeo, ghostMat);
      aL.position.set(-0.14, 0.28, 0.06); aL.rotation.set(0.9, 0, 0.45);
      const aR = new THREE.Mesh(armGeo, ghostMat);
      aR.position.set( 0.14, 0.28, 0.06); aR.rotation.set(0.9, 0, -0.45);

      // Occhi e bocca spettrali scuri
      const darkMat = this._trackTheme(new THREE.MeshBasicMaterial({ color: '#0F172A' }));
      const eyeGeo = this._trackTheme(new THREE.SphereGeometry(0.025, 6, 6));
      const eL = new THREE.Mesh(eyeGeo, darkMat); eL.position.set(-0.045, 0.38, 0.115);
      const eR = new THREE.Mesh(eyeGeo, darkMat); eR.position.set( 0.045, 0.38, 0.115);
      const mouth = new THREE.Mesh(this._trackTheme(new THREE.SphereGeometry(0.028, 6, 6)), darkMat);
      mouth.scale.set(0.8, 1.3, 0.6);
      mouth.position.set(0, 0.31, 0.12);

      gh.add(body, aL, aR, eL, eR, mouth);
      gh.scale.setScalar(scale);
      gh.position.set(x, y, z);
      g.add(gh);

      this.floatingGhosts.push({ group: gh, baseX: x, baseY: y, baseZ: z, rx, rz, speed, phase });
    }

    _buildPumpkin3D(g, x, z, scale = 1.0) {
      const THREE = this.THREE;
      const pk = new THREE.Group();
      const orgMat = this._trackTheme(new THREE.MeshStandardMaterial({
        color: '#F97316', emissive: '#EA580C', emissiveIntensity: 0.42, roughness: 0.45
      }));
      const glowMat = this._trackTheme(new THREE.MeshBasicMaterial({ color: '#FEF08A' }));
      const stemMat = this._trackTheme(new THREE.MeshStandardMaterial({ color: '#15803D', roughness: 0.8 }));

      // Corpo zucca a spicchi
      const segGeo = this._trackTheme(new THREE.SphereGeometry(0.11, 8, 8));
      for (let i = 0; i < 4; i++) {
        const seg = new THREE.Mesh(segGeo, orgMat);
        seg.scale.set(0.72, 0.82, 1.0);
        seg.rotation.y = (i / 4) * Math.PI;
        seg.position.y = 0.09;
        pk.add(seg);
      }
      const stem = new THREE.Mesh(this._trackTheme(new THREE.CylinderGeometry(0.015, 0.024, 0.06, 6)), stemMat);
      stem.position.y = 0.19;
      stem.rotation.z = 0.25;

      // Occhi e sorriso luminosi
      const triGeo = this._trackTheme(new THREE.ConeGeometry(0.022, 0.028, 3));
      const eL = new THREE.Mesh(triGeo, glowMat); eL.position.set(-0.04, 0.11, 0.105);
      const eR = new THREE.Mesh(triGeo, glowMat); eR.position.set( 0.04, 0.11, 0.105);
      const grin = new THREE.Mesh(this._trackTheme(new THREE.BoxGeometry(0.08, 0.022, 0.02)), glowMat);
      grin.position.set(0, 0.06, 0.105);

      pk.add(stem, eL, eR, grin);
      pk.scale.setScalar(scale);
      pk.position.set(x, 0.18, z);
      g.add(pk);
    }

    _buildCemetery3D(g, x, z, rotY = 0) {
      const THREE = this.THREE;
      const cem = new THREE.Group();

      const dirtMat = this._trackTheme(new THREE.MeshStandardMaterial({ color: '#1E293B', roughness: 0.92 }));
      const stoneMat = this._trackTheme(new THREE.MeshStandardMaterial({ color: '#94A3B8', roughness: 0.82, flatShading: true }));
      const darkStoneMat = this._trackTheme(new THREE.MeshStandardMaterial({ color: '#475569', roughness: 0.85 }));
      const ironMat = this._trackTheme(new THREE.MeshStandardMaterial({ color: '#0F172A', metalness: 0.65, roughness: 0.4 }));
      const lanternMat = this._trackTheme(new THREE.MeshStandardMaterial({
        color: '#4ADE80', emissive: '#22C55E', emissiveIntensity: 1.25
      }));

      // Terreno del cimitero
      const patch = new THREE.Mesh(this._trackTheme(new THREE.BoxGeometry(1.75, 0.03, 1.35)), dirtMat);
      patch.position.y = 0.015;
      cem.add(patch);

      // Recinzione in ferro battuto + pilastri d'ingresso in pietra
      const pillarGeo = this._trackTheme(new THREE.BoxGeometry(0.11, 0.36, 0.11));
      const fenceBarGeo = this._trackTheme(new THREE.BoxGeometry(0.025, 0.24, 0.025));
      for (const [px, pz] of [[-0.84, -0.64], [0.84, -0.64], [-0.84, 0.64], [0.84, 0.64], [-0.26, 0.64], [0.26, 0.64]]) {
        const pil = new THREE.Mesh(pillarGeo, darkStoneMat);
        pil.position.set(px, 0.18, pz);
        cem.add(pil);
      }
      // Sbarre posteriori e laterali
      for (let i = -3; i <= 3; i++) {
        const b = new THREE.Mesh(fenceBarGeo, ironMat);
        b.position.set(i * 0.22, 0.13, -0.64);
        cem.add(b);
      }
      for (const sx of [-0.84, 0.84]) {
        for (let j = -2; j <= 2; j++) {
          const b = new THREE.Mesh(fenceBarGeo, ironMat);
          b.position.set(sx, 0.13, j * 0.24);
          cem.add(b);
        }
      }
      const railBack = new THREE.Mesh(this._trackTheme(new THREE.BoxGeometry(1.68, 0.025, 0.025)), ironMat);
      railBack.position.set(0, 0.22, -0.64);
      cem.add(railBack);

      // Mausoleo / Cripta in pietra con frontone e lanterna spettrale verde
      const crypt = new THREE.Group();
      const cBody = new THREE.Mesh(this._trackTheme(new THREE.BoxGeometry(0.46, 0.36, 0.42)), darkStoneMat);
      cBody.position.y = 0.18;
      const cRoofShape = new THREE.Shape();
      cRoofShape.moveTo(-0.27, 0); cRoofShape.lineTo(0.27, 0); cRoofShape.lineTo(0, 0.18); cRoofShape.closePath();
      const cRoofGeo = this._trackTheme(new THREE.ExtrudeGeometry(cRoofShape, { depth: 0.48, bevelEnabled: false }));
      cRoofGeo.translate(0, 0, -0.24);
      const cRoof = new THREE.Mesh(cRoofGeo, stoneMat);
      cRoof.position.y = 0.36;
      const cDoor = new THREE.Mesh(this._trackTheme(new THREE.BoxGeometry(0.16, 0.24, 0.03)), ironMat);
      cDoor.position.set(0, 0.12, 0.21);
      const cLantern = new THREE.Mesh(this._trackTheme(new THREE.SphereGeometry(0.042, 8, 6)), lanternMat);
      cLantern.position.set(0, 0.30, 0.24);
      crypt.add(cBody, cRoof, cDoor, cLantern);
      crypt.position.set(-0.42, 0.02, -0.24);
      cem.add(crypt);

      // Lapidi inclinate scolpite + Croci Celtiche
      const tombShape = new THREE.Shape();
      tombShape.moveTo(-0.08, 0);
      tombShape.lineTo(0.08, 0);
      tombShape.lineTo(0.08, 0.16);
      tombShape.absarc(0, 0.16, 0.08, 0, Math.PI, false);
      tombShape.closePath();
      const tombGeo = this._trackTheme(new THREE.ExtrudeGeometry(tombShape, { depth: 0.045, bevelEnabled: false }));

      const tombSpots = [
        [0.14, -0.28, 0.12, -0.08],
        [0.44, -0.24, -0.18, 0.10],
        [0.06,  0.14, -0.08, 0.12],
        [0.36,  0.18, 0.14, -0.06],
        [0.62,  0.04, -0.10, -0.10],
        [-0.48, 0.26, 0.16, 0.08]
      ];
      for (const [tx, tz, ry, rz] of tombSpots) {
        const tb = new THREE.Mesh(tombGeo, stoneMat);
        tb.position.set(tx, 0.02, tz);
        tb.rotation.set(0, ry, rz);
        cem.add(tb);
      }

      // 2 Croci in pietra
      const crossV = this._trackTheme(new THREE.BoxGeometry(0.042, 0.30, 0.036));
      const crossH = this._trackTheme(new THREE.BoxGeometry(0.18, 0.042, 0.036));
      for (const [cx, cz, rz] of [[-0.14, 0.32, 0.08], [0.56, -0.34, -0.10]]) {
        const cr = new THREE.Group();
        const v = new THREE.Mesh(crossV, stoneMat); v.position.y = 0.15;
        const h = new THREE.Mesh(crossH, stoneMat); h.position.y = 0.22;
        cr.add(v, h);
        cr.position.set(cx, 0.02, cz);
        cr.rotation.z = rz;
        cem.add(cr);
      }

      cem.position.set(x, 0.18, z);
      cem.rotation.y = rotY;
      g.add(cem);
    }

    _buildHauntedManor3D(g, x, z, rotY = 0) {
      const THREE = this.THREE;
      const m = new THREE.Group();

      const wallMat = this._trackTheme(new THREE.MeshStandardMaterial({ color: '#1E293B', roughness: 0.72 }));
      const roofMat = this._trackTheme(new THREE.MeshStandardMaterial({ color: '#312E81', roughness: 0.55 }));
      const trimMat = this._trackTheme(new THREE.MeshStandardMaterial({ color: '#475569', roughness: 0.65 }));
      const winMat = this._trackTheme(new THREE.MeshStandardMaterial({
        color: '#FDE047', emissive: '#F97316', emissiveIntensity: 0.95
      }));

      // Corpo centrale vittoriano + ala laterale
      const mainBody = new THREE.Mesh(this._trackTheme(new THREE.BoxGeometry(0.96, 0.66, 0.64)), wallMat);
      mainBody.position.y = 0.33;

      const roofShape = new THREE.Shape();
      roofShape.moveTo(-0.54, 0); roofShape.lineTo(0.54, 0); roofShape.lineTo(0, 0.42); roofShape.closePath();
      const roofGeo = this._trackTheme(new THREE.ExtrudeGeometry(roofShape, { depth: 0.72, bevelEnabled: false }));
      roofGeo.translate(0, 0, -0.36);
      const mainRoof = new THREE.Mesh(roofGeo, roofMat);
      mainRoof.position.y = 0.65;

      // Torre d'angolo alta con tetto conico a punta ("witch-hat turret")
      const turret = new THREE.Mesh(this._trackTheme(new THREE.CylinderGeometry(0.18, 0.20, 1.05, 8)), wallMat);
      turret.position.set(-0.46, 0.525, 0.22);
      const spire = new THREE.Mesh(this._trackTheme(new THREE.ConeGeometry(0.24, 0.54, 8)), roofMat);
      spire.position.set(-0.46, 1.32, 0.22);

      // Veranda con colonne frontali
      const porchFloor = new THREE.Mesh(this._trackTheme(new THREE.BoxGeometry(0.68, 0.06, 0.22)), trimMat);
      porchFloor.position.set(0.08, 0.03, 0.40);
      const porchRoof = new THREE.Mesh(this._trackTheme(new THREE.BoxGeometry(0.72, 0.05, 0.24)), roofMat);
      porchRoof.position.set(0.08, 0.32, 0.40);
      const colGeo = this._trackTheme(new THREE.CylinderGeometry(0.018, 0.022, 0.28, 6));
      for (const cx of [-0.20, 0.08, 0.36]) {
        const col = new THREE.Mesh(colGeo, trimMat);
        col.position.set(cx, 0.17, 0.48);
        m.add(col);
      }

      // Finestre illuminate arancione/oro
      const winGeo = this._trackTheme(new THREE.BoxGeometry(0.11, 0.16, 0.03));
      for (const [wx, wy, wz] of [[-0.14, 0.46, 0.33], [0.16, 0.46, 0.33], [0.34, 0.20, 0.33], [-0.46, 0.82, 0.40]]) {
        const w = new THREE.Mesh(winGeo, winMat);
        w.position.set(wx, wy, wz);
        m.add(w);
      }

      m.add(mainBody, mainRoof, turret, spire, porchFloor, porchRoof);
      m.position.set(x, 0.18, z);
      m.rotation.y = rotY;
      g.add(m);
    }

    // ============================================================================
    // 6. SELETTORE SCENARIO 3D (CON ACQUA, LAVA E MODELLI POTENZIATI)
    // ============================================================================

    setMapTheme(mapId, force = false) {
      const id = normalizeMapId ? normalizeMapId(mapId) : (mapId || 'classic_city');
      if (this.themeGroup && this.currentMapId === id && !force) return;
      this.currentMapId = id;
      if (!this.scene || !this.THREE) return;

      if (this.themeGroup) {
        this.scene.remove(this.themeGroup);
        this.themeGroup = null;
      }
      for (const d of this._themeDisposables) {
        try { d.dispose?.(); } catch (_) {}
      }
      this._themeDisposables.length = 0;
      this.clouds.length = 0;
      this.windBlades.length = 0;
      this.animFluids.length = 0;
      this.animRivers.length = 0;
      this.splashRings.length = 0;
      this.risingFx.length = 0;
      this.floatingGhosts.length = 0;
      this.floatingBoats.length = 0;
      this.lavaMaterials.length = 0;
      this.lighthouseBeam = null;
      this.helipadBeacon = null;

      const THREE = this.THREE;
      const g = new THREE.Group();
      this.themeGroup = g;
      this.scene.add(g);

      try {
        if (id === 'dino_volcano') {
          this._applyDinoVolcanoTheme(g);
        } else if (id === 'haunted_hills') {
          this._applyHauntedHillsTheme(g);
        } else {
          this._applyClassicCityTheme(g);
        }
      } catch (err) {
        console.error('[LifeScene3D] Errore caricamento mappa:', id, err);
      }
    }

    _buildBaseIslandsAndRiver(g, cfg) {
      const THREE = this.THREE;

      const bedMat = this._trackTheme(new THREE.MeshStandardMaterial({ color: cfg.bankHex, roughness: 0.92 }));
      const bed = new THREE.Mesh(this._trackTheme(new THREE.BoxGeometry(18.4, 0.04, 14.0)), bedMat);
      bed.position.y = -0.02;
      g.add(bed);

      // Fiume PBR con increspature d'acqua animate e riflessi speculari morbidi
      const riverPBR = createRiverWaterTextures(
        THREE,
        cfg.waterHex,
        cfg.waterLightHex || '#7DD3FC',
        cfg.waterDeepHex || '#0369A1'
      );
      this._trackTheme(riverPBR.map);
      this._trackTheme(riverPBR.bumpMap);
      this.animRivers.push({ tex: riverPBR.map, speed: 0.14 });
      this.animRivers.push({ tex: riverPBR.bumpMap, speed: 0.14 });

      const waterMat = this._trackTheme(new THREE.MeshStandardMaterial({
        map: riverPBR.map,
        bumpMap: riverPBR.bumpMap,
        bumpScale: 0.032,
        roughness: 0.16,
        metalness: 0.24,
        emissive: cfg.waterEmissive || '#000000',
        emissiveIntensity: cfg.waterEmissiveIntensity || 0,
        envMapIntensity: 1.45
      }));
      const waterPlane = new THREE.Mesh(this._trackTheme(new THREE.BoxGeometry(18.3, 0.06, 13.9)), waterMat);
      waterPlane.position.y = 0.03;
      g.add(waterPlane);

      // Terreno PBR ricco e tattile (stesso stile texturizzato del vulcano!)
      const groundPBR = createBiomeGroundTextures(THREE, cfg.rockStyle || 'city');
      this._trackTheme(groundPBR.map);
      this._trackTheme(groundPBR.bumpMap);

      const grassMat = this._trackTheme(new THREE.MeshStandardMaterial({
        map: groundPBR.map,
        bumpMap: groundPBR.bumpMap,
        bumpScale: 0.036,
        roughness: 0.88,
        metalness: 0.02,
        envMapIntensity: 0.72
      }));
      const bankMat = this._trackTheme(new THREE.MeshStandardMaterial({
        color: cfg.bankHex, roughness: 0.88
      }));

      // Continente Sud
      const southShape = new THREE.Shape();
      southShape.moveTo(-9.1, -6.9);
      southShape.lineTo(9.1, -6.9);
      southShape.lineTo(9.1, -1.1);
      southShape.quadraticCurveTo(5.6, -0.7, 2.2, -1.7);
      southShape.quadraticCurveTo(-1.8, -2.2, -4.5, -0.9);
      southShape.quadraticCurveTo(-7.2, -0.2, -9.1, -1.2);
      southShape.closePath();

      const southGeo = this._trackTheme(new THREE.ExtrudeGeometry(southShape, { depth: 0.20, bevelEnabled: false }));
      southGeo.rotateX(-Math.PI / 2);
      const southMesh = new THREE.Mesh(southGeo, grassMat);
      southMesh.position.y = -0.02;
      g.add(southMesh);

      // Isola Centrale + Nord
      const northShape = new THREE.Shape();
      northShape.moveTo(-9.1, 0.2);
      northShape.quadraticCurveTo(-4.8, -0.2, -1.8, 0.2);
      northShape.quadraticCurveTo(2.4, 0.1, 7.8, -0.7);
      northShape.lineTo(9.1, 0.5);
      northShape.lineTo(9.1, 6.9);
      northShape.lineTo(-9.1, 6.9);
      northShape.closePath();

      const northGeo = this._trackTheme(new THREE.ExtrudeGeometry(northShape, { depth: 0.20, bevelEnabled: false }));
      northGeo.rotateX(-Math.PI / 2);
      const northMesh = new THREE.Mesh(northGeo, grassMat);
      northMesh.position.y = -0.02;
      g.add(northMesh);

      // Montagna / Vulcano organico high-res smooth-shaded sotto la Ruota 3D
      const mtnPal = cfg.wheelMtnPalette || { base: cfg.bankHex, mid: cfg.bankHex, top: cfg.grassHex };
      const wheelMtnCfg = {
        cx: WHEEL_POS.x,
        cz: WHEEL_POS.z,
        yBase: 0.16,
        height: 1.38,
        rTop: 1.48,
        rBot: 2.02,
        seed: cfg.wheelSeed || 2.7,
        palette: mtnPal,
        channels: cfg.wheelChannels || []
      };
      this.wheelMtnCfg = wheelMtnCfg;

      const rockTex = createMountainRockTextures(THREE, cfg.rockStyle || 'city');
      this._trackTheme(rockTex.map);
      this._trackTheme(rockTex.bumpMap);
      this._trackTheme(rockTex.roughnessMap);

      const wheelMtnGeo = this._trackTheme(buildOrganicWheelMountain(THREE, wheelMtnCfg));
      const wheelMtnMat = this._trackTheme(new THREE.MeshStandardMaterial({
        map: rockTex.map,
        bumpMap: rockTex.bumpMap,
        bumpScale: 0.085,
        roughnessMap: rockTex.roughnessMap,
        roughness: 0.92,
        metalness: 0.06,
        vertexColors: true,
        flatShading: false,
        envMapIntensity: 1.15
      }));
      const wheelMtn = new THREE.Mesh(wheelMtnGeo, wheelMtnMat);
      wheelMtn.position.set(WHEEL_POS.x, 0.16, WHEEL_POS.z);
      g.add(wheelMtn);

      // Massi rocciosi arrotondati ai piedi della montagna per raccordo naturale al suolo
      this._addOrganicFoothillBoulders(g, wheelMtnCfg, mtnPal.base, 14);

      // Archi strutturali SOTTO l'impalcato dei 2 ponti (apice Y = 0.54 < deck Y = 0.68: zero forature!)
      const bridgeMat = this._trackTheme(new THREE.MeshStandardMaterial({ color: cfg.bridgeHex, roughness: 0.62 }));
      const buildUnderArch = (cx, cz, span, yaw, maxH) => {
        const arch = new THREE.Mesh(this._trackTheme(new THREE.TorusGeometry(span * 0.5, 0.085, 6, 16, Math.PI)), bridgeMat);
        arch.scale.set(1.0, maxH / (span * 0.5), 1.35);
        arch.position.set(cx, 0.04, cz);
        arch.rotation.y = yaw + Math.PI / 2;
        g.add(arch);
      };
      buildUnderArch(6.97, -0.65, 1.45, -2.83, 0.48);
      buildUnderArch(5.67,  0.15, 1.35, -2.38, 0.46);
    }

    // --------------------------------------------------------------------------
    // MAPPA 1: VALLE VERDE & CITTÀ (classic_city)
    // --------------------------------------------------------------------------
    _applyClassicCityTheme(g) {
      const THREE = this.THREE;
      this.scene.background.set('#38BDF8');
      this.scene.fog.color.set('#7DD3FC');
      this.hemiLight.color.set('#FFFBEB');
      this.hemiLight.groundColor.set('#14532D');
      this.hemiLight.intensity = 0.72;
      this.keyLight.color.set('#FFFBEB');
      this.keyLight.intensity = 1.02;

      const cityStreams = [
        { deg: 96, wig: 4, halfDeg: 13, depth: 0.14, wTop: 0.34, wBot: 0.64, runout: 0.30, thickness: 0.065 }
      ];
      this._buildBaseIslandsAndRiver(g, {
        waterHex: '#0284C7', waterLightHex: '#7DD3FC', waterDeepHex: '#0369A1',
        grassHex: '#4ADE80',
        bankHex: '#92400E',
        bridgeHex: '#DC2626',
        rockStyle: 'city',
        wheelMtnPalette: {
          base: '#3F6212',
          mid: '#64748B',
          top: '#22C55E',
          rim: '#16A34A',
          channel: '#334155'
        },
        wheelChannels: cityStreams,
        wheelSeed: 1.5
      });

      // CASCATA ALPINA VOLUMETRICA PBR CHE SCORRE DALLA MONTAGNA SOTTO LA RUOTA
      const wheelWaterTex = createProWaterTextures(THREE, '#38BDF8', '#0284C7', '#F0F9FF');
      this._trackTheme(wheelWaterTex.map);
      this._trackTheme(wheelWaterTex.bumpMap);
      this._trackTheme(wheelWaterTex.roughnessMap);
      this._trackTheme(wheelWaterTex.shimmerMap);

      const wheelWaterMat = this._trackTheme(new THREE.MeshStandardMaterial({
        map: wheelWaterTex.map,
        bumpMap: wheelWaterTex.bumpMap,
        bumpScale: 0.045,
        roughnessMap: wheelWaterTex.roughnessMap,
        roughness: 1.0,
        metalness: 0.18,
        emissive: '#0EA5E9',
        emissiveIntensity: 0.18,
        transparent: true,
        side: THREE.DoubleSide,
        envMapIntensity: 1.65,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2
      }));
      const wheelWaterShimmerMat = this._trackTheme(new THREE.MeshBasicMaterial({
        map: wheelWaterTex.shimmerMap,
        transparent: true,
        opacity: 0.52,
        depthWrite: false,
        side: THREE.DoubleSide
      }));
      this.animFluids.push({ tex: wheelWaterTex.map, speed: 1.25 });
      this.animFluids.push({ tex: wheelWaterTex.bumpMap, speed: 1.25 });
      this.animFluids.push({ tex: wheelWaterTex.roughnessMap, speed: 1.25 });
      this.animFluids.push({ tex: wheelWaterTex.shimmerMap, speed: 1.85 });

      for (const cs of cityStreams) {
        const wGeo = this._trackTheme(buildVolumetricFluidStream(THREE, this.wheelMtnCfg, cs, 0.0));
        const wMesh = new THREE.Mesh(wGeo, wheelWaterMat);
        wMesh.renderOrder = 4;
        g.add(wMesh);

        const sGeo = this._trackTheme(buildVolumetricFluidStream(THREE, this.wheelMtnCfg, cs, 0.016));
        const sMesh = new THREE.Mesh(sGeo, wheelWaterShimmerMat);
        sMesh.renderOrder = 5;
        g.add(sMesh);

        const endAng = ((cs.deg - cs.wig) * Math.PI) / 180;
        const footProf = evalWheelMountainProfile(endAng, 1.0, this.wheelMtnCfg);
        const rPool = footProf.r + cs.runout + 0.08;
        const px = WHEEL_POS.x + Math.cos(endAng) * rPool;
        const pz = WHEEL_POS.z + Math.sin(endAng) * rPool;
        this._addSplashPoolAndMist(g, px, 0.19, pz, 0.50, '#0EA5E9', '#FFFFFF', '#E0F2FE', 7);
      }

      // Massicci montuosi road-aware con texture PBR roccia (stesso stile del vulcano!)
      const bgRockPBR = createMountainRockTextures(THREE, 'city');
      this._trackTheme(bgRockPBR.map); this._trackTheme(bgRockPBR.bumpMap); this._trackTheme(bgRockPBR.roughnessMap);
      const mtnMat = this._trackTheme(new THREE.MeshStandardMaterial({
        map: bgRockPBR.map,
        bumpMap: bgRockPBR.bumpMap,
        bumpScale: 0.08,
        roughnessMap: bgRockPBR.roughnessMap,
        roughness: 0.90,
        metalness: 0.05,
        vertexColors: true,
        flatShading: false
      }));
      const pal = { base: '#334155', mid: '#64748B', top: '#F8FAFC' };
      const m1 = new THREE.Mesh(this._trackTheme(createMountainMassifGeometry(THREE, [
        { x: -0.7, z: -0.1, r: 1.55, h: 2.35 }, { x: 0.6, z: 0.1, r: 1.35, h: 1.85 }
      ], 4.2, 2.2, 20, 14, 1.2, pal, -7.1, -6.1, this.roadSamples)), mtnMat);
      m1.position.set(-7.1, 0.17, -6.1);

      const m2 = new THREE.Mesh(this._trackTheme(createMountainMassifGeometry(THREE, [
        { x: -0.8, z: -0.1, r: 1.45, h: 2.25 }, { x: 0.7, z: -0.1, r: 1.35, h: 1.75 }
      ], 4.6, 2.0, 20, 14, 4.5, pal, 0.5, -6.2, this.roadSamples)), mtnMat);
      m2.position.set(0.5, 0.17, -6.2);
      g.add(m1, m2);

      // CASCATA ALPINA 3D CHE SCORRE DALLA MONTAGNA NORD-OVEST + BACINO CON SCHIUMA
      const flowTex = this._trackTheme(createFlowingWaterTexture(THREE, '#38BDF8', '#0284C7', '#F0F9FF'));
      const flowMat = this._trackTheme(new THREE.MeshStandardMaterial({
        map: flowTex,
        emissive: '#0EA5E9',
        emissiveIntensity: 0.22,
        roughness: 0.16,
        metalness: 0.18,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2
      }));
      this.animFluids.push({ tex: flowTex, speed: 1.35 });

      const mtnFallGeo = this._trackTheme(buildCurvedFluidRibbon(THREE, [
        new THREE.Vector3(-7.75, 2.05, -6.00),
        new THREE.Vector3(-7.65, 1.35, -5.55),
        new THREE.Vector3(-7.65, 0.62, -5.20),
        new THREE.Vector3(-7.80, 0.22, -4.85)
      ], 0.24, 0.52, 20));
      g.add(new THREE.Mesh(mtnFallGeo, flowMat));
      this._addSplashPoolAndMist(g, -7.85, 0.19, -4.65, 0.52, '#0EA5E9', '#FFFFFF', '#E0F2FE', 6);

      // DIGA IDROELETTRICA 3D ARCHITETTONICA (muro trapezoidale, 4 contrafforti, 3 paratoie e scivoli d'acqua)
      const damConcrete = this._trackTheme(new THREE.MeshStandardMaterial({ color: '#CBD5E1', roughness: 0.68, metalness: 0.06 }));
      const damTrim = this._trackTheme(new THREE.MeshStandardMaterial({ color: '#64748B', roughness: 0.62, metalness: 0.14 }));
      const damGateMat = this._trackTheme(new THREE.MeshStandardMaterial({ color: '#1E293B', roughness: 0.50, metalness: 0.38 }));
      const damRoadMat = this._trackTheme(new THREE.MeshStandardMaterial({ color: '#475569', roughness: 0.78 }));

      const damGrp = new THREE.Group();
      const damSpan = 1.44; // Attraversa il fiume da sponda nord a sponda sud ancorandosi nel terreno

      // Profilo trapezoidale del muro principale (faccia verticale a monte -X, scivolo inclinato a valle +X)
      const damProfile = new THREE.Shape();
      damProfile.moveTo(-0.22, 0.00);
      damProfile.lineTo( 0.34, 0.00);
      damProfile.lineTo( 0.12, 0.54);
      damProfile.lineTo(-0.22, 0.54);
      damProfile.closePath();

      const damWallGeo = this._trackTheme(new THREE.ExtrudeGeometry(damProfile, {
        depth: damSpan, bevelEnabled: false
      }));
      damWallGeo.translate(0, 0, -damSpan * 0.5);
      damGrp.add(new THREE.Mesh(damWallGeo, damConcrete));

      // Coronamento stradale superiore + parapetti laterali
      const crestRoad = new THREE.Mesh(this._trackTheme(new THREE.BoxGeometry(0.36, 0.045, damSpan + 0.16)), damRoadMat);
      crestRoad.position.set(-0.05, 0.56, 0);
      const parapetW = new THREE.Mesh(this._trackTheme(new THREE.BoxGeometry(0.04, 0.07, damSpan + 0.16)), damTrim);
      parapetW.position.set(-0.21, 0.60, 0);
      const parapetE = new THREE.Mesh(this._trackTheme(new THREE.BoxGeometry(0.04, 0.07, damSpan + 0.16)), damTrim);
      parapetE.position.set( 0.11, 0.60, 0);
      damGrp.add(crestRoad, parapetW, parapetE);

      // 2 Spalle di ancoraggio (testate in cemento armato) sulle rive nord e sud + cabina di controllo
      const abutGeo = this._trackTheme(new THREE.BoxGeometry(0.62, 0.60, 0.26));
      const abutN = new THREE.Mesh(abutGeo, damTrim); abutN.position.set(0.02, 0.30, -damSpan * 0.5 - 0.08);
      const abutS = new THREE.Mesh(abutGeo, damTrim); abutS.position.set(0.02, 0.30,  damSpan * 0.5 + 0.08);
      const ctrlHouse = new THREE.Mesh(this._trackTheme(new THREE.BoxGeometry(0.28, 0.18, 0.24)), damConcrete);
      ctrlHouse.position.set(-0.04, 0.67, -damSpan * 0.5 - 0.08);
      const ctrlRoof = new THREE.Mesh(this._trackTheme(new THREE.BoxGeometry(0.32, 0.04, 0.28)), damGateMat);
      ctrlRoof.position.set(-0.04, 0.77, -damSpan * 0.5 - 0.08);
      damGrp.add(abutN, abutS, ctrlHouse, ctrlRoof);

      // 4 Contrafforti inclinati (piers) che separano i 3 scarichi della diga
      const pierShape = new THREE.Shape();
      pierShape.moveTo(0.06, 0.00);
      pierShape.lineTo(0.42, 0.00);
      pierShape.lineTo(0.16, 0.54);
      pierShape.lineTo(0.06, 0.54);
      pierShape.closePath();
      const pierGeo = this._trackTheme(new THREE.ExtrudeGeometry(pierShape, { depth: 0.09, bevelEnabled: false }));
      pierGeo.translate(0, 0, -0.045);

      const pierZs = [-0.54, -0.18, 0.18, 0.54];
      for (const pz of pierZs) {
        const pier = new THREE.Mesh(pierGeo, damTrim);
        pier.position.set(0, 0, pz);
        damGrp.add(pier);
      }

      // 3 Paratoie scure + 3 getti d'acqua nitidi che scivolano lungo il pendio della diga
      const gateGeo = this._trackTheme(new THREE.BoxGeometry(0.05, 0.13, 0.24));
      const chuteGeo = this._trackTheme(new THREE.PlaneGeometry(0.24, 0.55));
      const foamGeo = this._trackTheme(new THREE.PlaneGeometry(0.28, 0.22));
      foamGeo.rotateX(-Math.PI / 2);
      const foamBarMat = this._trackTheme(new THREE.MeshBasicMaterial({
        color: '#E0F2FE', transparent: true, opacity: 0.78, depthWrite: false
      }));

      const bayZs = [-0.36, 0.0, 0.36];
      for (const bz of bayZs) {
        const gate = new THREE.Mesh(gateGeo, damGateMat);
        gate.position.set(0.125, 0.45, bz);
        damGrp.add(gate);

        // Scivolo d'acqua animato inclinato parallelamente al muro (angolo ~22° rispetto alla verticale)
        const chute = new THREE.Mesh(chuteGeo, flowMat);
        chute.rotation.order = 'YXZ';
        chute.rotation.y = Math.PI / 2;
        chute.rotation.x = -0.39;
        chute.position.set(0.245, 0.28, bz);
        chute.renderOrder = 4;
        damGrp.add(chute);

        // Striscia di schiuma bianca alla base di ciascuno scarico
        const foam = new THREE.Mesh(foamGeo, foamBarMat);
        foam.position.set(0.42, 0.072, bz);
        foam.renderOrder = 5;
        damGrp.add(foam);
      }

      damGrp.position.set(-4.10, 0.0, 0.54);
      damGrp.rotation.y = -0.10;
      g.add(damGrp);
      this._addSplashPoolAndMist(g, -3.55, 0.055, 0.56, 0.42, '#0EA5E9', '#FFFFFF', '#F0F9FF', 4);

      // PONTILI IN LEGNO, BARCHETTE ANIMATE E SASSI/CANNETI LUNGO LE SPONDE DEL FIUME
      this._buildWoodenPier3D(g, 0.55, 1.82, Math.PI, 0.66, { x: 0.96, z: 1.38 });
      this._buildWoodenPier3D(g, 3.25, 0.14, 0.0,     0.58, { x: 2.78, z: 0.62 });

      // Barchetta a remi ormeggiata al pontile sud
      this._buildBoat3D(g, {
        kind: 'row', x: 1.05, z: 1.38, rotY: -1.15,
        hullHex: '#F8FAFC', accentHex: '#EF4444', scale: 1.08, bobSpeed: 2.3, phase: 0.4
      });
      // Barchetta a remi nella conca ovest del fiume
      this._buildBoat3D(g, {
        kind: 'row', x: -1.65, z: 1.08, rotY: 0.85,
        hullHex: '#FEF3C7', accentHex: '#0284C7', scale: 1.02, bobSpeed: 2.0, phase: 2.1
      });
      // Barchetta a vela ormeggiata vicino al pontile nord-est
      this._buildBoat3D(g, {
        kind: 'sail', x: 2.68, z: 0.66, rotY: 1.45,
        hullHex: '#F8FAFC', accentHex: '#2563EB', scale: 1.05, bobSpeed: 1.9, phase: 1.2
      });
      // Barchetta a vela che naviga dolcemente nel tratto centrale largo del fiume
      this._buildBoat3D(g, {
        kind: 'sail', x: 1.35, z: 0.78, rotY: 0.4,
        hullHex: '#F8FAFC', accentHex: '#EA580C', scale: 1.12,
        cruiseRx: 0.78, cruiseRz: 0.24, cruiseSpeed: 0.34, bobSpeed: 2.5, phase: 3.4
      });

      // Sassi levigati e ciuffi di canneti lungo le sponde nord e sud
      this._buildRiverbankDetails3D(g);

      // FARO BIANCO E ROSSO CON FASCIO LUMINOSO ROTANTE
      const lhGroup = new THREE.Group();
      const rockBase = new THREE.Mesh(this._trackTheme(new THREE.DodecahedronGeometry(0.62, 0)),
        this._trackTheme(new THREE.MeshStandardMaterial({ color: '#78350F', flatShading: true })));
      rockBase.scale.set(1.25, 0.5, 1.25);
      const towerRed = new THREE.Mesh(this._trackTheme(new THREE.CylinderGeometry(0.15, 0.25, 1.15, 14)),
        this._trackTheme(new THREE.MeshStandardMaterial({ color: '#DC2626', roughness: 0.38 })));
      towerRed.position.y = 0.64;
      const bandWhite = new THREE.Mesh(this._trackTheme(new THREE.CylinderGeometry(0.18, 0.22, 0.42, 14)),
        this._trackTheme(new THREE.MeshStandardMaterial({ color: '#F8FAFC', roughness: 0.38 })));
      bandWhite.position.y = 0.64;
      const lantern = new THREE.Mesh(this._trackTheme(new THREE.CylinderGeometry(0.14, 0.14, 0.22, 12)),
        this._trackTheme(new THREE.MeshStandardMaterial({ color: '#FEF08A', emissive: '#FACC15', emissiveIntensity: 1.0 })));
      lantern.position.y = 1.32;
      const lhCap = new THREE.Mesh(this._trackTheme(new THREE.ConeGeometry(0.20, 0.22, 12)),
        this._trackTheme(new THREE.MeshStandardMaterial({ color: '#DC2626' })));
      lhCap.position.y = 1.50;

      // Fascio luminoso del faro: apice dentro la lanterna (x=0), si allarga verso l'esterno (x=-2.4) con sfumatura morbida!
      const beamPivot = new THREE.Group();
      beamPivot.position.y = 1.32;
      const beamTex = this._trackTheme(createLighthouseBeamTexture(THREE));
      const beamMat = this._trackTheme(new THREE.MeshBasicMaterial({
        map: beamTex,
        transparent: true,
        opacity: 0.75,
        side: THREE.DoubleSide,
        depthWrite: false
      }));
      const beamCone = new THREE.Mesh(
        this._trackTheme(new THREE.ConeGeometry(0.58, 2.4, 18, 1, true)),
        beamMat
      );
      beamCone.rotation.z = -Math.PI / 2;
      beamCone.position.x = -1.2;
      beamPivot.add(beamCone);
      this.lighthouseBeam = beamPivot;
      lhGroup.add(rockBase, towerRed, bandWhite, lantern, lhCap, beamPivot);
      lhGroup.position.set(8.35, 0.18, 0.30);
      g.add(lhGroup);

      // LAGHETTO & FONTANA NELL'ANELLO START
      this._addSplashPoolAndMist(g, -5.95, 0.19, 3.35, 0.74, '#0EA5E9', '#E0F2FE', '#FFFFFF', 4);

      // CAMPUS UNIVERSITARIO NEOCLASSICO (posto ampio a Sud-Ovest sopra lo START)
      const brickMat = this._trackTheme(new THREE.MeshStandardMaterial({ color: '#B91C1C', roughness: 0.62 }));
      const whiteMat = this._trackTheme(new THREE.MeshStandardMaterial({ color: '#F8FAFC', roughness: 0.42 }));
      const goldMat = this._trackTheme(new THREE.MeshStandardMaterial({ color: '#F59E0B', roughness: 0.25, metalness: 0.75 }));
      const clockTex = this._trackTheme(createClockTexture(THREE));

      const uni = new THREE.Group();
      const hall = new THREE.Mesh(this._trackTheme(new THREE.BoxGeometry(1.18, 0.48, 0.64)), brickMat);
      hall.position.y = 0.24;
      const cornice = new THREE.Mesh(this._trackTheme(new THREE.BoxGeometry(1.24, 0.06, 0.70)), whiteMat);
      cornice.position.y = 0.50;
      // Frontone triangolare neoclassico
      const pedShape = new THREE.Shape();
      pedShape.moveTo(-0.48, 0); pedShape.lineTo(0.48, 0); pedShape.lineTo(0, 0.24); pedShape.closePath();
      const pedGeo = this._trackTheme(new THREE.ExtrudeGeometry(pedShape, { depth: 0.12, bevelEnabled: false }));
      const ped = new THREE.Mesh(pedGeo, whiteMat);
      ped.position.set(0, 0.52, 0.26);
      // Torre dell'orologio
      const uniTower = new THREE.Mesh(this._trackTheme(new THREE.BoxGeometry(0.36, 1.12, 0.36)), brickMat);
      uniTower.position.set(0, 0.56, -0.02);
      const uniSpire = new THREE.Mesh(this._trackTheme(new THREE.ConeGeometry(0.27, 0.44, 4)), goldMat);
      uniSpire.position.set(0, 1.34, -0.02); uniSpire.rotation.y = Math.PI / 4;
      const dial = new THREE.Mesh(this._trackTheme(new THREE.CircleGeometry(0.11, 14)),
        this._trackTheme(new THREE.MeshBasicMaterial({ map: clockTex })));
      dial.position.set(0, 0.92, 0.165);
      const colGeo = this._trackTheme(new THREE.CylinderGeometry(0.026, 0.032, 0.46, 8));
      for (const cx of [-0.40, -0.18, 0.18, 0.40]) {
        const col = new THREE.Mesh(colGeo, whiteMat);
        col.position.set(cx, 0.23, 0.34);
        uni.add(col);
      }
      uni.add(hall, cornice, ped, uniTower, uniSpire, dial);
      uni.position.set(-2.80, 0.18, 2.75);
      uni.rotation.y = 0.18;
      g.add(uni);

      // QUARTIERE RESIDENZIALE CON CASE SCOLPITE NELLA VALLE (clearance >= 1.55)
      this._buildHouse3D(g,  0.40, 2.75, -0.15, '#FEF3C7', '#DC2626', 1.12);
      this._buildHouse3D(g,  2.55, 2.95,  0.22, '#DBEAFE', '#2563EB', 1.05);
      this._buildHouse3D(g,  4.65, 2.95, -0.28, '#FCE7F3', '#0D9488', 1.08);
      this._buildHouse3D(g,  1.45, 6.05,  0.05, '#DCFCE7', '#EA580C', 0.96);

      // DOWNTOWN MODERNA CON GRATTACIELI & ARENA NELLA POCKET PULITA (-2.15, -0.35)
      const skyTex = this._trackTheme(createSkyscraperTexture(THREE, '#BAE6FD', '#FEF08A', '#0284C7'));
      const skyMat = this._trackTheme(new THREE.MeshStandardMaterial({ map: skyTex, roughness: 0.25, metalness: 0.48 }));
      const heliTex = this._trackTheme(createHelipadTexture(THREE));
      const heliMat = this._trackTheme(new THREE.MeshStandardMaterial({ map: heliTex, roughness: 0.5 }));

      const downtown = new THREE.Group();
      const tBase = new THREE.Mesh(this._trackTheme(new THREE.BoxGeometry(0.54, 1.18, 0.54)), skyMat);
      tBase.position.y = 0.59;
      const tTop = new THREE.Mesh(this._trackTheme(new THREE.BoxGeometry(0.38, 0.44, 0.38)), skyMat);
      tTop.position.y = 1.40;
      const heliPad = new THREE.Mesh(this._trackTheme(new THREE.BoxGeometry(0.36, 0.02, 0.36)), heliMat);
      heliPad.position.y = 1.63;
      const beacon = new THREE.Mesh(
        this._trackTheme(new THREE.SphereGeometry(0.04, 8, 8)),
        this._trackTheme(new THREE.MeshBasicMaterial({ color: '#EF4444' }))
      );
      beacon.position.set(0.15, 1.67, 0.15);
      this.helipadBeacon = beacon;

      const tTwin = new THREE.Mesh(this._trackTheme(new THREE.BoxGeometry(0.38, 1.05, 0.38)), skyMat);
      tTwin.position.set(0.56, 0.525, -0.08);
      const tTwinCrown = new THREE.Mesh(this._trackTheme(new THREE.ConeGeometry(0.27, 0.32, 4)), goldMat);
      tTwinCrown.position.set(0.56, 1.21, -0.08); tTwinCrown.rotation.y = Math.PI / 4;

      downtown.add(tBase, tTop, heliPad, beacon, tTwin, tTwinCrown);
      downtown.position.set(-1.75, 0.18, -0.18);
      g.add(downtown);

      // 5 Pale Eoliche rotanti sulla collina nord-est
      const bladeGeo = this._trackTheme(new THREE.BoxGeometry(0.05, 0.54, 0.015));
      bladeGeo.translate(0, 0.25, 0);
      const poleGeo = this._trackTheme(new THREE.CylinderGeometry(0.025, 0.04, 0.92, 8));
      const wtPositions = [[4.4, -5.9], [5.2, -6.2], [7.9, -5.8], [8.3, -4.5], [8.0, -3.1]];
      for (const [wx, wz] of wtPositions) {
        const wt = new THREE.Group();
        const pole = new THREE.Mesh(poleGeo, whiteMat);
        pole.position.y = 0.46;
        const rotor = new THREE.Group();
        rotor.position.set(0, 0.90, 0.04);
        for (let b = 0; b < 3; b++) {
          const bl = new THREE.Mesh(bladeGeo, whiteMat);
          bl.rotation.z = (b * Math.PI * 2) / 3;
          rotor.add(bl);
        }
        wt.add(pole, rotor);
        wt.position.set(wx, 0.18, wz);
        g.add(wt);
        this.windBlades.push(rotor);
      }

      // VILLA PENSIONE DI LUSSO CON PISCINA AL TRAGUARDO
      const villa = new THREE.Group();
      const vBody = new THREE.Mesh(this._trackTheme(new THREE.BoxGeometry(0.92, 0.46, 0.62)), whiteMat);
      vBody.position.y = 0.23;
      const vRoof = new THREE.Mesh(this._trackTheme(new THREE.ConeGeometry(0.68, 0.32, 4)),
        this._trackTheme(new THREE.MeshStandardMaterial({ color: '#DC2626', roughness: 0.48 })));
      vRoof.position.y = 0.62; vRoof.rotation.y = Math.PI / 4;
      const vPool = new THREE.Mesh(
        this._trackTheme(new THREE.BoxGeometry(0.68, 0.04, 0.36)),
        this._trackTheme(new THREE.MeshStandardMaterial({ color: '#06B6D4', roughness: 0.12 }))
      );
      vPool.position.set(0, 0.02, 0.54);
      villa.add(vBody, vRoof, vPool);
      villa.position.set(-8.10, 0.18, -0.15);
      g.add(villa);

      this._scatterTrees(g, ['#15803D', '#16A34A', '#22C55E'], false);
      this._buildClouds(g, '#F8FAFC', 0.92);
    }

    // --------------------------------------------------------------------------
    // MAPPA 2: ISOLA PREISTORICA & VULCANO CON LAVA PROFESSIONALE (dino_volcano)
    // --------------------------------------------------------------------------
    _applyDinoVolcanoTheme(g) {
      const THREE = this.THREE;
      this.scene.background.set('#0284C7');
      this.scene.fog.color.set('#38BDF8');
      this.hemiLight.color.set('#FEF3C7');
      this.hemiLight.groundColor.set('#14532D');
      this.hemiLight.intensity = 0.74;
      this.keyLight.color.set('#FFF7ED');
      this.keyLight.intensity = 1.04;

      const lavaStreams = [
        { deg: 140, wig: -6, halfDeg: 12, depth: 0.14, wTop: 0.28, wBot: 0.56, runout: 0.28, thickness: 0.068, mist: 6 },
        { deg:  92, wig:  5, halfDeg: 14, depth: 0.16, wTop: 0.34, wBot: 0.64, runout: 0.30, thickness: 0.075, mist: 7 },
        { deg:  52, wig: -5, halfDeg: 11, depth: 0.13, wTop: 0.26, wBot: 0.50, runout: 0.32, thickness: 0.064, mist: 5 }
      ];
      this._buildBaseIslandsAndRiver(g, {
        waterHex: '#0891B2', waterLightHex: '#67E8F9', waterDeepHex: '#155E75',
        grassHex: '#4D7C0F',
        bankHex: '#78350F',
        bridgeHex: '#92400E',
        rockStyle: 'volcano',
        wheelMtnPalette: {
          base: '#231510',
          mid: '#3F2318',
          top: '#7C2D12',
          rim: '#EA580C',
          channel: '#9A3412'
        },
        wheelChannels: lavaStreams,
        wheelSeed: 4.3
      });

      // Spiaggia sabbiosa a Sud + Fossile di Dinosauro 3D
      const sand = new THREE.Mesh(
        this._trackTheme(new THREE.BoxGeometry(8.5, 0.04, 1.25)),
        this._trackTheme(new THREE.MeshStandardMaterial({ color: '#FDE68A', roughness: 0.9 }))
      );
      sand.position.set(1.5, 0.19, 6.2);
      g.add(sand);
      this._buildDinoFossil3D(g, 1.50, 6.10, 0.12);

      // PLESIOSAURO 3D NELLA LAGUNA TURCHESE CENTRALE
      this._buildPlesiosaurus3D(g, 1.60, 0.80, -0.55);

      // PONTILI PRIMITIVI IN TRONCHI, ZATTERE/PIROGHE ANIMATE E SASSI/CANNETI GIUNGLA
      this._buildWoodenPier3D(g, -0.35, 1.82, Math.PI, 0.62, { x: -0.82, z: 1.34 }, 'volcano');
      this._buildWoodenPier3D(g,  3.25, 0.14, 0.0,     0.54, { x:  2.84, z: 0.62 }, 'volcano');

      // Zattera in tronchi con vela di foglia ormeggiata al pontile sud
      this._buildPrehistoricBoat3D(g, {
        kind: 'raft', x: -0.88, z: 1.32, rotY: 1.15,
        sailHex: '#16A34A', scale: 1.06, bobSpeed: 2.1, phase: 0.6
      });
      // Piroga scavata nel tronco ormeggiata al pontile nord-est
      this._buildPrehistoricBoat3D(g, {
        kind: 'canoe', x: 2.80, z: 0.64, rotY: -1.35,
        scale: 1.04, bobSpeed: 2.3, phase: 1.8
      });
      // Zattera con vela in pelle che naviga dolcemente nel tratto ovest (ben distante dal Plesiosauro)
      this._buildPrehistoricBoat3D(g, {
        kind: 'raft', x: -2.35, z: 0.78, rotY: 0.5,
        sailHex: '#D97706', scale: 1.08,
        cruiseRx: 0.82, cruiseRz: 0.22, cruiseSpeed: 0.28, bobSpeed: 2.4, phase: 2.9
      });
      // Piroga alla deriva nel canale occidentale
      this._buildPrehistoricBoat3D(g, {
        kind: 'canoe', x: -4.85, z: 0.44, rotY: 1.45,
        scale: 0.98, bobSpeed: 1.9, phase: 4.1
      });

      // Sassi vulcanici muschiosi e canneti tropicali lungo le sponde del fiume
      this._buildRiverbankDetails3D(g, 'volcano');

      // VILLAGGIO PREISTORICO & FALÒ NELL'ANELLO START (-5.95, 3.35)
      const fireGrp = new THREE.Group();
      const stoneMat = this._trackTheme(new THREE.MeshStandardMaterial({ color: '#57534E', roughness: 0.88, flatShading: true }));
      const stGeo = this._trackTheme(new THREE.DodecahedronGeometry(0.08, 0));
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        const st = new THREE.Mesh(stGeo, stoneMat);
        st.position.set(Math.cos(a) * 0.28, 0.05, Math.sin(a) * 0.28);
        fireGrp.add(st);
      }
      const flameOuter = new THREE.Mesh(
        this._trackTheme(new THREE.ConeGeometry(0.20, 0.44, 7)),
        this._trackTheme(new THREE.MeshStandardMaterial({ color: '#F97316', emissive: '#FF4500', emissiveIntensity: 1.4 }))
      );
      flameOuter.position.y = 0.22;
      const flameInner = new THREE.Mesh(
        this._trackTheme(new THREE.ConeGeometry(0.11, 0.30, 6)),
        this._trackTheme(new THREE.MeshStandardMaterial({ color: '#FEF08A', emissive: '#FACC15', emissiveIntensity: 1.6 }))
      );
      flameInner.position.y = 0.18;
      fireGrp.add(flameOuter, flameInner);
      fireGrp.position.set(-5.95, 0.18, 3.35);
      g.add(fireGrp);
      this.lavaMaterials.push(flameOuter.material);

      // Capanne primitive con tetto conico di paglia e pali in legno
      const hutRoofMat = this._trackTheme(new THREE.MeshStandardMaterial({ color: '#D97706', roughness: 0.9, flatShading: true }));
      const hutWallMat = this._trackTheme(new THREE.MeshStandardMaterial({ color: '#78350F', roughness: 0.88 }));
      const doorDark = this._trackTheme(new THREE.MeshStandardMaterial({ color: '#1C1917', roughness: 0.9 }));
      for (const [hx, hz, ry] of [[-2.90, 2.75, 0.3], [0.85, 2.75, -0.2], [2.85, 2.95, 0.4]]) {
        const hut = new THREE.Group();
        const base = new THREE.Mesh(this._trackTheme(new THREE.CylinderGeometry(0.32, 0.36, 0.30, 10)), hutWallMat);
        base.position.y = 0.15;
        const roof = new THREE.Mesh(this._trackTheme(new THREE.ConeGeometry(0.48, 0.42, 10)), hutRoofMat);
        roof.position.y = 0.48;
        const door = new THREE.Mesh(this._trackTheme(new THREE.BoxGeometry(0.14, 0.20, 0.08)), doorDark);
        door.position.set(0, 0.10, 0.32);
        hut.add(base, roof, door);
        hut.position.set(hx, 0.18, hz);
        hut.rotation.y = ry;
        g.add(hut);
      }

      // 3 DINOSAURI 3D ARTICOLATI IN ZONE AMPIE (clearance >= 1.29)
      this._buildBrachiosaurus3D(g, -1.35, 2.55,  0.75, '#7E22CE', '#D8B4FE', 1.08);
      this._buildBrachiosaurus3D(g, -2.15, -0.35, -0.45, '#15803D', '#86EFAC', 0.96);
      this._buildStegosaurus3D(g,    4.65, 2.85, -1.10, '#B45309', '#F59E0B', 1.15);

      // CATENA MONTUOSA VULCANICA DI SFONDO CON TEXTURE PBR ROCCIA BASALTICA
      const bgDinoRock = createMountainRockTextures(THREE, 'volcano');
      this._trackTheme(bgDinoRock.map); this._trackTheme(bgDinoRock.bumpMap); this._trackTheme(bgDinoRock.roughnessMap);
      const bgRockMat = this._trackTheme(new THREE.MeshStandardMaterial({
        map: bgDinoRock.map,
        bumpMap: bgDinoRock.bumpMap,
        bumpScale: 0.085,
        roughnessMap: bgDinoRock.roughnessMap,
        roughness: 0.92,
        metalness: 0.05,
        vertexColors: true,
        flatShading: false
      }));
      const bgPeakNW = new THREE.Mesh(this._trackTheme(createMountainMassifGeometry(THREE, [
        { x: -0.7, z: -0.1, r: 1.55, h: 2.20 }, { x: 0.6, z: 0.1, r: 1.35, h: 1.70 }
      ], 4.2, 2.1, 20, 14, 2.4, { base: '#29170D', mid: '#573620', top: '#854D0E' }, -7.2, -6.1, this.roadSamples)), bgRockMat);
      bgPeakNW.position.set(-7.2, 0.17, -6.1);
      g.add(bgPeakNW);

      // TEXTURE PBR MAGMA + CROSTA BASALTICA + SHIMMER INCANDESCENTE
      const lavaPBR = createProLavaTextures(THREE);
      this._trackTheme(lavaPBR.map);
      this._trackTheme(lavaPBR.emissiveMap);
      this._trackTheme(lavaPBR.bumpMap);
      this._trackTheme(lavaPBR.roughnessMap);
      this._trackTheme(lavaPBR.shimmerMap);

      const lavaFlowMat = this._trackTheme(new THREE.MeshStandardMaterial({
        map: lavaPBR.map,
        emissive: '#FF6A00',
        emissiveMap: lavaPBR.emissiveMap,
        emissiveIntensity: 1.30,
        bumpMap: lavaPBR.bumpMap,
        bumpScale: 0.045,
        roughnessMap: lavaPBR.roughnessMap,
        roughness: 1.0,
        metalness: 0.06,
        transparent: true,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2
      }));
      const lavaShimmerMat = this._trackTheme(new THREE.MeshBasicMaterial({
        map: lavaPBR.shimmerMap,
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
        side: THREE.DoubleSide
      }));
      this.animFluids.push({ tex: lavaPBR.map, speed: 0.36 });
      this.animFluids.push({ tex: lavaPBR.emissiveMap, speed: 0.36 });
      this.animFluids.push({ tex: lavaPBR.bumpMap, speed: 0.36 });
      this.animFluids.push({ tex: lavaPBR.roughnessMap, speed: 0.36 });
      this.animFluids.push({ tex: lavaPBR.shimmerMap, speed: 0.58 });
      this.lavaMaterials.push(lavaFlowMat);

      // Lago di lava ribollente incassato nella caldera attorno alla Ruota 3D
      const calderaGlowMat = this._trackTheme(new THREE.MeshStandardMaterial({
        map: lavaPBR.map,
        emissive: '#FF5500',
        emissiveMap: lavaPBR.emissiveMap,
        emissiveIntensity: 1.35,
        roughness: 0.25,
        metalness: 0.05
      }));
      this.lavaMaterials.push(calderaGlowMat);
      const craterRing = new THREE.Mesh(
        this._trackTheme(new THREE.TorusGeometry(1.46, 0.095, 14, 48)),
        calderaGlowMat
      );
      craterRing.rotation.x = Math.PI / 2;
      craterRing.position.set(WHEEL_POS.x, 1.54, WHEEL_POS.z);
      g.add(craterRing);

      // 3 COLATE LAVICHE VOLUMETRICHE 3D SCAVATE NEI PENDII DEL VULCANO FINO A TERRA
      for (const ls of lavaStreams) {
        const streamGeo = this._trackTheme(buildVolumetricFluidStream(THREE, this.wheelMtnCfg, ls, 0.0));
        const sMesh = new THREE.Mesh(streamGeo, lavaFlowMat);
        sMesh.renderOrder = 4;
        g.add(sMesh);

        const shimGeo = this._trackTheme(buildVolumetricFluidStream(THREE, this.wheelMtnCfg, ls, 0.015));
        const shMesh = new THREE.Mesh(shimGeo, lavaShimmerMat);
        shMesh.renderOrder = 5;
        g.add(shMesh);

        const radEnd = ((ls.deg - ls.wig) * Math.PI) / 180;
        const footProf = evalWheelMountainProfile(radEnd, 1.0, this.wheelMtnCfg);
        const rPool = footProf.r + ls.runout + 0.06;
        const px = WHEEL_POS.x + Math.cos(radEnd) * rPool;
        const pz = WHEEL_POS.z + Math.sin(radEnd) * rPool;
        this._addSplashPoolAndMist(g, px, 0.19, pz, 0.44, '#EA580C', '#FEF08A', '#F97316', ls.mist);
      }

      // Palme tropicali 3D al posto dei pini nelle zone aperte
      for (const [px, pz, sc, ry] of [
        [-4.2, 2.5, 1.15, 0.3], [-0.4, 2.9, 1.05, 1.2], [3.6, 3.2, 1.20, 2.4],
        [5.8, 3.1, 1.00, 0.8], [-7.9, 0.2, 1.10, 1.9], [8.2, 0.4, 1.15, 3.1],
        [-3.2, 6.0, 0.95, 0.5], [4.2, 6.0, 1.05, 2.0]
      ]) {
        this._buildPalmTree3D(g, px, pz, sc, ry);
      }

      this._scatterTrees(g, ['#15803D', '#65A30D', '#166534'], false);
      this._buildClouds(g, '#FEF3C7', 0.85);
    }

    // --------------------------------------------------------------------------
    // MAPPA 3: VALLE STREGATA CON FANTASMI, CIMITERI & CASCATA ARCANA (haunted_hills)
    // --------------------------------------------------------------------------
    _applyHauntedHillsTheme(g) {
      const THREE = this.THREE;
      this.scene.background.set('#0F1029');
      this.scene.fog.color.set('#1E1B4B');
      this.hemiLight.color.set('#A5B4FC');
      this.hemiLight.groundColor.set('#1E1B4B');
      this.hemiLight.intensity = 0.76;
      this.keyLight.color.set('#E0E7FF');
      this.keyLight.intensity = 0.92;

      const hauntedStreams = [
        { deg: 102, wig: 5, halfDeg: 15, depth: 0.16, wTop: 0.40, wBot: 0.74, runout: 0.30, thickness: 0.072 }
      ];
      this._buildBaseIslandsAndRiver(g, {
        waterHex: '#0C3B4E', waterLightHex: '#22D3EE', waterDeepHex: '#082F49',
        waterEmissive: '#0891B2',
        waterEmissiveIntensity: 0.24,
        grassHex: '#1E3A2F',
        bankHex: '#312E81',
        bridgeHex: '#475569',
        rockStyle: 'haunted',
        wheelMtnPalette: {
          base: '#17153B',
          mid: '#2E236C',
          top: '#4C1D95',
          rim: '#7E22CE',
          channel: '#86198F'
        },
        wheelChannels: hauntedStreams,
        wheelSeed: 6.1
      });

      // Scogliera ocra/arenaria terrazzata con texture PBR stratificata (stesso stile del vulcano!)
      const cliffPBR = createMountainRockTextures(THREE, 'haunted');
      this._trackTheme(cliffPBR.map); this._trackTheme(cliffPBR.bumpMap); this._trackTheme(cliffPBR.roughnessMap);
      const cliffMat = this._trackTheme(new THREE.MeshStandardMaterial({
        color: '#B45309',
        map: cliffPBR.map,
        bumpMap: cliffPBR.bumpMap,
        bumpScale: 0.08,
        roughnessMap: cliffPBR.roughnessMap,
        roughness: 0.88,
        metalness: 0.05
      }));
      for (let step = 0; step < 3; step++) {
        const ledge = new THREE.Mesh(
          this._trackTheme(new THREE.BoxGeometry(1.22 - step * 0.22, 0.20, 2.85 - step * 0.38)),
          cliffMat
        );
        ledge.position.set(-8.2 + step * 0.14, 0.26 + step * 0.18, 0.45);
        ledge.rotation.y = 0.10;
        g.add(ledge);
      }

      // GIOSTRA / PADIGLIONE STREGATO A RIGHE VIOLA E BIANCO NELL'ANELLO START (-5.95, 3.35)
      const pav = new THREE.Group();
      const stripeTex = this._trackTheme(createStripedCanopyTexture(THREE, '#7E22CE', '#F8FAFC'));
      const pavBase = new THREE.Mesh(this._trackTheme(new THREE.CylinderGeometry(0.48, 0.52, 0.12, 14)),
        this._trackTheme(new THREE.MeshStandardMaterial({ color: '#312E81', roughness: 0.5 })));
      pavBase.position.y = 0.06;
      const poleGeo = this._trackTheme(new THREE.CylinderGeometry(0.02, 0.02, 0.42, 6));
      const poleGold = this._trackTheme(new THREE.MeshStandardMaterial({ color: '#FACC15', metalness: 0.7, roughness: 0.25 }));
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        const pl = new THREE.Mesh(poleGeo, poleGold);
        pl.position.set(Math.cos(a) * 0.38, 0.30, Math.sin(a) * 0.38);
        pav.add(pl);
      }
      const pavRoof = new THREE.Mesh(
        this._trackTheme(new THREE.ConeGeometry(0.58, 0.44, 14)),
        this._trackTheme(new THREE.MeshStandardMaterial({ map: stripeTex, roughness: 0.42 }))
      );
      pavRoof.position.y = 0.68;
      pav.add(pavBase, pavRoof);
      pav.position.set(-5.95, 0.18, 3.35);
      g.add(pav);

      // MANIERO GOTICO VITTORIANO INFESTATO (0.85, 2.75)
      this._buildHauntedManor3D(g, 0.85, 2.75, -0.10);

      // MOLI SPETTRALI FATISCENTI, BARCHE FANTASMA DI CARONTE E SPONDE NEBBIOSE
      this._buildWoodenPier3D(g, 0.55, 1.82, Math.PI, 0.66, { x: 1.00, z: 1.36 }, 'haunted');
      this._buildWoodenPier3D(g, 3.25, 0.14, 0.0,     0.58, { x: 2.78, z: 0.62 }, 'haunted');

      // Gondola di Caronte ormeggiata al molo sud con lanterna verde spettrale
      this._buildGhostBoat3D(g, {
        kind: 'gondola', x: 1.06, z: 1.36, rotY: -1.15,
        glowHex: '#4ADE80', scale: 1.08, bobSpeed: 1.8, phase: 0.5
      });
      // Gondola di Caronte ormeggiata al molo nord-est con lanterna magenta
      this._buildGhostBoat3D(g, {
        kind: 'gondola', x: 2.72, z: 0.64, rotY: 1.40,
        glowHex: '#E879F9', scale: 1.04, bobSpeed: 2.0, phase: 2.0
      });
      // Barca fantasma a vela strappata che scivola al centro del fiume
      this._buildGhostBoat3D(g, {
        kind: 'phantom_sail', x: 1.25, z: 0.76, rotY: 0.3,
        glowHex: '#22D3EE', scale: 1.12,
        cruiseRx: 0.82, cruiseRz: 0.22, cruiseSpeed: 0.25, bobSpeed: 1.9, phase: 1.1
      });
      // Barchetta fantasma alla deriva nel tratto occidentale
      this._buildGhostBoat3D(g, {
        kind: 'phantom_sail', x: -2.45, z: 0.86, rotY: 0.8,
        glowHex: '#A855F7', scale: 1.02,
        cruiseRx: 0.62, cruiseRz: 0.18, cruiseSpeed: 0.21, bobSpeed: 2.1, phase: 3.7
      });

      // Sassi in ardesia scura e canneti spettrali luminescenti lungo le sponde
      this._buildRiverbankDetails3D(g, 'haunted');

      // 2 CIMITERI SPETTRALI CON CRIPTA, RECINZIONE IN FERRO, LAPIDI E CROCI
      this._buildCemetery3D(g,  4.10, 2.85, -0.18);
      this._buildCemetery3D(g, -7.85, -4.45,  0.35);

      // 5 FANTASMI 3D ANIMATI FLUTTUANTI SOPRA CIMITERI, MANIERO E VALLE
      this._buildGhost3D(g,  4.10, 0.78,  2.85, 0.48, 0.36, 1.15, 0.0, 1.05);
      this._buildGhost3D(g,  0.85, 1.15,  2.75, 0.62, 0.42, 0.95, 1.6, 1.00);
      this._buildGhost3D(g, -7.85, 0.75, -4.45, 0.44, 0.40, 1.25, 3.1, 0.95);
      this._buildGhost3D(g, -2.15, 0.85, -0.35, 0.55, 0.35, 1.05, 4.4, 0.92);
      this._buildGhost3D(g, -2.80, 0.82,  2.75, 0.50, 0.38, 1.10, 2.2, 0.88);

      // ZUCCHE INTAGLIATE LUMINOSE (JACK-O'-LANTERNS)
      for (const [px, pz, sc] of [
        [0.15, 3.15, 1.15], [1.55, 3.10, 1.0], [3.15, 3.35, 1.2],
        [4.95, 3.25, 1.05], [-5.20, 3.55, 1.1], [-7.10, -4.15, 1.15]
      ]) {
        this._buildPumpkin3D(g, px, pz, sc);
      }

      // Labirinto di siepi + fontana spettrale azzurra nella pocket centrale (-2.15, -0.35)
      this._addSplashPoolAndMist(g, -2.15, 0.19, -0.35, 0.56, '#0EA5E9', '#7DD3FC', '#38BDF8', 5);
      const hedgeMat = this._trackTheme(new THREE.MeshStandardMaterial({ color: '#15803D', roughness: 0.85 }));
      for (const [hx, hz, w, d] of [[-2.90, 2.55, 0.95, 0.12], [-2.90, 2.95, 0.95, 0.12], [-2.50, 2.75, 0.12, 0.52]]) {
        const hedge = new THREE.Mesh(this._trackTheme(new THREE.BoxGeometry(w, 0.20, d)), hedgeMat);
        hedge.position.set(hx, 0.28, hz);
        g.add(hedge);
      }

      // RAMPICANTI LUMINOSI ORGANICI ADERENTI AL PENDIO DEL PICCO GOTICO
      const vineMat = this._trackTheme(new THREE.MeshStandardMaterial({
        color: '#4ADE80', emissive: '#16A34A', emissiveIntensity: 0.45, roughness: 0.45
      }));
      const vinePts = [];
      for (let k = 0; k <= 14; k++) {
        const u = k / 14;
        const ang = (150 * Math.PI) / 180 + Math.sin(u * Math.PI * 2.2) * 0.14;
        const prof = evalWheelMountainProfile(ang, u, this.wheelMtnCfg);
        const r = prof.r + 0.06;
        const y = 0.16 + 1.38 * (1 - u) + 0.03;
        vinePts.push(new THREE.Vector3(WHEEL_POS.x + Math.cos(ang) * r, y, WHEEL_POS.z + Math.sin(ang) * r));
      }
      g.add(new THREE.Mesh(this._trackTheme(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(vinePts), 24, 0.072, 8, false)), vineMat));

      // CASCATA ARCANA MAGENTA PBR VOLUMETRICA CON SHIMMER LUMINESCENTE
      const arcanePBR = createProWaterTextures(THREE, '#E879F9', '#9333EA', '#FAE8FF');
      this._trackTheme(arcanePBR.map);
      this._trackTheme(arcanePBR.bumpMap);
      this._trackTheme(arcanePBR.roughnessMap);
      this._trackTheme(arcanePBR.shimmerMap);

      const arcaneMat = this._trackTheme(new THREE.MeshStandardMaterial({
        map: arcanePBR.map,
        emissive: '#D946EF',
        emissiveMap: arcanePBR.map,
        emissiveIntensity: 0.85,
        bumpMap: arcanePBR.bumpMap,
        bumpScale: 0.045,
        roughnessMap: arcanePBR.roughnessMap,
        roughness: 1.0,
        metalness: 0.14,
        transparent: true,
        side: THREE.DoubleSide,
        envMapIntensity: 1.5,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2
      }));
      const arcaneShimmerMat = this._trackTheme(new THREE.MeshBasicMaterial({
        map: arcanePBR.shimmerMap,
        transparent: true,
        opacity: 0.58,
        depthWrite: false,
        side: THREE.DoubleSide
      }));
      this.animFluids.push({ tex: arcanePBR.map, speed: 1.15 });
      this.animFluids.push({ tex: arcanePBR.bumpMap, speed: 1.15 });
      this.animFluids.push({ tex: arcanePBR.roughnessMap, speed: 1.15 });
      this.animFluids.push({ tex: arcanePBR.shimmerMap, speed: 1.72 });

      const arcaneRimMat = this._trackTheme(new THREE.MeshStandardMaterial({
        color: '#E879F9', emissive: '#C026D3', emissiveIntensity: 0.95, roughness: 0.22
      }));
      const arcaneRim = new THREE.Mesh(
        this._trackTheme(new THREE.TorusGeometry(1.46, 0.078, 14, 48)),
        arcaneRimMat
      );
      arcaneRim.rotation.x = Math.PI / 2;
      arcaneRim.position.set(WHEEL_POS.x, 1.54, WHEEL_POS.z);
      g.add(arcaneRim);

      for (const hs of hauntedStreams) {
        const aGeo = this._trackTheme(buildVolumetricFluidStream(THREE, this.wheelMtnCfg, hs, 0.0));
        const aMesh = new THREE.Mesh(aGeo, arcaneMat);
        aMesh.renderOrder = 4;
        g.add(aMesh);

        const aShimGeo = this._trackTheme(buildVolumetricFluidStream(THREE, this.wheelMtnCfg, hs, 0.016));
        const aShimMesh = new THREE.Mesh(aShimGeo, arcaneShimmerMat);
        aShimMesh.renderOrder = 5;
        g.add(aShimMesh);

        const wfRad = ((hs.deg - hs.wig) * Math.PI) / 180;
        const footProf = evalWheelMountainProfile(wfRad, 1.0, this.wheelMtnCfg);
        const rPool = footProf.r + hs.runout + 0.08;
        const wfX = WHEEL_POS.x + Math.cos(wfRad) * rPool;
        const wfZ = WHEEL_POS.z + Math.sin(wfRad) * rPool;
        this._addSplashPoolAndMist(g, wfX, 0.19, wfZ, 0.56, '#C026D3', '#F5D0FE', '#E879F9', 8);
      }

      this._scatterTrees(g, ['#1E293B', '#312E81', '#064E3B'], true);
      this._buildClouds(g, '#6366F1', 0.45);
    }

    _scatterTrees(g, paletteHex, bareStyle = false) {
      const THREE = this.THREE;
      const dummy = new THREE.Object3D();
      const tmpCol = new THREE.Color();

      const landmarkExclusions = [
        [WHEEL_POS.x, WHEEL_POS.z, 2.35],
        [-5.95, 3.35, 1.35],
        [-2.80, 2.75, 1.35],
        [ 0.85, 2.75, 1.45],
        [ 2.55, 2.95, 1.15],
        [ 4.10, 2.85, 1.55],
        [-2.15, -0.35, 1.45],
        [-7.85, -4.45, 1.65],
        [-8.10, -0.15, 1.25],
        [ 5.35, -3.40, 1.20],
        [ 7.85, -2.40, 1.10],
        [ 1.50,  6.10, 1.35],
        [ 8.35,  0.30, 1.10]
      ];

      const coords = [];
      for (let gx = -8.2; gx <= 8.2; gx += 0.92) {
        for (let gz = -5.8; gz <= 5.8; gz += 0.92) {
          const jx = gx + (hash2(gx, gz) - 0.5) * 0.55;
          const jz = gz + (hash2(gz, gx) - 0.5) * 0.55;
          if (jz > -0.3 && jz < 1.35 && jx < 5.5) continue;

          let blocked = false;
          for (let e = 0; e < landmarkExclusions.length; e++) {
            const [ex, ez, er] = landmarkExclusions[e];
            if (Math.hypot(jx - ex, jz - ez) < er) { blocked = true; break; }
          }
          if (blocked) continue;

          for (let i = 0; i < this.roadSamples.length; i++) {
            if (Math.hypot(jx - this.roadSamples[i].x, jz - this.roadSamples[i].z) < 0.88) {
              blocked = true;
              break;
            }
          }
          if (!blocked && hash2(jx * 3.1, jz * 2.7) > 0.48) {
            coords.push({
              x: jx, z: jz,
              s: 0.72 + hash2(jx, jz + 5) * 0.55,
              rot: hash2(jx + 2, jz) * Math.PI * 2,
              idx: Math.floor(hash2(jx + 9, jz + 3) * paletteHex.length)
            });
          }
        }
      }

      if (!coords.length) return;
      const trunkGeo = this._trackTheme(new THREE.CylinderGeometry(0.04, 0.068, 0.32, 6));
      const trunkMat = this._trackTheme(new THREE.MeshStandardMaterial({ color: bareStyle ? '#1E293B' : '#78350F', roughness: 0.9 }));
      const trunks = this._trackTheme(new THREE.InstancedMesh(trunkGeo, trunkMat, coords.length));

      const crownGeo = bareStyle
        ? this._trackTheme(new THREE.DodecahedronGeometry(0.22, 0))
        : this._trackTheme(new THREE.ConeGeometry(0.26, 0.54, 6));
      const crownMat = this._trackTheme(new THREE.MeshStandardMaterial({ color: '#FFFFFF', roughness: 0.85, flatShading: true }));
      const crowns = this._trackTheme(new THREE.InstancedMesh(crownGeo, crownMat, coords.length));

      coords.forEach((tr, i) => {
        dummy.position.set(tr.x, 0.18 + 0.16 * tr.s, tr.z);
        dummy.rotation.set(0, tr.rot, 0);
        dummy.scale.setScalar(tr.s);
        dummy.updateMatrix();
        trunks.setMatrixAt(i, dummy.matrix);

        dummy.position.set(tr.x, 0.18 + 0.46 * tr.s, tr.z);
        dummy.updateMatrix();
        crowns.setMatrixAt(i, dummy.matrix);

        tmpCol.set(paletteHex[tr.idx % paletteHex.length]);
        crowns.setColorAt(i, tmpCol);
      });
      trunks.instanceMatrix.needsUpdate = true;
      crowns.instanceMatrix.needsUpdate = true;
      if (crowns.instanceColor) crowns.instanceColor.needsUpdate = true;
      g.add(trunks, crowns);
    }

    _buildClouds(g, hexColor, opacity) {
      const THREE = this.THREE;
      const cloudMat = this._trackTheme(new THREE.MeshStandardMaterial({
        color: hexColor, roughness: 0.92, flatShading: true, transparent: true, opacity
      }));
      const puffGeo = this._trackTheme(new THREE.IcosahedronGeometry(0.30, 0));

      const specs = [
        { x: -6.2, y: 2.75, z: -5.0, s: 1.05, spd: 0.16, ph: 0.0 },
        { x: -0.8, y: 2.65, z: -5.4, s: 0.92, spd: 0.12, ph: 1.7 },
        { x:  2.8, y: 2.85, z: -5.2, s: 1.00, spd: 0.14, ph: 3.1 },
        { x: -7.4, y: 2.45, z:  0.2, s: 0.80, spd: 0.13, ph: 2.3 }
      ];

      for (const c of specs) {
        const cg = new THREE.Group();
        const p1 = new THREE.Mesh(puffGeo, cloudMat);
        const p2 = new THREE.Mesh(puffGeo, cloudMat);
        p2.position.set(-0.26, -0.05, 0.04); p2.scale.setScalar(0.76);
        const p3 = new THREE.Mesh(puffGeo, cloudMat);
        p3.position.set(0.28, -0.04, -0.04); p3.scale.setScalar(0.82);
        cg.add(p1, p2, p3);
        cg.scale.setScalar(c.s);
        cg.position.set(c.x, c.y, c.z);
        g.add(cg);
        this.clouds.push({ group: cg, baseX: c.x, baseY: c.y, baseZ: c.z, spd: c.spd, ph: c.ph });
      }
    }

    // ============================================================================
    // 7. RUOTA DELLA FORTUNA 3D & MACCHININE COLLECTOR-GRADE
    // ============================================================================

    _buildWheel3D() {
      const THREE = this.THREE;
      const g = new THREE.Group();
      g.position.set(WHEEL_POS.x, WHEEL_POS.y, WHEEL_POS.z);

      const basePts = [
        new THREE.Vector2(0.01, -0.04),
        new THREE.Vector2(1.42, -0.04),
        new THREE.Vector2(1.38,  0.06),
        new THREE.Vector2(1.30,  0.14),
        new THREE.Vector2(1.22,  0.16),
        new THREE.Vector2(1.18,  0.05),
        new THREE.Vector2(0.01,  0.05)
      ];
      const baseGeo = this._track(new THREE.LatheGeometry(basePts, 36));
      const baseMat = this._track(new THREE.MeshStandardMaterial({
        color: '#0F172A', roughness: 0.30, metalness: 0.58, envMapIntensity: 1.3
      }));
      g.add(new THREE.Mesh(baseGeo, baseMat));

      const rimGold = new THREE.Mesh(
        this._track(new THREE.TorusGeometry(1.30, 0.045, 10, 40)),
        this._track(new THREE.MeshStandardMaterial({ color: '#F59E0B', metalness: 0.85, roughness: 0.22 }))
      );
      rimGold.rotation.x = Math.PI / 2;
      rimGold.position.y = 0.14;
      g.add(rimGold);

      const discGroup = new THREE.Group();
      discGroup.position.y = 0.12;

      const { map, bumpMap } = createWheelTextures(THREE);
      this._track(map);
      this._track(bumpMap);

      const faceGeo = this._track(new THREE.CircleGeometry(1.18, 44));
      faceGeo.rotateX(-Math.PI / 2);
      const faceMat = this._track(new THREE.MeshStandardMaterial({
        map, bumpMap, bumpScale: 0.024, roughness: 0.34, metalness: 0.12, envMapIntensity: 1.25
      }));
      const faceMesh = new THREE.Mesh(faceGeo, faceMat);
      faceMesh.position.y = 0.06;
      discGroup.add(faceMesh);

      const chromeMat = this._track(new THREE.MeshStandardMaterial({
        color: '#F8FAFC', metalness: 0.94, roughness: 0.12, envMapIntensity: 1.5
      }));
      const pegCyl = this._track(new THREE.CylinderGeometry(0.028, 0.032, 0.18, 8));
      const pegCap = this._track(new THREE.SphereGeometry(0.034, 8, 6));
      const slice = (Math.PI * 2) / 10;

      for (let i = 0; i < 10; i++) {
        const a = (i + 0.5) * slice;
        const px = Math.cos(a) * 1.06;
        const pz = Math.sin(a) * 1.06;
        const peg = new THREE.Mesh(pegCyl, chromeMat);
        peg.position.set(px, 0.15, pz);
        const cap = new THREE.Mesh(pegCap, chromeMat);
        cap.position.set(px, 0.24, pz);
        discGroup.add(peg, cap);
      }

      const hubPts = [
        new THREE.Vector2(0.001, 0.06),
        new THREE.Vector2(0.24,  0.06),
        new THREE.Vector2(0.21,  0.16),
        new THREE.Vector2(0.14,  0.24),
        new THREE.Vector2(0.001, 0.27)
      ];
      discGroup.add(new THREE.Mesh(this._track(new THREE.LatheGeometry(hubPts, 20)), chromeMat));

      g.add(discGroup);
      this.wheelDisc = discGroup;

      const bracket = new THREE.Mesh(this._track(new THREE.BoxGeometry(0.18, 0.24, 0.20)), baseMat);
      bracket.position.set(1.36, 0.18, 0);
      g.add(bracket);

      const flapperPivot = new THREE.Group();
      flapperPivot.position.set(1.30, 0.30, 0);
      const flapperShape = new THREE.Shape();
      flapperShape.moveTo(0.04, -0.060);
      flapperShape.lineTo(-0.32, -0.014);
      flapperShape.lineTo(-0.32,  0.014);
      flapperShape.lineTo(0.04,  0.060);
      flapperShape.closePath();
      const flapperGeo = this._track(new THREE.ExtrudeGeometry(flapperShape, {
        depth: 0.046, bevelEnabled: true, bevelSize: 0.01, bevelThickness: 0.01, bevelSegments: 2
      }));
      flapperGeo.rotateX(Math.PI / 2);
      flapperGeo.translate(0, 0.023, 0);

      const flapperMat = this._track(new THREE.MeshStandardMaterial({
        color: '#EF4444', roughness: 0.25, metalness: 0.18, envMapIntensity: 1.3
      }));
      flapperPivot.add(new THREE.Mesh(flapperGeo, flapperMat));
      g.add(flapperPivot);
      this.wheelFlapper = flapperPivot;

      this.scene.add(g);
    }

    _createCarMesh(styleId, colorHex, idxSeed = 0) {
      const THREE = this.THREE;
      const rootGroup = new THREE.Group();
      const chassisGroup = new THREE.Group();
      rootGroup.add(chassisGroup);

      const shadow = new THREE.Mesh(
        this.shared.carShadowGeo,
        this._track(new THREE.MeshBasicMaterial({ map: this.shadowTex, transparent: true, depthWrite: false, opacity: 0.88 }))
      );
      shadow.position.y = 0.01;
      rootGroup.add(shadow);

      const carMeta = (GL.CAR_TYPES || []).find(c => c.id === styleId);
      const pinTex = this._track(createPlayerPinTexture(THREE, colorHex, carMeta?.emoji || '🚗'));
      const pinMat = this._track(new THREE.SpriteMaterial({ map: pinTex, transparent: true, depthTest: false }));
      const pinSprite = new THREE.Sprite(pinMat);
      pinSprite.position.set(0, 0.90, 0);
      pinSprite.scale.set(0.74, 0.74, 1);
      pinSprite.renderOrder = 20;
      rootGroup.add(pinSprite);

      const paintMat = this._track(new THREE.MeshStandardMaterial({
        color: colorHex, metalness: 0.62, roughness: 0.22, envMapIntensity: 1.45
      }));
      const chromeMat = this._track(new THREE.MeshStandardMaterial({
        color: '#F8FAFC', metalness: 0.94, roughness: 0.12, envMapIntensity: 1.55
      }));
      const interiorMat = this._track(new THREE.MeshStandardMaterial({
        color: '#1E293B', roughness: 0.72, metalness: 0.08
      }));
      const seatMat = this._track(new THREE.MeshStandardMaterial({
        color: styleId === 'verde' ? '#92400E' : '#334155', roughness: 0.62, metalness: 0.05
      }));
      const tireMat = this._track(new THREE.MeshStandardMaterial({
        color: '#0F172A', roughness: 0.85, metalness: 0.05
      }));
      const glassMat = this._track(new THREE.MeshStandardMaterial({
        color: '#BAE6FD', transparent: true, opacity: 0.44, roughness: 0.08, metalness: 0.22, envMapIntensity: 1.65
      }));

      chassisGroup.add(new THREE.Mesh(this._track(buildCarBodyGeometry(THREE, styleId)), paintMat));

      const skirtGeo = this._track(new THREE.BoxGeometry(0.03, 0.04, 0.42));
      for (const sx of [-0.235, 0.235]) {
        const sk = new THREE.Mesh(skirtGeo, interiorMat);
        sk.position.set(sx, 0.075, 0);
        const mir = new THREE.Mesh(this.shared.mirrorGeo, paintMat);
        mir.position.set(sx * 1.08, 0.24, 0.16);
        chassisGroup.add(sk, mir);
      }

      const grille = new THREE.Mesh(this._track(new THREE.BoxGeometry(0.24, 0.065, 0.03)), chromeMat);
      grille.position.set(0, 0.11, 0.465);
      chassisGroup.add(grille);

      for (const ex of [-0.11, 0.11]) {
        const pipe = new THREE.Mesh(this.shared.exhaustGeo, chromeMat);
        pipe.position.set(ex, 0.08, -0.46);
        chassisGroup.add(pipe);
      }

      for (const [sx, sz, scY] of [[-0.095, 0.02, 1.0], [0.095, 0.02, 1.0], [-0.095, -0.13, 0.88], [0.095, -0.13, 0.88]]) {
        const seat = new THREE.Mesh(this.shared.seatGeo, seatMat);
        seat.position.set(sx, 0.17, sz);
        seat.scale.y = scY;
        const hr = new THREE.Mesh(this.shared.headrestGeo, seatMat);
        hr.position.set(sx, 0.245 * scY, sz - 0.02);
        chassisGroup.add(seat, hr);
      }

      const fenderGeo = this._track(new THREE.TorusGeometry(0.118, 0.028, 6, 14, Math.PI));
      fenderGeo.rotateY(Math.PI / 2);
      for (const [fx, fz] of [[-0.228, 0.24], [0.228, 0.24], [-0.228, -0.24], [0.228, -0.24]]) {
        const f = new THREE.Mesh(fenderGeo, paintMat);
        f.position.set(fx, 0.10, fz);
        chassisGroup.add(f);
      }

      if (styleId === 'rossa' || styleId === 'gialla') {
        const wing = new THREE.Mesh(this._track(new THREE.BoxGeometry(0.46, 0.024, 0.085)), paintMat);
        wing.position.set(0, 0.29, -0.41);
        const strutGeo = this._track(new THREE.BoxGeometry(0.024, 0.07, 0.05));
        const sL = new THREE.Mesh(strutGeo, interiorMat); sL.position.set(-0.14, 0.25, -0.40);
        const sR = new THREE.Mesh(strutGeo, interiorMat); sR.position.set( 0.14, 0.25, -0.40);
        chassisGroup.add(wing, sL, sR);
      } else {
        const rollbar = new THREE.Mesh(this._track(new THREE.TorusGeometry(0.18, 0.015, 6, 14, Math.PI)), chromeMat);
        rollbar.position.set(0, 0.21, -0.22);
        chassisGroup.add(rollbar);
      }

      const lampGeo = this._track(new THREE.SphereGeometry(0.042, 8, 8));
      const headLampMat = this._track(new THREE.MeshStandardMaterial({
        color: '#FEF9C3', emissive: '#FDE047', emissiveIntensity: 0.55, roughness: 0.15
      }));
      const tailLampMat = this._track(new THREE.MeshStandardMaterial({
        color: '#EF4444', emissive: '#DC2626', emissiveIntensity: 0.65, roughness: 0.2
      }));
      for (const lx of [-0.14, 0.14]) {
        const fLamp = new THREE.Mesh(lampGeo, headLampMat);
        fLamp.position.set(lx, 0.15, 0.45);
        const rLamp = new THREE.Mesh(lampGeo, tailLampMat);
        rLamp.scale.set(1.1, 0.7, 0.6);
        rLamp.position.set(lx, 0.16, -0.45);
        chassisGroup.add(fLamp, rLamp);
      }

      const bumperGeo = this._track(new THREE.CylinderGeometry(0.022, 0.022, 0.44, 8));
      bumperGeo.rotateZ(Math.PI / 2);
      const bFront = new THREE.Mesh(bumperGeo, chromeMat);
      bFront.position.set(0, 0.09, 0.47);
      const bRear = new THREE.Mesh(bumperGeo, chromeMat);
      bRear.position.set(0, 0.09, -0.47);
      chassisGroup.add(bFront, bRear);

      const wsGroup = new THREE.Group();
      wsGroup.position.set(0, 0.255, 0.19);
      wsGroup.rotation.x = -0.42;
      wsGroup.add(new THREE.Mesh(this._track(new THREE.BoxGeometry(0.39, 0.15, 0.022)), glassMat));
      const wsTop = new THREE.Mesh(this._track(new THREE.BoxGeometry(0.42, 0.02, 0.03)), chromeMat);
      wsTop.position.y = 0.08;
      wsGroup.add(wsTop);
      chassisGroup.add(wsGroup);

      const col = new THREE.Mesh(this.shared.steerColGeo, interiorMat);
      col.position.set(-0.095, 0.20, 0.15);
      col.rotation.x = 0.7;
      const steerWheel = new THREE.Mesh(this.shared.steerWheelGeo, interiorMat);
      steerWheel.position.set(-0.095, 0.23, 0.11);
      steerWheel.rotation.x = 0.55;
      chassisGroup.add(col, steerWheel);

      const frontSteerPivots = [];
      const wheelSpinners = [];
      const wheelDefs = [
        { x: -0.238, z:  0.24, front: true },
        { x:  0.238, z:  0.24, front: true },
        { x: -0.238, z: -0.24, front: false },
        { x:  0.238, z: -0.24, front: false }
      ];

      for (const wd of wheelDefs) {
        const steerPivot = new THREE.Group();
        steerPivot.position.set(wd.x, WHEEL_RADIUS, wd.z);

        const spinGroup = new THREE.Group();
        spinGroup.add(
          new THREE.Mesh(this.shared.tireGeo, tireMat),
          new THREE.Mesh(this.shared.rimGeo, chromeMat),
          new THREE.Mesh(this.shared.spokeGeo, paintMat),
          new THREE.Mesh(this.shared.spokeGeo2, paintMat)
        );
        steerPivot.add(spinGroup);
        rootGroup.add(steerPivot);

        if (wd.front) frontSteerPivots.push(steerPivot);
        wheelSpinners.push(spinGroup);
      }

      const pegSlots = [
        { x: -0.095, z:  0.04, color: '#38BDF8', scale: 1.00 },
        { x:  0.095, z:  0.04, color: '#F472B6', scale: 1.00 },
        { x: -0.115, z: -0.09, color: '#FBBF24', scale: 0.84 },
        { x:  0.115, z: -0.09, color: '#34D399', scale: 0.84 },
        { x: -0.115, z: -0.19, color: '#F472B6', scale: 0.84 },
        { x:  0.115, z: -0.19, color: '#60A5FA', scale: 0.84 }
      ];

      const pegs = pegSlots.map((slot, idx) => {
        const sock = new THREE.Mesh(this.shared.socketGeo, interiorMat);
        sock.position.set(slot.x, 0.145, slot.z);
        chassisGroup.add(sock);

        const pMat = this._track(new THREE.MeshStandardMaterial({
          color: slot.color, roughness: 0.28, metalness: 0.12, envMapIntensity: 1.3
        }));
        const peg = new THREE.Mesh(this.shared.pegGeo, pMat);
        peg.position.set(slot.x, 0.145, slot.z);
        peg.scale.setScalar(slot.scale);
        peg.visible = idx === 0;
        chassisGroup.add(peg);
        return { mesh: peg, baseScale: slot.scale, baseY: 0.145, visible: idx === 0 };
      });

      return {
        group: rootGroup,
        chassis: chassisGroup,
        pin: pinSprite,
        shadow,
        pegs,
        frontSteerPivots,
        wheelSpinners,
        heading: 0,
        roadPitch: 0,
        steerAngle: 0,
        wheelSpin: 0,
        suspPitch: 0,
        suspPitchVel: 0,
        suspRoll: 0,
        suspY: 0,
        suspYVel: 0,
        idlePhase: idxSeed * 2.1
      };
    }

    updateCarPegs(playerId, familyCount) {
      const entry = this.cars.get(playerId);
      if (!entry) return;

      let spouseOn = false;
      let childrenCount = 0;

      if (typeof familyCount === 'number') {
        const total = Math.max(1, Math.min(6, Math.round(familyCount)));
        spouseOn = total >= 2;
        childrenCount = Math.max(0, total - 2);
      } else if (familyCount && typeof familyCount === 'object') {
        spouseOn = !!familyCount.spouse;
        childrenCount = Math.max(0, Math.min(4, Math.round(familyCount.children || 0)));
      }

      const desired = [
        true, spouseOn,
        childrenCount >= 1, childrenCount >= 2,
        childrenCount >= 3, childrenCount >= 4
      ];

      const now = performance.now();
      entry.pegs.forEach((p, idx) => {
        const wasVis = p.visible;
        const nextVis = desired[idx];
        p.visible = nextVis;
        p.mesh.visible = nextVis;

        if (!wasVis && nextVis) {
          p.mesh.scale.setScalar(0.01);
          p.mesh.position.y = p.baseY + 0.28;
          this.pegAnims.push({ peg: p, start: now + idx * 70, duration: 460 });
        } else if (nextVis) {
          p.mesh.scale.setScalar(p.baseScale);
          p.mesh.position.y = p.baseY;
        }
      });
    }

    _computeParkingOffset(slotIdx, totalOnTile, heading, outVec) {
      let lat = 0;
      let lon = 0;
      if (totalOnTile > 1) {
        const col = slotIdx % 2;
        const row = Math.floor(slotIdx / 2);
        lat = col === 0 ? -0.22 : 0.22;
        lon = totalOnTile > 2 ? (row === 0 ? 0.20 : -0.20) : 0;
      }
      const cosH = Math.cos(heading);
      const sinH = Math.sin(heading);
      outVec.set(cosH * lat + sinH * lon, 0, -sinH * lat + cosH * lon);
      return outVec;
    }

    syncState(state) {
      if (!this.scene || !state?.players) return;

      const byTile = new Map();
      state.players.forEach((p, idx) => {
        if (!this.cars.has(p.id)) {
          const built = this._createCarMesh(p.token || 'rossa', p.color || '#EF4444', idx);
          this.scene.add(built.group);
          this.cars.set(p.id, { ...built, tileId: p.tileId });
        }
        this.updateCarPegs(p.id, { spouse: !!p.spouse, children: p.children || 0 });
        if (!byTile.has(p.tileId)) byTile.set(p.tileId, []);
        byTile.get(p.tileId).push(p.id);
      });

      for (const p of state.players) {
        if (this.carAnim && this.carAnim.playerId === p.id) continue;
        const entry = this.cars.get(p.id);
        const tf = this.tileTransforms.get(p.tileId);
        const tile = BOARD_TILES[p.tileId] || BOARD_TILES[0];
        const list = byTile.get(p.tileId) || [p.id];
        const idx = list.indexOf(p.id);
        const heading = tf ? tf.yaw : entry.heading;

        this._computeParkingOffset(idx, list.length, heading, this._v1);
        entry.group.position.set(tile.x + this._v1.x, getRoadDeckY(tile.id) + 0.016, tile.z + this._v1.z);
        entry.group.rotation.order = 'YXZ';
        entry.group.rotation.set(0, heading, 0);
        entry.heading = heading;
        entry.roadPitch = 0;
        entry.tileId = p.tileId;
      }
    }

    spinWheel(targetNumber = null) {
      return this.spinWheelAnimation(targetNumber);
    }

    spinWheelAnimation(targetValue = null) {
      const result = (targetValue >= 1 && targetValue <= 10)
        ? Math.round(targetValue)
        : (Math.floor(Math.random() * 10) + 1);

      this.focusWheel();

      const slice = (Math.PI * 2) / 10;
      const exactTarget = (result - 1) * slice;
      const startAngle = this.wheelAngle;
      const twoPi = Math.PI * 2;
      const normCur = ((startAngle % twoPi) + twoPi) % twoPi;
      let delta = exactTarget - normCur;
      if (delta <= 0.1) delta += twoPi;
      const fullTurns = twoPi * (5 + Math.floor(Math.random() * 2));
      const endAngle = startAngle + fullTurns + delta;

      return new Promise(resolve => {
        this.wheelAnim = {
          start: performance.now(),
          duration: 2150,
          startAngle,
          endAngle,
          result,
          resolve
        };
      });
    }

    animateCarMove(playerId, path) {
      return this.moveCarStepByStep(playerId, path);
    }

    moveCarStepByStep(playerId, path) {
      const entry = this.cars.get(playerId);
      if (!entry || !path || path.length < 2) return Promise.resolve();

      const THREE = this.THREE;
      const pts = [];
      pts.push(entry.group.position.clone());
      for (let i = 1; i < path.length; i++) {
        const t = BOARD_TILES[path[i]];
        if (t) pts.push(new THREE.Vector3(t.x, getRoadDeckY(t.id) + 0.016, t.z));
      }

      const destId = path[path.length - 1];
      const destTile = BOARD_TILES[destId];
      let occupants = 0;
      for (const [cid, car] of this.cars.entries()) {
        if (cid !== playerId && car.tileId === destId) occupants++;
      }
      if (occupants > 0 && destTile) {
        const tf = this.tileTransforms.get(destId);
        const endHeading = tf ? tf.yaw : 0;
        const parkOff = new THREE.Vector3();
        this._computeParkingOffset(occupants, occupants + 1, endHeading, parkOff);
        pts[pts.length - 1].add(parkOff);
      }

      const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal', 0.35);
      const totalLength = Math.max(0.1, curve.getLength());
      const duration = Math.max(540, (path.length - 1) * 260);

      return new Promise(resolve => {
        this.carAnim = {
          playerId, entry, destId, curve, totalLength,
          start: performance.now(), duration, prevU: 0, resolve
        };
      });
    }

    focusOverview() {
      this._camGoalTarget?.set(0, 0.2, 0.2);
      this.orbit.goalTheta = 0.10;
      this.orbit.goalPhi = 0.84;
      this.orbit.goalRadius = 16.4;
    }

    focusWheel() {
      this._camGoalTarget?.set(WHEEL_POS.x, WHEEL_POS.y + 0.2, WHEEL_POS.z);
      this.orbit.goalRadius = 5.6;
      this.orbit.goalPhi = 0.68;
    }

    focusTile(tileId) {
      const tile = BOARD_TILES[tileId];
      if (!tile || !this._camGoalTarget) return;
      this._camGoalTarget.set(tile.x, getRoadDeckY(tileId) + 0.15, tile.z);
      this.orbit.goalRadius = 7.8;
      this.orbit.goalPhi = 0.80;
    }

    _bindControls() {
      const el = this.renderer.domElement;
      el.style.touchAction = 'none';

      this._onPointerDown = (e) => {
        this._pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (this._pointers.size === 1) {
          this._isDragging = true;
          this._lastX = e.clientX;
          this._lastY = e.clientY;
        }
      };
      this._onPointerMove = (e) => {
        if (!this._pointers.has(e.pointerId)) return;
        this._pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (this._pointers.size === 2) {
          const pts = Array.from(this._pointers.values());
          const d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
          if (this._lastPinch > 0) {
            this.orbit.goalRadius = Math.max(5.0, Math.min(24, this.orbit.goalRadius - (d - this._lastPinch) * 0.03));
          }
          this._lastPinch = d;
        } else if (this._isDragging) {
          const dx = e.clientX - this._lastX;
          const dy = e.clientY - this._lastY;
          this._lastX = e.clientX;
          this._lastY = e.clientY;
          this.orbit.goalTheta -= dx * 0.007;
          this.orbit.goalPhi = Math.max(0.32, Math.min(1.30, this.orbit.goalPhi - dy * 0.006));
        }
      };
      this._onPointerUp = (e) => {
        this._pointers.delete(e.pointerId);
        if (this._pointers.size < 2) this._lastPinch = 0;
        if (this._pointers.size === 0) this._isDragging = false;
      };
      this._onWheel = (e) => {
        e.preventDefault();
        this.orbit.goalRadius = Math.max(5.0, Math.min(24, this.orbit.goalRadius + e.deltaY * 0.01));
      };

      el.addEventListener('pointerdown', this._onPointerDown);
      el.addEventListener('pointermove', this._onPointerMove);
      el.addEventListener('pointerup', this._onPointerUp);
      el.addEventListener('pointercancel', this._onPointerUp);
      el.addEventListener('wheel', this._onWheel, { passive: false });
    }

    _handleResize() {
      if (!this.renderer || !this.camera) return;
      const w = this.container.clientWidth || window.innerWidth;
      const h = this.container.clientHeight || window.innerHeight;
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h);
    }

    _animate(now) {
      if (this.disposed) return;
      this.rafId = requestAnimationFrame(this._loop);

      const dt = Math.min(0.05, Math.max(0.001, (now - this.lastFrameTime) * 0.001));
      this.lastFrameTime = now;
      const tSec = now * 0.001;

      // Nuvole morbide
      for (let i = 0; i < this.clouds.length; i++) {
        const c = this.clouds[i];
        c.group.position.x = c.baseX + Math.sin(tSec * c.spd + c.ph) * 0.65;
        c.group.position.y = c.baseY + Math.cos(tSec * c.spd * 1.4 + c.ph) * 0.08;
      }

      // Pale eoliche
      for (let i = 0; i < this.windBlades.length; i++) {
        this.windBlades[i].rotation.z -= dt * (1.8 + i * 0.15);
      }

      // Acqua corrente, cascate e colate di lava (UV scroll fluido verso valle)
      for (let i = 0; i < this.animFluids.length; i++) {
        this.animFluids[i].tex.offset.y -= dt * this.animFluids[i].speed;
      }
      for (let i = 0; i < this.animRivers.length; i++) {
        this.animRivers[i].tex.offset.x += dt * this.animRivers[i].speed;
      }

      // Anelli di schiuma espandenti nei bacini
      for (let i = 0; i < this.splashRings.length; i++) {
        const sr = this.splashRings[i];
        const p = (tSec * 0.85 + sr.phase) % 1;
        const sc = sr.baseScale * (0.55 + p * 1.15);
        sr.mesh.scale.set(sc, sc, 1);
        sr.mesh.material.opacity = (1 - p) * 0.65;
      }

      // Vapore, scintille laviche e fuochi fatui ascendenti (zero GC)
      for (let i = 0; i < this.risingFx.length; i++) {
        const fx = this.risingFx[i];
        const p = (tSec * fx.speed + fx.phase) % 1;
        fx.mesh.position.set(
          fx.baseX + Math.sin(tSec * 2.4 + fx.phase * 6) * 0.08,
          fx.baseY + p * fx.maxH,
          fx.baseZ + Math.cos(tSec * 2.1 + fx.phase * 6) * 0.08
        );
        const s = Math.sin(p * Math.PI) * 1.1;
        fx.mesh.scale.setScalar(Math.max(0.01, s));
      }

      // Barchette 3D sul fiume nella mappa Città (dondolio + navigazione ellittica)
      for (let i = 0; i < this.floatingBoats.length; i++) {
        const bt = this.floatingBoats[i];
        const bob = Math.sin(tSec * bt.bobSpeed + bt.phase) * 0.012;
        if (bt.cruiseSpeed > 0) {
          const ang = tSec * bt.cruiseSpeed + bt.phase;
          const nx = bt.baseX + Math.cos(ang) * bt.cruiseRx;
          const nz = bt.baseZ + Math.sin(ang) * bt.cruiseRz;
          const dx = -Math.sin(ang) * bt.cruiseRx;
          const dz =  Math.cos(ang) * bt.cruiseRz;
          bt.group.position.set(nx, bt.baseY + bob, nz);
          bt.group.rotation.y = Math.atan2(dx, dz);
        } else {
          bt.group.position.y = bt.baseY + bob;
          bt.group.rotation.y = bt.baseRotY + Math.sin(tSec * 0.85 + bt.phase) * 0.06;
        }
        bt.body.rotation.z = Math.sin(tSec * bt.bobSpeed * 0.9 + bt.phase) * 0.065;
        bt.body.rotation.x = Math.cos(tSec * bt.bobSpeed * 0.7 + bt.phase) * 0.042;
      }

      // Fantasmi 3D fluttuanti nella Valle Stregata
      for (let i = 0; i < this.floatingGhosts.length; i++) {
        const gh = this.floatingGhosts[i];
        const ang = tSec * gh.speed + gh.phase;
        const nx = gh.baseX + Math.cos(ang) * gh.rx;
        const nz = gh.baseZ + Math.sin(ang * 2) * gh.rz * 0.6;
        const dx = -Math.sin(ang) * gh.rx;
        const dz = Math.cos(ang * 2) * gh.rz * 1.2;
        gh.group.position.set(nx, gh.baseY + Math.sin(tSec * 2.8 + gh.phase) * 0.14, nz);
        gh.group.rotation.y = Math.atan2(dx, dz);
      }

      // Pulsazione incandescente lava e fiamme
      for (let i = 0; i < this.lavaMaterials.length; i++) {
        this.lavaMaterials[i].emissiveIntensity = 1.10 + Math.sin(tSec * 3.2 + i) * 0.25;
      }

      if (this.lighthouseBeam) {
        this.lighthouseBeam.rotation.y += dt * 1.1;
      }
      if (this.helipadBeacon) {
        this.helipadBeacon.visible = Math.sin(tSec * 6.0) > 0;
      }

      // Animazione Ruota 3D + Flapper
      if (this.wheelAnim && this.wheelDisc) {
        const wa = this.wheelAnim;
        const t = Math.min(1, (now - wa.start) / wa.duration);
        let ease;
        if (t < 0.92) {
          const u = t / 0.92;
          ease = (1 - Math.pow(1 - u, 3.2)) * 1.006;
        } else {
          const u = (t - 0.92) / 0.08;
          ease = 1.006 - 0.006 * (u * u * (3 - 2 * u));
        }

        const prevAngle = this.wheelAngle;
        this.wheelAngle = wa.startAngle + (wa.endAngle - wa.startAngle) * ease;
        this.wheelDisc.rotation.y = this.wheelAngle;

        if (this.wheelFlapper) {
          const slice = (Math.PI * 2) / 10;
          const pegPos = ((this.wheelAngle / slice) - 0.5) % 1;
          const frac = pegPos < 0 ? pegPos + 1 : pegPos;
          const distToPeg = Math.min(frac, 1 - frac);
          const speed = Math.abs(this.wheelAngle - prevAngle);
          const targetDeflect = distToPeg < 0.16
            ? -Math.min(0.68, (0.16 - distToPeg) * 4.5 * (0.45 + Math.min(1, speed * 14)))
            : 0;
          this.flapperAngle += (targetDeflect - this.flapperAngle) * 0.45;
          this.wheelFlapper.rotation.y = this.flapperAngle;
        }

        if (t >= 1) {
          this.wheelAngle = wa.endAngle;
          this.wheelDisc.rotation.y = this.wheelAngle;
          if (this.wheelFlapper) this.wheelFlapper.rotation.y = 0;
          this.flapperAngle = 0;
          this.wheelAnim = null;
          wa.resolve(wa.result);
        }
      }

      // Movimento realistico automobili
      if (this.carAnim) {
        const a = this.carAnim;
        const car = a.entry;
        const t = Math.min(1, (now - a.start) / a.duration);

        const u = t * t * t * (t * (t * 6 - 15) + 10);
        const vNorm = 30 * t * t * (1 - t) * (1 - t);
        const aNorm = 60 * t * (1 - t) * (1 - 2 * t);

        const ds = Math.max(0, (u - a.prevU) * a.totalLength);
        a.prevU = u;

        car.wheelSpin += ds / WHEEL_RADIUS;
        for (let w = 0; w < car.wheelSpinners.length; w++) {
          car.wheelSpinners[w].rotation.x = car.wheelSpin;
        }

        a.curve.getPointAt(u, this._v1);
        const uAhead = Math.min(1, u + 0.032);
        const uSteer = Math.min(1, u + 0.075);
        a.curve.getPointAt(uAhead, this._v2);
        a.curve.getPointAt(uSteer, this._v3);

        car.group.position.copy(this._v1);

        if (u < 0.992) {
          this._v4.subVectors(this._v2, this._v1);
        } else {
          a.curve.getTangentAt(1, this._v4);
        }
        const horiz = Math.max(0.001, Math.hypot(this._v4.x, this._v4.z));
        const targetYaw = Math.atan2(this._v4.x, this._v4.z);
        const targetRoadPitch = -Math.atan2(this._v4.y, horiz);

        car.heading += shortestAngleDelta(car.heading, targetYaw) * Math.min(1, dt * 14);
        car.roadPitch += (targetRoadPitch - car.roadPitch) * Math.min(1, dt * 12);

        car.group.rotation.order = 'YXZ';
        car.group.rotation.y = car.heading;
        car.group.rotation.x = car.roadPitch;

        const steerYaw = Math.atan2(this._v3.x - this._v1.x, this._v3.z - this._v1.z);
        const rawSteer = shortestAngleDelta(car.heading, steerYaw);
        const clampedSteer = Math.max(-0.52, Math.min(0.52, rawSteer * 1.45));
        car.steerAngle += (clampedSteer - car.steerAngle) * Math.min(1, dt * 14);

        const targetSuspPitch = Math.max(-0.085, Math.min(0.11, -aNorm * 0.016));
        const targetSuspRoll = Math.max(-0.14, Math.min(0.14, car.steerAngle * Math.min(1.2, vNorm * 0.75) * 0.28));
        const targetSuspY = -Math.min(0.018, Math.abs(aNorm) * 0.0025);

        car.suspPitch += (targetSuspPitch - car.suspPitch) * Math.min(1, dt * 11);
        car.suspRoll += (targetSuspRoll - car.suspRoll) * Math.min(1, dt * 10);
        car.suspY += (targetSuspY - car.suspY) * Math.min(1, dt * 11);

        this._camGoalTarget.set(this._v1.x, this._v1.y + 0.15, this._v1.z);

        if (t >= 1) {
          car.tileId = a.destId;
          car.suspPitchVel += 0.95;
          car.suspYVel -= 0.22;
          const res = a.resolve;
          this.carAnim = null;
          res();
        }
      }

      const springK = 88.0;
      const springDamp = 9.5;
      for (const car of this.cars.values()) {
        const isDriving = this.carAnim && this.carAnim.entry === car;
        if (!isDriving) {
          const fPitch = -springK * car.suspPitch - springDamp * car.suspPitchVel;
          car.suspPitchVel += fPitch * dt;
          car.suspPitch += car.suspPitchVel * dt;

          const fY = -springK * car.suspY - springDamp * car.suspYVel;
          car.suspYVel += fY * dt;
          car.suspY += car.suspYVel * dt;

          car.suspRoll += (0 - car.suspRoll) * Math.min(1, dt * 9);
          car.steerAngle += (0 - car.steerAngle) * Math.min(1, dt * 10);
        }

        const idleY = Math.sin(now * 0.036 + car.idlePhase) * 0.0022;
        const idleRoll = Math.cos(now * 0.029 + car.idlePhase) * 0.0028;

        car.chassis.position.y = car.suspY + idleY;
        car.chassis.rotation.x = car.suspPitch;
        car.chassis.rotation.z = car.suspRoll + idleRoll;

        if (car.pin) {
          car.pin.position.y = 0.88 + Math.sin(tSec * 3.0 + car.idlePhase) * 0.06;
        }

        for (let f = 0; f < car.frontSteerPivots.length; f++) {
          car.frontSteerPivots[f].rotation.y = car.steerAngle;
        }
      }

      for (let i = this.pegAnims.length - 1; i >= 0; i--) {
        const pa = this.pegAnims[i];
        if (now < pa.start) continue;
        const t = Math.min(1, (now - pa.start) / pa.duration);
        const overshoot = 1 + Math.sin(t * Math.PI) * 0.28 * (1 - t);
        const s = pa.peg.baseScale * Math.min(1.22, t * 1.15) * overshoot;
        pa.peg.mesh.scale.setScalar(t >= 1 ? pa.peg.baseScale : Math.max(0.01, s));
        pa.peg.mesh.position.y = pa.peg.baseY + (1 - t) * (1 - t) * 0.28;
        if (t >= 1) {
          pa.peg.mesh.scale.setScalar(pa.peg.baseScale);
          pa.peg.mesh.position.y = pa.peg.baseY;
          this.pegAnims.splice(i, 1);
        }
      }

      this.orbit.theta += (this.orbit.goalTheta - this.orbit.theta) * 0.1;
      this.orbit.phi += (this.orbit.goalPhi - this.orbit.phi) * 0.1;
      this.orbit.radius += (this.orbit.goalRadius - this.orbit.radius) * 0.1;
      this._camTarget.lerp(this._camGoalTarget, 0.1);

      const sinPhi = Math.sin(this.orbit.phi);
      this.camera.position.set(
        this._camTarget.x + this.orbit.radius * sinPhi * Math.sin(this.orbit.theta),
        this._camTarget.y + this.orbit.radius * Math.cos(this.orbit.phi),
        this._camTarget.z + this.orbit.radius * sinPhi * Math.cos(this.orbit.theta)
      );
      this.camera.lookAt(this._camTarget);
      this.renderer.render(this.scene, this.camera);
    }

    dispose() {
      this.disposed = true;
      cancelAnimationFrame(this.rafId);
      window.removeEventListener('resize', this._onResize);

      const el = this.renderer?.domElement;
      if (el) {
        el.removeEventListener('pointerdown', this._onPointerDown);
        el.removeEventListener('pointermove', this._onPointerMove);
        el.removeEventListener('pointerup', this._onPointerUp);
        el.removeEventListener('pointercancel', this._onPointerUp);
        el.removeEventListener('wheel', this._onWheel);
      }

      for (const d of this._themeDisposables) {
        try { d.dispose?.(); } catch (_) {}
      }
      this._themeDisposables.length = 0;

      for (const d of this._disposables) {
        try { d.dispose?.(); } catch (_) {}
      }
      this._disposables.length = 0;

      if (this.envRT) {
        try { this.envRT.dispose(); } catch (_) {}
        this.envRT = null;
      }

      this.tileTransforms.clear();
      this.roadSamples.length = 0;
      this.clouds.length = 0;
      this.windBlades.length = 0;
      this.animFluids.length = 0;
      this.animRivers.length = 0;
      this.splashRings.length = 0;
      this.risingFx.length = 0;
      this.floatingGhosts.length = 0;
      this.floatingBoats.length = 0;
      this.lavaMaterials.length = 0;
      this.pegAnims.length = 0;
      this.cars.clear();

      if (this.renderer) {
        this.renderer.dispose();
        if (this.renderer.domElement?.parentNode) {
          this.renderer.domElement.remove();
        }
        this.renderer = null;
      }
    }

    destroy() { this.dispose(); }
  }

  GL.LifeScene3D = LifeScene3D;
})(window);
