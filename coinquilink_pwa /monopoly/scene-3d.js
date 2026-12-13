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
  // 1. STUDIO ENVIRONMENT & CONTACT SHADOW TEXTURE (60 FPS MOBILE BUDGET)
  // ============================================================================

  function createStudioEnvironment(THREE, renderer) {
    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();

    const envScene = new THREE.Scene();
    envScene.background = new THREE.Color(0x1e293b);

    const addPanel = (color, intensity, x, y, z, sx, sy) => {
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(sx, sy),
        new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(intensity), side: THREE.DoubleSide })
      );
      m.position.set(x, y, z);
      m.lookAt(0, 0, 0);
      envScene.add(m);
    };

    addPanel(0xfffbeb, 2.4,  8, 12,  8, 10, 10);
    addPanel(0xe0f2fe, 1.5, -10, 7, -6, 12, 8);
    addPanel(0xf8fafc, 1.8,   0, 14, -10, 14, 6);
    addPanel(0x334155, 0.8,   0, -8,  0, 20, 20);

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
    grad.addColorStop(0.0, 'rgba(15, 23, 42, 0.48)');
    grad.addColorStop(0.55, 'rgba(15, 23, 42, 0.22)');
    grad.addColorStop(1.0, 'rgba(15, 23, 42, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
    const tex = new THREE.CanvasTexture(canvas);
    tex.needsUpdate = true;
    return tex;
  }

  // ============================================================================
  // 2. PEDINE ANIMALI COLLECTOR-GRADE (STYLIZED FIGURINES < 1.500 TRIANGOLI)
  // ============================================================================

  function createSharedTokenGeometries(THREE) {
    // Basetta a doppio gradino tornita con smusso (bevel) e incavo per anello giocatore
    const basePts = [
      new THREE.Vector2(0.001, 0.0),
      new THREE.Vector2(0.305, 0.0),
      new THREE.Vector2(0.315, 0.014),
      new THREE.Vector2(0.315, 0.044),
      new THREE.Vector2(0.292, 0.056),
      new THREE.Vector2(0.292, 0.078),
      new THREE.Vector2(0.268, 0.092),
      new THREE.Vector2(0.001, 0.092)
    ];
    const baseGeo = new THREE.LatheGeometry(basePts, 28);
    baseGeo.computeVertexNormals();

    // Anello metallico colorato giocatore incastonato sul gradino della base
    const colorBandGeo = new THREE.TorusGeometry(0.296, 0.014, 8, 28);
    colorBandGeo.rotateX(Math.PI / 2);

    // Ghiera superiore in metallo satinato chiara
    const trimGeo = new THREE.TorusGeometry(0.272, 0.010, 6, 28);
    trimGeo.rotateX(Math.PI / 2);

    // Occhio lucido condiviso + riflesso speculare bianco
    const eyeGeo = new THREE.SphereGeometry(0.028, 10, 8);
    const glintGeo = new THREE.SphereGeometry(0.009, 6, 6);

    // Piano per contact shadow morbida
    const shadowGeo = new THREE.PlaneGeometry(0.80, 0.80);
    shadowGeo.rotateX(-Math.PI / 2);

    return { baseGeo, colorBandGeo, trimGeo, eyeGeo, glintGeo, shadowGeo };
  }

  function makeBevelShape(THREE, pts, depth, bevelSize = 0.016, bevelThickness = 0.016, curveSegments = 4) {
    const shape = new THREE.Shape();
    shape.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) {
      shape.lineTo(pts[i][0], pts[i][1]);
    }
    shape.closePath();
    const geo = new THREE.ExtrudeGeometry(shape, {
      depth,
      bevelEnabled: true,
      bevelSegments: 2,
      steps: 1,
      bevelSize,
      bevelThickness,
      curveSegments
    });
    geo.center();
    geo.computeVertexNormals();
    return geo;
  }

  function makeLatheBody(THREE, profilePairs, radialSegments = 20) {
    const pts = profilePairs.map(([r, y]) => new THREE.Vector2(Math.max(0.001, r), y));
    const geo = new THREE.LatheGeometry(pts, radialSegments);
    geo.computeVertexNormals();
    return geo;
  }

  function createAnimalToken(THREE, type, accentColor, shared, shadowMat) {
    const alias = { penguin: 'pinguino', cat: 'gatto', dog: 'shiba_inu' };
    const kind = alias[type] || type;

    const rootGroup = new THREE.Group();
    const bodyPivot = new THREE.Group();
    rootGroup.add(bodyPivot);

    const shadowMesh = new THREE.Mesh(shared.shadowGeo, shadowMat.clone());
    shadowMesh.position.y = 0.004;
    shadowMesh.renderOrder = 1;
    rootGroup.add(shadowMesh);

    const resinMat = (hex, rough = 0.28, metal = 0.08) =>
      new THREE.MeshStandardMaterial({
        color: hex,
        roughness: rough,
        metalness: metal,
        envMapIntensity: 1.25
      });

    // Plinto scuro anodizzato + fascia metallica nel colore distintivo del giocatore
    const plinthMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.30,
      metalness: 0.62,
      envMapIntensity: 1.3
    });
    const playerRingMat = new THREE.MeshStandardMaterial({
      color: accentColor,
      roughness: 0.22,
      metalness: 0.58,
      emissive: new THREE.Color(accentColor).multiplyScalar(0.08),
      envMapIntensity: 1.35
    });
    const trimMat = new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      roughness: 0.20,
      metalness: 0.80,
      envMapIntensity: 1.4
    });
    const eyeMat = resinMat(0x090d16, 0.08, 0.12);
    const glintMat = new THREE.MeshBasicMaterial({ color: 0xffffff });

    // Basetta cilindrica a doppio gradino
    bodyPivot.add(new THREE.Mesh(shared.baseGeo, plinthMat));

    const colorBand = new THREE.Mesh(shared.colorBandGeo, playerRingMat);
    colorBand.position.y = 0.056;
    bodyPivot.add(colorBand);

    const trimMesh = new THREE.Mesh(shared.trimGeo, trimMat);
    trimMesh.position.y = 0.090;
    bodyPivot.add(trimMesh);

    const add = (geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.rotation.set(rx, ry, rz);
      m.scale.set(sx, sy, sz);
      bodyPivot.add(m);
      return m;
    };

    const addEyePair = (x, y, z, eyeScale = 1) => {
      [-1, 1].forEach(side => {
        add(shared.eyeGeo, eyeMat, side * x, y, z, 0, 0, 0, eyeScale, eyeScale, eyeScale);
        add(shared.glintGeo, glintMat, side * x + 0.008 * eyeScale, y + 0.009 * eyeScale, z + 0.022 * eyeScale, 0, 0, 0, eyeScale, eyeScale, eyeScale);
      });
    };

    if (kind === 'pinguino') {
      const coatMat = resinMat(0x162032, 0.26, 0.10);
      const bellyMat = resinMat(0xf8fafc, 0.30, 0.04);
      const beakMat = resinMat(0xf97316, 0.24, 0.08);

      // Corpo tornito fluido a goccia con testa fusa e collo leggermente rastremato
      const bodyGeo = makeLatheBody(THREE, [
        [0.001, 0.088],
        [0.172, 0.098],
        [0.202, 0.195],
        [0.190, 0.315],
        [0.152, 0.420],
        [0.154, 0.505],
        [0.122, 0.575],
        [0.058, 0.618],
        [0.001, 0.630]
      ], 20);
      add(bodyGeo, coatMat, 0, 0, 0, 0, 0, 0, 1.0, 1.0, 0.94);

      // Pancia bianca scolpita + maschera facciale a cuore
      add(new THREE.SphereGeometry(0.158, 16, 12), bellyMat, 0, 0.295, 0.058, -0.08, 0, 0, 0.88, 1.26, 0.72);
      add(new THREE.SphereGeometry(0.118, 14, 10), bellyMat, 0, 0.490, 0.054, 0, 0, 0, 0.94, 0.86, 0.68);

      // Papillon elegante nel colore del giocatore
      const bowGeo = makeBevelShape(THREE, [
        [-0.048, -0.022],
        [0.0,    -0.008],
        [0.048,  -0.022],
        [0.048,   0.022],
        [0.0,     0.008],
        [-0.048,  0.022]
      ], 0.016, 0.006, 0.006, 2);
      add(bowGeo, playerRingMat, 0, 0.415, 0.158, -0.15, 0, 0);

      // Pinne laterali affusolate bevelate
      const wingGeo = makeBevelShape(THREE, [
        [0.0,  0.12],
        [-0.045, 0.02],
        [-0.032, -0.13],
        [0.022, -0.15],
        [0.052,  0.02]
      ], 0.026, 0.013, 0.013, 3);
      add(wingGeo, coatMat, -0.192, 0.315, -0.01, 0.14, 0.16,  0.28);
      add(wingGeo, coatMat,  0.192, 0.315, -0.01, 0.14, -0.16, -0.28, -1, 1, 1);

      // Becco bicolore scolpito (mandibola superiore + inferiore)
      const beakTopGeo = makeBevelShape(THREE, [
        [-0.054, 0.0],
        [0.054,  0.0],
        [0.0,    0.044]
      ], 0.092, 0.012, 0.014, 2);
      add(beakTopGeo, beakMat, 0, 0.475, 0.158, 0.16, 0, 0);

      const beakBotGeo = makeBevelShape(THREE, [
        [-0.040, 0.0],
        [0.040,  0.0],
        [0.0,   -0.026]
      ], 0.072, 0.01, 0.01, 2);
      add(beakBotGeo, resinMat(0xea580c, 0.28, 0.06), 0, 0.460, 0.152, 0.12, 0, 0);

      // Zampe palmate a 3 dita
      const footGeo = makeBevelShape(THREE, [
        [-0.048, -0.06],
        [0.048,  -0.06],
        [0.068,   0.065],
        [0.0,     0.088],
        [-0.068,  0.065]
      ], 0.024, 0.011, 0.011, 2);
      add(footGeo, beakMat, -0.082, 0.106, 0.115, Math.PI / 2, 0, -0.20);
      add(footGeo, beakMat,  0.082, 0.106, 0.115, Math.PI / 2, 0,  0.20);

      addEyePair(0.062, 0.515, 0.132, 0.96);

    } else if (kind === 'gatto') {
      const furMat = resinMat(0xf59e0b, 0.30, 0.06);
      const stripeMat = resinMat(0xd97706, 0.32, 0.06);
      const creamMat = resinMat(0xfef3c7, 0.34, 0.04);
      const noseMat = resinMat(0xf472b6, 0.22, 0.05);

      // Corpo felino seduto con fianchi pieni e petto slanciato
      const bodyGeo = makeLatheBody(THREE, [
        [0.001, 0.088],
        [0.178, 0.098],
        [0.188, 0.175],
        [0.146, 0.285],
        [0.114, 0.385],
        [0.094, 0.435],
        [0.001, 0.445]
      ], 18);
      add(bodyGeo, furMat, 0, 0, -0.01, 0.06, 0, 0, 0.96, 1.0, 1.05);

      // Pettorina crema + collarino colorato
      add(new THREE.SphereGeometry(0.112, 12, 10), creamMat, 0, 0.285, 0.068, -0.15, 0, 0, 0.85, 1.25, 0.65);
      const catCollar = new THREE.TorusGeometry(0.106, 0.016, 6, 18);
      catCollar.rotateX(Math.PI / 2);
      add(catCollar, playerRingMat, 0, 0.395, 0.012, 0.08, 0, 0);

      // Testa felina espressiva
      add(new THREE.SphereGeometry(0.158, 16, 12), furMat, 0, 0.50, 0.025, 0, 0, 0, 1.08, 0.94, 0.98);

      // Musetto con guance e nasino rosa
      add(new THREE.SphereGeometry(0.068, 10, 8), creamMat, 0, 0.468, 0.138, 0, 0, 0, 1.16, 0.78, 0.85);
      add(new THREE.SphereGeometry(0.024, 8, 6), noseMat, 0, 0.486, 0.188);

      // Orecchie triangolari appuntite con interno rosa
      const earGeo = makeBevelShape(THREE, [
        [-0.058, -0.052],
        [0.058,  -0.052],
        [0.008,   0.090]
      ], 0.032, 0.012, 0.012, 2);
      const innerEarGeo = makeBevelShape(THREE, [
        [-0.032, -0.032],
        [0.032,  -0.032],
        [0.004,   0.052]
      ], 0.012, 0.006, 0.006, 2);

      add(earGeo, furMat, -0.096, 0.635, 0.01, 0.08, 0.18,  0.22);
      add(innerEarGeo, noseMat, -0.094, 0.632, 0.026, 0.08, 0.18,  0.22);
      add(earGeo, furMat,  0.096, 0.635, 0.01, 0.08, -0.18, -0.22, -1, 1, 1);
      add(innerEarGeo, noseMat, 0.094, 0.632, 0.026, 0.08, -0.18, -0.22, -1, 1, 1);

      // Coda sinuosa a S che avvolge la base
      const tailCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0.0,   0.135, -0.14),
        new THREE.Vector3(-0.14, 0.155, -0.21),
        new THREE.Vector3(-0.22, 0.250, -0.12),
        new THREE.Vector3(-0.18, 0.370, -0.02),
        new THREE.Vector3(-0.14, 0.440,  0.02)
      ]);
      add(new THREE.TubeGeometry(tailCurve, 16, 0.026, 8, false), stripeMat);

      addEyePair(0.062, 0.518, 0.154, 1.0);

    } else if (kind === 'shiba_inu') {
      const coatMat = resinMat(0xd97706, 0.30, 0.05);
      const creamMat = resinMat(0xfef3c7, 0.34, 0.04);
      const collarMat = resinMat(0xdc2626, 0.25, 0.18);
      const goldMat = resinMat(0xfacc15, 0.20, 0.80);
      const darkNose = resinMat(0x1e293b, 0.15, 0.1);

      // Corpo robusto da spitz
      const bodyGeo = makeLatheBody(THREE, [
        [0.001, 0.088],
        [0.178, 0.098],
        [0.188, 0.195],
        [0.168, 0.305],
        [0.128, 0.395],
        [0.001, 0.415]
      ], 18);
      add(bodyGeo, coatMat, 0, 0, -0.01, 0.08, 0, 0, 0.96, 1.0, 1.08);

      // Petto soffice crema + collarino rosso con medaglietta dorata
      add(new THREE.SphereGeometry(0.128, 12, 10), creamMat, 0, 0.275, 0.078, -0.18, 0, 0, 0.9, 1.2, 0.72);
      const collarGeo = new THREE.TorusGeometry(0.126, 0.022, 6, 18);
      collarGeo.rotateX(Math.PI / 2);
      add(collarGeo, collarMat, 0, 0.378, 0.015, 0.1, 0, 0);
      add(new THREE.SphereGeometry(0.024, 8, 8), goldMat, 0, 0.365, 0.142);

      // Testa larga con guance Shiba
      add(new THREE.SphereGeometry(0.162, 16, 12), coatMat, 0, 0.492, 0.03, 0, 0, 0, 1.09, 0.96, 0.96);
      add(new THREE.SphereGeometry(0.148, 14, 10), creamMat, 0, 0.462, 0.060, 0, 0, 0, 1.09, 0.78, 0.85);

      // Muso appuntito da volpe + tartufo lucido
      const snoutGeo = makeBevelShape(THREE, [
        [-0.056, -0.042],
        [0.056,  -0.042],
        [0.036,   0.042],
        [-0.036,  0.042]
      ], 0.098, 0.016, 0.016, 2);
      add(snoutGeo, creamMat, 0, 0.462, 0.168, 0.06, 0, 0);
      add(new THREE.SphereGeometry(0.028, 8, 6), darkNose, 0, 0.480, 0.228);

      // Orecchie triangolari erette con interno chiaro
      const earGeo = makeBevelShape(THREE, [
        [-0.052, -0.046],
        [0.052,  -0.046],
        [0.0,     0.078]
      ], 0.034, 0.012, 0.012, 2);
      const earInGeo = makeBevelShape(THREE, [
        [-0.028, -0.028],
        [0.028,  -0.028],
        [0.0,     0.046]
      ], 0.012, 0.006, 0.006, 2);
      add(earGeo, coatMat, -0.098, 0.628, 0.025, 0.14, 0.22,  0.16);
      add(earInGeo, creamMat, -0.096, 0.625, 0.040, 0.14, 0.22,  0.16);
      add(earGeo, coatMat,  0.098, 0.628, 0.025, 0.14, -0.22, -0.16);
      add(earInGeo, creamMat, 0.096, 0.625, 0.040, 0.14, -0.22, -0.16);

      // Coda arricciata ad anello sopra la schiena
      const tailCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0.0,   0.185, -0.15),
        new THREE.Vector3(0.02,  0.295, -0.23),
        new THREE.Vector3(0.05,  0.398, -0.18),
        new THREE.Vector3(0.03,  0.378, -0.09),
        new THREE.Vector3(-0.02, 0.308, -0.12)
      ]);
      add(new THREE.TubeGeometry(tailCurve, 16, 0.036, 8, false), coatMat);

      addEyePair(0.065, 0.522, 0.156, 0.96);

    } else if (kind === 'capybara') {
      const bodyMat = resinMat(0x92400e, 0.34, 0.05);
      const snoutMat = resinMat(0x78350f, 0.36, 0.05);
      const darkMat = resinMat(0x451a03, 0.30, 0.05);
      const orangeMat = resinMat(0xf97316, 0.22, 0.06);
      const leafMat = resinMat(0x16a34a, 0.28, 0.05);

      // Corpo massiccio a barilotto orizzontale
      const torsoGeo = makeLatheBody(THREE, [
        [0.001, -0.195],
        [0.148, -0.162],
        [0.188, -0.05],
        [0.188,  0.08],
        [0.158,  0.175],
        [0.001,  0.205]
      ], 18);
      add(torsoGeo, bodyMat, 0, 0.250, -0.02, Math.PI / 2 - 0.16, 0, 0, 1.02, 1.0, 0.92);

      // Zampe corte robuste
      const legGeo = new THREE.CylinderGeometry(0.044, 0.052, 0.135, 10);
      add(legGeo, snoutMat, -0.095, 0.148,  0.09);
      add(legGeo, snoutMat,  0.095, 0.148,  0.09);
      add(legGeo, snoutMat, -0.10,  0.148, -0.11);
      add(legGeo, snoutMat,  0.10,  0.148, -0.11);

      // Testa grande con muso squadrato-arrotondato e punta nasale
      const headGeo = makeBevelShape(THREE, [
        [-0.096, -0.076],
        [0.096,  -0.076],
        [0.106,   0.046],
        [0.076,   0.086],
        [-0.076,  0.086],
        [-0.106,  0.046]
      ], 0.215, 0.032, 0.036, 3);
      add(headGeo, snoutMat, 0, 0.452, 0.095, 0.06, 0, 0);

      const nosePadGeo = makeBevelShape(THREE, [
        [-0.064, -0.038],
        [0.064,  -0.038],
        [0.054,   0.036],
        [-0.054,  0.036]
      ], 0.032, 0.015, 0.015, 2);
      add(nosePadGeo, darkMat, 0, 0.446, 0.228, 0.06, 0, 0);

      // Orecchie piccole arrotondate arretrate
      const earGeo = new THREE.SphereGeometry(0.038, 10, 8);
      add(earGeo, darkMat, -0.106, 0.548, -0.01, 0, 0, 0, 0.7, 1.05, 0.9);
      add(earGeo, darkMat,  0.106, 0.548, -0.01, 0, 0, 0, 0.7, 1.05, 0.9);

      // Iconica arancia/yuzu con fogliolina sulla testa
      add(new THREE.SphereGeometry(0.058, 14, 10), orangeMat, 0, 0.604, 0.085);
      const leafGeo = makeBevelShape(THREE, [
        [0.0,  0.0],
        [0.046, 0.018],
        [0.068, 0.0],
        [0.046, -0.018]
      ], 0.008, 0.004, 0.004, 2);
      add(leafGeo, leafMat, 0.026, 0.662, 0.085, 0.2, 0.3, 0.25);

      // Occhi sereni semi-chiusi
      const chillEyeGeo = new THREE.CapsuleGeometry(0.012, 0.034, 4, 6);
      chillEyeGeo.rotateZ(Math.PI / 2);
      add(chillEyeGeo, eyeMat, -0.096, 0.502, 0.136, 0, -0.4, -0.1);
      add(chillEyeGeo, eyeMat,  0.096, 0.502, 0.136, 0,  0.4,  0.1);

    } else if (kind === 'axolotl') {
      const skinMat = resinMat(0xf9a8d4, 0.26, 0.06);
      const headMat = resinMat(0xfbcfe8, 0.26, 0.05);
      const gillMat = resinMat(0xec4899, 0.24, 0.08);

      // Corpo anfibio sinuoso con postura eretta giocosa
      const bodyGeo = makeLatheBody(THREE, [
        [0.001, 0.088],
        [0.158, 0.098],
        [0.168, 0.185],
        [0.148, 0.285],
        [0.118, 0.375],
        [0.001, 0.395]
      ], 18);
      add(bodyGeo, skinMat, 0, 0, 0.01, 0.06, 0, 0, 0.95, 1.0, 1.02);

      // Braccine corte laterali
      const armGeo = new THREE.CapsuleGeometry(0.026, 0.078, 4, 8);
      add(armGeo, skinMat, -0.158, 0.295, 0.05, 0.4, 0,  0.65);
      add(armGeo, skinMat,  0.158, 0.295, 0.05, 0.4, 0, -0.65);

      // Testa larga e appiattita
      add(new THREE.SphereGeometry(0.178, 16, 12), headMat, 0, 0.482, 0.025, 0.05, 0, 0, 1.16, 0.82, 0.96);

      // 6 branchie esterne piumate a raggiera
      const gillGeo = makeBevelShape(THREE, [
        [0.0,  -0.018],
        [0.128, -0.026],
        [0.148,  0.0],
        [0.128,  0.026],
        [0.0,   0.018]
      ], 0.018, 0.008, 0.008, 2);

      [-1, 1].forEach(side => {
        [
          { dy:  0.066, rz: 0.42,  ry: -0.15 },
          { dy:  0.005, rz: 0.05,  ry: -0.22 },
          { dy: -0.056, rz: -0.32, ry: -0.15 }
        ].forEach(cfg => {
          const m = add(
            gillGeo,
            gillMat,
            side * 0.224,
            0.486 + cfg.dy,
            0.0,
            0,
            side * cfg.ry,
            side * cfg.rz
          );
          if (side < 0) m.scale.x = -1;
        });
      });

      // Coda crestata ondulata sul retro
      const crestGeo = makeBevelShape(THREE, [
        [0.0,   0.265],
        [-0.08, 0.165],
        [-0.18, 0.05],
        [-0.24, -0.06],
        [-0.14, -0.09],
        [-0.03, 0.02]
      ], 0.022, 0.01, 0.01, 3);
      add(crestGeo, gillMat, 0, 0.225, -0.14, 0, Math.PI / 2, 0);

      addEyePair(0.082, 0.502, 0.170, 0.96);

    } else {
      // PROCIONE (raccoon)
      const greyMat = resinMat(0x64748b, 0.30, 0.06);
      const lightFur = resinMat(0xe2e8f0, 0.32, 0.04);
      const maskMat = resinMat(0x0f172a, 0.22, 0.08);
      const whiteEye = resinMat(0xf8fafc, 0.12, 0.08);

      // Corpo paffuto
      const bodyGeo = makeLatheBody(THREE, [
        [0.001, 0.088],
        [0.182, 0.098],
        [0.198, 0.195],
        [0.172, 0.305],
        [0.132, 0.395],
        [0.001, 0.415]
      ], 18);
      add(bodyGeo, greyMat, 0, 0, -0.01, 0.06, 0, 0, 1.0, 1.0, 1.04);

      // Pancia chiara + zampette anteriori raccolte
      add(new THREE.SphereGeometry(0.136, 12, 10), lightFur, 0, 0.255, 0.066, -0.12, 0, 0, 0.92, 1.15, 0.72);
      const pawGeo = new THREE.CapsuleGeometry(0.024, 0.062, 4, 8);
      add(pawGeo, maskMat, -0.125, 0.285, 0.105, 0.75, 0.25, 0.35);
      add(pawGeo, maskMat,  0.125, 0.285, 0.105, 0.75, -0.25, -0.35);

      // Testa larga con guance da procione
      add(new THREE.SphereGeometry(0.162, 16, 12), greyMat, 0, 0.486, 0.025, 0, 0, 0, 1.14, 0.92, 0.96);

      // Mascherina facciale nera scolpita
      const maskGeo = makeBevelShape(THREE, [
        [-0.136, -0.028],
        [-0.04,  -0.042],
        [0.0,    -0.015],
        [0.04,   -0.042],
        [0.136,  -0.028],
        [0.122,   0.036],
        [0.035,   0.042],
        [0.0,     0.018],
        [-0.035,  0.042],
        [-0.122,  0.036]
      ], 0.046, 0.014, 0.014, 3);
      add(maskGeo, maskMat, 0, 0.502, 0.146, 0.05, 0, 0);

      // Muso chiaro appuntito con nasino nero
      const muzzleGeo = makeBevelShape(THREE, [
        [-0.054, -0.036],
        [0.054,  -0.036],
        [0.034,   0.034],
        [-0.034,  0.034]
      ], 0.082, 0.015, 0.015, 2);
      add(muzzleGeo, lightFur, 0, 0.452, 0.168, 0.08, 0, 0);
      add(new THREE.SphereGeometry(0.026, 8, 6), maskMat, 0, 0.468, 0.220);

      // Orecchie arrotondate bordate di chiaro
      const earGeo = makeBevelShape(THREE, [
        [-0.048, -0.04],
        [0.048,  -0.04],
        [0.035,   0.056],
        [-0.035,  0.056]
      ], 0.028, 0.014, 0.014, 3);
      add(earGeo, lightFur, -0.106, 0.622, 0.015, 0.1, 0.15,  0.22);
      add(earGeo, lightFur,  0.106, 0.622, 0.015, 0.1, -0.15, -0.22);

      // Folta coda tornita ad anelli alternati
      const tailGeo = makeLatheBody(THREE, [
        [0.001, 0.0],
        [0.044, 0.03],
        [0.070, 0.11],
        [0.074, 0.20],
        [0.060, 0.28],
        [0.001, 0.325]
      ], 14);
      add(tailGeo, greyMat, 0, 0.145, -0.14, -0.68, 0, 0);

      const ringGeo = new THREE.TorusGeometry(0.064, 0.016, 6, 14);
      ringGeo.rotateX(Math.PI / 2);
      add(ringGeo, maskMat, 0, 0.235, -0.20, -0.68, 0, 0);
      add(ringGeo, maskMat, 0, 0.305, -0.25, -0.68, 0, 0, 0.9, 0.9, 0.9);

      add(shared.eyeGeo, whiteEye, -0.068, 0.508, 0.170);
      add(shared.eyeGeo, whiteEye,  0.068, 0.508, 0.170);
      add(shared.glintGeo, eyeMat, -0.066, 0.508, 0.194);
      add(shared.glintGeo, eyeMat,  0.066, 0.508, 0.194);
    }

    return { mesh: rootGroup, pivot: bodyPivot, shadow: shadowMesh };
  }

  // ============================================================================
  // 3. DADI PROFESSIONALI (512x512 ALBEDO + BUMP + ROUGHNESS + BEVEL CONTINUO)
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

    const cAlbedo = document.createElement('canvas');
    cAlbedo.width = S; cAlbedo.height = S;
    const ctxA = cAlbedo.getContext('2d');

    const cBump = document.createElement('canvas');
    cBump.width = S; cBump.height = S;
    const ctxB = cBump.getContext('2d');

    const cRough = document.createElement('canvas');
    cRough.width = S; cRough.height = S;
    const ctxR = cRough.getContext('2d');

    ctxA.fillStyle = '#FBF8F1';
    ctxA.fillRect(0, 0, S, S);

    ctxB.fillStyle = '#FFFFFF';
    ctxB.fillRect(0, 0, S, S);

    ctxR.fillStyle = '#3D3D3D';
    ctxR.fillRect(0, 0, S, S);

    const pipLayouts = {
      1: [[0.5, 0.5]],
      2: [[0.28, 0.28], [0.72, 0.72]],
      3: [[0.26, 0.26], [0.5, 0.5], [0.74, 0.74]],
      4: [[0.28, 0.28], [0.72, 0.28], [0.28, 0.72], [0.72, 0.72]],
      5: [[0.26, 0.26], [0.74, 0.26], [0.5, 0.5], [0.26, 0.74], [0.74, 0.74]],
      6: [[0.28, 0.23], [0.72, 0.23], [0.28, 0.5], [0.72, 0.5], [0.28, 0.77], [0.72, 0.77]]
    }[val];

    const baseR = val === 1 ? 58 : 42;

    for (const [px, py] of pipLayouts) {
      const x = px * S;
      const y = py * S;

      const bGrad = ctxB.createRadialGradient(x, y, baseR * 0.25, x, y, baseR * 1.18);
      bGrad.addColorStop(0.0, '#000000');
      bGrad.addColorStop(0.78, '#1A1A1A');
      bGrad.addColorStop(0.92, '#B0B0B0');
      bGrad.addColorStop(1.0, '#FFFFFF');
      ctxB.fillStyle = bGrad;
      ctxB.beginPath();
      ctxB.arc(x, y, baseR * 1.2, 0, Math.PI * 2);
      ctxB.fill();

      ctxR.fillStyle = '#121212';
      ctxR.beginPath();
      ctxR.arc(x, y, baseR * 0.95, 0, Math.PI * 2);
      ctxR.fill();

      const rimGrad = ctxA.createRadialGradient(x - 4, y - 4, baseR * 0.8, x, y, baseR * 1.12);
      rimGrad.addColorStop(0, '#E2DDD2');
      rimGrad.addColorStop(1, '#FBF8F1');
      ctxA.fillStyle = rimGrad;
      ctxA.beginPath();
      ctxA.arc(x, y, baseR * 1.12, 0, Math.PI * 2);
      ctxA.fill();

      const paintGrad = ctxA.createRadialGradient(x - baseR * 0.22, y - baseR * 0.22, 3, x, y, baseR);
      if (val === 1) {
        paintGrad.addColorStop(0, '#EF4444');
        paintGrad.addColorStop(0.65, '#DC2626');
        paintGrad.addColorStop(1, '#7F1D1D');
      } else {
        paintGrad.addColorStop(0, '#334155');
        paintGrad.addColorStop(0.65, '#1E293B');
        paintGrad.addColorStop(1, '#090D16');
      }
      ctxA.fillStyle = paintGrad;
      ctxA.beginPath();
      ctxA.arc(x, y, baseR * 0.96, 0, Math.PI * 2);
      ctxA.fill();
    }

    const map = new THREE.CanvasTexture(cAlbedo);
    map.anisotropy = 4;
    setSRGB(map, THREE);

    const bumpMap = new THREE.CanvasTexture(cBump);
    bumpMap.anisotropy = 4;

    const roughnessMap = new THREE.CanvasTexture(cRough);
    roughnessMap.anisotropy = 4;

    return { map, bumpMap, roughnessMap };
  }

  function createProfessionalDice(THREE, scene, shadowGeo, shadowMat) {
    const size = 0.62;
    const bodyGeo = createRoundedBoxGeometry(THREE, size, size * 0.16, 4);

    const faceOrder = [3, 4, 1, 6, 2, 5];
    const materials = faceOrder.map(val => {
      const { map, bumpMap, roughnessMap } = createDieFaceTextures(THREE, val);
      return new THREE.MeshStandardMaterial({
        map,
        bumpMap,
        bumpScale: 0.018,
        roughnessMap,
        roughness: 1.0,
        metalness: 0.04,
        envMapIntensity: 1.15
      });
    });

    const dice = [];
    for (let i = 0; i < 2; i++) {
      const mesh = new THREE.Mesh(bodyGeo, materials);
      mesh.position.set(i === 0 ? -0.58 : 0.58, BOARD_TOP_Y + size / 2, 0);
      scene.add(mesh);

      const shadow = new THREE.Mesh(shadowGeo, shadowMat.clone());
      shadow.position.set(mesh.position.x, BOARD_TOP_Y + 0.004, mesh.position.z);
      shadow.scale.setScalar(1.12);
      scene.add(shadow);

      dice.push({
        mesh,
        shadow,
        size,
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
  // 4. TABELLONE CLASSICO MONOPOLY ITALIANO (2048x2048 VETTORIALE) E COSTRUZIONI
  // ============================================================================

  function createHouseGeometry(THREE) {
    const w = 0.095, h = 0.13, roof = 0.22, d = 0.095;
    const verts = [
      -w,0,d,  w,0,d,  w,h,d,   -w,0,d,  w,h,d, -w,h,d,   -w,h,d,  w,h,d,  0,roof,d,
       w,0,-d,-w,0,-d,-w,h,-d,   w,0,-d,-w,h,-d, w,h,-d,   w,h,-d,-w,h,-d, 0,roof,-d,
      -w,0,-d,-w,0,d, -w,h,d,   -w,0,-d,-w,h,d, -w,h,-d,
       w,0,d,  w,0,-d, w,h,-d,   w,0,d,  w,h,-d, w,h,d,
      -w,h,-d,-w,h,d,  0,roof,d, -w,h,-d, 0,roof,d, 0,roof,-d,
       w,h,d,  w,h,-d, 0,roof,-d, w,h,d,  0,roof,-d, 0,roof,d
    ];
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    geo.computeVertexNormals();
    return geo;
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
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(s, s);
    ctx.fillStyle = '#111827';
    ctx.beginPath();
    ctx.moveTo(-26, -12);
    ctx.lineTo(-32, -32);
    ctx.lineTo(-14, -32);
    ctx.lineTo(-18, -12);
    ctx.closePath();
    ctx.fill();

    ctx.beginPath();
    ctx.arc(0, -13, 8, Math.PI, 0);
    ctx.fill();

    ctx.fillRect(-30, -13, 44, 24);
    ctx.fillRect(12, -26, 26, 37);
    ctx.fillRect(9, -30, 32, 5);

    ctx.fillStyle = '#F3EFE0';
    ctx.fillRect(18, -20, 14, 12);
    ctx.fillStyle = '#111827';

    ctx.beginPath();
    ctx.moveTo(-30, 11);
    ctx.lineTo(-42, 22);
    ctx.lineTo(-26, 22);
    ctx.closePath();
    ctx.fill();

    [-20, -2, 22].forEach((wx, idx) => {
      const r = idx === 2 ? 11 : 8.5;
      ctx.beginPath();
      ctx.arc(wx, 18, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#F3EFE0';
      ctx.beginPath();
      ctx.arc(wx, 18, r * 0.35, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#111827';
    });
    ctx.fillRect(-22, 16, 46, 3.5);
    ctx.restore();
  }

  function drawQuestionMark(ctx, cx, cy, s, fillHex) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(s, s);
    ctx.font = '900 112px Georgia, "Times New Roman", serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 8;
    ctx.strokeStyle = '#111827';
    ctx.strokeText('?', 0, 4);
    ctx.fillStyle = fillHex;
    ctx.fillText('?', 0, 4);
    ctx.restore();
  }

  function drawTreasureChest(ctx, cx, cy, s) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(s, s);
    ctx.lineJoin = 'round';
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = '#111827';

    ctx.fillStyle = '#0284C7';
    ctx.beginPath();
    ctx.moveTo(-34, -8);
    ctx.lineTo(-28, -32);
    ctx.quadraticCurveTo(0, -40, 28, -32);
    ctx.lineTo(34, -8);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#FACC15';
    [[-16, -8], [-5, -12], [7, -11], [17, -7], [-10, -5], [2, -6], [12, -4]].forEach(([mx, my]) => {
      ctx.beginPath();
      ctx.arc(mx, my, 7.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    });

    ctx.fillStyle = '#38BDF8';
    ctx.fillRect(-34, -6, 68, 34);
    ctx.strokeRect(-34, -6, 68, 34);

    ctx.fillStyle = '#FBBF24';
    ctx.fillRect(-34, -6, 9, 34);
    ctx.fillRect(25, -6, 9, 34);
    ctx.strokeRect(-34, -6, 9, 34);
    ctx.strokeRect(25, -6, 9, 34);

    ctx.fillRect(-7, -10, 14, 16);
    ctx.strokeRect(-7, -10, 14, 16);
    ctx.restore();
  }

  function drawLightbulb(ctx, cx, cy, s) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(s, s);
    ctx.strokeStyle = '#111827';
    ctx.lineWidth = 3.2;

    for (let i = 0; i < 9; i++) {
      const a = -Math.PI * 1.15 + (i / 8) * Math.PI * 1.3;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * 32, Math.sin(a) * 32 - 8);
      ctx.lineTo(Math.cos(a) * 43, Math.sin(a) * 43 - 8);
      ctx.stroke();
    }

    ctx.fillStyle = '#FACC15';
    ctx.beginPath();
    ctx.arc(0, -10, 23, Math.PI * 0.78, Math.PI * 0.22, false);
    ctx.lineTo(11, 16);
    ctx.lineTo(-11, 16);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(-5, 14);
    ctx.lineTo(-5, -4);
    ctx.lineTo(0, -9);
    ctx.lineTo(5, -4);
    ctx.lineTo(5, 14);
    ctx.stroke();

    ctx.fillStyle = '#94A3B8';
    ctx.fillRect(-10, 16, 20, 12);
    ctx.strokeRect(-10, 16, 20, 12);
    ctx.fillStyle = '#334155';
    ctx.beginPath();
    ctx.arc(0, 29, 6, 0, Math.PI);
    ctx.fill();
    ctx.restore();
  }

  function drawFaucet(ctx, cx, cy, s) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(s, s);
    ctx.strokeStyle = '#111827';
    ctx.lineWidth = 3.2;
    ctx.lineJoin = 'round';

    ctx.fillStyle = '#CBD5E1';
    ctx.fillRect(-18, -32, 36, 6);
    ctx.strokeRect(-18, -32, 36, 6);
    ctx.fillRect(-4, -26, 8, 12);
    ctx.strokeRect(-4, -26, 8, 12);

    ctx.fillStyle = '#E2E8F0';
    ctx.beginPath();
    ctx.moveTo(32, -10);
    ctx.lineTo(-12, -10);
    ctx.quadraticCurveTo(-28, -10, -28, 8);
    ctx.lineTo(-14, 8);
    ctx.quadraticCurveTo(-14, 2, -6, 2);
    ctx.lineTo(32, 2);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#38BDF8';
    ctx.beginPath();
    ctx.moveTo(-21, 14);
    ctx.quadraticCurveTo(-13, 25, -21, 31);
    ctx.quadraticCurveTo(-29, 25, -21, 14);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  function drawDiamondEmblem(ctx, cx, cy, s) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(s, s);
    ctx.strokeStyle = '#111827';
    ctx.lineWidth = 3.2;
    ctx.fillStyle = '#E2E8F0';
    ctx.beginPath();
    ctx.moveTo(0, -22);
    ctx.lineTo(22, 0);
    ctx.lineTo(0, 22);
    ctx.lineTo(-22, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, -11);
    ctx.lineTo(11, 0);
    ctx.lineTo(0, 11);
    ctx.lineTo(-11, 0);
    ctx.closePath();
    ctx.stroke();
    ctx.restore();
  }

  function drawDiamondRing(ctx, cx, cy, s) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(s, s);

    ctx.strokeStyle = '#D97706';
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.arc(0, 10, 20, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = '#111827';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(0, 10, 24, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 10, 16, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = '#7DD3FC';
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.moveTo(-14, -18);
    ctx.lineTo(-8, -26);
    ctx.lineTo(8, -26);
    ctx.lineTo(14, -18);
    ctx.lineTo(0, -6);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  function drawRedCar(ctx, cx, cy, s) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(s, s);
    ctx.strokeStyle = '#111827';
    ctx.lineWidth = 3.5;
    ctx.lineJoin = 'round';

    ctx.fillStyle = '#BAE6FD';
    ctx.beginPath();
    ctx.moveTo(-10, -14);
    ctx.lineTo(-2, -32);
    ctx.lineTo(6, -32);
    ctx.lineTo(2, -14);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#DC2626';
    ctx.beginPath();
    ctx.moveTo(-48, 12);
    ctx.quadraticCurveTo(-48, -10, -24, -14);
    ctx.lineTo(14, -14);
    ctx.quadraticCurveTo(38, -14, 46, 2);
    ctx.lineTo(48, 14);
    ctx.lineTo(-48, 14);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#E2E8F0';
    ctx.fillRect(-52, 8, 8, 9);
    ctx.strokeRect(-52, 8, 8, 9);
    ctx.fillRect(44, 8, 8, 9);
    ctx.strokeRect(44, 8, 8, 9);

    [-26, 26].forEach(wx => {
      ctx.fillStyle = '#111827';
      ctx.beginPath();
      ctx.arc(wx, 16, 13, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#F8FAFC';
      ctx.beginPath();
      ctx.arc(wx, 16, 6, 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.restore();
  }

  function drawPoliceman(ctx, cx, cy, s) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(s, s);
    ctx.strokeStyle = '#111827';
    ctx.lineWidth = 3.2;
    ctx.lineJoin = 'round';

    ctx.fillStyle = '#1D4ED8';
    ctx.beginPath();
    ctx.moveTo(-26, 36);
    ctx.lineTo(-22, 2);
    ctx.quadraticCurveTo(0, -4, 22, 2);
    ctx.lineTo(26, 36);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#FDE68A';
    ctx.beginPath();
    ctx.arc(0, -14, 15, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#1E3A8A';
    ctx.beginPath();
    ctx.moveTo(-18, -22);
    ctx.lineTo(-22, -34);
    ctx.quadraticCurveTo(0, -40, 22, -34);
    ctx.lineTo(18, -22);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#111827';
    ctx.fillRect(-18, -23, 36, 4);

    ctx.fillStyle = '#F8FAFC';
    ctx.beginPath();
    ctx.arc(-32, 6, 9, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillRect(-46, 2, 16, 7);
    ctx.strokeRect(-46, 2, 16, 7);
    ctx.restore();
  }

  function drawDottedDeckCard(ctx, cx, cy, w, h, gradTop, gradBot, isChance) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(-Math.PI / 4);

    const ox = w / 2 + 16;
    const oy = h / 2 + 16;
    ctx.fillStyle = '#1A1A1A';
    ctx.font = '900 15px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const step = 22;
    let idx = 0;
    for (let x = -ox; x <= ox; x += step) {
      ctx.fillText(idx % 2 === 0 ? '?' : '•', x, -oy);
      ctx.fillText(idx % 2 === 0 ? '?' : '•', x,  oy);
      idx++;
    }
    for (let y = -oy + step; y <= oy - step; y += step) {
      ctx.fillText(idx % 2 === 0 ? '?' : '•', -ox, y);
      ctx.fillText(idx % 2 === 0 ? '?' : '•',  ox, y);
      idx++;
    }

    const grad = ctx.createLinearGradient(0, -h / 2, 0, h / 2);
    grad.addColorStop(0, gradTop);
    grad.addColorStop(1, gradBot);
    ctx.fillStyle = grad;
    ctx.fillRect(-w / 2, -h / 2, w, h);

    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 6;
    ctx.strokeRect(-w / 2 + 8, -h / 2 + 8, w - 16, h - 16);

    if (isChance) {
      drawQuestionMark(ctx, 0, 2, 1.35, '#FFFFFF');
    } else {
      drawTreasureChest(ctx, 0, 6, 1.65);
    }

    ctx.restore();
  }

  function createBoardTexture(THREE) {
    const S = 2048;
    const c = document.createElement('canvas');
    c.width = S; c.height = S;
    const ctx = c.getContext('2d');
    const px = S / BOARD_SIZE;

    // Sfondo classico avorio/crema caldo
    ctx.fillStyle = '#F3EFE0';
    ctx.fillRect(0, 0, S, S);

    // Cornice esterna spessa nero carbone
    ctx.strokeStyle = '#1A1A1A';
    ctx.lineWidth = 24;
    ctx.strokeRect(12, 12, S - 24, S - 24);

    // Riquadro centrale
    const pad = CORNER * px;
    ctx.strokeStyle = '#1A1A1A';
    ctx.lineWidth = 6;
    ctx.strokeRect(pad, pad, S - 2 * pad, S - 2 * pad);

    // Logo centrale MONOPOLY inclinato a 45° + sottotitolo italiano
    ctx.save();
    ctx.translate(S / 2, S / 2);
    ctx.rotate(-Math.PI / 4);

    ctx.fillStyle = '#D9232E';
    ctx.fillRect(-425, -90, 850, 180);
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 8;
    ctx.strokeRect(-414, -79, 828, 158);
    ctx.strokeStyle = '#1A1A1A';
    ctx.lineWidth = 2.5;
    ctx.strokeRect(-425, -90, 850, 180);

    ctx.fillStyle = '#FFFFFF';
    ctx.font = '900 116px "Trebuchet MS", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.32)';
    ctx.shadowBlur = 4;
    ctx.shadowOffsetY = 4;
    ctx.fillText('MONOPOLY', 0, 4);
    ctx.shadowColor = 'transparent';

    ctx.fillStyle = '#1A1A1A';
    ctx.font = '900 22px system-ui, sans-serif';
    ctx.fillText('IL GIOCO DI COMPRAVENDITA PIÙ FAMOSO DEL MONDO', 0, 124);
    ctx.restore();

    // Mazzi IMPREVISTI (alto-sinistra) e PROBABILITÀ (basso-destra)
    drawDottedDeckCard(ctx, S * 0.295, S * 0.295, 290, 185, '#F59E0B', '#EA580C', true);
    drawDottedDeckCard(ctx, S * 0.705, S * 0.705, 290, 185, '#38BDF8', '#0284C7', false);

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

      ctx.fillStyle = '#F3EFE0';
      ctx.fillRect(-w / 2, -h / 2, w, h);
      ctx.strokeStyle = '#1A1A1A';
      ctx.lineWidth = 4.5;
      ctx.strokeRect(-w / 2, -h / 2, w, h);

      if (sp.group) {
        ctx.fillStyle = COLOR_GROUPS[sp.group].hex;
        ctx.fillRect(-w / 2 + 2, -h / 2 + 2, w - 4, h * 0.23);
        ctx.beginPath();
        ctx.moveTo(-w / 2, -h / 2 + h * 0.23);
        ctx.lineTo(w / 2, -h / 2 + h * 0.23);
        ctx.stroke();
      }

      ctx.fillStyle = '#111827';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      if (isCorner) {
        if (i === 0) {
          ctx.save();
          ctx.translate(14, -14);
          ctx.rotate(-Math.PI / 4);
          ctx.font = '800 15px system-ui, sans-serif';
          ctx.fillText('RITIRATE 200 €', 0, -56);
          ctx.fillText('OGNI VOLTA CHE', 0, -38);
          ctx.fillText('PASSERETE DA QUI', 0, -20);
          ctx.font = '900 72px system-ui, sans-serif';
          ctx.fillText('VIA!', 0, 32);
          ctx.restore();

          ctx.fillStyle = '#DC2626';
          ctx.strokeStyle = '#111827';
          ctx.lineWidth = 3.5;
          ctx.beginPath();
          ctx.moveTo(-w * 0.38, h * 0.34);
          ctx.lineTo(-w * 0.14, h * 0.22);
          ctx.lineTo(-w * 0.14, h * 0.29);
          ctx.lineTo( w * 0.36, h * 0.29);
          ctx.lineTo( w * 0.36, h * 0.39);
          ctx.lineTo(-w * 0.14, h * 0.39);
          ctx.lineTo(-w * 0.14, h * 0.46);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();

        } else if (i === 10) {
          const boxW = w * 0.64;
          const boxH = h * 0.64;
          const bx = w * 0.5 - boxW / 2;
          const by = -h * 0.5 + boxH / 2;

          ctx.fillStyle = '#F59E0B';
          ctx.fillRect(bx - boxW / 2, by - boxH / 2, boxW, boxH);
          ctx.strokeStyle = '#111827';
          ctx.lineWidth = 4.5;
          ctx.strokeRect(bx - boxW / 2, by - boxH / 2, boxW, boxH);

          ctx.save();
          ctx.translate(bx, by);
          ctx.rotate(-Math.PI / 4);
          ctx.fillStyle = '#111827';
          ctx.font = '900 22px system-ui, sans-serif';
          ctx.fillText('IN', 0, -56);
          ctx.fillText('PRIGIONE', 0, 56);

          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(-34, -34, 68, 68);
          ctx.strokeRect(-34, -34, 68, 68);
          for (let bar = -22; bar <= 22; bar += 11) {
            ctx.beginPath();
            ctx.moveTo(bar, -34);
            ctx.lineTo(bar, 34);
            ctx.stroke();
          }
          ctx.restore();

          ctx.save();
          ctx.translate(-w * 0.34, -h * 0.08);
          ctx.rotate(-Math.PI / 2);
          ctx.font = '900 24px system-ui, sans-serif';
          ctx.fillText('SOLO', 0, 0);
          ctx.restore();

          ctx.font = '900 22px system-ui, sans-serif';
          ctx.fillText('DI TRANSITO', w * 0.06, h * 0.36);

        } else if (i === 20) {
          ctx.font = '900 23px system-ui, sans-serif';
          ctx.fillText('PARCHEGGIO', 0, h * 0.36);

          ctx.save();
          ctx.rotate(Math.PI);
          ctx.fillText('GRATUITO', 0, h * 0.36);
          ctx.restore();

          drawRedCar(ctx, 0, -2, 1.18);

        } else if (i === 30) {
          ctx.font = '900 23px system-ui, sans-serif';
          ctx.fillText('ANDATE IN', 0, h * 0.36);

          ctx.save();
          ctx.rotate(Math.PI);
          ctx.fillText('PRIGIONE!', 0, h * 0.36);
          ctx.restore();

          drawPoliceman(ctx, 2, -2, 1.25);
        }
      } else {
        const titleUpper = sp.name.toUpperCase();
        ctx.font = '800 18px system-ui, sans-serif';
        const words = titleUpper.split(' ');
        const lines = [];
        let cur = '';
        for (const wd of words) {
          if ((cur + ' ' + wd).trim().length > 11) {
            if (cur) lines.push(cur);
            cur = wd;
          } else {
            cur = (cur + ' ' + wd).trim();
          }
        }
        if (cur) lines.push(cur);

        const startY = sp.group ? -h * 0.14 : -h * 0.34;
        lines.forEach((ln, idx) => ctx.fillText(ln, 0, startY + idx * 21));

        if (sp.type === 'railroad') {
          drawLocomotive(ctx, 0, h * 0.08, 1.15);
        } else if (sp.type === 'chance') {
          const qColor = sp.id === 22 ? '#0284C7' : '#EA580C';
          drawQuestionMark(ctx, 0, h * 0.12, 1.18, qColor);
        } else if (sp.type === 'chest') {
          drawTreasureChest(ctx, 0, h * 0.12, 1.15);
        } else if (sp.type === 'utility') {
          if (sp.id === 12) drawLightbulb(ctx, 0, h * 0.08, 1.05);
          else drawFaucet(ctx, 0, h * 0.08, 1.05);
        } else if (sp.type === 'tax') {
          if (sp.id === 4) drawDiamondEmblem(ctx, 0, h * 0.08, 1.05);
          else drawDiamondRing(ctx, 0, h * 0.08, 1.02);
        }

        if (sp.price || sp.amount) {
          ctx.fillStyle = '#111827';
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
  // 5. SCENA 3D PRINCIPALE (ZERO GARBAGE COLLECTION NEL LOOP DI RENDERING)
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
      this.scene.background = new THREE.Color('#0F172A');

      const w = this.container.clientWidth || window.innerWidth;
      const h = this.container.clientHeight || window.innerHeight;

      this.camera = new THREE.PerspectiveCamera(44, w / h, 0.2, 80);
      this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      this.renderer.setSize(w, h);
      if ('outputEncoding' in this.renderer && THREE.sRGBEncoding) {
        this.renderer.outputEncoding = THREE.sRGBEncoding;
      }
      if ('toneMapping' in this.renderer && THREE.ACESFilmicToneMapping) {
        this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
        this.renderer.toneMappingExposure = 1.06;
      }
      this.renderer.shadowMap.enabled = false;
      this.container.appendChild(this.renderer.domElement);

      this.envRT = createStudioEnvironment(THREE, this.renderer);
      this.scene.environment = this.envRT.texture;

      this.shadowTex = createContactShadowTexture(THREE);
      this.baseShadowMat = new THREE.MeshBasicMaterial({
        map: this.shadowTex,
        transparent: true,
        depthWrite: false,
        opacity: 0.9
      });
      this.sharedTokenGeos = createSharedTokenGeometries(THREE);

      this.cam = {
        theta: 0.65, phi: 0.85, radius: 17.5,
        target: new THREE.Vector3(0, 0, 0),
        desiredTheta: 0.65, desiredPhi: 0.85, desiredRadius: 17.5,
        desiredTarget: new THREE.Vector3(0, 0, 0),
        userInteracting: false
      };

      this.setupLights();
      this.buildBoard();
      this.buildInstancedBuildings();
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
      this.scene.add(new THREE.HemisphereLight(0xf8fafc, 0x334155, 0.72));

      const keyLight = new THREE.DirectionalLight(0xfffbeb, 1.05);
      keyLight.position.set(8, 15, 9);
      this.scene.add(keyLight);

      const fillLight = new THREE.DirectionalLight(0xe0f2fe, 0.42);
      fillLight.position.set(-9, 8, -5);
      this.scene.add(fillLight);

      const rimLight = new THREE.DirectionalLight(0xffffff, 0.35);
      rimLight.position.set(0, 10, -11);
      this.scene.add(rimLight);
    }

    buildBoard() {
      const THREE = this.THREE;
      const topTex = createBoardTexture(THREE);
      const edgeMat = new THREE.MeshStandardMaterial({ color: 0x1A1A1A, roughness: 0.5 });
      const topMat = new THREE.MeshStandardMaterial({ map: topTex, roughness: 0.52, metalness: 0.03 });
      const slab = new THREE.Mesh(
        new THREE.BoxGeometry(BOARD_SIZE, 0.32, BOARD_SIZE),
        [edgeMat, edgeMat, topMat, edgeMat, edgeMat, edgeMat]
      );
      this.scene.add(slab);

      const table = new THREE.Mesh(
        new THREE.PlaneGeometry(50, 50),
        new THREE.MeshStandardMaterial({ color: 0x0B1120, roughness: 0.9 })
      );
      table.rotation.x = -Math.PI / 2;
      table.position.y = -0.17;
      this.scene.add(table);

      const rimMat = new THREE.MeshStandardMaterial({ color: 0x1A1A1A, roughness: 0.42, metalness: 0.18 });
      const rimLen = BOARD_SIZE + 0.36;
      [
        [0, -0.02, HALF + 0.12, rimLen, 0.38, 0.24],
        [0, -0.02, -HALF - 0.12, rimLen, 0.38, 0.24],
        [HALF + 0.12, -0.02, 0, 0.24, 0.38, BOARD_SIZE],
        [-HALF - 0.12, -0.02, 0, 0.24, 0.38, BOARD_SIZE]
      ].forEach(([x, y, z, w, h, d]) => {
        const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), rimMat);
        m.position.set(x, y, z);
        this.scene.add(m);
      });
    }

    buildInstancedBuildings() {
      const THREE = this.THREE;
      const houseGeo = createHouseGeometry(THREE);
      const houseMat = new THREE.MeshStandardMaterial({ color: 0x16A34A, roughness: 0.35 });
      this.houseMesh = new THREE.InstancedMesh(houseGeo, houseMat, 32);
      this.houseMesh.frustumCulled = false;
      this.houseMesh.count = 0;
      this.scene.add(this.houseMesh);

      const hotelGeo = createHouseGeometry(THREE);
      hotelGeo.scale(1.65, 1.55, 1.25);
      const hotelMat = new THREE.MeshStandardMaterial({ color: 0xDC2626, roughness: 0.3 });
      this.hotelMesh = new THREE.InstancedMesh(hotelGeo, hotelMat, 12);
      this.hotelMesh.frustumCulled = false;
      this.hotelMesh.count = 0;
      this.scene.add(this.hotelMesh);

      const ownerGeo = new THREE.BoxGeometry(0.76, 0.04, 0.12);
      const ownerMat = new THREE.MeshStandardMaterial({ color: 0xFFFFFF, roughness: 0.4 });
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
          const built = createAnimalToken(
            THREE,
            p.token,
            PLAYER_COLORS[p.colorIndex],
            this.sharedTokenGeos,
            this.baseShadowMat
          );
          this.scene.add(built.mesh);
          const pos = this.getTokenSlotPos(p.position, p.inJail, 0, 1);
          built.mesh.position.copy(pos);
          built.pivot.rotation.y = this.getForwardHeading(p.position);
          entry = {
            mesh: built.mesh,
            pivot: built.pivot,
            shadow: built.shadow,
            tile: p.position,
            inJail: !!p.inJail,
            heading: built.pivot.rotation.y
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
          entry.shadow.material.opacity = 0.9;
          entry.tile = p.position;
          entry.inJail = !!p.inJail;
        }
      }

      const dummy = this._dummy;
      const color = this._color;
      let hIdx = 0, tIdx = 0, oIdx = 0;

      for (const sp of SPACES) {
        if (!sp.price) continue;
        const prop = state.properties[sp.id];
        if (!prop || !prop.ownerId) continue;
        const owner = state.players.find(p => p.id === prop.ownerId);
        if (!owner) continue;

        const t = getTileTransform(sp.id);
        const inwardX = -Math.sin(t.rotY);
        const inwardZ = -Math.cos(t.rotY);
        const alongX = Math.cos(t.rotY);
        const alongZ = -Math.sin(t.rotY);

        dummy.position.set(t.x - inwardX * 0.72, BOARD_TOP_Y + 0.02, t.z - inwardZ * 0.72);
        dummy.rotation.set(0, t.rotY, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        this.ownerMesh.setMatrixAt(oIdx, dummy.matrix);
        color.set(prop.mortgaged ? '#64748B' : PLAYER_COLORS[owner.colorIndex]);
        this.ownerMesh.setColorAt(oIdx, color);
        oIdx++;

        if (prop.houses === 5 && tIdx < 12) {
          dummy.position.set(t.x + inwardX * 0.60, BOARD_TOP_Y, t.z + inwardZ * 0.60);
          dummy.rotation.set(0, t.rotY, 0);
          dummy.updateMatrix();
          this.hotelMesh.setMatrixAt(tIdx++, dummy.matrix);
        } else if (prop.houses > 0) {
          for (let k = 0; k < prop.houses && hIdx < 32; k++) {
            const offset = (k - (prop.houses - 1) / 2) * 0.22;
            dummy.position.set(
              t.x + inwardX * 0.60 + alongX * offset,
              BOARD_TOP_Y,
              t.z + inwardZ * 0.60 + alongZ * offset
            );
            dummy.rotation.set(0, t.rotY, 0);
            dummy.updateMatrix();
            this.houseMesh.setMatrixAt(hIdx++, dummy.matrix);
          }
        }
      }

      this.houseMesh.count = hIdx;
      this.hotelMesh.count = tIdx;
      this.ownerMesh.count = oIdx;
      this.houseMesh.instanceMatrix.needsUpdate = true;
      this.hotelMesh.instanceMatrix.needsUpdate = true;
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
      let ox = 0;
      let oz = 0;

      if (tileIndex === 10) {
        if (inJail) {
          const col = slot % 2;
          const row = Math.floor(slot / 2);
          ox = 0.20 + col * 0.26;
          oz = -0.34 + row * 0.26;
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

    // ==========================================================================
    // 6. ANIMAZIONE PEDINE CASELLA PER CASELLA (moveTokenStepByStep)
    // ==========================================================================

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
        const firstSlot = isFinalFirst ? occupantsAtDest : 0;
        const firstTotal = isFinalFirst ? occupantsAtDest + 1 : 1;

        const startPos = entry.mesh.position.clone();
        const endPos = this.getTokenSlotPos(firstTile, inJail && firstTile === 10, firstSlot, firstTotal);
        const dx = endPos.x - startPos.x;
        const dz = endPos.z - startPos.z;
        const initialTargetHeading = (dx * dx + dz * dz > 1e-5)
          ? Math.atan2(dx, dz)
          : this.getForwardHeading(firstTile);

        this.tokenAnims = this.tokenAnims.filter(a => a.playerId !== playerId);
        this.tokenAnims.push({
          playerId,
          path,
          stepIdx: 0,
          t: 0,
          pauseTimer: 0,
          startPos,
          endPos,
          startHeading: entry.heading,
          targetHeading: initialTargetHeading,
          occupantsAtDest,
          direct,
          inJail,
          resolve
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
        const hopHeight = a.direct ? 2.1 : 0.56;
        const arc = Math.sin(p * Math.PI) * hopHeight;
        entry.mesh.position.y = BOARD_TOP_Y + arc;

        const rotAlpha = Math.min(1, p * 1.45);
        const easeRot = 1 - Math.pow(1 - rotAlpha, 3);
        entry.heading = a.startHeading + shortestAngleDelta(a.startHeading, a.targetHeading) * easeRot;
        entry.pivot.rotation.y = entry.heading;

        const tilt = Math.sin(p * Math.PI * 1.25) * (p < 0.8 ? 0.22 : 0.08);
        entry.pivot.rotation.x = tilt;

        let sy = 1;
        if (p < 0.82) {
          sy = 1 + Math.sin((p / 0.82) * Math.PI) * 0.14;
        } else {
          const landP = (p - 0.82) / 0.18;
          sy = 1 - Math.sin(landP * Math.PI) * 0.14;
        }
        const sxz = 1 / Math.sqrt(sy);
        entry.pivot.scale.set(sxz, sy, sxz);

        const heightFactor = Math.min(1, arc / 1.4);
        entry.shadow.scale.setScalar(1 - heightFactor * 0.38);
        entry.shadow.material.opacity = 0.9 * (1 - heightFactor * 0.62);

        if (!this.cam.userInteracting) {
          this._vA.set(entry.mesh.position.x * 0.62, 0, entry.mesh.position.z * 0.62);
          this.cam.desiredTarget.lerp(this._vA, 0.14);
        }

        if (p >= 1) {
          entry.mesh.position.copy(a.endPos);
          entry.pivot.rotation.x = 0;
          entry.pivot.scale.set(1, 1, 1);
          entry.shadow.scale.setScalar(1);
          entry.shadow.material.opacity = 0.9;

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
                allOnDest.forEach((item, idx) => {
                  this.getTokenSlotPos(landedTile, false, idx, allOnDest.length, item.obj.mesh.position);
                });
              }
            }
            const cb = a.resolve;
            this.tokenAnims.splice(i, 1);
            cb();
          } else {
            a.t = 0;
            a.pauseTimer = 0.055;
            a.startPos.copy(a.endPos);
            a.startHeading = entry.heading;

            const nextTile = a.path[a.stepIdx];
            const isFinalNext = a.stepIdx === a.path.length - 1;
            const nextSlot = isFinalNext ? a.occupantsAtDest : 0;
            const nextTotal = isFinalNext ? a.occupantsAtDest + 1 : 1;

            this.getTokenSlotPos(nextTile, a.inJail && nextTile === 10, nextSlot, nextTotal, a.endPos);
            const ndx = a.endPos.x - a.startPos.x;
            const ndz = a.endPos.z - a.startPos.z;
            a.targetHeading = (ndx * ndx + ndz * ndz > 1e-5)
              ? Math.atan2(ndx, ndz)
              : this.getForwardHeading(nextTile);
          }
        }
      }
    }

    // ==========================================================================
    // 7. ANIMAZIONE LANCIO DADI (rollDiceAnimation)
    // ==========================================================================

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
        return Promise.resolve(forcedValues || [
          1 + Math.floor(Math.random() * 6),
          1 + Math.floor(Math.random() * 6)
        ]);
      }
      const THREE = this.THREE;
      this._vA.set(0, 0, 0);
      this.focusPoint(this._vA, 11.2, 0.72);

      const values = forcedValues || [
        1 + Math.floor(Math.random() * 6),
        1 + Math.floor(Math.random() * 6)
      ];

      return new Promise(resolve => {
        const floorY = BOARD_TOP_Y + this.dice[0].size / 2;

        const landSpots = [
          new THREE.Vector3(-0.62 - Math.random() * 0.35, floorY, (Math.random() - 0.5) * 0.65),
          new THREE.Vector3( 0.62 + Math.random() * 0.35, floorY, (Math.random() - 0.5) * 0.65)
        ];

        this.dice.forEach((d, i) => {
          const sign = i === 0 ? -1 : 1;
          d.startPos.set(
            sign * (1.85 + Math.random() * 0.45),
            2.95 + i * 0.32,
            1.75 + (Math.random() - 0.5) * 0.5
          );
          d.landPos.copy(landSpots[i]);

          const yaw = (Math.random() - 0.5) * Math.PI * 1.6;
          d.endQuat.copy(this.computeTargetDieQuaternion(values[i], yaw));

          d.spinAxis.set(
            0.75 + Math.random() * 0.5,
            (Math.random() - 0.5) * 0.7,
            sign * (0.65 + Math.random() * 0.5)
          ).normalize();
          d.spinTurns = 3 + i;

          d.rockAxis.set(-(d.landPos.z - d.startPos.z), 0, d.landPos.x - d.startPos.x);
          if (d.rockAxis.lengthSq() < 1e-5) d.rockAxis.set(0, 0, 1);
          d.rockAxis.normalize();

          d.mesh.position.copy(d.startPos);
          d.shadow.position.set(d.startPos.x, BOARD_TOP_Y + 0.004, d.startPos.z);
        });

        this.diceRollJob = {
          values,
          elapsed: 0,
          duration: 1.08,
          floorY,
          resolve
        };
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
          const startH = d.startPos.y - job.floorY;
          const arcBoost = Math.sin(u * Math.PI) * 0.55;
          yOffset = startH * (1 - u * u) + arcBoost;
        } else if (t < 0.72) {
          const u = (t - 0.44) / 0.28;
          yOffset = Math.sin(u * Math.PI) * 0.52;
        } else if (t < 0.88) {
          const u = (t - 0.72) / 0.16;
          yOffset = Math.sin(u * Math.PI) * 0.16;
        } else {
          yOffset = 0;
        }

        const xzEase = 1 - Math.pow(1 - Math.min(1, t / 0.88), 2.3);
        const curX = d.startPos.x + (d.landPos.x - d.startPos.x) * xzEase;
        const curZ = d.startPos.z + (d.landPos.z - d.startPos.z) * xzEase;
        d.mesh.position.set(curX, job.floorY + yOffset, curZ);

        if (t < 0.86) {
          const rotU = t / 0.86;
          const rotEase = 1 - Math.pow(1 - rotU, 2.65);
          const remAngle = Math.PI * 2 * d.spinTurns * (1 - rotEase);
          this._qA.setFromAxisAngle(d.spinAxis, remAngle);
          d.mesh.quaternion.multiplyQuaternions(this._qA, d.endQuat).normalize();
        } else {
          const settleU = (t - 0.86) / 0.14;
          const rockAngle = Math.sin(settleU * Math.PI * 2) * (1 - settleU) * 0.095;
          this._qA.setFromAxisAngle(d.rockAxis, rockAngle);
          d.mesh.quaternion.multiplyQuaternions(this._qA, d.endQuat).normalize();
        }

        d.shadow.position.set(curX, BOARD_TOP_Y + 0.004, curZ);
        const hNorm = Math.min(1, yOffset / 2.6);
        d.shadow.scale.setScalar(1.12 - hNorm * 0.45);
        d.shadow.material.opacity = 0.92 * (1 - hNorm * 0.65);
      }

      if (t >= 1) {
        for (const d of this.dice) {
          d.mesh.position.copy(d.landPos);
          d.mesh.quaternion.copy(d.endQuat);
          d.shadow.position.set(d.landPos.x, BOARD_TOP_Y + 0.004, d.landPos.z);
          d.shadow.scale.setScalar(1.12);
          d.shadow.material.opacity = 0.92;
        }
        const res = job.values;
        const cb = job.resolve;
        this.diceRollJob = null;
        cb(res);
      }
    }

    // ==========================================================================
    // 8. CAMERA E CONTROLLI TOUCH / MOUSE
    // ==========================================================================

    focusTile(tileIndex) {
      if (!this.ready) return;
      const t = getTileTransform(tileIndex);
      this._vB.set(t.x * 0.6, 0, t.z * 0.6);
      this.focusPoint(this._vB, 13.5, 0.82);
    }

    focusOverview() {
      if (!this.ready) return;
      this._vB.set(0, 0, 0);
      this.focusPoint(this._vB, 18.5, 0.85);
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
      let prevDist = 0;
      let prevMid = null;

      const getMidDist = () => {
        const pts = [...pointers.values()];
        const dx = pts[0].x - pts[1].x;
        const dy = pts[0].y - pts[1].y;
        return {
          dist: Math.hypot(dx, dy),
          mid: { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 }
        };
      };

      const onDown = (e) => {
        try { el.setPointerCapture(e.pointerId); } catch (_) {}
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        this.cam.userInteracting = true;
        if (pointers.size === 2) {
          const md = getMidDist();
          prevDist = md.dist;
          prevMid = md.mid;
        }
      };

      const onMove = (e) => {
        if (!pointers.has(e.pointerId)) return;
        const prev = pointers.get(e.pointerId);
        const cur = { x: e.clientX, y: e.clientY };
        pointers.set(e.pointerId, cur);

        if (pointers.size === 1) {
          const dx = cur.x - prev.x;
          const dy = cur.y - prev.y;
          this.cam.desiredTheta -= dx * 0.007;
          this.cam.desiredPhi = Math.max(0.25, Math.min(1.30, this.cam.desiredPhi - dy * 0.006));
        } else if (pointers.size === 2) {
          const md = getMidDist();
          if (prevDist > 0) {
            const scale = prevDist / Math.max(1, md.dist);
            this.cam.desiredRadius = Math.max(6.5, Math.min(25, this.cam.desiredRadius * scale));
          }
          if (prevMid) {
            const panSpeed = this.cam.desiredRadius * 0.0014;
            const dx = (md.mid.x - prevMid.x) * panSpeed;
            const dy = (md.mid.y - prevMid.y) * panSpeed;
            this._vB.set(Math.cos(this.cam.theta), 0, -Math.sin(this.cam.theta));
            this._vC.set(-Math.sin(this.cam.theta), 0, -Math.cos(this.cam.theta));
            this.cam.desiredTarget.addScaledVector(this._vB, -dx).addScaledVector(this._vC, dy);
            this.cam.desiredTarget.x = Math.max(-5.5, Math.min(5.5, this.cam.desiredTarget.x));
            this.cam.desiredTarget.z = Math.max(-5.5, Math.min(5.5, this.cam.desiredTarget.z));
          }
          prevDist = md.dist;
          prevMid = md.mid;
        }
      };

      const onUp = (e) => {
        pointers.delete(e.pointerId);
        if (pointers.size < 2) { prevDist = 0; prevMid = null; }
        if (pointers.size === 0) this.cam.userInteracting = false;
      };

      const onWheel = (e) => {
        e.preventDefault();
        this.cam.desiredRadius = Math.max(6.5, Math.min(25, this.cam.desiredRadius + e.deltaY * 0.01));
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
      if (this.destroyed) return;
      this._raf = requestAnimationFrame(this._loop);
      const dt = Math.min(0.05, (now - this.lastTime) / 1000);
      this.lastTime = now;

      this.stepDicePhysics(dt);
      this.stepTokenAnims(dt);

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
