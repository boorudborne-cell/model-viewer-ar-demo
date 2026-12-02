/**
 * Общие настройки визуальных эффектов AR-сцены (js/ar.js, js/lenticular.js).
 * Частицы существуют только в AR как рамка вокруг полотна;
 * в режиме галереи анимации поверх изображения нет.
 */
(function () {
  'use strict';

  // Настройки частиц-рамки и свечения под сюжет картины
  const SETTINGS = {
    sea: { color: 'rgba(150, 220, 255, 1)', count: 320, size: 0.028, spread: 0.9, speed: 0.12, drift: 0.22 },
    forest: { color: 'rgba(255, 226, 170, 1)', count: 180, size: 0.060, spread: 1.0, speed: 0.05, drift: 0.12 },
    epic: { color: 'rgba(255, 205, 90, 1)', count: 240, size: 0.018, spread: 0.85, speed: 0.10, drift: 0.18 },
    sand: { color: 'rgba(214, 196, 168, 1)', count: 240, size: 0.045, spread: 1.0, speed: 0.06, drift: 0.28 },
    arena: { color: 'rgba(255, 150, 90, 1)', count: 280, size: 0.022, spread: 0.9, speed: 0.16, drift: 0.25 }
  };

  window.GalleryEffects = { SETTINGS };
})();