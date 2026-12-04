/**
 * Лендинг: проверка возможностей устройства и вывод коллекции.
 *
 * Карточка — ссылка на страницу картины (painting.html?id=…).
 * Если AR доступен, в шапке показывается единственная кнопка «Оживить в AR»;
 * если нет — сайт работает как галерея, без призывов к камере.
 */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const list = $('cards');
  const cta = $('headerCta');
  const demoLink = $('demoLink');
  const note = $('supportNote');
  const how = $('how');
  const howLink = $('howLink');
  const collectionLead = $('collectionLead');
  const heroEyebrow = $('heroEyebrow');
  const heroTitle = $('heroTitle');
  const heroLead = $('heroLead');

  function cardTemplate(painting, showBadge) {
    const badge = showBadge ? '<span class="card__badge">AR</span>' : '';
    return (
      '<a class="card" role="listitem" href="painting.html?id=' + painting.id + '&v=20261204b">' +
        '<div class="card__pic">' + badge +
          '<img src="' + painting.thumb + '" alt="«' + painting.title + '» — ' + painting.author + '" loading="lazy">' +
        '</div>' +
        '<div class="card__body">' +
          '<h3 class="card__title">«' + painting.title + '»</h3>' +
          '<p class="card__meta">' + painting.author + ' · ' + painting.year + '</p>' +
        '</div>' +
      '</a>'
    );
  }

  (async function init() {
    const caps = await window.GalleryCaps.detect();
    const paintings = Array.isArray(window.PAINTINGS) ? window.PAINTINGS : [];

    document.body.classList.toggle('no-ar', !caps.ar);
    cta.hidden = !caps.ar;
    demoLink.hidden = !caps.ar;
    how.hidden = !caps.ar;
    howLink.hidden = !caps.ar;

    if (caps.ar) {
      collectionLead.textContent = 'Нажмите на карточку, чтобы рассмотреть картину и прочитать о ней.';
    } else {
      const reasons = [];
      if (!caps.secure) reasons.push('нужен HTTPS');
      if (!caps.camera) reasons.push('камера не найдена');
      if (!caps.webgl) reasons.push('нет WebGL');
      if (!caps.modules) reasons.push('браузер не поддерживает модули');
      note.textContent = 'Режим галереи: ' + (reasons.length ? reasons.join(', ') : 'AR недоступен') +
        '. Картины доступны с описанием и аудиогидом.';
      note.hidden = false;

      heroEyebrow.textContent = 'Галерея · Аудиогид · Без установки';
      heroTitle.innerHTML = 'Восемь историй&nbsp;—<br>в&nbsp;одной галерее';
      heroLead.innerHTML = 'Выберите картину, чтобы рассмотреть её целиком, услышать историю ' +
        'и увидеть анимацию. Режим дополненной реальности откроется на смартфоне с камерой.';
      collectionLead.textContent = 'Нажмите на карточку, чтобы открыть картину, описание и аудиогид.';
    }

    if (list) {
      list.innerHTML = paintings.map((p) => cardTemplate(p, caps.ar)).join('');
    }
  })();
})();