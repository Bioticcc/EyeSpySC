"""Count smooth round non-sperm cells in 20x phase-contrast images.

Only smooth round cells are counted: a dark, even body with a round outline and a bright
halo. Irregular grainy clumps are left out on purpose for now (user, 2026-12-09), and so are
small round bodies under about 24 px across, which the lab did not mark as cells.

Candidates are circles found on the halo edge (Hough gradient), so a tail lying across a
cell does not split it and touching cells stay apart. Each circle is then checked:

- its middle is dark, as dark as a head (median darkness, in noise units)
- its middle is even, not grainy (median absolute high-pass deviation, in noise units)
- the ring just outside it is bright (the halo) and mostly free of dark pixels
- the edge goes from dark inside to bright outside

The thresholds were tuned on 12 images of the lab's CD1 batch (bright halos) against cell
clicks that were sorted by eye into round, grainy, and unclear, and checked on 12 others.
Cells are found independently of sperm: the sperm counts do not change.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import cv2
import numpy as np
from numpy.typing import NDArray


@dataclass
class CellSettings:
    """Pixel settings at 20x for a 2048-pixel frame; they scale like the sperm settings."""

    smooth_sigma: float = 1.5
    # Hough gradient (HOUGH_GRADIENT_ALT): edge threshold and how perfect a circle must be.
    edge_threshold: float = 150.0
    circle_quality: float = 0.7
    circle_spacing: float = 14.0
    search_min_radius: float = 6.0
    min_radius: float = 12.0
    max_radius: float = 42.0
    # The checks. Darkness and texture are in noise units.
    inner_fraction: float = 0.7
    min_darkness: float = 4.0
    texture_sigma: float = 3.0
    max_texture: float = 2.0
    ring_gap: float = 2.0
    ring_width: float = 6.0
    min_halo: float = 4.0
    max_dark_ring: float = 0.25
    ring_dark_level: float = 2.0
    edge_band: float = 2.0
    min_edge: float = 0.0


@dataclass
class RoundCell:
    x: float
    y: float
    radius: float


def measure_circle(
    gray: NDArray[Any],
    darkness: NDArray[Any],
    noise: float,
    x: float,
    y: float,
    radius: float,
    settings: CellSettings,
    scale: float,
) -> dict[str, float]:
    """Darkness and texture inside a circle, halo brightness around it, edge direction."""
    height, width = gray.shape
    gap, ring_width = settings.ring_gap * scale, settings.ring_width * scale
    reach = int(radius + gap + ring_width) + 4
    x0, x1 = max(0, int(x) - reach), min(width, int(x) + reach + 1)
    y0, y1 = max(0, int(y) - reach), min(height, int(y) + reach + 1)
    local = gray[y0:y1, x0:x1].astype(np.float32)
    dark = darkness[y0:y1, x0:x1]
    sigma = settings.texture_sigma * scale
    high_pass = (local - cv2.GaussianBlur(local, (0, 0), sigma)) / noise
    smooth = cv2.GaussianBlur(local, (0, 0), settings.smooth_sigma * scale)
    grad_x = cv2.Sobel(smooth, cv2.CV_32F, 1, 0)
    grad_y = cv2.Sobel(smooth, cv2.CV_32F, 0, 1)
    rows, cols = np.mgrid[y0:y1, x0:x1]
    dx, dy = cols - x, rows - y
    dist = np.hypot(dx, dy)
    inner = dist <= settings.inner_fraction * radius
    ring = (dist >= radius + gap) & (dist <= radius + gap + ring_width)
    band = settings.edge_band * scale
    edge = (dist >= radius - band) & (dist <= radius + band)
    radial = (grad_x * dx + grad_y * dy) / np.maximum(dist, 1.0)
    middle = high_pass[inner]
    return {
        "darkness": float(np.median(dark[inner])),
        "texture": float(np.median(np.abs(middle - np.median(middle)))),
        "halo": float(np.median(-dark[ring])),
        "dark_ring": float(np.mean(dark[ring] >= settings.ring_dark_level)),
        "edge": float(np.median(radial[edge])),
    }


def find_round_cells(
    gray: NDArray[Any],
    darkness: NDArray[Any],
    noise: float,
    scale: float = 1.0,
    settings: CellSettings | None = None,
) -> list[RoundCell]:
    """Smooth round cells, one per cell. darkness and noise come from build_masks."""
    settings = settings or CellSettings()
    smooth = cv2.GaussianBlur(gray, (0, 0), settings.smooth_sigma * scale)
    found = cv2.HoughCircles(
        smooth,
        cv2.HOUGH_GRADIENT_ALT,
        1.5,
        settings.circle_spacing * scale,
        param1=settings.edge_threshold,
        param2=settings.circle_quality,
        minRadius=int(round(settings.search_min_radius * scale)),
        maxRadius=int(round(settings.max_radius * scale)),
    )
    if found is None:
        return []
    kept: list[tuple[float, RoundCell]] = []
    for x, y, radius in found[0]:
        if not settings.min_radius * scale <= radius <= settings.max_radius * scale:
            continue
        m = measure_circle(
            gray, darkness, noise, float(x), float(y), float(radius), settings, scale
        )
        if (
            m["darkness"] >= settings.min_darkness
            and m["texture"] <= settings.max_texture
            and m["halo"] >= settings.min_halo
            and m["dark_ring"] <= settings.max_dark_ring
            and m["edge"] >= settings.min_edge
        ):
            kept.append((m["edge"], RoundCell(float(x), float(y), float(radius))))
    # Two circles on one cell: keep the one with the sharper edge.
    kept.sort(key=lambda item: -item[0])
    cells: list[RoundCell] = []
    for _, cell in kept:
        if all(
            np.hypot(cell.x - other.x, cell.y - other.y) > max(cell.radius, other.radius)
            for other in cells
        ):
            cells.append(cell)
    return cells
