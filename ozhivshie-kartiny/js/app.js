/**
 * Лендинг: проверка возможностей устройства, вывод коллекции, аудиогид.
 *
 * Если камера и WebAR доступны — показывается одна кнопка «Оживить в AR» в шапке.
 * Если нет — сайт работает как галерея: карточки с кнопкой «Аудиогид».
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

  let activeSpeech = null;

  /* ---------- проверка устройства ---------- */

  function hasWebGL() {
    try {
      const canvas = document.createElement('canvas');
      return !!(window.WebGLRenderingContext &&
        (canvas.getContext('webgl') || canvas.getContext('experimental-webgl')));
    } catch (e) {
      return false;
    }
  }

  async function detectCapabilities() {
    const secure = window.isSecureContext ||
      location.hostname === 'localhost' || location.hostname === '127.0.0.1';
    const modules = 'noModule' in HTMLScriptElement.prototype;
    const webgl = hasWebGL();

    let camera = false;
    if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
      if (navigator.mediaDevices.enumerateDevices) {
        try {
          const devices = await navigator.mediaDevices.enumerateDevices();
          camera = devices.length === 0 || devices.some((d) => d.kind === 'videoinput');
        } catch (e) {
          camera = true; // список недоступен — не блокируем пользователя
        }
      } else {
        camera = true;
      }
    }

    return { secure, modules, webgl, camera, ar: secure && modules && webgl && camera };
  }

  /* ---------- карточки ---------- */

  function cardTemplate(painting, withAudio) {
    const badge = withAudio ? '' : '<span class="card__badge">AR</span>';
    const actions = withAudio
      ? '<div class="card__actions">' +
          '<button class="btn btn--ghost card__guide" type="button" data-id="' + painting.id + '">▶ Аудиогид</button>' +
        '</div>'
      : '';
    return (
      '<article class="card" role="listitem">' +
        '<div class="card__pic">' + badge +
          '<img src="' + painting.thumb + '" alt="«' + painting.title + '» — ' + painting.author + '" loading="lazy">' +
        '</div>' +
        '<div class="card__body">' +
          '<h3 class="card__title">«' + painting.title + '»</h3>' +
          '<p class="card__meta">' + painting.author + ' · ' + painting.year + '</p>' +
          '<p class="card__text">' + painting.short + '</p>' +
          actions +
        '</div>' +
      '</article>'
    );
  }

  /* ---------- аудиогид на странице ---------- */

  function stopGuide() {
    if (window.speechSynthesis) window.speechSynthesis.cancel();
    if (activeSpeech) {
      activeSpeech.button.textContent = '▶ Аудиогид';
      activeSpeech = null;
    }
  }

  function speakGuide(painting, button) {
    if (!window.speechSynthesis) {
      button.textContent = 'Аудиогид недоступен';
      button.disabled = true;
      return;
    }
    if (activeSpeech && activeSpeech.button === button) {
      stopGuide();
      return;
    }
    stopGuide();

    const utterance = new SpeechSynthesisUtterance(painting.guide);
    utterance.lang = 'ru-RU';
    utterance.rate = 0.95;
    const voice = window.speechSynthesis.getVoices().find((v) => /^ru/i.test(v.lang));
    if (voice) utterance.voice = voice;

    activeSpeech = { button: button, utterance: utterance };
    button.textContent = '■ Остановить';
    utterance.onend = utterance.onerror = () => {
      if (activeSpeech && activeSpeech.utterance === utterance) stopGuide();
    };
    window.speechSynthesis.speak(utterance);
  }

  /* ---------- инициализация ---------- */

  (async function init() {
    const caps = await detectCapabilities();
    const paintings = Array.isArray(window.PAINTINGS) ? window.PAINTINGS : [];

    document.body.classList.toggle('no-ar', !caps.ar);
    cta.hidden = !caps.ar;
    demoLink.hidden = !caps.ar;
    how.hidden = !caps.ar;
    howLink.hidden = !caps.ar;

    if (caps.ar) {
      collectionLead.textContent = 'Репродукции можно распечатать или открыть на планшете — приложение распознаёт их в любом масштабе.';
    } else {
      const reasons = [];
      if (!caps.secure) reasons.push('нужен HTTPS');
      if (!caps.camera) reasons.push('камера не найдена');
      if (!caps.webgl) reasons.push('нет WebGL');
      if (!caps.modules) reasons.push('браузер не поддерживает модули');
      note.textContent = 'Режим галереи: ' + (reasons.length ? reasons.join(', ') : 'AR недоступен') +
        '. Доступен аудиогид.';
      note.hidden = false;

      heroEyebrow.textContent = 'Галерея · Аудиогид · Без установки';
      heroTitle.innerHTML = 'Восемь историй&nbsp;—<br>в&nbsp;одной галерее';
      heroLead.innerHTML = 'Нажмите «Аудиогид» под картиной, чтобы услышать рассказ об экспонате. ' +
        'Режим дополненной реальности откроется на смартфоне с камерой.';
      collectionLead.textContent = 'Нажмите «Аудиогид» под описанием картины, чтобы прослушать рассказ об экспонате.';
    }

    const withAudio = !caps.ar && !!window.speechSynthesis;
    if (list) {
      list.innerHTML = paintings.map((p) => cardTemplate(p, withAudio)).join('');
    }

    if (list && withAudio) {
      list.addEventListener('click', (event) => {
        const button = event.target.closest('.card__guide');
        if (!button) return;
        const painting = paintings.find((p) => p.id === button.dataset.id);
        if (painting) speakGuide(painting, button);
      });
    }

    // Предзагрузка голосов синтеза речи
    if (window.speechSynthesis) window.speechSynthesis.getVoices();
  })();
})();