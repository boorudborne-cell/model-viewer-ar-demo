/**
 * Лендинг: вывод коллекции и проверка поддержки WebAR.
 */
(function () {
  'use strict';

  const list = document.getElementById('cards');

  function cardTemplate(painting) {
    return (
      '<article class="card" role="listitem">' +
        '<div class="card__pic">' +
          '<span class="card__badge">AR</span>' +
          '<img src="' + painting.thumb + '" alt="' + painting.title + ' — ' + painting.author + '" loading="lazy">' +
        '</div>' +
        '<div class="card__body">' +
          '<h3 class="card__title">«' + painting.title + '»</h3>' +
          '<p class="card__meta">' + painting.author + ' · ' + painting.year + '</p>' +
          '<p class="card__text">' + painting.short + '</p>' +
          '<div class="card__actions">' +
            '<a class="btn btn--gold" href="ar.html?target=' + painting.targetIndex + '">Оживить в AR</a>' +
            '<a class="btn btn--ghost" href="ar.html?target=' + painting.targetIndex + '&demo=1">Демо-режим</a>' +
          '</div>' +
        '</div>' +
      '</article>'
    );
  }

  if (list && Array.isArray(window.PAINTINGS)) {
    list.innerHTML = window.PAINTINGS.map(cardTemplate).join('');
  }

  // Проверка возможностей браузера
  const note = document.getElementById('supportNote');
  if (!note) return;

  const hasWebGL = (function () {
    try {
      const canvas = document.createElement('canvas');
      return !!(window.WebGLRenderingContext &&
        (canvas.getContext('webgl') || canvas.getContext('experimental-webgl')));
    } catch (e) {
      return false;
    }
  })();

  const hasCamera = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);

  if (hasWebGL && hasCamera) {
    note.innerHTML = '<strong>WebAR поддерживается.</strong> Откройте страницу AR на смартфоне и разрешите доступ к камере.';
  } else {
    note.innerHTML = '<strong>Камера или WebGL недоступны.</strong> Доступен режим просмотра коллекции без дополненной реальности.';
  }
  note.hidden = false;
})();