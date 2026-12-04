"""Synthetic tests for the silver-stain pipeline (no lab data).

Scenes are drawn at the working resolution (2400x1800), with heads and tails
sized and colored like the Ward 40x silver-stained images: near-black heads
about 48x24 px, tan tails about 6 px wide, on a bright, nearly neutral
background with grey bubbles, white scratches, and dark specks.
"""

import csv
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

from eyespysc import silver_stain as ss
from eyespysc import sperm_count as sc

BACKGROUND = (214, 210, 200)
HEAD = (60, 55, 45)
TAIL = (185, 155, 105)
SIZE = (1800, 2400)  # height, width: the working resolution


def blank(seed=0):
    img = np.empty((*SIZE, 3), dtype=np.float32)
    img[:] = BACKGROUND
    # Uneven illumination: thresholds are relative to the local background.
    img *= np.linspace(0.85, 1.05, SIZE[1], dtype=np.float32)[None, :, None]
    return img, np.random.default_rng(seed)


def unit(angle_deg):
    return np.array([np.cos(np.radians(angle_deg)), np.sin(np.radians(angle_deg))])


def draw_head(img, xy, angle_deg):
    cv2.ellipse(img, tuple(int(v) for v in xy), (24, 12), angle_deg, 0, 360, HEAD, -1)


def draw_tail(img, start, angle_deg, length, wave=8.0):
    """A gently wavy tail from start along angle_deg."""
    direction = unit(angle_deg)
    normal = np.array([-direction[1], direction[0]])
    steps = np.linspace(0, length, int(length // 4) + 2)
    points = [start + direction * t + normal * wave * np.sin(t / 60.0) for t in steps]
    cv2.polylines(img, [np.array(points, dtype=np.int32)], False, TAIL, 6)
    return points[-1]


def draw_sperm(img, head_xy, angle_deg, tail_len=500, neck_gap=0.0):
    """Head at head_xy with its tail leaving along angle_deg."""
    head = np.array(head_xy, dtype=np.float64)
    draw_head(img, head, angle_deg)
    return draw_tail(img, head + unit(angle_deg) * (22 + neck_gap), angle_deg, tail_len)


def finish(img, rng):
    img = cv2.GaussianBlur(img, (0, 0), 1.2)
    img = img + rng.normal(0, 3.0, img.shape)
    return np.clip(img, 0, 255).astype(np.uint8)


def count(rgb):
    return ss.analyze_silver(rgb)["counts"]


class SilverCountingTests(unittest.TestCase):
    def test_single_sperm_is_intact(self):
        img, rng = blank(1)
        draw_sperm(img, (600, 600), 15)
        result = ss.analyze_silver(finish(img, rng))
        self.assertEqual(result["counts"]["total_sperm"], 1)
        self.assertEqual(result["counts"]["intact"], 1)
        (inst,) = result["instances"]
        self.assertEqual(inst.kind, "intact")
        hx, hy = inst.heads_xy[0]
        self.assertLess(np.hypot(hx - 600, hy - 600), 10)

    def test_two_separate_sperm(self):
        img, rng = blank(2)
        draw_sperm(img, (400, 400), 10)
        draw_sperm(img, (900, 1300), -20)
        counts = count(finish(img, rng))
        self.assertEqual((counts["total_sperm"], counts["intact"]), (2, 2))

    def test_crossing_sperm_count_as_two(self):
        img, rng = blank(3)
        draw_sperm(img, (600, 500), 30, tail_len=700)
        draw_sperm(img, (600, 1200), -30, tail_len=700)
        counts = count(finish(img, rng))
        self.assertEqual((counts["total_heads"], counts["total_tails"]), (2, 2))
        self.assertEqual(counts["total_sperm"], 2)

    def test_loose_head_and_loose_tail_are_one_sperm(self):
        img, rng = blank(4)
        draw_head(img, (500, 500), 40)
        draw_tail(img, np.array([1200.0, 900.0]), 0, 500)
        counts = count(finish(img, rng))
        self.assertEqual((counts["tailless"], counts["headless"]), (1, 1))
        self.assertEqual(counts["total_sperm"], 1)

    def test_bubbles_scratches_specks_and_debris_are_not_counted(self):
        img, rng = blank(5)
        for x, y in ((400, 400), (900, 700), (1500, 300), (2000, 1200)):
            cv2.circle(img, (x, y), 40, (165, 163, 158), -1)  # grey bubble: dark, no color
        cv2.line(img, (100, 1500), (2300, 1100), (252, 252, 250), 4)  # white scratch
        for x, y in ((700, 1300), (1200, 1400), (1800, 600)):
            cv2.circle(img, (x, y), 9, HEAD, -1)  # dark speck: far smaller than a head
        # A tan tangle the size of one on Prssly C: plenty of stained line in a
        # small box, but no long path.
        walk = rng.normal(0, 8, (30, 2)).cumsum(axis=0)
        walk = np.clip(walk - walk.mean(axis=0), -25, 25) + np.array([1600.0, 1500.0])
        cv2.polylines(img, [walk.astype(np.int32)], False, TAIL, 5)
        result = ss.analyze_silver(finish(img, rng))
        self.assertEqual(result["instances"], [])
        self.assertEqual(result["counts"]["total_sperm"], 0)

    def test_head_parted_from_its_tail_by_a_small_gap_is_intact(self):
        img, rng = blank(6)
        draw_sperm(img, (700, 700), 0, neck_gap=4)
        counts = count(finish(img, rng))
        self.assertEqual((counts["intact"], counts["total_sperm"]), (1, 1))

    def test_head_whose_tail_leaves_the_frame_is_intact(self):
        img, rng = blank(7)
        # About 110 px of tail in the frame, as on Prssly D.
        draw_sperm(img, (900, 130), -90, tail_len=300)
        counts = count(finish(img, rng))
        self.assertEqual((counts["intact"], counts["tailless"]), (1, 0))

    def test_same_field_at_three_resolutions(self):
        img, rng = blank(8)
        draw_sperm(img, (500, 500), 20)
        draw_sperm(img, (1300, 900), 200)
        draw_head(img, (2000, 1500), 70)
        rgb = finish(img, rng)
        expected = count(rgb)
        self.assertEqual((expected["intact"], expected["tailless"]), (2, 1))
        for width, height in ((1600, 1200), (4800, 3600)):
            resized = cv2.resize(rgb, (width, height), interpolation=cv2.INTER_AREA)
            result = ss.analyze_silver(resized)
            self.assertEqual(result["counts"], expected, width)
            self.assertEqual(result["instance_map"].shape, (height, width))
            factor = width / 2400
            heads = sorted(xy for inst in result["instances"] for xy in inst.heads_xy)
            self.assertLess(np.hypot(heads[0][0] - 500 * factor, heads[0][1] - 500 * factor), 15)

    def test_deterministic(self):
        img, rng = blank(9)
        draw_sperm(img, (600, 600), 15)
        rgb = finish(img, rng)
        first, second = ss.analyze_silver(rgb), ss.analyze_silver(rgb)
        self.assertEqual(first["counts"], second["counts"])
        self.assertTrue(np.array_equal(first["instance_map"], second["instance_map"]))

    def test_grayscale_input_finds_no_stained_tails(self):
        img, rng = blank(10)
        draw_sperm(img, (600, 600), 15)
        gray = cv2.cvtColor(finish(img, rng), cv2.COLOR_RGB2GRAY)
        counts = count(gray)
        self.assertEqual((counts["total_tails"], counts["tailless"]), (0, 1))

    def test_small_holes_fill_but_tail_loops_stay_open(self):
        mask = np.zeros((300, 300), np.uint8)
        cv2.circle(mask, (60, 60), 12, 255, 2)
        cv2.circle(mask, (200, 200), 60, 255, 3)
        filled = ss.fill_small_holes(mask, 1500)
        self.assertEqual(filled[60, 60], 255)
        self.assertEqual(filled[200, 200], 0)


class SilverOutputTests(unittest.TestCase):
    def scene(self, seed=11):
        img, rng = blank(seed)
        draw_sperm(img, (600, 600), 15)
        return finish(img, rng)

    def test_outputs_keep_color_and_name_the_stain(self):
        rgb = self.scene()
        result = ss.analyze_silver(rgb)
        result["draw_scale"] = ss.draw_scale_for(rgb)
        with tempfile.TemporaryDirectory() as tmp:
            out_dir = Path(tmp) / "out"
            summary = sc.write_outputs(Path("x.png"), rgb, result, out_dir)
            original = np.asarray(Image.open(out_dir / "original.png"))
            self.assertTrue(np.array_equal(original, rgb))
            self.assertEqual(np.asarray(Image.open(out_dir / "overlay.png")).shape, rgb.shape)
            self.assertEqual(summary["stain"], "silver")
            self.assertEqual(summary["magnification"], 40.0)
            self.assertNotIn("noise_sigma", summary)
            self.assertEqual(summary["total_sperm"], 1)
            data = json.loads((out_dir / "instances.json").read_text())
            self.assertEqual(data["instances"][0]["kind"], "intact")

    def test_overlay_draws_larger_for_large_frames(self):
        self.assertEqual(ss.draw_scale_for(np.zeros((1200, 1600, 3), np.uint8)), 1.0)
        self.assertEqual(ss.draw_scale_for(np.zeros((3600, 4800, 3), np.uint8)), 3.0)
        rgb = self.scene()
        result = ss.analyze_silver(rgb)
        result["draw_scale"] = 2.0
        overlay = sc.render_overlay(rgb, result)
        # The intact swatch of the count key, at twice the usual position.
        self.assertEqual(tuple(int(v) for v in overlay[88, 32]), sc.INTACT_COLOR)


class SilverCommandLineTests(unittest.TestCase):
    def run_cli(self, *args):
        return subprocess.run(
            [sys.executable, "-m", "eyespysc", *args], capture_output=True, text=True, check=False
        )

    def write_scene(self, path):
        img, rng = blank(12)
        draw_sperm(img, (600, 600), 15)
        draw_sperm(img, (1500, 1200), 190)
        path.parent.mkdir(parents=True, exist_ok=True)
        Image.fromarray(finish(img, rng)).save(path)

    def test_count_writes_silver_summary(self):
        with tempfile.TemporaryDirectory() as tmp:
            src = Path(tmp) / "in" / "ward.png"
            self.write_scene(src)
            out = Path(tmp) / "out"
            done = self.run_cli("--stain", "silver", "--input", str(src), "--output-root", str(out))
            self.assertEqual(done.returncode, 0, done.stderr)
            self.assertIn("ward.png: 2 sperm (2 intact", done.stdout)
            self.assertNotIn("barely visible", done.stdout)
            with (out / "summary.csv").open(newline="") as handle:
                (row,) = list(csv.DictReader(handle))
            self.assertEqual((row["total_sperm"], row["stain"]), ("2", "silver"))
            self.assertEqual(row["magnification"], "40.0")

    def test_preview_is_in_color(self):
        with tempfile.TemporaryDirectory() as tmp:
            src = Path(tmp) / "in" / "ward.png"
            self.write_scene(src)
            out = Path(tmp) / "previews"
            done = self.run_cli(
                "--stain", "silver", "--input", str(src), "--output-root", str(out),
                "--preview-only", "--json-progress",
            )  # fmt: skip
            self.assertEqual(done.returncode, 0, done.stderr)
            image = [json.loads(line) for line in done.stdout.splitlines()][1]
            preview = np.asarray(Image.open(image["preview"]))
            self.assertEqual(preview.shape, (1200, sc.PREVIEW_LONG_SIDE, 3))

    def test_magnification_flags_are_grayscale_only(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = str(Path(tmp) / "out")
            done = self.run_cli(
                "--stain", "silver", "--magnification", "20", "--input", tmp, "--output-root", out
            )
            self.assertNotEqual(done.returncode, 0)
            self.assertIn("40x images only", done.stderr)
            done = self.run_cli(
                "--stain", "silver", "--magnification-from-filename",
                "--input", tmp, "--output-root", out,
            )  # fmt: skip
            self.assertNotEqual(done.returncode, 0)
            self.assertIn("grayscale images only", done.stderr)
            done = self.run_cli("--stain", "sepia", "--input", tmp, "--output-root", out)
            self.assertNotEqual(done.returncode, 0)


if __name__ == "__main__":
    unittest.main()
