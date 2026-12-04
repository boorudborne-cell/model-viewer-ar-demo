/**
 * «Ожившие картины» — AR-режим.
 *
 * Логика:
 *  1. Пользователь нажимает «Начать» — создаётся сцена MindAR + Three.js.
 *  2. Для каждой репродукции добавляется якорь (anchor) — только триггер
 *     распознавания. Полотно с лентикулярным объёмом (при наличии карты
 *     глубины), рамка-свечение и частицы живут в экранном оверлее поверх
 *     камеры и не следуют позе мишени; поворот — перетаскиванием пальца.
 *  3. При распознавании показывается карточка экспоната, доступны
 *     аудиогид (Web Speech API) и снимок (композит камеры и WebGL-слоя).
 *  4. Если камера недоступна — демонстрационный режим с тем же эффектом
 *     поверх статичного изображения.
 */
import * as THREE from 'three';
import { MindARThree } from '../vendor/mindar-image-three.prod.js';
import {
  createLenticular, createPlainPlane, createParticleFrame,
  updateParticleFrame, updateLenticularRelief
} from './lenticular.js?v=20261203f';

(function () {
  'use strict';

  const PAINTINGS = window.PAINTINGS || [];
  const params = new URLSearchParams(window.location.search);
  const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ?target=N — картина, выбранная на лендинге или на странице мишеней
  const requestedIndex = params.has('target') ? Number(params.get('target')) : NaN;
  const preselected = Number.isInteger(requestedIndex) ? PAINTINGS[requestedIndex] : null;
  const scanHint = preselected
    ? 'Наведите камеру на «' + preselected.title + '»'
    : 'Наведите камеру на репродукцию';

  const el = {
    root: document.getElementById('arRoot'),
    container: document.getElementById('arContainer'),
    status: document.getElementById('arStatus'),
    reticle: document.getElementById('reticle'),
    selectedPainting: document.getElementById('selectedPainting'),
    selectedThumb: document.getElementById('selectedThumb'),
    selectedTitle: document.getElementById('selectedTitle'),
    sheet: document.getElementById('sheet'),
    sheetHandle: document.getElementById('sheetHandle'),
    sheetArrow: document.getElementById('sheetArrow'),
    sheetBody: document.getElementById('sheetBody'),
    sheetTitle: document.getElementById('sheetTitle'),
    sheetMeta: document.getElementById('sheetMeta'),
    sheetTechnique: document.getElementById('sheetTechnique'),
    sheetSize: document.getElementById('sheetSize'),
    sheetMuseum: document.getElementById('sheetMuseum'),
    sheetText: document.getElementById('sheetText'),
    guideBtn: document.getElementById('guideBtn'),
    startScreen: document.getElementById('startScreen'),
    startBtn: document.getElementById('startBtn'),
    demoStartBtn: document.getElementById('demoStartBtn'),
    loadingScreen: document.getElementById('loadingScreen'),
    loadingText: document.getElementById('loadingText'),
    demoStage: document.getElementById('demoStage'),
    demoGl: document.getElementById('demoGl'),
    demoCaption: document.getElementById('demoCaption'),
    demoPrev: document.getElementById('demoPrev'),
    demoNext: document.getElementById('demoNext'),
    demoExit: document.getElementById('demoExit'),
    helpBtn: document.getElementById('helpBtn'),
    errorScreen: document.getElementById('errorScreen'),
    errorText: document.getElementById('errorText'),
    errorDemoBtn: document.getElementById('errorDemoBtn'),
    toast: document.getElementById('toast')
  };

  const state = {
    mindar: null,
    anchors: [],
    effects: [],
    started: false,
    demo: false,
    demoIndex: 0,
    current: null,
    activeEffect: null,
    sheetOpen: false,
    sheetMaxY: 0,
    sheetPaintingId: null,
    sheetTimer: 0,
    speech: null,
    toastTimer: 0,
    t: 0,
    drag: { x: 0, y: 0 },
    zoom: 1
  };

  /* =========================================================
     Вспомогательные функции интерфейса
     ========================================================= */

  function show(node) { if (node) node.hidden = false; }
  function hide(node) { if (node) node.hidden = true; }

  function toast(message, ms) {
    el.toast.textContent = message;
    show(el.toast);
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => hide(el.toast), ms || 2600);
  }

  function setStatus(text) {
    el.status.textContent = text;
  }

  function isMobileViewport() {
    return window.matchMedia('(max-width: 900px), (max-height: 540px)').matches;
  }

  function syncSheetMetrics() {
    if (!el.sheet || !el.sheetHandle || el.sheet.hidden) return 0;
    const handleH = Math.ceil(el.sheetHandle.offsetHeight || 52);
    const maxY = Math.max(0, el.sheet.offsetHeight - handleH);
    state.sheetMaxY = maxY;
    return maxY;
  }

  function applySheetFrame(y, maxY) {
    const clampedY = maxY > 0 ? THREE.MathUtils.clamp(y, 0, maxY) : 0;
    const p = maxY > 0 ? THREE.MathUtils.clamp(1 - clampedY / maxY, 0, 1) : (state.sheetOpen ? 1 : 0);
    el.sheet.style.transform = 'translate3d(0,' + clampedY.toFixed(1) + 'px,0)';
    if (el.sheetBody) el.sheetBody.style.opacity = (0.5 + 0.5 * p).toFixed(3);
    if (el.sheetArrow) el.sheetArrow.style.transform = 'scaleY(' + (1 - 2 * p).toFixed(3) + ')';
  }

  function readCurrentSheetY(fallbackY) {
    const tf = getComputedStyle(el.sheet).transform;
    if (!tf || tf === 'none') return fallbackY;
    if (window.DOMMatrixReadOnly) {
      try { return new DOMMatrixReadOnly(tf).m42; } catch (e) { /* fallback */ }
    }
    const m = tf.match(/matrix\([^,]+,[^,]+,[^,]+,[^,]+,[^,]+,\s*([^)]+)\)/);
    return m ? parseFloat(m[1]) : fallbackY;
  }

  function setSheetOpen(open, instant) {
    state.sheetOpen = Boolean(open);
    const maxY = syncSheetMetrics();
    const targetY = state.sheetOpen ? 0 : maxY;
    if (instant) el.sheet.classList.add('is-dragging');
    el.sheet.classList.toggle('is-open', state.sheetOpen);
    el.sheet.setAttribute('aria-expanded', String(state.sheetOpen));
    if (el.sheetHandle) {
      el.sheetHandle.setAttribute('aria-expanded', String(state.sheetOpen));
      el.sheetHandle.setAttribute(
        'aria-label',
        state.sheetOpen ? 'Свернуть информацию о картине' : 'Развернуть информацию о картине'
      );
    }
    applySheetFrame(targetY, maxY);
    if (instant) {
      void el.sheet.offsetHeight;
      el.sheet.classList.remove('is-dragging');
    }
    if (state.demo) requestAnimationFrame(resizeDemoCanvas);
  }

  function openSheet(painting) {
    if (state.sheetPaintingId !== painting.id) {
      stopSpeech();
      state.sheetPaintingId = painting.id;
    }
    el.sheetTitle.textContent = '«' + painting.title + '»';
    el.sheetMeta.textContent = painting.author + ', ' + painting.year;
    if (el.sheetTechnique) el.sheetTechnique.textContent = painting.technique || '—';
    if (el.sheetSize) el.sheetSize.textContent = painting.size || '—';
    if (el.sheetMuseum) el.sheetMuseum.textContent = painting.museum || '—';
    el.sheetText.textContent = painting.description;
    if (!state.speech) el.guideBtn.textContent = '▶ Аудиогид';
    if (el.sheetBody) el.sheetBody.scrollTop = 0;
    show(el.sheet);
    setSheetOpen(!isMobileViewport(), true);
    if (state.demo) requestAnimationFrame(resizeDemoCanvas);
  }

  function hideSheet() {
    setSheetOpen(false, true);
    hide(el.sheet);
    state.sheetPaintingId = null;
    stopSpeech();
    if (state.demo) requestAnimationFrame(resizeDemoCanvas);
  }

  function showLoading(text) {
    el.loadingText.textContent = text || 'Загрузка…';
    show(el.loadingScreen);
  }

  function hideScreens() {
    hide(el.startScreen);
    hide(el.loadingScreen);
    hide(el.errorScreen);
  }

  function showError(message) {
    el.errorText.textContent = message;
    hide(el.loadingScreen);
    hide(el.startScreen);
    show(el.errorScreen);
  }

  /* =========================================================
     Аудиогид
     ========================================================= */

  function stopSpeech() {
    if (window.speechSynthesis) window.speechSynthesis.cancel();
    state.speech = null;
    el.guideBtn.textContent = '▶ Аудиогид';
    if (el.sheet) el.sheet.classList.remove('is-speaking');
  }

  function toggleSpeech(painting) {
    if (!window.speechSynthesis) {
      toast('Синтез речи не поддерживается браузером');
      return;
    }
    if (state.speech) {
      stopSpeech();
      return;
    }
    const utterance = new SpeechSynthesisUtterance(painting.guide);
    utterance.lang = 'ru-RU';
    utterance.rate = 0.95;
    utterance.pitch = 1;
    const voice = window.speechSynthesis.getVoices().find((v) => /^ru/i.test(v.lang));
    if (voice) utterance.voice = voice;
    utterance.onend = utterance.onerror = stopSpeech;
    state.speech = utterance;
    el.guideBtn.textContent = '■ Остановить';
    if (el.sheet) el.sheet.classList.add('is-speaking');
    window.speechSynthesis.speak(utterance);
    if (state.demo) drawDemoPulse();
  }

  /* =========================================================
     MindAR + Three.js
     ========================================================= */

  function makeFrameTexture(accent) {
    const size = 512;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, size, size);
    ctx.strokeStyle = accent;
    ctx.lineWidth = 8;
    ctx.shadowColor = accent;
    ctx.shadowBlur = 26;
    ctx.strokeRect(18, 18, size - 36, size - 36);
    ctx.shadowBlur = 0;
    ctx.strokeStyle = 'rgba(255,255,255,.55)';
    ctx.lineWidth = 2;
    ctx.strokeRect(32, 32, size - 64, size - 64);
    const texture = new THREE.CanvasTexture(canvas);
    texture.needsUpdate = true;
    return texture;
  }

  // Общие настройки визуальных эффектов (js/effects.js)
  const EFFECT_SETTINGS = window.GalleryEffects.SETTINGS;

  function createEffect(painting) {
    const cfg = EFFECT_SETTINGS[painting.effect] || EFFECT_SETTINGS.epic;
    const h = 1 / painting.aspect;
    const group = new THREE.Group();

    const frame = new THREE.Mesh(
      new THREE.PlaneGeometry(1.08, h * 1.08),
      new THREE.MeshBasicMaterial({
        map: makeFrameTexture(painting.accent),
        transparent: true,
        opacity: 0.9,
        blending: THREE.NormalBlending,
        depthWrite: false
      })
    );
    frame.position.z = 0.004;
    frame.renderOrder = 2;
    group.add(frame);

    const particleFrame = createParticleFrame(cfg, h, prefersReduced);
    group.add(particleFrame.points);

    const effect = {
      painting: painting,
      group: group,
      frame: particleFrame,
      frameMesh: frame,
      particleBaseSize: particleFrame.material.size,
      config: cfg,
      height: h,
      plane: null,
      lenticular: null,
      appearStart: null,
      tilt: new THREE.Vector2(0, 0),
      zoom: MIN_ZOOM
    };

    // Полотно поверх мишени: с рельефным 3D-параллаксом при наличии карты
    // глубины, иначе обычная плоскость. Частицы-рамка вылетают от периметра.
    const renderer = overlay.renderer || (state.mindar && state.mindar.renderer) || null;
    const build = painting.depth
      ? createLenticular(painting, renderer)
      : createPlainPlane(painting, renderer);
    build.then((plane) => {
      plane.mesh.position.z = 0.001;
      group.add(plane.mesh);
      effect.plane = plane;
      if (painting.depth) effect.lenticular = plane;
    }).catch((error) => {
      console.warn('Не удалось загрузить полотно «' + painting.title + '»', error);
    });

    return effect;
  }

  const ZERO_TILT = { x: 0, y: 0 };
  const MAX_YAW = 1.37;    // ±78.5° — достаточно для анаморфозы «Послов» Гольбейна
  const MAX_PITCH = 0.72;  // ±41°
  const MIN_ZOOM = 1;      // дефолтный размер
  const MAX_ZOOM = 3;      // максимальное приближение (3×)

  function updateEffect(effect, time, camera) {
    updateParticleFrame(effect.frame, time);

    // плавное проявление полотна и рамки при распознавании
    const k = effect.appearStart == null ? 0
      : Math.min(1, (time - effect.appearStart) / 0.9);
    const appear = k * k * (3 - 2 * k);
    effect.group.scale.setScalar((effect.baseScale || 1) * (0.9 + 0.1 * appear));
    if (effect.frameMesh) effect.frameMesh.material.opacity = 0.9 * appear;
    if (effect.plane) effect.plane.uniforms.uOpacity.value = appear;
    effect.frame.material.opacity = (0.85 + Math.sin(time * 2.1) * 0.12) * appear;

    // поворот и параллакс — от перетаскивания пальцем, не от позы камеры
    const active = state.current === effect.painting ||
      (state.demo && PAINTINGS[state.demoIndex] === effect.painting);
    const target = active ? state.drag : ZERO_TILT;
    effect.tilt.x += (target.x - effect.tilt.x) * 0.14;
    effect.tilt.y += (target.y - effect.tilt.y) * 0.14;

    // оптический зум камеры (1×–3×): сохраняет modelViewMatrix, глубину Z-буфера,
    // нормали, блики, контактные тени и 3D-параллакс без клиппинга у ближней плоскости
    const targetZoom = active ? state.zoom : MIN_ZOOM;
    const currentZoom = typeof effect.zoom === 'number' ? effect.zoom : MIN_ZOOM;
    const zoomLerp = pinchActive ? 0.35 : 0.14;
    let nextZoom = currentZoom + (targetZoom - currentZoom) * zoomLerp;
    if (Math.abs(targetZoom - nextZoom) < 0.0005) nextZoom = targetZoom;
    effect.zoom = nextZoom;

    if (camera && Math.abs(camera.zoom - nextZoom) > 0.0001) {
      camera.zoom = nextZoom;
      camera.updateProjectionMatrix();
    }
    if (effect.frame && typeof effect.particleBaseSize === 'number') {
      effect.frame.material.size = effect.particleBaseSize * nextZoom;
    }

    // живое покачивание в покое (сразу раскрывает 3D-объём); плавно затухает при ручном повороте
    const rotMag = Math.hypot(effect.tilt.x, effect.tilt.y);
    const swayFade = (active && !prefersReduced) ? Math.max(0, 1 - rotMag / 0.35) : 0;
    const swayY = Math.sin(time * 0.72) * 0.085 * swayFade;
    const swayX = Math.cos(time * 0.53) * 0.038 * swayFade;

    const rotY = effect.tilt.x + swayY;
    const rotX = effect.tilt.y + swayX;
    effect.group.rotation.y = rotY;
    effect.group.rotation.x = rotX;

    if (effect.lenticular) {
      updateLenticularRelief(effect.lenticular, rotY, rotX);
    }
  }

  function buildScene() {
    const mindar = state.mindar;

    mindar.scene.add(new THREE.AmbientLight(0xffffff, 1.05));
    const light = new THREE.DirectionalLight(0xfff3dc, 0.9);
    light.position.set(0.4, 1, 1.2);
    mindar.scene.add(light);

    PAINTINGS.forEach((painting) => {
      const anchor = mindar.addAnchor(painting.targetIndex);
      const effect = createEffect(painting);

      anchor.onTargetFound = () => onTargetFound(painting);
      anchor.onTargetLost = () => onTargetLost(painting);

      state.effects.push(effect);
    });
  }

  function onTargetFound(painting) {
    state.current = painting;
    const effect = state.effects.find((e) => e.painting === painting);
    if (effect) presentEffect(effect);
    hide(el.reticle);
    setStatus('Распознано: «' + painting.title + '»');
    openSheet(painting);
    if (navigator.vibrate) navigator.vibrate(50);
  }

  // Полотно живёт в экранном оверлее, а не в якоре мишени: распознавание —
  // только триггер проявления, дальше картина не следует позе репродукции.
  function presentEffect(effect) {
    ensureOverlay();
    while (overlay.group.children.length) overlay.group.remove(overlay.group.children[0]);
    overlay.group.add(effect.group);
    state.activeEffect = effect;
    effect.baseScale = overlay.fit;
    effect.appearStart = state.t;
    effect.tilt.set(0, 0);
    effect.zoom = MIN_ZOOM;
    state.drag.x = 0;
    state.drag.y = 0;
    state.zoom = MIN_ZOOM;
    resetGestureState();
    if (overlay.camera) {
      overlay.camera.zoom = MIN_ZOOM;
      overlay.camera.updateProjectionMatrix();
    }
    if (effect.frame && typeof effect.particleBaseSize === 'number') {
      effect.frame.material.size = effect.particleBaseSize;
    }
    resizeOverlay();
  }

  function onTargetLost(painting) {
    if (state.current !== painting) return;
    // полотно остаётся на экране: оно больше не привязано к мишени
    setStatus('Картина на экране — поворачивайте и приближайте пальцами');
  }

  /* =========================================================
     Экранная презентация полотна поверх камеры
     ========================================================= */

  const overlay = {
    renderer: null, scene: null, camera: null, group: null, canvas: null, fit: 1
  };

  function ensureOverlay() {
    if (overlay.renderer) return;
    overlay.canvas = document.createElement('canvas');
    overlay.canvas.className = 'ar-overlay';
    el.root.appendChild(overlay.canvas);
    overlay.renderer = new THREE.WebGLRenderer({
      canvas: overlay.canvas,
      alpha: true,
      antialias: true
    });
    overlay.renderer.setClearColor(0x000000, 0);
    overlay.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    overlay.scene = new THREE.Scene();
    overlay.camera = new THREE.PerspectiveCamera(38, 1, 0.1, 20);
    overlay.camera.position.set(0, 0, 2.6);
    overlay.group = new THREE.Group();
    overlay.scene.add(overlay.group);
    resizeOverlay();
  }

  function resizeOverlay() {
    if (!overlay.renderer) return;
    const w = el.root.clientWidth;
    const h = el.root.clientHeight;
    overlay.renderer.setSize(w, h, false);
    overlay.camera.aspect = w / h;
    overlay.camera.updateProjectionMatrix();
    // полотно вместе с вылетающими частицами (~1.42 габарита) вписываем целиком
    const viewH = 2 * 2.6 * Math.tan(38 * Math.PI / 360);
    const viewW = viewH * (w / h);
    const painting = state.current;
    const ph = painting ? 1 / painting.aspect : 0.7;
    overlay.fit = Math.min(viewW / 1.42, viewH / (ph * 1.42));
    const effect = state.effects.find((e) => e.painting === painting);
    if (effect && overlay.group.children.length) effect.baseScale = overlay.fit;
  }

  function clearOverlay() {
    state.activeEffect = null;
    state.zoom = MIN_ZOOM;
    resetGestureState();
    if (overlay.camera) {
      overlay.camera.zoom = MIN_ZOOM;
      overlay.camera.updateProjectionMatrix();
    }
    if (!overlay.group) return;
    while (overlay.group.children.length) overlay.group.remove(overlay.group.children[0]);
  }

  function startRenderLoop() {
    const clock = new THREE.Clock();
    const renderer = state.mindar.renderer;
    const { scene, camera } = state.mindar;

    renderer.setAnimationLoop(() => {
      clock.getDelta();
      const t = clock.elapsedTime;
      state.t = t;
      if (state.activeEffect) {
        updateEffect(state.activeEffect, t, overlay.camera);
      }
      renderer.render(scene, camera);
      if (overlay.renderer && state.activeEffect) {
        overlay.renderer.render(overlay.scene, overlay.camera);
      }
    });
  }

  // ?fakecam=1 — синтетическая камера из репродукции: проверка AR-пути
  // (трекинг, проявление, поворот) без физической камеры, для отладки и демо
  async function installFakeCamera() {
    const painting = preselected || PAINTINGS[4] || PAINTINGS[0];
    const img = new Image();
    img.src = painting.image;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 480;
    const ctx = canvas.getContext('2d');
    const draw = () => {
      const s = Math.max(640 / img.width, 480 / img.height);
      const w = img.width * s;
      const h = img.height * s;
      ctx.drawImage(img, (640 - w) / 2, (480 - h) / 2, w, h);
    };
    draw();
    const stream = canvas.captureStream(30);
    setInterval(draw, 100);
    navigator.mediaDevices.getUserMedia = async () => stream;
  }

  async function startAR() {
    if (state.started) return;
    if (!THREE || !MindARThree) {
      showError('AR-движок не загрузился. Проверьте подключение к интернету и обновите страницу.');
      return;
    }
    el.startBtn.disabled = true;
    showLoading('Загружаем базу репродукций…');

    try {
      if (params.get('fakecam') === '1') await installFakeCamera();
      state.mindar = new MindARThree({
        container: el.container,
        imageTargetSrc: 'targets/paintings.mind',
        maxTrack: 1,
        uiLoading: 'no',
        uiScanning: 'no',
        uiError: 'no',
        filterMinCF: 0.0001,
        filterBeta: 0.001
      });
      state.mindar.renderer.setClearColor(0x000000, 0);
      buildScene();
      await state.mindar.start();
    } catch (error) {
      console.error(error);
      el.startBtn.disabled = false;
      showError('Не удалось запустить камеру. Разрешите доступ в настройках браузера ' +
        'и откройте страницу по HTTPS (или на localhost).');
      return;
    }

    state.started = true;
    hideScreens();
    show(el.reticle);
    setStatus(scanHint);
    startRenderLoop();
  }

  /* =========================================================
     Демонстрационный режим (без камеры)
     ========================================================= */

  // Демо повторяет AR-сцену на WebGL без камеры: то же полотно, рамка
  // и частицы; поворот и параллакс — перетаскиванием курсора/пальца.
  const demo = {
    renderer: null,
    scene: null,
    camera: null,
    group: null,
    effect: null,
    clock: new THREE.Clock()
  };

  function ensureDemoRenderer() {
    if (demo.renderer) return;
    demo.renderer = new THREE.WebGLRenderer({
      canvas: el.demoGl,
      alpha: true,
      antialias: true
    });
    demo.renderer.setClearColor(0x000000, 0);
    demo.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    demo.scene = new THREE.Scene();
    demo.camera = new THREE.PerspectiveCamera(38, 1, 0.1, 20);
    demo.camera.position.set(0, 0, 2.6);
    demo.group = new THREE.Group();
    demo.scene.add(demo.group);
  }

  function disposeObject(root) {
    root.traverse((node) => {
      if (node.geometry) node.geometry.dispose();
      const mat = node.material;
      if (!mat) return;
      if (mat.map) mat.map.dispose();
      if (mat.uniforms) {
        Object.values(mat.uniforms).forEach((u) => {
          if (u.value && u.value.isTexture) u.value.dispose();
        });
      }
      mat.dispose();
    });
  }

  function drawDemoPulse() {
    // короткая вспышка-подсветка при включении аудиогида
    if (el.demoGl.animate) {
      el.demoGl.animate(
        [{ filter: 'brightness(1)' }, { filter: 'brightness(1.35)' }, { filter: 'brightness(1)' }],
        { duration: 700, easing: 'ease-in-out' }
      );
    }
  }

  function resizeDemoCanvas() {
    const stage = el.demoStage;
    // На мобильном карточка-шторка раскрывается поверх сцены, поэтому резервируем
    // только высоту её нижней ручки; на десктопе — полную высоту открытой карточки.
    let sheetSpace = 20;
    if (!el.sheet.hidden) {
      const handleH = (el.sheetHandle && el.sheetHandle.offsetHeight) || 52;
      if (state.sheetOpen && !isMobileViewport()) {
        sheetSpace = el.sheet.offsetHeight + 24;
      } else {
        sheetSpace = handleH + 14;
      }
    }
    stage.style.paddingBottom = Math.min(stage.clientHeight * 0.52, sheetSpace) + 'px';

    const stageStyle = getComputedStyle(stage);
    const controls = stage.querySelector('.demo-stage__controls');
    const avail = stage.clientHeight
      - parseFloat(stageStyle.paddingTop)
      - parseFloat(stageStyle.paddingBottom)
      - (controls ? controls.offsetHeight + 16 : 0);
    stage.style.setProperty('--demo-avail', Math.max(120, Math.round(avail)) + 'px');

    const painting = PAINTINGS[state.demoIndex];
    const aspect = painting ? painting.aspect : 1.5;
    const stageW = stage.clientWidth
      - parseFloat(stageStyle.paddingLeft)
      - parseFloat(stageStyle.paddingRight);
    let ch = Math.max(120, avail);
    let cw = ch * aspect;
    const maxW = Math.min(stageW, 980);
    if (cw > maxW) { cw = maxW; ch = cw / aspect; }
    cw = Math.round(cw);
    ch = Math.round(ch);
    el.demoGl.style.width = cw + 'px';
    el.demoGl.style.height = ch + 'px';
    if (demo.renderer) {
      demo.renderer.setSize(cw, ch, false);
      demo.camera.aspect = cw / ch;
      // вертикальный угол подбираем с запасом под перспективу при повороте до 78°
      demo.camera.fov = 2 * Math.atan((1 / aspect) * 1.42 / (2 * 2.6)) * 180 / Math.PI;
      demo.camera.updateProjectionMatrix();
    }
  }

  function startDemoLoop() {
    demo.clock.getDelta();
    demo.renderer.setAnimationLoop(() => {
      demo.clock.getDelta();
      const t = demo.clock.elapsedTime;
      if (demo.effect) updateEffect(demo.effect, t, demo.camera);
      demo.renderer.render(demo.scene, demo.camera);
    });
  }

  function showDemo(index) {
    const i = Number.isInteger(index) ? index : state.demoIndex;
    state.demo = true;
    state.demoIndex = Math.max(0, Math.min(PAINTINGS.length - 1, i));
    state.current = null;

    if (state.mindar && state.started) {
      try { state.mindar.renderer.setAnimationLoop(null); } catch (e) { /* ignore */ }
    }
    clearOverlay();
    hideScreens();
    hide(el.reticle);
    hide(el.sheet);
    hide(el.errorScreen);
    show(el.demoStage);
    setStatus('Демонстрационный режим');

    ensureDemoRenderer();
    while (demo.group.children.length) {
      const child = demo.group.children[0];
      demo.group.remove(child);
      disposeObject(child);
    }
    demo.effect = null;
    state.drag.x = 0;
    state.drag.y = 0;
    state.zoom = MIN_ZOOM;
    resetGestureState();
    if (demo.camera) {
      demo.camera.zoom = MIN_ZOOM;
      demo.camera.updateProjectionMatrix();
    }

    const painting = PAINTINGS[state.demoIndex];
    el.demoCaption.textContent = '«' + painting.title + '» · ' + painting.year;

    const cfg = EFFECT_SETTINGS[painting.effect] || EFFECT_SETTINGS.epic;
    const h = 1 / painting.aspect;
    const frame = new THREE.Mesh(
      new THREE.PlaneGeometry(1.08, h * 1.08),
      new THREE.MeshBasicMaterial({
        map: makeFrameTexture(painting.accent),
        transparent: true,
        opacity: 0.9,
        blending: THREE.NormalBlending,
        depthWrite: false
      })
    );
    frame.position.z = 0.004;
    frame.renderOrder = 2;
    demo.group.add(frame);

    const particleFrame = createParticleFrame(cfg, h, prefersReduced);
    demo.group.add(particleFrame.points);
    demo.effect = {
      painting: painting,
      group: demo.group,
      frame: particleFrame,
      frameMesh: frame,
      particleBaseSize: particleFrame.material.size,
      plane: null,
      lenticular: null,
      appearStart: demo.clock.elapsedTime,
      tilt: new THREE.Vector2(0, 0),
      zoom: MIN_ZOOM
    };

    const build = painting.depth
      ? createLenticular(painting, demo.renderer)
      : createPlainPlane(painting, demo.renderer);
    build.then((plane) => {
      plane.mesh.position.z = 0.001;
      demo.group.add(plane.mesh);
      demo.effect.plane = plane;
      if (painting.depth) demo.effect.lenticular = plane;
      resizeDemoCanvas();
    }).catch((error) => {
      console.warn('Не удалось загрузить полотно «' + painting.title + '»', error);
    });

    resizeDemoCanvas();
    startDemoLoop();
    openSheet(painting);
  }

  function hideDemo() {
    state.demo = false;
    state.zoom = MIN_ZOOM;
    resetGestureState();
    if (demo.camera) {
      demo.camera.zoom = MIN_ZOOM;
      demo.camera.updateProjectionMatrix();
    }
    if (demo.renderer) demo.renderer.setAnimationLoop(null);
    hide(el.demoStage);
    hideSheet();
    clearOverlay();
    state.current = null;
    if (state.started) {
      show(el.reticle);
      setStatus(scanHint);
      startRenderLoop();
    } else {
      show(el.startScreen);
    }
  }

  // Поворот полотна, параллакс и приближение двумя пальцами (1×–3×).
  // Работает и в AR, и в демо; кнопки и карточка экспоната не перехватываются.
  const INTERACTIVE_UI_SELECTOR = 'button, a, .ar-sheet, .ar-top, .demo-stage__controls';
  const activePointers = new Map();
  let dragId = null;
  let dragLast = null;
  let dragMoved = 0;
  let lastTapTime = 0;
  let lastTapPos = null;
  let pinchActive = false;
  let pinchIds = null;
  let pinchLastDist = 0;
  let hadMultiTouch = false;

  function resetGestureState() {
    activePointers.clear();
    dragId = null;
    dragLast = null;
    dragMoved = 0;
    pinchActive = false;
    pinchIds = null;
    pinchLastDist = 0;
    hadMultiTouch = false;
  }

  function getPinchDistance() {
    if (!pinchIds) return 0;
    const a = activePointers.get(pinchIds[0]);
    const b = activePointers.get(pinchIds[1]);
    if (!a || !b) return 0;
    return Math.hypot(b.x - a.x, b.y - a.y);
  }

  function beginPinch() {
    const ids = Array.from(activePointers.keys());
    if (ids.length < 2) return;
    pinchIds = [ids[0], ids[1]];
    const dist = getPinchDistance();
    pinchLastDist = dist > 10 ? dist : 0;
    pinchActive = true;
    hadMultiTouch = true;
    dragId = null;
    dragLast = null;
    lastTapTime = 0;
    lastTapPos = null;
  }

  function isSceneGestureTarget(target) {
    if (!state.current && !state.demo) return false;
    const node = target && target.nodeType === 1 ? target : (target && target.parentElement);
    if (node && node.closest && node.closest(INTERACTIVE_UI_SELECTOR)) return false;
    return true;
  }

  window.addEventListener('pointerdown', (e) => {
    if (!isSceneGestureTarget(e.target)) return;
    if (sheetDrag.id !== null) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointers.size === 1) {
      hadMultiTouch = false;
      pinchActive = false;
      pinchIds = null;
      pinchLastDist = 0;
      dragId = e.pointerId;
      dragLast = { x: e.clientX, y: e.clientY };
      dragMoved = 0;
    } else if (activePointers.size === 2) {
      beginPinch();
    }
  });

  window.addEventListener('pointermove', (e) => {
    if (!activePointers.has(e.pointerId)) return;
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pinchActive && activePointers.size >= 2) {
      if (!pinchIds || !activePointers.has(pinchIds[0]) || !activePointers.has(pinchIds[1])) {
        beginPinch();
        return;
      }
      const dist = getPinchDistance();
      if (dist > 10) {
        if (pinchLastDist > 10) {
          state.zoom = THREE.MathUtils.clamp(
            state.zoom * (dist / pinchLastDist),
            MIN_ZOOM,
            MAX_ZOOM
          );
        }
        pinchLastDist = dist;
      }
      return;
    }

    if (dragId !== e.pointerId || !dragLast) return;
    const rawDx = e.clientX - dragLast.x;
    const rawDy = e.clientY - dragLast.y;
    dragMoved += Math.hypot(rawDx, rawDy);
    const dx = rawDx / Math.max(320, window.innerWidth) * 2.8;
    const dy = rawDy / Math.max(320, window.innerHeight) * 2.0;
    dragLast = { x: e.clientX, y: e.clientY };
    state.drag.x = THREE.MathUtils.clamp(state.drag.x + dx, -MAX_YAW, MAX_YAW);
    state.drag.y = THREE.MathUtils.clamp(state.drag.y + dy, -MAX_PITCH, MAX_PITCH);
  });

  function endDrag(e) {
    if (!activePointers.has(e.pointerId)) return;
    activePointers.delete(e.pointerId);

    if (activePointers.size >= 2) {
      if (pinchIds && (pinchIds[0] === e.pointerId || pinchIds[1] === e.pointerId)) {
        beginPinch();
      }
      return;
    }

    if (activePointers.size === 1) {
      pinchActive = false;
      pinchIds = null;
      pinchLastDist = 0;
      const [remId, remPos] = activePointers.entries().next().value;
      dragId = remId;
      dragLast = { x: remPos.x, y: remPos.y };
      dragMoved = 999; // завершение жеста двумя пальцами не считается тапом
      return;
    }

    // Все пальцы подняты
    if (e.type === 'pointerup' && !hadMultiTouch && dragId === e.pointerId) {
      if (dragMoved < 8) {
        const now = performance.now();
        const closeToPrev = !lastTapPos ||
          Math.hypot(e.clientX - lastTapPos.x, e.clientY - lastTapPos.y) < 80;
        if (now - lastTapTime < 320 && closeToPrev) {
          state.drag.x = 0;
          state.drag.y = 0;
          state.zoom = MIN_ZOOM;
          lastTapTime = 0;
          lastTapPos = null;
        } else {
          lastTapTime = now;
          lastTapPos = { x: e.clientX, y: e.clientY };
        }
      } else {
        lastTapTime = 0;
        lastTapPos = null;
      }
    }

    resetGestureState();
  }
  window.addEventListener('pointerup', endDrag);
  window.addEventListener('pointercancel', endDrag);
  window.addEventListener('blur', resetGestureState);

  // Блокируем нативный зум страницы в мобильных браузерах (особенно iOS Safari)
  // во время щипка двумя пальцами поверх AR-сцены, не мешая прокрутке шторки.
  function preventNativePinch(e) {
    if (!isSceneGestureTarget(e.target)) return;
    if (e.touches && e.touches.length < 2) return;
    e.preventDefault();
  }
  window.addEventListener('touchmove', preventNativePinch, { passive: false });
  window.addEventListener('gesturestart', preventNativePinch, { passive: false });
  window.addEventListener('gesturechange', preventNativePinch, { passive: false });

  // Поддержка щипка на тачпаде / колёсика мыши на десктопе (вне панелей и шторки)
  window.addEventListener('wheel', (e) => {
    if (!isSceneGestureTarget(e.target)) return;
    e.preventDefault();
    const factor = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.002));
    state.zoom = THREE.MathUtils.clamp(state.zoom * factor, MIN_ZOOM, MAX_ZOOM);
  }, { passive: false });

  /* =========================================================
     Свайп-шторка карточки экспоната (только GPU transform + opacity)
     ========================================================= */

  const sheetDrag = {
    id: null,
    fromBody: false,
    engaged: false,
    startX: 0,
    startY: 0,
    lastY: 0,
    lastTime: 0,
    velocity: 0,
    baseY: 0,
    maxY: 0,
    currentY: 0,
    moved: 0,
    rafId: 0,
    suppressClick: false
  };

  function flushSheetDragFrame() {
    sheetDrag.rafId = 0;
    if (!sheetDrag.engaged) return;
    applySheetFrame(sheetDrag.currentY, sheetDrag.maxY);
  }

  function scheduleSheetDragFrame() {
    if (!sheetDrag.rafId) {
      sheetDrag.rafId = requestAnimationFrame(flushSheetDragFrame);
    }
  }

  function startSheetDrag(e, fromBody) {
    if (el.sheet.hidden) return;
    if (activePointers.size > 0) return;
    if (fromBody) {
      if (!state.sheetOpen) return;
      if (e.target.closest('button, a')) return;
      if (el.sheetBody && el.sheetBody.scrollTop > 0) return;
    }
    const maxY = syncSheetMetrics();
    if (maxY <= 0) return;

    const currentY = THREE.MathUtils.clamp(
      readCurrentSheetY(state.sheetOpen ? 0 : maxY),
      0,
      maxY
    );

    sheetDrag.id = e.pointerId;
    sheetDrag.fromBody = fromBody;
    sheetDrag.engaged = !fromBody;
    sheetDrag.startX = e.clientX;
    sheetDrag.startY = e.clientY;
    sheetDrag.lastY = e.clientY;
    sheetDrag.lastTime = performance.now();
    sheetDrag.velocity = 0;
    sheetDrag.maxY = maxY;
    sheetDrag.baseY = currentY;
    sheetDrag.currentY = currentY;
    sheetDrag.moved = 0;

    if (!fromBody) {
      el.sheet.classList.add('is-dragging');
      applySheetFrame(currentY, maxY);
      if (el.sheetHandle.setPointerCapture) {
        try { el.sheetHandle.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      }
    }
  }

  function moveSheetDrag(e) {
    if (sheetDrag.id !== e.pointerId) return;
    const dx = e.clientX - sheetDrag.startX;
    const dy = e.clientY - sheetDrag.startY;
    sheetDrag.moved = Math.max(sheetDrag.moved, Math.hypot(dx, dy));

    if (!sheetDrag.engaged) {
      if (dy > 6 && Math.abs(dy) > Math.abs(dx)) {
        sheetDrag.engaged = true;
        sheetDrag.startY = e.clientY;
        sheetDrag.lastY = e.clientY;
        sheetDrag.lastTime = performance.now();
        el.sheet.classList.add('is-dragging');
        applySheetFrame(sheetDrag.baseY, sheetDrag.maxY);
      } else if (dy < -6 || Math.abs(dx) > 12) {
        sheetDrag.id = null;
        return;
      } else {
        return;
      }
    }

    const now = performance.now();
    const dt = now - sheetDrag.lastTime;
    if (dt >= 4) {
      sheetDrag.velocity = (e.clientY - sheetDrag.lastY) / dt;
      sheetDrag.lastY = e.clientY;
      sheetDrag.lastTime = now;
    }

    sheetDrag.currentY = THREE.MathUtils.clamp(
      sheetDrag.baseY + (e.clientY - sheetDrag.startY),
      0,
      sheetDrag.maxY
    );
    scheduleSheetDragFrame();
  }

  function endSheetDrag(e) {
    if (sheetDrag.id !== e.pointerId) return;
    const wasEngaged = sheetDrag.engaged;
    const wasFromBody = sheetDrag.fromBody;
    const moved = sheetDrag.moved;
    const velocity = sheetDrag.velocity;
    const currentY = sheetDrag.currentY;
    const maxY = sheetDrag.maxY;

    if (sheetDrag.rafId) {
      cancelAnimationFrame(sheetDrag.rafId);
      sheetDrag.rafId = 0;
    }
    if (wasEngaged) {
      applySheetFrame(currentY, maxY);
      void el.sheet.offsetHeight;
    }

    sheetDrag.id = null;
    sheetDrag.engaged = false;
    el.sheet.classList.remove('is-dragging');

    if (!wasEngaged) return;

    if (!wasFromBody) {
      sheetDrag.suppressClick = true;
      setTimeout(() => { sheetDrag.suppressClick = false; }, 160);
    }

    if (!wasFromBody && moved < 8) {
      setSheetOpen(!state.sheetOpen);
      return;
    }

    let open = state.sheetOpen;
    if (velocity < -0.28) {
      open = true;
    } else if (velocity > 0.28) {
      open = false;
    } else if (state.sheetOpen) {
      open = currentY < Math.min(maxY * 0.28, 90);
    } else {
      open = (maxY - currentY) > Math.min(maxY * 0.22, 64);
    }
    setSheetOpen(open);
  }

  if (el.sheetHandle) {
    el.sheetHandle.addEventListener('pointerdown', (e) => startSheetDrag(e, false));
    el.sheetHandle.addEventListener('click', () => {
      if (sheetDrag.suppressClick) return;
      setSheetOpen(!state.sheetOpen);
    });
  }
  if (el.sheetBody) {
    el.sheetBody.addEventListener('pointerdown', (e) => startSheetDrag(e, true));
  }
  if (el.sheet) {
    el.sheet.addEventListener('touchmove', (e) => {
      if (sheetDrag.id !== null && sheetDrag.engaged) {
        e.preventDefault();
      }
    }, { passive: false });
  }
  window.addEventListener('pointermove', moveSheetDrag, { passive: true });
  window.addEventListener('pointerup', endSheetDrag);
  window.addEventListener('pointercancel', endSheetDrag);

  /* =========================================================
     Обработчики
     ========================================================= */

  el.startBtn.addEventListener('click', startAR);

  el.demoStartBtn.addEventListener('click', () => showDemo(Number(params.get('target')) || 0));
  el.errorDemoBtn.addEventListener('click', () => showDemo(0));

  el.demoPrev.addEventListener('click', () => showDemo(state.demoIndex - 1));
  el.demoNext.addEventListener('click', () => showDemo(state.demoIndex + 1));
  el.demoExit.addEventListener('click', hideDemo);

  el.guideBtn.addEventListener('click', () => {
    const painting = state.current || PAINTINGS[state.demoIndex];
    if (painting) toggleSpeech(painting);
  });

  el.helpBtn.addEventListener('click', () => {
    toast('Поворачивайте картину пальцем, приближайте двумя пальцами, двойное касание сбрасывает вид. Нижняя стрелка открывает описание', 5600);
  });

  function handleViewportChange() {
    if (!el.sheet.hidden) setSheetOpen(state.sheetOpen, true);
    if (state.demo) resizeDemoCanvas();
    if (state.started) resizeOverlay();
  }

  window.addEventListener('resize', handleViewportChange);
  window.addEventListener('orientationchange', () => {
    setTimeout(handleViewportChange, 80);
    setTimeout(handleViewportChange, 260);
  });
  window.addEventListener('pagehide', stopSpeech);

  // Предзагрузка голосов синтеза речи (в некоторых браузерах они приходят асинхронно)
  if (window.speechSynthesis) window.speechSynthesis.getVoices();

  // Карточка картины, выбранной на лендинге (кнопка «Оживить в AR»)
  if (preselected) {
    el.selectedThumb.src = preselected.thumb;
    el.selectedThumb.alt = '«' + preselected.title + '»';
    el.selectedTitle.textContent =
      '«' + preselected.title + '», ' + preselected.author + ', ' + preselected.year;
    show(el.selectedPainting);
    setStatus(scanHint);
  }

  // Автозапуск демо по ссылке ?demo=1
  if (params.get('demo') === '1') {
    showDemo(Number(params.get('target')) || 0);
  }
})();