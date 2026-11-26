// =========================================================
// Tuinen Bram VdP — realistische 3D-tuin die zich aanlegt tijdens het scrollen
// three.js · HDRI-licht · PBR-fotostructuren (Poly Haven, CC0) · glTF-heesters
// =========================================================
import * as THREE from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

const clamp01 = (v) => Math.min(1, Math.max(0, v));
const lerp = (a, b, t) => a + (b - a) * t;
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const easeOut = (t) => 1 - Math.pow(1 - t, 3);
function mulberry(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ASSETS = '/tuinen-bram-preview/assets/';

// ---------------------------------------------------------
// Shader patch: per-instance reveal (drop / rise / grow / blade) + wind + trim
// ---------------------------------------------------------
function patchReveal(material, opts) {
  const { mode = 'none', uniforms, span = 0.3, drop = 2, wind = 0, gradient = false, trim = false, center = false } = opts;
  const key = ['rv', mode, span, drop, wind, gradient, trim, center].join('|');
  material.customProgramCacheKey = () => key;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    const decl = `
      uniform float uProg; uniform float uTime;
      attribute float aDelay;
      ${trim ? 'uniform float uTrim; attribute vec3 aOffset;' : ''}
      ${center ? 'attribute vec3 aCenter;' : ''}
      ${gradient ? 'varying float vH;' : ''}
      float rvEase(float t){ return 1.0 - pow(1.0 - t, 3.0); }
    `;
    let local = `
      float rvT = clamp((uProg - aDelay) / ${span.toFixed(4)}, 0.0, 1.0);
      float rvE = rvEase(rvT);
      ${gradient ? 'vH = position.y;' : ''}
    `;
    if (mode === 'grow') local += 'transformed *= max(rvE, 0.0001);';
    if (mode === 'rise') local += 'transformed.y *= max(rvE, 0.0001);';
    if (mode === 'drop') local += 'transformed *= step(0.0001, rvT);';
    if (mode === 'blade') local += 'transformed.y *= max(rvE, 0.0001); transformed.x *= mix(0.25, 1.0, rvE);';
    let inst = '';
    if (mode === 'drop') inst += `mvPosition.y += (1.0 - rvE) * ${drop.toFixed(3)};`;
    if (center) inst += 'mvPosition.xyz = aCenter + (mvPosition.xyz - aCenter) * max(rvE, 0.0001);';
    if (trim) inst += 'mvPosition.xyz += aOffset * (1.0 - uTrim) * rvE;';
    if (wind) inst += `{
      float hh = clamp(position.y * ${mode === 'blade' ? '1.0' : '2.5'}, 0.0, 1.0); hh *= hh;
      float w = sin(uTime * 1.4 + mvPosition.x * 0.45 + mvPosition.z * 0.3) * 0.6 + sin(uTime * 2.3 + mvPosition.x * 1.5 - mvPosition.z * 1.1) * 0.3;
      mvPosition.x += w * hh * ${wind.toFixed(3)};
      mvPosition.z += w * hh * ${(wind * 0.5).toFixed(3)};
    }`;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + decl)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + local)
      .replace('#include <project_vertex>', `
        vec4 mvPosition = vec4( transformed, 1.0 );
        #ifdef USE_INSTANCING
          mvPosition = instanceMatrix * mvPosition;
        #endif
        ${inst}
        mvPosition = modelViewMatrix * mvPosition;
        gl_Position = projectionMatrix * mvPosition;`);
    if (gradient && shader.fragmentShader.includes('#include <color_fragment>')) {
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vH;')
        .replace('#include <color_fragment>', '#include <color_fragment>\n diffuseColor.rgb *= mix(0.3, 0.95, smoothstep(0.0, 1.0, vH));');
    }
  };
  return material;
}
function depthFor(opts, extra = {}) {
  const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, ...extra });
  return patchReveal(m, { ...opts, gradient: false });
}
function instanced(geo, mat, mats, { delays, offsets, centers, colors, cast = false, receive = true, depth } = {}) {
  const g = geo.clone();
  const n = mats.length;
  g.setAttribute('aDelay', new THREE.InstancedBufferAttribute(new Float32Array(delays || new Array(n).fill(0)), 1));
  if (offsets) g.setAttribute('aOffset', new THREE.InstancedBufferAttribute(new Float32Array(offsets), 3));
  if (centers) g.setAttribute('aCenter', new THREE.InstancedBufferAttribute(new Float32Array(centers), 3));
  const m = new THREE.InstancedMesh(g, mat, n);
  for (let i = 0; i < n; i++) m.setMatrixAt(i, mats[i]);
  if (colors) colors.forEach((c, i) => m.setColorAt(i, c));
  m.castShadow = cast; m.receiveShadow = receive;
  if (depth) m.customDepthMaterial = depth;
  m.frustumCulled = false;
  return m;
}
const _q = new THREE.Quaternion(), _e = new THREE.Euler(), _s = new THREE.Vector3(), _p = new THREE.Vector3();
function mat(x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  _e.set(rx, ry, rz); _q.setFromEuler(_e);
  return new THREE.Matrix4().compose(_p.set(x, y, z), _q, _s.set(sx, sy, sz));
}

// world-scaled UVs so photo textures keep real-world size on any box
function worldUV(geo, size) {
  const p = geo.attributes.position, n = geo.attributes.normal, uv = geo.attributes.uv;
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i));
    let u, v;
    if (ay >= ax && ay >= az) { u = p.getX(i); v = p.getZ(i); }
    else if (ax >= az) { u = p.getZ(i); v = p.getY(i); }
    else { u = p.getX(i); v = p.getY(i); }
    uv.setXY(i, u / size, v / size);
  }
  uv.needsUpdate = true;
  return geo;
}

// ---------------------------------------------------------
// The logo "B" (traced from the logo, grid units)
// ---------------------------------------------------------
function bShape() {
  const S = 0.01;
  const P = (x, y) => [(x - 80) * S, (810 - y) * S];
  const sh = new THREE.Shape();
  sh.moveTo(...P(80, 800));
  sh.lineTo(...P(80, 35));
  sh.lineTo(...P(250, 38));
  sh.bezierCurveTo(...P(360, 45), ...P(470, 130), ...P(485, 260));
  sh.bezierCurveTo(...P(495, 330), ...P(470, 372), ...P(432, 396));
  sh.bezierCurveTo(...P(530, 440), ...P(582, 520), ...P(582, 612));
  sh.bezierCurveTo(...P(582, 722), ...P(518, 800), ...P(400, 800));
  sh.lineTo(...P(80, 800));
  const h1 = new THREE.Path();
  h1.moveTo(...P(186, 146)); h1.lineTo(...P(250, 146));
  h1.bezierCurveTo(...P(332, 146), ...P(378, 200), ...P(378, 262));
  h1.bezierCurveTo(...P(378, 330), ...P(320, 380), ...P(242, 380));
  h1.lineTo(...P(186, 380)); h1.lineTo(...P(186, 146));
  const h2 = new THREE.Path();
  h2.moveTo(...P(186, 470)); h2.lineTo(...P(298, 470));
  h2.bezierCurveTo(...P(382, 470), ...P(432, 530), ...P(432, 600));
  h2.bezierCurveTo(...P(432, 676), ...P(380, 718), ...P(300, 718));
  h2.lineTo(...P(186, 718)); h2.lineTo(...P(186, 470));
  const outerCW = THREE.ShapeUtils.isClockWise(sh.getPoints(8));
  [h1, h2].forEach((h) => {
    let pts = h.getPoints(24);
    if (THREE.ShapeUtils.isClockWise(pts) === outerCW) pts = pts.reverse();
    sh.holes.push(new THREE.Path(pts));
  });
  return sh;
}

function leafTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d');
  g.translate(64, 64);
  const grd = g.createLinearGradient(-30, -56, 30, 56);
  grd.addColorStop(0, '#ffffff'); grd.addColorStop(0.6, '#e4eddb'); grd.addColorStop(1, '#b8c9a8');
  g.fillStyle = grd;
  g.beginPath(); g.moveTo(0, -60); g.bezierCurveTo(36, -40, 40, 10, 0, 60); g.bezierCurveTo(-40, 10, -36, -40, 0, -60); g.fill();
  g.strokeStyle = 'rgba(90,110,70,.55)'; g.lineWidth = 2.5;
  g.beginPath(); g.moveTo(0, -56); g.lineTo(0, 58); g.stroke();
  g.lineWidth = 1.2;
  for (let i = -40; i < 45; i += 14) { g.beginPath(); g.moveTo(0, i); g.lineTo(22, i - 12); g.moveTo(0, i); g.lineTo(-22, i - 12); g.stroke(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
function wireTexture() {
  const c = document.createElement('canvas'); c.width = 512; c.height = 320;
  const g = c.getContext('2d');
  g.strokeStyle = '#25292c';
  g.lineWidth = 3.4;
  for (let x = 4; x < 512; x += 512 / 12.5) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, 320); g.stroke(); }
  g.lineWidth = 2.4;
  for (let y = 3; y < 320; y += 320 / 30) { g.beginPath(); g.moveTo(0, y); g.lineTo(512, y); g.stroke(); }
  g.lineWidth = 7;
  [100, 220].forEach((y) => { g.beginPath(); g.moveTo(0, y); g.lineTo(512, y); g.stroke(); });
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}

// ---------------------------------------------------------
// Garden
// ---------------------------------------------------------
export async function createGarden(canvas, { isMobile = false, reducedMotion = false, onProgress } = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 0.92;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());

  // ---------- load assets ----------
  const manager = new THREE.LoadingManager();
  if (onProgress) manager.onProgress = (_u, l, t) => onProgress(l / t);
  const texLoader = new THREE.TextureLoader(manager);
  const loadTex = (url, srgb) => texLoader.loadAsync(url).then((t) => {
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = maxAniso; return t;
  });
  const loadSet = (name) => Promise.all([loadTex(`${ASSETS}tex/${name}_diff.webp`, true), loadTex(`${ASSETS}tex/${name}_nor.webp`), loadTex(`${ASSETS}tex/${name}_arm.webp`)]).then(([d, n, a]) => ({ d, n, a }));
  const gltf = new GLTFLoader(manager);
  const loadModel = (n) => gltf.loadAsync(`${ASSETS}models/${n}/${n}.gltf`);

  const [hdr, skyJpg, soil, concrete, bark, shrubA, shrubB, shrubC, grassClump] = await Promise.all([
    new HDRLoader(manager).loadAsync(`${ASSETS}sky/sky_1k.hdr`),
    loadTex(`${ASSETS}sky/sky.jpg`, true),
    loadSet('farm_soil'), loadSet('concrete_floor_01'), loadSet('bark_brown_02'),
    loadModel('shrub_02'), loadModel('shrub_03'), loadModel('shrub_04'), loadModel('grass_medium_02'),
  ]);

  const pbr = (set, repeat = [1, 1], params = {}) => {
    const r = (t) => { const c = t.clone(); c.repeat.set(repeat[0], repeat[1]); c.needsUpdate = true; return c; };
    const a = r(set.a);
    return new THREE.MeshStandardMaterial({ map: r(set.d), normalMap: r(set.n), aoMap: a, roughnessMap: a, roughness: 1, metalness: 0, ...params });
  };

  // ---------- scene, sky, light ----------
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 1500);

  // rotate the captured sky so its sun sits front-left of the hero view
  const SKY_ROT = -1.66;
  hdr.mapping = THREE.EquirectangularReflectionMapping;
  skyJpg.mapping = THREE.EquirectangularReflectionMapping;
  skyJpg.wrapS = THREE.RepeatWrapping; skyJpg.wrapT = THREE.ClampToEdgeWrapping;
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envRT = pmrem.fromEquirectangular(hdr);
  scene.environment = envRT.texture;
  scene.environmentIntensity = 0.75;
  scene.environmentRotation.y = SKY_ROT;
  scene.background = skyJpg;
  scene.backgroundRotation.y = SKY_ROT;
  hdr.dispose();
  scene.fog = new THREE.Fog(new THREE.Color('#aab3c0'), 90, 420);

  // sun direction of the HDRI (u≈0.586, elevation≈48°), rotated with the sky
  const sunDir = (() => {
    const el = THREE.MathUtils.degToRad(48), az = (0.586 - 0.5) * Math.PI * 2;
    const d = new THREE.Vector3(Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el));
    return d.applyAxisAngle(new THREE.Vector3(0, 1, 0), SKY_ROT).normalize();
  })();
  const sun = new THREE.DirectionalLight(0xfff0db, 3.2);
  sun.position.copy(sunDir).multiplyScalar(60);
  sun.castShadow = true;
  sun.shadow.mapSize.set(isMobile ? 2048 : 4096, isMobile ? 2048 : 4096);
  const sc = sun.shadow.camera; sc.left = -24; sc.right = 24; sc.top = 24; sc.bottom = -24; sc.near = 10; sc.far = 130;
  sun.shadow.bias = -0.0003; sun.shadow.normalBias = 0.025; sun.shadow.radius = 4; sun.shadow.blurSamples = 12;
  scene.add(sun, sun.target);

  const R = mulberry(2026);
  const T = { value: 0 };
  const U = {};
  ['wall', 'tiles', 'pavers', 'fence', 'lawn', 'hedge', 'trees', 'shrubs', 'grasses', 'tuft', 'still', 'shed'].forEach((k) => (U[k] = { uProg: { value: 0 }, uTime: T, uTrim: { value: 0 } }));
  U.tuft.uProg.value = 1; U.still.uProg.value = 1;

  // ---------- ground ----------
  // lush meadow + lawn base: procedural fine-grain greens (the photo lawn was autumn-dry)
  const canvasNoise = (size, base, cols, count, r0, r1, repeat) => {
    const c = document.createElement('canvas'); c.width = c.height = size;
    const g = c.getContext('2d'); g.fillStyle = base; g.fillRect(0, 0, size, size);
    const amax = size > 600 ? 0.12 : 0.3;
    for (let i = 0; i < count; i++) { g.globalAlpha = 0.04 + R() * amax; g.fillStyle = cols[(R() * cols.length) | 0]; const r = r0 + R() * (r1 - r0); g.beginPath(); g.ellipse(R() * size, R() * size, r, r * (0.4 + R() * 0.6), R() * 3, 0, Math.PI * 2); g.fill(); }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat, repeat); t.anisotropy = maxAniso; return t;
  };
  const meadowTex = canvasNoise(1024, '#5a7639', ['#4c6630', '#668243', '#738a4a', '#435c2c', '#7d8f52', '#5f7a3c'], 26000, 3, 22, 45);
  const lawnTex = canvasNoise(512, '#43701f', ['#3a641a', '#4f7e29', '#588a31', '#36591a'], 14000, 0.6, 2.2, 10);

  const soilBase = new THREE.Color(0x9c8b7c), soilMulch = new THREE.Color(0x76614f);
  // UVs of the plot are in metres (ShapeGeometry), one soil tile ≈ 2.9 m
  const soilMat = pbr(soil, [1 / 2.9, 1 / 2.9], { color: soilBase.clone() });
  // sewer trench outline (world x,z): house → under terrace → along the driveway → street
  const TRENCH = [[-1.45, -10.15], [-0.55, -10.15], [-0.55, -6.35], [6.85, -6.35], [6.85, 12.7], [5.95, 12.7], [5.95, -5.45], [-1.45, -5.45]];
  const toShape = (pts) => new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, -z)));
  const plotShape = toShape([[-11, -12.6], [9.7, -12.6], [9.7, 12.8], [-11, 12.8]]);
  plotShape.holes.push(new THREE.Path(TRENCH.map(([x, z]) => new THREE.Vector2(x, -z))));
  const plot = new THREE.Mesh(new THREE.ShapeGeometry(plotShape), soilMat);
  plot.rotation.x = -Math.PI / 2; plot.receiveShadow = true;
  // meadow around the plot, with the same trench opening (UVs in metres)
  meadowTex.repeat.set(0.1, 0.1);
  const fieldShape = toShape([[-700, -700], [700, -700], [700, 700], [-700, 700]]);
  fieldShape.holes.push(new THREE.Path(TRENCH.map(([x, z]) => new THREE.Vector2(x, -z))));
  const field = new THREE.Mesh(new THREE.ShapeGeometry(fieldShape), new THREE.MeshStandardMaterial({ map: meadowTex, roughness: 0.95 }));
  field.rotation.x = -Math.PI / 2; field.position.y = -0.03; field.receiveShadow = true;
  scene.add(field);
  scene.add(plot);

  const mounds = [];
  const moundGeo = new THREE.IcosahedronGeometry(1, 4);
  {
    const p = moundGeo.attributes.position;
    for (let i = 0; i < p.count; i++) { _p.fromBufferAttribute(p, i); const n = 1 + (Math.sin(_p.x * 4.1) * Math.cos(_p.z * 3.3) + Math.sin(_p.y * 5.7)) * 0.07; p.setXYZ(i, _p.x * n, Math.max(_p.y, -0.1) * n, _p.z * n); }
    moundGeo.computeVertexNormals();
  }
  const moundMat = pbr(soil, [2, 2], { color: 0xd9cbbd });
  [[-6, -2, 1.6], [1, 6, 1.3], [-7.5, 7, 1.1], [6.5, -6, 1.8], [2.5, -8, 1.2], [-1, -6.5, 1.0], [6.8, 6, 1.4]].forEach(([x, z, s]) => {
    const m = new THREE.Mesh(moundGeo, moundMat);
    m.position.set(x, -0.15, z); m.scale.set(s * 1.3, s * 0.42, s); m.rotation.y = R() * 6;
    m.castShadow = m.receiveShadow = true; m.userData.base = m.scale.clone();
    scene.add(m); mounds.push(m);
  });

  // ---------- house: modern, light render, anthracite joinery ----------
  const renderNor = concrete.n.clone(); renderNor.needsUpdate = true;
  const renderMat = new THREE.MeshStandardMaterial({ color: 0xeeece6, roughness: 0.93, normalMap: renderNor, normalScale: new THREE.Vector2(0.18, 0.18) });
  const plinthMat = new THREE.MeshStandardMaterial({ color: 0x3d4145, roughness: 0.8, normalMap: renderNor, normalScale: new THREE.Vector2(0.4, 0.4) });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x2a2e31, roughness: 0.38, metalness: 0.55 });
  const alu = new THREE.MeshStandardMaterial({ color: 0x3a3f43, roughness: 0.3, metalness: 0.8 });
  const glassMat = new THREE.MeshPhysicalMaterial({ color: 0x1a2328, roughness: 0.02, metalness: 0.1, envMapIntensity: 2.0, clearcoat: 1 });
  const rBox = (w, h, d, size = 1.6) => worldUV(new THREE.BoxGeometry(w, h, d), size);
  function block(cx, cz, w, d, h, { plinth = true } = {}) {
    const body = new THREE.Mesh(rBox(w, h, d), renderMat); body.position.set(cx, h / 2, cz); body.castShadow = body.receiveShadow = true; scene.add(body);
    if (plinth) { const pl = new THREE.Mesh(rBox(w + 0.04, 0.42, d + 0.04), plinthMat); pl.position.set(cx, 0.21, cz); pl.receiveShadow = true; scene.add(pl); }
    const cap = new THREE.Mesh(new THREE.BoxGeometry(w + 0.12, 0.16, d + 0.12), alu); cap.position.set(cx, h + 0.08, cz); cap.castShadow = true; scene.add(cap);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(w - 0.2, 0.05, d - 0.2), darkMat); roof.position.set(cx, h + 0.1, cz); scene.add(roof);
  }
  // window in the garden facade: reveal, frame, glass, sill
  function facadeWindow(x, y, w, h, face, { panels = 2 } = {}) {
    const rv = 0.16, t = 0.12;
    [[x, y + h / 2 + t / 2, w + t * 2, t], [x, y - h / 2 - t / 2, w + t * 2, t]].forEach(([px, py, pw, ph]) => { const m = new THREE.Mesh(rBox(pw, ph, rv), renderMat); m.position.set(px, py, face + rv / 2); m.castShadow = true; scene.add(m); });
    [x - w / 2 - t / 2, x + w / 2 + t / 2].forEach((px) => { const m = new THREE.Mesh(rBox(t, h, rv), renderMat); m.position.set(px, y, face + rv / 2); m.castShadow = true; scene.add(m); });
    const f = 0.07;
    const frame = (fw, fh, fx, fy) => { const m = new THREE.Mesh(new THREE.BoxGeometry(fw, fh, 0.08), darkMat); m.position.set(fx, fy, face + 0.06); scene.add(m); };
    frame(w, f, x, y + h / 2 - f / 2); frame(w, f, x, y - h / 2 + f / 2); frame(f, h, x - w / 2 + f / 2, y); frame(f, h, x + w / 2 - f / 2, y);
    for (let i = 1; i < panels; i++) frame(f, h, x - w / 2 + (w / panels) * i, y);
    const gl = new THREE.Mesh(new THREE.PlaneGeometry(w - f, h - f), glassMat); gl.position.set(x, y, face + 0.05); scene.add(gl);
    const sill = new THREE.Mesh(new THREE.BoxGeometry(w + 0.3, 0.04, 0.26), alu); sill.position.set(x, y - h / 2 - 0.02, face + 0.2); sill.castShadow = true; scene.add(sill);
  }
  {
    block(-5, -13.2, 14, 6, 6.4);
    const face = -10.2;
    facadeWindow(-6.2, 1.62, 4.8, 2.4, face, { panels: 3 });
    facadeWindow(-0.6, 1.62, 1.6, 2.4, face, { panels: 1 });
    facadeWindow(-4.6, 4.8, 3.8, 1.6, face, { panels: 2 });
    facadeWindow(-10.4, 4.8, 1.2, 1.6, face, { panels: 1 });
    facadeWindow(1.2, 4.8, 1.2, 1.6, face, { panels: 1 });
    block(6.4, -14.3, 4.4, 4, 3.1);
    const gd = new THREE.Mesh(new THREE.BoxGeometry(3.2, 2.5, 0.06), darkMat); gd.position.set(6.4, 1.25, -12.28); scene.add(gd);
    for (let i = 1; i < 5; i++) { const rib = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.025, 0.02), alu); rib.position.set(6.4, i * 0.5, -12.24); scene.add(rib); }
  }

  // ---------- foliage helpers: leaves only on the outer hull of a solid crown ----------
  const leafTex = leafTexture();
  const leafMat = () => new THREE.MeshStandardMaterial({ map: leafTex, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.6, color: 0xffffff });
  const leafGeo = new THREE.PlaneGeometry(1, 1);
  const coreMat = new THREE.MeshStandardMaterial({ color: 0x1b3313, roughness: 1 });
  const barkMat = pbr(bark, [1, 2]);
  const leafDensity = isMobile ? 0.5 : 1;

  function crownLeaves(cx, cy, cz, Rr, lobes, n, delay, { size = 0.12, hue = 0.25, light = 0.2, cores, squash = 1.15 } = {}) {
    const L = [[cx, cy, cz, Rr * 0.78]];
    for (let i = 1; i < lobes; i++) {
      const a = (i / (lobes - 1)) * Math.PI * 2 + R() * 0.6, e = (R() - 0.35) * 0.8;
      const d = Rr * (0.32 + R() * 0.12);
      L.push([cx + Math.cos(a) * Math.cos(e) * d, cy + Math.sin(e) * d * squash, cz + Math.sin(a) * Math.cos(e) * d, Rr * (0.55 + R() * 0.15)]);
    }
    if (cores) L.forEach(([x, y, z, r]) => cores.push({ x, y, z, r, delay, squash }));
    const inside = (px, py, pz, skip) => L.some(([x, y, z, r], k) => k !== skip && Math.hypot(px - x, (py - y) / squash, pz - z) < r * 0.9);
    const out = { ms: [], ds: [], ce: [], cs: [] };
    let guard = 0;
    while (out.ms.length < n && guard++ < n * 6) {
      const k = (R() * L.length) | 0; const [x, y, z, r] = L[k];
      const v = new THREE.Vector3(R() - 0.5, R() - 0.5, R() - 0.5).normalize();
      const rr = r * (0.94 + R() * 0.1);
      const px = x + v.x * rr, py = y + v.y * rr * squash, pz = z + v.z * rr;
      if (inside(px, py, pz, k)) continue;
      const sz = size * (0.75 + R() * 0.55);
      out.ms.push(mat(px, py, pz, R() * 6.28, R() * 6.28, R() * 6.28, sz, sz * 1.25, 1));
      out.ds.push(delay + R() * 0.08);
      out.ce.push(cx, cy, cz);
      const top = clamp01(v.y * 0.5 + 0.5);
      out.cs.push(new THREE.Color().setHSL(hue + R() * 0.035, 0.5 + R() * 0.16, light * (0.72 + top * 0.6) + R() * 0.05));
    }
    return out;
  }
  function addLeafMesh(parts, key, { wind = 0.04, span = 0.35, cast = true } = {}) {
    const all = { ms: [], ds: [], ce: [], cs: [] };
    parts.forEach((p) => { all.ms.push(...p.ms); all.ds.push(...p.ds); all.ce.push(...p.ce); all.cs.push(...p.cs); });
    const o = { mode: 'none', uniforms: U[key], span, center: true, wind };
    const m = instanced(leafGeo, patchReveal(leafMat(), o), all.ms, { delays: all.ds, centers: all.ce, colors: all.cs, cast, depth: cast ? depthFor(o, { map: leafTex, alphaTest: 0.5 }) : undefined });
    scene.add(m);
    return m;
  }

  // background: Pajottenland field edges lined with trees and shrub masses (irregular, not a grid)
  {
    const parts = [], trunkMs = [], coreList = [];
    const lines = [
      [[-150, -52], [150, -46]], [[-150, -95], [150, -105]],
      [[-58, -52], [-64, 90]], [[64, -46], [70, 90]],
      [[-150, 40], [-64, 44]], [[70, 30], [160, 26]],
    ];
    const dens = isMobile ? 45 : 85;
    lines.forEach(([a, b]) => {
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      let t = R() * 6;
      while (t < len) {
        const f = t / len;
        const x = lerp(a[0], b[0], f) + (R() - 0.5) * 5, z = lerp(a[1], b[1], f) + (R() - 0.5) * 5;
        if (R() < 0.62) {
          const r = 2.6 + R() * 2.4, cy = 1.9 + r * 1.05;
          trunkMs.push(mat(x, 0, z, 0, 0, 0, 1.4 + r * 0.35, cy, 1.4 + r * 0.35));
          parts.push(crownLeaves(x, cy, z, r, 6, Math.round(dens * r * r), 0, { size: 0.5, hue: 0.22 + R() * 0.05, light: 0.15 + R() * 0.06, cores: coreList, squash: 1.2 }));
        } else {
          const r = 1.3 + R() * 1.1;
          parts.push(crownLeaves(x, r * 0.75, z, r, 4, Math.round(dens * r * r), 0, { size: 0.42, hue: 0.23 + R() * 0.04, light: 0.16 + R() * 0.05, cores: coreList, squash: 0.85 }));
        }
        t += 6 + R() * 9;
      }
    });
    addLeafMesh(parts, 'still', { wind: 0.05, cast: false });
    const tg = new THREE.CylinderGeometry(0.1, 0.16, 1, 7); tg.translate(0, 0.5, 0);
    scene.add(instanced(tg, barkMat, trunkMs));
    const cg = new THREE.IcosahedronGeometry(1, 1);
    scene.add(instanced(cg, coreMat, coreList.map((c) => mat(c.x, c.y, c.z, 0, 0, 0, c.r * 0.92, c.r * 0.92 * c.squash, c.r * 0.92)), { receive: false }));
  }

  // ---------- 1. grondwerk + keerwanden ----------
  const platform = new THREE.Mesh(new THREE.BoxGeometry(10, 0.4, 5.25), pbr(soil, [3, 2], { color: 0xd9cbbd }));
  platform.geometry.translate(0, 0.2, 0);
  platform.position.set(-5, 0, -7.375); platform.receiveShadow = true; platform.scale.y = 0.0001;
  scene.add(platform);

  const concreteMat = (color = 0xffffff) => new THREE.MeshStandardMaterial({ map: concrete.d, normalMap: concrete.n, aoMap: concrete.a, roughnessMap: concrete.a, color });
  {
    const geo = worldUV(new THREE.BoxGeometry(0.98, 0.56, 0.16), 2.2); geo.translate(0, 0.28, 0);
    const ms = [], ds = [];
    for (let i = 0; i < 10; i++) { ms.push(mat(-9.5 + i, 0, -4.7)); ds.push(i / 10 * 0.6); }
    for (let i = 0; i < 5; i++) { ms.push(mat(0.08, 0, -5.25 - i, 0, Math.PI / 2, 0)); ds.push(0.6 + i / 5 * 0.25); }
    const o = { mode: 'rise', uniforms: U.wall, span: 0.18 };
    scene.add(instanced(geo, patchReveal(concreteMat(0xd8d4cc), o), ms, { delays: ds, cast: true, depth: depthFor(o) }));
  }

  // riolering: echte sleuf in de grond — uitgraven, zandbed, PVC-buizen, putten, aanvullen
  const sewerSegs = [];
  const chambers = [];
  const heaps = [];
  const DEPTH = 0.62;
  const trenchShape = toShape(TRENCH);
  // backfill surface: same soil, same UV space as the plot → seamless when the trench is closed
  const fill = new THREE.Mesh(new THREE.ShapeGeometry(trenchShape), soilMat);
  fill.rotation.x = -Math.PI / 2; fill.receiveShadow = true; scene.add(fill);
  {
    const sandMat = new THREE.MeshStandardMaterial({ map: soil.d, normalMap: soil.n, color: 0xe8d2a6, roughness: 1 });
    const bed = new THREE.Mesh(new THREE.ShapeGeometry(trenchShape), sandMat);
    bed.rotation.x = -Math.PI / 2; bed.position.y = -DEPTH + 0.1; bed.receiveShadow = true; scene.add(bed);
    // excavated walls with layered soil
    const wallTex = soil.d.clone(); wallTex.needsUpdate = true;
    const wallMat = new THREE.MeshStandardMaterial({ map: wallTex, normalMap: soil.n, color: 0x8a7462, roughness: 1, side: THREE.DoubleSide });
    for (let i = 0; i < TRENCH.length; i++) {
      const [ax, az] = TRENCH[i], [bx, bz] = TRENCH[(i + 1) % TRENCH.length];
      const len = Math.hypot(bx - ax, bz - az);
      const g = new THREE.PlaneGeometry(len, DEPTH);
      const uv = g.attributes.uv; for (let k = 0; k < uv.count; k++) uv.setXY(k, uv.getX(k) * len / 2.9, uv.getY(k) * DEPTH / 2.9);
      const w = new THREE.Mesh(g, wallMat);
      w.position.set((ax + bx) / 2, -DEPTH / 2, (az + bz) / 2); w.rotation.y = -Math.atan2(bz - az, bx - ax); w.receiveShadow = true;
      scene.add(w);
    }
    // PVC (KOMO, oranjebruin) op het zandbed, met moffen
    const route = [[-1.0, -10.15], [-1.0, -5.9], [6.4, -5.9], [6.4, 12.7]];
    const pvc = new THREE.MeshStandardMaterial({ color: 0xa4552a, roughness: 0.42 });
    const pipeY = -DEPTH + 0.1 + 0.08;
    let total = 0;
    for (let i = 1; i < route.length; i++) total += Math.hypot(route[i][0] - route[i - 1][0], route[i][1] - route[i - 1][1]);
    let acc = 0;
    for (let i = 1; i < route.length; i++) {
      const [ax, az] = route[i - 1], [bx, bz] = route[i];
      const len = Math.hypot(bx - ax, bz - az);
      const seg = new THREE.Group(); seg.position.set(ax, pipeY, az); seg.rotation.y = Math.atan2(bx - ax, bz - az);
      const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, len, 24), pvc); pipe.rotation.x = Math.PI / 2; pipe.position.z = len / 2; pipe.castShadow = pipe.receiveShadow = true; seg.add(pipe);
      for (let d = 2.5; d < len - 0.5; d += 3) { const sock = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.095, 0.16, 24), pvc); sock.rotation.x = Math.PI / 2; sock.position.z = d; seg.add(sock); }
      seg.scale.z = 0.0001; seg.visible = false; scene.add(seg);
      sewerSegs.push({ seg, from: acc / total, to: (acc + len) / total });
      acc += len;
    }
    // inspectieputten: betonnen ring in de sleuf + gietijzeren deksel op maaiveld
    const ringMat = concreteMat(0xcfcbc3);
    const lidMat = new THREE.MeshStandardMaterial({ color: 0x2c2f31, roughness: 0.55, metalness: 0.6 });
    [[-1.0, -5.9, false], [6.4, -5.9, true], [6.4, 4.0, true]].forEach(([x, z, onDrive]) => {
      const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.4, DEPTH, 28), ringMat); ring.position.set(x, -DEPTH / 2, z); ring.castShadow = ring.receiveShadow = true; scene.add(ring);
      const lid = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.03, 0.6), lidMat); lid.position.set(x, 0.015, z); lid.receiveShadow = true; scene.add(lid);
      chambers.push({ ring, lid, onDrive });
    });
    // uitgegraven grond in hopen naast de sleuf
    [[7.65, 3.4, 0.75, 0.5, 6.8], [2.8, -4.95, 3.2, 0.42, 0.6], [-2.35, -8.0, 0.6, 0.4, 1.8]].forEach(([x, z, sx, sy, sz]) => {
      const h = new THREE.Mesh(moundGeo, moundMat);
      h.position.set(x, -0.05, z); h.userData.base = new THREE.Vector3(sx, sy, sz); h.scale.set(0.0001, 0.0001, 0.0001);
      h.castShadow = h.receiveShadow = true; scene.add(h); heaps.push(h);
    });
  }

  // ---------- 2. terras + oprit ----------
  {
    const geo = worldUV(new RoundedBoxGeometry(0.985, 0.03, 0.985, 2, 0.005), 1.6);
    const m = concreteMat(0xffffff); m.roughnessMap = null; m.roughness = 0.32; m.normalScale = new THREE.Vector2(0.35, 0.35);
    const ms = [], ds = [], cs = [];
    for (let ix = 0; ix < 10; ix++) for (let iz = 0; iz < 5; iz++) {
      ms.push(mat(-9.5 + ix, 0.415, -9.5 + iz, 0, (R() > 0.5 ? Math.PI : 0), 0));
      ds.push(clamp01((ix / 10) * 0.6 + (iz / 5) * 0.4) * 0.62 + R() * 0.03);
      cs.push(new THREE.Color().setHSL(0.09, 0.16 + R() * 0.03, 0.74 + R() * 0.03));
    }
    scene.add(instanced(geo, patchReveal(m, { mode: 'drop', uniforms: U.tiles, span: 0.3, drop: 2.2 }), ms, { delays: ds, colors: cs }));

    const bg = worldUV(new THREE.BoxGeometry(0.99, 0.05, 0.22), 1); bg.translate(0, 0.025, 0);
    const bm = concreteMat(0x4a5056); bm.roughnessMap = null; bm.roughness = 0.5;
    const bms = [], bds = [];
    for (let i = 0; i < 10; i++) { bms.push(mat(-9.5 + i, 0.4, -4.86)); bds.push(0.62 + i / 10 * 0.3); }
    scene.add(instanced(bg, patchReveal(bm, { mode: 'drop', uniforms: U.tiles, span: 0.15, drop: 1.4 }), bms, { delays: bds }));

    U.tiles.steps = [];
    [[0.27, 0.42], [0.13, 0.84]].forEach(([h, x]) => {
      const st = new THREE.Mesh(worldUV(new THREE.BoxGeometry(0.42, h, 1.6), 1), bm.clone());
      st.geometry.translate(0, h / 2, 0); st.position.set(x - 0.24, 0, -7.2); st.castShadow = st.receiveShadow = true; st.scale.y = 0.0001;
      scene.add(st); U.tiles.steps.push(st);
    });

    const pg = worldUV(new RoundedBoxGeometry(0.39, 0.08, 0.19, 2, 0.014), 1.2);
    const pm = concreteMat(0xffffff);
    const pms = [], pds = [], pcs = [];
    const addPaver = (x, z, d) => { pms.push(mat(x, 0.04, z, 0, R() > 0.5 ? Math.PI : 0, 0)); pds.push(d); pcs.push(new THREE.Color().setHSL(0.6, 0.03, 0.46 + R() * 0.12)); };
    for (let row = 0, z = -12; z < 12.6; z += 0.2, row++) {
      for (let x = 4.2 + (row % 2) * 0.2; x + 0.2 <= 8.62; x += 0.4) addPaver(x + 0.2, z + 0.1, ((z + 12) / 24.6) * 0.72 + R() * 0.035);
    }
    for (let row = 0, z = -8; z < -6.4; z += 0.2, row++) {
      for (let x = 0.85 + (row % 2) * 0.2; x + 0.2 <= 4.22; x += 0.4) addPaver(x + 0.2, z + 0.1, 0.15 + ((4.2 - x) / 3.4) * 0.15 + R() * 0.03);
    }
    scene.add(instanced(pg, patchReveal(pm, { mode: 'drop', uniforms: U.pavers, span: 0.22, drop: 1.6 }), pms, { delays: pds, colors: pcs }));

    const kg = worldUV(new THREE.BoxGeometry(0.1, 0.16, 0.99), 1); kg.translate(0, 0.08, 0);
    const kms = [], kds = [];
    for (let i = 0; i < 25; i++) { const z = -11.5 + i; kms.push(mat(4.12, 0, z), mat(8.68, 0, z)); kds.push(i / 25 * 0.75, i / 25 * 0.75); }
    const ko = { mode: 'rise', uniforms: U.pavers, span: 0.12 };
    scene.add(instanced(kg, patchReveal(concreteMat(0x6a6f74), ko), kms, { delays: kds, cast: true, depth: depthFor(ko) }));
  }

  // ---------- 3. afsluitingen (3D-panelen) + schuifpoort ----------
  const anthracite = new THREE.MeshStandardMaterial({ color: 0x262a2d, roughness: 0.38, metalness: 0.65 });
  {
    const wire = wireTexture();
    const lines = [[[-11, -10], [-11, 12.8]], [[-11, 12.8], [3.9, 12.8]], [[9.7, 12.8], [9.7, -10]]];
    const postG = new THREE.BoxGeometry(0.06, 1.62, 0.06); postG.translate(0, 0.81, 0);
    const panelG = new THREE.PlaneGeometry(1, 1.5); panelG.translate(0, 0.8, 0);
    const posts = [], pd = [], panels = [], pnd = [];
    let total = 0; lines.forEach(([a, b]) => (total += Math.hypot(b[0] - a[0], b[1] - a[1])));
    let acc = 0;
    lines.forEach(([a, b]) => {
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const n = Math.ceil(len / 2.5);
      const ang = Math.atan2(b[0] - a[0], b[1] - a[1]) - Math.PI / 2;
      for (let i = 0; i <= n; i++) {
        const t = i / n;
        posts.push(mat(lerp(a[0], b[0], t), 0, lerp(a[1], b[1], t))); pd.push(((acc + len * t) / total) * 0.7);
        if (i < n) {
          const t2 = (i + 0.5) / n;
          panels.push(mat(lerp(a[0], b[0], t2), 0, lerp(a[1], b[1], t2), 0, ang, 0, len / n - 0.07, 1, 1));
          pnd.push(((acc + len * t2) / total) * 0.7 + 0.03);
        }
      }
      acc += len;
    });
    const po = { mode: 'rise', uniforms: U.fence, span: 0.12 };
    scene.add(instanced(postG, patchReveal(anthracite.clone(), po), posts, { delays: pd, cast: true, depth: depthFor(po) }));
    const wireMat = new THREE.MeshStandardMaterial({ map: wire, alphaTest: 0.35, side: THREE.DoubleSide, roughness: 0.4, metalness: 0.6 });
    const wo = { mode: 'rise', uniforms: U.fence, span: 0.14 };
    scene.add(instanced(panelG, patchReveal(wireMat, wo), panels, { delays: pnd, cast: true, depth: depthFor(wo, { map: wire, alphaTest: 0.35, side: THREE.DoubleSide }) }));
  }
  const gate = new THREE.Group();
  {
    const n = 52, w = 5.7;
    const slats = new THREE.InstancedMesh(new THREE.BoxGeometry(0.06, 1.5, 0.05), anthracite, n);
    for (let i = 0; i < n; i++) slats.setMatrixAt(i, mat(-w / 2 + (i + 0.5) * (w / n), 0.9, 0));
    slats.castShadow = true; gate.add(slats);
    const rail = new THREE.Mesh(new THREE.BoxGeometry(w, 0.08, 0.08), anthracite); rail.position.y = 0.14; gate.add(rail);
    const rail2 = rail.clone(); rail2.position.y = 1.66; gate.add(rail2);
    gate.position.set(6.8, 0, 12.85); gate.visible = false;
  }
  scene.add(gate);

  // ---------- 4. gazon ----------
  const B_POS = new THREE.Vector3(-3.2, 0, 2.4);
  const lawnMat = new THREE.MeshStandardMaterial({ map: lawnTex, roughness: 0.95, transparent: true, opacity: 0, depthWrite: false });
  const lawn = new THREE.Mesh(new THREE.PlaneGeometry(12.8, 15.2), lawnMat);
  lawn.rotation.x = -Math.PI / 2; lawn.position.set(-3, 0.012, 4.15); lawn.receiveShadow = true;
  scene.add(lawn);
  const strip = new THREE.Mesh(new THREE.PlaneGeometry(0.95, 25.2), lawnMat);
  strip.rotation.x = -Math.PI / 2; strip.position.set(9.22, 0.012, 0.2); strip.receiveShadow = true;
  scene.add(strip);

  const bladeGeo = (() => {
    const g = new THREE.PlaneGeometry(1, 1, 1, 5); g.translate(0, 0.5, 0);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) { const y = p.getY(i); p.setX(i, p.getX(i) * (1 - Math.pow(y, 1.4) * 0.95)); p.setZ(i, y * y * 0.28); }
    g.computeVertexNormals();
    const nrm = g.attributes.normal; for (let i = 0; i < nrm.count; i++) nrm.setXYZ(i, 0, 0.9, 0.42);
    return g;
  })();
  const grassMat = () => new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.78, side: THREE.DoubleSide });
  {
    const N = isMobile ? 37000 : 140000;
    const ms = [], ds = [], cs = [];
    for (let i = 0; i < N; i++) {
      const x = -9.35 + R() * 12.7, z = -3.45 + R() * 15.15;
      if (x < -6.4 && z > 7.35 && z < 10.85) continue;
      if (Math.hypot(x - 2.3, z + 1.9) < 0.18) continue;
      if (Math.abs(x - B_POS.x) < 0.95 && Math.abs(z - B_POS.z) < 0.35) continue;
      const h = 0.06 + R() * 0.07;
      ms.push(mat(x, 0, z, (R() - 0.5) * 0.5, R() * Math.PI, (R() - 0.5) * 0.5, 0.009 + R() * 0.007, h, h));
      ds.push(clamp01(Math.hypot(x - B_POS.x, z - B_POS.z) / 11) * 0.7 + R() * 0.06);
      cs.push(new THREE.Color().setHSL(0.23 + R() * 0.05, 0.5 + R() * 0.2, 0.18 + R() * 0.1));
    }
    scene.add(instanced(bladeGeo, patchReveal(grassMat(), { mode: 'blade', uniforms: U.lawn, span: 0.25, wind: 0.035, gradient: true }), ms, { delays: ds, colors: cs }));
  }

  // ---------- glTF vegetation → instanced meshes ----------
  // normalise each model to 1 m height, base on the ground, centred
  function modelParts(gltfRes, { alpha = 0.5, tint = null } = {}) {
    const parts = [];
    gltfRes.scene.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(gltfRes.scene);
    const size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
    const norm = new THREE.Matrix4().makeScale(1 / size.y, 1 / size.y, 1 / size.y).multiply(new THREE.Matrix4().makeTranslation(-c.x, -box.min.y, -c.z));
    gltfRes.scene.traverse((o) => {
      if (!o.isMesh) return;
      const g = o.geometry.clone().applyMatrix4(o.matrixWorld).applyMatrix4(norm);
      const m = o.material.clone();
      m.transparent = false; m.alphaTest = alpha; m.side = THREE.DoubleSide; m.depthWrite = true;
      if (tint) m.color = new THREE.Color(tint);
      parts.push({ g, m });
    });
    return parts;
  }
  function addModelInstances(parts, list, key, { mode = 'grow', span = 0.3, wind = 0.03, cast = true } = {}) {
    const ms = list.map((it) => mat(it.x, it.y || 0, it.z, 0, it.ry, 0, it.s, it.s * (it.sy || 1), it.s));
    const ds = list.map((it) => it.delay || 0);
    parts.forEach(({ g, m }) => {
      const o = { mode, uniforms: U[key], span, wind };
      scene.add(instanced(g, patchReveal(m.clone(), o), ms, { delays: ds, cast, depth: cast ? depthFor(o, { map: m.map, alphaTest: m.alphaTest }) : undefined }));
    });
  }
  const shrubParts = modelParts(shrubA);
  const smallShrubParts = modelParts(shrubB);
  const coverParts = modelParts(shrubC);
  const clumpParts = modelParts(grassClump, { alpha: 0.4, tint: 0xa9d07c });

  // ---------- the B sculpture + its tuft (always there, like the logo) ----------
  {
    const geo = new THREE.ExtrudeGeometry(bShape(), { depth: 0.9, bevelEnabled: true, bevelThickness: 0.12, bevelSize: 0.17, bevelSegments: 5, curveSegments: 32 });
    geo.center(); geo.computeBoundingBox();
    const green = new THREE.MeshPhysicalMaterial({ color: 0x4a8c55, roughness: 0.48, clearcoat: 0.35, clearcoatRoughness: 0.3, envMapIntensity: 1.1 });
    const ink = new THREE.MeshStandardMaterial({ color: 0x0f130f, roughness: 0.32, metalness: 0.15 });
    const b = new THREE.Mesh(geo, [green, ink]);
    const s = 0.31; b.scale.setScalar(s);
    b.position.y = (geo.boundingBox.max.y - geo.boundingBox.min.y) * s * 0.5 - 0.06;
    b.castShadow = b.receiveShadow = true;
    const grp = new THREE.Group(); grp.add(b); grp.position.copy(B_POS); grp.rotation.y = 0.22; scene.add(grp);
  }
  {
    const list = [];
    const N = isMobile ? 120 : 260;
    for (let i = 0; i < N; i++) {
      const a = R() * Math.PI * 2, rr = Math.sqrt(R());
      const lx = Math.cos(a) * rr * 1.3, lz = Math.sin(a) * rr * 0.6 + 0.28;
      if (lz < -0.18 && Math.abs(lx) < 0.9) continue;
      const centre = 1 - Math.min(1, Math.hypot(lx / 1.3, (lz - 0.28) / 0.6));
      const v = new THREE.Vector3(lx, 0, lz).applyAxisAngle(new THREE.Vector3(0, 1, 0), 0.22).add(B_POS);
      list.push({ x: v.x, z: v.z, s: 0.3 + centre * 0.45 + R() * 0.15, sy: 1 + centre * 0.5, ry: R() * 6.28 });
    }
    addModelInstances(clumpParts, list, 'tuft', { wind: 0.12, cast: true });
    const ms = [], cs = [];
    const NB = isMobile ? 600 : 1600;
    for (let i = 0; i < NB; i++) {
      const a = R() * Math.PI * 2, rr = Math.sqrt(R());
      const lx = Math.cos(a) * rr * 1.3, lz = Math.sin(a) * rr * 0.6 + 0.28;
      if (lz < -0.18 && Math.abs(lx) < 0.9) continue;
      const centre = 1 - Math.min(1, Math.hypot(lx / 1.3, (lz - 0.28) / 0.6));
      const h = 0.2 + centre * 0.55 + R() * 0.2;
      const v = new THREE.Vector3(lx, 0, lz).applyAxisAngle(new THREE.Vector3(0, 1, 0), 0.22).add(B_POS);
      ms.push(mat(v.x, 0, v.z, (R() - 0.5) * 0.35, R() * Math.PI, (R() - 0.5) * 0.6, 0.03 + R() * 0.02, h, h));
      cs.push(new THREE.Color().setHSL(0.21 + R() * 0.06, 0.4 + R() * 0.2, 0.28 + R() * 0.14));
    }
    scene.add(instanced(bladeGeo, patchReveal(grassMat(), { mode: 'blade', uniforms: U.tuft, span: 0.3, wind: 0.12, gradient: true }), ms, { colors: cs }));
  }

  // ---------- 5. aanplantingen (designed layout) ----------
  const hedgeCores = [];
  function hedge({ cx, cz, length, along = 'z', W = 0.8, H = 1.65, n }) {
    const core = new THREE.Mesh(new THREE.BoxGeometry(along === 'z' ? W - 0.14 : length - 0.1, H - 0.1, along === 'z' ? length - 0.1 : W - 0.14), coreMat);
    core.geometry.translate(0, (H - 0.1) / 2, 0); core.position.set(cx, 0, cz); core.scale.y = 0.0001; core.castShadow = true;
    scene.add(core); hedgeCores.push(core);
    // local frame: a = along the hedge, b = across it
    const faces = [
      { area: length * H, n: [0, 0, 1], p: () => [(R() - 0.5) * length, R() * H, W / 2] },
      { area: length * H, n: [0, 0, -1], p: () => [(R() - 0.5) * length, R() * H, -W / 2] },
      { area: length * W, n: [0, 1, 0], p: () => [(R() - 0.5) * length, H, (R() - 0.5) * W] },
      { area: W * H, n: [1, 0, 0], p: () => [length / 2, R() * H, (R() - 0.5) * W] },
      { area: W * H, n: [-1, 0, 0], p: () => [-length / 2, R() * H, (R() - 0.5) * W] },
    ];
    const toWorld = (a, y, b) => (along === 'z' ? [cx + b, y, cz + a] : [cx + a, y, cz + b]);
    const nWorld = (nv) => (along === 'z' ? [nv[2], nv[1], nv[0]] : nv);
    const totalA = faces.reduce((acc, f) => acc + f.area, 0);
    const size = isMobile ? 0.13 : 0.095;
    const ms = [], ds = [], os = [], ce = [], cs = [];
    for (let i = 0; i < n; i++) {
      let pick = R() * totalA, face = faces[0];
      for (const f of faces) { if ((pick -= f.area) <= 0) { face = f; break; } }
      const [a, y, b] = face.p();
      const nw = nWorld(face.n);
      const [x, yy, z] = toWorld(a, y, b);
      const d = (R() - 0.55) * 0.07;
      ms.push(mat(x + nw[0] * d, yy + nw[1] * d, z + nw[2] * d, R() * 6.28, R() * 6.28, R() * 6.28, size * (0.7 + R() * 0.6), size * (0.85 + R() * 0.7), 1));
      const shoot = R() < 0.06 ? 0.1 + R() * 0.1 : R() * R() * 0.08;
      os.push(nw[0] * shoot, nw[1] * shoot, nw[2] * shoot);
      ce.push(x, 0, z);
      ds.push(((along === 'z' ? z - (cz - length / 2) : x - (cx - length / 2)) / length) * 0.5 + R() * 0.08);
      const lit = nw[1] > 0 ? 1.18 : nw[0] + nw[2] > 0 ? 1.05 : 0.85;
      cs.push(new THREE.Color().setHSL(0.25 + R() * 0.04, 0.55 + R() * 0.15, (0.14 + R() * 0.11) * lit));
    }
    const o = { mode: 'none', uniforms: U.hedge, span: 0.45, trim: true, center: true, wind: 0.015 };
    scene.add(instanced(leafGeo, patchReveal(leafMat(), o), ms, { delays: ds, offsets: os, centers: ce, colors: cs, cast: true, depth: depthFor(o, { map: leafTex, alphaTest: 0.5 }) }));
  }
  // side hedge along the left boundary, street hedge behind the front fence
  hedge({ cx: -10.2, cz: 3.75, length: 16.3, along: 'z', n: Math.round(22000 * leafDensity) });
  hedge({ cx: -3.2, cz: 12.2, length: 13.2, along: 'x', n: Math.round(17000 * leafDensity) });

  // one solitary tree in the lawn corner (balances the shed on the other side)
  const trunks = [];
  const cores = [];
  {
    const t = { x: 2.3, z: -1.9, h: 2.5, r: 1.55, delay: 0.15 };
    const grp = new THREE.Group(); grp.position.set(t.x, 0, t.z);
    const tg = new THREE.CylinderGeometry(0.08, 0.14, t.h, 12, 4); tg.translate(0, t.h / 2, 0);
    const tr = new THREE.Mesh(tg, barkMat); tr.castShadow = true; grp.add(tr);
    for (let k = 0; k < 5; k++) {
      const bl = t.r * 0.75;
      const bgm = new THREE.CylinderGeometry(0.025, 0.055, bl, 6); bgm.translate(0, bl / 2, 0);
      const br = new THREE.Mesh(bgm, barkMat); br.position.y = t.h * (0.85 + R() * 0.1);
      br.rotation.set(0.6 + R() * 0.3, (k / 5) * Math.PI * 2 + R() * 0.4, 0, 'YXZ'); br.castShadow = true; grp.add(br);
    }
    grp.scale.y = 0.0001; grp.userData.delay = t.delay; scene.add(grp); trunks.push(grp);
    addLeafMesh([crownLeaves(t.x, t.h + t.r * 0.55, t.z, t.r, 7, Math.round(9000 * leafDensity), t.delay + 0.12, { size: 0.1, cores, light: 0.19 })], 'trees');
    cores.forEach((c) => {
      const m = new THREE.Mesh(new THREE.IcosahedronGeometry(c.r * 0.9, 2), coreMat);
      m.position.set(c.x, c.y, c.z); m.scale.set(0.0001, 0.0001, 0.0001); m.castShadow = true; scene.add(m); c.mesh = m;
    });
  }

  // border in front of the terrace wall: rhythmic shrub / grass / shrub, ground cover in front
  {
    const big = [], small = [], cover = [], grasses = [];
    const bedZ = -4.12;
    [-8.8, -6.4, -4.0, -1.6].forEach((x, i) => big.push({ x, z: bedZ - 0.05, s: 0.95, ry: i * 1.7, delay: 0.05 + i * 0.1 }));
    [-7.6, -5.2, -2.8].forEach((x, i) => grasses.push({ x, z: bedZ, s: 0.85, sy: 1.15, ry: i * 2.1, delay: 0.1 + i * 0.1 }));
    for (let x = -9.4; x <= -0.5; x += 0.6) cover.push({ x, z: -3.72, s: 0.27, ry: x * 3, delay: 0.2 + ((x + 9.4) / 9) * 0.4 });
    for (let z = -3.0; z <= 7.4; z += 0.9) small.push({ x: 3.78, z, s: 0.42, ry: z * 2, delay: 0.25 + ((z + 3) / 10.4) * 0.35 });
    addModelInstances(shrubParts, big, 'shrubs', { span: 0.35, wind: 0.02 });
    addModelInstances(smallShrubParts, small, 'shrubs', { span: 0.3, wind: 0.03 });
    addModelInstances(coverParts, cover, 'shrubs', { span: 0.3, wind: 0.02, cast: false });
    addModelInstances(clumpParts, grasses, 'grasses', { span: 0.35, wind: 0.14 });
  }

  // ---------- 6. tuinhuis: houten blokhut met zadeldak, shingles, deur en ramen ----------
  const shed = new THREE.Group();
  const shedParts = [];
  {
    const grain = (base, dark, light) => {
      const c = document.createElement('canvas'); c.width = 512; c.height = 128;
      const g = c.getContext('2d'); g.fillStyle = base; g.fillRect(0, 0, 512, 128);
      for (let i = 0; i < 60; i++) {
        g.strokeStyle = R() > 0.45 ? dark : light; g.lineWidth = 0.5 + R() * 1.8; const y = R() * 128;
        g.beginPath(); g.moveTo(0, y); for (let x = 0; x <= 512; x += 24) g.lineTo(x, y + Math.sin(x * 0.015 + i) * 3); g.stroke();
      }
      for (let i = 0; i < 5; i++) { g.fillStyle = dark; g.beginPath(); g.ellipse(R() * 512, R() * 128, 4 + R() * 6, 2 + R() * 3, 0, 0, Math.PI * 2); g.fill(); }
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = maxAniso; return t;
    };
    const logTex = grain('#9c6a3f', 'rgba(70,40,18,.4)', 'rgba(200,150,100,.25)');
    const logMat = new THREE.MeshStandardMaterial({ map: logTex, roughness: 0.7 });
    const trimMat = new THREE.MeshStandardMaterial({ map: logTex, color: 0x9a7a62, roughness: 0.65 });
    const shingleTex = (() => {
      const c = document.createElement('canvas'); c.width = c.height = 256;
      const g = c.getContext('2d'); g.fillStyle = '#23272a'; g.fillRect(0, 0, 256, 256);
      const rows = 8, h = 256 / rows, w = 256 / 4;
      for (let r = 0; r < rows; r++) for (let k = -1; k < 5; k++) {
        const x = k * w + (r % 2) * (w / 2), y = r * h;
        const l = 30 + R() * 14; g.fillStyle = `hsl(200, 6%, ${l}%)`;
        g.beginPath(); g.moveTo(x + 2, y); g.lineTo(x + w - 2, y); g.lineTo(x + w - 2, y + h * 0.7); g.lineTo(x + w / 2, y + h - 2); g.lineTo(x + 2, y + h * 0.7); g.closePath(); g.fill();
        g.fillStyle = 'rgba(0,0,0,.35)'; g.fillRect(x + 2, y + h - 4, w - 4, 3);
      }
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = maxAniso; return t;
    })();

    const W = 3.0, D = 2.6, wallH = 2.1, rise = 0.8, logH = 0.12, logT = 0.05, over = 0.11, base = 0.12;
    const door = { x0: -0.44, x1: 0.44, y0: 0, y1: 1.92 };
    const win = { x0: 0.78, x1: 1.3, y0: 0.95, y1: 1.62 };
    const sideWin = { x0: -0.4, x1: 0.4, y0: 1.0, y1: 1.6 };
    const slab = new THREE.Mesh(worldUV(new THREE.BoxGeometry(W + 0.5, base, D + 0.9), 2), concreteMat(0xd6d2ca)); slab.position.set(0, base / 2, 0.15); slab.receiveShadow = true;

    // log walls: front/back carry the gables, sides interlock half a log higher; corners overshoot
    const logs = [], delays = [];
    const rows = Math.ceil((wallH + rise) / logH);
    const pieces = (y, half, openings, place) => {
      let segs = [[-half, half]];
      openings.forEach((o) => { if (y + logH > o.y0 + 0.001 && y < o.y1) segs = segs.flatMap(([a, b]) => { const r = []; if (o.x0 > a) r.push([a, Math.min(b, o.x0)]); if (o.x1 < b) r.push([Math.max(a, o.x1), b]); return r; }); });
      segs.forEach(([a, b]) => { if (b - a > 0.06) place((a + b) / 2, b - a); });
    };
    for (let r = 0; r < rows; r++) {
      const yF = r * logH, yS = r * logH + logH / 2, delay = (r / rows) * 0.8;
      if (yF < wallH) {
        pieces(yF, W / 2 + over, [door, win], (cx, len) => { logs.push(mat(cx, yF + logH / 2, D / 2, 0, 0, 0, len, 1, 1)); delays.push(delay); });
        pieces(yF, W / 2 + over, [], (cx, len) => { logs.push(mat(cx, yF + logH / 2, -D / 2, 0, 0, 0, len, 1, 1)); delays.push(delay); });
      } else {
        const half = (W / 2 + 0.02) * (1 - (yF + logH * 0.5 - wallH) / rise);
        if (half > 0.08) [D / 2, -D / 2].forEach((z) => { logs.push(mat(0, yF + logH / 2, z, 0, 0, 0, half * 2, 1, 1)); delays.push(delay); });
      }
      if (yS + logH <= wallH + 0.001) {
        pieces(yS, D / 2 + over, [sideWin], (cz, len) => { logs.push(mat(W / 2, yS + logH / 2, cz, 0, Math.PI / 2, 0, len, 1, 1)); delays.push(delay); });
        pieces(yS, D / 2 + over, [], (cz, len) => { logs.push(mat(-W / 2, yS + logH / 2, cz, 0, Math.PI / 2, 0, len, 1, 1)); delays.push(delay); });
      }
    }
    const logGeo = new RoundedBoxGeometry(1, logH - 0.008, logT, 2, 0.022);
    const lo = { mode: 'drop', uniforms: U.shed, span: 0.12, drop: 0.9 };
    const logMesh = instanced(logGeo, patchReveal(logMat, lo), logs, { delays, cast: true, depth: depthFor(lo) });
    logMesh.position.y = base;
    const inner = new THREE.Mesh(new THREE.BoxGeometry(W - 0.06, wallH, D - 0.06), new THREE.MeshStandardMaterial({ color: 0x241a12, roughness: 1 }));
    inner.position.y = base + wallH / 2;

    // roof: two shingled planes, ridge cap, gable barge boards, 30 cm overhang
    const roof = new THREE.Group();
    const eave = 0.28, ov = 0.3, a = Math.atan2(rise, W / 2), run = W / 2 + eave, slope = run / Math.cos(a);
    const roofMat = new THREE.MeshStandardMaterial({ map: shingleTex, roughness: 0.85 });
    roofMat.map.repeat.set(slope / 0.7, (D + ov * 2) / 0.7);
    [-1, 1].forEach((sd) => {
      const plate = new THREE.Mesh(new THREE.BoxGeometry(slope, 0.05, D + ov * 2), [trimMat, trimMat, roofMat, trimMat, trimMat, trimMat]);
      plate.position.set(sd * Math.cos(a) * slope / 2, rise + 0.05 - Math.sin(a) * slope / 2, 0);
      plate.rotation.z = -sd * a; plate.castShadow = plate.receiveShadow = true; roof.add(plate);
      [D / 2 + ov, -(D / 2 + ov)].forEach((z) => {
        const barge = new THREE.Mesh(new THREE.BoxGeometry(slope, 0.16, 0.035), trimMat);
        barge.position.set(sd * Math.cos(a) * slope / 2, rise - Math.sin(a) * slope / 2 - 0.02, z); barge.rotation.z = -sd * a; barge.castShadow = true; roof.add(barge);
      });
    });
    const ridge = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.05, D + ov * 2 + 0.04), new THREE.MeshStandardMaterial({ color: 0x1e2224, roughness: 0.8 }));
    ridge.position.y = rise + 0.09; roof.add(ridge);
    roof.position.y = base + wallH;

    // door (half glazed, ledged boards) + windows with glazing bars
    const openings = new THREE.Group(); openings.position.y = base;
    const fz = D / 2 + logT / 2 + 0.005;
    const frameBox = (o, z, ry = 0, sideX) => {
      const g = new THREE.Group(); const t = 0.07;
      const add = (w, h, x, y) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.07), trimMat); m.position.set(x, y, 0); m.castShadow = true; g.add(m); };
      const cx = (o.x0 + o.x1) / 2, w = o.x1 - o.x0;
      add(t, o.y1 - o.y0, o.x0 + t / 2, (o.y0 + o.y1) / 2); add(t, o.y1 - o.y0, o.x1 - t / 2, (o.y0 + o.y1) / 2); add(w + 0.04, t, cx, o.y1 - t / 2 + 0.02);
      if (o.y0 > 0) { add(w + 0.04, t, cx, o.y0 + t / 2); const sill = new THREE.Mesh(new THREE.BoxGeometry(w + 0.16, 0.04, 0.14), trimMat); sill.position.set(cx, o.y0 - 0.01, 0.05); g.add(sill); }
      if (sideX !== undefined) { g.rotation.y = ry; g.position.set(sideX, 0, 0); } else g.position.z = z;
      return g;
    };
    const glazed = (o, z, ry = 0, sideX) => {
      const g = new THREE.Group();
      const cx = (o.x0 + o.x1) / 2, cy = (o.y0 + o.y1) / 2, w = o.x1 - o.x0 - 0.12, h = o.y1 - o.y0 - 0.12;
      const gl = new THREE.Mesh(new THREE.PlaneGeometry(w, h), glassMat); gl.position.set(cx, cy, -0.01); g.add(gl);
      const bar = (bw, bh) => { const m = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, 0.03), trimMat); m.position.set(cx, cy, 0); g.add(m); };
      bar(0.035, h); bar(w, 0.035);
      if (sideX !== undefined) { g.rotation.y = ry; g.position.set(sideX, 0, 0); } else g.position.z = z;
      return g;
    };
    openings.add(frameBox(door, fz), frameBox(win, fz), glazed(win, fz));
    openings.add(frameBox(sideWin, 0, Math.PI / 2, W / 2 + logT / 2 + 0.005), glazed(sideWin, 0, Math.PI / 2, W / 2 + logT / 2 + 0.005));
    // door leaf
    {
      const leaf = new THREE.Group(); leaf.position.set(0, 0, D / 2 + 0.005);
      const lw = door.x1 - door.x0 - 0.14, lh = door.y1 - 0.08;
      for (let i = 0, n = 7; i < n; i++) {
        const bwid = lw / n; const bx = -lw / 2 + bwid * (i + 0.5);
        const lower = new THREE.Mesh(new RoundedBoxGeometry(bwid - 0.006, lh * 0.55, 0.035, 1, 0.004), trimMat); lower.position.set(bx, 0.02 + lh * 0.275, 0); lower.castShadow = true; leaf.add(lower);
      }
      const rail = (y) => { const m = new THREE.Mesh(new THREE.BoxGeometry(lw, 0.09, 0.045), trimMat); m.position.set(0, y, 0.005); leaf.add(m); };
      rail(0.02 + lh * 0.55); rail(lh - 0.02);
      const stile = (x) => { const m = new THREE.Mesh(new THREE.BoxGeometry(0.08, lh * 0.45, 0.045), trimMat); m.position.set(x, 0.02 + lh * 0.775, 0.005); leaf.add(m); };
      stile(-lw / 2 + 0.04); stile(lw / 2 - 0.04);
      const gl = new THREE.Mesh(new THREE.PlaneGeometry(lw - 0.16, lh * 0.4), glassMat); gl.position.set(0, 0.02 + lh * 0.775, -0.005); leaf.add(gl);
      const vb = new THREE.Mesh(new THREE.BoxGeometry(0.03, lh * 0.4, 0.03), trimMat); vb.position.set(0, 0.02 + lh * 0.775, 0.005); leaf.add(vb);
      const black = new THREE.MeshStandardMaterial({ color: 0x151515, roughness: 0.4, metalness: 0.7 });
      const plate = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.2, 0.012), black); plate.position.set(lw / 2 - 0.08, 1.0, 0.03); leaf.add(plate);
      const lever = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.018, 0.018), black); lever.position.set(lw / 2 - 0.12, 1.03, 0.05); leaf.add(lever);
      [0.3, 1.55].forEach((y) => { const hg = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.035, 0.01), black); hg.position.set(-lw / 2 + 0.15, y, 0.03); leaf.add(hg); });
      openings.add(leaf);
    }
    openings.position.y = base;

    shed.add(slab, inner, logMesh, roof, openings);
    shedParts.push({ o: slab, kind: 'scale', at: 0 }, { o: inner, kind: 'rise', at: 0.08 }, { o: roof, kind: 'drop', at: 0.62 }, { o: openings, kind: 'rise', at: 0.76 });
    shed.position.set(-8.05, 0, 9.1); shed.rotation.y = Math.PI / 2;
    shedParts.forEach((p) => { p.base = p.o.position.clone(); });
  }
  scene.add(shed);

  // ---------- camera choreography ----------
  const B_TOP = B_POS.clone().add(new THREE.Vector3(0, 1.2, 0));
  const shots = {
    hero: { pos: B_POS.clone().add(new THREE.Vector3(-2.1, 0.7, 5.8)), target: B_TOP.clone().add(new THREE.Vector3(0.25, 0.45, -0.3)) },
    s0: { pos: new THREE.Vector3(7.6, 4.6, 4.2), target: new THREE.Vector3(-1.4, 0.1, -6.6) },
    s1: { pos: new THREE.Vector3(16, 9.5, 9), target: new THREE.Vector3(1.6, 0, -2.5) },
    s2: { pos: new THREE.Vector3(6.5, 3.6, 25), target: new THREE.Vector3(1.2, 0.7, 10) },
    s3: { pos: new THREE.Vector3(2.2, 1.7, 12.5), target: new THREE.Vector3(-3.4, 0.7, 2.2) },
    s4: { pos: new THREE.Vector3(-5.4, 2.9, 10.8), target: new THREE.Vector3(-9.8, 1.0, 1.5) },
    s5: { pos: new THREE.Vector3(-2.2, 2.1, 5.2), target: new THREE.Vector3(-8.1, 1.1, 9.3) },
    s6: { pos: new THREE.Vector3(-6.6, 1.9, -2.4), target: new THREE.Vector3(-10.2, 0.9, 6.5) },
    final: { pos: new THREE.Vector3(17, 17, 25), target: new THREE.Vector3(-1.6, 0, 0.8) },
  };
  const frameX = { hero: -0.16, stage: 0.17, final: 0.0 };
  // phone (portrait): higher, further back, so the work sits in the upper part above the text card
  const shotsM = {
    hero: shots.hero,
    s0: { pos: new THREE.Vector3(5.2, 4.6, 2.6), target: new THREE.Vector3(1.4, -0.3, -5.8) },
    s1: { pos: new THREE.Vector3(12.5, 9.5, 5.0), target: new THREE.Vector3(4.0, 0, -4.0) },
    s2: { pos: new THREE.Vector3(3.0, 6.5, 22.0), target: new THREE.Vector3(0.0, 0.6, 9.0) },
    s3: { pos: new THREE.Vector3(0.8, 4.8, 13.5), target: new THREE.Vector3(-3.2, 0.3, 3.0) },
    s4: { pos: new THREE.Vector3(-4.6, 4.4, 11.0), target: new THREE.Vector3(-8.8, 0.8, 2.0) },
    s5: { pos: new THREE.Vector3(-2.0, 3.4, 13.5), target: new THREE.Vector3(-8.0, 1.2, 9.1) },
    s6: { pos: new THREE.Vector3(-5.2, 3.4, -3.0), target: new THREE.Vector3(-10.2, 0.8, 5.5) },
    final: { pos: new THREE.Vector3(13, 25, 27), target: new THREE.Vector3(-1.5, 0, 1.0) },
  };
  let portrait = false;
  const shotTable = () => (portrait ? shotsM : shots);

  // where the work is happening right now, per stage (same timing as applyProgress)
  const _f = new THREE.Vector3();
  const ROUTE = [[-1.0, -10.15], [-1.0, -5.9], [6.4, -5.9], [6.4, 12.7]];
  const FENCE = [[-11, -10], [-11, 12.8], [3.9, 12.8], [9.7, 12.8], [9.7, -10]];
  const along = (pts, t) => {
    let total = 0; const seg = [];
    for (let i = 1; i < pts.length; i++) { const l = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); seg.push(l); total += l; }
    let d = clamp01(t) * total;
    for (let i = 0; i < seg.length; i++) {
      if (d <= seg[i] || i === seg.length - 1) { const k = seg[i] ? clamp01(d / seg[i]) : 0; return [lerp(pts[i][0], pts[i + 1][0], k), lerp(pts[i][1], pts[i + 1][1], k)]; }
      d -= seg[i];
    }
    return pts[pts.length - 1];
  };
  function focus(i, g) {
    switch (i) {
      case 0: {
        if (g < 0.36) return _f.set(2.6, -0.2, -6.0);
        if (g < 0.6) { const [x, z] = along(ROUTE, (g - 0.36) / 0.2); return _f.set(lerp(2.6, x, 0.75), -0.3, lerp(-6.0, z, 0.75)); }
        const k = easeInOut(clamp01((g - 0.6) / 0.3)); const [x, z] = along(ROUTE, 1);
        return _f.set(lerp(lerp(2.6, x, 0.75), -4.5, k), lerp(-0.3, 0.3, k), lerp(lerp(-6.0, z, 0.75), -7.4, k));
      }
      case 1: {
        const z = -12 + 24.6 * clamp01((g - 0.11) / 0.72);
        const k = easeInOut(clamp01((g - 0.05) / 0.2));
        return _f.set(lerp(-4.5, 6.4, k), 0.1, lerp(-7.4, z, k));
      }
      case 2: {
        if (g > 0.72) return _f.set(6.8, 0.8, 12.8);
        const [x, z] = along(FENCE, (g - 0.04) / 0.72);
        return _f.set(x, 0.8, z);
      }
      case 3: return _f.set(lerp(-3.2, -3.0, g), 0.2, lerp(2.4, 6.5, easeInOut(g)));
      case 4: {
        if (g < 0.55) return _f.set(-10.2, 0.8, -4.4 + 16.3 * easeInOut(clamp01(g / 0.55)));
        const k = easeInOut(clamp01((g - 0.55) / 0.35));
        return _f.set(lerp(-10.2, -3.0, k), lerp(0.8, 0.7, k), lerp(11.9, -3.2, k));
      }
      case 5: return _f.set(-8.05, 0.5 + 1.5 * easeOut(clamp01(g / 0.7)), 9.1);
      case 6: return _f.set(-10.2, 0.9, -4 + 10 * easeInOut(g));
      default: return null;
    }
  }
  const _d = new THREE.Vector3();
  function followWork(p) {
    if (reducedMotion || !stages.length) return;
    const S = shotTable();
    const wT = portrait ? 1.0 : 0.55, wP = portrait ? 0.85 : 0.4;
    for (let i = 0; i < stages.length; i++) {
      const st = stages[i], len = st.end - st.start;
      const w = clamp01((p - st.start) / (len * 0.22)) * (1 - clamp01((p - (st.end - len * 0.14)) / (len * 0.14)));
      if (w <= 0) continue;
      const f = focus(i, sp(i));
      if (!f) continue;
      _d.subVectors(f, S['s' + i].target).multiplyScalar(easeInOut(w));
      camTarget.addScaledVector(_d, wT);
      camPos.addScaledVector(_d, wP);
    }
  }

  let stages = [];
  let keys = [];
  function buildKeys() {
    if (!stages.length) return;
    const k = [];
    const heroHold = stages[0].start * 0.35;
    k.push({ p: 0, s: 'hero', fx: frameX.hero }, { p: heroHold, s: 'hero', fx: frameX.hero });
    stages.forEach((st, i) => {
      const len = st.end - st.start;
      k.push({ p: st.start + len * 0.16, s: 's' + i, fx: frameX.stage });
      k.push({ p: st.end - len * 0.1, s: 's' + i, fx: frameX.stage });
    });
    k.push({ p: Math.min(1, stages[stages.length - 1].end + 0.04), s: 'final', fx: frameX.final });
    k.push({ p: 1.0001, s: 'final', fx: frameX.final });
    keys = k;
  }
  const camPos = new THREE.Vector3(), camTarget = new THREE.Vector3();
  const curPos = new THREE.Vector3(), curTarget = new THREE.Vector3();
  let camReady = false;
  let frame = 0;
  function cameraAt(p) {
    const shots = shotTable();
    if (!keys.length) { camPos.copy(shots.hero.pos); camTarget.copy(shots.hero.target); frame = frameX.hero; return; }
    let i = 0; while (i < keys.length - 2 && p > keys[i + 1].p) i++;
    const a = keys[i], b = keys[i + 1];
    const t = easeInOut(clamp01((p - a.p) / Math.max(1e-5, b.p - a.p)));
    const A = shots[a.s], Bs = shots[b.s];
    camPos.lerpVectors(A.pos, Bs.pos, t);
    camTarget.lerpVectors(A.target, Bs.target, t);
    if (a.s !== b.s) camPos.y += Math.sin(Math.PI * t) * A.pos.distanceTo(Bs.pos) * 0.12;
    frame = lerp(a.fx, b.fx, t);
    followWork(p);
  }

  // ---------- progress → world ----------
  let progress = 0, dirty = true;
  const sp = (i, a = 0.16, b = 0.9) => {
    if (!stages[i]) return 0;
    const st = stages[i], len = st.end - st.start;
    return clamp01((progress - (st.start + len * a)) / (len * (b - a)));
  };
  const sunBase = new THREE.Color(0xfff3e2), sunWarm = new THREE.Color(0xffc48a);
  function applyProgress() {
    const snap = (v) => (reducedMotion ? (v > 0.02 ? 1 : 0) : v);
    const g0 = snap(sp(0)), g1 = snap(sp(1)), g2 = snap(sp(2)), g3 = snap(sp(3)), g4 = snap(sp(4)), g5 = snap(sp(5)), g6 = snap(sp(6));
    mounds.forEach((m, i) => { const k = easeInOut(clamp01(g0 * 3.2 - i * 0.05)); m.position.y = -0.15 - k * (m.userData.base.y * 1.3 + 0.1); m.visible = k < 0.98; });
    // grondwerk: uitgraven (0.12-0.35) · putten (0.3-0.42) · buizen (0.36-0.56) · aanvullen (0.6-0.7) · fundering + keerwand (0.7-1)
    const dig = easeInOut(clamp01((g0 - 0.12) / 0.23)), back = easeInOut(clamp01((g0 - 0.6) / 0.1));
    fill.position.y = -(DEPTH + 0.02) * dig * (1 - back);
    heaps.forEach((h) => { const k = Math.max(0.0001, dig * (1 - back)); h.scale.set(h.userData.base.x * k, h.userData.base.y * k, h.userData.base.z * k); h.visible = k > 0.001; });
    const lay = clamp01((g0 - 0.36) / 0.2);
    sewerSegs.forEach(({ seg, from, to }) => { const k = clamp01((lay - from) / (to - from)); seg.visible = k > 0; seg.scale.z = Math.max(0.0001, k); });
    const placed = clamp01((g0 - 0.3) / 0.12);
    const drivePaved = easeInOut(clamp01(g1 * 3));
    chambers.forEach(({ ring, lid, onDrive }) => {
      ring.visible = placed > 0; ring.position.y = -DEPTH / 2 + (1 - easeOut(placed)) * 1.2;
      lid.visible = placed >= 1 && (onDrive || g0 < 0.72);
      lid.position.y = onDrive ? lerp(0.015, 0.085, drivePaved) : 0.015;
    });
    platform.scale.y = Math.max(0.0001, easeOut(clamp01((g0 - 0.7) / 0.2)));
    U.wall.uProg.value = clamp01((g0 - 0.72) / 0.28);
    U.tiles.uProg.value = g1; U.pavers.uProg.value = g1;
    U.tiles.steps.forEach((st, i) => (st.scale.y = Math.max(0.0001, easeOut(clamp01(g1 * 3 - 1.6 - i * 0.3)))));
    U.fence.uProg.value = g2;
    const gk = clamp01((g2 - 0.72) / 0.28);
    gate.visible = gk > 0; gate.position.x = 6.8 + (1 - easeOut(gk)) * 6.2;
    U.lawn.uProg.value = g3;
    lawnMat.opacity = clamp01(g3 * 1.4);
    lawnMat.transparent = lawnMat.opacity < 1; lawnMat.depthWrite = lawnMat.opacity >= 1;
    U.hedge.uProg.value = g4; U.trees.uProg.value = g4; U.shrubs.uProg.value = g4; U.grasses.uProg.value = g4;
    hedgeCores.forEach((c) => (c.scale.y = Math.max(0.0001, easeOut(clamp01(g4 * 2.2 - 0.1)))));
    soilMat.color.copy(soilBase).lerp(soilMulch, easeOut(g4));
    trunks.forEach((t) => { const k = easeOut(clamp01((g4 - t.userData.delay) / 0.2)); t.visible = k > 0.001; t.scale.y = Math.max(0.0001, k); });
    cores.forEach((c) => { const k = Math.max(0.0001, easeOut(clamp01((g4 - c.delay - 0.05) / 0.35))); c.mesh.scale.set(k, k * c.squash, k); });
    U.shed.uProg.value = clamp01((g5 - 0.06) / 0.58);
    shedParts.forEach((p) => {
      const k = easeOut(clamp01((g5 - p.at) / 0.3));
      p.o.visible = k > 0.001;
      if (p.kind === 'rise') p.o.scale.y = Math.max(0.0001, k);
      if (p.kind === 'scale') p.o.scale.set(Math.max(0.0001, k), 1, Math.max(0.0001, k));
      if (p.kind === 'drop') p.o.position.y = p.base.y + (1 - k) * 3.5;
    });
    U.hedge.uTrim.value = easeInOut(g6);
    const warm = stages[6] ? easeInOut(clamp01((progress - stages[6].start) / (stages[6].end - stages[6].start))) * 0.7 : 0;
    sun.color.copy(sunBase).lerp(sunWarm, warm);
    sun.intensity = lerp(3.2, 2.6, warm);
    cameraAt(reducedMotion ? snapCam(progress) : progress);
  }
  function snapCam(p) { for (let i = keys.length - 1; i >= 0; i--) if (p >= keys[i].p) return keys[i].p; return 0; }

  const composer = null;

  // ---------- pointer parallax ----------
  const pointer = { x: 0, y: 0, sx: 0, sy: 0 };
  if (!reducedMotion && !isMobile) {
    window.addEventListener('pointermove', (e) => { pointer.x = e.clientX / innerWidth - 0.5; pointer.y = e.clientY / innerHeight - 0.5; }, { passive: true });
  }

  // ---------- resize ----------
  let W = 1, H = 1;
  function resize() {
    const r = canvas.parentElement.getBoundingClientRect();
    W = Math.max(1, Math.round(r.width)); H = Math.max(1, Math.round(r.height));
    renderer.setSize(W, H, false);
    if (composer) { composer.setPixelRatio(renderer.getPixelRatio()); composer.setSize(W, H); }
    camera.aspect = W / H;
    portrait = W / H < 0.9;
    camera.fov = portrait ? 56 : W / H < 1.3 ? 46 : 38;
    camera.updateProjectionMatrix();
    dirty = true;
  }
  resize();

  // ---------- loop ----------
  let running = true, visible = true;
  let lastT = performance.now();
  function tick() {
    requestAnimationFrame(tick);
    if (!running || !visible) return;
    const now = performance.now(); const dt = Math.min((now - lastT) / 1000, 0.05); lastT = now;
    if (!reducedMotion) T.value += dt;
    if (dirty) { applyProgress(); dirty = false; }
    pointer.sx += (pointer.x - pointer.sx) * 0.05; pointer.sy += (pointer.y - pointer.sy) * 0.05;
    const damp = reducedMotion || !camReady ? 1 : 1 - Math.exp(-dt * 5.5);
    curPos.lerp(camPos, damp); curTarget.lerp(camTarget, damp); camReady = true;
    camera.position.copy(curPos);
    camera.position.x += pointer.sx * 0.5; camera.position.y -= pointer.sy * 0.25;
    camera.lookAt(curTarget);
    if (W / H < 0.9) camera.setViewOffset(W, H, 0, H * (progress < (stages[0]?.start ?? 0.1) * 0.5 ? 0.2 : 0.16), W, H);
    else camera.setViewOffset(W, H, W * frame, 0, W, H);
    if (composer) composer.render(dt); else renderer.render(scene, camera);
  }
  applyProgress();
  try { await renderer.compileAsync(scene, camera); } catch (e) { /* older drivers: compile lazily */ }
  tick();
  document.addEventListener('visibilitychange', () => { running = !document.hidden; lastT = performance.now(); });

  return {
    setProgress(p) { if (p !== progress) { progress = p; dirty = true; } },
    setStages(list) { stages = list; buildKeys(); dirty = true; },
    setVisible(v) { visible = v; if (v) lastT = performance.now(); },
    resize,
  };
}
