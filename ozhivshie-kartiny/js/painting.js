/**
 * Страница картины: крупное полотно, анимация, описание, аудиогид.
 * Параметр запроса: painting.html?id=<id из data.js>
 */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const paintings = Array.isArray(window.PAINTINGS) ? window.PAINTINGS : [];
  const params = new URLSearchParams(window.location.search);
  let index = paintings.findIndex((p) => p.id === params.get('id'));
  if (index < 0) index = 0;
  const painting = paintings[index];

  if (!painting) {
    document.body.innerHTML = '<p style="padding:40px">Картина не найдена. <a href="index.html">Вернуться в галерею</a></p>';
    return;
  }

  const image = $('paintingImage');
  const canvas = $('paintingFx');
  const field = new window.GalleryEffects.ParticleField(canvas);
  let speech = null;

  document.title = '«' + painting.title + '» — Ожившие картины';

  /* ---------- заполнение страницы ---------- */

  $('paintingTitle').textContent = '«' + painting.title + '»';
  $('paintingAuthor').textContent = painting.author + ', ' + painting.year;
  $('factYear').textContent = String(painting.year);
  $('factTechnique').textContent = painting.technique;
  $('factSize').textContent = painting.size;
  $('factMuseum').textContent = painting.museum;
  $('paintingText').textContent = painting.description;
  image.src = painting.image;
  image.alt = '«' + painting.title + '» — ' + painting.author;

  /* ---------- анимация ---------- */

  function startEffect() {
    field.setEffect(painting.effect);
    field.start();
  }

  if (image.complete && image.naturalWidth) startEffect();
  else image.addEventListener('load', startEffect, { once: true });

  window.addEventListener('resize', () => field.resize());

  /* ---------- полный экран ---------- */

  const frame = $('paintingFrame');
  const fullscreenBtn = $('fullscreenBtn');

  if (document.fullscreenEnabled && frame.requestFullscreen) {
    fullscreenBtn.hidden = false;
    fullscreenBtn.addEventListener('click', () => {
      if (document.fullscreenElement) document.exitFullscreen();
      else frame.requestFullscreen().catch(() => {});
    });
    document.addEventListener('fullscreenchange', () => {
      fullscreenBtn.textContent = document.fullscreenElement ? 'Выйти из полного экрана' : 'На весь экран';
      window.setTimeout(() => field.resize(), 120);
    });
  }

  /* ---------- аудиогид ---------- */

  const guideBtn = $('guideBtn');

  function stopSpeech() {
    if (window.speechSynthesis) window.speechSynthesis.cancel();
    speech = null;
    guideBtn.textContent = '▶ Аудиогид';
  }

  guideBtn.addEventListener('click', () => {
    if (!window.speechSynthesis) {
      guideBtn.textContent = 'Аудиогид недоступен';
      guideBtn.disabled = true;
      return;
    }
    if (speech) {
      stopSpeech();
      return;
    }
    const utterance = new SpeechSynthesisUtterance(painting.guide);
    utterance.lang = 'ru-RU';
    utterance.rate = 0.95;
    const voice = window.speechSynthesis.getVoices().find((v) => /^ru/i.test(v.lang));
    if (voice) utterance.voice = voice;
    utterance.onend = utterance.onerror = stopSpeech;
    speech = utterance;
    guideBtn.textContent = '■ Остановить';
    window.speechSynthesis.speak(utterance);
    field.pulse();
  });

  window.addEventListener('pagehide', stopSpeech);

  /* ---------- соседние картины ---------- */

  const prev = paintings[(index - 1 + paintings.length) % paintings.length];
  const next = paintings[(index + 1) % paintings.length];
  $('prevLink').href = 'painting.html?id=' + prev.id;
  $('prevLink').textContent = '‹ «' + prev.title + '»';
  $('nextLink').href = 'painting.html?id=' + next.id;
  $('nextLink').textContent = '«' + next.title + '» ›';

  /* ---------- AR-кнопка, только если устройство поддерживает ---------- */

  (async function () {
    const caps = await window.GalleryCaps.detect();
    if (!caps.ar) return;
    const headerCta = $('headerCta');
    headerCta.href = 'ar.html?target=' + painting.targetIndex;
    headerCta.hidden = false;
    const link = $('arLink');
    link.href = 'ar.html?target=' + painting.targetIndex;
    link.hidden = false;
  })();
})();