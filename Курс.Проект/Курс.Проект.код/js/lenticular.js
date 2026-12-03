/**
 * Рельефный 3D-параллакс (Parallax Occlusion Mapping) для AR- и демо-сцены.
 *
 * Полотно рисуется единой плоскостью, а фрагментный шейдер трассирует
 * реальный 3D-луч от камеры в локальном пространстве картины через карту
 * глубины (28 линейных шагов + 6 шагов бинарного поиска).
 *
 * Преимущества перед одношаговым сдвигом UV:
 *  - передние планы смещаются жёстко и корректно перекрывают фон (нет эффекта
 *    «резинового зеркала», складок и сплющивания фигур);
 *  - карта глубины и цвет используют единое пространство UV (без рассинхрона);
 *  - на острых углах обзора (>52°) рельеф плавно затухает, сохраняя чистую
 *    3D-перспективу — например, анаморфный череп на «Послах» Гольбейна при
 *    сильном повороте приобретает правильную анатомическую форму;
 *  - включены mipmaps и анизотропная фильтрация, чтобы полотно оставалось
 *    чётким даже под углом 75–78°.
 */
import * as THREE from 'three';

const CACHE_VER = '20261203e';

const VERT = /* glsl */`
  varying vec2 vUv;
  varying vec3 vLocalPos;
  void main() {
    vUv = uv;
    vLocalPos = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const FRAG = /* glsl */`
  precision highp float;
  uniform sampler2D uMap;
  uniform sampler2D uDepth;
  uniform vec3 uLocalCam;     // позиция камеры в локальных координатах полотна
  uniform float uAspect;      // width / height полотна
  uniform float uDepthScale;  // глубина рельефа в долях ширины полотна
  uniform float uFocusDepth;  // плоскость нулевого параллакса (z = 0)
  uniform float uSheen;       // мягкий музейный блик лака
  uniform float uOpacity;     // плавное проявление при распознавании
  varying vec2 vUv;
  varying vec3 vLocalPos;

  void main() {
    vec3 V = normalize(uLocalCam - vLocalPos);

    // Плавное затухание внутреннего рельефа на экстремально острых углах:
    // до ~50° работает полный 3D-параллакс, к 75°+ остаётся точная плоская
    // перспективная проекция (идеально для анаморфозы «Послов» Гольбейна).
    float grazing = smoothstep(0.24, 0.62, V.z);
    float vz = max(V.z, 0.55);

    vec2 parallax = vec2(V.x, V.y * uAspect) / vz * (uDepthScale * grazing);
    float pLen = length(parallax);
    if (pLen > 0.058) {
      parallax *= 0.058 / pLen;
    }

    // Закрепляем самую кромку холста (4%) в плоскости рамы — без обрезки
    // полотна и без «отрыва» краёв от багета.
    float border = min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y));
    float edgePin = smoothstep(0.0, 0.04, border);
    parallax *= edgePin;

    vec2 hitUv = vUv;

    if (dot(parallax, parallax) > 1e-7) {
      const int STEPS = 28;
      vec2 uvStart = vUv + parallax * (1.0 - uFocusDepth);
      vec2 uvEnd   = vUv - parallax * uFocusDepth;
      vec2 stepUv  = (uvEnd - uvStart) / float(STEPS);
      float stepH  = 1.0 / float(STEPS);

      vec2 curUv = uvStart;
      float curH = 1.0;
      float prevH = 1.0;
      float curD = texture2D(uDepth, clamp(curUv, 0.001, 0.999)).r;

      bool hit = false;
      for (int i = 0; i < STEPS; i++) {
        if (curD >= curH) {
          hit = true;
          break;
        }
        prevH = curH;
        curUv += stepUv;
        curH -= stepH;
        curD = texture2D(uDepth, clamp(curUv, 0.001, 0.999)).r;
      }

      if (hit && curH < 1.0) {
        vec2 loUv = curUv - stepUv;
        float loH = prevH;
        vec2 hiUv = curUv;
        float hiH = curH;
        for (int j = 0; j < 6; j++) {
          vec2 midUv = 0.5 * (loUv + hiUv);
          float midH = 0.5 * (loH + hiH);
          float midD = texture2D(uDepth, clamp(midUv, 0.001, 0.999)).r;
          if (midD >= midH) {
            hiUv = midUv;
            hiH = midH;
          } else {
            loUv = midUv;
            loH = midH;
          }
        }
        hitUv = 0.5 * (loUv + hiUv);
      } else {
        hitUv = curUv;
      }
    }

    vec3 col = texture2D(uMap, clamp(hitUv, 0.001, 0.999)).rgb;

    // Мягкий блик музейного освещения по вектору полуугла (Blinn-Phong)
    vec3 L = normalize(vec3(0.22, 0.36, 0.91));
    vec3 H = normalize(V + L);
    float spec = pow(max(H.z, 0.0), 20.0) * smoothstep(0.18, 0.55, V.z);
    col += uSheen * spec * vec3(1.0, 0.95, 0.85);

    gl_FragColor = vec4(col, uOpacity);
  }
`;

function withCacheVersion(url) {
  return url + (url.indexOf('?') >= 0 ? '&' : '?') + 'v=' + CACHE_VER;
}

function loadColorTexture(url, maxAnisotropy) {
  return new Promise((resolve, reject) => {
    new THREE.TextureLoader().load(url, (texture) => {
      // значения текстуры отдаём как есть: шейдер пишет цвет без перекодирования
      texture.colorSpace = THREE.NoColorSpace;
      texture.generateMipmaps = true;
      texture.minFilter = THREE.LinearMipmapLinearFilter;
      texture.magFilter = THREE.LinearFilter;
      texture.anisotropy = Math.min(16, maxAnisotropy || 8);
      texture.wrapS = THREE.ClampToEdgeWrapping;
      texture.wrapT = THREE.ClampToEdgeWrapping;
      resolve(texture);
    }, undefined, reject);
  });
}

function loadDepthTexture(url) {
  return new Promise((resolve, reject) => {
    new THREE.TextureLoader().load(withCacheVersion(url), (texture) => {
      texture.colorSpace = THREE.NoColorSpace;
      texture.generateMipmaps = false;
      texture.minFilter = THREE.LinearFilter;
      texture.magFilter = THREE.LinearFilter;
      texture.wrapS = THREE.ClampToEdgeWrapping;
      texture.wrapT = THREE.ClampToEdgeWrapping;
      resolve(texture);
    }, undefined, reject);
  });
}

/**
 * Плоскость полотна с рельефным POM-шейдером.
 * @returns {Promise<{mesh: THREE.Mesh, uniforms: object, _camTmp: THREE.Vector3}>}
 */
export async function createLenticular(painting, renderer) {
  const maxAniso = renderer && renderer.capabilities
    ? renderer.capabilities.getMaxAnisotropy()
    : 8;
  const [map, depth] = await Promise.all([
    loadColorTexture(painting.image, maxAniso),
    loadDepthTexture(painting.depth)
  ]);
  const depthScale = typeof painting.depthScale === 'number' ? painting.depthScale : 0.056;
  const uniforms = {
    uMap: { value: map },
    uDepth: { value: depth },
    uLocalCam: { value: new THREE.Vector3(0, 0, 2.6) },
    uAspect: { value: painting.aspect },
    uDepthScale: { value: depthScale },
    uFocusDepth: { value: 0.50 },
    uSheen: { value: 0.065 },
    uOpacity: { value: 0 }
  };
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1 / painting.aspect),
    new THREE.ShaderMaterial({
      uniforms,
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true
    })
  );
  return { mesh, uniforms, _camTmp: new THREE.Vector3() };
}

/**
 * Обновляет позицию камеры в локальных координатах полотна для физически
 * точного параллакса.
 */
export function updateLenticularCamera(plane, camera) {
  if (!plane || !plane.mesh || !plane.uniforms || !plane.uniforms.uLocalCam) return;
  if (!camera) {
    plane.uniforms.uLocalCam.value.set(0, 0, 2.6);
    return;
  }
  plane.mesh.updateWorldMatrix(true, false);
  plane._camTmp.copy(camera.position);
  plane.mesh.worldToLocal(plane._camTmp);
  plane.uniforms.uLocalCam.value.copy(plane._camTmp);
}

/** Обычная плоскость полотна (для картин без карты глубины). */
export async function createPlainPlane(painting, renderer) {
  const maxAniso = renderer && renderer.capabilities
    ? renderer.capabilities.getMaxAnisotropy()
    : 8;
  const map = await loadColorTexture(painting.image, maxAniso);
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
