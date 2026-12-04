import csv
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import cv2
import numpy as np
from PIL import Image

from eyespysc import sperm_count as sc
from eyespysc import tail_tracing as tt

BACKGROUND = 103
SIZE = (700, 900)  # height, width


def blank(seed):
    return np.full(SIZE, BACKGROUND, dtype=np.float32), np.random.default_rng(seed)


def draw_sperm(img, head_xy, angle_deg, tail_len=330, head=True):
    """A sperm with the bright halo of strong phase contrast around its head and midpiece."""
    direction = np.array([np.cos(np.radians(angle_deg)), np.sin(np.radians(angle_deg))])
    start = np.array(head_xy, dtype=np.float64)
    points = [tuple(int(v) for v in start + direction * d) for d in (14, 90, 90 + tail_len)]
    halo = np.zeros_like(img)
    if head:
        cv2.ellipse(halo, tuple(head_xy), (26, 17), angle_deg, 0, 360, 34, -1)
    cv2.line(halo, points[0], points[1], 18, 15)
    img += cv2.GaussianBlur(halo, (0, 0), 3)
    cv2.line(img, points[0], points[1], 60, 4)
    cv2.line(img, points[1], points[2], 84, 2)
    if head:
        cv2.ellipse(img, tuple(head_xy), (16, 7), angle_deg, 0, 360, 55, -1)


def finish(img, rng):
    img = cv2.GaussianBlur(img, (0, 0), 0.8) + rng.normal(0, 2.0, img.shape)
    return np.clip(img, 0, 255).astype(np.uint8)


class TailTracingTests(unittest.TestCase):
    def test_crossing_tails_are_two_separate_intact_sperm(self):
        img, rng = blank(1)
        draw_sperm(img, (150, 150), 35)
        draw_sperm(img, (150, 520), -35)
        result = tt.analyze_traced(finish(img, rng))
        self.assertEqual(result["counts"]["total_sperm"], 2)
        self.assertEqual([i.kind for i in result["instances"]], ["intact", "intact"])
        for inst, path in zip(result["instances"], result["tail_paths"], strict=True):
            # Each path ends on the side it is heading for: it went straight on at the crossing.
            (x, y) = inst.heads_xy[0]
            far = max(path[[0, -1]], key=lambda p: np.hypot(p[1] - x, p[0] - y))
            self.assertGreater((far[0] - y) * (1 if y < 350 else -1), 150)

    def test_many_crossings_are_counted(self):
        img, rng = blank(2)
        for y in (100, 220, 340):
            draw_sperm(img, (120, y), 25)
            draw_sperm(img, (760, y), 155)
        result = tt.analyze_traced(finish(img, rng))
        self.assertEqual(result["counts"]["total_sperm"], 6)

    def test_halo_does_not_make_a_second_tail(self):
        img, rng = blank(3)
        draw_sperm(img, (150, 300), 10)
        result = tt.analyze_traced(finish(img, rng))
        self.assertEqual(result["counts"]["total_tails"], 1)
        self.assertEqual(result["counts"]["total_sperm"], 1)

    def test_headless_tail_counts_only_if_it_ends_inside_the_frame(self):
        img, rng = blank(4)
        draw_sperm(img, (250, 200), 10, head=False)
        draw_sperm(img, (-80, 500), 5, head=False)
        result = tt.analyze_traced(finish(img, rng))
        self.assertEqual(sorted(i.kind for i in result["instances"]), ["edge", "headless"])
        self.assertEqual(result["edge_tails"], 1)
        self.assertEqual(result["counts"]["total_sperm"], 1)

    def test_round_cells_and_noise_are_not_counted(self):
        img, rng = blank(5)
        for x, y in [(200, 200), (450, 350), (700, 500)]:
            cv2.circle(img, (x, y), 26, 70, -1)
        self.assertEqual(tt.analyze_traced(finish(img, rng))["counts"]["total_sperm"], 0)
        noise, rng = blank(6)
        self.assertEqual(tt.analyze_traced(finish(noise, rng))["counts"]["total_sperm"], 0)

    def test_a_tail_holds_one_head_per_end(self):
        tail = np.array([[300, x] for x in range(100, 600)])
        head = {"area": 200, "aspect": 2.0, "solidity": 0.9, "bright_halo": True}
        heads = [{**head, "xy": xy} for xy in [(105.0, 300.0), (160.0, 302.0), (595.0, 300.0)]]
        per_tail, loose = tt.assign_heads(heads, [tail], tt.TracingSettings(), 1.0)
        self.assertEqual(per_tail, [[0, 2]])
        self.assertEqual(loose, [], "a second head beside the first is the same sperm")


class TracedCommandTests(unittest.TestCase):
    def run_main(self, *args):
        with mock.patch.object(sys, "argv", ["eyespysc", *map(str, args)]):
            sc.main()

    def test_command_line_writes_traced_results(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            img, rng = blank(1)
            draw_sperm(img, (150, 300), 10)
            Image.fromarray(finish(img, rng)).save(root / "a.png")
            self.run_main(
                *("--input", root / "a.png", "--output-root", root / "out"),
                *("--method", "traced", "--minimal"),
            )
            summary = (root / "out" / "summary.csv").read_text().splitlines()
            self.assertIn("edge_tails", summary[0])
            self.assertIn("traced", summary[1])
            for name in ("original", "overlay", "candidate_pixels"):
                self.assertTrue((root / "out" / "a" / f"{name}.png").is_file())

    def test_automatic_uses_the_standard_method_when_tracing_finds_few_heads(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "in").mkdir()
            crowded, rng = blank(2)
            for y in (100, 220, 340):
                draw_sperm(crowded, (120, y), 25)
                draw_sperm(crowded, (760, y), 155)
            Image.fromarray(finish(crowded, rng)).save(root / "in" / "crowded.png")
            sparse, rng = blank(1)
            draw_sperm(sparse, (150, 300), 10)
            Image.fromarray(finish(sparse, rng)).save(root / "in" / "sparse.png")
            self.run_main("--input", root / "in", "--output-root", root / "out", "--minimal")
            with (root / "out" / "summary.csv").open(newline="") as handle:
                rows = {Path(row["image"]).stem: row for row in csv.DictReader(handle)}
            self.assertEqual(rows["crowded"]["method"], "traced")
            self.assertEqual(rows["crowded"]["total_sperm"], "6")
            self.assertEqual(rows["crowded"]["barely_visible"], "")
            self.assertEqual(rows["sparse"]["method"], "standard")
            self.assertEqual(rows["sparse"]["edge_tails"], "")
            with (root / "out" / "batch_stats.csv").open(newline="") as handle:
                stats = {row["count"]: row for row in csv.DictReader(handle)}
            self.assertEqual(stats["barely_visible"]["total"], rows["sparse"]["barely_visible"])

    def test_automatic_never_traces_other_magnifications(self):
        with mock.patch.object(tt, "analyze_traced") as traced:
            img, rng = blank(7)
            tt.analyze_auto(finish(img, rng), sc.settings_for_magnification(40))
        traced.assert_not_called()

    def test_tracing_is_refused_for_silver_stain(self):
        with tempfile.TemporaryDirectory() as tmp, self.assertRaises(SystemExit):
            self.run_main(
                *("--input", tmp, "--output-root", Path(tmp) / "out"),
                *("--method", "traced", "--stain", "silver"),
            )


if __name__ == "__main__":
    unittest.main()
