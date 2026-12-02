"""Карта глубины для «Пальцы вниз» (Жером) — вход для лентикулярного шейдера.

Белое = ближе к зрителю, чёрное = дальше. Карта НАМЕРЕННО гладкая:
она не режет изображение на маски, а только задаёт величину параллаксного
сдвига пикселей, поэтому границы зон не видны в результате.

Запуск: python -I scripts/depth/pollice-verso.py <путь к коду проекта>
Результат: assets/depth/pollice-verso.png
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

ROOT = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).resolve().parents[2]
SRC = ROOT / 'assets' / 'paintings' / 'pollice-verso.jpg'
OUT = ROOT / 'assets' / 'depth' / 'pollice-verso.png'

W = 1024
img = Image.open(SRC).convert('RGB')
H = round(W * img.height / img.width)

y, x = np.mgrid[0:H, 0:W].astype(np.float64)
x /= W
y /= H


def smoothstep(a, b, t):
    t = np.clip((t - a) / (b - a), 0.0, 1.0)
    return t * t * (3 - 2 * t)


# Базовый план: верх (архитектура, дальние трибуны) — далеко, низ (песок арены) — близко.
depth = 0.10 + 0.72 * smoothstep(0.05, 0.98, y)


def blend(mask, value):
    global depth
    depth = depth * (1 - mask) + value * mask


def ellipse(cx, cy, rx, ry, value, soft=0.45):
    r = np.sqrt(((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2)
    blend(1 - smoothstep(1 - soft, 1 + soft, r), value)


def rect(x0, x1, y0, y1, value, soft=0.05):
    wx = smoothstep(x0 - soft, x0 + soft, x) * (1 - smoothstep(x1 - soft, x1 + soft, x))
    wy = smoothstep(y0 - soft, y0 + soft, y) * (1 - smoothstep(y1 - soft, y1 + soft, y))
    blend(wx * wy, value)


# Дальние ярусы трибун и архитектура сверху.
rect(0.00, 0.20, 0.00, 0.30, 0.16, soft=0.07)   # толпа слева вверху
rect(0.55, 1.00, 0.00, 0.26, 0.22, soft=0.07)   # правая ложа с коврами, верхний ярус
rect(0.20, 0.55, 0.00, 0.10, 0.12, soft=0.05)   # фризы и арки над ложей

# Колонны с орлами и щитами, императорская ложа — средний план.
rect(0.17, 0.36, 0.00, 0.36, 0.50, soft=0.05)
rect(0.36, 0.58, 0.20, 0.40, 0.42, soft=0.06)

# Стена арены: правая часть ближе к зрителю (перспектива).
wall = smoothstep(0.30, 0.42, y) * (1 - smoothstep(0.66, 0.78, y))
blend(wall * smoothstep(0.40, 0.95, x), 0.58)
blend(wall * (1 - smoothstep(0.10, 0.45, x)), 0.44)

# Передний план: поверженные слева и в центре, гладиатор-победитель.
ellipse(0.06, 0.725, 0.085, 0.050, 0.82, soft=0.5)
ellipse(0.30, 0.830, 0.210, 0.115, 0.95, soft=0.5)
ellipse(0.315, 0.600, 0.090, 0.230, 1.00, soft=0.5)

# Песок арены у самой кромки кадра — ближайшая плоскость.
blend(smoothstep(0.86, 1.0, y), 0.88)

# Сглаживание: никаких резких границ глубины.
map_img = Image.fromarray(np.clip(depth * 255, 0, 255).astype(np.uint8), 'L')
map_img = map_img.filter(ImageFilter.GaussianBlur(W * 0.012))

OUT.parent.mkdir(parents=True, exist_ok=True)
map_img.save(OUT)
print('saved', OUT, map_img.size)