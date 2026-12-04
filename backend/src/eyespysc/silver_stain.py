"""Sperm counting for silver-stained 40x bright-field color images.

The second EyeSpySC pipeline, beside the grayscale phase-contrast one in
sperm_count.py. Silver stain gives far more contrast: heads are near-black
hooks and tails are tan to golden-brown lines on a bright, nearly neutral
background. The background also holds grey bubbles (dark but not colored) and
white scratches (brighter than the background), so the two masks are:

- heads: much darker than the local background (relative darkness), and
- tails: colored like the stain, where blue is absorbed more than red and green
  (yellowness, relative to the local background color).

Both are relative to the local background, so they hold across exposures.
Everything is measured at a fixed working resolution (WORKING_LONG_SIDE), so a
1600x1200 and a 4800x3600 capture of the same field use the same settings.

Counting follows the grayscale pipeline. A connected mass of tail and head
pixels holds ceil(ends / 2) tails, since each sperm has one end at its head and
one at its tail tip, and a crossing adds none. Its heads are the head-shaped
dark blobs in it. Total sperm = intact + the larger of tail-less and head-less.
Results use sperm_count's SpermInstance, counts, overlay, and output files.
The color mask idea comes from SCP (Sperm Color Pixels), which was built on
these Ward images; the thresholds here are new and relative to the background.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import cv2
import numpy as np
from numpy.typing import NDArray

from .scp_helpers import prune_skeleton_endpoints
from .sperm_count import (
    HeadCandidate,
    SpermInstance,
    classify_mass,
    count_totals,
    crossing_number,
    longest_skeleton_path,
    path_length,
    skeletonize,
)

SILVER_MAGNIFICATION = 40.0
# Settings below are in pixels at this long side. The Ward 40x images are
# 4800x3600 (one is 1600x1200 of the same field); every image is resized to
# this size first, so the settings assume that field of view.
WORKING_LONG_SIDE = 2400


@dataclass
class SilverSettings:
    # Local background: median (removes sperm) then Gaussian (removes blockiness).
    background_median_px: int = 61
    background_sigma: float = 15.0
    # Heads: relative darkness 1 - pixel / background, from 0 (background) to 1.
    head_darkness: float = 0.35
    # Opening diameter: strips a dark midpiece or tail (about 8 px wide) off a
    # head (about 25 px wide), so a lightly stained head stays head-sized.
    head_open_px: int = 9
    # One head's dark blob, after the opening: area and the sides of its
    # minimum-area rectangle. On the Ward 40x images heads measure 676-1180 px
    # and 38-63 px long; specks of debris at most about 460 px.
    head_min_area: int = 550
    head_max_area: int = 1400
    head_min_length: float = 30.0
    head_max_length: float = 75.0
    head_min_width: float = 9.0
    # Tails: yellowness, hysteresis between these. A tail pixel must also be
    # this much darker than the background, which drops colored glare.
    tail_low: float = 0.03
    tail_high: float = 0.07
    tail_min_darkness: float = 0.02
    tail_close_px: int = 3
    # Heads have a faintly yellow inside and a yellow color fringe along one
    # edge; the fringe leaves small rings in the mask. Holes up to this area are
    # filled, so a ring does not become a loop in the skeleton. Loops of tail
    # enclose far more.
    max_hole_area: int = 1500
    # A mass with no head holds a tail when its longest skeleton path is this long.
    min_tail_length: float = 150.0
    # A head vouches for its tail, so a mass with a head needs less: this much
    # skeleton outside its heads. A tail that leaves the frame right after its
    # head shows only a short stretch.
    min_tail_length_with_head: float = 60.0
    # Heads are grown by this much when joining masses. The neck has a thin
    # bluish fringe where yellowness dips, which can part a head from its tail.
    head_join_px: int = 5
    prune_iterations: int = 6
    # Branches shorter than this have no say in how many tails a mass holds.
    # A head's hook tip leaves spurs up to about 30 px, and frayed tail tips
    # and small tangles fork into prongs up to about 60.
    min_tail_branch: float = 60.0


@dataclass
class HeadBlob:
    xy: list[float]
    area: int
    length: float
    width: float
    ys: NDArray[Any]
    xs: NDArray[Any]


def working_scale(width: int, height: int) -> float:
    """Factor from the input image to the working resolution."""
    return WORKING_LONG_SIDE / max(width, height)


def to_working(rgb: NDArray[Any]) -> NDArray[Any]:
    height, width = rgb.shape[:2]
    factor = working_scale(width, height)
    size = (round(width * factor), round(height * factor))
    interpolation = cv2.INTER_AREA if factor < 1 else cv2.INTER_CUBIC
    return cv2.resize(rgb, size, interpolation=interpolation)


def build_silver_masks(rgb: NDArray[Any], settings: SilverSettings) -> dict[str, Any]:
    """Relative darkness, yellowness, and the head and tail masks, at working size."""
    median_px = settings.background_median_px | 1
    background = cv2.GaussianBlur(
        cv2.medianBlur(rgb, median_px).astype(np.float32),
        (0, 0),
        sigmaX=settings.background_sigma,
    )
    image = cv2.GaussianBlur(rgb.astype(np.float32), (0, 0), sigmaX=1.0)
    ratio = image / np.maximum(background, 1.0)
    darkness = 1.0 - ratio.mean(axis=2)
    yellowness = (ratio[..., 0] + ratio[..., 1]) / 2.0 - ratio[..., 2]

    dark = (darkness >= settings.head_darkness).astype(np.uint8)
    dark = cv2.morphologyEx(dark, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
    open_px = settings.head_open_px | 1
    head = cv2.morphologyEx(
        dark, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (open_px, open_px))
    )

    stained = darkness >= settings.tail_min_darkness
    weak = ((yellowness >= settings.tail_low) & stained).astype(np.uint8)
    n_labels, labels = cv2.connectedComponents(weak, connectivity=8)
    keep = np.zeros(n_labels, dtype=bool)
    keep[np.unique(labels[(yellowness >= settings.tail_high) & stained])] = True
    keep[0] = False
    close = settings.tail_close_px | 1
    tail = cv2.morphologyEx(
        keep[labels].astype(np.uint8),
        cv2.MORPH_CLOSE,
        cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (close, close)),
    )
    return {
        "darkness": darkness,
        "yellowness": yellowness,
        "dark": dark * 255,
        "head": head * 255,
        "tail": tail * 255,
    }


def find_head_blobs(head_mask: NDArray[Any], settings: SilverSettings) -> list[HeadBlob]:
    """Dark blobs the size and shape of one sperm head."""
    n_blobs, labels, stats, centroids = cv2.connectedComponentsWithStats(head_mask, connectivity=8)
    heads = []
    for label in range(1, n_blobs):
        x, y, w, h, area = (int(v) for v in stats[label])
        if not settings.head_min_area <= area <= settings.head_max_area:
            continue
        local = (labels[y : y + h, x : x + w] == label).astype(np.uint8)
        contours, _ = cv2.findContours(local, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
        _, sides, _ = cv2.minAreaRect(max(contours, key=cv2.contourArea))
        length, width = max(sides), min(sides)
        if not (
            settings.head_min_length <= length <= settings.head_max_length
            and width >= settings.head_min_width
        ):
            continue
        ys, xs = np.nonzero(local)
        heads.append(
            HeadBlob(
                xy=[float(centroids[label][0]), float(centroids[label][1])],
                area=area,
                length=float(length),
                width=float(width),
                ys=ys + y,
                xs=xs + x,
            )
        )
    return heads


def fill_small_holes(mask: NDArray[Any], max_area: int) -> NDArray[Any]:
    """Fill enclosed background regions up to max_area pixels."""
    background = (mask == 0).astype(np.uint8)
    n_regions, labels, stats, _ = cv2.connectedComponentsWithStats(background, connectivity=4)
    small = np.zeros(n_regions, dtype=bool)
    small[1:] = stats[1:, cv2.CC_STAT_AREA] <= max_area
    # A region touching the border is outside every mass, whatever its size.
    for edge in (labels[0, :], labels[-1, :], labels[:, 0], labels[:, -1]):
        small[edge] = False
    filled = mask.copy()
    filled[small[labels]] = 255
    return filled


def count_ends(skeleton: NDArray[Any], min_branch: float) -> int:
    """Free ends of the skeleton's branches at least min_branch long."""
    binary = (skeleton > 0).astype(np.uint8)
    crossings = crossing_number(binary)
    junctions = cv2.dilate(((binary > 0) & (crossings >= 3)).astype(np.uint8), np.ones((3, 3)))
    branches = ((binary > 0) & (junctions == 0)).astype(np.uint8)
    n_branches, labels, stats, _ = cv2.connectedComponentsWithStats(branches, connectivity=8)
    free = (binary > 0) & (crossings <= 1)
    long_branch = np.zeros(n_branches, dtype=bool)
    long_branch[1:] = stats[1:, cv2.CC_STAT_AREA] >= min_branch
    return int(np.count_nonzero(free & long_branch[labels]))


def bbox_of(ys: NDArray[Any], xs: NDArray[Any]) -> list[int]:
    x, y = int(xs.min()), int(ys.min())
    return [x, y, int(xs.max()) - x + 1, int(ys.max()) - y + 1]


def head_candidate(head: HeadBlob, reason: str) -> HeadCandidate:
    return HeadCandidate(
        xy=[round(head.xy[0], 1), round(head.xy[1], 1)],
        core_area_px=head.area,
        tail_branches=0,
        terminating_branches=0,
        side_branches=0,
        neck_darkness=0.0,
        core_radius_px=round(head.width / 2.0, 2),
        dark_blob_id=-1,
        accepted=True,
        reason=reason,
    )


def tailless_instance(instance_id: int, head: HeadBlob) -> SpermInstance:
    return SpermInstance(
        instance_id=instance_id,
        kind="tailless",
        head_count=1,
        tail_count=0,
        bbox_xywh=bbox_of(head.ys, head.xs),
        area_px=head.area,
        tail_length_px=0.0,
        straightness=0.0,
        local_straightness=0.0,
        path_fraction=0.0,
        heads_xy=[[round(head.xy[0], 1), round(head.xy[1], 1)]],
        head_candidates=[head_candidate(head, "no_tail_attached")],
    )


def analyze_silver_working(rgb: NDArray[Any], settings: SilverSettings) -> dict[str, Any]:
    """Count sperm in an RGB image already at working resolution."""
    height, width = rgb.shape[:2]
    masks = build_silver_masks(rgb, settings)
    heads = find_head_blobs(masks["head"], settings)
    head_map = np.zeros((height, width), dtype=np.int32)
    for h_idx, head in enumerate(heads, start=1):
        head_map[head.ys, head.xs] = h_idx

    # Dark pixels join the masses too, so debris lying on a tail does not cut it.
    joined_heads = cv2.dilate(
        ((head_map > 0) * 255).astype(np.uint8),
        cv2.getStructuringElement(
            cv2.MORPH_ELLIPSE, (2 * settings.head_join_px + 1, 2 * settings.head_join_px + 1)
        ),
    )
    sperm = fill_small_holes(masks["tail"] | masks["dark"] | joined_heads, settings.max_hole_area)
    masks["sperm_pixels"] = sperm
    n_labels, labels, stats, _ = cv2.connectedComponentsWithStats(sperm, connectivity=8)
    instance_map = np.zeros((height, width), dtype=np.uint16)
    instances: list[SpermInstance] = []
    placed: set[int] = set()
    pad = 2
    for label in range(1, n_labels):
        x, y, w, h, area = (int(v) for v in stats[label])
        x0, y0 = max(0, x - pad), max(0, y - pad)
        x1, y1 = min(width, x + w + pad), min(height, y + h + pad)
        component = (labels[y0:y1, x0:x1] == label).astype(np.uint8) * 255
        in_mass = sorted({int(v) - 1 for v in np.unique(head_map[y0:y1, x0:x1][component > 0])})
        in_mass = [h_idx for h_idx in in_mass if h_idx >= 0]
        min_length = settings.min_tail_length_with_head if in_mass else settings.min_tail_length
        if max(w, h) < min_length * 0.5:
            continue  # no tail: any heads here are tail-less, added below
        skeleton = prune_skeleton_endpoints(skeletonize(component), settings.prune_iterations)
        if not np.any(skeleton):
            continue
        path = longest_skeleton_path(skeleton)
        length = path_length(path)
        if in_mass:
            off_heads = (skeleton > 0) & (joined_heads[y0:y1, x0:x1] == 0)
            enough = np.count_nonzero(off_heads) >= min_length
        else:
            # A tangle of debris has many skeleton pixels but no long path.
            enough = length >= min_length
        if not enough:
            continue
        placed.update(in_mass)
        chord = float(np.linalg.norm((path[0] - path[-1]).astype(np.float32)))
        head_count = len(in_mass)
        # Every head in a mass has a tail reaching it, whatever the end count says.
        tail_count = max(1, (count_ends(skeleton, settings.min_tail_branch) + 1) // 2, head_count)
        instance_id = len(instances) + 1
        instance_map[y0:y1, x0:x1][component > 0] = instance_id
        instances.append(
            SpermInstance(
                instance_id=instance_id,
                kind=classify_mass(head_count, tail_count),
                head_count=head_count,
                tail_count=tail_count,
                bbox_xywh=[x, y, w, h],
                area_px=area,
                tail_length_px=round(length, 1),
                straightness=round(chord / max(length, 1.0), 3),
                local_straightness=0.0,
                path_fraction=round(len(path) / max(1, int(np.count_nonzero(skeleton))), 3),
                heads_xy=[[round(heads[i].xy[0], 1), round(heads[i].xy[1], 1)] for i in in_mass],
                head_candidates=[head_candidate(heads[i], "on_tail_mass") for i in in_mass],
            )
        )
    for h_idx, head in enumerate(heads):
        if h_idx not in placed:
            instance = tailless_instance(len(instances) + 1, head)
            instance_map[head.ys, head.xs] = instance.instance_id
            instances.append(instance)
    return {"instances": instances, "instance_map": instance_map, "masks": masks}


def scale_instance(inst: SpermInstance, factor: float) -> None:
    """Move an instance's coordinates from working size to the input's size, in place."""
    x, y, w, h = inst.bbox_xywh
    inst.bbox_xywh = [
        int(np.floor(x * factor)),
        int(np.floor(y * factor)),
        int(np.ceil(w * factor)),
        int(np.ceil(h * factor)),
    ]
    inst.area_px = int(round(inst.area_px * factor * factor))
    inst.tail_length_px = round(inst.tail_length_px * factor, 1)
    inst.heads_xy = [[round(hx * factor, 1), round(hy * factor, 1)] for hx, hy in inst.heads_xy]
    for cand in inst.head_candidates:
        cand.xy = [round(cand.xy[0] * factor, 1), round(cand.xy[1] * factor, 1)]
        cand.core_area_px = int(round(cand.core_area_px * factor * factor))
        cand.core_radius_px = round(cand.core_radius_px * factor, 2)


def draw_scale_for(image: NDArray[Any]) -> float:
    """Overlay label and marker size for a frame: 1 at 1600 px, 3 at 4800 px."""
    return max(1.0, max(image.shape[:2]) / 1600.0)


def analyze_silver(rgb: NDArray[Any], settings: SilverSettings | None = None) -> dict[str, Any]:
    """Count sperm in a silver-stained RGB image of any size.

    Returns the same keys as sperm_count.analyze_image, in the input's pixel
    coordinates, so the same overlay and output writers apply.
    """
    settings = settings or SilverSettings()
    if rgb.ndim == 2:
        rgb = cv2.cvtColor(rgb, cv2.COLOR_GRAY2RGB)
    height, width = rgb.shape[:2]
    working = analyze_silver_working(to_working(rgb), settings)
    factor = 1.0 / working_scale(width, height)
    for inst in working["instances"]:
        scale_instance(inst, factor)

    def full_size(mask: NDArray[Any]) -> NDArray[Any]:
        return cv2.resize(mask, (width, height), interpolation=cv2.INTER_NEAREST)

    return {
        "instances": working["instances"],
        "instance_map": full_size(working["instance_map"]),
        "masks": {"sperm_pixels": full_size(working["masks"]["sperm_pixels"])},
        "counts": count_totals(working["instances"]),
        "magnification": SILVER_MAGNIFICATION,
        "stain": "silver",
        "settings": settings,
    }
