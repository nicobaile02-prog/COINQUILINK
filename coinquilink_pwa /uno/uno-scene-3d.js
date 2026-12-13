(function (root) {
  const U = (root.UNO3D = root.UNO3D || {});
  const { COLORS, cardSymbol } = U;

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
          try { await loadScript(url); if (root.THREE) return root.THREE; } catch (_) {}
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

  const TABLE_Y = 0.16;
  const CARD_W = 0.94;
  const CARD_H = 1.40;
  const CARD_R = 0.105;
  const CARD_THICK = 0.018;
  const MAX_DISCARD_VISIBLE = 12;

  const DISCARD_POS = { x: 0.0, y: TABLE_Y, z: 0.10 };
  const DRAW_POS = { x: -2.45, y: TABLE_Y, z: -1.75 };

  function cardSeed(card, fallbackIdx) {
    const str = String(card?.id || fallbackIdx);
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0) / 4294967295;
  }

  // ============================================================================
  // 1. STUDIO ENVIRONMENT, SFONDO RADIALE CREMISI, TAVOLO SFACCETTATO & FRECCE
  // ============================================================================

  function createStudioEnvironment(THREE, renderer) {
    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();

    const envScene = new THREE.Scene();
    envScene.background = new THREE.Color(0x3a0909);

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

    addPanel(0xfffbeb, 2.8,  7, 13,  7, 11, 11);
    addPanel(0xffedd5, 1.9, -8, 10, -6, 12,  8);
    addPanel(0xfef08a, 1.5,  0, 15, -9, 12,  6);
    addPanel(0x7f1d1d, 0.9,  0, -8,  0, 18, 18);

    const rt = pmrem.fromScene(envScene, 0.04);
    envScene.traverse(o => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) o.material.dispose();
    });
    pmrem.dispose();
    return rt;
  }

  function createCrimsonBackdropTexture(THREE) {
    const S = 512;
    const c = document.createElement('canvas');
    c.width = S; c.height = S;
    const ctx = c.getContext('2d');
    const g = ctx.createRadialGradient(S * 0.5, S * 0.48, S * 0.05, S * 0.5, S * 0.5, S * 0.72);
    g.addColorStop(0.0, '#D9461F');
    g.addColorStop(0.35, '#991B1B');
    g.addColorStop(0.75, '#5C0D0D');
    g.addColorStop(1.0, '#2B0606');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, S, S);
    const tex = new THREE.CanvasTexture(c);
    setSRGB(tex, THREE);
    return tex;
  }

  function createContactShadowTexture(THREE) {
    const c = document.createElement('canvas');
    c.width = 128; c.height = 128;
    const ctx = c.getContext('2d');
    const g = ctx.createRadialGradient(64, 64, 6, 64, 64, 62);
    g.addColorStop(0.0, 'rgba(30, 6, 6, 0.56)');
    g.addColorStop(0.55, 'rgba(30, 6, 6, 0.24)');
    g.addColorStop(1.0, 'rgba(30, 6, 6, 0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    const tex = new THREE.CanvasTexture(c);
    tex.needsUpdate = true;
    return tex;
  }

  // Texture tavolo circolare lucido a sfaccettature geometriche triangolari (low-poly facets)
  function createFacetedTableTexture(THREE) {
    const S = 1024;
    const cx = S / 2;
    const cy = S / 2;
    const c = document.createElement('canvas');
    c.width = S; c.height = S;
    const ctx = c.getContext('2d');

    ctx.fillStyle = '#C2410C';
    ctx.fillRect(0, 0, S, S);

    // Anelli concentrici di vertici leggermente perturbati per triangoli low-poly nitidi
    const rings = [
      { r: 0, n: 1 },
      { r: S * 0.14, n: 8 },
      { r: S * 0.29, n: 14 },
      { r: S * 0.44, n: 20 },
      { r: S * 0.54, n: 24 }
    ];

    const palette = [
      '#F97316', '#EA580C', '#FB923C', '#DC2626',
      '#F59E0B', '#EF4444', '#C2410C', '#FDBA74'
    ];

    const pts = rings.map((rg, ri) => {
      const arr = [];
      for (let i = 0; i < rg.n; i++) {
        const a = (i / rg.n) * Math.PI * 2 + (ri % 2) * (Math.PI / rg.n);
        const jitterR = ri === 0 ? 0 : (Math.sin(ri * 17 + i * 9) * 14);
        const rr = rg.r + jitterR;
        arr.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]);
      }
      return arr;
    });

    let triIdx = 0;
    const drawTri = (p1, p2, p3) => {
      ctx.beginPath();
      ctx.moveTo(p1[0], p1[1]);
      ctx.lineTo(p2[0], p2[1]);
      ctx.lineTo(p3[0], p3[1]);
      ctx.closePath();
      const baseHex = palette[triIdx % palette.length];
      ctx.fillStyle = baseHex;
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 237, 213, 0.14)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      triIdx++;
    };

    // Centro -> anello 1
    for (let i = 0; i < pts[1].length; i++) {
      drawTri(pts[0][0], pts[1][i], pts[1][(i + 1) % pts[1].length]);
    }
    // Anelli successivi
    for (let r = 1; r < pts.length - 1; r++) {
      const inner = pts[r];
      const outer = pts[r + 1];
      for (let i = 0; i < outer.length; i++) {
        const o1 = outer[i];
        const o2 = outer[(i + 1) % outer.length];
        const iIdx1 = Math.floor((i / outer.length) * inner.length) % inner.length;
        const iIdx2 = Math.floor(((i + 1) / outer.length) * inner.length) % inner.length;
        drawTri(inner[iIdx1], o1, o2);
        if (iIdx1 !== iIdx2) {
          drawTri(inner[iIdx1], o2, inner[iIdx2]);
        }
      }
    }

    // Riflesso caldo radiale centrale + bordatura scura per far risaltare il neon esterno
    const sheen = ctx.createRadialGradient(cx, cy - S * 0.06, S * 0.04, cx, cy, S * 0.50);
    sheen.addColorStop(0.0, 'rgba(255, 247, 237, 0.34)');
    sheen.addColorStop(0.45, 'rgba(251, 146, 60, 0.08)');
    sheen.addColorStop(0.84, 'rgba(185, 28, 28, 0.32)');
    sheen.addColorStop(1.0, 'rgba(127, 29, 29, 0.65)');
    ctx.fillStyle = sheen;
    ctx.fillRect(0, 0, S, S);

    // Sottile anello interno lucido
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(cx, cy, S * 0.455, 0, Math.PI * 2);
    ctx.stroke();

    const tex = new THREE.CanvasTexture(c);
    tex.anisotropy = 4;
    setSRGB(tex, THREE);
    return tex;
  }

  // Texture alpha ad alta nitidezza per le 2 grandi frecce curve bianche sul tavolo
  function createCurvedArrowsTexture(THREE) {
    const S = 1024;
    const cx = S / 2;
    const cy = S / 2;
    const r = S * 0.36;
    const c = document.createElement('canvas');
    c.width = S; c.height = S;
    const ctx = c.getContext('2d');

    const drawOneArrow = (startAng) => {
      const span = Math.PI * 0.70;
      const steps = 48;

      ctx.save();
      ctx.shadowColor = 'rgba(255, 255, 255, 0.65)';
      ctx.shadowBlur = 16;

      // Corpo curvo sfumato dalla coda (alpha 0) alla punta (alpha 0.92)
      for (let i = 0; i < steps; i++) {
        const t0 = i / steps;
        const t1 = (i + 1) / steps;
        const a0 = startAng + t0 * span;
        const a1 = startAng + t1 * span;
        const width = 10 + t1 * 34;
        const alpha = Math.pow(t1, 1.35) * 0.85;

        ctx.beginPath();
        ctx.arc(cx, cy, r, a0, a1 + 0.015);
        ctx.strokeStyle = `rgba(255, 250, 235, ${alpha.toFixed(3)})`;
        ctx.lineWidth = width;
        ctx.lineCap = 'butt';
        ctx.stroke();
      }

      // Punta freccia nitida
      const tipA = startAng + span + 0.08;
      const baseA = startAng + span - 0.03;
      const tx = cx + Math.cos(tipA) * r;
      const ty = cy + Math.sin(tipA) * r;
      const bxOut = cx + Math.cos(baseA) * (r + 48);
      const byOut = cy + Math.sin(baseA) * (r + 48);
      const bxIn = cx + Math.cos(baseA) * (r - 48);
      const byIn = cy + Math.sin(baseA) * (r - 48);

      ctx.beginPath();
      ctx.moveTo(tx, ty);
      ctx.lineTo(bxOut, byOut);
      ctx.lineTo(bxIn, byIn);
      ctx.closePath();
      ctx.fillStyle = 'rgba(255, 252, 240, 0.92)';
      ctx.fill();
      ctx.restore();
    };

    drawOneArrow(0.2);
    drawOneArrow(Math.PI + 0.2);

    const tex = new THREE.CanvasTexture(c);
    tex.anisotropy = 4;
    setSRGB(tex, THREE);
    return tex;
  }

  function createLinenPBRMaps(THREE) {
    const S = 256;
    const cBump = document.createElement('canvas');
    cBump.width = S; cBump.height = S;
    const ctxB = cBump.getContext('2d');
    const cRough = document.createElement('canvas');
    cRough.width = S; cRough.height = S;
    const ctxR = cRough.getContext('2d');

    ctxB.fillStyle = '#808080'; ctxB.fillRect(0, 0, S, S);
    ctxR.fillStyle = '#888888'; ctxR.fillRect(0, 0, S, S);

    for (let i = 0; i < S; i += 4) {
      ctxB.fillStyle = (i % 8 === 0) ? 'rgba(255,255,255,0.16)' : 'rgba(0,0,0,0.12)';
      ctxB.fillRect(i, 0, 2, S); ctxB.fillRect(0, i, S, 2);
      ctxR.fillStyle = (i % 8 === 0) ? 'rgba(255,255,255,0.14)' : 'rgba(0,0,0,0.10)';
      ctxR.fillRect(i, 0, 2, S); ctxR.fillRect(0, i, S, 2);
    }

    const bumpMap = new THREE.CanvasTexture(cBump);
    bumpMap.wrapS = bumpMap.wrapT = THREE.RepeatWrapping;
    bumpMap.repeat.set(3, 4);

    const roughnessMap = new THREE.CanvasTexture(cRough);
    roughnessMap.wrapS = roughnessMap.wrapT = THREE.RepeatWrapping;
    roughnessMap.repeat.set(3, 4);

    return { bumpMap, roughnessMap };
  }

  // Texture retro riflesso sfumato verso il basso (simula riflesso speculare su tavolo lucido)
  function createReflectedBackTexture(THREE, backCanvas) {
    const S = 256;
    const c = document.createElement('canvas');
    c.width = S; c.height = S;
    const ctx = c.getContext('2d');
    ctx.drawImage(backCanvas, 0, 0, S, S);
    // Applica sfumatura alpha verso il basso (destination-in)
    ctx.globalCompositeOperation = 'destination-in';
    const g = ctx.createLinearGradient(0, 0, 0, S);
    g.addColorStop(0.0, 'rgba(255,255,255,0.0)');
    g.addColorStop(0.45, 'rgba(255,255,255,0.45)');
    g.addColorStop(1.0, 'rgba(255,255,255,1.0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, S, S);
    const tex = new THREE.CanvasTexture(c);
    setSRGB(tex, THREE);
    return tex;
  }

  // ============================================================================
  // 2. GEOMETRIA CARTA ARROTONDATA + TEXTURE 512x512 FRONTE / RETRO
  // ============================================================================

  function createRoundedRectShape(THREE, w, h, r) {
    const hw = w / 2, hh = h / 2;
    const s = new THREE.Shape();
    s.moveTo(-hw + r, -hh);
    s.lineTo(hw - r, -hh);
    s.quadraticCurveTo(hw, -hh, hw, -hh + r);
    s.lineTo(hw, hh - r);
    s.quadraticCurveTo(hw, hh, hw - r, hh);
    s.lineTo(-hw + r, hh);
    s.quadraticCurveTo(-hw, hh, -hw, hh - r);
    s.lineTo(-hw, -hh + r);
    s.quadraticCurveTo(-hw, -hh, -hw + r, -hh);
    return s;
  }

  function createCardGeometries(THREE) {
    const shape = createRoundedRectShape(THREE, CARD_W, CARD_H, CARD_R);
    const bodyGeo = new THREE.ExtrudeGeometry(shape, {
      depth: CARD_THICK,
      bevelEnabled: true,
      bevelThickness: 0.004,
      bevelSize: 0.006,
      bevelSegments: 2,
      curveSegments: 6
    });
    bodyGeo.translate(0, 0, -CARD_THICK * 0.5);
    bodyGeo.rotateX(-Math.PI / 2);
    bodyGeo.computeVertexNormals();

    const faceShape = createRoundedRectShape(THREE, CARD_W - 0.008, CARD_H - 0.008, CARD_R - 0.004);
    const makeNormalizedFace = (flipBack) => {
      const g = new THREE.ShapeGeometry(faceShape, 6);
      const pos = g.attributes.position;
      const uv = g.attributes.uv;
      for (let i = 0; i < pos.count; i++) {
        uv.setXY(i, (pos.getX(i) + CARD_W * 0.5) / CARD_W, (pos.getY(i) + CARD_H * 0.5) / CARD_H);
      }
      uv.needsUpdate = true;
      if (flipBack) {
        g.rotateY(Math.PI);
        g.rotateX(-Math.PI / 2);
        g.translate(0, -(CARD_THICK * 0.5 + 0.0048), 0);
      } else {
        g.rotateX(-Math.PI / 2);
        g.translate(0, CARD_THICK * 0.5 + 0.0048, 0);
      }
      g.computeVertexNormals();
      return g;
    };

    const frontGeo = makeNormalizedFace(false);
    const backGeo = makeNormalizedFace(true);
    const reflPlaneGeo = new THREE.PlaneGeometry(CARD_W, CARD_H);
    return { bodyGeo, frontGeo, backGeo, reflPlaneGeo };
  }

  function drawRoundedClip(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  function drawSkipVector(ctx, cx, cy, r, colorHex) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.shadowColor = 'rgba(0,0,0,0.35)'; ctx.shadowBlur = 12; ctx.shadowOffsetY = 6;
    ctx.strokeStyle = colorHex; ctx.lineWidth = 26;
    ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-r * 0.72, -r * 0.72); ctx.lineTo(r * 0.72, r * 0.72); ctx.stroke();
    ctx.restore();
  }

  function drawReverseVector(ctx, cx, cy, scale, colorHex) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(scale, scale);
    ctx.rotate(-0.48);
    ctx.shadowColor = 'rgba(0,0,0,0.32)'; ctx.shadowBlur = 10; ctx.shadowOffsetY = 5;
    ctx.fillStyle = colorHex;
    const drawArrow = (dir) => {
      ctx.save(); ctx.scale(dir, dir);
      ctx.beginPath();
      ctx.moveTo(-58, -14); ctx.lineTo(18, -14); ctx.lineTo(18, -42);
      ctx.lineTo(74, 2); ctx.lineTo(18, 46); ctx.lineTo(18, 18); ctx.lineTo(-58, 18);
      ctx.closePath(); ctx.fill(); ctx.restore();
    };
    ctx.save(); ctx.translate(0, -34); drawArrow(1); ctx.restore();
    ctx.save(); ctx.translate(0, 34); drawArrow(-1); ctx.restore();
    ctx.restore();
  }

  function drawMiniCardFan(ctx, cx, cy, count, colorsArr) {
    ctx.save();
    ctx.translate(cx, cy);
    for (let i = 0; i < count; i++) {
      const t = count === 2 ? (i === 0 ? -0.5 : 0.5) : (i - 1.5) * 0.65;
      ctx.save();
      ctx.translate(t * 42, -t * 18);
      ctx.rotate(t * 0.16);
      ctx.shadowColor = 'rgba(0,0,0,0.35)'; ctx.shadowBlur = 8; ctx.shadowOffsetY = 4;
      drawRoundedClip(ctx, -38, -58, 76, 116, 12);
      ctx.fillStyle = '#FFFFFF'; ctx.fill();
      ctx.lineWidth = 4; ctx.strokeStyle = '#0F172A'; ctx.stroke();
      drawRoundedClip(ctx, -30, -50, 60, 100, 8);
      ctx.fillStyle = colorsArr[i % colorsArr.length]; ctx.fill();
      ctx.restore();
    }
    ctx.restore();
  }

  function createCardBackAssets(THREE) {
    const S = 512;
    const c = document.createElement('canvas');
    c.width = S; c.height = S;
    const ctx = c.getContext('2d');

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, S, S);

    const bg = ctx.createRadialGradient(S / 2, S / 2, 30, S / 2, S / 2, S * 0.62);
    bg.addColorStop(0, '#1E293B');
    bg.addColorStop(1, '#090D16');
    drawRoundedClip(ctx, 24, 24, S - 48, S - 48, 36);
    ctx.fillStyle = bg;
    ctx.fill();

    ctx.save();
    ctx.translate(S / 2, S / 2);
    ctx.rotate(-0.48);
    const ovGrad = ctx.createLinearGradient(-150, -210, 150, 210);
    ovGrad.addColorStop(0, '#EF4444');
    ovGrad.addColorStop(1, '#B91C1C');
    ctx.fillStyle = ovGrad;
    ctx.beginPath();
    ctx.ellipse(0, 0, 166, 224, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 10;
    ctx.strokeStyle = '#FDE047';
    ctx.stroke();

    ctx.rotate(0.24);
    ctx.font = '900 134px "Fredoka", "Plus Jakarta Sans", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = 'rgba(0,0,0,0.7)';
    ctx.shadowBlur = 12;
    ctx.shadowOffsetX = 6;
    ctx.shadowOffsetY = 10;
    ctx.lineWidth = 22;
    ctx.strokeStyle = '#090D16';
    ctx.strokeText('UNO', 0, 6);
    ctx.shadowColor = 'transparent';
    const txtGrad = ctx.createLinearGradient(0, -64, 0, 64);
    txtGrad.addColorStop(0, '#FEF9C3');
    txtGrad.addColorStop(0.5, '#FACC15');
    txtGrad.addColorStop(1, '#EA580C');
    ctx.fillStyle = txtGrad;
    ctx.fillText('UNO', 0, 6);
    ctx.restore();

    const backTex = new THREE.CanvasTexture(c);
    backTex.anisotropy = 4;
    setSRGB(backTex, THREE);

    const reflTex = createReflectedBackTexture(THREE, c);
    return { backTex, reflTex };
  }

  function createCardFaceTexture(THREE, card, colorblind = false) {
    const S = 512;
    const c = document.createElement('canvas');
    c.width = S; c.height = S;
    const ctx = c.getContext('2d');

    const meta = COLORS[card.color] || COLORS.wild;
    const sym = cardSymbol(card);

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, S, S);

    drawRoundedClip(ctx, 24, 24, S - 48, S - 48, 36);
    const bg = ctx.createLinearGradient(24, 24, S - 24, S - 24);
    bg.addColorStop(0, meta.hex);
    bg.addColorStop(1, meta.dark);
    ctx.fillStyle = bg;
    ctx.fill();

    ctx.save();
    ctx.translate(S / 2, S / 2);
    ctx.rotate(-0.48);
    if (card.color === 'wild') {
      const qCols = ['#EF4444', '#10B981', '#06B6D4', '#FACC15'];
      for (let i = 0; i < 4; i++) {
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.ellipse(0, 0, 158, 214, 0, i * Math.PI / 2, (i + 1) * Math.PI / 2);
        ctx.closePath();
        ctx.fillStyle = qCols[i];
        ctx.fill();
      }
      ctx.lineWidth = 12;
      ctx.strokeStyle = '#FFFFFF';
      ctx.stroke();
    } else {
      ctx.fillStyle = 'rgba(255,255,255,0.96)';
      ctx.beginPath();
      ctx.ellipse(0, 0, 154, 212, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineWidth = 10;
      ctx.strokeStyle = '#FFFFFF';
      ctx.stroke();
    }
    ctx.restore();

    if (card.type === 'skip') {
      drawSkipVector(ctx, S / 2, S / 2, 92, meta.hex);
    } else if (card.type === 'reverse') {
      drawReverseVector(ctx, S / 2, S / 2, 1.15, meta.hex);
    } else if (card.type === 'draw2') {
      drawMiniCardFan(ctx, S / 2, S / 2, 2, [meta.hex, meta.dark]);
    } else if (card.type === 'wild4') {
      drawMiniCardFan(ctx, S / 2, S / 2, 4, ['#EF4444', '#06B6D4', '#FACC15', '#22C55E']);
    } else if (card.type === 'wild') {
      ctx.save();
      ctx.translate(S / 2, S / 2);
      ctx.font = '900 72px "Fredoka", sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.lineWidth = 14; ctx.strokeStyle = '#0F172A'; ctx.strokeText('JOLLY', 0, 4);
      ctx.fillStyle = '#FFFFFF'; ctx.fillText('JOLLY', 0, 4);
      ctx.restore();
    } else {
      ctx.save();
      ctx.translate(S / 2, S / 2);
      ctx.font = '900 236px "Fredoka", "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.shadowColor = 'rgba(15, 23, 42, 0.38)';
      ctx.shadowBlur = 12; ctx.shadowOffsetX = 6; ctx.shadowOffsetY = 10;
      ctx.lineWidth = 16; ctx.strokeStyle = '#0F172A'; ctx.strokeText(sym, 0, 12);
      ctx.fillStyle = meta.hex; ctx.fillText(sym, 0, 12);
      if (sym === '6' || sym === '9') {
        ctx.fillStyle = meta.hex;
        ctx.fillRect(-52, 114, 104, 14);
      }
      ctx.restore();
    }

    const cornerMain = card.type === 'wild' ? '★' : sym;
    const cornerLabel = colorblind && card.color !== 'wild' ? `${cornerMain} ${meta.cbIcon}` : cornerMain;
    const drawCorner = () => {
      ctx.font = '900 56px "Fredoka", "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'left'; ctx.textBaseline = 'top';
      ctx.lineWidth = 8; ctx.strokeStyle = 'rgba(15, 23, 42, 0.70)';
      ctx.strokeText(cornerLabel, 42, 36);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(cornerLabel, 42, 36);
    };
    drawCorner();
    ctx.save(); ctx.translate(S, S); ctx.rotate(Math.PI); drawCorner(); ctx.restore();

    const tex = new THREE.CanvasTexture(c);
    tex.anisotropy = 4;
    setSRGB(tex, THREE);
    return tex;
  }

  // ============================================================================
  // 3. GEOMETRIA SPICCHIO 3D PER WILD COLOR PICKER (EXTRUDE CON BEVEL)
  // ============================================================================

  function createPieWedgeGeometry(THREE, rIn, rOut, aStart, aEnd, depth) {
    const s = new THREE.Shape();
    const segs = 18;
    s.moveTo(Math.cos(aStart) * rIn, Math.sin(aStart) * rIn);
    for (let i = 0; i <= segs; i++) {
      const a = aStart + (i / segs) * (aEnd - aStart);
      s.lineTo(Math.cos(a) * rOut, Math.sin(a) * rOut);
    }
    for (let i = segs; i >= 0; i--) {
      const a = aStart + (i / segs) * (aEnd - aStart);
      s.lineTo(Math.cos(a) * rIn, Math.sin(a) * rIn);
    }
    s.closePath();

    const geo = new THREE.ExtrudeGeometry(s, {
      depth,
      bevelEnabled: true,
      bevelThickness: 0.055,
      bevelSize: 0.045,
      bevelSegments: 3,
      curveSegments: 12
    });
    // Ruota sul piano XZ con estrusione verso +Y
    geo.rotateX(-Math.PI / 2);
    geo.computeVertexNormals();
    return geo;
  }

  // ============================================================================
  // 4. CLASSE PRINCIPALE UnoScene3D (60 FPS MOBILE, ZERO GC NEL LOOP)
  // ============================================================================

  class UnoScene3D {
    constructor(containerEl, { colorblind = false, onDeckClick = null } = {}) {
      this.container = containerEl;
      this.colorblind = !!colorblind;
      this.onDeckClick = onDeckClick;
      this.THREE = null;
      this.renderer = null;
      this.scene = null;
      this.camera = null;
      this.envRT = null;
      this.rafId = 0;
      this.disposed = false;

      // Pre-allocazioni zero-GC per requestAnimationFrame & Raycaster
      this._v1 = null;
      this._v2 = null;
      this._v3 = null;
      this._q1 = null;
      this._q2 = null;
      this._e1 = null;
      this._ndc = null;
      this._raycaster = null;
      this._targetRingCol = null;
      this._curRingCol = null;
      this._camTarget = null;
      this._camGoalTarget = null;

      // Inquadratura arcade ~50° dall'alto come nella reference
      this.orbit = {
        theta: 0.0, phi: 0.68, radius: 10.6,
        goalTheta: 0.0, goalPhi: 0.68, goalRadius: 10.6
      };
      this._pointers = new Map();
      this._lastPinch = 0;
      this._isDragging = false;
      this._dragDist = 0;
      this._lastX = 0;
      this._lastY = 0;

      // Scenografia & indicatori
      this.particles = null;
      this.neonRingMat = null;
      this.arrowsPlane = null;
      this.arrowsMat = null;
      this.shockwaveMesh = null;
      this.shockwaveMat = null;
      this.shockwaveAnim = null;
      this.reversePulse = 0;

      this.direction = 1;
      this.curSpinVel = -0.62;

      // Selettore Colore 3D a 4 spicchi (Wild Color Picker 3D)
      this.colorPickerGroup = null;
      this.pickerWedges = []; // { mesh, mat, colorId, baseY, curY, goalY, hovered }
      this.pickerVisible = false;
      this.pickerScale = 0.001;
      this.pickerAnim = null;
      this.pickerCallback = null;
      this.pickerSelectedTouch = null;

      this.drawStackGroup = null;
      this.drawStackMesh = null;
      this.drawTopBack = null;
      this.discardGroup = null;
      this.seatFans = new Map();
      this.flights = [];

      // Asset condivisi
      this.cardGeos = null;
      this.linenMaps = null;
      this.cardBodyMat = null;
      this.cardBackMat = null;
      this.cardReflMat = null;
      this.shadowTex = null;
      this._texCache = new Map();
      this._matCache = new Map();
      this._disposables = [];

      this.lastTime = 0;
      this._onResize = this._handleResize.bind(this);
      this._loop = this._animate.bind(this);
    }

    _track(obj) {
      if (obj) this._disposables.push(obj);
      return obj;
    }

    async init() {
      const THREE = await ensureThree();
      this.THREE = THREE;

      this._v1 = new THREE.Vector3();
      this._v2 = new THREE.Vector3();
      this._v3 = new THREE.Vector3();
      this._q1 = new THREE.Quaternion();
      this._q2 = new THREE.Quaternion();
      this._e1 = new THREE.Euler(0, 0, 0, 'YXZ');
      this._ndc = new THREE.Vector2();
      this._raycaster = new THREE.Raycaster();
      this._targetRingCol = new THREE.Color('#FF2A2A');
      this._curRingCol = new THREE.Color('#FF2A2A');
      this._camTarget = new THREE.Vector3(0, 0.2, 0.42);
      this._camGoalTarget = new THREE.Vector3(0, 0.2, 0.42);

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
        this.renderer.toneMappingExposure = 1.15;
      }

      this.container.innerHTML = '';
      this.container.appendChild(this.renderer.domElement);

      this.scene = new THREE.Scene();
      const bgTex = this._track(createCrimsonBackdropTexture(THREE));
      this.scene.background = bgTex;

      this.envRT = createStudioEnvironment(THREE, this.renderer);
      this.scene.environment = this.envRT.texture;

      this.camera = new THREE.PerspectiveCamera(44, w / h, 0.2, 65);
      this.shadowTex = this._track(createContactShadowTexture(THREE));

      this.cardGeos = createCardGeometries(THREE);
      this._track(this.cardGeos.bodyGeo);
      this._track(this.cardGeos.frontGeo);
      this._track(this.cardGeos.backGeo);
      this._track(this.cardGeos.reflPlaneGeo);

      this.linenMaps = createLinenPBRMaps(THREE);
      this._track(this.linenMaps.bumpMap);
      this._track(this.linenMaps.roughnessMap);

      this.cardBodyMat = this._track(new THREE.MeshStandardMaterial({
        color: '#F8FAFC', roughness: 0.30, metalness: 0.04, envMapIntensity: 1.2
      }));

      const { backTex, reflTex } = createCardBackAssets(THREE);
      this._track(backTex);
      this._track(reflTex);

      this.cardBackMat = this._track(new THREE.MeshStandardMaterial({
        map: backTex,
        bumpMap: this.linenMaps.bumpMap,
        bumpScale: 0.005,
        roughnessMap: this.linenMaps.roughnessMap,
        roughness: 0.28,
        metalness: 0.05,
        envMapIntensity: 1.25
      }));

      // Materiale riflessi simulati sul tavolo (zero Reflector costosi)
      this.cardReflMat = this._track(new THREE.MeshBasicMaterial({
        map: reflTex,
        transparent: true,
        opacity: 0.22,
        depthWrite: false,
        side: THREE.DoubleSide
      }));

      this._setupLights();
      this._buildParticles();
      this._buildArcadeTable();
      this._buildPiles();
      this._buildWildColorPicker3D();
      this._bindControls();

      window.addEventListener('resize', this._onResize);
      this.focusOverview();
      this.lastTime = performance.now();
      this.rafId = requestAnimationFrame(this._loop);
    }

    _setupLights() {
      const THREE = this.THREE;
      this.scene.add(new THREE.HemisphereLight('#FFF7ED', '#450A0A', 0.92));

      const key = new THREE.DirectionalLight('#FFFBEB', 1.22);
      key.position.set(5, 16, 6);
      this.scene.add(key);

      const fill = new THREE.DirectionalLight('#FDBA74', 0.55);
      fill.position.set(-8, 10, -4);
      this.scene.add(fill);

      const rim = new THREE.DirectionalLight('#FEF08A', 0.45);
      rim.position.set(0, 8, -10);
      this.scene.add(rim);
    }

    _buildParticles() {
      const THREE = this.THREE;
      const count = 90;
      const positions = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        const a = (i / count) * Math.PI * 2 * 3.7;
        const r = 4.6 + (i % 7) * 0.65;
        positions[i * 3] = Math.cos(a) * r;
        positions[i * 3 + 1] = 0.2 + ((i * 19) % 40) * 0.12;
        positions[i * 3 + 2] = Math.sin(a) * r;
      }
      const geo = this._track(new THREE.BufferGeometry());
      geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));

      // Particella soffusa circolare
      const c = document.createElement('canvas');
      c.width = 64; c.height = 64;
      const ctx = c.getContext('2d');
      const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
      g.addColorStop(0, 'rgba(254, 240, 138, 0.95)');
      g.addColorStop(0.45, 'rgba(251, 146, 60, 0.45)');
      g.addColorStop(1, 'rgba(239, 68, 68, 0.0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 64, 64);
      const pTex = this._track(new THREE.CanvasTexture(c));

      const mat = this._track(new THREE.PointsMaterial({
        map: pTex,
        size: 0.36,
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
        blending: THREE.AdditiveBlending
      }));
      this.particles = new THREE.Points(geo, mat);
      this.scene.add(this.particles);
    }

    _buildArcadeTable() {
      const THREE = this.THREE;

      // Base esterna in vetro scuro / lacca rosso cremisi
      const baseMat = this._track(new THREE.MeshStandardMaterial({
        color: '#5C0B0B', roughness: 0.26, metalness: 0.35, envMapIntensity: 1.35
      }));
      const baseCyl = new THREE.Mesh(this._track(new THREE.CylinderGeometry(5.65, 5.95, 0.42, 60)), baseMat);
      baseCyl.position.y = -0.07;
      this.scene.add(baseCyl);

      // Piano circolare lucido a sfaccettature triangolari rosso-arancio
      const facetTex = this._track(createFacetedTableTexture(THREE));
      const topMat = this._track(new THREE.MeshStandardMaterial({
        map: facetTex,
        roughness: 0.22,
        metalness: 0.14,
        envMapIntensity: 1.45
      }));
      const tableDisc = new THREE.Mesh(this._track(new THREE.CylinderGeometry(5.28, 5.28, 0.12, 60)), topMat);
      tableDisc.position.y = 0.10;
      this.scene.add(tableDisc);

      // Anello esterno luminoso rosso neon (cambia tinta col colore attivo dopo un Jolly)
      this.neonRingMat = this._track(new THREE.MeshStandardMaterial({
        color: '#FF3B30',
        emissive: '#FF2A2A',
        emissiveIntensity: 1.25,
        roughness: 0.18,
        metalness: 0.25
      }));
      const neonRing = new THREE.Mesh(this._track(new THREE.TorusGeometry(5.32, 0.085, 12, 64)), this.neonRingMat);
      neonRing.rotation.x = Math.PI / 2;
      neonRing.position.y = TABLE_Y + 0.025;
      this.scene.add(neonRing);

      // Alone neon morbido sul bordo esterno
      const glowHaloMat = this._track(new THREE.MeshBasicMaterial({
        color: '#FF453A', transparent: true, opacity: 0.24, side: THREE.DoubleSide, depthWrite: false
      }));
      const glowHalo = new THREE.Mesh(this._track(new THREE.RingGeometry(5.05, 5.65, 64)), glowHaloMat);
      glowHalo.rotation.x = -Math.PI / 2;
      glowHalo.position.y = TABLE_Y + 0.014;
      this.scene.add(glowHalo);

      // Due grandi frecce curve bianche semitrasparenti attorno alla pila scarti
      const arrowTex = this._track(createCurvedArrowsTexture(THREE));
      this.arrowsMat = this._track(new THREE.MeshBasicMaterial({
        map: arrowTex,
        transparent: true,
        opacity: 0.78,
        depthWrite: false,
        side: THREE.DoubleSide
      }));
      this.arrowsPlane = new THREE.Mesh(this._track(new THREE.PlaneGeometry(5.85, 5.85)), this.arrowsMat);
      this.arrowsPlane.rotation.x = -Math.PI / 2;
      this.arrowsPlane.position.set(DISCARD_POS.x, TABLE_Y + 0.022, DISCARD_POS.z);
      this.scene.add(this.arrowsPlane);

      // Onda d'urto luminosa per carte speciali (+2, +4, Salta, Inverti)
      this.shockwaveMat = this._track(new THREE.MeshBasicMaterial({
        color: '#FEF08A', transparent: true, opacity: 0.0, side: THREE.DoubleSide, depthWrite: false
      }));
      this.shockwaveMesh = new THREE.Mesh(this._track(new THREE.RingGeometry(1.55, 1.92, 48)), this.shockwaveMat);
      this.shockwaveMesh.rotation.x = -Math.PI / 2;
      this.shockwaveMesh.position.set(DISCARD_POS.x, TABLE_Y + 0.032, DISCARD_POS.z);
      this.shockwaveMesh.visible = false;
      this.scene.add(this.shockwaveMesh);
    }

    _buildPiles() {
      const THREE = this.THREE;

      const shGeo = this._track(new THREE.PlaneGeometry(2.05, 2.55));
      shGeo.rotateX(-Math.PI / 2);
      const shMat = this._track(new THREE.MeshBasicMaterial({
        map: this.shadowTex, transparent: true, depthWrite: false, opacity: 0.85
      }));

      const shDraw = new THREE.Mesh(shGeo, shMat);
      shDraw.position.set(DRAW_POS.x, TABLE_Y + 0.006, DRAW_POS.z);
      shDraw.rotation.y = 0.42;
      this.scene.add(shDraw);

      const shDisc = new THREE.Mesh(shGeo, shMat);
      shDisc.position.set(DISCARD_POS.x, TABLE_Y + 0.006, DISCARD_POS.z);
      shDisc.scale.setScalar(1.22);
      this.scene.add(shDisc);

      // Mazzo di pesca 3D in alto a sinistra (blocchetto bianco stratificato + retro UNO)
      this.drawStackGroup = new THREE.Group();
      this.drawStackGroup.position.set(DRAW_POS.x, TABLE_Y, DRAW_POS.z);
      this.drawStackGroup.rotation.y = 0.42;

      const stackShape = createRoundedRectShape(THREE, CARD_W, CARD_H, CARD_R);
      const stackGeo = this._track(new THREE.ExtrudeGeometry(stackShape, {
        depth: 0.42, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.006, bevelSegments: 2, curveSegments: 6
      }));
      stackGeo.rotateX(-Math.PI / 2);
      const stackSideMat = this._track(new THREE.MeshStandardMaterial({ color: '#F1F5F9', roughness: 0.48, metalness: 0.05 }));
      this.drawStackMesh = new THREE.Mesh(stackGeo, stackSideMat);
      this.drawStackMesh.userData = { isDrawDeck: true };
      this.drawStackGroup.add(this.drawStackMesh);

      const topBack = new THREE.Mesh(this.cardGeos.frontGeo, this.cardBackMat);
      topBack.position.y = 0.422;
      topBack.userData = { isDrawDeck: true };
      this.drawStackGroup.add(topBack);
      this.drawTopBack = topBack;
      this.scene.add(this.drawStackGroup);

      // Pila degli scarti centrale
      this.discardGroup = new THREE.Group();
      this.discardGroup.position.set(DISCARD_POS.x, TABLE_Y, DISCARD_POS.z);
      this.scene.add(this.discardGroup);
    }

    // ==========================================================================
    // SELETTORE COLORE 3D A 4 SPICCHI ESTRUSI (TORTA 3D CON RAYCASTER)
    // Azzurro/Ciano (Sinistra), Verde (Alto), Giallo (Destra), Rosso (Basso)
    // ==========================================================================
    _buildWildColorPicker3D() {
      const THREE = this.THREE;
      const group = new THREE.Group();
      group.position.set(DISCARD_POS.x, TABLE_Y + 0.92, DISCARD_POS.z);
      group.visible = false;
      group.scale.setScalar(0.001);

      // Coordinate nel piano 2D della Shape (prima di rotateX(-PI/2), dove +Y2D -> -Z3D):
      // - Destra (+X):   -PI/4 .. +PI/4       -> Giallo
      // - Alto (-Z):     +PI/4 .. +3*PI/4     -> Verde
      // - Sinistra (-X): +3*PI/4 .. +5*PI/4   -> Azzurro/Ciano (blu)
      // - Basso (+Z):    +5*PI/4 .. +7*PI/4   -> Rosso
      const gap = 0.065;
      const defs = [
        { colorId: 'giallo', hex: '#FACC15', em: '#F59E0B', a0: -Math.PI * 0.25 + gap, a1:  Math.PI * 0.25 - gap },
        { colorId: 'verde',  hex: '#22C55E', em: '#16A34A', a0:  Math.PI * 0.25 + gap, a1:  Math.PI * 0.75 - gap },
        { colorId: 'blu',    hex: '#00E5FF', em: '#0284C7', a0:  Math.PI * 0.75 + gap, a1:  Math.PI * 1.25 - gap },
        { colorId: 'rosso',  hex: '#EF4444', em: '#DC2626', a0:  Math.PI * 1.25 + gap, a1:  Math.PI * 1.75 - gap }
      ];

      this.pickerWedges = defs.map(d => {
        const geo = this._track(createPieWedgeGeometry(THREE, 0.16, 1.48, d.a0, d.a1, 0.34));
        const mat = this._track(new THREE.MeshStandardMaterial({
          color: d.hex,
          emissive: d.em,
          emissiveIntensity: 0.22,
          roughness: 0.22,
          metalness: 0.10,
          envMapIntensity: 1.45
        }));
        const mesh = new THREE.Mesh(geo, mat);
        mesh.userData = { pickerColor: d.colorId };
        group.add(mesh);
        return {
          mesh, mat, colorId: d.colorId,
          curY: 0, goalY: 0, curEm: 0.22, goalEm: 0.22
        };
      });

      this.colorPickerGroup = group;
      this.scene.add(group);
    }

    showColorPicker3D(onPick) {
      this.pickerCallback = onPick || null;
      this.pickerSelectedTouch = null;
      this.pickerVisible = true;
      if (this.colorPickerGroup) {
        this.colorPickerGroup.visible = true;
        this.colorPickerGroup.scale.setScalar(0.01);
        for (const w of this.pickerWedges) {
          w.curY = 0; w.goalY = 0; w.curEm = 0.22; w.goalEm = 0.22;
          w.mesh.position.y = 0;
          w.mat.emissiveIntensity = 0.22;
        }
        this.pickerAnim = { start: performance.now(), duration: 380, opening: true };
      }
    }

    hideColorPicker3D() {
      this.pickerCallback = null;
      this.pickerSelectedTouch = null;
      if (!this.pickerVisible) return;
      this.pickerVisible = false;
      this.pickerAnim = { start: performance.now(), duration: 220, opening: false };
    }

    _highlightWedge(colorId) {
      for (const w of this.pickerWedges) {
        const active = w.colorId === colorId;
        w.goalY = active ? 0.35 : 0.0;
        w.goalEm = active ? 0.85 : 0.20;
      }
    }

    _raycastFromEvent(e) {
      if (!this.renderer || !this.camera) return null;
      const rect = this.renderer.domElement.getBoundingClientRect();
      this._ndc.set(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        -((e.clientY - rect.top) / rect.height) * 2 + 1
      );
      this._raycaster.setFromCamera(this._ndc, this.camera);
      return this._raycaster;
    }

    _getCardFaceMat(card) {
      const key = `${card.color}_${card.value}_${this.colorblind ? 1 : 0}`;
      if (this._matCache.has(key)) return this._matCache.get(key);
      const tex = this._track(createCardFaceTexture(this.THREE, card, this.colorblind));
      const mat = this._track(new THREE.MeshStandardMaterial({
        map: tex,
        bumpMap: this.linenMaps.bumpMap,
        bumpScale: 0.005,
        roughnessMap: this.linenMaps.roughnessMap,
        roughness: 0.28,
        metalness: 0.05,
        envMapIntensity: 1.25
      }));
      this._texCache.set(key, tex);
      this._matCache.set(key, mat);
      return mat;
    }

    _createCard3D(card = null) {
      const THREE = this.THREE;
      const g = new THREE.Group();
      const body = new THREE.Mesh(this.cardGeos.bodyGeo, this.cardBodyMat);
      const front = new THREE.Mesh(this.cardGeos.frontGeo, card ? this._getCardFaceMat(card) : this.cardBackMat);
      const back = new THREE.Mesh(this.cardGeos.backGeo, this.cardBackMat);
      g.add(body, front, back);
      return g;
    }

    _triggerShockwave(colorHex) {
      if (!this.shockwaveMesh || !this.shockwaveMat) return;
      this.shockwaveMat.color.set(colorHex || '#FEF08A');
      this.shockwaveMesh.visible = true;
      this.shockwaveMesh.scale.setScalar(1.0);
      this.shockwaveMat.opacity = 0.92;
      this.shockwaveAnim = { start: performance.now(), duration: 640 };
    }

    _getSeatLayout(players, localId) {
      const n = players.length;
      const myIdx = Math.max(0, players.findIndex(p => p.id === localId));
      const ordered = [];
      for (let i = 0; i < n; i++) ordered.push(players[(myIdx + i) % n]);

      // 0 = locale (Basso), 1 = Sinistra, 2 = Alto, 3 = Destra (identico allo screenshot)
      const presets = {
        2: [
          { x: 0, z: 4.5, rotY: 0, slot: 'bottom' },
          { x: 0, z: -3.65, rotY: Math.PI, slot: 'top' }
        ],
        3: [
          { x: 0, z: 4.5, rotY: 0, slot: 'bottom' },
          { x: -3.75, z: -0.35, rotY: Math.PI / 2, slot: 'left' },
          { x: 3.75, z: -0.35, rotY: -Math.PI / 2, slot: 'right' }
        ],
        4: [
          { x: 0, z: 4.5, rotY: 0, slot: 'bottom' },
          { x: -3.85, z: -0.15, rotY: Math.PI / 2, slot: 'left' },
          { x: 0, z: -3.65, rotY: Math.PI, slot: 'top' },
          { x: 3.85, z: -0.15, rotY: -Math.PI / 2, slot: 'right' }
        ]
      };
      const slots = presets[n] || presets[4];
      const map = new Map();
      ordered.forEach((p, idx) => {
        const s = slots[idx] || { x: Math.sin((idx / n) * Math.PI * 2) * 3.9, z: Math.cos((idx / n) * Math.PI * 2) * 3.9, rotY: 0, slot: 'top' };
        map.set(p.id, { ...s, isLocal: p.id === localId });
      });
      return map;
    }

    syncState(state, localId) {
      if (!this.scene || !state?.players?.length) return;
      const THREE = this.THREE;

      const colHex = COLORS[state.activeColor]?.hex || '#FF2A2A';
      this._targetRingCol.set(colHex);

      if (this.direction !== state.direction) {
        this.direction = state.direction;
        if (this.arrowsPlane) this.arrowsPlane.scale.x = this.direction;
        this.reversePulse = 1.0;
        this._triggerShockwave(colHex);
      }

      const ratio = Math.max(0.08, Math.min(1, (state.drawPileCount || 0) / 80));
      if (this.drawStackGroup && this.drawStackMesh) {
        this.drawStackGroup.visible = (state.drawPileCount || 0) > 0;
        this.drawStackMesh.scale.y = ratio;
        if (this.drawTopBack) this.drawTopBack.position.y = 0.422 * ratio;
      }

      // Pila degli scarti centrale (ultime 12 carte con ±28° e micro-offset XY)
      if (this.discardGroup) {
        while (this.discardGroup.children.length) {
          this.discardGroup.remove(this.discardGroup.children[0]);
        }
        const recent = (state.discardPile || []).slice(-MAX_DISCARD_VISIBLE);
        recent.forEach((card, i) => {
          const cardObj = this._createCard3D(card);
          const s1 = cardSeed(card, i);
          const s2 = cardSeed(card, i + 97);
          const angle = (s1 - 0.5) * (Math.PI * 56 / 180); // ±28°
          const ox = (s2 - 0.5) * 0.24;
          const oz = (s1 - 0.5) * 0.24;
          cardObj.position.set(ox, 0.02 + i * 0.025, oz);
          cardObj.rotation.y = angle;
          this.discardGroup.add(cardObj);
        });
      }

      // Mani degli avversari 3D (Sinistra, Alto, Destra) + riflesso speculare simulato sul tavolo
      const seats = this._getSeatLayout(state.players, localId);

      for (const p of state.players) {
        const seat = seats.get(p.id);
        if (!seat) continue;

        let entry = this.seatFans.get(p.id);
        if (!entry) {
          const group = new THREE.Group();
          const fanGroup = new THREE.Group();
          const reflGroup = new THREE.Group();
          group.add(fanGroup, reflGroup);
          this.scene.add(group);
          entry = { group, fanGroup, reflGroup, pos: seat };
          this.seatFans.set(p.id, entry);
        }

        entry.pos = seat;
        entry.group.position.set(seat.x, TABLE_Y, seat.z);
        entry.group.rotation.y = seat.rotY;

        while (entry.fanGroup.children.length) entry.fanGroup.remove(entry.fanGroup.children[0]);
        while (entry.reflGroup.children.length) entry.reflGroup.remove(entry.reflGroup.children[0]);

        // Il giocatore locale usa la mano 2D in primo piano in basso
        if (seat.isLocal) continue;

        const rawCount = p.handCount ?? p.hand?.length ?? 0;
        const count = Math.min(14, rawCount);
        const arcSpan = Math.min(2.35, 0.36 + count * 0.18);

        for (let i = 0; i < count; i++) {
          const t = count <= 1 ? 0 : (i / (count - 1)) - 0.5;
          const cardObj = this._createCard3D(null);
          const sc = 0.72;
          cardObj.scale.setScalar(sc);

          const x = t * arcSpan * 1.15;
          const z = -(1 - Math.cos(t * 1.2)) * 0.45 + i * 0.012;
          const y = 0.62 + Math.cos(t * Math.PI) * 0.08;
          cardObj.position.set(x, y, z);
          cardObj.rotation.order = 'YXZ';
          cardObj.rotation.set(-1.32, -t * 0.32, -t * 0.16);
          entry.fanGroup.add(cardObj);

          // Sagoma riflessa invertita semitrasparente (opacity 0.22 sfumata) sul tavolo lucido
          const refl = new THREE.Mesh(this.cardGeos.reflPlaneGeo, this.cardReflMat);
          refl.scale.set(sc, -sc * 0.85, 1);
          refl.position.set(x, 0.03, z + 0.42);
          refl.rotation.order = 'YXZ';
          refl.rotation.set(-Math.PI * 0.46, -t * 0.32, t * 0.16);
          entry.reflGroup.add(refl);
        }
      }
    }

    animatePlayCard(playerId, card) {
      if (!this.scene || !card) return Promise.resolve();
      const THREE = this.THREE;
      const seat = this.seatFans.get(playerId)?.pos || { x: 0, z: 4.5, rotY: 0 };
      const cardObj = this._createCard3D(card);
      this.scene.add(cardObj);

      const startQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(-1.22, seat.rotY || 0, 0, 'YXZ'));
      const s1 = cardSeed(card, 11);
      const s2 = cardSeed(card, 73);
      const landYaw = (s1 - 0.5) * (Math.PI * 56 / 180);
      const endQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, landYaw, 0, 'YXZ'));

      const stackH = Math.min(MAX_DISCARD_VISIBLE, this.discardGroup?.children.length || 1) * 0.025;
      const ex = DISCARD_POS.x + (s2 - 0.5) * 0.24;
      const ez = DISCARD_POS.z + (s1 - 0.5) * 0.24;

      const isSpecial = card.type === 'draw2' || card.type === 'wild4' || card.type === 'skip' || card.type === 'reverse';
      const fxColor = COLORS[card.color]?.hex || '#FEF08A';

      return new Promise(resolve => {
        this.flights.push({
          mesh: cardObj,
          sx: seat.x, sy: TABLE_Y + 0.72, sz: seat.z,
          ex, ey: TABLE_Y + 0.04 + stackH, ez,
          arcHeight: 1.58,
          startQuat,
          endQuat,
          onImpact: isSpecial ? () => this._triggerShockwave(fxColor) : null,
          start: performance.now(),
          duration: 410,
          resolve
        });
      });
    }

    animateDrawCard(playerId) {
      if (!this.scene) return Promise.resolve();
      const THREE = this.THREE;
      const seat = this.seatFans.get(playerId)?.pos || { x: 0, z: 4.5, rotY: 0 };
      const cardObj = this._createCard3D(null);
      this.scene.add(cardObj);

      const startY = TABLE_Y + (this.drawTopBack ? this.drawTopBack.position.y : 0.35);
      const startQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0.42, 0, 'YXZ'));
      const endQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(-1.18, (seat.rotY || 0) + 0.22, 0.16, 'YXZ'));

      return new Promise(resolve => {
        this.flights.push({
          mesh: cardObj,
          sx: DRAW_POS.x, sy: startY, sz: DRAW_POS.z,
          ex: seat.x, ey: TABLE_Y + 0.68, ez: seat.z,
          arcHeight: 1.18,
          startQuat,
          endQuat,
          onImpact: null,
          start: performance.now(),
          duration: 340,
          resolve
        });
      });
    }

    focusOverview() {
      this._camGoalTarget?.set(0, 0.15, 0.48);
      this.orbit.goalTheta = 0.0;
      this.orbit.goalPhi = 0.68; // ~50° dall'alto come nella reference
      this.orbit.goalRadius = 10.6;
    }

    _bindControls() {
      const el = this.renderer.domElement;
      el.style.touchAction = 'none';

      this._onPointerDown = (e) => {
        this._pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (this._pointers.size === 1) {
          this._isDragging = true;
          this._dragDist = 0;
          this._lastX = e.clientX;
          this._lastY = e.clientY;
        }
      };

      this._onPointerMove = (e) => {
        // Hover sul Selettore Colore 3D (mouse/pen)
        if (this.pickerVisible && e.pointerType !== 'touch') {
          const rc = this._raycastFromEvent(e);
          if (rc) {
            const hits = rc.intersectObjects(this.pickerWedges.map(w => w.mesh), false);
            const hitColor = hits[0]?.object?.userData?.pickerColor || null;
            this._highlightWedge(hitColor);
            el.style.cursor = hitColor ? 'pointer' : 'default';
          }
        }

        if (!this._pointers.has(e.pointerId)) return;
        this._pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (this._pointers.size === 2) {
          const pts = Array.from(this._pointers.values());
          const d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
          if (this._lastPinch > 0) {
            this.orbit.goalRadius = Math.max(6.8, Math.min(15.5, this.orbit.goalRadius - (d - this._lastPinch) * 0.025));
          }
          this._lastPinch = d;
        } else if (this._isDragging) {
          const dx = e.clientX - this._lastX;
          const dy = e.clientY - this._lastY;
          this._dragDist += Math.hypot(dx, dy);
          this._lastX = e.clientX;
          this._lastY = e.clientY;
          this.orbit.goalTheta -= dx * 0.0055;
          this.orbit.goalPhi = Math.max(0.42, Math.min(1.08, this.orbit.goalPhi - dy * 0.0045));
        }
      };

      this._onPointerUp = (e) => {
        const wasTap = this._dragDist < 12;
        this._pointers.delete(e.pointerId);
        if (this._pointers.size < 2) this._lastPinch = 0;
        if (this._pointers.size === 0) this._isDragging = false;

        if (!wasTap) return;
        const rc = this._raycastFromEvent(e);
        if (!rc) return;

        // 1. Interazione Selettore Colore 3D a 4 spicchi
        if (this.pickerVisible) {
          const hits = rc.intersectObjects(this.pickerWedges.map(w => w.mesh), false);
          const picked = hits[0]?.object?.userData?.pickerColor;
          if (picked) {
            if (e.pointerType === 'touch' && this.pickerSelectedTouch !== picked) {
              // Primo tocco su mobile: solleva lo spicchio (+0.35 Y) con glow; secondo tocco conferma
              this.pickerSelectedTouch = picked;
              this._highlightWedge(picked);
            } else {
              const cb = this.pickerCallback;
              this.hideColorPicker3D();
              this._triggerShockwave(COLORS[picked]?.hex || '#FEF08A');
              if (cb) cb(picked);
            }
          }
          return;
        }

        // 2. Click/Tap diretto sul mazzo di pesca 3D in alto a sinistra
        if (this.onDeckClick && this.drawStackGroup?.visible) {
          const deckHits = rc.intersectObjects(this.drawStackGroup.children, false);
          if (deckHits.length > 0) this.onDeckClick();
        }
      };

      this._onWheel = (e) => {
        e.preventDefault();
        this.orbit.goalRadius = Math.max(6.8, Math.min(15.5, this.orbit.goalRadius + e.deltaY * 0.008));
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

    // ==========================================================================
    // RENDER LOOP 60 FPS — ZERO ALLOCAZIONI
    // ==========================================================================
    _animate(now) {
      if (this.disposed) return;
      this.rafId = requestAnimationFrame(this._loop);

      const dt = Math.min(0.05, Math.max(0.001, (now - this.lastTime) * 0.001));
      this.lastTime = now;

      // 1. Particelle soffuse in lento movimento
      if (this.particles) {
        this.particles.rotation.y += dt * 0.045;
      }

      // 2. Anello neon esterno del tavolo (lerp fluido sul colore attivo)
      this._curRingCol.lerp(this._targetRingCol, Math.min(1, dt * 5.0));
      if (this.neonRingMat) {
        this.neonRingMat.color.copy(this._curRingCol);
        this.neonRingMat.emissive.copy(this._curRingCol);
        this.neonRingMat.emissiveIntensity = 1.05 + Math.sin(now * 0.004) * 0.25;
      }

      // 3. Frecce direzionali sul tavolo (rotazione continua + impulso luminoso su Inverti)
      if (this.arrowsPlane && this.arrowsMat) {
        const targetVel = -0.58 * this.direction;
        this.curSpinVel += (targetVel - this.curSpinVel) * Math.min(1, dt * 4.2);
        this.arrowsPlane.rotation.z += this.curSpinVel * dt;
        if (this.reversePulse > 0.01) {
          this.reversePulse = Math.max(0, this.reversePulse - dt * 1.8);
          this.arrowsMat.opacity = 0.72 + this.reversePulse * 0.28;
        } else {
          this.arrowsMat.opacity = 0.72;
        }
      }

      // 4. Animazione Selettore Colore 3D a 4 spicchi (pop elastico + sollevamento +0.35 su Y)
      if (this.colorPickerGroup && this.colorPickerGroup.visible) {
        if (this.pickerAnim) {
          const t = Math.min(1, (now - this.pickerAnim.start) / this.pickerAnim.duration);
          if (this.pickerAnim.opening) {
            const overshoot = 1 + Math.sin(t * Math.PI) * 0.22 * (1 - t);
            const s = Math.min(1.18, t * 1.15) * overshoot;
            this.pickerScale = t >= 1 ? 1.0 : Math.max(0.01, s);
          } else {
            this.pickerScale = Math.max(0.001, 1 - t * t);
            if (t >= 1) this.colorPickerGroup.visible = false;
          }
          this.colorPickerGroup.scale.setScalar(this.pickerScale);
          if (t >= 1) this.pickerAnim = null;
        }

        // Leggera oscillazione d'insieme + animazione fluida degli spicchi rialzati
        this.colorPickerGroup.position.y = TABLE_Y + 0.92 + Math.sin(now * 0.003) * 0.04;
        for (let i = 0; i < this.pickerWedges.length; i++) {
          const w = this.pickerWedges[i];
          w.curY += (w.goalY - w.curY) * Math.min(1, dt * 14);
          w.curEm += (w.goalEm - w.curEm) * Math.min(1, dt * 12);
          w.mesh.position.y = w.curY;
          w.mat.emissiveIntensity = w.curEm;
        }
      }

      // 5. Shockwave luminosa su carte speciali
      if (this.shockwaveAnim && this.shockwaveMesh && this.shockwaveMat) {
        const t = Math.min(1, (now - this.shockwaveAnim.start) / this.shockwaveAnim.duration);
        const ease = 1 - Math.pow(1 - t, 3);
        this.shockwaveMesh.scale.setScalar(1.0 + ease * 1.95);
        this.shockwaveMat.opacity = (1 - t) * 0.92;
        if (t >= 1) {
          this.shockwaveMesh.visible = false;
          this.shockwaveAnim = null;
        }
      }

      // 6. Carte in volo (arco parabolico + Quaternion.slerp)
      for (let i = this.flights.length - 1; i >= 0; i--) {
        const f = this.flights[i];
        const t = Math.min(1, (now - f.start) / f.duration);
        const ease = 1 - Math.pow(1 - t, 3);

        this._v1.set(f.sx, f.sy, f.sz);
        this._v2.set(f.ex, f.ey, f.ez);
        this._v3.lerpVectors(this._v1, this._v2, ease);
        this._v3.y += Math.sin(t * Math.PI) * f.arcHeight;

        f.mesh.position.copy(this._v3);
        f.mesh.quaternion.slerpQuaternions(f.startQuat, f.endQuat, ease);

        if (t >= 1) {
          this.scene.remove(f.mesh);
          if (f.onImpact) f.onImpact();
          const res = f.resolve;
          this.flights.splice(i, 1);
          res();
        }
      }

      // 7. Camera damping morbido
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

      for (const d of this._disposables) {
        try { d.dispose?.(); } catch (_) {}
      }
      this._disposables.length = 0;
      this._texCache.clear();
      this._matCache.clear();
      this.seatFans.clear();
      this.pickerWedges.length = 0;
      this.flights.length = 0;
      this.shockwaveAnim = null;

      if (this.envRT) {
        try { this.envRT.dispose(); } catch (_) {}
        this.envRT = null;
      }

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

  U.UnoScene3D = UnoScene3D;
})(window);
