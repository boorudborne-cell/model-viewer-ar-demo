/**
 * Аппаратный 3D-рельеф для AR- и демо-сцены («Ожившие картины»).
 *
 * Полотно строится как высокодетализированная 3D-сетка (180×N вершин),
 * каждая вершина которой получает координату глубины из нейросетевой карты
 * глубины (Depth Anything V2) прямо на CPU при загрузке (без vertex texture
 * fetch и без циклов трассировки в фрагментном шейдере).
 *
 * Почему этот подход надёжнее и объёмнее экранного POM:
 *  - настоящий аппаратный Z-буфер корректно перекрывает фон передними планами
 *    без «желе», сплющивания и мобильных багов драйвера (Adreno/Mali);
 *  - выраженная глубина рельефа (до ±10% ширины по оси Z) даёт сразу заметный
 *    объём при малейшем наклоне полотна;
 *  - мягкое затенение крутых боковых граней рельефа создаёт естественную
 *    контактную тень за фигурами переднего плана;
 *  - на острых углах (>56°) рельеф плавно сглаживается до 0, оставляя идеально
 *    плоскую 3D-проекцию — на «Послах» Гольбейна череп при сильном повороте
 *    принимает точную анатомическую форму;
 *  - края холста (4%) закреплены в плоскости рамы, полотно не обрезается.
 */
import * as THREE from 'three';

const CACHE_VER = '20261203f';

const VERT = /* glsl */`
  attribute float aDepth;
  attribute float aEdgePin;
  attribute vec3 aReliefNormal;

  uniform float uDepthScale;
  uniform float uFocusDepth;
  uniform float uReliefMix;

  varying vec2 vUv;
  varying vec3 vNormal;
  varying vec3 vViewPos;
  varying float vCliff;

  void main() {
    vUv = uv;

    // Настоящее 3D-смещение вершины по оси Z (плавно затухает при острых углах)
    float dz = (aDepth - uFocusDepth) * uDepthScale * aEdgePin * uReliefMix;
    vec3 pos = vec3(position.x, position.y, position.z + dz);

    // Плавная интерполяция нормали между рельефной и плоской
    vec3 localN = normalize(mix(vec3(0.0, 0.0, 1.0), aReliefNormal, uReliefMix * aEdgePin));
    vNormal = normalize(normalMatrix * localN);
    // Крутизна боковой стенки рельефа (0 = плоская поверхность, 1 = крутой обрыв)
    vCliff = (1.0 - clamp(localN.z, 0.0, 1.0)) * uReliefMix;

    vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
    vViewPos = -mvPos.xyz;
    gl_Position = projectionMatrix * mvPos;
  }
`;

const FRAG = /* glsl */`
  precision highp float;

  uniform sampler2D uMap;
  uniform float uSheen;
  uniform float uOpacity;

  varying vec2 vUv;
  varying vec3 vNormal;
  varying vec3 vViewPos;
  varying float vCliff;

  void main() {
    vec3 col = texture2D(uMap, vUv).rgb;

    // Мягкая контактная тень на крутых гранях перепада глубины:
    // маскирует растяжение боковых стенок и усиливает ощущение 3D-объёма
    float ao = 1.0 - 0.42 * smoothstep(0.12, 0.70, vCliff);
    col *= ao;

    // Деликатный блик музейного лака от верхнего галерейного света
    vec3 N = normalize(vNormal);
    vec3 V = normalize(vViewPos);
    vec3 L = normalize(vec3(0.22, 0.42, 0.88));
    vec3 H = normalize(V + L);
    float facing = smoothstep(0.18, 0.55, max(V.z, 0.0));
    float spec = pow(max(dot(N, H), 0.0), 22.0) * facing;
    col += uSheen * spec * vec3(1.0, 0.95, 0.86);

    gl_FragColor = vec4(col, uOpacity);
  }
`;

function withCacheVersion(url) {
  return url + (url.indexOf('?') >= 0 ? '&' : '?') + 'v=' + CACHE_VER;
}

function loadColorTexture(url, renderer) {
  const isWebGL2 = !renderer || !renderer.capabilities || renderer.capabilities.isWebGL2 !== false;
  const maxAniso = renderer && renderer.capabilities
    ? renderer.capabilities.getMaxAnisotropy()
    : 8;

  return new Promise((resolve, reject) => {
    new THREE.TextureLoader().load(url, (texture) => {
      // значения текстуры отдаём как есть: шейдер пишет цвет без перекодирования
      texture.colorSpace = THREE.NoColorSpace;
      if (isWebGL2) {
        texture.generateMipmaps = true;
        texture.minFilter = THREE.LinearMipmapLinearFilter;
        texture.anisotropy = Math.min(16, maxAniso || 8);
      } else {
        texture.generateMipmaps = false;
        texture.minFilter = THREE.LinearFilter;
      }
      texture.magFilter = THREE.LinearFilter;
      texture.wrapS = THREE.ClampToEdgeWrapping;
      texture.wrapT = THREE.ClampToEdgeWrapping;
      resolve(texture);
    }, undefined, reject);
  });
}

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = withCacheVersion(url);
  });
}

function smoothstep(a, b, x) {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/**
 * Строит 3D-сетку с предвычисленными атрибутами глубины, закрепления краёв
 * и плавных нормалей рельефа.
 */
function buildReliefGeometry(depthImg, aspect, depthScale) {
  const segX = 180;
  const segY = Math.max(90, Math.round(segX / aspect));
  const cols = segX + 1;
  const rows = segY + 1;
  const count = cols * rows;

  // Сэмплируем карту глубины в разрешение сетки
  const canvas = document.createElement('canvas');
  canvas.width = cols;
  canvas.height = rows;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(depthImg, 0, 0, cols, rows);
  const pixels = ctx.getImageData(0, 0, cols, rows).data;

  const raw = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    raw[i] = pixels[i * 4] / 255;
  }

  // Мягкое 4-проходное сглаживание по сетке: убирает резкие «ступеньки» на
  // силуэтах, сохраняя ровные лица и чёткое разделение планов
  let cur = raw;
  let tmp = new Float32Array(count);
  for (let pass = 0; pass < 4; pass++) {
    for (let r = 0; r < rows; r++) {
      const r0 = Math.max(0, r - 1);
      const r2 = Math.min(rows - 1, r + 1);
      for (let c = 0; c < cols; c++) {
        const c0 = Math.max(0, c - 1);
        const c2 = Math.min(cols - 1, c + 1);
        const center = cur[r * cols + c] * 4;
        const cross = cur[r0 * cols + c] + cur[r2 * cols + c] +
                      cur[r * cols + c0] + cur[r * cols + c2];
        const diag = (cur[r0 * cols + c0] + cur[r0 * cols + c2] +
                      cur[r2 * cols + c0] + cur[r2 * cols + c2]) * 0.5;
        tmp[r * cols + c] = (center + cross + diag) / 10;
      }
    }
    const swap = cur;
    cur = tmp;
    tmp = swap;
  }

  const height = 1 / aspect;
  const geometry = new THREE.PlaneGeometry(1, height, segX, segY);
  const depths = new Float32Array(count);
  const edgePins = new Float32Array(count);
  const normals = new Float32Array(count * 3);

  const dx = 1 / segX;
  const dy = height / segY;

  for (let r = 0; r < rows; r++) {
    const v = 1 - r / segY; // PlaneGeometry идёт сверху вниз (r=0 -> y=+h/2 -> v=1)
    for (let c = 0; c < cols; c++) {
      const u = c / segX;
      const idx = r * cols + c;
      const d = cur[idx];
      const border = Math.min(Math.min(u, 1 - u), Math.min(v, 1 - v));
      const pin = smoothstep(0.0, 0.075, border);
      depths[idx] = d;
      edgePins[idx] = pin;
    }
  }

  // Нормали рельефа по центральным разностям (для мягкого затенения крутых граней)
  for (let r = 0; r < rows; r++) {
    const r0 = Math.max(0, r - 1);
    const r2 = Math.min(rows - 1, r + 1);
    for (let c = 0; c < cols; c++) {
      const c0 = Math.max(0, c - 1);
      const c2 = Math.min(cols - 1, c + 1);
      const idx = r * cols + c;
      const zL = depths[r * cols + c0] * edgePins[r * cols + c0] * depthScale;
      const zR = depths[r * cols + c2] * edgePins[r * cols + c2] * depthScale;
      // r0 — выше (+y), r2 — ниже (-y)
      const zU = depths[r0 * cols + c] * edgePins[r0 * cols + c] * depthScale;
      const zD = depths[r2 * cols + c] * edgePins[r2 * cols + c] * depthScale;
      const dzdx = (zR - zL) / ((c2 - c0) * dx);
      const dzdy = (zU - zD) / ((r2 - r0) * dy);
      let nx = -dzdx;
      let ny = -dzdy;
      let nz = 1.0;
      const len = Math.hypot(nx, ny, nz) || 1;
      normals[idx * 3] = nx / len;
      normals[idx * 3 + 1] = ny / len;
      normals[idx * 3 + 2] = nz / len;
    }
  }

  geometry.setAttribute('aDepth', new THREE.BufferAttribute(depths, 1));
  geometry.setAttribute('aEdgePin', new THREE.BufferAttribute(edgePins, 1));
  geometry.setAttribute('aReliefNormal', new THREE.BufferAttribute(normals, 3));
  return geometry;
}

/**
 * 3D-полотно с аппаратным рельефом по нейросетевой карте глубины.
 * @returns {Promise<{mesh: THREE.Mesh, uniforms: object}>}
 */
export async function createLenticular(painting, renderer) {
  const [map, depthImg] = await Promise.all([
    loadColorTexture(painting.image, renderer),
    loadImage(painting.depth)
  ]);

  // Утопленный 3D-рельеф («музейная диорама»): передний план в плоскости рамы (z=0),
  // дальние планы уходят вглубь до -0.115 ширины — углы никогда не вылезают за рамку,
  // а боковые грани силуэтов не растягиваются при повороте.
  const depthScale = typeof painting.depthScale === 'number' ? painting.depthScale : 0.115;
  const geometry = buildReliefGeometry(depthImg, painting.aspect, depthScale);

  const uniforms = {
    uMap: { value: map },
    uDepthScale: { value: depthScale },
    uFocusDepth: { value: 0.72 },
    uReliefMix: { value: 1.0 },
    uSheen: { value: 0.06 },
    uOpacity: { value: 0 }
  };

  const mesh = new THREE.Mesh(
    geometry,
    new THREE.ShaderMaterial({
      uniforms,
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthTest: true,
      depthWrite: true
    })
  );
  mesh.renderOrder = 1;
  return { mesh, uniforms };
}

/**
 * Плавно ограничивает глубину рельефа при сильном повороте:
 *  - до ~35° работает 100% 3D-объёма (пик параллакса без растяжек);
 *  - от 35° до 68° глубина плавно затухает, не давая боковым граням
 *    вытягиваться на острых углах;
 *  - при ~70–78° полотно идеально плоское (анаморфоза черепа на «Послах»).
 */
export function updateLenticularRelief(plane, rotY, rotX) {
  if (!plane || !plane.uniforms || !plane.uniforms.uReliefMix) return;
  const cosAngle = Math.cos(rotY) * Math.cos(rotX);
  plane.uniforms.uReliefMix.value = smoothstep(0.37, 0.82, cosAngle);
}

/** Обычная плоскость полотна (для картин без карты глубины). */
export async function createPlainPlane(painting, renderer) {
  const map = await loadColorTexture(painting.image, renderer);
  const uniforms = { uMap: { value: map }, uOpacity: { value: 0 } };
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1 / painting.aspect),
    new THREE.ShaderMaterial({
      uniforms,
      vertexShader: /* glsl */`
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */`
        precision highp float;
        uniform sampler2D uMap;
        uniform float uOpacity;
        varying vec2 vUv;
        void main() { gl_FragColor = vec4(texture2D(uMap, vUv).rgb, uOpacity); }
      `,
      transparent: true
    })
  );
  return { mesh, uniforms };
}

/* =========================================================
   Частицы-рамка: светящиеся точки по периметру полотна
   ========================================================= */

function makeGlowSprite(color) {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  // ядро цвета эффекта + тёмная кромка: точка читается и на тёмном фоне,
  // и на ярком (экран монитора, светлая стена), где белое свечение исчезает
  grad.addColorStop(0, color);
  grad.addColorStop(0.38, color.replace('1)', '0.95)'));
  grad.addColorStop(0.55, 'rgba(52,34,10,0.62)');
  grad.addColorStop(0.78, 'rgba(52,34,10,0.25)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.needsUpdate = true;
  return texture;
}

// точка на периметре прямоугольника по параметру s ∈ [0, 1)
// и внешняя нормаль этой стороны (куда частица улетает от полотна)
function perimeterPoint(s, a, b, out) {
  const p = s * 4;
  const side = Math.floor(p) % 4;
  const t = p - Math.floor(p);
  if (side === 0) { out[0] = -a + 2 * a * t; out[1] = b; out[2] = 0; out[3] = 1; }
  else if (side === 1) { out[0] = a; out[1] = b - 2 * b * t; out[2] = 1; out[3] = 0; }
  else if (side === 2) { out[0] = a - 2 * a * t; out[1] = -b; out[2] = 0; out[3] = -1; }
  else { out[0] = -a; out[1] = -b + 2 * b * t; out[2] = -1; out[3] = 0; }
}

/**
 * Частицы-рамка: рождаются на периметре полотна и улетают от него
 * в стороны (не циркулируют по рамке).
 * @param {object} cfg настройки эффекта из js/effects.js
 * @param {number} h высота полотна в единицах мишени
 */
export function createParticleFrame(cfg, h, reduced) {
  const count = reduced ? Math.round(cfg.count / 3) : cfg.count;
  const a = 0.52;            // полуширина рамки (полотно 1 × h)
  const b = h * 0.52;
  const positions = new Float32Array(count * 3);
  const params = [];
  const tmp = [0, 0, 0, 0];

  for (let i = 0; i < count; i++) {
    params.push({
      s: Math.random(),
      speed: 0.22 + Math.random() * 0.30,   // циклов вылета в секунду
      reach: 0.10 + Math.random() * 0.16,   // насколько далеко улетает
      phase: Math.random(),
      z: 0.006 + Math.random() * 0.020,
      seed: Math.random() * Math.PI * 2
    });
    perimeterPoint(params[i].s, a, b, tmp);
    positions[i * 3] = tmp[0];
    positions[i * 3 + 1] = tmp[1];
    positions[i * 3 + 2] = params[i].z;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  // обычное смешивание: аддитивные частицы не видны на ярком фоне
  // (экран монитора, светлая стена), а рамка должна читаться всегда
  const material = new THREE.PointsMaterial({
    size: cfg.size * 3.2,
    map: makeGlowSprite(cfg.color),
    transparent: true,
    opacity: 1,
    depthWrite: false,
    blending: THREE.NormalBlending,
    color: 0xffffff
  });
  const points = new THREE.Points(geometry, material);
  points.renderOrder = 3;
  return { points, geometry, material, params, a, b };
}

export function updateParticleFrame(frame, time) {
  const arr = frame.geometry.attributes.position.array;
  const tmp = [0, 0, 0, 0];
  for (let i = 0; i < frame.params.length; i++) {
    const p = frame.params[i];
    // прогресс вылета 0..1: рождение на периметре → уход в сторону
    const life = (time * p.speed + p.phase) % 1;
    const dist = life * p.reach;
    perimeterPoint(p.s, frame.a, frame.b, tmp);
    const wiggle = Math.sin(time * 1.7 + p.seed) * 0.006;
    arr[i * 3] = tmp[0] + tmp[2] * dist + tmp[3] * wiggle;
    arr[i * 3 + 1] = tmp[1] + tmp[3] * dist + tmp[2] * wiggle;
    arr[i * 3 + 2] = p.z + life * 0.012;
  }
  frame.geometry.attributes.position.needsUpdate = true;
}
