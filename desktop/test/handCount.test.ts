import assert from "node:assert/strict";
import { test } from "node:test";

import {
  clearPoints,
  clickMarks,
  isLocked,
  matchImage,
  NEW_COUNT_FILE,
  NO_MARKS,
  parseCsv,
  pointNear,
  pointsPath,
  readCounts,
  readMarks,
  readPoints,
  setCount,
  setPoints,
  toCsv,
  writeMarks,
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
  let text = setCount(NEW_COUNT_FILE, "TS1_804.tif", NAMES, "sperm", 3);
  text = setCount(text, "TS1_803.tif", NAMES, "sperm", 0);
  text = setCount(text, "TS1_804.tif", NAMES, "sperm", 4);
  assert.equal(text, "image,hand_count,hand_cells\nTS1_804.tif,4,\nTS1_803.tif,0,\n");
  assert.deepEqual([...readCounts(text, NAMES, "sperm")], [["TS1_804.tif", 4], ["TS1_803.tif", 0]]);
});

test("an existing file keeps its other columns, rows and hand counts", () => {
  const existing = "image,hand_sperm,rc5_total_sperm\nTS1_803.tif,12,9\nother.tif,9,8\n";
  assert.equal(
    setCount(existing, "TS1_803.tif", NAMES, "sperm", 11),
    "image,hand_sperm,rc5_total_sperm,hand_count\nTS1_803.tif,12,9,11\nother.tif,9,8\n",
  );
  assert.equal(
    setCount(setCount(existing, "TS1_803.tif", NAMES, "sperm", 11), "TS1_803.tif", NAMES, "sperm", null),
    "image,hand_sperm,rc5_total_sperm,hand_count\nTS1_803.tif,12,9,\nother.tif,9,8\n",
  );
});

test("a byte-order mark is kept", () => {
  assert.equal(setCount("\uFEFFimage,hand_count\n", "TS1_803.tif", NAMES, "sperm", 2), "\uFEFFimage,hand_count\nTS1_803.tif,2\n");
});

test("a file without an image column is refused", () => {
  assert.throws(() => readCounts("caput1,sperm\n1,12\n", NAMES, "sperm"), /no "image" column/);
  assert.throws(() => setCount("caput1,sperm\n1,12\n", "TS1_803.tif", NAMES, "sperm", 1), /no "image" column/);
});

const sperm = (x: number, y: number) => ({ x, y, kind: "sperm" as const });
const cell = (x: number, y: number) => ({ x, y, kind: "cell" as const });

test("points are saved per image with their type, numbered per type, and read back", () => {
  let text = setPoints("", "TS1_803.tif", NAMES, [sperm(1.25, 2), cell(9, 9), sperm(30, 40)]);
  text = setPoints(text, "b/cell_1.png", NAMES, [cell(5, 6)]);
  assert.equal(
    text,
    "image,number,x,y,type\nTS1_803.tif,1,1.3,2.0,sperm\nTS1_803.tif,1,9.0,9.0,cell\nTS1_803.tif,2,30.0,40.0,sperm\nb/cell_1.png,1,5.0,6.0,cell\n",
  );
  assert.deepEqual(readPoints(text, NAMES).get("b/cell_1.png"), [cell(5, 6)]);
  assert.equal(readPoints(setPoints(text, "TS1_803.tif", NAMES, []), NAMES).has("TS1_803.tif"), false);
});

test("files made before cells were added keep working", () => {
  const counts = "image,hand_count\nTS1_803.tif,2\nTS1_804.tif,1\n";
  const points = "image,number,x,y\nTS1_803.tif,1,1.0,2.0\nTS1_803.tif,2,3.0,4.0\nTS1_804.tif,1,5.0,6.0\n";
  const marks = readMarks(counts, points, NAMES).get("TS1_803.tif");
  assert.deepEqual(marks, { points: [sperm(1, 2), sperm(3, 4)], counts: { sperm: 2, cell: null } });
  const files = writeMarks(counts, points, "TS1_803.tif", NAMES, clickMarks(marks!, "cell", { x: 50, y: 60 }, 9));
  assert.equal(files.counts, "image,hand_count,hand_cells\nTS1_803.tif,2,1\nTS1_804.tif,1\n");
  assert.equal(
    files.points,
    "image,number,x,y,type\nTS1_804.tif,1,5.0,6.0,sperm\nTS1_803.tif,1,1.0,2.0,sperm\nTS1_803.tif,2,3.0,4.0,sperm\nTS1_803.tif,1,50.0,60.0,cell\n",
  );
  assert.equal(writeMarks(counts, "", "TS1_803.tif", NAMES, marks!).counts, counts, "no empty column is added");
});

test("a click adds a point, or removes one of the same kind", () => {
  let marks = clickMarks(NO_MARKS, "sperm", { x: 10, y: 10 }, 9);
  marks = clickMarks(marks, "cell", { x: 12, y: 10 }, 9);
  assert.deepEqual(marks, { points: [sperm(10, 10), cell(12, 10)], counts: { sperm: 1, cell: 1 } });
  assert.deepEqual(clickMarks(marks, "cell", { x: 10, y: 10 }, 9), { points: [sperm(10, 10)], counts: { sperm: 1, cell: null } });
  assert.deepEqual(clickMarks(marks, "sperm", { x: 12, y: 10 }, 9), { points: [cell(12, 10)], counts: { sperm: null, cell: 1 } });
  assert.deepEqual(clearPoints(marks), NO_MARKS);
  const none = { points: [], counts: { sperm: 0, cell: null } };
  assert.equal(clickMarks(none, "cell", { x: 1, y: 1 }, 9).counts.sperm, 0, "marking a cell keeps a count of no sperm");
});

test("a typed count is never replaced by a click, and an edited one drops only its own points", () => {
  const points = setPoints("", "TS1_803.tif", NAMES, [sperm(1, 2), cell(3, 4)]);
  const marks = readMarks("image,hand_count,hand_cells\nTS1_803.tif,7,1\n", points, NAMES).get("TS1_803.tif")!;
  assert.deepEqual(marks, { points: [cell(3, 4)], counts: { sperm: 7, cell: 1 } });
  assert.equal(isLocked(marks, "sperm"), true);
  assert.equal(isLocked(marks, "cell"), false);
  assert.equal(clickMarks(marks, "sperm", { x: 50, y: 50 }, 9), marks);
  assert.equal(clickMarks(marks, "cell", { x: 50, y: 50 }, 9).counts.cell, 2);
  assert.equal(clearPoints(marks).counts.sperm, 7);
});

test("helpers", () => {
  assert.equal(pointsPath("/x/My counts.CSV"), "/x/My counts_points.csv");
  const points = [{ x: 0, y: 0 }, { x: 10, y: 0 }];
  assert.equal(pointNear(points, { x: 7, y: 0 }, 8), 1);
  assert.equal(pointNear(points, { x: 50, y: 0 }, 8), -1);
});
