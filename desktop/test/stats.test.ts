import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  AUTO_MIN_HEADS,
  baseName,
  batchStats,
  COLOR_KEY,
  colorKeyFor,
  compareToMean,
  countTable,
  folderTimestamp,
  formatNumber,
  joinPath,
  LIVE_DEAD_KEY,
  METHOD_CHOICES,
  parentPath,
  percentLive,
  STAINS,
  trimFolder,
} from "../src/stats.ts";

test("batch stats for odd and even counts", () => {
  assert.equal(batchStats([]), null);
  assert.deepEqual(batchStats([15, 20, 9]), {
    images: 3,
    total: 44,
    mean: 44 / 3,
    median: 15,
    min: 9,
    max: 20,
  });
  assert.equal(batchStats([4, 1, 3, 2])?.median, 2.5);
});

test("count table covers every count, in order", () => {
  assert.deepEqual(countTable([]), []);
  const one = { total_sperm: 5, intact: 2, tailless: 1, headless: 2, total_heads: 3, total_tails: 4, barely_visible: 1, overlap_clusters: 0 };
  const two = { total_sperm: 9, intact: 4, tailless: 3, headless: 2, total_heads: 7, total_tails: 6, barely_visible: 3, overlap_clusters: 1 };
  const table = countTable([one, two]);
  assert.deepEqual(
    table.map((row) => row.label),
    ["Total sperm", "Intact", "Tail-less", "Head-less", "Total heads", "Total tails", "Barely visible"],
  );
  assert.equal(table[0].stats.total, 14);
  assert.equal(table[5].stats.mean, 5);
  assert.equal(table[6].stats.total, 4);
});

test("the color key matches the overlay colors", () => {
  const source = readFileSync(new URL("../../backend/src/eyespysc/sperm_count.py", import.meta.url), "utf8");
  for (const { constant, rgb } of [...COLOR_KEY, ...LIVE_DEAD_KEY]) {
    const match = source.match(new RegExp(`^${constant} = \\((\\d+), (\\d+), (\\d+)\\)$`, "m"));
    assert.ok(match, `${constant} is missing from sperm_count.py`);
    assert.deepEqual(match.slice(1).map(Number), rgb, constant);
  }
});

test("number formatting and mean comparison", () => {
  assert.equal(formatNumber(15), "15");
  assert.equal(formatNumber(14.666), "14.7");
  assert.equal(compareToMean(17, 15.6), "+1.4 vs. the mean of 15.6");
  assert.equal(compareToMean(12, 15.6), "−3.6 vs. the mean of 15.6");
});

test("folder timestamp is local time and folder-safe", () => {
  assert.equal(folderTimestamp(new Date(2026, 9, 30, 14, 5, 7)), "2026-10-30 14.05.07");
});

test("path helpers", () => {
  assert.equal(baseName("/data/caput/"), "caput");
  assert.equal(baseName("/data/caput/a.tif"), "a.tif");
  assert.equal(parentPath("/data/caput/a.tif"), "/data/caput");
  assert.equal(parentPath("/a.tif"), "/");
  assert.equal(trimFolder("/data/caput/"), "/data/caput");
  assert.equal(trimFolder("/"), "/");
  assert.equal(joinPath("/data/", "a.csv"), "/data/a.csv");
  assert.equal(joinPath("/", "a.csv"), "/a.csv");
  // Not a separator on Linux and Mac.
  assert.equal(baseName("/data/one\\two"), "one\\two");
  assert.equal(parentPath("/data/one\\two"), "/data");
  assert.equal(joinPath("/data/one\\", "a.csv"), "/data/one\\/a.csv");
});

test("path helpers on Windows", () => {
  assert.equal(baseName("C:\\data\\TS"), "TS");
  assert.equal(baseName("C:\\data\\TS\\"), "TS");
  assert.equal(baseName("C:/data/TS"), "TS");
  assert.equal(parentPath("C:\\data\\Müller 1\\a.tif"), "C:\\data\\Müller 1");
  assert.equal(trimFolder("C:\\data\\"), "C:\\data");
  assert.equal(joinPath("C:\\Users\\Lab user", "EyeSpySC results"), "C:\\Users\\Lab user\\EyeSpySC results");
  // A drive root keeps its slash as a folder, and loses its colon as a name.
  assert.equal(trimFolder("D:\\"), "D:\\");
  assert.equal(joinPath("D:\\", "hand_counts.csv"), "D:\\hand_counts.csv");
  assert.equal(parentPath("D:\\a.tif"), "D:\\");
  assert.equal(baseName("D:\\"), "D");
  assert.equal(baseName(parentPath("D:\\a.tif")), "D");
  // A lab file server.
  assert.equal(baseName("\\\\server\\images\\"), "images");
  assert.equal(parentPath("\\\\server\\images\\a.tif"), "\\\\server\\images");
  assert.equal(joinPath("\\\\server\\images", "x"), "\\\\server\\images\\x");
});

test("silver stain has no barely visible row or color", () => {
  const one = { total_sperm: 5, intact: 4, tailless: 0, headless: 1, total_heads: 4, total_tails: 5, barely_visible: 0, overlap_clusters: 0 };
  assert.equal(countTable([one], "grayscale").length, 7);
  assert.deepEqual(
    countTable([one], "silver").map((row) => row.key),
    ["total_sperm", "intact", "tailless", "headless", "total_heads", "total_tails"],
  );
  assert.equal(colorKeyFor("grayscale").length, COLOR_KEY.length);
  assert.ok(!colorKeyFor("silver").some(({ constant }) => constant === "BARELY_VISIBLE_COLOR"));
});

test("stains match the CLI's --stain choices and magnifications", () => {
  const source = readFileSync(new URL("../../backend/src/eyespysc/sperm_count.py", import.meta.url), "utf8");
  const match = source.match(/^STAINS = \(([^)]*)\)$/m);
  assert.ok(match, "STAINS is missing from sperm_count.py");
  assert.deepEqual(Object.keys(STAINS), [...match[1].matchAll(/"([a-z]+)"/g)].map((m) => m[1]));
  assert.equal(STAINS.grayscale.objective, "20x");
  assert.equal(STAINS.silver.objective, "40x");
  assert.equal(STAINS.livedead.objective, "20x");
  assert.equal(STAINS.grayscale.folderTag, "");
});

test("tail tracing settings match the CLI", () => {
  const read = (file: string) => readFileSync(new URL(`../../backend/src/eyespysc/${file}`, import.meta.url), "utf8");
  const methods = read("sperm_count.py").match(/^METHODS = \(([^)]*)\)$/m);
  assert.ok(methods, "METHODS is missing from sperm_count.py");
  assert.deepEqual(
    METHOD_CHOICES.map(({ method }) => method).sort(),
    [...methods[1].matchAll(/"([a-z]+)"/g)].map((m) => m[1]).sort(),
  );
  const tracing = read("tail_tracing.py");
  assert.match(tracing, new RegExp(`^AUTO_MIN_HEADS = ${AUTO_MIN_HEADS}$`, "m"));
  const key = colorKeyFor("grayscale", "traced");
  const edge = key.find(({ constant }) => constant === "EDGE_COLOR");
  assert.ok(edge && tracing.includes(`EDGE_COLOR = (${edge.rgb.join(", ")})`));
  assert.ok(!key.some(({ constant }) => constant === "BARELY_VISIBLE_COLOR"));
});

test("barely visible covers only the images that measured it", () => {
  const standard = { total_sperm: 5, intact: 4, tailless: 0, headless: 1, total_heads: 4, total_tails: 5, barely_visible: 3, overlap_clusters: 0 };
  const traced = { ...standard, barely_visible: null };
  const row = (summaries: (typeof standard | typeof traced)[]) =>
    countTable(summaries).find(({ key }) => key === "barely_visible")?.stats;
  assert.equal(row([standard, traced])?.images, 1);
  assert.equal(row([standard, traced])?.total, 3);
  assert.equal(row([traced]), undefined);
});

test("round cells: a batch row when measured, and white rings in the grayscale keys only", () => {
  const counted = { total_sperm: 5, intact: 4, tailless: 0, headless: 1, total_heads: 4, total_tails: 5, barely_visible: 0, overlap_clusters: 0 };
  const cells = countTable([{ ...counted, round_cells: 3 }, { ...counted, round_cells: null }]).find(({ key }) => key === "round_cells");
  assert.deepEqual(cells && [cells.label, cells.stats.images, cells.stats.total], ["Round cells", 1, 3]);
  assert.ok(!countTable([counted]).some(({ key }) => key === "round_cells"));
  const isCell = ({ constant }: { constant: string }) => constant === "CELL_COLOR";
  assert.ok(colorKeyFor("grayscale").some(isCell));
  assert.ok(colorKeyFor("grayscale", "traced").some(isCell));
  assert.ok(!colorKeyFor("silver").some(isCell));
});

test("live/dead: its own rows and key, and a batch share over all sperm", () => {
  const one = { total_sperm: 10, live: 9, dead: 1, percent_live: 90, both_colors: 1 };
  const two = { total_sperm: 90, live: 9, dead: 81, percent_live: 10, both_colors: 2 };
  assert.deepEqual(
    countTable([one, two], "livedead").map(({ label, stats }) => [label, stats.total]),
    [["Total sperm", 100], ["Live", 18], ["Dead", 82], ["Both colors", 3]],
  );
  assert.equal(percentLive([one, two]), 18);
  assert.equal(percentLive([{ total_sperm: 0, live: 0, dead: 0, percent_live: null, both_colors: 0 }]), null);
  assert.deepEqual(colorKeyFor("livedead").map(({ label }) => label), ["Live", "Dead"]);
});
