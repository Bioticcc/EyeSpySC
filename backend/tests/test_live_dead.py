"""Synthetic tests for the live/dead fluorescence pipeline (no lab data).

Heads are blurred ellipses of about 14x8 px on black with a little noise, like the lab's
1280x960 images; round cells are evenly lit discs.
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

from eyespysc import live_dead as ld
from eyespysc import sperm_count as sc

RED, GREEN = 0, 1


def scene(size=(480, 640)):
    return np.zeros((*size, 3), np.float32)


def add_head(img, xy, channel, peak=120.0, angle=30, blur=1.5, axes=(6, 3)):
    layer = np.zeros(img.shape[:2], np.float32)
    cv2.ellipse(layer, xy, axes, angle, 0, 360, 1.0, -1)
    layer = cv2.GaussianBlur(layer, (0, 0), blur)
    img[..., channel] += layer * peak / layer.max()


def add_disc(img, xy, channel, radius, level):
    layer = np.zeros(img.shape[:2], np.float32)
    cv2.circle(layer, xy, radius, float(level), -1)
    img[..., channel] += cv2.GaussianBlur(layer, (0, 0), 1.0)


def finish(img, seed=1):
    noise = np.random.default_rng(seed).normal(0, 1.0, img.shape)
    return np.clip(img + noise, 0, 255).astype(np.uint8)


def counts(img):
    return ld.analyze_live_dead(finish(img))["counts"]


class LiveDeadTests(unittest.TestCase):
    def assert_counts(self, img, live, dead):
        found = counts(img)
        self.assertEqual((found["live"], found["dead"]), (live, dead))
        self.assertEqual(found["total_sperm"], live + dead)
        return found

    def test_colors_and_share(self):
        img = scene()
        for i in range(3):
            add_head(img, (100 + 80 * i, 100), GREEN, angle=40 * i)
        add_head(img, (100, 300), RED)
        self.assertEqual(self.assert_counts(img, 3, 1)["percent_live"], 75.0)

    def test_empty_image(self):
        self.assertIsNone(self.assert_counts(scene(), 0, 0)["percent_live"])

    def test_dim_heads_count(self):
        img = scene()
        add_head(img, (100, 100), GREEN, peak=14)
        add_head(img, (300, 100), RED, peak=14)
        self.assert_counts(img, 1, 1)

    def test_out_of_focus_head_counts_but_even_disc_does_not(self):
        img = scene()
        add_head(img, (150, 150), RED, peak=40, blur=4.0, axes=(8, 3))
        add_disc(img, (400, 150), RED, 9, 40)
        self.assert_counts(img, 0, 1)

    def test_round_cells_specks_and_tails_do_not_count(self):
        img = scene()
        add_disc(img, (100, 100), GREEN, 15, 90)
        add_disc(img, (300, 100), RED, 9, 255)
        add_disc(img, (450, 100), GREEN, 1, 200)
        cv2.line(img, (100, 300), (220, 360), (0, 25, 0), 3)
        self.assert_counts(img, 0, 0)

    def test_saturated_head_counts(self):
        img = scene()
        add_head(img, (150, 150), GREEN, peak=900, blur=2.0, axes=(7, 3))
        self.assert_counts(img, 1, 0)

    def test_touching_heads_are_separate(self):
        img = scene()
        add_head(img, (150, 150), RED, angle=0)
        add_head(img, (150, 160), RED, angle=0)
        self.assert_counts(img, 0, 2)

    def test_head_in_both_colors_counts_once_in_the_stronger(self):
        img = scene()
        add_head(img, (100, 100), GREEN, peak=120)
        add_head(img, (100, 100), RED, peak=80)
        add_head(img, (300, 100), GREEN, peak=60)
        add_head(img, (300, 100), RED, peak=110)
        self.assertEqual(self.assert_counts(img, 1, 1)["both_colors"], 2)

    def test_droplet_on_a_tail_does_not_count(self):
        img = scene()
        cv2.line(img, (150, 150), (210, 150), (0, 12, 0), 3)
        add_head(img, (150, 150), GREEN, peak=200, angle=0)
        add_head(img, (205, 150), GREEN, peak=25, angle=0, axes=(3, 4))
        self.assert_counts(img, 1, 0)

    def test_scale_bar_is_ignored(self):
        img = scene()
        img[440:470, 440:630] = 255
        cv2.line(img, (450, 462), (620, 462), (90, 90, 90), 1)
        add_head(img, (100, 100), GREEN)
        self.assert_counts(img, 1, 0)

    def test_larger_captures_give_the_same_counts_and_positions(self):
        img = scene((960, 1280))
        add_head(img, (300, 200), GREEN)
        add_head(img, (900, 700), RED)
        large = cv2.resize(finish(img), (2560, 1920), interpolation=cv2.INTER_CUBIC)
        with tempfile.TemporaryDirectory() as tmp:
            result = ld.analyze_live_dead(large)
            ld.write_live_dead_outputs(Path("a.tif"), large, result, Path(tmp))
            heads = json.loads((Path(tmp) / "instances.json").read_text())["heads"]
        self.assertEqual(sorted(head["color"] for head in heads), ["dead", "live"])
        live = next(head for head in heads if head["color"] == "live")
        self.assertLess(np.hypot(live["x"] - 600.5, live["y"] - 400.5), 3)


class FileChoiceTests(unittest.TestCase):
    def test_single_colors_are_left_out_only_beside_the_merged_image(self):
        paths = [
            Path(p)
            for p in (
                "in/a.tif", "in/a_ch00.tif", "in/a_ch01.tif", "in/b_ch00.tif",
                "in/MetaData/logo.jpg", "other/a_ch00.tif",
            )
        ]  # fmt: skip
        kept = [p.as_posix() for p in sc.one_image_per_field(paths)]
        self.assertEqual(kept, ["in/a.tif", "in/b_ch00.tif", "other/a_ch00.tif"])


class LiveDeadCommandLineTests(unittest.TestCase):
    def run_cli(self, *args):
        return subprocess.run(
            [sys.executable, "-m", "eyespysc", "--stain", "livedead", *args],
            capture_output=True, text=True, check=False,
        )  # fmt: skip

    def test_count_a_folder(self):
        with tempfile.TemporaryDirectory() as tmp:
            src, out = Path(tmp) / "in", Path(tmp) / "out"
            src.mkdir()
            for name, live, dead in (("a", 9, 1), ("b", 1, 9)):
                img = scene()
                for i in range(live + dead):
                    add_head(img, (40 + 60 * i, 100), GREEN if i < live else RED)
                Image.fromarray(finish(img)).save(src / f"{name}.tif")
            # A broken copy of one color must not stop the run.
            (src / "a_ch00.tif").write_bytes(b"II*\0")
            done = self.run_cli("--input", str(src), "--output-root", str(out))
            self.assertEqual(done.returncode, 0, done.stderr)
            self.assertIn("a.tif: 10 sperm (9 live, 1 dead, 90.0% live;", done.stdout)
            with (out / "summary.csv").open(newline="") as handle:
                rows = list(csv.DictReader(handle))
            self.assertEqual([row["live"] for row in rows], ["9", "1"])
            self.assertEqual(rows[0]["stain"], "livedead")
            with (out / "batch_stats.csv").open(newline="") as handle:
                stats = {row["count"]: row for row in csv.DictReader(handle)}
            self.assertEqual(
                list(stats), ["total_sperm", "live", "dead", "both_colors", "percent_live"]
            )
            self.assertEqual(stats["percent_live"]["total"], "50.0")
            self.assertEqual(np.asarray(Image.open(out / "a" / "original.png")).shape[2], 3)
            for name in ("overlay", "candidate_pixels", "sperm_mask", "instance_labels"):
                self.assertTrue((out / "a" / f"{name}.png").is_file(), name)

    def test_grayscale_options_are_refused(self):
        with tempfile.TemporaryDirectory() as tmp:
            for option in (["--magnification", "40"], ["--method", "traced"]):
                done = self.run_cli(*option, "--input", tmp, "--output-root", f"{tmp}/out")
                self.assertNotEqual(done.returncode, 0)


if __name__ == "__main__":
    unittest.main()
