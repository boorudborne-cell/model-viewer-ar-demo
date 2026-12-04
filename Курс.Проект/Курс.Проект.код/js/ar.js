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
    sheetBody: document.getElementById('sheetBody'),
    sheetTitle: document.getElementById('sheetTitle'),
    sheetMeta: document.getElementById('sheetMeta'),
    sheetTechnique: document.getElementById('sheetTechnique'),
    sheetSize: document.getElementById('sheetSize'),
    sheetMuseum: document.getElementById('sheetMuseum'),
    sheetText: document.getElementById('sheetText'),
    sheetClose: document.getElementById('sheetClose'),
    guideBtn: document.getElementById('guideBtn'),
    shotBtn: document.getElementById('shotBtn'),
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
    sheetOpen: false,
    sheetPaintingId: null,
    sheetTimer: 0,
    captureRequested: false,
    speech: null,
    toastTimer: 0,
    t: 0,
    drag: { x: 0, y: 0 }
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
    if (!el.sheet || !el.sheetHandle || el.sheet.hidden) return;
    const handleH = Math.ceil(el.sheetHandle.offsetHeight || 52);
    el.sheet.style.setProperty('--sheet-handle-h', handleH + 'px');
  }

  function setSheetOpen(open) {
    state.sheetOpen = Boolean(open);
    el.sheet.classList.toggle('is-open', state.sheetOpen);
    el.sheet.style.removeProperty('--sheet-y');
    el.sheet.setAttribute('aria-expanded', String(state.sheetOpen));
    if (el.sheetHandle) {
      el.sheetHandle.setAttribute('aria-expanded', String(state.sheetOpen));
      el.sheetHandle.setAttribute(
        'aria-label',
        state.sheetOpen ? 'Свернуть информацию о картине' : 'Развернуть информацию о картине'
      );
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
    syncSheetMetrics();
    setSheetOpen(!isMobileViewport());
    if (state.demo) requestAnimationFrame(resizeDemoCanvas);
  }

  function collapseSheet() {
    setSheetOpen(false);
  }

  function hideSheet() {
    setSheetOpen(false);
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
      config: cfg,
      height: h,
      plane: null,
      lenticular: null,
      appearStart: null,
      tilt: new THREE.Vector2(0, 0)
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
    effect.baseScale = overlay.fit;
    effect.appearStart = state.t;
    effect.tilt.set(0, 0);
    state.drag.x = 0;
    state.drag.y = 0;
    resizeOverlay();
  }

  function onTargetLost(painting) {
    if (state.current !== painting) return;
    // полотно остаётся на экране: оно больше не привязано к мишени
    setStatus('Картина на экране — поворачивайте её пальцем');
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
      antialias: true,
      preserveDrawingBuffer: true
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
    if (!overlay.group) return;
    while (overlay.group.children.length) overlay.group.remove(overlay.group.children[0]);
  }

  function composeShot(rendererCanvas, video, overlayCanvas) {
    const width = rendererCanvas.width;
    const height = rendererCanvas.height;
    const out = document.createElement('canvas');
    out.width = width;
    out.height = height;
    const ctx = out.getContext('2d');
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, width, height);

    // фон: кадр камеры с заполнением по принципу cover
    if (video && video.videoWidth) {
      const scale = Math.max(width / video.videoWidth, height / video.videoHeight);
      const w = video.videoWidth * scale;
      const h = video.videoHeight * scale;
      ctx.drawImage(video, (width - w) / 2, (height - h) / 2, w, h);
    }

    ctx.drawImage(rendererCanvas, 0, 0, width, height);
    if (overlayCanvas) ctx.drawImage(overlayCanvas, 0, 0, width, height);

    // подпись
    const barHeight = Math.round(height * 0.09);
    const gradient = ctx.createLinearGradient(0, height - barHeight * 2, 0, height);
    gradient.addColorStop(0, 'rgba(0,0,0,0)');
    gradient.addColorStop(1, 'rgba(0,0,0,.72)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, height - barHeight * 2, width, barHeight * 2);
    ctx.fillStyle = '#f2ead9';
    ctx.font = Math.round(height * 0.026) + 'px Georgia, serif';
    ctx.textAlign = 'center';
    const painting = state.current || PAINTINGS[state.demoIndex];
    if (painting) {
      ctx.fillText('«' + painting.title + '», ' + painting.author + ', ' + painting.year,
        width / 2, height - barHeight * 0.55);
    }
    return out;
  }

  function saveShot() {
    const painting = state.current || (state.demo ? PAINTINGS[state.demoIndex] : null);
    if (!painting) {
      toast('Сначала наведите камеру на картину');
      return;
    }
    const canvas = state.demo
      ? composeShot(demo.renderer.domElement, null)
      : composeShot(state.mindar.renderer.domElement, state.mindar.video, overlay.canvas);
    const link = document.createElement('a');
    link.download = 'ozhivshie-kartiny-' + painting.id + '.png';
    link.href = canvas.toDataURL('image/png');
    link.click();
    toast('Снимок сохранён');
  }

  function startRenderLoop() {
    const clock = new THREE.Clock();
    const renderer = state.mindar.renderer;
    const { scene, camera } = state.mindar;

    renderer.setAnimationLoop(() => {
      clock.getDelta();
      const t = clock.elapsedTime;
      state.t = t;
      for (let i = 0; i < state.effects.length; i++) {
        updateEffect(state.effects[i], t, overlay.camera);
      }
      renderer.render(scene, camera);
      if (overlay.renderer) overlay.renderer.render(overlay.scene, overlay.camera);
      if (state.captureRequested) {
        state.captureRequested = false;
        try {
          const shot = composeShot(renderer.domElement, state.mindar.video, overlay.canvas);
          const link = document.createElement('a');
          const painting = state.current || PAINTINGS[0];
          link.download = 'ozhivshie-kartiny-' + painting.id + '.png';
          link.href = shot.toDataURL('image/png');
          link.click();
          toast('Снимок сохранён');
        } catch (e) {
          toast('Не удалось сделать снимок');
        }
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
      antialias: true,
      preserveDrawingBuffer: true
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
      plane: null,
      lenticular: null,
      appearStart: demo.clock.elapsedTime,
      tilt: new THREE.Vector2(0, 0)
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

  // Поворот полотна и параллакс — перетаскиванием пальца/курсора по экрану.
  // Работает и в AR, и в демо; кнопки и карточка экспоната не перехватываются.
  let dragId = null;
  let dragLast = null;
  let dragMoved = 0;
  let lastTapTime = 0;

  window.addEventListener('pointerdown', (e) => {
    if (!state.current && !state.demo) return;
    if (e.target.closest('button, a, .ar-sheet, .ar-top, .demo-stage__controls')) return;
    dragId = e.pointerId;
    dragLast = { x: e.clientX, y: e.clientY };
    dragMoved = 0;
  });

  window.addEventListener('pointermove', (e) => {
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
    if (dragId !== e.pointerId) return;
    if (dragMoved < 8) {
      const now = performance.now();
      if (now - lastTapTime < 320) {
        state.drag.x = 0;
        state.drag.y = 0;
        lastTapTime = 0;
      } else {
        lastTapTime = now;
      }
    }
    dragId = null;
    dragLast = null;
  }
  window.addEventListener('pointerup', endDrag);
  window.addEventListener('pointercancel', endDrag);

  /* =========================================================
     Свайп-шторка карточки экспоната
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
    suppressClick: false
  };

  function getSheetMaxY() {
    if (!el.sheet || !el.sheetHandle) return 0;
    return Math.max(0, el.sheet.offsetHeight - el.sheetHandle.offsetHeight);
  }

  function startSheetDrag(e, fromBody) {
    if (el.sheet.hidden) return;
    if (fromBody) {
      if (!state.sheetOpen) return;
      if (e.target.closest('button, a')) return;
      if (el.sheetBody && el.sheetBody.scrollTop > 0) return;
    }
    syncSheetMetrics();
    const maxY = getSheetMaxY();
    if (maxY <= 0) return;

    sheetDrag.id = e.pointerId;
    sheetDrag.fromBody = fromBody;
    sheetDrag.engaged = !fromBody;
    sheetDrag.startX = e.clientX;
    sheetDrag.startY = e.clientY;
    sheetDrag.lastY = e.clientY;
    sheetDrag.lastTime = performance.now();
    sheetDrag.velocity = 0;
    sheetDrag.maxY = maxY;
    sheetDrag.baseY = state.sheetOpen ? 0 : maxY;
    sheetDrag.currentY = sheetDrag.baseY;
    sheetDrag.moved = 0;

    if (!fromBody && el.sheetHandle.setPointerCapture) {
      try { el.sheetHandle.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    }
  }

  function moveSheetDrag(e) {
    if (sheetDrag.id !== e.pointerId) return;
    const dx = e.clientX - sheetDrag.startX;
    const dy = e.clientY - sheetDrag.startY;
    sheetDrag.moved = Math.max(sheetDrag.moved, Math.hypot(dx, dy));

    if (!sheetDrag.engaged) {
      if (dy > 8 && Math.abs(dy) > Math.abs(dx)) {
        sheetDrag.engaged = true;
        sheetDrag.startY = e.clientY;
      } else if (dy < -8 || Math.abs(dx) > 12) {
        sheetDrag.id = null;
        return;
      } else {
        return;
      }
    }

    if (sheetDrag.moved > 4) {
      el.sheet.classList.add('is-dragging');
    }

    const now = performance.now();
    const dt = now - sheetDrag.lastTime;
    if (dt > 0) {
      sheetDrag.velocity = (e.clientY - sheetDrag.lastY) / dt;
      sheetDrag.lastY = e.clientY;
      sheetDrag.lastTime = now;
    }

    const nextY = THREE.MathUtils.clamp(
      sheetDrag.baseY + (e.clientY - sheetDrag.startY),
      0,
      sheetDrag.maxY
    );
    sheetDrag.currentY = nextY;
    el.sheet.style.setProperty('--sheet-y', Math.round(nextY) + 'px');
  }

  function endSheetDrag(e) {
    if (sheetDrag.id !== e.pointerId) return;
    const wasEngaged = sheetDrag.engaged;
    const wasFromBody = sheetDrag.fromBody;
    const moved = sheetDrag.moved;
    const velocity = sheetDrag.velocity;
    const currentY = sheetDrag.currentY;
    const maxY = sheetDrag.maxY;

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
    if (velocity < -0.32) {
      open = true;
    } else if (velocity > 0.32) {
      open = false;
    } else if (state.sheetOpen) {
      open = currentY < Math.min(maxY * 0.25, 84);
    } else {
      open = (maxY - currentY) > Math.min(maxY * 0.2, 56);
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
  window.addEventListener('pointermove', moveSheetDrag);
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

  el.sheetClose.addEventListener('click', collapseSheet);

  el.guideBtn.addEventListener('click', () => {
    const painting = state.current || PAINTINGS[state.demoIndex];
    if (painting) toggleSpeech(painting);
  });

  el.shotBtn.addEventListener('click', () => {
    if (state.demo) saveShot();
    else state.captureRequested = true;
  });

  el.helpBtn.addEventListener('click', () => {
    toast('Наведите камеру на картину: она проявится на экране. Потяните нижнюю стрелку вверх для описания и аудиогида', 5200);
  });

  function handleViewportChange() {
    syncSheetMetrics();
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