import assert from "node:assert/strict";
import { test } from "node:test";

import {
  matchImage,
  NEW_COUNT_FILE,
  parseCsv,
  pointNear,
  pointsPath,
  readCounts,
  readPoints,
  setCount,
  setPoints,
  toCsv,
} from "../src/handCount.ts";

const NAMES = ["TS1_803.tif", "TS1_804.tif", "a/cell_1.png", "b/cell_1.png"];

test("CSV text survives a round trip, including quotes, commas and Windows line ends", () => {
  const rows = [["image", "notes"], ["a.tif", 'He said "two, maybe"'], ["b.tif", "line\nbreak"]];
  assert.deepEqual(parseCsv(toCsv(rows)), rows);
  assert.deepEqual(parseCsv("\uFEFFimage,n\r\na.tif,\r\n"), [["image", "n"], ["a.tif", ""]]);
  assert.throws(() => parseCsv('image\n"a.tif'), /unclosed/);
});

test("cells match images by path, longer path, file name, or name without extension", () => {
  assert.equal(matchImage("TS1_803.tif", NAMES), "TS1_803.tif");
  assert.equal(matchImage("inputsTest/set/TS1_803.tif", NAMES), "TS1_803.tif");
  assert.equal(matchImage("TS1_804", NAMES), "TS1_804.tif");
  assert.equal(matchImage("C:\\data\\b\\cell_1.png", NAMES), "b/cell_1.png");
  assert.equal(matchImage("cell_1.png", NAMES), null, "ambiguous names never match");
  assert.equal(matchImage("", NAMES), null);
  assert.equal(matchImage("TS1_80", NAMES), null);
});

test("a new file gets one row per counted image", () => {
  let text = setCount(NEW_COUNT_FILE, "TS1_804.tif", NAMES, 3);
  text = setCount(text, "TS1_803.tif", NAMES, 0);
  text = setCount(text, "TS1_804.tif", NAMES, 4);
  assert.equal(text, "image,hand_count\nTS1_804.tif,4\nTS1_803.tif,0\n");
  assert.deepEqual([...readCounts(text, NAMES)], [["TS1_804.tif", 4], ["TS1_803.tif", 0]]);
});

test("an existing file keeps its other columns, rows and hand counts", () => {
  const existing = "image,hand_sperm,rc5_total_sperm\nTS1_803.tif,12,9\nother.tif,9,8\n";
  assert.equal(
    setCount(existing, "TS1_803.tif", NAMES, 11),
    "image,hand_sperm,rc5_total_sperm,hand_count\nTS1_803.tif,12,9,11\nother.tif,9,8\n",
  );
  assert.equal(
    setCount(setCount(existing, "TS1_803.tif", NAMES, 11), "TS1_803.tif", NAMES, null),
    "image,hand_sperm,rc5_total_sperm,hand_count\nTS1_803.tif,12,9,\nother.tif,9,8\n",
  );
});

test("a byte-order mark is kept", () => {
  assert.equal(setCount("\uFEFFimage,hand_count\n", "TS1_803.tif", NAMES, 2), "\uFEFFimage,hand_count\nTS1_803.tif,2\n");
});

test("a file without an image column is refused", () => {
  assert.throws(() => readCounts("caput1,sperm\n1,12\n", NAMES), /no "image" column/);
  assert.throws(() => setCount("caput1,sperm\n1,12\n", "TS1_803.tif", NAMES, 1), /no "image" column/);
});

test("points are saved per image and read back", () => {
  let text = setPoints("", "TS1_803.tif", NAMES, [{ x: 1.25, y: 2 }, { x: 30, y: 40 }]);
  text = setPoints(text, "b/cell_1.png", NAMES, [{ x: 5, y: 6 }]);
  text = setPoints(text, "TS1_803.tif", NAMES, [{ x: 30, y: 40 }]);
  assert.equal(text, "image,number,x,y\nb/cell_1.png,1,5.0,6.0\nTS1_803.tif,1,30.0,40.0\n");
  assert.deepEqual(readPoints(text, NAMES).get("TS1_803.tif"), [{ x: 30, y: 40 }]);
  assert.equal(readPoints(setPoints(text, "TS1_803.tif", NAMES, []), NAMES).has("TS1_803.tif"), false);
});

test("helpers", () => {
  assert.equal(pointsPath("/x/My counts.CSV"), "/x/My counts_points.csv");
  const points = [{ x: 0, y: 0 }, { x: 10, y: 0 }];
  assert.equal(pointNear(points, { x: 7, y: 0 }, 8), 1);
  assert.equal(pointNear(points, { x: 50, y: 0 }, 8), -1);
});
