#!/usr/bin/env python3
"""Generate the Noor Prayer PWA icons (emerald field, gold crescent + star)."""
import math
from PIL import Image, ImageDraw

SCALE = 4


def gradient(size, top, bottom):
    img = Image.new("RGB", (size, size), top)
    draw = ImageDraw.Draw(img)
    for y in range(size):
        t = y / max(1, size - 1)
        color = tuple(round(top[i] + (bottom[i] - top[i]) * t) for i in range(3))
        draw.line([(0, y), (size, y)], fill=color)
    return img


def crescent_mask(size, cx, cy, r, offset):
    """Crescent = big disc minus an offset disc."""
    mask = Image.new("L", (size, size), 0)
    d = ImageDraw.Draw(mask)
    d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=255)
    d.ellipse(
        [cx - r + offset, cy - r - offset * 0.18, cx + r + offset, cy + r - offset * 0.18],
        fill=0,
    )
    return mask


def star(draw, cx, cy, r, fill):
    points = []
    for i in range(10):
        angle = -math.pi / 2 + i * math.pi / 5
        radius = r if i % 2 == 0 else r * 0.42
        points.append((cx + radius * math.cos(angle), cy + radius * math.sin(angle)))
    draw.polygon(points, fill=fill)


def make_icon(size, maskable=False):
    big = size * SCALE
    base = gradient(big, (11, 107, 83), (3, 20, 15))
    draw = ImageDraw.Draw(base)

    # Soft gold rim
    draw.ellipse(
        [big * 0.06, big * 0.06, big * 0.94, big * 0.94],
        outline=(212, 175, 55),
        width=max(1, int(big * 0.006)),
    )

    pad = 0.13 if maskable else 0.05
    scale = 1 - pad * 2
    cx, cy = big / 2, big / 2
    r = big * 0.29 * scale

    mask = crescent_mask(big, cx - big * 0.02, cy, r, r * 0.62)
    gold = Image.new("RGB", (big, big), (233, 208, 128))
    base.paste(gold, (0, 0), mask)

    star(draw, cx + r * 0.72, cy - r * 0.55, r * 0.26, (240, 220, 155))

    img = base.resize((size, size), Image.LANCZOS)
    return img


for size in (192, 512):
    make_icon(size).save(f"icons/icon-{size}.png", optimize=True)
make_icon(512, maskable=True).save("icons/icon-maskable-512.png", optimize=True)
make_icon(180).save("icons/apple-touch-icon.png", optimize=True)
print("icons written")
