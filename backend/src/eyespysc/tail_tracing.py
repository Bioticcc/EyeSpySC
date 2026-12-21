"""Count sperm in crowded, strong-halo phase-contrast images by tracing each tail.

The standard grayscale method (sperm_count.analyze_image) counts each connected mass
from its free ends, which undercounts badly once many sperm touch. This one follows every
tail through its crossings, pairing the pieces that bend least, then gives each tail at
most one head.

It is made for images whose sperm heads have a bright halo. Images with weak halos (the
lab's 2023-2024 sets) show it almost no heads. `analyze_auto`, the default, notices that and
uses the standard method for them.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import cv2
import numpy as np
from numpy.typing import NDArray

from .sperm_count import (
    CELL_COLOR,
    HEAD_COLOR,
    HEADLESS_COLOR,
    REFERENCE_MAGNIFICATION,
    TAILLESS_COLOR,
    HeadCandidate,
    Settings,
    SpermInstance,
    analyze_image,
    as_rgb,
    build_masks,
    count_totals,
    crossing_number,
    draw_round_cells,
    local_straightness,
    order_branch,
    path_length,
    scale_factor,
    skeletonize,
)

# Fewer heads than this means the halos are too weak for tracing, or the image is nearly
# empty. Tracing found 0 or 1 heads on each of the lab's 93 weak-halo 20x images, and 10 or
# more on each of 89 bright-halo ones. desktop/src/stats.ts repeats this number.
AUTO_MIN_HEADS = 5

# Each traced tail that has a head gets its own color, so crossings can be checked by eye.
TAIL_COLORS = (
    (0, 220, 90),
    (255, 170, 0),
    (0, 210, 210),
    (190, 230, 60),
    (255, 120, 120),
    (90, 200, 255),
    (250, 220, 90),
    (170, 255, 190),
)
EDGE_COLOR = (150, 150, 150)


@dataclass
class TracingSettings:
    """Pixel settings at 20x. Darkness and halo values are in noise units."""

    # A thick tail's bright halo makes the ridge filter see a second line beside it. A ridge
    # pixel that is not dark itself is dropped when a dark line runs parallel to it, within
    # halo_reach across the line, with a stronger response.
    halo_reach: int = 10
    halo_line_darkness: float = 1.0
    halo_source_darkness: float = 3.0
    halo_response_ratio: float = 1.5
    halo_max_angle: float = 30.0
    # Anything with a half-width above this is a cell or a debris sheet, wider than a head.
    cell_halfwidth: float = 10.0
    cell_grow: int = 23
    # Tracing. Segments shorter than min_segment belong to the junction they touch.
    spur_length: float = 25.0
    min_segment: float = 20.0
    segment_max_halfwidth: float = 7.0
    direction_reach: int = 30
    max_turn: float = 50.0
    wide_gap: float = 12.0
    min_tail: float = 150.0
    # Of the smoothed path. 95% of caput tails with a head pass it (2026-12-04).
    min_tail_straightness: float = 0.95
    edge_margin: int = 10
    # Heads: dark, wider than a tail, with a bright halo.
    head_darkness: float = 3.0
    head_opening: int = 7
    head_min_area: float = 60.0
    head_max_area: float = 1600.0
    head_max_width: float = 20.0
    head_halo: float = 9.0  # 85th percentile brightness of the ring around it
    head_halo_median: float = 3.0
    # Beside the end of a traced tail a weaker halo is enough: the tail is evidence too.
    tail_end_halo: float = 9.0
    tail_end_halo_median: float = 1.5
    head_spacing: float = 32.0
    # A head belongs to a tail when it is this close to it, near one of its ends. Two heads
    # this close along one tail are one sperm with a coiled midpiece.
    head_tail_reach: float = 24.0
    head_end_reach: float = 80.0
    one_sperm_reach: float = 110.0
    # A head with no tail of its own must look like a sperm head, or debris would count.
    loose_min_area: float = 60.0
    loose_max_area: float = 520.0
    loose_min_aspect: float = 1.3
    loose_min_solidity: float = 0.75


def ellipse(size: float) -> NDArray[Any]:
    side = max(3, int(round(size)) | 1)
    return cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (side, side))


def line_normal(gray: NDArray[Any], sigma: float) -> NDArray[Any]:
    """Angle across the line at every pixel, from the Hessian (modulo pi)."""
    smooth = cv2.GaussianBlur(gray.astype(np.float32), (0, 0), sigma)
    dxx = cv2.Sobel(smooth, cv2.CV_32F, 2, 0, ksize=3)
    dyy = cv2.Sobel(smooth, cv2.CV_32F, 0, 2, ksize=3)
    dxy = cv2.Sobel(smooth, cv2.CV_32F, 1, 1, ksize=3)
    angle: NDArray[Any] = 0.5 * np.arctan2(2.0 * dxy, dxx - dyy)
    return angle


def drop_halo_lines(
    gray: NDArray[Any], masks: dict[str, Any], settings: TracingSettings, scale: float
) -> NDArray[Any]:
    """The ridge mask without the false lines that run along thick tails in their halo."""
    height, width = gray.shape
    normal = line_normal(gray, 2.0 * scale)
    ridge = masks["ridge"] > 0
    response, darkness = masks["response"], masks["darkness"]
    source = ridge & (darkness >= settings.halo_source_darkness)
    ys, xs = np.nonzero(ridge & (darkness < settings.halo_line_darkness))
    angle = normal[ys, xs]
    doomed = np.zeros(len(ys), dtype=bool)
    for distance in range(3, int(round(settings.halo_reach * scale)) + 1):
        for side in (1, -1):
            y = np.clip(np.rint(ys + side * distance * np.sin(angle)).astype(int), 0, height - 1)
            x = np.clip(np.rint(xs + side * distance * np.cos(angle)).astype(int), 0, width - 1)
            turn = np.abs(np.angle(np.exp(2j * (normal[y, x] - angle)))) / 2.0
            doomed |= (
                source[y, x]
                & (turn <= np.radians(settings.halo_max_angle))
                & (response[y, x] >= settings.halo_response_ratio * response[ys, xs])
            )
    kept = ridge.copy()
    kept[ys[doomed], xs[doomed]] = False
    cleaned = cv2.morphologyEx(
        kept.astype(np.uint8) * 255, cv2.MORPH_OPEN, np.ones((2, 2), dtype=np.uint8)
    )
    return cv2.morphologyEx(cleaned, cv2.MORPH_CLOSE, ellipse(5 * scale))


def find_cells(masks: dict[str, Any], settings: TracingSettings, scale: float) -> NDArray[Any]:
    """Pixels of anything wider than a sperm head: cells and debris sheets."""
    solid = cv2.morphologyEx(masks["faint"] * 255, cv2.MORPH_CLOSE, ellipse(7 * scale))
    halfwidth = cv2.distanceTransform((solid > 0).astype(np.uint8), cv2.DIST_L2, 3)
    cores = (halfwidth > settings.cell_halfwidth * scale).astype(np.uint8)
    cells: NDArray[Any] = cv2.dilate(cores, ellipse(settings.cell_grow * scale)) > 0
    return cells


def junction_mask(binary: NDArray[Any], crossings: NDArray[Any]) -> NDArray[Any]:
    return cv2.dilate(
        ((binary > 0) & (crossings >= 3)).astype(np.uint8), np.ones((3, 3), dtype=np.uint8)
    )


def prune_spurs(skeleton: NDArray[Any], length: float) -> NDArray[Any]:
    """Remove short side branches: pieces with a free end that also touch a junction."""
    binary = (skeleton > 0).astype(np.uint8)
    for _ in range(2):
        crossings = crossing_number(binary)
        junctions = junction_mask(binary, crossings)
        n_labels, labels, stats, _ = cv2.connectedComponentsWithStats(
            ((binary > 0) & (junctions == 0)).astype(np.uint8), connectivity=8
        )
        beside = cv2.dilate(junctions, np.ones((3, 3), dtype=np.uint8)) > 0
        has_end = np.bincount(labels[(binary > 0) & (crossings <= 1)], minlength=n_labels) > 0
        touches = np.bincount(labels[(binary > 0) & beside], minlength=n_labels) > 0
        doomed = has_end & touches & (stats[:, cv2.CC_STAT_AREA] < length)
        doomed[0] = False
        if not doomed.any():
            break
        binary[doomed[labels]] = 0
        binary = (skeletonize(binary * 255) > 0).astype(np.uint8)
    return binary


def turn_degrees(a: NDArray[Any], b: NDArray[Any]) -> float:
    return float(np.degrees(np.arccos(np.clip(np.dot(a, b), -1.0, 1.0))))


def trace_tails(
    skeleton: NDArray[Any],
    cells: NDArray[Any],
    halfwidth: NDArray[Any],
    settings: TracingSettings,
    scale: float,
) -> list[NDArray[Any]]:
    """Each tail in a mass, followed through crossings and across cells, as (row, col) paths.

    A crossing often thins into two junctions a few pixels apart, so everything between long
    segments is merged into one hub, and so is every cell. At each hub the ends that continue
    each other with the least turn are joined.
    """
    binary = prune_spurs(skeleton, settings.spur_length * scale)
    crossings = crossing_number(binary)
    junctions = junction_mask(binary, crossings)
    n_labels, labels, stats, _ = cv2.connectedComponentsWithStats(
        ((binary > 0) & (junctions == 0) & ~cells).astype(np.uint8), connectivity=8
    )
    segments: dict[int, NDArray[Any]] = {}
    for label in range(1, n_labels):
        x, y, w, h, area = (int(v) for v in stats[label])
        if area < settings.min_segment * scale:
            continue
        pixels = labels[y : y + h, x : x + w] == label
        if np.median(halfwidth[y : y + h, x : x + w][pixels]) <= (
            settings.segment_max_halfwidth * scale
        ):
            segments[label] = order_branch(pixels) + np.array([y, x])
    in_segment = np.isin(labels, list(segments))
    _, hubs = cv2.connectedComponents(
        (((binary > 0) & ~in_segment) | cells).astype(np.uint8), connectivity=8
    )

    # A port is one end of a segment that enters a hub.
    reach = int(settings.direction_reach * scale)
    ports: dict[int, list[tuple[int, int, NDArray[Any], NDArray[Any]]]] = {}
    for label, path in segments.items():
        inner = (path[min(reach, len(path) - 1)], path[max(-reach - 1, -len(path))])
        for side, (tip, inside) in enumerate(zip((path[0], path[-1]), inner, strict=True)):
            r, c = int(tip[0]), int(tip[1])
            near = hubs[max(r - 2, 0) : r + 3, max(c - 2, 0) : c + 3]
            near = near[near > 0]
            if near.size:
                direction = (tip - inside).astype(np.float64)
                direction /= max(float(np.linalg.norm(direction)), 1e-6)
                hub = int(np.bincount(near).argmax())
                ports.setdefault(hub, []).append((label, side, tip.astype(np.float64), direction))

    linked: dict[tuple[int, int], tuple[int, int]] = {}
    for hub_ports in ports.values():
        pairs = []
        for i, (label_a, _, tip_a, dir_a) in enumerate(hub_ports):
            for j, (label_b, _, tip_b, dir_b) in enumerate(hub_ports[i + 1 :], start=i + 1):
                if label_a == label_b:
                    continue
                turn = turn_degrees(dir_a, -dir_b)
                gap = tip_b - tip_a
                gap_length = float(np.linalg.norm(gap))
                # Across a wide hub the two ends must also point at each other.
                if gap_length > settings.wide_gap * scale:
                    gap /= gap_length
                    turn = max(turn, turn_degrees(dir_a, gap), turn_degrees(-dir_b, gap))
                if turn <= settings.max_turn:
                    pairs.append((turn, i, j))
        used: set[int] = set()
        for _, i, j in sorted(pairs):
            if i not in used and j not in used:
                used |= {i, j}
                linked[hub_ports[i][:2]] = hub_ports[j][:2]
                linked[hub_ports[j][:2]] = hub_ports[i][:2]

    seen: set[int] = set()
    tails = []
    # Open chains first, from an unlinked end; whatever is left is a closed loop.
    starts = [(label, side) for label in segments for side in (0, 1) if (label, side) not in linked]
    for start in [*starts, *((label, 0) for label in segments)]:
        label, side = start
        parts = []
        while label not in seen:
            seen.add(label)
            parts.append(segments[label] if side == 0 else segments[label][::-1])
            following = linked.get((label, 1 - side))
            if following is None:
                break
            label, side = following
        if parts:
            tails.append(np.vstack(parts))
    return tails


def find_head_candidates(
    masks: dict[str, Any], cells: NDArray[Any], settings: TracingSettings, scale: float
) -> list[dict[str, Any]]:
    """Dark spots as wide as a head with a bright halo, strongest first, one per spot."""
    darkness = masks["darkness"]
    height, width = darkness.shape
    dark = (darkness >= settings.head_darkness).astype(np.uint8)
    dark = cv2.morphologyEx(dark, cv2.MORPH_CLOSE, ellipse(5 * scale))
    cores = cv2.morphologyEx(dark, cv2.MORPH_OPEN, ellipse(settings.head_opening * scale))
    n_labels, labels, stats, centroids = cv2.connectedComponentsWithStats(cores, connectivity=8)
    pad = int(round(14 * scale))
    found = []
    for label in range(1, n_labels):
        x, y, w, h, area = (int(v) for v in stats[label])
        if not settings.head_min_area * scale**2 <= area <= settings.head_max_area * scale**2:
            continue
        x0, y0 = max(x - pad, 0), max(y - pad, 0)
        x1, y1 = min(x + w + pad, width), min(y + h + pad, height)
        local = (labels[y0:y1, x0:x1] == label).astype(np.uint8)
        if np.mean(cells[y0:y1, x0:x1][local > 0]) > 0.4:
            continue
        contours, _ = cv2.findContours(local, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
        contour = max(contours, key=cv2.contourArea)
        _, sides, _ = cv2.minAreaRect(contour)
        long_side, short_side = max(sides) + 1.0, min(sides) + 1.0
        if short_side > settings.head_max_width * scale:
            continue
        ring = (cv2.dilate(local, ellipse(23 * scale)) > 0) & (
            cv2.dilate(local, ellipse(7 * scale)) == 0
        )
        brightness = -darkness[y0:y1, x0:x1][ring]
        halo = float(np.percentile(brightness, 85))
        halo_median = float(np.median(brightness))
        if halo < settings.tail_end_halo or halo_median < settings.tail_end_halo_median:
            continue
        hull = max(float(cv2.contourArea(cv2.convexHull(contour))), 1.0)
        found.append(
            {
                "xy": (float(centroids[label][0]), float(centroids[label][1])),
                "area": area,
                "aspect": long_side / short_side,
                "solidity": float(cv2.contourArea(contour)) / hull,
                "bright_halo": halo >= settings.head_halo
                and halo_median >= settings.head_halo_median,
                "strength": halo * min(area, 300 * scale**2) ** 0.5,
                "bbox": [x, y, w, h],
                "pixels": (np.nonzero(labels[y : y + h, x : x + w] == label), (y, x)),
            }
        )
    found.sort(key=lambda head: (not head["bright_halo"], -head["strength"]))
    spaced: list[dict[str, Any]] = []
    for head in found:
        if all(
            np.hypot(head["xy"][0] - other["xy"][0], head["xy"][1] - other["xy"][1])
            > settings.head_spacing * scale
            for other in spaced
        ):
            spaced.append(head)
    return spaced


def is_loose_head(head: dict[str, Any], settings: TracingSettings, scale: float) -> bool:
    return bool(
        settings.loose_min_area * scale**2 <= head["area"] <= settings.loose_max_area * scale**2
        and head["aspect"] >= settings.loose_min_aspect
        and head["solidity"] >= settings.loose_min_solidity
    )


def assign_heads(
    heads: list[dict[str, Any]],
    tails: list[NDArray[Any]],
    settings: TracingSettings,
    scale: float,
) -> tuple[list[list[int]], list[int]]:
    """(head indexes per tail, indexes of heads with no tail of their own).

    Strongest heads choose first. A tail takes one head at each end at most; a tail with a
    head at both ends is two sperm whose tails were joined. A weaker head close to a tail's
    own head, along that tail, is the same sperm's coiled midpiece.
    """
    arcs = [
        np.concatenate([[0.0], np.cumsum(np.linalg.norm(np.diff(t, axis=0), axis=1))])
        for t in tails
    ]
    taken: list[dict[int, tuple[int, float]]] = [{} for _ in tails]  # end -> (head, arc)
    loose = []
    for index, head in enumerate(heads):
        x, y = head["xy"]
        touching = []
        for t, path in enumerate(tails):
            distance = np.hypot(path[:, 0] - y, path[:, 1] - x)
            nearest = int(distance.argmin())
            if distance[nearest] <= settings.head_tail_reach * scale:
                touching.append((float(distance[nearest]), t, float(arcs[t][nearest])))
        ends = []
        for distance_to, t, arc in touching:
            end = 0 if arc <= arcs[t][-1] / 2 else 1
            to_end = min(arc, float(arcs[t][-1]) - arc)
            if to_end <= settings.head_end_reach * scale:
                crowded = any(
                    abs(arc - other) <= settings.one_sperm_reach * scale
                    for _, other in taken[t].values()
                )
                if end not in taken[t] and not crowded:
                    ends.append((to_end + distance_to, t, end, arc))
        if ends:
            _, t, end, arc = min(ends)
            taken[t][end] = (index, arc)
            continue
        same_sperm = any(
            abs(arc - other) <= settings.one_sperm_reach * scale
            for _, t, arc in touching
            for _, other in taken[t].values()
        )
        if not same_sperm and head["bright_halo"] and is_loose_head(head, settings, scale):
            loose.append(index)
    return [[taken[t][end][0] for end in sorted(taken[t])] for t in range(len(tails))], loose


def tail_straightness(path: NDArray[Any], window: float, scale: float) -> float:
    """Local straightness of the smoothed path.

    A pixel path climbs in steps, so a straight tail at 20-35 degrees measures about 0.83
    unsmoothed, the same as debris.
    """
    half = max(1, int(round(3 * scale)))
    if len(path) <= 4 * half:
        return local_straightness(path, window)
    padded = np.pad(path.astype(np.float64), ((half, half), (0, 0)), mode="edge")
    kernel = np.ones(2 * half + 1) / (2 * half + 1)
    smooth = np.stack([np.convolve(padded[:, axis], kernel, mode="valid") for axis in (0, 1)], 1)
    return local_straightness(smooth[half:-half], window)


def leaves_frame(path: NDArray[Any], shape: tuple[int, ...], margin: float) -> bool:
    return any(
        r < margin or c < margin or r >= shape[0] - margin or c >= shape[1] - margin
        for r, c in (path[0], path[-1])
    )


def analyze_traced(
    gray: NDArray[Any],
    settings: Settings | None = None,
    tracing: TracingSettings | None = None,
) -> dict[str, Any]:
    """Count sperm by tracing tails. Returns the same keys as sperm_count.analyze_image.

    Every traced tail is one instance (two sperm if it has a head at both ends). A headless
    tail that runs out of the frame is kept as kind "edge" and not counted: its head is
    probably outside the image.
    """
    settings = settings or Settings()
    tracing = tracing or TracingSettings()
    height, width = gray.shape
    scale = scale_factor(width, height, settings.magnification)
    masks = build_masks(gray, settings)
    masks["ridge"] = drop_halo_lines(gray, masks, tracing, scale)
    masks["sperm_pixels"] = cv2.bitwise_or(masks["ridge"], masks["blob"])
    cells = find_cells(masks, tracing, scale)

    tails = []
    n_labels, labels, stats, _ = cv2.connectedComponentsWithStats(
        masks["sperm_pixels"], connectivity=8
    )
    pad = 3
    for label in range(1, n_labels):
        x, y, w, h, _ = (int(v) for v in stats[label])
        if max(w, h) < tracing.min_tail * scale * 0.4:
            continue
        x0, y0 = max(x - pad, 0), max(y - pad, 0)
        x1, y1 = min(x + w + pad, width), min(y + h + pad, height)
        mass = (labels[y0:y1, x0:x1] == label).astype(np.uint8)
        halfwidth = cv2.distanceTransform(mass, cv2.DIST_L2, 3)
        paths = trace_tails(
            skeletonize(mass * 255), cells[y0:y1, x0:x1] & (mass > 0), halfwidth, tracing, scale
        )
        for path in paths:
            if path_length(path) >= tracing.min_tail * scale and (
                tail_straightness(path, settings.straightness_window * scale, scale)
                >= tracing.min_tail_straightness
            ):
                tails.append(path + np.array([y0, x0]))

    heads = find_head_candidates(masks, cells, tracing, scale)
    per_tail, loose = assign_heads(heads, tails, tracing, scale)
    instances: list[SpermInstance] = []
    instance_map = np.zeros((height, width), dtype=np.uint16)

    def candidate(index: int, reason: str) -> HeadCandidate:
        head = heads[index]
        return HeadCandidate(
            xy=list(head["xy"]),
            core_area_px=head["area"],
            tail_branches=0,
            terminating_branches=0,
            side_branches=0,
            neck_darkness=0.0,
            core_radius_px=0.0,
            dark_blob_id=-1,
            accepted=True,
            reason=reason,
        )

    for path, own in zip(tails, per_tail, strict=True):
        if own:
            kind = "intact" if len(own) == 1 else "overlap_cluster"
        elif leaves_frame(path, gray.shape, tracing.edge_margin * scale):
            kind = "edge"
        else:
            kind = "headless"
        line = np.zeros((height, width), dtype=np.uint8)
        cv2.polylines(line, [path[:, ::-1].astype(np.int32)], False, 1, max(3, int(5 * scale)))
        instance_map[line > 0] = len(instances) + 1
        rows, cols = path[:, 0], path[:, 1]
        length = path_length(path)
        chord = float(np.linalg.norm((path[0] - path[-1]).astype(np.float64)))
        instances.append(
            SpermInstance(
                instance_id=len(instances) + 1,
                kind=kind,
                head_count=len(own),
                tail_count=0 if kind == "edge" else max(1, len(own)),
                bbox_xywh=[
                    int(cols.min()),
                    int(rows.min()),
                    int(np.ptp(cols)) + 1,
                    int(np.ptp(rows)) + 1,
                ],
                area_px=int(np.count_nonzero(line)),
                tail_length_px=round(length, 1),
                straightness=round(chord / max(length, 1.0), 3),
                local_straightness=round(
                    tail_straightness(path, settings.straightness_window * scale, scale), 3
                ),
                path_fraction=1.0,
                heads_xy=[[round(v, 1) for v in heads[i]["xy"]] for i in own],
                head_candidates=[candidate(i, "at_tail_end") for i in own],
            )
        )
    for index in loose:
        head = heads[index]
        (ys, xs), (y, x) = head["pixels"]
        instance_map[ys + y, xs + x] = len(instances) + 1
        instances.append(
            SpermInstance(
                instance_id=len(instances) + 1,
                kind="tailless",
                head_count=1,
                tail_count=0,
                bbox_xywh=head["bbox"],
                area_px=head["area"],
                tail_length_px=0.0,
                straightness=0.0,
                local_straightness=0.0,
                path_fraction=0.0,
                heads_xy=[[round(v, 1) for v in head["xy"]]],
                head_candidates=[candidate(index, "loose_head")],
            )
        )
    return {
        "instances": instances,
        "instance_map": instance_map,
        "masks": masks,
        "counts": count_totals(instances),
        "edge_tails": sum(inst.kind == "edge" for inst in instances),
        "tail_paths": tails,
        "cells": cells,
        "magnification": settings.magnification,
        "method": "traced",
        "settings": settings,
    }


def analyze_auto(gray: NDArray[np.uint8], settings: Settings | None = None) -> dict[str, Any]:
    """Tail tracing, or the standard method if tracing finds almost no heads.

    An image with few sperm also goes to the standard method, which handles those well.
    Tracing is tuned for 20x only, so other magnifications always use the standard method.
    """
    settings = settings or Settings()
    if settings.magnification == REFERENCE_MAGNIFICATION:
        result = analyze_traced(gray, settings)
        if result["counts"]["total_heads"] >= AUTO_MIN_HEADS:
            return result
    return analyze_image(gray, settings)


def render_traced_overlay(image: NDArray[Any], result: dict[str, Any]) -> NDArray[Any]:
    """The image with every counted tail in its own color and every head numbered."""
    out = as_rgb(image).copy()
    draw_round_cells(out, result.get("round_cells"), 2)
    traced = [inst for inst in result["instances"] if inst.kind != "tailless"]
    for index, (inst, path) in enumerate(zip(traced, result["tail_paths"], strict=True)):
        color = {"headless": HEADLESS_COLOR, "edge": EDGE_COLOR}.get(
            inst.kind, TAIL_COLORS[index % len(TAIL_COLORS)]
        )
        cv2.polylines(out, [path[:, ::-1].astype(np.int32)], False, color, 2, cv2.LINE_AA)
    number = 0
    for inst in result["instances"]:
        color = TAILLESS_COLOR if inst.kind == "tailless" else HEAD_COLOR
        for x, y in inst.heads_xy:
            number += 1
            center = (int(round(x)), int(round(y)))
            cv2.circle(out, center, 18, color, 2, cv2.LINE_AA)
            cv2.putText(
                out,
                str(number),
                (center[0] + 17, center[1] - 10),
                cv2.FONT_HERSHEY_SIMPLEX,
                0.6,
                color,
                2,
                cv2.LINE_AA,
            )
    counts = result["counts"]
    key = [
        (f"Total sperm: {counts['total_sperm']}", None),
        (f"Intact: {counts['intact']} (each its own color)", TAIL_COLORS[0]),
        (f"Tail-less: {counts['tailless']}", TAILLESS_COLOR),
        (f"Head-less: {counts['headless']}", HEADLESS_COLOR),
        (f"Leaves the frame, not counted: {result['edge_tails']}", EDGE_COLOR),
    ]
    if result.get("round_cells") is not None:
        key.append((f"Round cells (not sperm): {len(result['round_cells'])}", CELL_COLOR))
    # The key goes under the image, so it hides nothing.
    panel = np.full((34 * ((len(key) + 2) // 3) + 12, out.shape[1], 3), 24, dtype=np.uint8)
    for i, (text, swatch) in enumerate(key):
        x, y = 16 + (i % 3) * (out.shape[1] // 3), 30 + (i // 3) * 34
        if swatch is not None:
            cv2.rectangle(panel, (x, y - 14), (x + 16, y + 2), swatch, -1)
        cv2.putText(
            panel,
            text,
            (x + 26, y),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.65,
            (255, 255, 255),
            1,
            cv2.LINE_AA,
        )
    return np.vstack([out, panel])
