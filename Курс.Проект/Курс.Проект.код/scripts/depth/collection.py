"""Нейросетевая генерация карт глубины (Depth Anything V2 Small ONNX) для коллекции.

Белое = ближе к зрителю, чёрное = дальше. В отличие от ручных эллипсов,
нейросеть точно повторяет силуэты фигур, архитектуры и планов, а двойная
билатеральная фильтрация сглаживает внутренние поверхности (лица, стены, небо)
без размытия границ объектов.

Для «Послов» Гольбейна отдельно выравнивается плоскость мозаичного пола в зоне
анаморфного черепа, чтобы череп оставался строго в плоскости пола и при повороте
на острый угол принимал анатомически правильную форму.

Запуск:
  python scripts/depth/collection.py <путь к коду проекта> <путь к model.onnx> [id ...]
Результат: assets/depth/<id>.png
"""
import sys
from pathlib import Path

import cv2
import numpy as np
import onnxruntime as ort
from PIL import Image

ROOT = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).resolve().parents[2]
MODEL = Path(sys.argv[2]) if len(sys.argv) > 2 else ROOT / 'depth_anything_v2_small.onnx'
ONLY = set(sys.argv[3:])

OUT_W = 1024
MEAN = np.array([0.485, 0.456, 0.406], dtype=np.float32).reshape(1, 3, 1, 1)
STD = np.array([0.229, 0.224, 0.225], dtype=np.float32).reshape(1, 3, 1, 1)

IDS = [
    'aivazovsky', 'ambassadors', 'apotheosis', 'knight-crossroads',
    'pollice-verso', 'shishkin', 'two-crowns', 'vasnetsov',
]


def infer_depth(sess, rgb_pil):
    w0, h0 = rgb_pil.size
    scale = 518.0 / min(w0, h0)
    nw = max(14, int(round(w0 * scale / 14)) * 14)
    nh = max(14, int(round(h0 * scale / 14)) * 14)
    arr = np.asarray(rgb_pil.resize((nw, nh), Image.BICUBIC), dtype=np.float32) / 255.0
    inp = (arr.transpose(2, 0, 1)[None, :, :, :] - MEAN) / STD
    out = sess.run(None, {'pixel_values': inp})[0][0]

    out_h = round(OUT_W * h0 / w0)
    d = cv2.resize(out.astype(np.float32), (OUT_W, out_h), interpolation=cv2.INTER_CUBIC)
    lo, hi = np.percentile(d, [1.0, 99.5])
    d = np.clip((d - lo) / max(hi - lo, 1e-6), 0.0, 1.0).astype(np.float32)
    d = cv2.bilateralFilter(d, d=15, sigmaColor=0.08, sigmaSpace=14)
    d = cv2.bilateralFilter(d, d=11, sigmaColor=0.05, sigmaSpace=10)
    d = cv2.GaussianBlur(d, (0, 0), sigmaX=2.2, sigmaY=2.2)
    lo2, hi2 = float(d.min()), float(d.max())
    return (0.02 + 0.96 * (d - lo2) / max(hi2 - lo2, 1e-6)).astype(np.float32)


def flatten_ambassadors_skull(d):
    H, W = d.shape
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    yn, xn = yy / H, xx / W

    p0 = np.array([0.19, 1.00], dtype=np.float32)
    p1 = np.array([0.715, 0.765], dtype=np.float32)
    v = p1 - p0
    t = np.clip(((xn - p0[0]) * v[0] + (yn - p0[1]) * v[1]) / float(np.dot(v, v)), 0.0, 1.0)
    dist = np.hypot(xn - (p0[0] + t * v[0]), yn - (p0[1] + t * v[1]))

    corridor = (dist < 0.068) & (yn > 0.745) & (xn < 0.745)
    row_floor = np.zeros(H, dtype=np.float32)
    for r in range(int(0.72 * H), H):
        valid = (~corridor[r]) & (xn[r] > 0.16) & (xn[r] < 0.76)
        row_floor[r] = np.percentile(d[r, valid], 45) if valid.sum() > 20 else 0.5

    mask = (corridor & (d > row_floor[:, None] + 0.035)).astype(np.uint8) * 255
    mask = cv2.dilate(mask, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (23, 23)))
    mask[:, int(0.745 * W):] = 0

    d_interp = d.copy()
    for r in range(H):
        cols = np.where(mask[r] > 0)[0]
        if len(cols) == 0:
            continue
        c0, c1 = max(0, cols[0] - 1), min(W - 1, cols[-1] + 1)
        left_val = float(np.median(d[r, max(0, c0 - 12):c0 + 1]))
        right_val = float(np.median(d[r, c1:min(W, c1 + 13)]))
        d_interp[r, cols] = left_val + (right_val - left_val) * ((cols - c0) / max(c1 - c0, 1))

    m_soft = cv2.GaussianBlur(mask.astype(np.float32) / 255.0, (0, 0), sigmaX=7.0, sigmaY=7.0)
    d_smooth = cv2.GaussianBlur(d_interp, (0, 0), sigmaX=8.0, sigmaY=8.0)
    d_out = d * (1.0 - m_soft) + d_smooth * m_soft

    lo, hi = np.percentile(d_out, [0.5, 99.6])
    d_out = np.clip((d_out - lo) / max(hi - lo, 1e-6), 0.0, 1.0).astype(np.float32)
    return (0.02 + 0.94 * d_out).astype(np.float32)


def main():
    sess = ort.InferenceSession(str(MODEL), providers=['CPUExecutionProvider'])
    out_dir = ROOT / 'assets' / 'depth'
    out_dir.mkdir(parents=True, exist_ok=True)
    for pid in IDS:
        if ONLY and pid not in ONLY:
            continue
        rgb = Image.open(ROOT / 'assets' / 'paintings' / f'{pid}.jpg').convert('RGB')
        d = infer_depth(sess, rgb)
        if pid == 'ambassadors':
            d = flatten_ambassadors_skull(d)
        out_path = out_dir / f'{pid}.png'
        Image.fromarray(np.clip(d * 255.0, 0, 255).astype(np.uint8), 'L').save(out_path, optimize=True)
        print('saved', out_path, d.shape)


if __name__ == '__main__':
    main()
