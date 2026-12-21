import csv
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import cv2
import numpy as np

from eyespysc import sperm_count as sc
from eyespysc.cell_count import find_round_cells

BACKGROUND = 139
SIZE = (700, 900)  # height, width


def blank(seed=0):
    return np.full(SIZE, BACKGROUND, dtype=np.float32), np.random.default_rng(seed)


def draw_round_cell(img, xy, radius, body=110, halo=30.0):
    """Phase contrast: an even dark body with a bright halo that fades outside it.

    Body and halo strength are about those of the lab's CD1 cells, in noise units.
    """
    rows, cols = np.mgrid[: img.shape[0], : img.shape[1]]
    dist = np.hypot(cols - xy[0], rows - xy[1])
    outside = dist > radius
    img[outside] += halo * np.exp(-(((dist[outside] - radius) / 6.0) ** 2))
    img[~outside] = body


def draw_grainy_clump(img, xy, radius, rng):
    """Same size and halo as a cell, but its inside is dark and light grains."""
    draw_round_cell(img, xy, radius)
    for _ in range(60):
        angle, dist = rng.uniform(0, 2 * np.pi), rng.uniform(0, radius - 3)
        center = (int(xy[0] + dist * np.cos(angle)), int(xy[1] + dist * np.sin(angle)))
        cv2.circle(img, center, 2, float(rng.choice([55, 150])), -1)


def finish(img, rng):
    img = cv2.GaussianBlur(img, (0, 0), 1.5)
    img = img + rng.normal(0, 2.5, img.shape)
    return np.clip(img, 0, 255).astype(np.uint8)


def cells_in(gray):
    masks = sc.build_masks(gray, sc.Settings())
    return find_round_cells(gray, masks["darkness"], masks["noise"])


class RoundCellTests(unittest.TestCase):
    def test_smooth_round_cell_with_a_halo_is_found_once(self):
        img, rng = blank(1)
        draw_round_cell(img, (400, 300), 18)
        cells = cells_in(finish(img, rng))
        self.assertEqual(len(cells), 1)
        self.assertLess(np.hypot(cells[0].x - 400, cells[0].y - 300), 4)
        self.assertLess(abs(cells[0].radius - 18), 5)

    def test_a_tail_across_a_cell_neither_splits_nor_hides_it(self):
        img, rng = blank(2)
        draw_round_cell(img, (400, 300), 20)
        cv2.line(img, (250, 250), (600, 360), 118, 2)
        self.assertEqual(len(cells_in(finish(img, rng))), 1)

    def test_two_touching_cells_count_as_two(self):
        img, rng = blank(3)
        draw_round_cell(img, (400, 300), 18)
        draw_round_cell(img, (450, 300), 18)
        self.assertEqual(len(cells_in(finish(img, rng))), 2)

    def test_grainy_clump_is_not_a_round_cell(self):
        img, rng = blank(4)
        draw_grainy_clump(img, (400, 300), 22, rng)
        self.assertEqual(cells_in(finish(img, rng)), [])

    def test_small_round_bodies_and_sperm_heads_are_not_cells(self):
        img, rng = blank(5)
        draw_round_cell(img, (200, 200), 8)
        cv2.ellipse(img, (500, 300), (11, 7), 20, 0, 360, 75, -1)
        cv2.line(img, (510, 304), (760, 395), 118, 2)
        self.assertEqual(cells_in(finish(img, rng)), [])

    def test_a_dark_disk_without_a_halo_is_not_a_cell(self):
        img, rng = blank(6)
        cv2.circle(img, (400, 300), 18, 110, -1)
        self.assertEqual(cells_in(finish(img, rng)), [])

    def test_empty_image_has_no_cells(self):
        img, rng = blank(7)
        self.assertEqual(cells_in(finish(img, rng)), [])


class RoundCellOutputTests(unittest.TestCase):
    def run_cli(self, *args):
        return subprocess.run(
            [sys.executable, "-m", "eyespysc", *args], capture_output=True, text=True, check=False
        )

    def write_cell_image(self, path):
        img, rng = blank(8)
        draw_round_cell(img, (400, 300), 18)
        gray = finish(img, rng)
        path.parent.mkdir(parents=True, exist_ok=True)
        cv2.imwrite(str(path), gray)
        return gray

    def test_cli_reports_round_cells_and_outlines_them(self):
        with tempfile.TemporaryDirectory() as tmp:
            gray = self.write_cell_image(Path(tmp) / "in" / "cell.png")
            out = Path(tmp) / "out"
            done = self.run_cli("--input", str(Path(tmp) / "in"), "--output-root", str(out))
            self.assertEqual(done.returncode, 0, done.stderr)
            self.assertIn("1 round cells", done.stdout)
            with (out / "summary.csv").open(newline="") as handle:
                rows = list(csv.DictReader(handle))
            self.assertEqual(rows[0]["round_cells"], "1")
            self.assertEqual(rows[0]["total_sperm"], "0")
            with (out / "batch_stats.csv").open(newline="") as handle:
                stats = {row["count"]: row for row in csv.DictReader(handle)}
            self.assertEqual(stats["round_cells"]["total"], "1")
            data = json.loads((out / "cell" / "instances.json").read_text())
            self.assertEqual(len(data["round_cells"]), 1)
            cell = data["round_cells"][0]
            overlay = cv2.cvtColor(cv2.imread(str(out / "cell" / "overlay.png")), cv2.COLOR_BGR2RGB)
            ring = int(round(cell["radius"])) + 2
            right = overlay[int(round(cell["y"])), int(round(cell["x"])) + ring]
            self.assertEqual(tuple(int(v) for v in right), sc.CELL_COLOR)
            self.assertFalse(np.array_equal(overlay[..., 0], gray))

    def test_round_cells_are_only_measured_at_20x(self):
        with tempfile.TemporaryDirectory() as tmp:
            self.write_cell_image(Path(tmp) / "in" / "cell.png")
            out = Path(tmp) / "out"
            done = self.run_cli(
                "--input", str(Path(tmp) / "in"), "--output-root", str(out), "--magnification", "40"
            )
            self.assertEqual(done.returncode, 0, done.stderr)
            with (out / "summary.csv").open(newline="") as handle:
                rows = list(csv.DictReader(handle))
            self.assertEqual(rows[0]["round_cells"], "")

    def test_round_cells_leave_the_sperm_counts_alone(self):
        img, rng = blank(9)
        draw_round_cell(img, (600, 450), 20)
        cv2.ellipse(img, (200, 200), (11, 7), 20, 0, 360, 75, -1)
        cv2.line(img, (210, 204), (460, 295), 118, 2)
        gray = finish(img, rng)
        result = sc.analyze_image(gray)
        before = dict(result["counts"])
        sc.add_round_cells(gray, result)
        self.assertEqual(len(result["round_cells"]), 1)
        self.assertEqual(result["counts"], before)


if __name__ == "__main__":
    unittest.main()
