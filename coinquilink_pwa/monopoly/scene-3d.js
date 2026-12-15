(function (root) {
  const MP = (root.MP3D = root.MP3D || {});
  const { SPACES, COLOR_GROUPS, PLAYER_COLORS } = MP;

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
        throw new Error('Impossibile caricare motore 3D (Three.js). Controlla la connessione internet.');
      })();
    }
    return threeLoadPromise;
  }

  const BOARD_SIZE = 12.2;
  const HALF = BOARD_SIZE / 2;
  const CORNER = 1.6;
  const TILE_W = 1.0;
  const BOARD_TOP_Y = 0.16;

  function setSRGB(tex, THREE) {
    if ('colorSpace' in tex && THREE.SRGBColorSpace) tex.colorSpace = THREE.SRGBColorSpace;
    else if ('encoding' in tex && THREE.sRGBEncoding) tex.encoding = THREE.sRGBEncoding;
  }

  function shortestAngleDelta(from, to) {
    let diff = ((to - from + Math.PI) % (Math.PI * 2)) - Math.PI;
    if (diff < -Math.PI) diff += Math.PI * 2;
    return diff;
  }

  // ============================================================================
  // 1. AMBIENTE LUMINOSO DIORAMA & CONTACT SHADOW
  // ============================================================================

  function createSunnyEnvironment(THREE, renderer) {
    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();

    const envScene = new THREE.Scene();
    envScene.background = new THREE.Color(0xc7e8ff);

    const addPanel = (color, intensity, x, y, z, sx, sy) => {
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(sx, sy),
        new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(intensity), side: THREE.DoubleSide })
      );
      m.position.set(x, y, z);
      m.lookAt(0, 0, 0);
      envScene.add(m);
    };

    addPanel(0xfffbeb, 1.26,  10, 14,  10, 12, 12);
    addPanel(0xe0f2fe, 0.85, -12,  9,  -8, 14, 10);
    addPanel(0xffffff, 0.9,   0, 16, -10, 16,  8);
    addPanel(0x86efac, 0.9,   0, -8,   0, 24, 24);

    const rt = pmrem.fromScene(envScene, 0.04);
    envScene.traverse(o => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) o.material.dispose();
    });
    pmrem.dispose();
    return rt;
  }

  function createContactShadowTexture(THREE) {
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    const c = size / 2;
    const grad = ctx.createRadialGradient(c, c, 2, c, c, c);
    grad.addColorStop(0.0, 'rgba(15, 23, 42, 0.42)');
    grad.addColorStop(0.55, 'rgba(15, 23, 42, 0.18)');
    grad.addColorStop(1.0, 'rgba(15, 23, 42, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
    const tex = new THREE.CanvasTexture(canvas);
    tex.needsUpdate = true;
    return tex;
  }

  // ============================================================================
  // 2. PEDINE ANIMALI PREMIUM (VINYL TOY / COLLECTOR EDITION)
  // ============================================================================

  function createSharedTokenGeometries(THREE) {
    const basePts = [
      new THREE.Vector2(0.001, 0.0),
      new THREE.Vector2(0.32,  0.0),
      new THREE.Vector2(0.33,  0.016),
      new THREE.Vector2(0.33,  0.048),
      new THREE.Vector2(0.305, 0.062),
      new THREE.Vector2(0.305, 0.084),
      new THREE.Vector2(0.28,  0.098),
      new THREE.Vector2(0.001, 0.098)
    ];
    const baseGeo = new THREE.LatheGeometry(basePts, 32);
    baseGeo.computeVertexNormals();

    const colorBandGeo = new THREE.TorusGeometry(0.312, 0.017, 10, 32);
    colorBandGeo.rotateX(Math.PI / 2);

    const trimGeo = new THREE.TorusGeometry(0.285, 0.012, 8, 32);
    trimGeo.rotateX(Math.PI / 2);

    const eyeGeo = new THREE.SphereGeometry(0.032, 32, 24);
    const glintGeo = new THREE.SphereGeometry(0.011, 32, 24);
    const glintSmallGeo = new THREE.SphereGeometry(0.006, 32, 24);
    const cheekGeo = new THREE.SphereGeometry(0.028, 32, 24);

    const shadowGeo = new THREE.PlaneGeometry(0.86, 0.86);
    shadowGeo.rotateX(-Math.PI / 2);

    return { baseGeo, colorBandGeo, trimGeo, eyeGeo, glintGeo, glintSmallGeo, cheekGeo, shadowGeo };
  }

  function makeBevelShape(THREE, pts, depth, bevelSize = 0.016, bevelThickness = 0.016, curveSegments = 6) {
    const shape = new THREE.Shape();
    shape.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) shape.lineTo(pts[i][0], pts[i][1]);
    shape.closePath();
    const geo = new THREE.ExtrudeGeometry(shape, {
      depth,
      bevelEnabled: true,
      bevelSegments: 3,
      steps: 1,
      bevelSize,
      bevelThickness,
      curveSegments
    });
    geo.center();
    geo.computeVertexNormals();
    return geo;
  }

  function makeLatheBody(THREE, profilePairs, radialSegments = 26) {
    const pts = profilePairs.map(([r, y]) => new THREE.Vector2(Math.max(0.001, r), y));
    const geo = new THREE.LatheGeometry(pts, radialSegments);
    geo.computeVertexNormals();
    return geo;
  }

  // Kit modelli: volumi smussati e geometrie condivise
  function proKit(THREE, g) {
    const cache = proKit.cache || (proKit.cache = {});
    const mat = (c, rough = 0.45, coat = 0.5) => new THREE.MeshPhysicalMaterial({ color: c, roughness: rough, clearcoat: coat, clearcoatRoughness: 0.3 });
    const add = (geo, m, x = 0, y = 0, z = 0) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); o.castShadow = o.receiveShadow = true; g.add(o); return o; };
    // prisma smussato estruso lungo Z
    const prism = (key, pts, depth, bevel) => cache[key] || (cache[key] = (() => {
      const s = new THREE.Shape(pts.map(p => new THREE.Vector2(p[0], p[1])));
      const geo = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelOffset: -bevel, bevelSegments: 3 });
      geo.translate(0, 0, -depth / 2);
      return geo;
    })());
    const box = (w, h, d, m, x, y, z, r = Math.min(w, h, d) * 0.18) =>
      add(prism(`b${w},${h},${d},${r}`, [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]], d - 2 * r, r), m, x, y, z);
    const gable = (w, h, d, m, y) => add(prism(`g${w},${h},${d}`, [[-w / 2, 0], [w / 2, 0], [0, h]], d, 0.008), m, 0, y, 0);
    return { mat, add, box, gable };
  }

  function createDetailedHouseMesh(THREE) {
    const g = new THREE.Group(), k = proKit(THREE, g);
    const wall = k.mat(0xfff4dc), roof = k.mat(0x17a34a, 0.3, 0.9), trim = k.mat(0xffffff), wood = k.mat(0x8a4b20), glass = k.mat(0x3aa9e8, 0.08, 1);
    k.box(0.19, 0.022, 0.19, k.mat(0xb8b2a7), 0, 0.011, 0);
    k.box(0.17, 0.125, 0.165, wall, 0, 0.083, 0);
    k.gable(0.205, 0.1, 0.19, roof, 0.143);
    k.box(0.022, 0.016, 0.2, roof, 0, 0.243, 0);
    k.box(0.034, 0.08, 0.034, k.mat(0xb4432f), 0.05, 0.215, -0.035);
    k.box(0.044, 0.012, 0.044, trim, 0.05, 0.258, -0.035);
    [1, -1].forEach(s => {
      k.box(0.048, 0.078, 0.008, trim, -0.035, 0.06, s * 0.083);
      k.box(0.036, 0.068, 0.01, wood, -0.035, 0.055, s * 0.085);
      k.box(0.058, 0.054, 0.008, trim, 0.038, 0.09, s * 0.083);
      k.box(0.044, 0.04, 0.01, glass, 0.038, 0.09, s * 0.085);
      k.box(0.004, 0.042, 0.012, trim, 0.038, 0.09, s * 0.086, 0.001);
      k.box(0.062, 0.012, 0.022, wood, 0.038, 0.06, s * 0.088);
    });
    return g;
  }

  function createDetailedHotelMesh(THREE) {
    const g = new THREE.Group(), k = proKit(THREE, g);
    const body = k.mat(0xd92d27, 0.35, 0.8), trim = k.mat(0xfff1cf), roof = k.mat(0x8f1d1d, 0.3, 0.9), glass = k.mat(0xffe58a, 0.1, 1), gold = k.mat(0xf5c518, 0.2, 1);
    glass.emissive.setHex(0x7a4d00);
    k.box(0.44, 0.035, 0.28, trim, 0, 0.018, 0);
    k.box(0.37, 0.3, 0.21, body, 0, 0.185, 0);
    [0.135, 0.235, 0.34].forEach(y => k.box(0.395, 0.018, 0.232, trim, 0, y, 0));
    k.gable(0.4, 0.1, 0.22, roof, 0.348);
    [1, -1].forEach(s => {
      [-0.12, -0.04, 0.04, 0.12].forEach(x => [0.185, 0.287].forEach(y => k.box(0.042, 0.056, 0.01, glass, x, y, s * 0.108)));
      k.box(0.07, 0.085, 0.012, gold, 0, 0.078, s * 0.108);
      k.box(0.13, 0.016, 0.06, roof, 0, 0.13, s * 0.13);
      [-0.055, 0.055].forEach(x => k.box(0.012, 0.09, 0.012, gold, x, 0.078, s * 0.14));
    });
    k.box(0.008, 0.09, 0.008, gold, 0, 0.485, 0);
    k.box(0.06, 0.032, 0.004, body, 0.032, 0.515, 0);
    return g;
  }

  function createStylizedTree(THREE, scale = 1) {
    const g = new THREE.Group(), k = proKit(THREE, g);
    const leaf = proKit.ball || (proKit.ball = new THREE.IcosahedronGeometry(1, 1));
    const trunk = k.add(proKit.trunk || (proKit.trunk = new THREE.CylinderGeometry(0.045, 0.075, 0.34, 10)), k.mat(0x8a5a34, 0.8, 0), 0, 0.17, 0);
    trunk.receiveShadow = false;
    const greens = [k.mat(0x2f9e44, 0.7, 0.1), k.mat(0x40b556, 0.7, 0.1), k.mat(0x5cc968, 0.7, 0.1)];
    [[0, 0.46, 0, 0.23, 0], [0.15, 0.4, 0.05, 0.15, 1], [-0.14, 0.42, -0.04, 0.16, 1], [0.02, 0.62, 0.03, 0.16, 2], [-0.02, 0.43, 0.14, 0.13, 2]]
      .forEach(([x, y, z, r, c]) => k.add(leaf, greens[c], x, y, z).scale.setScalar(r));
    g.scale.setScalar(scale);
    return g;
  }

  function createCar(THREE, color) {
    const g = new THREE.Group(), k = proKit(THREE, g);
    const paint = k.mat(color, 0.2, 1), glass = k.mat(0xbfe3ff, 0.05, 1), tyre = k.mat(0x1f2430, 0.8, 0), chrome = k.mat(0xe8edf3, 0.15, 1);
    k.box(0.8, 0.2, 0.42, paint, 0, 0.19, 0, 0.07);
    k.box(0.44, 0.19, 0.38, paint, -0.05, 0.35, 0, 0.08);
    k.box(0.34, 0.11, 0.39, glass, -0.05, 0.36, 0, 0.03);
    const wheel = proKit.wheel || (proKit.wheel = new THREE.CylinderGeometry(0.095, 0.095, 0.07, 24).rotateX(Math.PI / 2));
    const hub = proKit.hub || (proKit.hub = new THREE.CylinderGeometry(0.045, 0.045, 0.08, 16).rotateX(Math.PI / 2));
    [-0.25, 0.25].forEach(x => [-0.2, 0.2].forEach(z => { k.add(wheel, tyre, x, 0.1, z); k.add(hub, chrome, x, 0.1, z); }));
    [-0.13, 0.13].forEach(z => k.box(0.02, 0.05, 0.08, chrome, 0.4, 0.2, z));
    return g;
  }

  // Pedine: finitura lucida da miniatura, ombre vere e scala maggiore
  function createAnimalToken(THREE, ...args) {
    const token = createAnimalTokenBase(THREE, ...args), done = new Map();
    token.pivot.traverse(o => {
      if (!o.isMesh || !o.material.isMeshStandardMaterial) return;
      const m = o.material;
      if (!done.has(m)) done.set(m, new THREE.MeshPhysicalMaterial({ color: m.color, map: m.map, metalness: m.metalness, roughness: Math.min(m.roughness, 0.4), clearcoat: 1, clearcoatRoughness: 0.18, emissive: m.emissive, emissiveIntensity: m.emissiveIntensity, transparent: m.transparent, opacity: m.opacity, side: m.side }));
      o.material = done.get(m);
      o.castShadow = o.receiveShadow = true;
    });
    const big = new THREE.Group();
    [...token.pivot.children].forEach(c => big.add(c));
    big.scale.setScalar(1.35);
    token.pivot.add(big);
    return token;
  }

  function createAnimalTokenBase(THREE, type, accentColor, shared, shadowMat) {
    const alias = { penguin: 'pinguino', cat: 'gatto', dog: 'shiba_inu' };
    const kind = alias[type] || type;

    const rootGroup = new THREE.Group();
    const bodyPivot = new THREE.Group();
    rootGroup.add(bodyPivot);

    const shadowMesh = new THREE.Mesh(shared.shadowGeo, shadowMat.clone());
    shadowMesh.position.y = 0.005;
    shadowMesh.renderOrder = 1;
    rootGroup.add(shadowMesh);

    const vinylMat = (hex, rough = 0.22, metal = 0.05) =>
      new THREE.MeshStandardMaterial({
        color: hex,
        roughness: rough,
        metalness: metal,
        envMapIntensity: 1.2
      });

    const plinthMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.24,
      metalness: 0.15,
      envMapIntensity: 1.25
    });
    const playerRingMat = new THREE.MeshStandardMaterial({
      color: accentColor,
      roughness: 0.20,
      metalness: 0.45,
      emissive: new THREE.Color(accentColor).multiplyScalar(0.10),
      envMapIntensity: 1.3
    });
    const goldMat = new THREE.MeshStandardMaterial({
      color: 0xfacc15,
      roughness: 0.18,
      metalness: 0.82,
      envMapIntensity: 1.45
    });
    const eyeMat = vinylMat(0x0b1020, 0.05, 0.15);
    const glintMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const blushMat = vinylMat(0xfda4af, 0.45, 0.0);

    // Basetta bianca lucida + anello giocatore + ghiera oro
    bodyPivot.add(new THREE.Mesh(shared.baseGeo, plinthMat));
    const colorBand = new THREE.Mesh(shared.colorBandGeo, playerRingMat);
    colorBand.position.y = 0.058;
    bodyPivot.add(colorBand);
    const trimMesh = new THREE.Mesh(shared.trimGeo, goldMat);
    trimMesh.position.y = 0.096;
    bodyPivot.add(trimMesh);

    const add = (geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.rotation.set(rx, ry, rz);
      m.scale.set(sx, sy, sz);
      m.castShadow = true;
      bodyPivot.add(m);
      return m;
    };

    const addExpressiveEyes = (x, y, z, eyeScale = 1, blushY = null, blushZ = null) => {
      [-1, 1].forEach(side => {
        add(shared.eyeGeo, eyeMat, side * x, y, z, 0, 0, 0, eyeScale, eyeScale * 1.06, eyeScale);
        add(shared.glintGeo, glintMat, side * x + 0.009 * eyeScale, y + 0.011 * eyeScale, z + 0.025 * eyeScale, 0, 0, 0, eyeScale, eyeScale, eyeScale);
        add(shared.glintSmallGeo, glintMat, side * x - 0.007 * eyeScale, y - 0.009 * eyeScale, z + 0.026 * eyeScale, 0, 0, 0, eyeScale, eyeScale, eyeScale);
        if (blushY !== null) {
          add(shared.cheekGeo, blushMat, side * (x + 0.036), blushY, blushZ ?? (z - 0.01), 0, 0, 0, 1.15, 0.65, 0.45);
        }
      });
    };

    if (kind === 'pinguino') {
      const coatMat = vinylMat(0x1e293b, 0.22, 0.08);
      const bellyMat = vinylMat(0xffffff, 0.26, 0.02);
      const beakMat = vinylMat(0xf97316, 0.22, 0.05);
      const scarfMat = playerRingMat;

      // Corpo paffuto tornito ad alta definizione
      const bodyGeo = makeLatheBody(THREE, [
        [0.001, 0.095],
        [0.185, 0.11],
        [0.220, 0.21],
        [0.205, 0.34],
        [0.165, 0.44],
        [0.172, 0.54],
        [0.145, 0.62],
        [0.075, 0.67],
        [0.001, 0.685]
      ], 28);
      add(bodyGeo, coatMat, 0, 0, 0, 0, 0, 0, 1.02, 1.0, 0.96);

      // Pancia e viso a cuore bianchi
      add(new THREE.SphereGeometry(0.172, 32, 24), bellyMat, 0, 0.31, 0.068, -0.06, 0, 0, 0.9, 1.24, 0.74);
      add(new THREE.SphereGeometry(0.118, 32, 24), bellyMat, -0.042, 0.535, 0.072, 0, 0, 0, 0.82, 0.92, 0.72);
      add(new THREE.SphereGeometry(0.118, 32, 24), bellyMat,  0.042, 0.535, 0.072, 0, 0, 0, 0.82, 0.92, 0.72);

      // Sciarpina avvolta sul collo nel colore del giocatore + lembo svolazzante
      const scarfTorus = new THREE.TorusGeometry(0.168, 0.032, 10, 24);
      scarfTorus.rotateX(Math.PI / 2);
      add(scarfTorus, scarfMat, 0, 0.435, 0.01, 0.06, 0, 0);
      const scarfTail = makeBevelShape(THREE, [
        [-0.028, 0.0], [0.028, 0.0], [0.036, -0.13], [-0.036, -0.13]
      ], 0.018, 0.008, 0.008, 2);
      add(scarfTail, scarfMat, 0.09, 0.37, 0.165, -0.18, 0.25, 0.15);

      // Ciuffetto sulla testa
      const tuftGeo = new THREE.ConeGeometry(0.028, 0.075, 10);
      add(tuftGeo, coatMat, 0, 0.705, 0.01, -0.25, 0, 0.15);
      add(tuftGeo, coatMat, -0.02, 0.695, -0.01, -0.35, 0, 0.45, 0.8, 0.8, 0.8);

      // Pinne laterali dinamiche
      const wingGeo = makeBevelShape(THREE, [
        [0.0, 0.13], [-0.052, 0.02], [-0.038, -0.14], [0.025, -0.16], [0.058, 0.02]
      ], 0.030, 0.014, 0.014, 4);
      add(wingGeo, coatMat, -0.215, 0.33, -0.01, 0.14, 0.18,  0.34);
      add(wingGeo, coatMat,  0.215, 0.33, -0.01, 0.14, -0.18, -0.34, -1, 1, 1);

      // Becco arrotondato espressivo
      const beakGeo = new THREE.ConeGeometry(0.058, 0.12, 16);
      beakGeo.rotateX(Math.PI / 2 + 0.15);
      add(beakGeo, beakMat, 0, 0.515, 0.195, 0, 0, 0, 1.15, 0.75, 1.0);

      // Zampe palmate morbide
      const footGeo = makeBevelShape(THREE, [
        [-0.055, -0.065], [0.055, -0.065], [0.076, 0.072], [0.0, 0.098], [-0.076, 0.072]
      ], 0.028, 0.013, 0.013, 3);
      add(footGeo, beakMat, -0.092, 0.114, 0.125, Math.PI / 2, 0, -0.22);
      add(footGeo, beakMat,  0.092, 0.114, 0.125, Math.PI / 2, 0,  0.22);

      addExpressiveEyes(0.068, 0.555, 0.148, 1.05, 0.515, 0.145);

    } else if (kind === 'gatto') {
      const furMat = vinylMat(0xf59e0b, 0.25, 0.04);
      const stripeMat = vinylMat(0xc2410c, 0.28, 0.04);
      const creamMat = vinylMat(0xfffbeb, 0.28, 0.02);
      const pinkMat = vinylMat(0xf472b6, 0.20, 0.05);

      const bodyGeo = makeLatheBody(THREE, [
        [0.001, 0.095],
        [0.190, 0.11],
        [0.200, 0.20],
        [0.158, 0.31],
        [0.124, 0.40],
        [0.105, 0.45],
        [0.001, 0.465]
      ], 24);
      add(bodyGeo, furMat, 0, 0, -0.01, 0.06, 0, 0, 0.98, 1.0, 1.06);

      // Pettorina crema + zampette anteriori sedute
      add(new THREE.SphereGeometry(0.124, 32, 24), creamMat, 0, 0.295, 0.076, -0.14, 0, 0, 0.88, 1.24, 0.68);
      const pawGeo = new THREE.CapsuleGeometry(0.036, 0.085, 6, 12);
      add(pawGeo, creamMat, -0.068, 0.155, 0.145, 0.35, 0,  0.08);
      add(pawGeo, creamMat,  0.068, 0.155, 0.145, 0.35, 0, -0.08);

      // Collarino con campanellino d'oro
      const catCollar = new THREE.TorusGeometry(0.118, 0.020, 8, 22);
      catCollar.rotateX(Math.PI / 2);
      add(catCollar, playerRingMat, 0, 0.41, 0.015, 0.08, 0, 0);
      add(new THREE.SphereGeometry(0.030, 32, 24), goldMat, 0, 0.392, 0.135);

      // Testa felina ampia + striature tigrati sulla fronte
      add(new THREE.SphereGeometry(0.175, 32, 24), furMat, 0, 0.53, 0.025, 0, 0, 0, 1.12, 0.94, 0.98);
      [-0.042, 0, 0.042].forEach((sx, idx) => {
        const bar = new THREE.CapsuleGeometry(0.011, idx === 1 ? 0.045 : 0.032, 4, 8);
        add(bar, stripeMat, sx, 0.665, 0.115, 0.65, 0, 0);
      });

      // Musetto con doppie guanciotte "w" e nasino rosa
      add(new THREE.SphereGeometry(0.046, 32, 24), creamMat, -0.038, 0.49, 0.165, 0, 0, 0, 1.05, 0.85, 0.82);
      add(new THREE.SphereGeometry(0.046, 32, 24), creamMat,  0.038, 0.49, 0.165, 0, 0, 0, 1.05, 0.85, 0.82);
      add(new THREE.SphereGeometry(0.024, 32, 24), pinkMat, 0, 0.512, 0.198, 0, 0, 0, 1.15, 0.8, 0.8);

      // Orecchie appuntite con interno rosa
      const earGeo = makeBevelShape(THREE, [
        [-0.064, -0.056], [0.064, -0.056], [0.008, 0.098]
      ], 0.034, 0.014, 0.014, 3);
      const innerEarGeo = makeBevelShape(THREE, [
        [-0.034, -0.034], [0.034, -0.034], [0.004, 0.056]
      ], 0.014, 0.006, 0.006, 2);

      add(earGeo, furMat, -0.108, 0.675, 0.01, 0.08, 0.18,  0.22);
      add(innerEarGeo, pinkMat, -0.105, 0.672, 0.028, 0.08, 0.18,  0.22);
      add(earGeo, furMat,  0.108, 0.675, 0.01, 0.08, -0.18, -0.22, -1, 1, 1);
      add(innerEarGeo, pinkMat, 0.105, 0.672, 0.028, 0.08, -0.18, -0.22, -1, 1, 1);

      // Coda sinuosa bicolore
      const tailCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0.0,   0.145, -0.15),
        new THREE.Vector3(-0.15, 0.165, -0.22),
        new THREE.Vector3(-0.24, 0.275, -0.13),
        new THREE.Vector3(-0.20, 0.400, -0.02),
        new THREE.Vector3(-0.15, 0.480,  0.03)
      ]);
      add(new THREE.TubeGeometry(tailCurve, 22, 0.030, 10, false), stripeMat);

      addExpressiveEyes(0.070, 0.548, 0.168, 1.06, 0.505, 0.165);

    } else if (kind === 'shiba_inu') {
      const coatMat = vinylMat(0xea580c, 0.25, 0.04);
      const creamMat = vinylMat(0xfffbeb, 0.28, 0.02);
      const darkNose = vinylMat(0x111827, 0.12, 0.10);

      const bodyGeo = makeLatheBody(THREE, [
        [0.001, 0.095],
        [0.190, 0.11],
        [0.200, 0.21],
        [0.178, 0.32],
        [0.138, 0.41],
        [0.001, 0.435]
      ], 24);
      add(bodyGeo, coatMat, 0, 0, -0.01, 0.08, 0, 0, 0.98, 1.0, 1.08);

      // Petto soffice crema + zampette
      add(new THREE.SphereGeometry(0.140, 32, 24), creamMat, 0, 0.285, 0.082, -0.16, 0, 0, 0.92, 1.22, 0.74);
      const pawGeo = new THREE.CapsuleGeometry(0.038, 0.085, 6, 12);
      add(pawGeo, creamMat, -0.075, 0.155, 0.15, 0.3, 0,  0.06);
      add(pawGeo, creamMat,  0.075, 0.155, 0.15, 0.3, 0, -0.06);

      // Bandana/collarino nel colore del giocatore con medaglietta oro
      const collarGeo = new THREE.TorusGeometry(0.136, 0.025, 8, 22);
      collarGeo.rotateX(Math.PI / 2);
      add(collarGeo, playerRingMat, 0, 0.395, 0.015, 0.10, 0, 0);
      add(new THREE.SphereGeometry(0.028, 32, 24), goldMat, 0, 0.380, 0.152);

      // Testa larga con guance Shiba + sopracciglia crema iconiche
      add(new THREE.SphereGeometry(0.178, 32, 24), coatMat, 0, 0.52, 0.03, 0, 0, 0, 1.12, 0.96, 0.96);
      add(new THREE.SphereGeometry(0.162, 32, 24), creamMat, 0, 0.486, 0.065, 0, 0, 0, 1.12, 0.78, 0.86);
      const browGeo = new THREE.SphereGeometry(0.022, 32, 24);
      add(browGeo, creamMat, -0.056, 0.592, 0.165, 0, 0, -0.25, 1.2, 0.75, 0.6);
      add(browGeo, creamMat,  0.056, 0.592, 0.165, 0, 0,  0.25, 1.2, 0.75, 0.6);

      // Muso appuntito + tartufo nero lucido
      const snoutGeo = makeBevelShape(THREE, [
        [-0.060, -0.044], [0.060, -0.044], [0.038, 0.044], [-0.038, 0.044]
      ], 0.105, 0.018, 0.018, 3);
      add(snoutGeo, creamMat, 0, 0.486, 0.178, 0.06, 0, 0);
      add(new THREE.SphereGeometry(0.030, 32, 24), darkNose, 0, 0.506, 0.242, 0, 0, 0, 1.15, 0.85, 0.9);

      // Orecchie triangolari Shiba
      const earGeo = makeBevelShape(THREE, [
        [-0.058, -0.05], [0.058, -0.05], [0.0, 0.088]
      ], 0.036, 0.014, 0.014, 3);
      const earInGeo = makeBevelShape(THREE, [
        [-0.030, -0.03], [0.030, -0.03], [0.0, 0.052]
      ], 0.014, 0.006, 0.006, 2);
      add(earGeo, coatMat, -0.108, 0.665, 0.025, 0.14, 0.22,  0.18);
      add(earInGeo, creamMat, -0.105, 0.662, 0.042, 0.14, 0.22,  0.18);
      add(earGeo, coatMat,  0.108, 0.665, 0.025, 0.14, -0.22, -0.18);
      add(earInGeo, creamMat, 0.105, 0.662, 0.042, 0.14, -0.22, -0.18);

      // Coda arricciata morbida
      const tailCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0.0,   0.195, -0.16),
        new THREE.Vector3(0.02,  0.315, -0.25),
        new THREE.Vector3(0.05,  0.425, -0.19),
        new THREE.Vector3(0.03,  0.400, -0.10),
        new THREE.Vector3(-0.02, 0.325, -0.13)
      ]);
      add(new THREE.TubeGeometry(tailCurve, 22, 0.042, 10, false), coatMat);

      addExpressiveEyes(0.072, 0.548, 0.168, 1.02, 0.506, 0.162);

    } else if (kind === 'capybara') {
      const bodyMat = vinylMat(0x9a5b32, 0.28, 0.03);
      const snoutMat = vinylMat(0x7c4521, 0.30, 0.03);
      const darkMat = vinylMat(0x451a03, 0.26, 0.04);
      const orangeMat = vinylMat(0xf97316, 0.18, 0.06);
      const leafMat = vinylMat(0x22c55e, 0.24, 0.04);

      // Corpo barilotto super morbido
      const torsoGeo = makeLatheBody(THREE, [
        [0.001, -0.205],
        [0.160, -0.172],
        [0.204, -0.05],
        [0.204,  0.085],
        [0.172,  0.185],
        [0.001,  0.220]
      ], 24);
      add(torsoGeo, bodyMat, 0, 0.268, -0.02, Math.PI / 2 - 0.16, 0, 0, 1.04, 1.0, 0.94);

      const legGeo = new THREE.CapsuleGeometry(0.046, 0.085, 6, 12);
      add(legGeo, snoutMat, -0.102, 0.152,  0.095);
      add(legGeo, snoutMat,  0.102, 0.152,  0.095);
      add(legGeo, snoutMat, -0.108, 0.152, -0.115);
      add(legGeo, snoutMat,  0.108, 0.152, -0.115);

      // Testa squadrata-morbida con muso scuro e narici
      const headGeo = makeBevelShape(THREE, [
        [-0.105, -0.082], [0.105, -0.082], [0.114, 0.050],
        [0.082, 0.094], [-0.082, 0.094], [-0.114, 0.050]
      ], 0.230, 0.036, 0.040, 4);
      add(headGeo, snoutMat, 0, 0.480, 0.098, 0.06, 0, 0);

      const nosePadGeo = makeBevelShape(THREE, [
        [-0.070, -0.042], [0.070, -0.042], [0.058, 0.040], [-0.058, 0.040]
      ], 0.036, 0.016, 0.016, 3);
      add(nosePadGeo, darkMat, 0, 0.474, 0.242, 0.06, 0, 0);

      // Orecchie arrotondate
      const earGeo = new THREE.SphereGeometry(0.042, 32, 24);
      add(earGeo, darkMat, -0.118, 0.585, -0.01, 0, 0, 0, 0.72, 1.08, 0.92);
      add(earGeo, darkMat,  0.118, 0.585, -0.01, 0, 0, 0, 0.72, 1.08, 0.92);

      // Yuzu/arancia lucida sulla testa con fogliolina doppia
      add(new THREE.SphereGeometry(0.068, 32, 24), orangeMat, 0, 0.652, 0.088);
      const leafGeo = makeBevelShape(THREE, [
        [0.0, 0.0], [0.052, 0.022], [0.076, 0.0], [0.052, -0.022]
      ], 0.010, 0.005, 0.005, 3);
      add(leafGeo, leafMat, 0.030, 0.718, 0.088, 0.2, 0.3, 0.25);

      // Occhi zen semi-chiusi + guanciotte
      const chillEyeGeo = new THREE.CapsuleGeometry(0.014, 0.038, 6, 8);
      chillEyeGeo.rotateZ(Math.PI / 2);
      add(chillEyeGeo, eyeMat, -0.106, 0.532, 0.145, 0, -0.4, -0.1);
      add(chillEyeGeo, eyeMat,  0.106, 0.532, 0.145, 0,  0.4,  0.1);
      add(shared.cheekGeo, blushMat, -0.118, 0.495, 0.152, 0, -0.5, 0, 1.1, 0.65, 0.45);
      add(shared.cheekGeo, blushMat,  0.118, 0.495, 0.152, 0,  0.5, 0, 1.1, 0.65, 0.45);

    } else if (kind === 'axolotl') {
      const skinMat = vinylMat(0xf9a8d4, 0.22, 0.05);
      const headMat = vinylMat(0xfce7f3, 0.22, 0.04);
      const gillMat = vinylMat(0xec4899, 0.20, 0.06);

      const bodyGeo = makeLatheBody(THREE, [
        [0.001, 0.095],
        [0.172, 0.11],
        [0.184, 0.20],
        [0.160, 0.305],
        [0.128, 0.395],
        [0.001, 0.420]
      ], 24);
      add(bodyGeo, skinMat, 0, 0, 0.01, 0.06, 0, 0, 0.96, 1.0, 1.04);

      const armGeo = new THREE.CapsuleGeometry(0.030, 0.088, 6, 10);
      add(armGeo, skinMat, -0.172, 0.315, 0.055, 0.4, 0,  0.65);
      add(armGeo, skinMat,  0.172, 0.315, 0.055, 0.4, 0, -0.65);

      // Testa larga sorridente
      add(new THREE.SphereGeometry(0.194, 32, 24), headMat, 0, 0.512, 0.025, 0.05, 0, 0, 1.18, 0.84, 0.96);

      // Sorrisino curvo
      const smileCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(-0.058, 0.482, 0.192),
        new THREE.Vector3( 0.0,   0.466, 0.205),
        new THREE.Vector3( 0.058, 0.482, 0.192)
      ]);
      add(new THREE.TubeGeometry(smileCurve, 12, 0.008, 6, false), gillMat);

      // 6 branchie esterne piumate
      const gillGeo = makeBevelShape(THREE, [
        [0.0, -0.020], [0.142, -0.030], [0.166, 0.0], [0.142, 0.030], [0.0, 0.020]
      ], 0.020, 0.009, 0.009, 3);

      [-1, 1].forEach(side => {
        [
          { dy:  0.072, rz: 0.42,  ry: -0.15 },
          { dy:  0.006, rz: 0.05,  ry: -0.22 },
          { dy: -0.060, rz: -0.32, ry: -0.15 }
        ].forEach(cfg => {
          const m = add(gillGeo, gillMat, side * 0.244, 0.518 + cfg.dy, 0.0, 0, side * cfg.ry, side * cfg.rz);
          if (side < 0) m.scale.x = -1;
        });
      });

      // Coda crestata
      const crestGeo = makeBevelShape(THREE, [
        [0.0, 0.29], [-0.085, 0.18], [-0.195, 0.055], [-0.26, -0.065], [-0.15, -0.098], [-0.032, 0.022]
      ], 0.024, 0.011, 0.011, 4);
      add(crestGeo, gillMat, 0, 0.24, -0.15, 0, Math.PI / 2, 0);

      addExpressiveEyes(0.088, 0.532, 0.184, 1.05, 0.495, 0.175);

    } else {
      // PROCIONE
      const greyMat = vinylMat(0x64748b, 0.26, 0.04);
      const lightFur = vinylMat(0xf1f5f9, 0.28, 0.02);
      const maskMat = vinylMat(0x0f172a, 0.20, 0.06);
      const whiteEye = vinylMat(0xffffff, 0.10, 0.05);

      const bodyGeo = makeLatheBody(THREE, [
        [0.001, 0.095],
        [0.196, 0.11],
        [0.214, 0.21],
        [0.186, 0.325],
        [0.144, 0.415],
        [0.001, 0.440]
      ], 24);
      add(bodyGeo, greyMat, 0, 0, -0.01, 0.06, 0, 0, 1.0, 1.0, 1.04);

      add(new THREE.SphereGeometry(0.148, 32, 24), lightFur, 0, 0.270, 0.072, -0.12, 0, 0, 0.92, 1.15, 0.72);
      const pawGeo = new THREE.CapsuleGeometry(0.028, 0.070, 6, 10);
      add(pawGeo, maskMat, -0.135, 0.305, 0.115, 0.75, 0.25,  0.35);
      add(pawGeo, maskMat,  0.135, 0.305, 0.115, 0.75, -0.25, -0.35);

      // Testa + mascherina bandito + sopracciglia bianche
      add(new THREE.SphereGeometry(0.176, 32, 24), greyMat, 0, 0.515, 0.025, 0, 0, 0, 1.16, 0.92, 0.96);

      const maskGeo = makeBevelShape(THREE, [
        [-0.148, -0.030], [-0.044, -0.046], [0.0, -0.016], [0.044, -0.046], [0.148, -0.030],
        [0.132,   0.040], [0.038,   0.046], [0.0,  0.020], [-0.038, 0.046], [-0.132, 0.040]
      ], 0.050, 0.015, 0.015, 4);
      add(maskGeo, maskMat, 0, 0.532, 0.158, 0.05, 0, 0);

      const muzzleGeo = makeBevelShape(THREE, [
        [-0.058, -0.040], [0.058, -0.040], [0.038, 0.038], [-0.038, 0.038]
      ], 0.088, 0.016, 0.016, 3);
      add(muzzleGeo, lightFur, 0, 0.478, 0.182, 0.08, 0, 0);
      add(new THREE.SphereGeometry(0.028, 32, 24), maskMat, 0, 0.496, 0.238);

      const earGeo = makeBevelShape(THREE, [
        [-0.052, -0.044], [0.052, -0.044], [0.038, 0.062], [-0.038, 0.062]
      ], 0.030, 0.015, 0.015, 4);
      add(earGeo, lightFur, -0.116, 0.660, 0.015, 0.1, 0.15,  0.22);
      add(earGeo, lightFur,  0.116, 0.660, 0.015, 0.1, -0.15, -0.22);

      // Coda folta ad anelli
      const tailGeo = makeLatheBody(THREE, [
        [0.001, 0.0], [0.048, 0.03], [0.078, 0.12], [0.082, 0.22], [0.066, 0.30], [0.001, 0.355]
      ], 18);
      add(tailGeo, greyMat, 0, 0.155, -0.15, -0.68, 0, 0);

      const ringGeo = new THREE.TorusGeometry(0.070, 0.018, 8, 18);
      ringGeo.rotateX(Math.PI / 2);
      add(ringGeo, maskMat, 0, 0.252, -0.215, -0.68, 0, 0);
      add(ringGeo, maskMat, 0, 0.328, -0.268, -0.68, 0, 0, 0.9, 0.9, 0.9);

      [-1, 1].forEach(side => {
        add(shared.eyeGeo, whiteEye, side * 0.074, 0.538, 0.184, 0, 0, 0, 1.05, 1.05, 0.8);
        add(shared.eyeGeo, eyeMat, side * 0.072, 0.538, 0.200, 0, 0, 0, 0.58, 0.58, 0.58);
        add(shared.glintGeo, glintMat, side * 0.078, 0.545, 0.215, 0, 0, 0, 0.75, 0.75, 0.75);
      });
    }

    return { mesh: rootGroup, pivot: bodyPivot, shadow: shadowMesh };
  }

  // ============================================================================
  // 3. DADI PROFESSIONALI
  // ============================================================================

  function createRoundedBoxGeometry(THREE, size, radius, segments = 4) {
    const seg = segments * 3;
    const geo = new THREE.BoxGeometry(size, size, size, seg, seg, seg);
    const pos = geo.attributes.position;
    const v = new THREE.Vector3();
    const c = new THREE.Vector3();
    const halfInner = size / 2 - radius;

    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      c.set(
        Math.max(-halfInner, Math.min(halfInner, v.x)),
        Math.max(-halfInner, Math.min(halfInner, v.y)),
        Math.max(-halfInner, Math.min(halfInner, v.z))
      );
      v.sub(c);
      if (v.lengthSq() > 1e-8) {
        v.normalize().multiplyScalar(radius).add(c);
        pos.setXYZ(i, v.x, v.y, v.z);
      }
    }
    geo.computeVertexNormals();
    return geo;
  }

  function createDieFaceTextures(THREE, val) {
    const S = 512;
    const cAlbedo = document.createElement('canvas'); cAlbedo.width = S; cAlbedo.height = S;
    const ctxA = cAlbedo.getContext('2d');
    const cBump = document.createElement('canvas'); cBump.width = S; cBump.height = S;
    const ctxB = cBump.getContext('2d');
    const cRough = document.createElement('canvas'); cRough.width = S; cRough.height = S;
    const ctxR = cRough.getContext('2d');

    ctxA.fillStyle = '#FFFFFF'; ctxA.fillRect(0, 0, S, S);
    ctxB.fillStyle = '#FFFFFF'; ctxB.fillRect(0, 0, S, S);
    ctxR.fillStyle = '#383838'; ctxR.fillRect(0, 0, S, S);

    const pipLayouts = {
      1: [[0.5, 0.5]],
      2: [[0.28, 0.28], [0.72, 0.72]],
      3: [[0.26, 0.26], [0.5, 0.5], [0.74, 0.74]],
      4: [[0.28, 0.28], [0.72, 0.28], [0.28, 0.72], [0.72, 0.72]],
      5: [[0.26, 0.26], [0.74, 0.26], [0.5, 0.5], [0.26, 0.74], [0.74, 0.74]],
      6: [[0.28, 0.23], [0.72, 0.23], [0.28, 0.5], [0.72, 0.5], [0.28, 0.77], [0.72, 0.77]]
    }[val];

    const baseR = val === 1 ? 60 : 44;

    for (const [px, py] of pipLayouts) {
      const x = px * S, y = py * S;
      const bGrad = ctxB.createRadialGradient(x, y, baseR * 0.25, x, y, baseR * 1.18);
      bGrad.addColorStop(0.0, '#000000'); bGrad.addColorStop(0.78, '#1A1A1A');
      bGrad.addColorStop(0.92, '#B0B0B0'); bGrad.addColorStop(1.0, '#FFFFFF');
      ctxB.fillStyle = bGrad; ctxB.beginPath(); ctxB.arc(x, y, baseR * 1.2, 0, Math.PI * 2); ctxB.fill();

      ctxR.fillStyle = '#121212'; ctxR.beginPath(); ctxR.arc(x, y, baseR * 0.95, 0, Math.PI * 2); ctxR.fill();

      const paintGrad = ctxA.createRadialGradient(x - baseR * 0.22, y - baseR * 0.22, 3, x, y, baseR);
      if (val === 1) {
        paintGrad.addColorStop(0, '#EF4444'); paintGrad.addColorStop(0.65, '#DC2626'); paintGrad.addColorStop(1, '#7F1D1D');
      } else {
        paintGrad.addColorStop(0, '#334155'); paintGrad.addColorStop(0.65, '#1E293B'); paintGrad.addColorStop(1, '#090D16');
      }
      ctxA.fillStyle = paintGrad; ctxA.beginPath(); ctxA.arc(x, y, baseR * 0.96, 0, Math.PI * 2); ctxA.fill();
    }

    const map = new THREE.CanvasTexture(cAlbedo); map.anisotropy = 4; setSRGB(map, THREE);
    const bumpMap = new THREE.CanvasTexture(cBump); bumpMap.anisotropy = 4;
    const roughnessMap = new THREE.CanvasTexture(cRough); roughnessMap.anisotropy = 4;
    return { map, bumpMap, roughnessMap };
  }

  function createProfessionalDice(THREE, scene, shadowGeo, shadowMat) {
    const size = 0.62;
    const bodyGeo = createRoundedBoxGeometry(THREE, size, size * 0.16, 4);

    const faceOrder = [3, 4, 1, 6, 2, 5];
    const materials = faceOrder.map(val => {
      const { map, bumpMap, roughnessMap } = createDieFaceTextures(THREE, val);
      return new THREE.MeshStandardMaterial({
        map, bumpMap, bumpScale: 0.018, roughnessMap,
        roughness: 1.0, metalness: 0.04, envMapIntensity: 1.15
      });
    });

    const dice = [];
    for (let i = 0; i < 2; i++) {
      const mesh = new THREE.Mesh(bodyGeo, materials);
      mesh.castShadow = true;
      mesh.position.set(i === 0 ? -0.58 : 0.58, BOARD_TOP_Y + size / 2, 0.9);
      scene.add(mesh);

      const shadow = new THREE.Mesh(shadowGeo, shadowMat.clone());
      shadow.position.set(mesh.position.x, BOARD_TOP_Y + 0.005, mesh.position.z);
      shadow.scale.setScalar(1.12);
      scene.add(shadow);

      dice.push({
        mesh, shadow, size,
        startPos: mesh.position.clone(),
        landPos: mesh.position.clone(),
        startQuat: mesh.quaternion.clone(),
        endQuat: mesh.quaternion.clone(),
        spinAxis: new THREE.Vector3(1, 0, 0),
        spinTurns: 3,
        rockAxis: new THREE.Vector3(0, 0, 1)
      });
    }
    return dice;
  }

  // ============================================================================
  // 4. CASE E ALBERGHI 3D DETTAGLIATI (MINIATURE REALI)
  // ============================================================================

  function createChanceDeck3D(THREE) {
    const g = new THREE.Group();

    // Base bianca arrotondata
    const pad = new THREE.Mesh(
      new THREE.BoxGeometry(1.85, 0.08, 1.25),
      new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.35 })
    );
    pad.position.y = 0.04;
    pad.receiveShadow = true;
    g.add(pad);

    // Texture top carta gialla/arancio con "?"
    const c = document.createElement('canvas');
    c.width = 512; c.height = 340;
    const ctx = c.getContext('2d');
    const grad = ctx.createLinearGradient(0, 0, 0, 340);
    grad.addColorStop(0, '#FACC15');
    grad.addColorStop(1, '#F59E0B');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 340);

    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 18;
    ctx.strokeRect(20, 20, 472, 300);

    ctx.font = '900 185px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 12;
    ctx.strokeStyle = '#B45309';
    ctx.strokeText('?', 256, 178);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText('?', 256, 178);

    const topTex = new THREE.CanvasTexture(c);
    setSRGB(topTex, THREE);
    const sideMat = new THREE.MeshStandardMaterial({ color: 0xfef3c7, roughness: 0.45 });
    const topMat = new THREE.MeshStandardMaterial({ map: topTex, roughness: 0.28 });

    // Pila di 3 blocchi leggermente sfalsati per effetto mazzo reale
    for (let i = 0; i < 3; i++) {
      const cardBlock = new THREE.Mesh(
        new THREE.BoxGeometry(1.56, 0.11, 1.02),
        [sideMat, sideMat, i === 2 ? topMat : sideMat, sideMat, sideMat, sideMat]
      );
      cardBlock.position.set(i * 0.015 - 0.015, 0.135 + i * 0.105, (i % 2 ? 0.012 : -0.012));
      cardBlock.rotation.y = (i - 1) * 0.035;
      cardBlock.castShadow = true;
      cardBlock.receiveShadow = true;
      g.add(cardBlock);
    }

    return g;
  }

  function createCommunityChest3D(THREE) {
    const g = new THREE.Group();

    const skyMat    = new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.28, metalness: 0.08 });
    const deepSky   = new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.30, metalness: 0.10 });
    const goldMat   = new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.22, metalness: 0.78 });
    const silverMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.25, metalness: 0.72 });

    // Piedistallo in pietra chiara
    const pad = new THREE.Mesh(
      new THREE.BoxGeometry(1.75, 0.08, 1.30),
      new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.4 })
    );
    pad.position.y = 0.04;
    pad.receiveShadow = true;
    g.add(pad);

    // Corpo inferiore del baule azzurro
    const box = new THREE.Mesh(new THREE.BoxGeometry(1.32, 0.56, 0.86), skyMat);
    box.position.y = 0.36;
    box.castShadow = true;
    box.receiveShadow = true;
    g.add(box);

    // Coperchio bombato azzurro intenso
    const lid = new THREE.Mesh(
      new THREE.CylinderGeometry(0.43, 0.43, 1.32, 18, 1, false, 0, Math.PI),
      deepSky
    );
    lid.rotation.z = Math.PI / 2;
    lid.position.y = 0.64;
    lid.castShadow = true;
    g.add(lid);

    // Fasce metalliche laterali e centrali
    [-0.56, 0.56].forEach(bx => {
      const strap = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.58, 0.90), goldMat);
      strap.position.set(bx, 0.36, 0);
      g.add(strap);

      const lidStrap = new THREE.Mesh(
        new THREE.CylinderGeometry(0.445, 0.445, 0.12, 18, 1, false, 0, Math.PI),
        goldMat
      );
      lidStrap.rotation.z = Math.PI / 2;
      lidStrap.position.set(bx, 0.64, 0);
      g.add(lidStrap);
    });

    // Lucchetto frontale d'argento e oro
    const lockPlate = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.28, 0.08), goldMat);
    lockPlate.position.set(0, 0.56, 0.44);
    g.add(lockPlate);

    const keyhole = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.06, 12), silverMat);
    keyhole.rotation.x = Math.PI / 2;
    keyhole.position.set(0, 0.54, 0.47);
    g.add(keyhole);

    return g;
  }

  // ============================================================================
  // 6. DIORAMA CENTRALE E CITTÀ ESTERNA STILE MONOPOLY GO!
  // ============================================================================


  // Dettagli di città e parco (disegni originali)
  function createKit(THREE, g) {
    const geo = new THREE.BoxGeometry(1, 1, 1), ball = new THREE.SphereGeometry(1, 32, 24), mats = {};
    const mat = c => mats[c] || (mats[c] = new THREE.MeshStandardMaterial({ color: c, roughness: 0.6 }));
    const put = (shape, c, x, y, z, w, h, d) => { const m = new THREE.Mesh(shape, mat(c)); m.position.set(x, y, z); m.scale.set(w, h, d); g.add(m); return m; };
    return { box: (...a) => put(geo, ...a), ball: (...a) => put(ball, ...a) };
  }

  function decoratePark(THREE, g) {
    const k = createKit(THREE, g), y = BOARD_TOP_Y;
    [[2.95, -0.55, 0], [-2.9, -1.3, 1], [-1.35, 2.3, 2], [2.9, 1.3, 3], [1.35, -2.25, 2]].forEach(([x, z, kind]) => {
      const house = createLandmark(THREE, kind);
      house.position.set(x, y, z); house.rotation.y = Math.PI / 4; house.scale.setScalar(0.95); g.add(house);
    });
    [-1, 1].forEach(s => {
      k.box(0x3f9142, s * 1.7, y + 0.09, 3.45, 0.9, 0.18, 0.18); k.box(0x3f9142, s * 1.7, y + 0.09, -3.45, 0.9, 0.18, 0.18);
      k.box(0x9a6434, s * 1.55, y + 0.12, s * 0.6, 0.18, 0.05, 0.55); k.box(0x9a6434, s * 1.66, y + 0.23, s * 0.6, 0.04, 0.17, 0.55);
      [[2.2, 0.5], [2.45, 0.75], [0.7, 2.1], [0.45, 3.55]].forEach(([x, z], i) => k.ball(i % 2 ? 0xffffff : 0xfde047, s * x, y + 0.05, -s * z, 0.06, 0.05, 0.06));
    });
  }

  // Fontana a due vasche con getti, schizzi e onde animate
  function createFountain(THREE) {
    const g = new THREE.Group(), k = proKit(THREE, g);
    g.name = 'fontana';
    const stone = k.mat(0xe9e2d0, 0.6, 0.2);
    const lathe = (pts, m, y) => k.add(new THREE.LatheGeometry(pts.map(p => new THREE.Vector2(p[0], p[1])), 48), m, 0, y, 0);
    lathe([[0, 0], [0.66, 0], [0.7, 0.05], [0.64, 0.08], [0.66, 0.2], [0.7, 0.23], [0.66, 0.26], [0.57, 0.24], [0.55, 0.09], [0, 0.09]], stone, 0);
    lathe([[0, 0], [0.13, 0], [0.09, 0.08], [0.07, 0.24], [0.11, 0.3], [0.27, 0.36], [0.3, 0.41], [0.26, 0.42], [0.21, 0.38], [0, 0.37]], stone, 0.09);
    lathe([[0, 0], [0.05, 0], [0.04, 0.14], [0.08, 0.18], [0, 0.22]], stone, 0.46);
    const water = new THREE.MeshPhysicalMaterial({ color: 0x35b9e9, roughness: 0.08, clearcoat: 1, transparent: true, opacity: 0.86 });
    const disc = (r, y) => k.add(new THREE.CircleGeometry(r, 48).rotateX(-Math.PI / 2), water, 0, y, 0);
    disc(0.56, 0.2); disc(0.23, 0.485);
    const foam = new THREE.MeshBasicMaterial({ color: 0xe8fbff, transparent: true, opacity: 0.85, depthWrite: false });
    const rings = [0, 1, 2].map(() => {
      const r = k.add(new THREE.RingGeometry(0.93, 1, 48).rotateX(-Math.PI / 2), foam.clone(), 0, 0.203, 0);
      r.castShadow = false; return r;
    });
    const count = 150, drops = new THREE.InstancedMesh(new THREE.SphereGeometry(0.016, 8, 6), foam, count), d = new THREE.Object3D();
    drops.frustumCulled = false; g.add(drops);
    g.userData.update = (t) => {
      for (let i = 0; i < count; i++) {
        const u = (t * 0.9 + (i * 0.618) % 1) % 1, top = i < 50;
        const a = top ? i * 2.4 : (i % 10) * Math.PI / 5 + (i % 3) * 0.04;
        // getto centrale verso l'alto, poi dieci archi che ricadono nella vasca grande
        const r = top ? 0.02 + u * 0.18 : 0.27 + u * 0.22;
        const y = top ? 0.68 + 1.5 * u * (1 - u) - 0.19 * u : 0.5 + 0.62 * u * (1 - u) - 0.3 * u;
        d.position.set(Math.cos(a) * r, y, Math.sin(a) * r);
        d.scale.set(1, 1.5 - u * 0.5, 1); d.updateMatrix(); drops.setMatrixAt(i, d.matrix);
      }
      drops.instanceMatrix.needsUpdate = true;
      rings.forEach((ring, i) => { const u = (t * 0.55 + i / 3) % 1; ring.scale.setScalar(0.32 + u * 0.22); ring.material.opacity = 0.7 * (1 - u); });
    };
    g.userData.update(0);
    return g;
  }

  // Monumenti del parco (disegni originali)
  function createLandmark(THREE, kind) {
    const g = new THREE.Group(), k = proKit(THREE, g);
    const marble = k.mat(0xf1e9d8, 0.5, 0.4), glass = k.mat(0x4aa8dc, 0.06, 1), wood = k.mat(0x7a4a2e), gold = k.mat(0xf2c230, 0.2, 1);
    const roof = k.mat([0x3f8f86, 0xc25a3d, 0x4f74b3, 0xb8433a][kind], 0.3, 0.9);
    const cyl = (r1, r2, h, m, x, y, z, s = 32) => k.add(new THREE.CylinderGeometry(r1, r2, h, s), m, x, y, z);
    const windows = (xs, ys, z) => xs.forEach(x => ys.forEach(y => { k.box(0.12, 0.15, 0.02, marble, x, y, z, 0.006); k.box(0.085, 0.115, 0.02, glass, x, y, z + 0.009, 0.006); }));
    [0, 1, 2].forEach(i => k.box(1.02 - i * 0.07, 0.035, 0.82 - i * 0.07, marble, 0, 0.018 + i * 0.035, 0, 0.008));
    if (kind === 0 || kind === 2) {
      // banca con cupola / teatro con frontone
      k.box(0.74, 0.46, 0.46, marble, 0, 0.33, -0.08, 0.02);
      [-0.3, -0.1, 0.1, 0.3].forEach(x => { cyl(0.032, 0.04, 0.4, marble, x, 0.31, 0.25); k.box(0.1, 0.035, 0.1, marble, x, 0.52, 0.25, 0.006); });
      k.box(0.84, 0.07, 0.68, marble, 0, 0.57, 0.01, 0.012);
      k.box(0.14, 0.24, 0.02, wood, 0, 0.23, 0.155, 0.006);
      windows([-0.22, 0.22], [0.3], 0.155);
      if (kind === 0) {
        cyl(0.23, 0.25, 0.12, marble, 0, 0.66, -0.06);
        k.add(new THREE.SphereGeometry(0.23, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2), roof, 0, 0.72, -0.06);
        cyl(0.035, 0.05, 0.09, gold, 0, 0.98, -0.06);
      } else k.gable(0.86, 0.24, 0.66, roof, 0.605);
    } else if (kind === 1) {
      // municipio con torre dell'orologio
      k.box(0.78, 0.4, 0.5, marble, 0, 0.3, 0, 0.02);
      k.gable(0.86, 0.2, 0.56, roof, 0.5);
      k.box(0.24, 0.6, 0.24, marble, 0, 0.66, 0.1, 0.02);
      k.add(new THREE.ConeGeometry(0.21, 0.28, 4).rotateY(Math.PI / 4), roof, 0, 1.1, 0.1);
      cyl(0.075, 0.075, 0.02, gold, 0, 0.83, 0.228).rotation.x = Math.PI / 2;
      cyl(0.058, 0.058, 0.022, marble, 0, 0.83, 0.232).rotation.x = Math.PI / 2;
      k.box(0.008, 0.045, 0.008, wood, 0, 0.848, 0.248, 0.001); k.box(0.034, 0.008, 0.008, wood, 0.014, 0.83, 0.248, 0.001);
      k.box(0.13, 0.22, 0.02, wood, 0, 0.21, 0.256, 0.006);
      windows([-0.27, -0.15, 0.15, 0.27], [0.22, 0.4], 0.252);
    } else {
      // serra di vetro con volta
      k.box(0.8, 0.26, 0.5, marble, 0, 0.23, 0, 0.02);
      k.add(new THREE.CylinderGeometry(0.25, 0.25, 0.76, 32, 1, false, 0, Math.PI).rotateZ(Math.PI / 2), glass, 0, 0.36, 0);
      [-0.38, -0.19, 0, 0.19, 0.38].forEach(x => k.add(new THREE.TorusGeometry(0.252, 0.014, 8, 32, Math.PI).rotateY(Math.PI / 2), marble, x, 0.36, 0));
      windows([-0.28, -0.14, 0.14, 0.28], [0.23], 0.252);
      k.box(0.14, 0.2, 0.02, wood, 0, 0.2, 0.256, 0.006);
    }
    return g;
  }

  function createCentralParkDiorama(THREE) {
    const g = new THREE.Group();

    // Baule Probabilità (azzurro) in alto a sinistra/centro-nord
    const chest = createCommunityChest3D(THREE);
    chest.position.set(0, BOARD_TOP_Y, -2.85);
    chest.scale.setScalar(0.88);
    g.add(chest);

    // Mazzo Imprevisti (giallo) in basso/centro-sud
    const chance = createChanceDeck3D(THREE);
    chance.position.set(0, BOARD_TOP_Y, 2.85);
    chance.scale.setScalar(0.88);
    g.add(chance);

    // Fontana 3D sul lato sinistro del parco
    const fountain = createFountain(THREE);
    fountain.position.set(-2.95, BOARD_TOP_Y, 0.45);
    g.add(fountain);

    // Mini edificio classico sul lato destro del parco


    // Alberelli e cespugli decorativi nel parco
    const treeCoords = [
      [-3.3, -2.5, 0.95], [-2.5, -3.2, 0.75], [2.6, -3.1, 0.90], [3.3, -2.3, 0.75],
      [-3.2,  2.4, 0.85], [-2.4,  3.2, 0.70], [2.7,  3.1, 0.88], [3.3,  2.2, 0.72]
    ];
    for (const [tx, tz, sc] of treeCoords) {
      const tr = createStylizedTree(THREE, sc);
      tr.position.set(tx, BOARD_TOP_Y, tz);
      g.add(tr);
    }

    decoratePark(THREE, g);
    return g;
  }

  // Unisce le parti dello stesso colore: città ricca ma leggera anche sul telefono
  function mergeByColor(THREE, source) {
    source.updateMatrixWorld(true);
    const buckets = new Map(), out = new THREE.Group();
    source.traverse(o => {
      if (!o.isMesh) return;
      const key = o.material.color.getHex();
      if (!buckets.has(key)) buckets.set(key, { mat: o.material, pos: [], nor: [] });
      const geo = (o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone()).applyMatrix4(o.matrixWorld);
      const b = buckets.get(key), p = geo.attributes.position.array, n = geo.attributes.normal.array;
      for (let i = 0; i < p.length; i++) { b.pos.push(p[i]); b.nor.push(n[i]); }
      geo.dispose();
    });
    buckets.forEach(b => {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(b.nor, 3));
      const m = new THREE.Mesh(geo, b.mat);
      m.castShadow = m.receiveShadow = true;
      out.add(m);
    });
    return out;
  }

  function createSurroundingCityDiorama(THREE) {
    const root = new THREE.Group(), src = new THREE.Group(), k = proKit(THREE, src);
    const mats = {}, M = c => mats[c] || (mats[c] = k.mat(c, 0.6, 0.2));
    const cube = new THREE.BoxGeometry(1, 1, 1);
    const flat = (c, x, y, z, w, h, d) => k.add(cube, M(c), x, y, z).scale.set(w, h, d);
    const ball = new THREE.IcosahedronGeometry(1, 1);
    const orb = (c, x, y, z, r) => k.add(ball, M(c), x, y, z).scale.setScalar(r);
    const ROAD = HALF + 1.55, RIVER = -14.9;

    flat(0xcfe3a6, 0, -0.27, 0, 58, 0.06, 58);
    // Marciapiede attorno al tabellone e griglia di strade con strisce
    [-1, 1].forEach(s => {
      flat(0xe9e2d2, 0, -0.21, s * (ROAD - 1.1), 2 * ROAD - 1.8, 0.07, 0.5);
      flat(0xe9e2d2, s * (ROAD - 1.1), -0.21, 0, 0.5, 0.07, 2 * ROAD - 2.7);
      flat(0xe9e2d2, 0, -0.232, s * ROAD, 44, 0.05, 2.5);
      flat(0xe9e2d2, s * ROAD, -0.231, 0, 2.5, 0.05, 44);
      flat(0x9aa1ab, 0, -0.205, s * ROAD, 44, 0.03, 1.7);
      flat(0x9aa1ab, s * ROAD, -0.204, 0, 1.7, 0.03, 44);
      for (let t = -20; t <= 20; t += 1.1) if (Math.abs(Math.abs(t) - ROAD) > 1.8) {
        flat(0xffffff, t, -0.185, s * ROAD, 0.55, 0.008, 0.07);
        flat(0xffffff, s * ROAD, -0.184, t, 0.07, 0.008, 0.55);
      }
      [-1, 1].forEach(e => { for (let i = -3; i <= 3; i++) {
        flat(0xffffff, e * (ROAD - 1.5), -0.182, s * ROAD + i * 0.22, 0.6, 0.008, 0.11);
        flat(0xffffff, s * ROAD + i * 0.22, -0.181, e * (ROAD - 1.5), 0.11, 0.008, 0.6);
      } });
    });

    // Fiume con argini, ringhiere e due ponti
    flat(0x49b6e8, RIVER, -0.19, 0, 2.4, 0.04, 44);
    [-1.35, 1.35].forEach(o => {
      flat(0xd8cbb0, RIVER + o, -0.15, 0, 0.3, 0.16, 44);
      for (let z = -20; z <= 20; z += 0.8) flat(0x3f4a5a, RIVER + o, 0.05, z, 0.05, 0.25, 0.05);
    });
    [-ROAD, ROAD].forEach(z => {
      flat(0xc99a6b, RIVER, 0, z, 3.1, 0.12, 1.9);
      [-0.95, 0.95].forEach(o => { flat(0xf1e6cf, RIVER, 0.25, z + o, 3.1, 0.07, 0.1); [-1.3, -0.65, 0, 0.65, 1.3].forEach(x => flat(0xf1e6cf, RIVER + x, 0.13, z + o, 0.09, 0.2, 0.09)); });
    });

    const walls = [0xf2c9a0, 0xf6e3b4, 0xe58f7b, 0xbcd8e8, 0xf3ead8, 0xcde3c4];
    const roofs = [0xc9533f, 0x5d7fb5, 0xe2803c, 0x8d98a8, 0x3f9d8f];
    const awn = [0xe2503c, 0xf08a2c, 0x2f9e8f, 0xd94f86];
    let n = 0;
    // Palazzo: la facciata con negozio guarda il tabellone
    const building = (x, z, w, d, floors) => {
      const i = n++, h = 0.55 + floors * 0.48, wall = walls[i % 6], roof = roofs[i % 5], y0 = -0.2;
      const turn = Math.abs(x) > Math.abs(z) ? (x > 0 ? -Math.PI / 2 : Math.PI / 2) : (z > 0 ? Math.PI : 0);
      const g = new THREE.Group(), b = proKit(THREE, g);
      const box = (c, px, py, pz, bw, bh, bd, r) => r > 0.03 ? b.box(bw, bh, bd, M(c), px, py, pz, r) : b.add(cube, M(c), px, py, pz).scale.set(bw, bh, bd);
      box(0xbfb6a4, 0, 0.04, 0, w + 0.14, 0.08, d + 0.14);
      box(wall, 0, h / 2, 0, w, h, d, 0.06);
      box(0xfff8ea, 0, 0.6, 0, w + 0.07, 0.07, d + 0.07);
      box(0xfff8ea, 0, h, 0, w + 0.12, 0.09, d + 0.12);
      if (i % 3) {
        b.gable(w + 0.16, 0.55, d + 0.1, M(roof), h + 0.04);
        box(0xa85a44, w * 0.24, h + 0.42, -d * 0.2, 0.16, 0.42, 0.16, 0.02);
      } else {
        box(roof, 0, h + 0.1, 0, w - 0.05, 0.12, d - 0.05, 0.02);
        box(0xd5dbe3, -w * 0.2, h + 0.24, -d * 0.15, 0.4, 0.18, 0.35, 0.04);
        box(0x8d98a8, w * 0.22, h + 0.22, d * 0.18, 0.22, 0.14, 0.22, 0.04);
      }
      const cols = Math.max(2, Math.floor(w / 0.55)), step = w / cols;
      for (let c = 0; c < cols; c++) {
        const px = -w / 2 + step * (c + 0.5);
        for (let f = 0; f < floors; f++) [1, -1].forEach(s => {
          const py = 0.9 + f * 0.48;
          box(0xfff8ea, px, py, s * d / 2, 0.32, 0.32, 0.04);
          box(0x4a90c8, px, py, s * (d / 2 + 0.018), 0.24, 0.25, 0.02);
          box(0xfff8ea, px, py, s * (d / 2 + 0.032), 0.02, 0.25, 0.01, 0.002);
          box(0xbfb6a4, px, py - 0.18, s * (d / 2 + 0.02), 0.36, 0.035, 0.09);
        });
        box(c === 0 ? 0x7a4a2e : 0x2f6f96, px, 0.3, d / 2 + 0.01, step * 0.72, c === 0 ? 0.46 : 0.34, 0.04);
      }
      for (let s = 0; s < 8; s++) box(s % 2 ? 0xffffff : awn[i % 4], -w / 2 + (s + 0.5) * w / 8, 0.54, d / 2 + 0.12, w / 8, 0.05, 0.24);
      g.position.set(x, y0, z); g.rotation.y = turn; src.add(g);
    };

    const tree = (x, z, s) => { const t = createStylizedTree(THREE, s); t.position.set(x, -0.22, z); src.add(t); };
    [-1, 1].forEach(s => {
      [-4.6, -1.55, 1.55, 4.6].forEach((t, i) => {
        building(t, s * 10.5, 2.1, 1.6, 1 + (i + (s > 0 ? 0 : 1)) % 3);
        building(s * 10.5, t, 2.1, 1.6, 1 + (i + 2) % 3);
        building(t, s * 13.3, 2.3, 1.7, 2);
        if (s > 0) building(13.3, t, 2.3, 1.7, 1 + i % 2);
        tree(t + 1.52, s * 9.25, 0.85); tree(s * 9.25, t + 1.52, 0.85);
      });
      [-1, 1].forEach(e => {
        building(s * 10.4, e * 10.4, 1.5, 1.5, 2);
        building(s * 12.5, e * 10.4, 1.6, 1.5, 1);
        [0, 0.8, 1.6].forEach(o => tree(s * (9.6 + o), e * 12.2, 0.9 + (o % 1) * 0.3));
      });
    });

    // Lampioni, panchine, siepi e passanti
    [-1, 1].forEach(s => [-5.6, -2.8, 0, 2.8, 5.6].forEach((t, i) => [[t, s * 8.75], [s * 8.75, t]].forEach(([x, z], j) => {
      flat(0x2f3947, x, 0.28, z, 0.06, 1, 0.06); flat(0x2f3947, x, 0.79, z, 0.2, 0.05, 0.2); orb(0xffe9a3, x, 0.89, z, 0.09);
      const px = x + (j ? 0 : 0.7), pz = z + (j ? 0.7 : 0);
      if (i % 2) { flat(awn[i % 4], px, -0.01, pz, 0.16, 0.26, 0.12); orb(0xf2c29b, px, 0.21, pz, 0.09); }
      else { flat(0x9a6434, px, -0.06, pz, j ? 0.18 : 0.55, 0.06, j ? 0.55 : 0.18); orb(0x3f9142, px + (j ? 0 : 0.5), -0.09, pz + (j ? 0.5 : 0), 0.16); }
    })));

    root.add(mergeByColor(THREE, src));
    [[2.6, ROAD + 0.4, 0, 0xef4444], [-3.4, -ROAD - 0.4, Math.PI, 0xfacc15], [ROAD + 0.4, -2.4, Math.PI / 2, 0x3b82f6],
      [-ROAD - 0.4, 3.2, -Math.PI / 2, 0x10b981], [11.5, ROAD - 0.4, Math.PI, 0x8b5cf6], [-ROAD + 0.4, -11.5, -Math.PI / 2, 0xf97316]].forEach(([x, z, ry, c]) => {
      const car = createCar(THREE, c); car.position.set(x, -0.19, z); car.rotation.y = ry; root.add(car);
    });
    return root;
  }

  function getTileTransform(index) {
    if (index === 0)  return { x:  5.3, z:  5.3, side: 0, rotY: 0 };
    if (index < 10)   return { x:  4.5 - (index - 0.5) * TILE_W, z:  5.3, side: 0, rotY: 0 };
    if (index === 10) return { x: -5.3, z:  5.3, side: 1, rotY: -Math.PI / 2 };
    if (index < 20)   return { x: -5.3, z:  4.5 - (index - 10.5) * TILE_W, side: 1, rotY: -Math.PI / 2 };
    if (index === 20) return { x: -5.3, z: -5.3, side: 2, rotY: Math.PI };
    if (index < 30)   return { x: -4.5 + (index - 20.5) * TILE_W, z: -5.3, side: 2, rotY: Math.PI };
    if (index === 30) return { x:  5.3, z: -5.3, side: 3, rotY: Math.PI / 2 };
    return { x: 5.3, z: -4.5 + (index - 30.5) * TILE_W, side: 3, rotY: Math.PI / 2 };
  }

  function drawLocomotive(ctx, cx, cy, s) {
    ctx.save(); ctx.translate(cx, cy); ctx.scale(s, s);
    ctx.fillStyle = '#111827';
    ctx.beginPath(); ctx.moveTo(-26, -12); ctx.lineTo(-32, -32); ctx.lineTo(-14, -32); ctx.lineTo(-18, -12); ctx.closePath(); ctx.fill();
    ctx.beginPath(); ctx.arc(0, -13, 8, Math.PI, 0); ctx.fill();
    ctx.fillRect(-30, -13, 44, 24); ctx.fillRect(12, -26, 26, 37); ctx.fillRect(9, -30, 32, 5);
    ctx.fillStyle = '#F8FAFC'; ctx.fillRect(18, -20, 14, 12); ctx.fillStyle = '#111827';
    ctx.beginPath(); ctx.moveTo(-30, 11); ctx.lineTo(-42, 22); ctx.lineTo(-26, 22); ctx.closePath(); ctx.fill();
    [-20, -2, 22].forEach((wx, idx) => {
      const r = idx === 2 ? 11 : 8.5;
      ctx.beginPath(); ctx.arc(wx, 18, r, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#F8FAFC'; ctx.beginPath(); ctx.arc(wx, 18, r * 0.35, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#111827';
    });
    ctx.fillRect(-22, 16, 46, 3.5);
    ctx.restore();
  }

  function drawQuestionMark(ctx, cx, cy, s, fillHex) {
    ctx.save(); ctx.translate(cx, cy); ctx.scale(s, s);
    ctx.font = '900 112px Georgia, "Times New Roman", serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
    ctx.lineWidth = 8; ctx.strokeStyle = '#111827'; ctx.strokeText('?', 0, 4);
    ctx.fillStyle = fillHex; ctx.fillText('?', 0, 4);
    ctx.restore();
  }

  function drawTreasureChest(ctx, cx, cy, s) {
    ctx.save(); ctx.translate(cx, cy); ctx.scale(s, s);
    ctx.lineJoin = 'round'; ctx.lineWidth = 3.5; ctx.strokeStyle = '#111827';
    ctx.fillStyle = '#0284C7';
    ctx.beginPath(); ctx.moveTo(-34, -8); ctx.lineTo(-28, -32); ctx.quadraticCurveTo(0, -40, 28, -32); ctx.lineTo(34, -8); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#FACC15';
    [[-16, -8], [-5, -12], [7, -11], [17, -7]].forEach(([mx, my]) => {
      ctx.beginPath(); ctx.arc(mx, my, 7.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    });
    ctx.fillStyle = '#38BDF8'; ctx.fillRect(-34, -6, 68, 34); ctx.strokeRect(-34, -6, 68, 34);
    ctx.fillStyle = '#FBBF24'; ctx.fillRect(-7, -10, 14, 16); ctx.strokeRect(-7, -10, 14, 16);
    ctx.restore();
  }

  function drawLightbulb(ctx, cx, cy, s) {
    ctx.save(); ctx.translate(cx, cy); ctx.scale(s, s);
    ctx.strokeStyle = '#111827'; ctx.lineWidth = 3.2;
    ctx.fillStyle = '#FACC15';
    ctx.beginPath(); ctx.arc(0, -10, 23, Math.PI * 0.78, Math.PI * 0.22, false); ctx.lineTo(11, 16); ctx.lineTo(-11, 16); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#94A3B8'; ctx.fillRect(-10, 16, 20, 12); ctx.strokeRect(-10, 16, 20, 12);
    ctx.restore();
  }

  function drawFaucet(ctx, cx, cy, s) {
    ctx.save(); ctx.translate(cx, cy); ctx.scale(s, s);
    ctx.strokeStyle = '#111827'; ctx.lineWidth = 3.2; ctx.lineJoin = 'round';
    ctx.fillStyle = '#CBD5E1'; ctx.fillRect(-18, -32, 36, 6); ctx.strokeRect(-18, -32, 36, 6);
    ctx.fillStyle = '#E2E8F0';
    ctx.beginPath(); ctx.moveTo(32, -10); ctx.lineTo(-12, -10); ctx.quadraticCurveTo(-28, -10, -28, 8); ctx.lineTo(-14, 8); ctx.quadraticCurveTo(-14, 2, -6, 2); ctx.lineTo(32, 2); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#38BDF8';
    ctx.beginPath(); ctx.moveTo(-21, 14); ctx.quadraticCurveTo(-13, 25, -21, 31); ctx.quadraticCurveTo(-29, 25, -21, 14); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.restore();
  }

  function drawDiamondEmblem(ctx, cx, cy, s) {
    ctx.save(); ctx.translate(cx, cy); ctx.scale(s, s);
    ctx.strokeStyle = '#111827'; ctx.lineWidth = 3.2; ctx.fillStyle = '#E2E8F0';
    ctx.beginPath(); ctx.moveTo(0, -22); ctx.lineTo(22, 0); ctx.lineTo(0, 22); ctx.lineTo(-22, 0); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.restore();
  }

  function drawDiamondRing(ctx, cx, cy, s) {
    ctx.save(); ctx.translate(cx, cy); ctx.scale(s, s);
    ctx.strokeStyle = '#D97706'; ctx.lineWidth = 8; ctx.beginPath(); ctx.arc(0, 10, 20, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = '#7DD3FC'; ctx.strokeStyle = '#111827'; ctx.lineWidth = 3.2;
    ctx.beginPath(); ctx.moveTo(-14, -18); ctx.lineTo(-8, -26); ctx.lineTo(8, -26); ctx.lineTo(14, -18); ctx.lineTo(0, -6); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.restore();
  }

  function drawRedCar(ctx, cx, cy, s) {
    ctx.save(); ctx.translate(cx, cy); ctx.scale(s, s);
    ctx.strokeStyle = '#111827'; ctx.lineWidth = 3.5; ctx.lineJoin = 'round';
    ctx.fillStyle = '#DC2626';
    ctx.beginPath(); ctx.moveTo(-48, 12); ctx.quadraticCurveTo(-48, -10, -24, -14); ctx.lineTo(14, -14); ctx.quadraticCurveTo(38, -14, 46, 2); ctx.lineTo(48, 14); ctx.lineTo(-48, 14); ctx.closePath(); ctx.fill(); ctx.stroke();
    [-26, 26].forEach(wx => {
      ctx.fillStyle = '#111827'; ctx.beginPath(); ctx.arc(wx, 16, 13, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#F8FAFC'; ctx.beginPath(); ctx.arc(wx, 16, 6, 0, Math.PI * 2); ctx.fill();
    });
    ctx.restore();
  }

  function drawPoliceman(ctx, cx, cy, s) {
    ctx.save(); ctx.translate(cx, cy); ctx.scale(s, s);
    ctx.strokeStyle = '#111827'; ctx.lineWidth = 3.2;
    ctx.fillStyle = '#1D4ED8'; ctx.fillRect(-22, 2, 44, 34); ctx.strokeRect(-22, 2, 44, 34);
    ctx.fillStyle = '#FDE68A'; ctx.beginPath(); ctx.arc(0, -14, 15, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#1E3A8A'; ctx.fillRect(-20, -34, 40, 13); ctx.strokeRect(-20, -34, 40, 13);
    ctx.restore();
  }

  function createBoardTexture(THREE) {
    const S = 2048;
    const c = document.createElement('canvas');
    c.width = S; c.height = S;
    const ctx = c.getContext('2d');
    const px = S / BOARD_SIZE;

    // Sfondo base crema caldo per le caselle
    ctx.fillStyle = '#F6F4EA';
    ctx.fillRect(0, 0, S, S);

    // Prato verde luminoso al centro (stile Monopoly GO!)
    const pad = CORNER * px;
    const inner = S - 2 * pad;
    const lawnGrad = ctx.createRadialGradient(S / 2, S / 2, 80, S / 2, S / 2, inner * 0.72);
    lawnGrad.addColorStop(0, '#A3E635');
    lawnGrad.addColorStop(1, '#65A30D');
    ctx.fillStyle = lawnGrad;
    ctx.fillRect(pad, pad, inner, inner);

    // Vialetti sabbia nel parco centrale
    ctx.strokeStyle = '#FDE68A';
    ctx.lineWidth = 84;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(pad + 60, pad + 60); ctx.lineTo(S - pad - 60, S - pad - 60);
    ctx.moveTo(S - pad - 60, pad + 60); ctx.lineTo(pad + 60, S - pad - 60);
    ctx.stroke();

    // Piazza centrale circolare
    ctx.fillStyle = '#FEF3C7';
    ctx.beginPath();
    ctx.arc(S / 2, S / 2, 270, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#F59E0B';
    ctx.lineWidth = 10;
    ctx.stroke();

    // Logo centrale MONOPOLY brillante
    ctx.save();
    ctx.translate(S / 2, S / 2);
    ctx.fillStyle = '#DC2626';
    ctx.fillRect(-355, -76, 710, 152);
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 10;
    ctx.strokeRect(-344, -65, 688, 130);

    ctx.fillStyle = '#FFFFFF';
    ctx.font = '900 102px "Trebuchet MS", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('MONOPOLY', 0, 4);
    ctx.restore();

    // Cornici nitide
    ctx.strokeStyle = '#1E293B';
    ctx.lineWidth = 18;
    ctx.strokeRect(9, 9, S - 18, S - 18);
    ctx.lineWidth = 6;
    ctx.strokeRect(pad, pad, inner, inner);

    // Disegno delle 40 caselle
    for (let i = 0; i < 40; i++) {
      const sp = SPACES[i];
      const t = getTileTransform(i);
      const cx = (t.x + HALF) * px;
      const cy = (t.z + HALF) * px;
      const isCorner = i % 10 === 0;
      const w = (isCorner ? CORNER : TILE_W) * px;
      const h = CORNER * px;

      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(-t.rotY);

      ctx.fillStyle = '#F8F7F2';
      ctx.fillRect(-w / 2, -h / 2, w, h);
      ctx.strokeStyle = '#1E293B';
      ctx.lineWidth = 4.5;
      ctx.strokeRect(-w / 2, -h / 2, w, h);

      if (sp.group) {
        ctx.fillStyle = COLOR_GROUPS[sp.group].hex;
        ctx.fillRect(-w / 2 + 2, -h / 2 + 2, w - 4, h * 0.24);
        ctx.beginPath();
        ctx.moveTo(-w / 2, -h / 2 + h * 0.24);
        ctx.lineTo(w / 2, -h / 2 + h * 0.24);
        ctx.stroke();
      }

      ctx.fillStyle = '#0F172A';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      if (isCorner) {
        if (i === 0) {
          ctx.save(); ctx.translate(14, -14); ctx.rotate(-Math.PI / 4);
          ctx.font = '800 15px system-ui, sans-serif';
          ctx.fillText('RITIRATE 200 €', 0, -52);
          ctx.font = '900 72px system-ui, sans-serif';
          ctx.fillText('VIA!', 0, 26);
          ctx.restore();

          ctx.fillStyle = '#DC2626';
          ctx.beginPath();
          ctx.moveTo(-w * 0.36, h * 0.34); ctx.lineTo(-w * 0.14, h * 0.22);
          ctx.lineTo(-w * 0.14, h * 0.29); ctx.lineTo(w * 0.36, h * 0.29);
          ctx.lineTo(w * 0.36, h * 0.39); ctx.lineTo(-w * 0.14, h * 0.39);
          ctx.lineTo(-w * 0.14, h * 0.46); ctx.closePath(); ctx.fill();
        } else if (i === 10) {
          const boxW = w * 0.64, boxH = h * 0.64;
          const bx = w * 0.5 - boxW / 2, by = -h * 0.5 + boxH / 2;
          ctx.fillStyle = '#F59E0B';
          ctx.fillRect(bx - boxW / 2, by - boxH / 2, boxW, boxH);
          ctx.strokeRect(bx - boxW / 2, by - boxH / 2, boxW, boxH);

          ctx.save(); ctx.translate(bx, by); ctx.rotate(-Math.PI / 4);
          ctx.fillStyle = '#111827'; ctx.font = '900 22px system-ui, sans-serif';
          ctx.fillText('PRIGIONE', 0, 56);
          ctx.fillStyle = '#FFFFFF'; ctx.fillRect(-34, -34, 68, 68); ctx.strokeRect(-34, -34, 68, 68);
          for (let bar = -22; bar <= 22; bar += 11) {
            ctx.beginPath(); ctx.moveTo(bar, -34); ctx.lineTo(bar, 34); ctx.stroke();
          }
          ctx.restore();
          ctx.font = '900 22px system-ui, sans-serif';
          ctx.fillText('TRANSITO', w * 0.06, h * 0.36);
        } else if (i === 20) {
          ctx.font = '900 22px system-ui, sans-serif';
          ctx.fillText('PARCHEGGIO', 0, h * 0.36);
          drawRedCar(ctx, 0, -6, 1.15);
        } else if (i === 30) {
          ctx.font = '900 22px system-ui, sans-serif';
          ctx.fillText('PRIGIONE!', 0, h * 0.36);
          drawPoliceman(ctx, 2, -6, 1.2);
        }
      } else {
        const words = sp.name.toUpperCase().split(' ');
        const lines = [];
        let cur = '';
        for (const wd of words) {
          if ((cur + ' ' + wd).trim().length > 11) { if (cur) lines.push(cur); cur = wd; }
          else cur = (cur + ' ' + wd).trim();
        }
        if (cur) lines.push(cur);

        ctx.font = '800 18px system-ui, sans-serif';
        const startY = sp.group ? -h * 0.13 : -h * 0.34;
        lines.forEach((ln, idx) => ctx.fillText(ln, 0, startY + idx * 21));

        if (sp.type === 'railroad') drawLocomotive(ctx, 0, h * 0.08, 1.15);
        else if (sp.type === 'chance') drawQuestionMark(ctx, 0, h * 0.12, 1.18, '#F59E0B');
        else if (sp.type === 'chest') drawTreasureChest(ctx, 0, h * 0.12, 1.15);
        else if (sp.type === 'utility') sp.id === 12 ? drawLightbulb(ctx, 0, h * 0.08, 1.05) : drawFaucet(ctx, 0, h * 0.08, 1.05);
        else if (sp.type === 'tax') sp.id === 4 ? drawDiamondEmblem(ctx, 0, h * 0.08, 1.05) : drawDiamondRing(ctx, 0, h * 0.08, 1.02);

        if (sp.price || sp.amount) {
          ctx.font = '800 20px system-ui, sans-serif';
          ctx.fillText(`€${sp.price || sp.amount}`, 0, h * 0.40);
        }
      }
      ctx.restore();
    }

    const tex = new THREE.CanvasTexture(c);
    tex.anisotropy = 8;
    setSRGB(tex, THREE);
    return tex;
  }

  // ============================================================================
  // 8. SCENA 3D PRINCIPALE
  // ============================================================================

  class MonopolyScene3D {
    constructor(container) {
      this.container = container;
      this.THREE = null;
      this.ready = false;
      this.destroyed = false;
      this.pendingState = null;

      this.tokens = new Map();
      this.tokenAnims = [];
      this.propertyBuildings = new Map(); // tileId -> { count, group, popT }
      this.dice = [];
      this.diceRollJob = null;
      this.lastTime = performance.now();
    }

    async init() {
      const THREE = await ensureThree();
      if (this.destroyed) return;
      this.THREE = THREE;

      this.UP = new THREE.Vector3(0, 1, 0);
      this._vA = new THREE.Vector3();
      this._vB = new THREE.Vector3();
      this._vC = new THREE.Vector3();
      this._qA = new THREE.Quaternion();
      this._dummy = new THREE.Object3D();
      this._color = new THREE.Color();

      this.FACE_NORMALS = [
        { val: 3, n: new THREE.Vector3( 1, 0, 0) },
        { val: 4, n: new THREE.Vector3(-1, 0, 0) },
        { val: 1, n: new THREE.Vector3( 0, 1, 0) },
        { val: 6, n: new THREE.Vector3( 0,-1, 0) },
        { val: 2, n: new THREE.Vector3( 0, 0, 1) },
        { val: 5, n: new THREE.Vector3( 0, 0,-1) }
      ];

      this.scene = new THREE.Scene();
      this.scene.background = new THREE.Color('#BAE6FD');
      this.scene.fog = new THREE.Fog('#BAE6FD', 42, 80);

      const w = this.container.clientWidth || window.innerWidth;
      const h = this.container.clientHeight || window.innerHeight;

      this.camera = new THREE.PerspectiveCamera(42, w / h, 0.6, 110);
      this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      this.renderer.setSize(w, h);
      if (THREE.ColorManagement) THREE.ColorManagement.legacyMode = false;
      if ('outputEncoding' in this.renderer && THREE.sRGBEncoding) this.renderer.outputEncoding = THREE.sRGBEncoding;
      if ('toneMapping' in this.renderer && THREE.ACESFilmicToneMapping) {
        this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
        this.renderer.toneMappingExposure = 0.7;
      }
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      this.container.appendChild(this.renderer.domElement);

      this.envRT = createSunnyEnvironment(THREE, this.renderer);
      this.scene.environment = this.envRT.texture;

      this.shadowTex = createContactShadowTexture(THREE);
      this.baseShadowMat = new THREE.MeshBasicMaterial({
        map: this.shadowTex, transparent: true, depthWrite: false, opacity: 0.85
      });
      this.sharedTokenGeos = createSharedTokenGeometries(THREE);

      this.cam = {
        theta: 0.785, phi: 0.82, radius: 18.0,
        target: new THREE.Vector3(0, 0, 0),
        desiredTheta: 0.785, desiredPhi: 0.82, desiredRadius: 18.0,
        desiredTarget: new THREE.Vector3(0, 0, 0),
        userInteracting: false
      };

      this.setupLights();
      this.buildBoardAndDiorama();
      this.buildOwnerMarkers();
      this.buildingsRoot = new THREE.Group();
      this.scene.add(this.buildingsRoot);

      this.dice = createProfessionalDice(THREE, this.scene, this.sharedTokenGeos.shadowGeo, this.baseShadowMat);
      this.setupControls();

      this.ready = true;
      if (this.pendingState) {
        this.syncState(this.pendingState);
        this.pendingState = null;
      }

      this._onResize = () => this.resize();
      window.addEventListener('resize', this._onResize);
      this._loop = (t) => this.tick(t);
      this._raf = requestAnimationFrame(this._loop);
    }

    setupLights() {
      const THREE = this.THREE;
      this.scene.add(new THREE.HemisphereLight(0xffffff, 0x6f9a62, 0.3));

      const sun = new THREE.DirectionalLight(0xfff1d6, 0.95);
      sun.position.set(11, 18, 10);
      sun.castShadow = true;
      sun.shadow.mapSize.set(2048, 2048);
      sun.shadow.radius = 4;
      sun.shadow.bias = -0.0004;
      sun.shadow.camera.near = 2;
      sun.shadow.camera.far = 45;
      const d = 15;
      sun.shadow.camera.left = -d; sun.shadow.camera.right = d;
      sun.shadow.camera.top = d;   sun.shadow.camera.bottom = -d;
      sun.shadow.bias = -0.0008;
      this.scene.add(sun);

      const fill = new THREE.DirectionalLight(0xe0f2fe, 0.18);
      fill.position.set(-10, 9, -8);
      this.scene.add(fill);
    }

    buildBoardAndDiorama() {
      const THREE = this.THREE;
      const topTex = createBoardTexture(THREE);
      const edgeMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.4 });
      const topMat = new THREE.MeshStandardMaterial({ map: topTex, roughness: 0.48, metalness: 0.02 });
      const slab = new THREE.Mesh(
        new THREE.BoxGeometry(BOARD_SIZE, 0.32, BOARD_SIZE),
        [edgeMat, edgeMat, topMat, edgeMat, edgeMat, edgeMat]
      );
      slab.receiveShadow = true;
      this.scene.add(slab);

      // Cornice bianca rialzata elegante
      const rimMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.32, metalness: 0.08 });
      const rimLen = BOARD_SIZE + 0.34;
      [
        [0, -0.02,  HALF + 0.11, rimLen, 0.36, 0.22],
        [0, -0.02, -HALF - 0.11, rimLen, 0.36, 0.22],
        [ HALF + 0.11, -0.02, 0, 0.22, 0.36, BOARD_SIZE],
        [-HALF - 0.11, -0.02, 0, 0.22, 0.36, BOARD_SIZE]
      ].forEach(([x, y, z, w, h, d]) => {
        const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), rimMat);
        m.position.set(x, y, z);
        m.receiveShadow = true;
        this.scene.add(m);
      });

      this.scene.add(createCentralParkDiorama(THREE));
      this.scene.add(createSurroundingCityDiorama(THREE));
    }

    buildOwnerMarkers() {
      const THREE = this.THREE;
      const ownerGeo = new THREE.BoxGeometry(0.76, 0.05, 0.12);
      const ownerMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.35 });
      this.ownerMesh = new THREE.InstancedMesh(ownerGeo, ownerMat, 28);
      this.ownerMesh.frustumCulled = false;
      this.ownerMesh.count = 0;
      this.scene.add(this.ownerMesh);
    }

    syncState(state) {
      if (!this.ready) { this.pendingState = state; return; }
      const THREE = this.THREE;

      const activeIds = new Set(state.players.filter(p => !p.bankrupt).map(p => p.id));
      for (const [id, obj] of this.tokens.entries()) {
        if (!activeIds.has(id)) {
          this.scene.remove(obj.mesh);
          obj.shadow.material.dispose();
          this.tokens.delete(id);
        }
      }

      const tileGroups = new Map();
      for (const p of state.players) {
        if (p.bankrupt) continue;
        const key = `${p.position}_${p.inJail && p.position === 10 ? 1 : 0}`;
        const list = tileGroups.get(key) || [];
        list.push(p.id);
        tileGroups.set(key, list);
      }

      for (const p of state.players) {
        if (p.bankrupt) continue;
        let entry = this.tokens.get(p.id);
        if (!entry) {
          const built = createAnimalToken(THREE, p.token, PLAYER_COLORS[p.colorIndex], this.sharedTokenGeos, this.baseShadowMat);
          this.scene.add(built.mesh);
          const pos = this.getTokenSlotPos(p.position, p.inJail, 0, 1);
          built.mesh.position.copy(pos);
          built.pivot.rotation.y = this.getForwardHeading(p.position);
          entry = {
            mesh: built.mesh, pivot: built.pivot, shadow: built.shadow,
            tile: p.position, inJail: !!p.inJail, heading: built.pivot.rotation.y
          };
          this.tokens.set(p.id, entry);
        }

        const isAnimating = this.tokenAnims.some(a => a.playerId === p.id);
        if (!isAnimating) {
          const key = `${p.position}_${p.inJail && p.position === 10 ? 1 : 0}`;
          const list = tileGroups.get(key) || [p.id];
          const slot = Math.max(0, list.indexOf(p.id));
          const target = this.getTokenSlotPos(p.position, p.inJail, slot, list.length);
          entry.mesh.position.copy(target);
          entry.pivot.position.set(0, 0, 0);
          entry.pivot.scale.set(1, 1, 1);
          entry.pivot.rotation.x = 0;
          entry.pivot.rotation.z = 0;
          entry.shadow.scale.setScalar(1);
          entry.shadow.material.opacity = 0.85;
          entry.tile = p.position;
          entry.inJail = !!p.inJail;
        }
      }

      // Aggiornamento indicatori proprietà e CASE / ALBERGHI 3D reali
      const dummy = this._dummy;
      const color = this._color;
      let oIdx = 0;

      for (const sp of SPACES) {
        if (!sp.price) continue;
        const prop = state.properties[sp.id];
        const desiredHouses = (prop && prop.ownerId && !prop.mortgaged) ? (prop.houses || 0) : 0;

        if (prop && prop.ownerId) {
          const owner = state.players.find(p => p.id === prop.ownerId);
          if (owner) {
            const t = getTileTransform(sp.id);
            const inwardX = -Math.sin(t.rotY);
            const inwardZ = -Math.cos(t.rotY);
            dummy.position.set(t.x - inwardX * 0.72, BOARD_TOP_Y + 0.025, t.z - inwardZ * 0.72);
            dummy.rotation.set(0, t.rotY, 0);
            dummy.scale.set(1, 1, 1);
            dummy.updateMatrix();
            this.ownerMesh.setMatrixAt(oIdx, dummy.matrix);
            color.set(prop.mortgaged ? '#64748B' : PLAYER_COLORS[owner.colorIndex]);
            this.ownerMesh.setColorAt(oIdx, color);
            oIdx++;
          }
        }

        const curRec = this.propertyBuildings.get(sp.id);
        if (!curRec && desiredHouses === 0) continue;
        if (curRec && curRec.count === desiredHouses) continue;

        if (curRec) {
          this.buildingsRoot.remove(curRec.group);
          this.propertyBuildings.delete(sp.id);
        }

        if (desiredHouses > 0) {
          const t = getTileTransform(sp.id);
          const inwardX = -Math.sin(t.rotY);
          const inwardZ = -Math.cos(t.rotY);
          const alongX = Math.cos(t.rotY);
          const alongZ = -Math.sin(t.rotY);

          const group = new THREE.Group();
          if (desiredHouses === 5) {
            const hotel = createDetailedHotelMesh(THREE);
            hotel.position.set(t.x + inwardX * 0.58, BOARD_TOP_Y, t.z + inwardZ * 0.58);
            hotel.rotation.y = t.rotY;
            group.add(hotel);
          } else {
            for (let k = 0; k < desiredHouses; k++) {
              const offset = (k - (desiredHouses - 1) / 2) * 0.22;
              const house = createDetailedHouseMesh(THREE);
              house.position.set(
                t.x + inwardX * 0.58 + alongX * offset,
                BOARD_TOP_Y,
                t.z + inwardZ * 0.58 + alongZ * offset
              );
              house.rotation.y = t.rotY;
              group.add(house);
            }
          }
          group.scale.set(1, 0.01, 1);
          this.buildingsRoot.add(group);
          this.propertyBuildings.set(sp.id, { count: desiredHouses, group, popT: 0 });
        }
      }

      this.ownerMesh.count = oIdx;
      this.ownerMesh.instanceMatrix.needsUpdate = true;
      if (this.ownerMesh.instanceColor) this.ownerMesh.instanceColor.needsUpdate = true;
    }

    getForwardHeading(tileIndex) {
      if (tileIndex >= 0 && tileIndex < 10)  return -Math.PI / 2;
      if (tileIndex >= 10 && tileIndex < 20) return Math.PI;
      if (tileIndex >= 20 && tileIndex < 30) return Math.PI / 2;
      return 0;
    }

    getTokenSlotPos(tileIndex, inJail, slot, total, outVec = null) {
      const target = outVec || new this.THREE.Vector3();
      const t = getTileTransform(tileIndex);
      let ox = 0, oz = 0;

      if (tileIndex === 10) {
        if (inJail) {
          ox = 0.20 + (slot % 2) * 0.26;
          oz = -0.34 + Math.floor(slot / 2) * 0.26;
        } else {
          ox = -0.52 + (slot % 3) * 0.34;
          oz = 0.48 - Math.floor(slot / 3) * 0.28;
        }
      } else if (total > 1) {
        const radius = total <= 3 ? 0.30 : 0.35;
        const angle = (slot / total) * Math.PI * 2 + Math.PI / 4;
        ox = Math.cos(angle) * radius;
        oz = Math.sin(angle) * radius;
      }
      return target.set(t.x + ox, BOARD_TOP_Y, t.z + oz);
    }

    animateTokenMove(playerId, fromTile, toTile, direct = false, inJail = false) {
      return this.moveTokenStepByStep(playerId, fromTile, toTile, direct, inJail);
    }

    moveTokenStepByStep(playerId, fromTile, toTile, direct = false, inJail = false) {
      if (!this.ready) return Promise.resolve();
      return new Promise(resolve => {
        const entry = this.tokens.get(playerId);
        if (!entry) return resolve();

        const path = [];
        if (direct) {
          path.push(toTile);
        } else {
          let cur = fromTile;
          for (let guard = 0; guard < 40 && cur !== toTile; guard++) {
            cur = (cur + 1) % 40;
            path.push(cur);
          }
        }
        if (path.length === 0) return resolve();

        let occupantsAtDest = 0;
        for (const [id, other] of this.tokens.entries()) {
          if (id !== playerId && other.tile === toTile && (!!other.inJail === !!(inJail && toTile === 10))) {
            occupantsAtDest++;
          }
        }

        const firstTile = path[0];
        const isFinalFirst = path.length === 1;
        const startPos = entry.mesh.position.clone();
        const endPos = this.getTokenSlotPos(firstTile, inJail && firstTile === 10, isFinalFirst ? occupantsAtDest : 0, isFinalFirst ? occupantsAtDest + 1 : 1);
        const dx = endPos.x - startPos.x, dz = endPos.z - startPos.z;
        const initialTargetHeading = (dx * dx + dz * dz > 1e-5) ? Math.atan2(dx, dz) : this.getForwardHeading(firstTile);

        this.tokenAnims = this.tokenAnims.filter(a => a.playerId !== playerId);
        this.tokenAnims.push({
          playerId, path, stepIdx: 0, t: 0, pauseTimer: 0,
          startPos, endPos, startHeading: entry.heading, targetHeading: initialTargetHeading,
          occupantsAtDest, direct, inJail, resolve
        });
      });
    }

    stepTokenAnims(dt) {
      for (let i = this.tokenAnims.length - 1; i >= 0; i--) {
        const a = this.tokenAnims[i];
        const entry = this.tokens.get(a.playerId);
        if (!entry) { a.resolve(); this.tokenAnims.splice(i, 1); continue; }

        if (a.pauseTimer > 0) {
          a.pauseTimer = Math.max(0, a.pauseTimer - dt);
          const settleP = 1 - (a.pauseTimer / 0.055);
          const dampSquash = Math.sin(settleP * Math.PI) * 0.07;
          entry.pivot.scale.set(1 + dampSquash * 0.5, 1 - dampSquash, 1 + dampSquash * 0.5);
          if (a.pauseTimer > 0) continue;
          entry.pivot.scale.set(1, 1, 1);
        }

        const hopDur = a.direct ? 0.52 : 0.145;
        a.t += dt / hopDur;
        const p = Math.min(1, a.t);

        const smoothXZ = p * p * (3 - 2 * p);
        entry.mesh.position.lerpVectors(a.startPos, a.endPos, smoothXZ);
        const hopHeight = a.direct ? 2.1 : 0.58;
        const arc = Math.sin(p * Math.PI) * hopHeight;
        entry.mesh.position.y = BOARD_TOP_Y + arc;

        const rotAlpha = Math.min(1, p * 1.45);
        const easeRot = 1 - Math.pow(1 - rotAlpha, 3);
        entry.heading = a.startHeading + shortestAngleDelta(a.startHeading, a.targetHeading) * easeRot;
        entry.pivot.rotation.y = entry.heading;
        entry.pivot.rotation.x = Math.sin(p * Math.PI * 1.25) * (p < 0.8 ? 0.22 : 0.08);

        let sy = p < 0.82 ? 1 + Math.sin((p / 0.82) * Math.PI) * 0.14 : 1 - Math.sin(((p - 0.82) / 0.18) * Math.PI) * 0.14;
        const sxz = 1 / Math.sqrt(sy);
        entry.pivot.scale.set(sxz, sy, sxz);

        const heightFactor = Math.min(1, arc / 1.4);
        entry.shadow.scale.setScalar(1 - heightFactor * 0.38);
        entry.shadow.material.opacity = 0.85 * (1 - heightFactor * 0.62);

        if (!this.cam.userInteracting) {
          this._vA.set(entry.mesh.position.x * 0.62, 0, entry.mesh.position.z * 0.62);
          this.cam.desiredTarget.lerp(this._vA, 0.14);
        }

        if (p >= 1) {
          entry.mesh.position.copy(a.endPos);
          entry.pivot.rotation.x = 0;
          entry.pivot.scale.set(1, 1, 1);
          entry.shadow.scale.setScalar(1);
          entry.shadow.material.opacity = 0.85;

          const landedTile = a.path[a.stepIdx];
          entry.tile = landedTile;
          entry.inJail = !!(a.inJail && landedTile === 10);
          a.stepIdx++;

          if (a.stepIdx >= a.path.length) {
            if (!entry.inJail) {
              const allOnDest = [];
              for (const [id, obj] of this.tokens.entries()) {
                if (obj.tile === landedTile && !obj.inJail) allOnDest.push({ id, obj });
              }
              if (allOnDest.length > 1) {
                allOnDest.forEach((item, idx) => this.getTokenSlotPos(landedTile, false, idx, allOnDest.length, item.obj.mesh.position));
              }
            }
            const cb = a.resolve;
            this.tokenAnims.splice(i, 1);
            cb();
          } else {
            a.t = 0; a.pauseTimer = 0.055;
            a.startPos.copy(a.endPos);
            a.startHeading = entry.heading;
            const nextTile = a.path[a.stepIdx];
            const isFinalNext = a.stepIdx === a.path.length - 1;
            this.getTokenSlotPos(nextTile, a.inJail && nextTile === 10, isFinalNext ? a.occupantsAtDest : 0, isFinalNext ? a.occupantsAtDest + 1 : 1, a.endPos);
            const ndx = a.endPos.x - a.startPos.x, ndz = a.endPos.z - a.startPos.z;
            a.targetHeading = (ndx * ndx + ndz * ndz > 1e-5) ? Math.atan2(ndx, ndz) : this.getForwardHeading(nextTile);
          }
        }
      }
    }

    rollDice(forcedValues = null) {
      return this.rollDiceAnimation(forcedValues);
    }

    computeTargetDieQuaternion(targetVal, yaw) {
      const THREE = this.THREE;
      const face = this.FACE_NORMALS.find(f => f.val === targetVal) || this.FACE_NORMALS[2];
      const alignQ = new THREE.Quaternion().setFromUnitVectors(face.n, this.UP);
      const yawQ = new THREE.Quaternion().setFromAxisAngle(this.UP, yaw);
      return yawQ.multiply(alignQ).normalize();
    }

    rollDiceAnimation(forcedValues = null) {
      if (!this.ready) {
        return Promise.resolve(forcedValues || [1 + Math.floor(Math.random() * 6), 1 + Math.floor(Math.random() * 6)]);
      }
      const THREE = this.THREE;
      this._vA.set(0, 0, 0);
      this.focusPoint(this._vA, 11.8, 0.72);

      const values = forcedValues || [1 + Math.floor(Math.random() * 6), 1 + Math.floor(Math.random() * 6)];

      return new Promise(resolve => {
        const floorY = BOARD_TOP_Y + this.dice[0].size / 2;
        const landSpots = [
          new THREE.Vector3(-0.65 - Math.random() * 0.3, floorY, 0.65 + (Math.random() - 0.5) * 0.45),
          new THREE.Vector3( 0.65 + Math.random() * 0.3, floorY, 0.65 + (Math.random() - 0.5) * 0.45)
        ];

        this.dice.forEach((d, i) => {
          const sign = i === 0 ? -1 : 1;
          d.startPos.set(sign * (1.85 + Math.random() * 0.4), 3.0 + i * 0.32, 1.85);
          d.landPos.copy(landSpots[i]);
          d.endQuat.copy(this.computeTargetDieQuaternion(values[i], (Math.random() - 0.5) * Math.PI * 1.6));
          d.spinAxis.set(0.75 + Math.random() * 0.5, (Math.random() - 0.5) * 0.7, sign * (0.65 + Math.random() * 0.5)).normalize();
          d.spinTurns = 3 + i;
          d.rockAxis.set(-(d.landPos.z - d.startPos.z), 0, d.landPos.x - d.startPos.x);
          if (d.rockAxis.lengthSq() < 1e-5) d.rockAxis.set(0, 0, 1);
          d.rockAxis.normalize();
          d.mesh.position.copy(d.startPos);
          d.shadow.position.set(d.startPos.x, BOARD_TOP_Y + 0.005, d.startPos.z);
        });

        this.diceRollJob = { values, elapsed: 0, duration: 1.08, floorY, resolve };
      });
    }

    stepDicePhysics(dt) {
      const job = this.diceRollJob;
      if (!job) return;
      job.elapsed += dt;
      const t = Math.min(1, job.elapsed / job.duration);

      for (let i = 0; i < this.dice.length; i++) {
        const d = this.dice[i];
        let yOffset = 0;
        if (t < 0.44) {
          const u = t / 0.44;
          yOffset = (d.startPos.y - job.floorY) * (1 - u * u) + Math.sin(u * Math.PI) * 0.55;
        } else if (t < 0.72) {
          yOffset = Math.sin(((t - 0.44) / 0.28) * Math.PI) * 0.52;
        } else if (t < 0.88) {
          yOffset = Math.sin(((t - 0.72) / 0.16) * Math.PI) * 0.16;
        }

        const xzEase = 1 - Math.pow(1 - Math.min(1, t / 0.88), 2.3);
        const curX = d.startPos.x + (d.landPos.x - d.startPos.x) * xzEase;
        const curZ = d.startPos.z + (d.landPos.z - d.startPos.z) * xzEase;
        d.mesh.position.set(curX, job.floorY + yOffset, curZ);

        if (t < 0.86) {
          const rotEase = 1 - Math.pow(1 - (t / 0.86), 2.65);
          this._qA.setFromAxisAngle(d.spinAxis, Math.PI * 2 * d.spinTurns * (1 - rotEase));
          d.mesh.quaternion.multiplyQuaternions(this._qA, d.endQuat).normalize();
        } else {
          const settleU = (t - 0.86) / 0.14;
          this._qA.setFromAxisAngle(d.rockAxis, Math.sin(settleU * Math.PI * 2) * (1 - settleU) * 0.095);
          d.mesh.quaternion.multiplyQuaternions(this._qA, d.endQuat).normalize();
        }

        d.shadow.position.set(curX, BOARD_TOP_Y + 0.005, curZ);
        const hNorm = Math.min(1, yOffset / 2.6);
        d.shadow.scale.setScalar(1.12 - hNorm * 0.45);
        d.shadow.material.opacity = 0.85 * (1 - hNorm * 0.65);
      }

      if (t >= 1) {
        for (const d of this.dice) {
          d.mesh.position.copy(d.landPos);
          d.mesh.quaternion.copy(d.endQuat);
          d.shadow.position.set(d.landPos.x, BOARD_TOP_Y + 0.005, d.landPos.z);
          d.shadow.scale.setScalar(1.12);
          d.shadow.material.opacity = 0.85;
        }
        const res = job.values, cb = job.resolve;
        this.diceRollJob = null;
        cb(res);
      }
    }

    focusTile(tileIndex) {
      if (!this.ready) return;
      const t = getTileTransform(tileIndex);
      this._vB.set(t.x * 0.6, 0, t.z * 0.6);
      this.focusPoint(this._vB, 13.5, 0.82);
    }

    focusOverview() {
      if (!this.ready) return;
      this._vB.set(0, 0, 0);
      this.focusPoint(this._vB, 18.5, 0.84);
    }

    focusPoint(vec, radius = 14, phi = 0.8) {
      if (!this.ready || this.cam.userInteracting) return;
      this.cam.desiredTarget.copy(vec);
      this.cam.desiredRadius = radius;
      this.cam.desiredPhi = phi;
    }

    setupControls() {
      const el = this.renderer.domElement;
      el.style.touchAction = 'none';
      const pointers = new Map();
      let prevDist = 0, prevMid = null;

      const getMidDist = () => {
        const pts = [...pointers.values()];
        return {
          dist: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y),
          mid: { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 }
        };
      };

      const onDown = (e) => {
        try { el.setPointerCapture(e.pointerId); } catch (_) {}
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        this.cam.userInteracting = true;
        if (pointers.size === 2) { const md = getMidDist(); prevDist = md.dist; prevMid = md.mid; }
      };

      const onMove = (e) => {
        if (!pointers.has(e.pointerId)) return;
        const prev = pointers.get(e.pointerId);
        const cur = { x: e.clientX, y: e.clientY };
        pointers.set(e.pointerId, cur);

        if (pointers.size === 1) {
          this.cam.desiredTheta -= (cur.x - prev.x) * 0.007;
          this.cam.desiredPhi = Math.max(0.25, Math.min(1.28, this.cam.desiredPhi - (cur.y - prev.y) * 0.006));
        } else if (pointers.size === 2) {
          const md = getMidDist();
          if (prevDist > 0) this.cam.desiredRadius = Math.max(6.5, Math.min(26, this.cam.desiredRadius * (prevDist / Math.max(1, md.dist))));
          if (prevMid) {
            const panSpeed = this.cam.desiredRadius * 0.0014;
            const dx = (md.mid.x - prevMid.x) * panSpeed, dy = (md.mid.y - prevMid.y) * panSpeed;
            this._vB.set(Math.cos(this.cam.theta), 0, -Math.sin(this.cam.theta));
            this._vC.set(-Math.sin(this.cam.theta), 0, -Math.cos(this.cam.theta));
            this.cam.desiredTarget.addScaledVector(this._vB, -dx).addScaledVector(this._vC, dy);
            this.cam.desiredTarget.x = Math.max(-6, Math.min(6, this.cam.desiredTarget.x));
            this.cam.desiredTarget.z = Math.max(-6, Math.min(6, this.cam.desiredTarget.z));
          }
          prevDist = md.dist; prevMid = md.mid;
        }
      };

      const onUp = (e) => {
        pointers.delete(e.pointerId);
        if (pointers.size < 2) { prevDist = 0; prevMid = null; }
        if (pointers.size === 0) this.cam.userInteracting = false;
      };

      const onWheel = (e) => {
        e.preventDefault();
        this.cam.desiredRadius = Math.max(6.5, Math.min(26, this.cam.desiredRadius + e.deltaY * 0.01));
      };

      el.addEventListener('pointerdown', onDown);
      el.addEventListener('pointermove', onMove);
      el.addEventListener('pointerup', onUp);
      el.addEventListener('pointercancel', onUp);
      el.addEventListener('wheel', onWheel, { passive: false });

      this._cleanupControls = () => {
        el.removeEventListener('pointerdown', onDown);
        el.removeEventListener('pointermove', onMove);
        el.removeEventListener('pointerup', onUp);
        el.removeEventListener('pointercancel', onUp);
        el.removeEventListener('wheel', onWheel);
      };
    }

    tick(now) {
      this._fountain = this._fountain || this.scene.getObjectByName('fontana');
      this._fountain?.userData.update(now / 1000);
      // Da ferme, le pedine si girano verso chi guarda
      this.tokens?.forEach((entry, id) => {
        if (this.tokenAnims.some(t => t.playerId === id)) return;
        entry.pivot.rotation.y += shortestAngleDelta(entry.pivot.rotation.y, this.cam.theta) * 0.12;
        entry.heading = entry.pivot.rotation.y;
      });
      if (this.destroyed) return;
      this._raf = requestAnimationFrame(this._loop);
      const dt = Math.min(0.05, (now - this.lastTime) / 1000);
      this.lastTime = now;

      this.stepDicePhysics(dt);
      this.stepTokenAnims(dt);

      // Animazione pop-in elastica per case e alberghi appena comprati
      for (const rec of this.propertyBuildings.values()) {
        if (rec.popT < 1) {
          rec.popT = Math.min(1, rec.popT + dt * 3.8);
          const s = rec.popT < 0.7
            ? (rec.popT / 0.7) * 1.15
            : 1.15 - ((rec.popT - 0.7) / 0.3) * 0.15;
          rec.group.scale.set(1, s, 1);
        }
      }

      const k = Math.min(1, dt * 8);
      this.cam.theta += (this.cam.desiredTheta - this.cam.theta) * k;
      this.cam.phi += (this.cam.desiredPhi - this.cam.phi) * k;
      this.cam.radius += (this.cam.desiredRadius - this.cam.radius) * k;
      this.cam.target.lerp(this.cam.desiredTarget, k);

      const sinP = Math.sin(this.cam.phi);
      this.camera.position.set(
        this.cam.target.x + this.cam.radius * sinP * Math.sin(this.cam.theta),
        this.cam.target.y + this.cam.radius * Math.cos(this.cam.phi),
        this.cam.target.z + this.cam.radius * sinP * Math.cos(this.cam.theta)
      );
      this.camera.lookAt(this.cam.target);
      this.renderer.render(this.scene, this.camera);
    }

    resize() {
      if (!this.ready || !this.container) return;
      const w = this.container.clientWidth || window.innerWidth;
      const h = this.container.clientHeight || window.innerHeight;
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h);
    }

    destroy() {
      this.destroyed = true;
      if (this._raf) cancelAnimationFrame(this._raf);
      if (this._onResize) window.removeEventListener('resize', this._onResize);
      if (this._cleanupControls) this._cleanupControls();

      const disposedGeos = new Set();
      const disposedMats = new Set();
      const disposedTexs = new Set();

      if (this.scene) {
        this.scene.traverse(obj => {
          if (obj.geometry && !disposedGeos.has(obj.geometry)) {
            disposedGeos.add(obj.geometry);
            obj.geometry.dispose();
          }
          if (obj.material) {
            const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
            mats.forEach(m => {
              if (!m || disposedMats.has(m)) return;
              disposedMats.add(m);
              ['map', 'bumpMap', 'roughnessMap', 'normalMap', 'envMap'].forEach(k => {
                if (m[k] && !disposedTexs.has(m[k])) {
                  disposedTexs.add(m[k]);
                  m[k].dispose();
                }
              });
              m.dispose();
            });
          }
        });
      }

      if (this.shadowTex && !disposedTexs.has(this.shadowTex)) this.shadowTex.dispose();
      if (this.baseShadowMat && !disposedMats.has(this.baseShadowMat)) this.baseShadowMat.dispose();
      if (this.envRT) this.envRT.dispose();

      if (this.renderer) {
        this.renderer.dispose();
        if (this.renderer.domElement.parentNode) this.renderer.domElement.remove();
      }
    }
  }

  MP.createAnimalToken = createAnimalToken;
  MP.createProfessionalDice = createProfessionalDice;
  MP.MonopolyScene3D = MonopolyScene3D;
})(window);
