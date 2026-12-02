/**
 * «Ожившие картины» — AR-режим.
 *
 * Логика:
 *  1. Пользователь нажимает «Начать» — создаётся сцена MindAR + Three.js.
 *  2. Для каждой репродукции добавляется якорь (anchor) с эффектом:
 *     полотно с лентикулярным объёмом (при наличии карты глубины),
 *     рамка-свечение и частицы, собранные в рамку вокруг полотна.
 *  3. При распознавании показывается карточка экспоната, доступны
 *     аудиогид (Web Speech API) и снимок (композит камеры и WebGL-слоя).
 *  4. Если камера недоступна — демонстрационный режим с тем же эффектом
 *     поверх статичного изображения.
 */
import * as THREE from 'three';
import { MindARThree } from '../vendor/mindar-image-three.prod.js';
import {
  createLenticular, createPlainPlane, createParticleFrame, updateParticleFrame
} from './lenticular.js?v=20261202a';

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
        opacity: 0.75,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      })
    );
    frame.position.z = 0.004;
    group.add(frame);

    const particleFrame = createParticleFrame(cfg, h, prefersReduced);
    group.add(particleFrame.points);

    const effect = {
      painting: painting,
      group: group,
      frame: particleFrame,
      config: cfg,
      height: h,
      anchor: null,
      lenticular: null,
      tilt: new THREE.Vector2(0, 0)
    };

    // Полотно поверх мишени: с лентикулярным объёмом при наличии карты
    // глубины, иначе обычная плоскость. Частицы остаются рамкой вокруг.
    const build = painting.depth ? createLenticular(painting) : createPlainPlane(painting);
    build.then((plane) => {
      plane.mesh.position.z = 0.001;
      group.add(plane.mesh);
      if (plane.uniforms) effect.lenticular = plane;
    }).catch((error) => {
      console.warn('Не удалось загрузить полотно «' + painting.title + '»', error);
    });

    return effect;
  }

  const _camPos = new THREE.Vector3();

  function updateEffect(effect, time, dt, camera) {
    updateParticleFrame(effect.frame, time, dt);

    if (!effect.lenticular || !effect.anchor || !camera) return;

    // наклон камеры в локальных координатах мишени → сглаженный параллакс
    effect.anchor.group.updateWorldMatrix(true, false);
    camera.getWorldPosition(_camPos);
    effect.anchor.group.worldToLocal(_camPos);
    const z = Math.max(0.35, _camPos.z);
    const tx = THREE.MathUtils.clamp(_camPos.x / z, -0.7, 0.7);
    const ty = THREE.MathUtils.clamp(_camPos.y / z, -0.7, 0.7);
    effect.tilt.x += (tx - effect.tilt.x) * 0.08;
    effect.tilt.y += (ty - effect.tilt.y) * 0.08;

    const u = effect.lenticular.uniforms;
    u.uTilt.value.set(
      effect.tilt.x + Math.sin(time * 0.45) * 0.05,
      effect.tilt.y + Math.cos(time * 0.33) * 0.035
    );
    u.uTime.value = time;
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
      effect.anchor = anchor;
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

  function composeShot(rendererCanvas, video) {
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
    const canvas = state.demo
      ? composeShot(demo.renderer.domElement, null)
      : composeShot(state.mindar.renderer.domElement, state.mindar.video);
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
      const dt = Math.min(clock.getDelta(), 0.05);
      const t = clock.elapsedTime;
      for (let i = 0; i < state.effects.length; i++) {
        updateEffect(state.effects[i], t, dt, camera);
      }
      renderer.render(scene, camera);
      if (state.captureRequested) {
        state.captureRequested = false;
        try {
          const shot = composeShot(renderer.domElement, state.mindar.video);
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

  // Демо повторяет AR-сцену на WebGL без камеры: то же полотно, рамка
  // и частицы; наклон задаётся курсором/касанием или гироскопом телефона.
  const demo = {
    renderer: null,
    scene: null,
    camera: null,
    group: null,
    effect: null,
    tilt: new THREE.Vector2(0, 0),
    target: new THREE.Vector2(0, 0),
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
      // вертикальный угол подбираем так, чтобы полотно с рамкой влезало целиком
      demo.camera.fov = 2 * Math.atan((1 / aspect) * 1.16 / (2 * 2.6)) * 180 / Math.PI;
      demo.camera.updateProjectionMatrix();
    }
  }

  function startDemoLoop() {
    demo.clock.getDelta();
    demo.renderer.setAnimationLoop(() => {
      const dt = Math.min(demo.clock.getDelta(), 0.05);
      const t = demo.clock.elapsedTime;
      demo.tilt.x += (demo.target.x - demo.tilt.x) * 0.07;
      demo.tilt.y += (demo.target.y - demo.tilt.y) * 0.07;
      if (demo.effect) {
        updateParticleFrame(demo.effect.frame, t, dt);
        if (demo.effect.lenticular) {
          const u = demo.effect.lenticular.uniforms;
          u.uTilt.value.set(
            demo.tilt.x + Math.sin(t * 0.45) * 0.05,
            demo.tilt.y + Math.cos(t * 0.33) * 0.035
          );
          u.uTime.value = t;
        }
      }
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
    demo.tilt.set(0, 0);
    demo.target.set(0, 0);

    const painting = PAINTINGS[state.demoIndex];
    el.demoCaption.textContent = '«' + painting.title + '» · ' + painting.year;

    const cfg = EFFECT_SETTINGS[painting.effect] || EFFECT_SETTINGS.epic;
    const h = 1 / painting.aspect;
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
    demo.group.add(frame);

    const particleFrame = createParticleFrame(cfg, h, prefersReduced);
    demo.group.add(particleFrame.points);
    demo.effect = { frame: particleFrame, lenticular: null };

    const build = painting.depth ? createLenticular(painting) : createPlainPlane(painting);
    build.then((plane) => {
      plane.mesh.position.z = 0.001;
      demo.group.add(plane.mesh);
      if (plane.uniforms) demo.effect.lenticular = plane;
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
    closeSheet();
    if (state.started) {
      show(el.reticle);
      setStatus(scanHint);
      startRenderLoop();
    } else {
      show(el.startScreen);
    }
  }

  // наклон демо-сцены: курсор/касание по сцене и гироскоп телефона
  el.demoStage.addEventListener('pointermove', (e) => {
    const rect = el.demoGl.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    const ny = ((e.clientY - rect.top) / rect.height) * 2 - 1;
    demo.target.set(
      THREE.MathUtils.clamp(nx, -1, 1) * 0.6,
      THREE.MathUtils.clamp(-ny, -1, 1) * 0.5
    );
  });
  el.demoStage.addEventListener('pointerleave', () => demo.target.set(0, 0));
  window.addEventListener('deviceorientation', (e) => {
    if (!state.demo || e.gamma == null || e.beta == null) return;
    demo.target.set(
      THREE.MathUtils.clamp(e.gamma / 30, -1, 1) * 0.6,
      THREE.MathUtils.clamp((e.beta - 45) / 30, -1, 1) * 0.5
    );
  });

  /* =========================================================
     Обработчики
     ========================================================= */

  el.startBtn.addEventListener('click', startAR);

  el.demoStartBtn.addEventListener('click', () => showDemo(Number(params.get('target')) || 0));
  el.errorDemoBtn.addEventListener('click', () => showDemo(0));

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