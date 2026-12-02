"""Карты глубины для экспонатов коллекции — вход для лентикулярного шейдера.

Белое = ближе к зрителю, чёрное = дальше. Карта НАМЕРЕННО гладкая:
она не режет изображение на маски, а только задаёт величину параллаксного
сдвига пикселей, поэтому границы зон не видны в результате.

Зоны заданы вручную по композиции каждой репродукции (нормированные 0..1):
базовый вертикальный план + мягкие прямоугольники и эллипсы планов.

Запуск: python scripts/depth/collection.py <путь к коду проекта> [id ...]
Без id генерируются все карты коллекции, кроме уже готовых отдельных скриптов.
Результат: assets/depth/<id>.png
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

ROOT = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).resolve().parents[2]
ONLY = set(sys.argv[2:])

W = 1024


def smoothstep(a, b, t):
    t = np.clip((t - a) / (b - a), 0.0, 1.0)
    return t * t * (3 - 2 * t)


class DepthBuilder:
    def __init__(self, aspect):
        self.H = round(W * aspect)
        y, x = np.mgrid[0:self.H, 0:W].astype(np.float64)
        self.x = x / W
        self.y = y / self.H
        self.depth = np.zeros_like(self.x)

    def base(self, top, bottom, y0=0.05, y1=0.98):
        self.depth = top + (bottom - top) * smoothstep(y0, y1, self.y)

    def blend(self, mask, value):
        self.depth = self.depth * (1 - mask) + value * mask

    def ellipse(self, cx, cy, rx, ry, value, soft=0.45):
        r = np.sqrt(((self.x - cx) / rx) ** 2 + ((self.y - cy) / ry) ** 2)
        self.blend(1 - smoothstep(1 - soft, 1 + soft, r), value)

    def rect(self, x0, x1, y0, y1, value, soft=0.05):
        wx = smoothstep(x0 - soft, x0 + soft, self.x) * (1 - smoothstep(x1 - soft, x1 + soft, self.x))
        wy = smoothstep(y0 - soft, y0 + soft, self.y) * (1 - smoothstep(y1 - soft, y1 + soft, self.y))
        self.blend(wx * wy, value)

    def save(self, out):
        img = Image.fromarray(np.clip(self.depth * 255, 0, 255).astype(np.uint8), 'L')
        img = img.filter(ImageFilter.GaussianBlur(W * 0.012))
        out.parent.mkdir(parents=True, exist_ok=True)
        img.save(out)
        print('saved', out, img.size)


def aivazovsky(b):
    # «Девятый вал»: небо и солнце далеко, гребни волн средним планом,
    # выжившие на обломке мачты — передний план.
    b.base(0.10, 0.72)
    b.rect(0.00, 1.00, 0.00, 0.30, 0.14, soft=0.08)   # небо и облака
    b.ellipse(0.42, 0.30, 0.30, 0.16, 0.22, soft=0.6)  # солнечное сияние
    b.rect(0.00, 1.00, 0.30, 0.42, 0.34, soft=0.06)   # горизонт моря
    b.ellipse(0.22, 0.52, 0.26, 0.16, 0.55, soft=0.5)  # гребень большой волны
    b.ellipse(0.62, 0.60, 0.20, 0.14, 0.80, soft=0.5)  # обломок мачты с людьми
    b.ellipse(0.60, 0.52, 0.10, 0.10, 0.92, soft=0.5)  # фигуры выживших
    b.blend(smoothstep(0.86, 1.0, b.y), 0.78)          # вода у кромки кадра


def ambassadors(b):
    # «Послы»: две фигуры по бокам ближе всего, стол с инструментами между
    # ними, полка и занавес — дальний план, череп-анаглиф внизу — передний.
    b.base(0.16, 0.60)
    b.rect(0.00, 1.00, 0.00, 0.18, 0.14, soft=0.07)   # занавес и верх полки
    b.rect(0.30, 0.70, 0.10, 0.34, 0.38, soft=0.06)   # полка с инструментами
    b.rect(0.32, 0.68, 0.34, 0.72, 0.62, soft=0.06)   # стол с ковром и книгами
    b.ellipse(0.22, 0.50, 0.14, 0.34, 0.90, soft=0.5)  # левая фигура
    b.ellipse(0.78, 0.50, 0.14, 0.34, 0.88, soft=0.5)  # правая фигура
    b.ellipse(0.45, 0.86, 0.22, 0.08, 0.96, soft=0.5)  # череп-анаглиф
    b.blend(smoothstep(0.80, 1.0, b.y), 0.66)          # мозаичный пол


def apotheosis(b):
    # «Апофеоз войны»: пирамида черепов в центре — передний план,
    # развалины и деревья по бокам — средний, небо и горы — дальний.
    b.base(0.10, 0.68)
    b.rect(0.00, 1.00, 0.00, 0.34, 0.14, soft=0.08)   # небо
    b.rect(0.00, 1.00, 0.34, 0.46, 0.26, soft=0.06)   # горы и горизонт
    b.rect(0.02, 0.26, 0.30, 0.62, 0.36, soft=0.07)   # развалины слева
    b.rect(0.74, 0.98, 0.30, 0.62, 0.38, soft=0.07)   # деревья справа
    b.ellipse(0.50, 0.62, 0.20, 0.20, 0.92, soft=0.5)  # пирамида черепов
    b.ellipse(0.50, 0.47, 0.07, 0.07, 0.98, soft=0.5)  # вершина пирамиды
    b.blend(smoothstep(0.84, 1.0, b.y), 0.74)          # выжженная земля


def knight(b):
    # «Витязь на распутье»: всадник в центре — передний план, камень и
    # останки у земли ближе, небо и дальние холмы — фон.
    b.base(0.14, 0.70)
    b.rect(0.00, 1.00, 0.00, 0.36, 0.16, soft=0.08)   # небо с облаками
    b.rect(0.00, 1.00, 0.36, 0.52, 0.30, soft=0.06)   # дальняя степь
    b.ellipse(0.46, 0.52, 0.13, 0.26, 0.94, soft=0.5)  # витязь с копьём
    b.ellipse(0.46, 0.74, 0.14, 0.14, 0.88, soft=0.5)  # конь
    b.ellipse(0.28, 0.82, 0.12, 0.07, 0.84, soft=0.5)  # камень с надписью
    b.blend(smoothstep(0.86, 1.0, b.y), 0.78)          # земля с останками


def shishkin(b):
    # «Утро в сосновом лесу»: медведи на поваленной сосне — передний план,
    # стволы и туман — средний, кроны и дальний лес — фон.
    b.base(0.18, 0.72)
    b.rect(0.00, 1.00, 0.00, 0.30, 0.20, soft=0.08)   # кроны и туман вверху
    b.rect(0.00, 0.22, 0.10, 0.80, 0.46, soft=0.08)   # ближние стволы слева
    b.rect(0.78, 1.00, 0.10, 0.80, 0.42, soft=0.08)   # стволы справа
    b.rect(0.20, 0.80, 0.42, 0.72, 0.66, soft=0.08)   # поваленная сосна
    b.ellipse(0.42, 0.56, 0.10, 0.10, 0.88, soft=0.5)  # медведица
    b.ellipse(0.56, 0.60, 0.09, 0.08, 0.92, soft=0.5)  # медвежата
    b.blend(smoothstep(0.86, 1.0, b.y), 0.76)          # земля и валежник


def two_crowns(b):
    # «Две короны»: рыцарь на коне слева — передний план, процессия справа
    # средним планом, архитектура и небо — фон.
    b.base(0.14, 0.68)
    b.rect(0.00, 1.00, 0.00, 0.26, 0.16, soft=0.08)   # небо и архитектура
    b.rect(0.55, 1.00, 0.20, 0.60, 0.44, soft=0.08)   # процессия справа
    b.rect(0.00, 0.55, 0.16, 0.40, 0.30, soft=0.07)   # дальние здания слева
    b.ellipse(0.30, 0.52, 0.13, 0.24, 0.94, soft=0.5)  # рыцарь в доспехах
    b.ellipse(0.30, 0.78, 0.15, 0.14, 0.88, soft=0.5)  # конь
    b.ellipse(0.42, 0.22, 0.14, 0.10, 0.52, soft=0.6)  # ангелы с коронами
    b.blend(smoothstep(0.86, 1.0, b.y), 0.74)          # мостовая


def vasnetsov(b):
    # «Богатыри»: три всадника — передний план, кони и земля ближе,
    # холмы, лес и небо — дальний план.
    b.base(0.14, 0.72)
    b.rect(0.00, 1.00, 0.00, 0.30, 0.16, soft=0.08)   # небо
    b.rect(0.00, 1.00, 0.30, 0.48, 0.30, soft=0.06)   # холмы и лес
    b.ellipse(0.50, 0.52, 0.12, 0.24, 0.94, soft=0.5)  # Илья Муромец
    b.ellipse(0.26, 0.56, 0.11, 0.22, 0.88, soft=0.5)  # Добрыня Никитич
    b.ellipse(0.74, 0.56, 0.11, 0.22, 0.86, soft=0.5)  # Алёша Попович
    b.ellipse(0.50, 0.80, 0.13, 0.13, 0.84, soft=0.5)  # конь Ильи
    b.ellipse(0.26, 0.82, 0.11, 0.11, 0.80, soft=0.5)  # конь Добрыни
    b.ellipse(0.74, 0.82, 0.11, 0.11, 0.78, soft=0.5)  # конь Алёши
    b.blend(smoothstep(0.88, 1.0, b.y), 0.78)          # земля у кромки


BUILDERS = {
    'aivazovsky': aivazovsky,
    'ambassadors': ambassadors,
    'apotheosis': apotheosis,
    'knight-crossroads': knight,
    'shishkin': shishkin,
    'two-crowns': two_crowns,
    'vasnetsov': vasnetsov,
}

for pid, build in BUILDERS.items():
    if ONLY and pid not in ONLY:
        continue
    src = ROOT / 'assets' / 'paintings' / (pid + '.jpg')
    img = Image.open(src).convert('RGB')
    b = DepthBuilder(img.height / img.width)
    build(b)
    b.save(ROOT / 'assets' / 'depth' / (pid + '.png'))
