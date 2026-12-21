import assert from "node:assert/strict";
import { test } from "node:test";

import {
  clearPoints,
  clickMarks,
  isLocked,
  markedOtherwise,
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
  totalSperm,
  writeMarks,
  type Kind,
} from "../src/handCount.ts";

/** A full set of counts: every kind not given is not counted. */
const countsOf = (given: Partial<Record<Kind, number | null>>) => ({ ...NO_MARKS.counts, ...given });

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

test("hand counts move between Windows, Mac and Linux", () => {
  // Windows names, as the app gave them before it used "/" everywhere, and as it does now.
  for (const names of [["day 1\\a.tif", "day 2\\a.tif"], ["day 1/a.tif", "day 2/a.tif"]]) {
    for (const rows of ["image,hand_count\r\nday 1\\a.tif,3\r\nday 2\\a.tif,5\r\n", "image,hand_count\nday 1/a.tif,3\nday 2/a.tif,5\n"]) {
      const saved = readMarks(rows, "", names);
      assert.deepEqual(names.map((name) => totalSperm(saved.get(name)!.counts)), [3, 5]);
      const next = clickMarks(NO_MARKS, "cell", { x: 1, y: 2 }, 3);
      const files = writeMarks(rows, "", names[1], names, next);
      assert.equal(parseCsv(files.counts).length, 3, "no second row for the same image");
      assert.equal(readMarks(files.counts, files.points, names).get(names[1])?.points.length, 1);
    }
  }
});

test("a new file gets one row per counted image", () => {
  let text = setCount(NEW_COUNT_FILE, "TS1_804.tif", NAMES, "sperm", 3);
  text = setCount(text, "TS1_803.tif", NAMES, "sperm", 0);
  text = setCount(text, "TS1_804.tif", NAMES, "sperm", 4);
  assert.equal(text, "image,hand_count,hand_intact,hand_tailless,hand_headless,hand_cells\nTS1_804.tif,4,,,,\nTS1_803.tif,0,,,,\n");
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
  assert.deepEqual(marks, { points: [sperm(1, 2), sperm(3, 4)], counts: countsOf({ sperm: 2 }) });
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
  assert.deepEqual(marks, { points: [sperm(10, 10), cell(12, 10)], counts: countsOf({ sperm: 1, cell: 1 }) });
  assert.deepEqual(clickMarks(marks, "cell", { x: 10, y: 10 }, 9), { points: [sperm(10, 10)], counts: countsOf({ sperm: 1 }) });
  assert.deepEqual(clickMarks(marks, "sperm", { x: 12, y: 10 }, 9), { points: [cell(12, 10)], counts: countsOf({ cell: 1 }) });
  assert.deepEqual(clearPoints(marks), NO_MARKS);
  const none = { points: [], counts: countsOf({ sperm: 0 }) };
  assert.equal(clickMarks(none, "cell", { x: 1, y: 1 }, 9).counts.sperm, 0, "marking a cell keeps a count of no sperm");
});

test("a typed count is never replaced by a click, and an edited one drops only its own points", () => {
  const points = setPoints("", "TS1_803.tif", NAMES, [sperm(1, 2), cell(3, 4)]);
  const marks = readMarks("image,hand_count,hand_cells\nTS1_803.tif,7,1\n", points, NAMES).get("TS1_803.tif")!;
  assert.deepEqual(marks, { points: [cell(3, 4)], counts: countsOf({ sperm: 7, cell: 1 }) });
  assert.equal(isLocked(marks, "sperm"), true);
  assert.equal(isLocked(marks, "intact"), true, "a typed total would grow with every new sperm");
  assert.equal(isLocked(marks, "cell"), false);
  assert.equal(clickMarks(marks, "sperm", { x: 50, y: 50 }, 9), marks);
  assert.equal(clickMarks(marks, "cell", { x: 50, y: 50 }, 9).counts.cell, 2);
  assert.equal(clearPoints(marks).counts.sperm, 7);
});

const intact = (x: number, y: number) => ({ x, y, kind: "intact" as const });
const tailless = (x: number, y: number) => ({ x, y, kind: "tailless" as const });
const headless = (x: number, y: number) => ({ x, y, kind: "headless" as const });

test("the total follows the lab's rule: intact + the larger of loose heads and headless tails", () => {
  assert.equal(totalSperm(NO_MARKS.counts), null);
  assert.equal(totalSperm(countsOf({ intact: 5, tailless: 2, headless: 3 })), 8);
  assert.equal(totalSperm(countsOf({ tailless: 2 })), 2);
  assert.equal(totalSperm(countsOf({ sperm: 4, intact: 1 })), 5, "untyped sperm from older files add on");
  assert.equal(totalSperm(countsOf({ cell: 3 })), null);
});

test("typed clicks save each type, 0 for types not seen, and the total in hand_count", () => {
  let marks = clickMarks(NO_MARKS, "intact", { x: 10, y: 10 }, 9);
  marks = clickMarks(marks, "intact", { x: 40, y: 10 }, 9);
  marks = clickMarks(marks, "tailless", { x: 10, y: 40 }, 9);
  marks = clickMarks(marks, "intact", { x: 80, y: 10 }, 9);
  assert.deepEqual(marks.counts, countsOf({ intact: 3, tailless: 1 }));
  const files = writeMarks(NEW_COUNT_FILE, "", "TS1_803.tif", NAMES, marks);
  assert.equal(files.counts, "image,hand_count,hand_intact,hand_tailless,hand_headless,hand_cells\nTS1_803.tif,4,3,1,0,\n");
  assert.equal(
    files.points,
    "image,number,x,y,type\nTS1_803.tif,1,10.0,10.0,intact\nTS1_803.tif,2,40.0,10.0,intact\nTS1_803.tif,1,10.0,40.0,tailless\nTS1_803.tif,3,80.0,10.0,intact\n",
  );
  const back = readMarks(files.counts, files.points, NAMES).get("TS1_803.tif")!;
  assert.deepEqual(back, { points: marks.points, counts: countsOf({ intact: 3, tailless: 1, headless: 0 }) });
  const tail = clickMarks(back, "headless", { x: 90, y: 90 }, 9);
  assert.equal(totalSperm(tail.counts), 4, "one tail is not more than one loose head");
  assert.equal(totalSperm(clickMarks(tail, "headless", { x: 120, y: 90 }, 9).counts), 5);
});

test("removing every sperm point leaves the image not counted, not counted as 0", () => {
  const files = writeMarks(NEW_COUNT_FILE, "", "TS1_803.tif", NAMES, clickMarks(NO_MARKS, "intact", { x: 10, y: 10 }, 9));
  const saved = readMarks(files.counts, files.points, NAMES).get("TS1_803.tif")!;
  assert.deepEqual(saved.counts, countsOf({ intact: 1, tailless: 0, headless: 0 }));
  assert.equal(totalSperm(clickMarks(saved, "intact", { x: 11, y: 10 }, 9).counts), null);
  assert.equal(totalSperm(clearPoints(saved).counts), null);
  const none = { points: [], counts: countsOf({ intact: 0, tailless: 0, headless: 0 }) };
  assert.equal(totalSperm(clickMarks(none, "cell", { x: 1, y: 1 }, 9).counts), 0, "No sperm survives marking a cell");
});

test("an older file keeps its untyped sperm when typed ones are added", () => {
  const countText = "image,hand_count,notes\nTS1_803.tif,2,ok\n";
  const pointText = "image,number,x,y,type\nTS1_803.tif,1,1.0,2.0,sperm\nTS1_803.tif,2,3.0,4.0,sperm\n";
  const old = readMarks(countText, pointText, NAMES).get("TS1_803.tif")!;
  const files = writeMarks(countText, pointText, "TS1_803.tif", NAMES, clickMarks(old, "intact", { x: 50, y: 50 }, 9));
  assert.equal(files.counts, "image,hand_count,notes,hand_intact,hand_tailless,hand_headless\nTS1_803.tif,3,ok,1,0,0\n");
  const back = readMarks(files.counts, files.points, NAMES).get("TS1_803.tif")!;
  assert.deepEqual(back, { points: [sperm(1, 2), sperm(3, 4), intact(50, 50)], counts: countsOf({ sperm: 2, intact: 1, tailless: 0, headless: 0 }) });
});

test("typed counts from the file lock only their own type, and a smaller edited total is not untyped sperm", () => {
  const marks = readMarks("image,hand_count,hand_intact,hand_tailless\nTS1_803.tif,4,4,0\n", "", NAMES).get("TS1_803.tif")!;
  assert.deepEqual(marks.counts, countsOf({ intact: 4, tailless: 0 }));
  assert.equal(isLocked(marks, "intact"), true);
  assert.equal(isLocked(marks, "tailless"), false);
  assert.equal(totalSperm(clickMarks(marks, "tailless", { x: 1, y: 1 }, 9).counts), 5);
  const edited = readMarks("image,hand_count,hand_intact\nTS1_803.tif,2,4\n", "", NAMES).get("TS1_803.tif")!;
  assert.equal(edited.counts.sperm, null);
});

test("points of a type this version does not know are kept", () => {
  const text = "image,number,x,y,type\nTS1_803.tif,1,1.0,2.0,droplet\nTS1_803.tif,1,3.0,4.0,cell\n";
  assert.deepEqual(readPoints(text, NAMES).get("TS1_803.tif"), [cell(3, 4)]);
  assert.equal(
    setPoints(text, "TS1_803.tif", NAMES, [headless(5, 6), tailless(7, 8)]),
    "image,number,x,y,type\nTS1_803.tif,1,1.0,2.0,droplet\nTS1_803.tif,1,5.0,6.0,headless\nTS1_803.tif,1,7.0,8.0,tailless\n",
  );
});

test("helpers", () => {
  assert.equal(pointsPath("/x/My counts.CSV"), "/x/My counts_points.csv");
  const points = [{ x: 0, y: 0 }, { x: 10, y: 0 }];
  assert.equal(pointNear(points, { x: 7, y: 0 }, 8), 1);
  assert.equal(pointNear(points, { x: 50, y: 0 }, 8), -1);
});

test("live and dead marks: own columns, live + dead in hand_count, and points read back", () => {
  let marks = clickMarks(NO_MARKS, "live", { x: 10, y: 10 }, 6);
  marks = clickMarks(marks, "dead", { x: 18, y: 10 }, 6);
  marks = clickMarks(marks, "dead", { x: 40, y: 10 }, 6);
  marks = clickMarks(marks, "cell", { x: 80, y: 80 }, 6);
  assert.equal(totalSperm(marks.counts), 3);
  const files = writeMarks("image,notes\nTS1_803.tif,ok\n", "", "TS1_803.tif", NAMES, marks);
  assert.equal(files.counts, "image,notes,hand_live,hand_dead,hand_count,hand_cells\nTS1_803.tif,ok,1,2,3,1\n");
  assert.deepEqual(readMarks(files.counts, files.points, NAMES).get("TS1_803.tif"), marks);
  const onlyLive = writeMarks(NEW_COUNT_FILE, "", "TS1_803.tif", NAMES, clickMarks(NO_MARKS, "live", { x: 1, y: 1 }, 6));
  assert.equal(
    onlyLive.counts,
    "image,hand_count,hand_intact,hand_tailless,hand_headless,hand_cells,hand_live,hand_dead\nTS1_803.tif,1,,,,,1,0\n",
  );
  const saved = readMarks(onlyLive.counts, onlyLive.points, NAMES).get("TS1_803.tif")!;
  assert.equal(totalSperm(clickMarks(saved, "live", { x: 1, y: 1 }, 6).counts), null, "removing the last one uncounts the image");
  assert.equal(totalSperm(clearPoints(saved).counts), null);
});

test("an image is marked by parts or by live and dead, never both", () => {
  const live = clickMarks(NO_MARKS, "live", { x: 10, y: 10 }, 6);
  assert.equal(markedOtherwise(live, "parts"), true);
  assert.equal(markedOtherwise(live, "livedead"), false);
  assert.equal(clickMarks(live, "intact", { x: 50, y: 50 }, 6), live);
  const parts = clickMarks(NO_MARKS, "intact", { x: 10, y: 10 }, 6);
  assert.equal(clickMarks(parts, "dead", { x: 50, y: 50 }, 6), parts);
  const none = { points: [], counts: countsOf({ intact: 0, tailless: 0, headless: 0 }) };
  assert.deepEqual(clickMarks(none, "dead", { x: 1, y: 1 }, 6).counts, countsOf({ dead: 1 }), "a saved 0 gives way");
});
