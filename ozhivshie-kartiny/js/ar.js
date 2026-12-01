/**
 * «Ожившие картины» — AR-режим.
 *
 * Логика:
 *  1. Пользователь нажимает «Начать» — создаётся сцена MindAR + Three.js.
 *  2. Для каждой репродукции добавляется якорь (anchor) с эффектом:
 *     рамка-свечение и система частиц, подобранная под сюжет картины.
 *  3. При распознавании показывается карточка экспоната, доступны
 *     аудиогид (Web Speech API) и снимок (композит камеры и WebGL-слоя).
 *  4. Если камера недоступна — демонстрационный режим с тем же эффектом
 *     поверх статичного изображения.
 */
import * as THREE from 'three';
import { MindARThree } from '../vendor/mindar-image-three.prod.js';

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
    sheetTitle: document.getElementById('sheetTitle'),
    sheetMeta: document.getElementById('sheetMeta'),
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
    demoImage: document.getElementById('demoImage'),
    demoFx: document.getElementById('demoFx'),
    demoCaption: document.getElementById('demoCaption'),
    demoPrev: document.getElementById('demoPrev'),
    demoNext: document.getElementById('demoNext'),
    demoExit: document.getElementById('demoExit'),
    demoBtn: document.getElementById('demoBtn'),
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
    sheetTimer: 0,
    captureRequested: false,
    speech: null,
    toastTimer: 0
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

  function openSheet(painting) {
    el.sheetTitle.textContent = '«' + painting.title + '»';
    el.sheetMeta.textContent = painting.author + ', ' + painting.year + ' · ' + painting.technique;
    el.sheetText.textContent = painting.description;
    el.guideBtn.textContent = '▶ Аудиогид';
    show(el.sheet);
    if (state.demo) requestAnimationFrame(resizeDemoCanvas);
  }

  function closeSheet() {
    hide(el.sheet);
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
    window.speechSynthesis.speak(utterance);
    if (state.demo) drawDemoPulse();
  }

  /* =========================================================
     MindAR + Three.js
     ========================================================= */

  function makeGlowTexture(color) {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d');
    const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    grad.addColorStop(0, color);
    grad.addColorStop(0.45, color.replace('1)', '0.55)'));
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
    const texture = new THREE.CanvasTexture(canvas);
    texture.needsUpdate = true;
    return texture;
  }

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

  const EFFECT_SETTINGS = {
    sea: { color: 'rgba(150, 220, 255, 1)', count: 320, size: 0.028, spread: 0.9, speed: 0.12, drift: 0.22 },
    forest: { color: 'rgba(255, 226, 170, 1)', count: 180, size: 0.060, spread: 1.0, speed: 0.05, drift: 0.12 },
    epic: { color: 'rgba(255, 205, 90, 1)', count: 240, size: 0.018, spread: 0.85, speed: 0.10, drift: 0.18 },
    sand: { color: 'rgba(214, 196, 168, 1)', count: 240, size: 0.045, spread: 1.0, speed: 0.06, drift: 0.28 },
    arena: { color: 'rgba(255, 150, 90, 1)', count: 280, size: 0.022, spread: 0.9, speed: 0.16, drift: 0.25 }
  };

  const DEMO_COLORS = {
    sea: '150,220,255',
    forest: '255,226,170',
    epic: '255,205,90',
    sand: '214,196,168',
    arena: '255,150,90'
  };

  function createEffect(painting) {
    const cfg = EFFECT_SETTINGS[painting.effect] || EFFECT_SETTINGS.epic;
    const h = 1 / painting.aspect;
    const group = new THREE.Group();

    const frame = new THREE.Mesh(
      new THREE.PlaneGeometry(1.08, h * 1.08),
      new THREE.MeshBasicMaterial({
        map: makeFrameTexture(painting.accent),
        transparent: true,
        opacity: 0.75,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      })
    );
    frame.position.z = 0.004;
    group.add(frame);

    const sprite = makeGlowTexture(cfg.color);
    const count = prefersReduced ? Math.round(cfg.count / 3) : cfg.count;
    const positions = new Float32Array(count * 3);
    const seeds = new Float32Array(count);

    for (let i = 0; i < count; i++) {
      positions[i * 3] = (Math.random() - 0.5) * cfg.spread;
      positions[i * 3 + 1] = (Math.random() - 0.5) * h * 1.05;
      positions[i * 3 + 2] = (Math.random() - 0.5) * 0.18 + 0.02;
      seeds[i] = Math.random() * Math.PI * 2;
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));

    const material = new THREE.PointsMaterial({
      size: cfg.size,
      map: sprite,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      color: 0xffffff
    });

    const points = new THREE.Points(geometry, material);
    group.add(points);

    return {
      painting: painting,
      group: group,
      points: points,
      material: material,
      geometry: geometry,
      seeds: seeds,
      config: cfg,
      height: h
    };
  }

  function updateEffect(effect, time) {
    const pos = effect.geometry.attributes.position;
    const arr = pos.array;
    const cfg = effect.config;
    const h = effect.height;
    const count = arr.length / 3;

    for (let i = 0; i < count; i++) {
      const seed = effect.seeds[i];
      if (effect.painting.effect === 'sea') {
        arr[i * 3 + 1] += cfg.speed * 0.012;
        if (arr[i * 3 + 1] > h * 0.55) arr[i * 3 + 1] = -h * 0.55;
        arr[i * 3] += Math.sin(time * 1.4 + seed) * 0.0012;
      } else if (effect.painting.effect === 'forest') {
        arr[i * 3] += cfg.drift * 0.0035;
        if (arr[i * 3] > 0.55) arr[i * 3] = -0.55;
        arr[i * 3 + 1] += Math.sin(time * 0.5 + seed) * 0.0006;
      } else if (effect.painting.effect === 'sand') {
        arr[i * 3] += cfg.drift * 0.004;
        if (arr[i * 3] > 0.55) arr[i * 3] = -0.55;
        arr[i * 3 + 1] -= cfg.speed * 0.008;
        if (arr[i * 3 + 1] < -h * 0.55) arr[i * 3 + 1] = h * 0.55;
        arr[i * 3 + 2] += Math.sin(time * 0.7 + seed) * 0.0004;
      } else {
        arr[i * 3 + 1] += cfg.speed * 0.006;
        if (arr[i * 3 + 1] > h * 0.55) arr[i * 3 + 1] = -h * 0.55;
        arr[i * 3] += Math.cos(time * 1.1 + seed) * 0.0009;
      }
    }
    pos.needsUpdate = true;

    // мерцание частиц
    const base = effect.painting.effect === 'forest' ? 0.45
      : effect.painting.effect === 'sand' ? 0.6 : 0.8;
    effect.material.opacity = base + Math.sin(time * 2 + effect.seeds[0]) * 0.12;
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
      anchor.group.add(effect.group);

      anchor.onTargetFound = () => onTargetFound(painting);
      anchor.onTargetLost = () => onTargetLost(painting);

      state.effects.push(effect);
    });
  }

  function onTargetFound(painting) {
    state.current = painting;
    hide(el.reticle);
    setStatus('Распознано: «' + painting.title + '»');
    openSheet(painting);
    if (navigator.vibrate) navigator.vibrate(50);
  }

  function onTargetLost(painting) {
    if (state.current !== painting) return;
    state.current = null;
    show(el.reticle);
    setStatus(scanHint);
  }

  function composeShot(sourceCanvas) {
    const rendererCanvas = state.mindar
      ? state.mindar.renderer.domElement
      : sourceCanvas;
    const video = state.mindar ? state.mindar.video : null;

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
    let canvas;
    if (state.demo) {
      // снимок демо-сцены: изображение + эффекты
      const img = el.demoImage;
      const fx = el.demoFx;
      const base = document.createElement('canvas');
      base.width = img.naturalWidth || 1280;
      base.height = img.naturalHeight || 845;
      const bctx = base.getContext('2d');
      bctx.drawImage(img, 0, 0, base.width, base.height);
      bctx.drawImage(fx, 0, 0, base.width, base.height);
      canvas = base;
    } else {
      canvas = composeShot();
    }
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
      const t = clock.getElapsedTime();
      for (let i = 0; i < state.effects.length; i++) {
        updateEffect(state.effects[i], t);
      }
      renderer.render(scene, camera);
      if (state.captureRequested) {
        state.captureRequested = false;
        try {
          const shot = composeShot();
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

  async function startAR() {
    if (state.started) return;
    if (!THREE || !MindARThree) {
      showError('AR-движок не загрузился. Проверьте подключение к интернету и обновите страницу.');
      return;
    }
    el.startBtn.disabled = true;
    showLoading('Загружаем базу репродукций…');

    try {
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

  const demoParticles = [];
  let demoRaf = 0;
  let demoSprite = null;

  function makeDemoSprite(color) {
    const size = 64;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d');
    const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    grad.addColorStop(0, 'rgba(' + color + ',1)');
    grad.addColorStop(0.35, 'rgba(' + color + ',.55)');
    grad.addColorStop(1, 'rgba(' + color + ',0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
    return canvas;
  }

  function spawnDemoParticles(painting) {
    demoParticles.length = 0;
    const cfg = EFFECT_SETTINGS[painting.effect] || EFFECT_SETTINGS.epic;
    const soft = painting.effect === 'forest' || painting.effect === 'sand';
    const count = prefersReduced ? 40 : Math.min(cfg.count, 160);
    const color = DEMO_COLORS[painting.effect] || DEMO_COLORS.epic;
    demoSprite = makeDemoSprite(color);
    for (let i = 0; i < count; i++) {
      demoParticles.push({
        x: Math.random(),
        y: Math.random(),
        r: Math.random() * 2 + (soft ? 16 : 2.4),
        v: cfg.speed * (Math.random() * 1.6 + 0.4),
        p: Math.random() * Math.PI * 2,
        a: Math.random() * 0.5 + 0.35
      });
    }
  }

  function drawDemo() {
    const canvas = el.demoFx;
    const ctx = canvas.getContext('2d');
    const painting = PAINTINGS[state.demoIndex];
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'lighter';

    const effect = painting ? painting.effect : 'epic';
    const soft = effect === 'forest' || effect === 'sand';
    const falls = effect === 'sand';
    const time = performance.now() / 1000;

    demoParticles.forEach((p) => {
      const phase = (time * p.v) % 1;
      let y = falls ? p.y + phase : p.y - phase;
      if (y < 0) y += 1;
      if (y > 1) y -= 1;
      const x = p.x + Math.sin(time * 0.8 + p.p) * (soft ? 0.02 : 0.008);
      const radius = p.r * (soft ? 1.6 : 1);
      let alpha;
      if (soft) {
        alpha = p.a * 0.35;
      } else {
        alpha = p.a * (0.6 + 0.4 * Math.sin(time * 2 + p.p));
      }
      ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
      if (demoSprite) {
        ctx.drawImage(demoSprite, x * w - radius, y * h - radius, radius * 2, radius * 2);
      }
    });
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    demoRaf = requestAnimationFrame(drawDemo);
  }

  function drawDemoPulse() {
    // короткая вспышка-подсветка при включении аудиогида
    el.demoFx.animate(
      [{ filter: 'brightness(1)' }, { filter: 'brightness(1.35)' }, { filter: 'brightness(1)' }],
      { duration: 700, easing: 'ease-in-out' }
    );
  }

  function resizeDemoCanvas() {
    const stage = el.demoStage;
    // Нижний отступ — по реальной высоте карточки экспоната, иначе на узких экранах
    // она перекрывает подписи и часть изображения.
    const sheetSpace = !el.sheet.hidden ? el.sheet.offsetHeight + 20 : 20;
    stage.style.paddingBottom = Math.min(stage.clientHeight * 0.55, sheetSpace) + 'px';

    const stageStyle = getComputedStyle(stage);
    const controls = stage.querySelector('.demo-stage__controls');
    const avail = stage.clientHeight
      - parseFloat(stageStyle.paddingTop)
      - parseFloat(stageStyle.paddingBottom)
      - (controls ? controls.offsetHeight + 16 : 0);
    stage.style.setProperty('--demo-avail', Math.max(120, Math.round(avail)) + 'px');

    const rect = el.demoImage.getBoundingClientRect();
    el.demoFx.width = Math.max(1, Math.round(rect.width));
    el.demoFx.height = Math.max(1, Math.round(rect.height));
  }

  function showDemo(index) {
    const i = Number.isInteger(index) ? index : state.demoIndex;
    state.demo = true;
    state.demoIndex = Math.max(0, Math.min(PAINTINGS.length - 1, i));
    state.current = null;

    if (state.mindar && state.started) {
      try { state.mindar.renderer.setAnimationLoop(null); } catch (e) { /* ignore */ }
    }
    hideScreens();
    hide(el.reticle);
    hide(el.sheet);
    hide(el.errorScreen);
    show(el.demoStage);
    setStatus('Демонстрационный режим');

    const painting = PAINTINGS[state.demoIndex];
    el.demoImage.src = painting.image;
    el.demoImage.alt = '«' + painting.title + '», ' + painting.author;
    el.demoCaption.textContent = '«' + painting.title + '» · ' + painting.year;

    const start = () => {
      resizeDemoCanvas();
      spawnDemoParticles(painting);
      cancelAnimationFrame(demoRaf);
      drawDemo();
    };
    if (el.demoImage.complete) start();
    else el.demoImage.onload = start;

    openSheet(painting);
  }

  function hideDemo() {
    state.demo = false;
    cancelAnimationFrame(demoRaf);
    hide(el.demoStage);
    closeSheet();
    if (state.started) {
      show(el.reticle);
      setStatus(scanHint);
      startRenderLoop();
    } else {
      show(el.startScreen);
    }
  }

  /* =========================================================
     Обработчики
     ========================================================= */

  el.startBtn.addEventListener('click', startAR);

  el.demoStartBtn.addEventListener('click', () => showDemo(Number(params.get('target')) || 0));
  el.errorDemoBtn.addEventListener('click', () => showDemo(0));
  el.demoBtn.addEventListener('click', () => {
    if (state.demo) hideDemo();
    else showDemo(Number(params.get('target')) || 0);
  });

  el.demoPrev.addEventListener('click', () => showDemo(state.demoIndex - 1));
  el.demoNext.addEventListener('click', () => showDemo(state.demoIndex + 1));
  el.demoExit.addEventListener('click', hideDemo);

  el.sheetClose.addEventListener('click', closeSheet);

  el.guideBtn.addEventListener('click', () => {
    const painting = state.current || PAINTINGS[state.demoIndex];
    if (painting) toggleSpeech(painting);
  });

  el.shotBtn.addEventListener('click', () => {
    if (state.demo) saveShot();
    else state.captureRequested = true;
  });

  el.helpBtn.addEventListener('click', () => {
    toast('Держите камеру на расстоянии 1–1,5 м, картина должна целиком попадать в кадр', 4200);
  });

  window.addEventListener('resize', () => {
    if (state.demo) resizeDemoCanvas();
  });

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