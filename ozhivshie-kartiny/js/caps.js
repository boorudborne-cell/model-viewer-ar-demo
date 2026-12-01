/**
 * Проверка возможностей устройства для WebAR.
 * Возвращает { secure, modules, webgl, camera, ar }.
 */
(function () {
  'use strict';

  function hasWebGL() {
    try {
      const canvas = document.createElement('canvas');
      return !!(window.WebGLRenderingContext &&
        (canvas.getContext('webgl') || canvas.getContext('experimental-webgl')));
    } catch (e) {
      return false;
    }
  }

  async function detect() {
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

  window.GalleryCaps = { detect: detect };
})();