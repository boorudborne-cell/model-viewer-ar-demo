/**
 * Лентикулярный эффект («стереофото») для AR-сцены.
 *
 * Полотно НЕ режется на слои: целиком рисуется одной плоскостью, а шейдер
 * смещает выборку пикселей по гладкой карте глубины пропорционально наклону
 * камеры. Ближние планы смещаются сильнее дальних — возникает объём и плавное
 * «переливание», как у лентикулярной печати. Плюс блик, скользящий по полотну
 * вместе с наклоном.
 *
 * Здесь же — система частиц, собранные в рамку вокруг полотна (частицы
 * режима галереи удалены, в AR они живут только как рамка).
 */
import * as THREE from 'three';

const VERT = /* glsl */`
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const FRAG = /* glsl */`
  precision highp float;
  uniform sampler2D uMap;
  uniform sampler2D uDepth;
  uniform vec2 uTilt;        // сглаженный наклон камеры, -1..1
  uniform float uStrength;   // максимальный сдвиг выборки в долях полотна
  uniform float uSheen;      // сила блика
  uniform float uTime;
  uniform float uOpacity;    // плавное проявление при распознавании
  varying vec2 vUv;

  void main() {
    vec2 uv = vUv;
    float d = texture2D(uDepth, uv).r;

    // зум: смещённая выборка не выходит за края полотна
    vec2 base = (uv - 0.5) * 0.86 + 0.5;
    vec2 shift = uTilt * uStrength * (d - 0.42);
    vec2 suv = clamp(base + shift, vec2(0.002), vec2(0.998));
    vec3 col = texture2D(uMap, suv).rgb;

    // блик: световая полоса ползёт по полотну вслед за наклоном
    float band = uv.x * 0.75 + uv.y * 0.30;
    float center = 0.52 + uTilt.x * 0.55 + uTilt.y * 0.20 + sin(uTime * 0.35) * 0.04;
    float sheen = exp(-pow((band - center) * 3.2, 2.0));
    col += uSheen * sheen * vec3(1.0, 0.93, 0.78);

    gl_FragColor = vec4(col, uOpacity);
  }
`;

function loadTexture(url) {
  return new Promise((resolve, reject) => {
    new THREE.TextureLoader().load(url, (texture) => {
      // значения текстуры отдаём как есть: шейдер пишет цвет без перекодирования
      texture.colorSpace = THREE.NoColorSpace;
      texture.minFilter = THREE.LinearFilter;
      texture.generateMipmaps = false;
      resolve(texture);
    }, undefined, reject);
  });
}

/**
 * Плоскость полотна с лентикулярным шейдером.
 * @returns {Promise<{mesh: THREE.Mesh, uniforms: object}>}
 */
export async function createLenticular(painting) {
  const [map, depth] = await Promise.all([
    loadTexture(painting.image),
    loadTexture(painting.depth)
  ]);
  const uniforms = {
    uMap: { value: map },
    uDepth: { value: depth },
    uTilt: { value: new THREE.Vector2(0, 0) },
    uStrength: { value: 0.13 },
    uSheen: { value: 0.12 },
    uTime: { value: 0 },
    uOpacity: { value: 0 }
  };
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1 / painting.aspect),
    new THREE.ShaderMaterial({
      uniforms, vertexShader: VERT, fragmentShader: FRAG, transparent: true
    })
  );
  return { mesh, uniforms };
}

/** Обычная плоскость полотна (для картин без карты глубины). */
export async function createPlainPlane(painting) {
  const map = await loadTexture(painting.image);
  // pass-through шейдер: цвет текстуры уходит в кадр без перекодирования,
  // иначе вывод рендерера в sRGB выцветает полотно (двойное преобразование)
  const uniforms = { uMap: { value: map }, uOpacity: { value: 0 } };
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1 / painting.aspect),
    new THREE.ShaderMaterial({
      uniforms,
      vertexShader: VERT,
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