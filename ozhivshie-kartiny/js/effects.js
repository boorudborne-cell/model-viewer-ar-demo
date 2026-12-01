/**
 * Общие эффекты галереи: настройки частиц и 2D-поле частиц.
 * Используется демо-режимом AR (ar.js) и страницей картины (painting.js).
 */
(function () {
  'use strict';

  // Настройки для 3D-эффектов MindAR и для 2D-поля
  const SETTINGS = {
    sea: { color: 'rgba(150, 220, 255, 1)', count: 320, size: 0.028, spread: 0.9, speed: 0.12, drift: 0.22 },
    forest: { color: 'rgba(255, 226, 170, 1)', count: 180, size: 0.060, spread: 1.0, speed: 0.05, drift: 0.12 },
    epic: { color: 'rgba(255, 205, 90, 1)', count: 240, size: 0.018, spread: 0.85, speed: 0.10, drift: 0.18 },
    sand: { color: 'rgba(214, 196, 168, 1)', count: 240, size: 0.045, spread: 1.0, speed: 0.06, drift: 0.28 },
    arena: { color: 'rgba(255, 150, 90, 1)', count: 280, size: 0.022, spread: 0.9, speed: 0.16, drift: 0.25 }
  };

  const COLORS = {
    sea: '150,220,255',
    forest: '255,226,170',
    epic: '255,205,90',
    sand: '214,196,168',
    arena: '255,150,90'
  };

  function makeSprite(rgb) {
    const size = 64;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d');
    const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    grad.addColorStop(0, 'rgba(' + rgb + ',1)');
    grad.addColorStop(0.35, 'rgba(' + rgb + ',.55)');
    grad.addColorStop(1, 'rgba(' + rgb + ',0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
    return canvas;
  }

  /** Поле частиц поверх изображения: рисует мягкие спрайты в 2D-канвасе. */
  class ParticleField {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.effect = 'epic';
      this.particles = [];
      this.sprite = null;
      this.raf = 0;
      this.reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    }

    setEffect(effect) {
      this.effect = SETTINGS[effect] ? effect : 'epic';
      const cfg = SETTINGS[this.effect];
      const soft = this.effect === 'forest' || this.effect === 'sand';
      const count = this.reduced ? 40 : Math.min(cfg.count, 160);

      this.sprite = makeSprite(COLORS[this.effect]);
      this.particles = [];
      for (let i = 0; i < count; i++) {
        this.particles.push({
          x: Math.random(),
          y: Math.random(),
          r: Math.random() * 2 + (soft ? 16 : 2.4),
          v: cfg.speed * (Math.random() * 1.6 + 0.4),
          p: Math.random() * Math.PI * 2,
          a: Math.random() * 0.5 + 0.35
        });
      }
    }

    resize() {
      const rect = this.canvas.getBoundingClientRect();
      this.canvas.width = Math.max(1, Math.round(rect.width));
      this.canvas.height = Math.max(1, Math.round(rect.height));
    }

    start() {
      this.resize();
      cancelAnimationFrame(this.raf);
      const loop = () => {
        this.draw();
        this.raf = requestAnimationFrame(loop);
      };
      loop();
    }

    stop() {
      cancelAnimationFrame(this.raf);
      this.raf = 0;
    }

    pulse() {
      if (!this.canvas.animate) return;
      this.canvas.animate(
        [{ filter: 'brightness(1)' }, { filter: 'brightness(1.35)' }, { filter: 'brightness(1)' }],
        { duration: 700, easing: 'ease-in-out' }
      );
    }

    draw() {
      const ctx = this.ctx;
      const w = this.canvas.width;
      const h = this.canvas.height;
      const soft = this.effect === 'forest' || this.effect === 'sand';
      const falls = this.effect === 'sand';
      const time = performance.now() / 1000;

      ctx.clearRect(0, 0, w, h);
      ctx.globalCompositeOperation = 'lighter';

      for (let i = 0; i < this.particles.length; i++) {
        const p = this.particles[i];
        const phase = (time * p.v) % 1;
        let y = falls ? p.y + phase : p.y - phase;
        if (y < 0) y += 1;
        if (y > 1) y -= 1;
        const x = p.x + Math.sin(time * 0.8 + p.p) * (soft ? 0.02 : 0.008);
        const radius = p.r * (soft ? 1.6 : 1);
        const alpha = soft
          ? p.a * 0.35
          : p.a * (0.6 + 0.4 * Math.sin(time * 2 + p.p));

        ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
        ctx.drawImage(this.sprite, x * w - radius, y * h - radius, radius * 2, radius * 2);
      }

      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
    }
  }

  window.GalleryEffects = { SETTINGS, COLORS, ParticleField };
})();