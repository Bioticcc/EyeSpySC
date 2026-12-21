"""Count live and dead sperm in 20x live/dead fluorescence images.

The third EyeSpySC pipeline, beside grayscale phase contrast (sperm_count.py) and silver stain
(silver_stain.py). Living sperm are green, dead sperm are red, and the background is black. The
stains also color round cells, their nuclei, and debris, so only spots shaped like a sperm head
are counted. Tails are mostly invisible, above all in dead sperm, so there are no intact,
tail-less or head-less counts here: one head is one sperm.

Each color is searched on its own:

1. Spots are the brightness peaks above the local background. Two peaks are two spots if the
   brightness dips enough between them, so touching heads stay apart.
2. Each spot is outlined at half its own peak, so bright and dim heads measure the same size.
   A saturated head blooms, so one that looks too large is outlined near full brightness.
3. A spot counts if its outline is the size of a head. An out-of-focus head is larger, so a
   larger dim spot also counts if it fades smoothly from its middle; a cell is evenly bright.
4. Specks on a round cell and droplets on a tail do not count.
5. A head seen in both colors is counted once, in its stronger color.

Any head that can be told from the background counts, however dim (user, 2026-12-21).
"""

from __future__ import annotations

import json
from collections import Counter
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import cv2
import numpy as np
from numpy.typing import NDArray
from PIL import Image

from .sperm_count import DEAD_COLOR, LIVE_COLOR, percent_live, write_png

LIVE_DEAD_MAGNIFICATION = 20.0
# Settings are in pixels at this long side (0.486 um per pixel). Larger captures of the same
# field are reduced to it first.
WORKING_LONG_SIDE = 1280


@dataclass
class LiveDeadSettings:
    # A pixel this bright in red, green and blue is burned-in annotation (the scale bar).
    annotation_level: int = 100
    background_size: int = 41
    background_sigma: float = 10.0
    smooth_sigma: float = 1.0
    # Lowest peak above the local background, of 255. Noise after smoothing is about 1.
    min_peak: float = 7.0
    # And as a share of the local background, because glowing tissue is uneven.
    min_contrast: float = 1.0
    # Two peaks are one spot if the dip between them stays above this share of the lower one.
    merge_level: float = 0.8
    # A spot too large for a head is searched again with this one, for heads pressed together.
    split_level: float = 0.93
    outline_level: float = 0.5
    saturated: float = 250.0
    saturated_share: float = 0.2
    saturated_outline: float = 0.92
    # A bloomed head: narrow at half its peak, and long and thin near full brightness. The
    # nuclei of dead cells are just as bright, but wider and rounder.
    max_bloomed_width: float = 13.0
    min_bloomed_elongation: float = 1.4
    # Head size: length and width of the ellipse with the outline's spread.
    min_area: int = 20
    min_length: float = 6.5
    max_length: float = 17.0
    max_width: float = 10.0
    min_solidity: float = 0.8
    # Heads are 1.3 to 1.7 times as long as wide; most round spots are cells and granules.
    min_elongation: float = 1.2
    # Bright testis heads show their whole hook. Dim spots this long are pieces of tail.
    max_hook_length: float = 22.0
    min_hook_peak: float = 50.0
    # Out of focus: larger, but fading from the middle. Fading is the steepest slope times the
    # width over the peak: about 1.4 for a blurred point, 2 and more for an evenly lit disc.
    max_blurred_length: float = 19.0
    max_blurred_width: float = 14.0
    max_blurred_fading: float = 1.6
    max_blurred_peak: float = 80.0  # blur spreads the light, so a blurred head is never bright
    # Blur also rounds a head, so a wide, dim spot may be rounder.
    blurred_width: float = 8.0
    min_blurred_elongation: float = 1.15
    # Round cells, searched in a copy blurred this much: a head in one must outshine it.
    cell_sigma: float = 3.0
    max_cell_elongation: float = 1.6
    min_cell_solidity: float = 0.85
    min_speck_contrast: float = 1.8
    # A droplet: dim, rounder than a head, and on the tail of a much brighter head.
    tail_level: float = 3.5
    droplet_share: float = 0.35
    max_droplet_peak: float = 50.0
    max_droplet_elongation: float = 1.6
    droplet_distance: float = 15.0
    # Share of the outline that must border darkness, not a brighter part of the same object.
    min_free_edge: float = 0.4
    # Two outlines sharing this much of the smaller one are one head in two colors.
    same_head_overlap: float = 0.5
    # A counted head is reported as showing both colors if the weaker one reaches this share.
    both_colors_level: float = 0.4


@dataclass
class Spot:
    """One bright spot in one color, in working pixels."""

    x: float
    y: float
    color: str  # "live" | "dead"
    peak: float
    length: float
    width: float
    area: int
    solidity: float
    fading: float
    free_edge: float
    saturated: bool
    own: float = 0.0  # median brightness in the outline, in its own color
    other: float = 0.0  # and in the other color
    reason: str = "head"  # "head", or why it is not one
    both_colors: bool = False
    pixels: NDArray[Any] = field(default_factory=lambda: np.empty((0, 2), np.int64), repr=False)


def annotation_mask(rgb: NDArray[Any], settings: LiveDeadSettings) -> NDArray[Any]:
    """Burned-in white annotation, such as a scale bar in its box. Stained objects are never
    white, because neither stain is blue."""
    white = (rgb.min(axis=2) >= settings.annotation_level).astype(np.uint8)
    if not white.any():
        return np.zeros(white.shape, bool)
    closed = cv2.morphologyEx(white, cv2.MORPH_CLOSE, np.ones((15, 15), np.uint8))
    grown: NDArray[Any] = cv2.dilate(closed, np.ones((9, 9), np.uint8))
    return grown > 0


def flatten(
    channel: NDArray[Any], blank: NDArray[Any], sigma: float, settings: LiveDeadSettings
) -> tuple[NDArray[Any], NDArray[Any]]:
    """One color above its local background, smoothed by sigma, and that background. Single
    hot pixels are removed."""
    clean = cv2.medianBlur(np.where(blank, 0, channel).astype(np.uint8), 3)
    disc = cv2.getStructuringElement(
        cv2.MORPH_ELLIPSE, (settings.background_size, settings.background_size)
    )
    background = cv2.GaussianBlur(
        cv2.morphologyEx(cv2.medianBlur(clean, 5), cv2.MORPH_OPEN, disc).astype(np.float32),
        (0, 0),
        settings.background_sigma,
    )
    smooth = cv2.GaussianBlur(clean.astype(np.float32), (0, 0), sigma)
    return smooth - background, background


def label_peaks(flat: NDArray[Any], floor: float, merge_level: float) -> tuple[Any, Any]:
    """Assign every pixel above floor to a brightness peak, brightest pixels first.

    Where two peaks meet, they become one if the meeting point is above merge_level times the
    lower peak. Returns the label image (0 is background) and the peak height per label.
    """
    height, width = flat.shape
    values = flat.ravel()
    above = np.flatnonzero(values > floor)
    order = above[np.argsort(-values[above], kind="stable")]
    stride = width + 2
    labels = [0] * ((height + 2) * stride)
    parent = [0]
    peaks = [0.0]

    def find(label: int) -> int:
        while parent[label] != label:
            parent[label] = parent[parent[label]]
            label = parent[label]
        return label

    for index, value in zip(order.tolist(), values[order].tolist(), strict=True):
        row, col = divmod(index, width)
        at = (row + 1) * stride + col + 1
        above_row = at - stride
        below_row = at + stride
        touching = {
            *labels[above_row - 1 : above_row + 2],
            labels[at - 1],
            labels[at + 1],
            *labels[below_row - 1 : below_row + 2],
        }
        touching.discard(0)
        if len(touching) == 1:  # most pixels: inside one spot
            labels[at] = find(touching.pop())
            continue
        near = {find(label) for label in touching}
        if not near:
            parent.append(len(parent))
            peaks.append(value)
            labels[at] = len(parent) - 1
            continue
        ranked = sorted(near, key=lambda label: (-peaks[label], label))
        labels[at] = ranked[0]
        for lower in ranked[1:]:
            if value > merge_level * peaks[lower]:
                parent[lower] = ranked[0]
    roots = np.array([find(label) for label in range(len(parent))])
    image = roots[np.array(labels).reshape(height + 2, stride)[1:-1, 1:-1]]
    return image, np.array(peaks)


def outline_spots(
    flat: NDArray[Any],
    raw: NDArray[Any],
    color: str,
    settings: LiveDeadSettings,
    merge_level: float,
    searched: NDArray[Any] | None = None,
) -> list[Spot]:
    """Every spot in one color, outlined and measured. searched limits where to look."""
    looked_at = flat if searched is None else np.where(searched, flat, 0)
    floor = settings.outline_level * settings.min_peak
    labels, peaks = label_peaks(looked_at, floor, merge_level)
    grad_x = cv2.Sobel(flat, cv2.CV_32F, 1, 0, scale=1 / 8)
    grad_y = cv2.Sobel(flat, cv2.CV_32F, 0, 1, scale=1 / 8)
    slope = np.hypot(grad_x, grad_y)
    rows, cols = np.nonzero((labels > 0) & (peaks[labels] >= settings.min_peak))
    owner = labels[rows, cols]
    order = np.argsort(owner, kind="stable")
    rows, cols, owner = rows[order], cols[order], owner[order]
    spots = []
    for part in np.split(np.arange(len(owner)), np.flatnonzero(np.diff(owner)) + 1):
        if len(part) == 0:
            continue
        ys, xs = rows[part], cols[part]
        label = owner[part[0]]
        peak = float(peaks[label])
        inside = flat[ys, xs] >= settings.outline_level * peak
        saturated = float(np.mean(raw[ys[inside], xs[inside]] >= settings.saturated))
        spot = measure_spot(flat, labels, slope, ys[inside], xs[inside], int(label), peak)
        if spot is None:
            continue
        if (
            saturated >= settings.saturated_share
            and (spot.length > settings.max_length or spot.width > settings.max_width)
            and spot.width <= settings.max_bloomed_width
        ):
            inside = flat[ys, xs] >= settings.saturated_outline * peak
            tight = measure_spot(flat, labels, slope, ys[inside], xs[inside], int(label), peak)
            if tight and tight.length >= settings.min_bloomed_elongation * tight.width:
                spot = tight
        spot.color, spot.saturated = color, saturated >= settings.saturated_share
        spots.append(spot)
    return spots


def measure_spot(
    flat: NDArray[Any],
    labels: NDArray[Any],
    slope: NDArray[Any],
    ys: NDArray[Any],
    xs: NDArray[Any],
    label: int,
    peak: float,
) -> Spot | None:
    """Size and shape of the largest connected part of an outline."""
    top, left = int(ys.min()) - 1, int(xs.min()) - 1
    local = np.zeros((int(ys.max()) - top + 2, int(xs.max()) - left + 2), np.uint8)
    local[ys - top, xs - left] = 1
    count, parts, stats, _ = cv2.connectedComponentsWithStats(local, connectivity=8)
    if count > 2:
        local = (parts == 1 + int(np.argmax(stats[1:, cv2.CC_STAT_AREA]))).astype(np.uint8)
        ys, xs = np.nonzero(local)
        ys, xs = ys + top, xs + left
    if len(ys) < 6:
        return None
    # 1/12 is the spread of a single pixel, so a one-pixel line still has a width.
    spread = np.linalg.eigvalsh(np.cov(np.stack([xs, ys])) + np.eye(2) / 12)
    width, length = (float(4 * np.sqrt(value)) for value in spread)
    hull = np.zeros_like(local)
    points = np.stack([xs - left, ys - top], axis=1).astype(np.int32)
    cv2.fillConvexPoly(hull, cv2.convexHull(points), 1)
    ring = (cv2.dilate(local, np.ones((3, 3), np.uint8)) > 0) & (local == 0)
    ring_y, ring_x = np.nonzero(ring)
    ring_y, ring_x = ring_y + top, ring_x + left
    height, wide = flat.shape
    in_frame = (ring_y >= 0) & (ring_x >= 0) & (ring_y < height) & (ring_x < wide)
    ring_y, ring_x = ring_y[in_frame], ring_x[in_frame]
    around = labels[ring_y, ring_x]
    # The border is free where the brightness falls off, not where another spot takes over.
    free = (around == label) | (around == 0) | (flat[ring_y, ring_x] < 0.5 * peak)
    return Spot(
        x=float(xs.mean()),
        y=float(ys.mean()),
        color="",
        peak=peak,
        length=length,
        width=width,
        area=len(ys),
        solidity=len(ys) / float(hull.sum()),
        fading=float(np.percentile(slope[ys, xs], 90)) * width / peak,
        free_edge=float(np.mean(free)) if len(free) else 0.0,
        saturated=False,
        pixels=np.stack([ys, xs], axis=1),
    )


def judge_shape(spot: Spot, settings: LiveDeadSettings) -> str:
    """'head', or why the spot is not one."""
    if spot.area < settings.min_area or spot.length < settings.min_length:
        return "small"
    if spot.free_edge < settings.min_free_edge:
        return "inside"
    elongation = spot.length / spot.width
    is_hook = spot.peak >= settings.min_hook_peak and spot.length <= settings.max_hook_length
    if spot.width <= settings.max_width and (spot.length <= settings.max_length or is_hook):
        if spot.solidity < settings.min_solidity:
            return "irregular"
        may_be_blurred = (
            spot.width >= settings.blurred_width and spot.peak <= settings.max_blurred_peak
        )
        least = settings.min_blurred_elongation if may_be_blurred else settings.min_elongation
        return "head" if elongation >= least else "round"
    if (
        spot.length <= settings.max_blurred_length
        and spot.width <= settings.max_blurred_width
        and spot.fading <= settings.max_blurred_fading
        and spot.peak <= settings.max_blurred_peak
        and spot.solidity >= settings.min_solidity
        and elongation >= settings.min_elongation
    ):
        return "head"
    return "large"


def find_spots(
    flat: NDArray[Any], raw: NDArray[Any], color: str, settings: LiveDeadSettings
) -> list[Spot]:
    """Judged spots of one color. A spot too large for a head is replaced by the heads found
    in it at split_level, if there are at least two."""
    spots = outline_spots(flat, raw, color, settings, settings.merge_level)
    for spot in spots:
        spot.reason = judge_shape(spot, settings)
    large = [spot for spot in spots if spot.reason in ("large", "irregular")]
    if not large:
        return spots
    owner = np.zeros(flat.shape, np.int32)
    for number, spot in enumerate(large, start=1):
        owner[spot.pixels[:, 0], spot.pixels[:, 1]] = number
    # Spots in separate areas do not affect each other, so search only the areas with a large one.
    floor = settings.outline_level * settings.min_peak
    _, areas = cv2.connectedComponents((flat > floor).astype(np.uint8), connectivity=8)
    searched = np.isin(areas, np.unique(areas[owner > 0]))
    pieces: dict[int, list[Spot]] = {}
    for piece in outline_spots(flat, raw, color, settings, settings.split_level, searched):
        piece.reason = judge_shape(piece, settings)
        number = int(np.bincount(owner[piece.pixels[:, 0], piece.pixels[:, 1]]).argmax())
        if number:
            pieces.setdefault(number, []).append(piece)
    for number, spot in enumerate(large, start=1):
        found = pieces.get(number, [])
        heads = [piece for piece in found if piece.reason == "head"]
        # Specks on a cell are small next to it; heads pressed together fill the spot.
        if len(heads) >= 2 and sum(piece.area for piece in heads) >= 0.6 * spot.area:
            spots.remove(spot)
            spots.extend(found)
    return spots


def drop_specks_on_cells(
    spots: list[Spot], coarse: NDArray[Any], raw: NDArray[Any], settings: LiveDeadSettings
) -> None:
    """Drop heads lying on a round cell of about the same brightness."""
    cells = np.zeros(coarse.shape, bool)
    for blob in outline_spots(coarse, raw, "", settings, settings.merge_level):
        if (
            blob.width > settings.max_blurred_width
            and blob.length <= settings.max_cell_elongation * blob.width
            and blob.solidity >= settings.min_cell_solidity
        ):
            cells[blob.pixels[:, 0], blob.pixels[:, 1]] = True
    for spot in spots:
        at = int(spot.y), int(spot.x)
        outshines = spot.peak >= settings.min_speck_contrast * coarse[at]
        if spot.reason == "head" and cells[at] and not outshines:
            spot.reason = "on cell"


def drop_droplets(spots: list[Spot], flat: NDArray[Any], settings: LiveDeadSettings) -> None:
    """Drop dim spots on the tail of a much brighter head: at most two on one lone sperm.
    Masses of joined sperm are left alone, because their dim spots may be heads."""
    _, joined = cv2.connectedComponents((flat >= settings.tail_level).astype(np.uint8))
    groups: dict[int, list[Spot]] = {}
    for spot in spots:
        if spot.reason == "head":
            groups.setdefault(int(joined[int(spot.y), int(spot.x)]), []).append(spot)
    for group, members in groups.items():
        if group == 0 or not 2 <= len(members) <= 3:
            continue
        head = max(members, key=lambda spot: spot.peak)
        for spot in members:
            apart = np.hypot(spot.x - head.x, spot.y - head.y) >= settings.droplet_distance
            limit = min(settings.droplet_share * head.peak, settings.max_droplet_peak)
            round_enough = spot.length <= settings.max_droplet_elongation * spot.width
            if apart and round_enough and spot.peak < limit:
                spot.reason = "on tail"


def resolve_colors(
    spots: list[Spot], flats: dict[str, NDArray[Any]], settings: LiveDeadSettings
) -> None:
    """Count a head seen in both colors once, in its stronger color."""
    for spot in spots:
        ys, xs = spot.pixels[:, 0], spot.pixels[:, 1]
        opposite = "dead" if spot.color == "live" else "live"
        spot.own = float(np.median(flats[spot.color][ys, xs]))
        spot.other = float(np.median(flats[opposite][ys, xs]))
    heads = [spot for spot in spots if spot.reason == "head"]
    owner = np.full(flats["live"].shape, -1, np.int32)
    for number, spot in enumerate(heads):
        if spot.color == "live":
            owner[spot.pixels[:, 0], spot.pixels[:, 1]] = number
    for spot in heads:
        if spot.color != "dead":
            continue
        shared = Counter(owner[spot.pixels[:, 0], spot.pixels[:, 1]].tolist())
        for number, pixels in shared.items():
            if number < 0:
                continue
            live = heads[number]
            if pixels >= settings.same_head_overlap * min(live.area, spot.area):
                weaker = live if live.own < spot.own else spot
                weaker.reason = "other color"
    for spot in heads:
        # Head-shaped in this color, but on something brighter in the other one.
        if spot.reason == "head" and spot.other > spot.own:
            spot.reason = "other color"
        spot.both_colors = (
            spot.reason == "head" and spot.other >= settings.both_colors_level * spot.own
        )


def analyze_live_dead(
    rgb: NDArray[Any], settings: LiveDeadSettings | None = None
) -> dict[str, Any]:
    """Live and dead sperm heads in one RGB image, in the image's own pixels."""
    settings = settings or LiveDeadSettings()
    height, width = rgb.shape[:2]
    scale = max(1.0, max(height, width) / WORKING_LONG_SIDE)
    working = rgb
    if scale > 1:
        size = (round(width / scale), round(height / scale))
        working = cv2.resize(rgb, size, interpolation=cv2.INTER_AREA)
    blank = annotation_mask(working, settings)
    raws = {"dead": working[..., 0], "live": working[..., 1]}
    flats, spots = {}, []
    for color, raw in raws.items():
        flat, background = flatten(raw, blank, settings.smooth_sigma, settings)
        coarse, _ = flatten(raw, blank, settings.cell_sigma, settings)
        found = find_spots(flat, raw, color, settings)
        for spot in found:
            faintest = settings.min_contrast * background[int(spot.y), int(spot.x)]
            if spot.reason == "head" and spot.peak < faintest:
                spot.reason = "faint"
        drop_specks_on_cells(found, coarse, raw, settings)
        drop_droplets(found, flat, settings)
        flats[color] = flat
        spots.extend(found)
    resolve_colors(spots, flats, settings)
    heads = [spot for spot in spots if spot.reason == "head"]
    live = sum(spot.color == "live" for spot in heads)
    return {
        "stain": "livedead",
        "magnification": LIVE_DEAD_MAGNIFICATION,
        "scale": scale,
        "spots": spots,
        "counts": {
            "total_sperm": len(heads),
            "live": live,
            "dead": len(heads) - live,
            "percent_live": percent_live(live, len(heads)),
            "both_colors": sum(spot.both_colors for spot in heads),
        },
    }


def render_live_dead(rgb: NDArray[Any], result: dict[str, Any]) -> NDArray[Any]:
    """The image with a ring around every counted head and the counts underneath.

    Small frames are drawn at twice their size, so rings on neighboring heads stay readable,
    and dim objects are brightened so that every counted head can be seen.
    """
    height, width = rgb.shape[:2]
    zoom = 2 if max(height, width) <= WORKING_LONG_SIDE else 1
    levels = (255 * (np.arange(256) / 255) ** 0.6).astype(np.uint8)
    out = cv2.resize(
        cv2.LUT(rgb, levels), (width * zoom, height * zoom), interpolation=cv2.INTER_CUBIC
    )
    # From working pixels to overlay pixels; +0.5 moves from pixel corners to centers.
    factor = result["scale"] * zoom
    thickness = max(1, round(0.7 * factor))
    for spot in result["spots"]:
        if spot.reason == "head":
            center = (round((spot.x + 0.5) * factor), round((spot.y + 0.5) * factor))
            color = LIVE_COLOR if spot.color == "live" else DEAD_COLOR
            cv2.circle(out, center, round(10 * factor), color, thickness, cv2.LINE_AA)
    counts = result["counts"]
    share = "" if counts["percent_live"] is None else f" ({counts['percent_live']}%)"
    white = (255, 255, 255)
    key = [
        (f"Total sperm: {counts['total_sperm']}", white),
        (f"Live: {counts['live']}{share}", LIVE_COLOR),
        (f"Dead: {counts['dead']}", DEAD_COLOR),
    ]
    # The key goes under the image, so it hides nothing.
    size = out.shape[1] / 1600
    panel = np.full((round(56 * size), out.shape[1], 3), 24, dtype=np.uint8)
    for i, (text, color) in enumerate(key):
        # The app shows its Overlay tag in the bottom-left corner, so the text starts beside it.
        at = (round((190 + 480 * i) * size), round(37 * size))
        cv2.putText(
            panel, text, at, cv2.FONT_HERSHEY_SIMPLEX, 0.9 * size, color, max(1, round(2 * size)),
            cv2.LINE_AA,
        )  # fmt: skip
    return np.vstack([out, panel])


def write_live_dead_outputs(
    image_path: Path,
    rgb: NDArray[Any],
    result: dict[str, Any],
    out_dir: Path,
    minimal: bool = False,
) -> dict[str, Any]:
    """Write one image's files and return its summary row.

    minimal=True writes only original, overlay and candidate pixels, like the other pipelines.
    """
    out_dir.mkdir(parents=True, exist_ok=True)
    height, width = rgb.shape[:2]
    scale = result["scale"]
    working_shape = (round(height / scale), round(width / scale))
    candidates = np.zeros(working_shape, np.uint8)
    labels = np.zeros(working_shape, np.uint16)
    heads: list[dict[str, Any]] = []
    for spot in result["spots"]:
        rows, cols = spot.pixels[:, 0], spot.pixels[:, 1]
        candidates[rows, cols] = 255
        if spot.reason != "head":
            continue
        labels[rows, cols] = len(heads) + 1
        heads.append(
            {
                "number": len(heads) + 1,
                "x": round((spot.x + 0.5) * scale - 0.5, 1),
                "y": round((spot.y + 0.5) * scale - 0.5, 1),
                "color": spot.color,
                "both_colors": bool(spot.both_colors),
                "peak": round(spot.peak, 1),
                "length_px": round(spot.length * scale, 1),
                "width_px": round(spot.width * scale, 1),
            }
        )

    def full_size(mask: NDArray[Any]) -> NDArray[Any]:
        resized = cv2.resize(mask, (width, height), interpolation=cv2.INTER_NEAREST)
        return np.asarray(resized)

    # Light compression saves several times faster, for slightly larger files.
    Image.fromarray(rgb).save(out_dir / "original.png", compress_level=1)
    Image.fromarray(render_live_dead(rgb, result)).save(out_dir / "overlay.png", compress_level=1)
    Image.fromarray(full_size(candidates)).save(out_dir / "candidate_pixels.png")
    summary = {
        "image": str(image_path),
        "width": width,
        "height": height,
        **result["counts"],
        "magnification": result["magnification"],
        "stain": "livedead",
    }
    if not minimal:
        mask = ((labels > 0) * 255).astype(np.uint8)
        Image.fromarray(full_size(mask)).save(out_dir / "sperm_mask.png")
        write_png(out_dir / "instance_labels.png", full_size(labels))
        with (out_dir / "instances.json").open("w", encoding="utf-8") as handle:
            json.dump({"summary": summary, "heads": heads}, handle, indent=2)
    return summary
