// Reading and updating the hand-count CSV files. No imports, so `node --test` can load
// this file directly. Everything here takes and returns text: the page re-reads the file
// before every change, so edits made elsewhere (other columns, other rows) are kept.

/** What a point marks: a sperm (left click) or a cell that is not a sperm (right click). */
export type Kind = "sperm" | "cell";
export const KINDS: Kind[] = ["sperm", "cell"];

/** A marked sperm or cell, in pixels of the original image. */
export type Point = { x: number; y: number; kind: Kind };

/** One image's points and saved counts. A null count means not counted yet. */
export type Marks = { points: Point[]; counts: Record<Kind, number | null> };
export const NO_MARKS: Marks = { points: [], counts: { sperm: null, cell: null } };

/** Sperm stay in hand_count, the column that files made before cells were added have. */
export const COUNT_COLUMNS: Record<Kind, string> = { sperm: "hand_count", cell: "hand_cells" };
const IMAGE_COLUMNS = ["image", "image_name", "filename", "file_name", "file", "source_file", "name"];
const POINT_HEADER = ["image", "number", "x", "y", "type"];

export const NEW_COUNT_FILE = `image,${COUNT_COLUMNS.sperm},${COUNT_COLUMNS.cell}\n`;

/** Points are kept beside the counts: counts.csv -> counts_points.csv. */
export function pointsPath(countPath: string): string {
  return countPath.replace(/\.csv$/i, "") + "_points.csv";
}

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const body = text.replace(/^\uFEFF/, "");
  const endRow = () => {
    row.push(cell);
    if (row.length > 1 || row[0] !== "") rows.push(row);
    row = [];
    cell = "";
  };
  for (let i = 0; i < body.length; i += 1) {
    const char = body[i];
    if (quoted) {
      if (char !== '"') cell += char;
      else if (body[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else quoted = false;
    } else if (char === '"' && cell === "") quoted = true;
    else if (char === ",") {
      row.push(cell);
      cell = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && body[i + 1] === "\n") i += 1;
      endRow();
    } else cell += char;
  }
  if (quoted) throw new Error("The CSV file has an unclosed quotation mark.");
  if (cell !== "" || row.length > 0) endRow();
  return rows;
}

export function toCsv(rows: string[][]): string {
  const quote = (cell: string) => (/[",\r\n]/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell);
  return rows.map((row) => `${row.map(quote).join(",")}\n`).join("");
}

const slashes = (path: string) => path.trim().replaceAll("\\", "/");
const lastPart = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const withoutExtension = (name: string) => name.replace(/\.(tiff?|png|jpe?g|bmp)$/i, "");

/**
 * Which image of the folder a CSV cell names. Accepts the path inside the folder, a longer
 * path ending in it, or a bare file name (with or without its extension) if only one image
 * has that name.
 */
export function matchImage(cell: string, names: string[]): string | null {
  const wanted = slashes(cell);
  if (!wanted) return null;
  const exact = names.find((name) => wanted === slashes(name) || wanted.endsWith(`/${slashes(name)}`));
  if (exact !== undefined) return exact;
  for (const form of [lastPart, (path: string) => withoutExtension(lastPart(path))]) {
    const same = names.filter((name) => form(slashes(name)) === form(wanted));
    if (same.length === 1) return same[0];
    if (same.length > 1) return null;
  }
  return null;
}

function imageColumn(header: string[]): number {
  const lower = header.map((cell) => cell.trim().toLowerCase());
  for (const name of IMAGE_COLUMNS) {
    const index = lower.indexOf(name);
    if (index >= 0) return index;
  }
  throw new Error('This CSV file has no "image" column, so its rows cannot be matched to images. Choose another file or make a new one.');
}

/** The count of one kind saved for each image. Images with no count are left out. */
export function readCounts(text: string, names: string[], kind: Kind): Map<string, number> {
  const counts = new Map<string, number>();
  const [header, ...rows] = parseCsv(text);
  if (!header) return counts;
  const image = imageColumn(header);
  const column = header.findIndex((cell) => cell.trim() === COUNT_COLUMNS[kind]);
  if (column < 0) return counts;
  for (const row of rows) {
    const name = matchImage(row[image] ?? "", names);
    const value = (row[column] ?? "").trim();
    if (name !== null && /^\d+$/.test(value)) counts.set(name, Number(value));
  }
  return counts;
}

/** The file with one image's count changed (null clears it). Everything else is kept. */
export function setCount(text: string, name: string, names: string[], kind: Kind, count: number | null): string {
  // Excel needs the byte-order mark, if the file had one, to read accented text.
  const mark = text.startsWith("\uFEFF") ? "\uFEFF" : "";
  const rows = parseCsv(text);
  if (rows.length === 0) rows.push(["image", COUNT_COLUMNS[kind]]);
  const header = rows[0];
  const image = imageColumn(header);
  let column = header.findIndex((cell) => cell.trim() === COUNT_COLUMNS[kind]);
  if (column < 0) {
    if (count === null) return text;
    column = header.length;
    header.push(COUNT_COLUMNS[kind]);
  }
  let row = rows.slice(1).find((cells) => matchImage(cells[image] ?? "", names) === name);
  if (!row) {
    if (count === null) return mark + toCsv(rows);
    row = header.map(() => "");
    row[image] = name;
    rows.push(row);
  }
  while (row.length < header.length) row.push("");
  row[column] = count === null ? "" : String(count);
  return mark + toCsv(rows);
}

/** Files from before cells were added have no type: every point there is a sperm. */
const kindOf = (row: string[]): Kind => (row[4]?.trim() === "cell" ? "cell" : "sperm");

export function readPoints(text: string, names: string[]): Map<string, Point[]> {
  const points = new Map<string, Point[]>();
  for (const row of parseCsv(text).slice(1)) {
    const name = matchImage(row[0] ?? "", names);
    const [x, y] = [Number(row[2]), Number(row[3])];
    if (name === null || !row[2] || !row[3] || !Number.isFinite(x) || !Number.isFinite(y)) continue;
    points.set(name, [...(points.get(name) ?? []), { x, y, kind: kindOf(row) }]);
  }
  return points;
}

/** Points with the number shown beside each. Sperm and cells are numbered separately. */
export function numbered(points: Point[]): (Point & { number: number })[] {
  const last: Record<Kind, number> = { sperm: 0, cell: 0 };
  return points.map((point) => ({ ...point, number: (last[point.kind] += 1) }));
}

export function setPoints(text: string, name: string, names: string[], points: Point[]): string {
  const others = parseCsv(text)
    .slice(1)
    .filter((row) => matchImage(row[0] ?? "", names) !== name)
    .map((row) => [...row.slice(0, 4), kindOf(row)]);
  const own = numbered(points).map(({ x, y, kind, number }) => [name, String(number), x.toFixed(1), y.toFixed(1), kind]);
  return toCsv([POINT_HEADER, ...others, ...own]);
}

/** Every image's marks, from the text of the two files. */
export function readMarks(countText: string, pointText: string, names: string[]): Map<string, Marks> {
  const counts = { sperm: readCounts(countText, names, "sperm"), cell: readCounts(countText, names, "cell") };
  const points = readPoints(pointText, names);
  const marks = new Map<string, Marks>();
  for (const name of names) {
    const own = { sperm: counts.sperm.get(name) ?? null, cell: counts.cell.get(name) ?? null };
    const all = points.get(name) ?? [];
    // If a count was edited elsewhere, that kind's points no longer describe it.
    const kept = all.filter(({ kind }) => own[kind] === all.filter((point) => point.kind === kind).length);
    if (kept.length > 0 || own.sperm !== null || own.cell !== null) marks.set(name, { points: kept, counts: own });
  }
  return marks;
}

/** Both files with one image's marks changed. */
export function writeMarks(countText: string, pointText: string, name: string, names: string[], marks: Marks) {
  let counts = countText;
  for (const kind of KINDS) counts = setCount(counts, name, names, kind, marks.counts[kind]);
  return { counts, points: setPoints(pointText, name, names, marks.points) };
}

/** A count typed into the file has no points. Clicking must not replace it by accident. */
export function isLocked(marks: Marks, kind: Kind): boolean {
  return (marks.counts[kind] ?? 0) > 0 && !marks.points.some((point) => point.kind === kind);
}

/** The marks after a click: removes a point of the same kind within reach, or adds one. */
export function clickMarks(marks: Marks, kind: Kind, at: { x: number; y: number }, reach: number): Marks {
  if (isLocked(marks, kind)) return marks;
  const same = marks.points.filter((point) => point.kind === kind);
  const hit = same[pointNear(same, at, reach)];
  const points = hit ? marks.points.filter((point) => point !== hit) : [...marks.points, { x: at.x, y: at.y, kind }];
  const count = points.filter((point) => point.kind === kind).length;
  return { points, counts: { ...marks.counts, [kind]: count || null } };
}

/** The marks with every point removed. Counts that have no points are kept. */
export function clearPoints(marks: Marks): Marks {
  const counts = { ...marks.counts };
  for (const { kind } of marks.points) counts[kind] = null;
  return { points: [], counts };
}

/** Index of the point within reach of a click, nearest first, or -1. */
export function pointNear(points: { x: number; y: number }[], at: { x: number; y: number }, reach: number): number {
  let best = -1;
  let closest = reach;
  points.forEach((point, index) => {
    const distance = Math.hypot(point.x - at.x, point.y - at.y);
    if (distance <= closest) {
      best = index;
      closest = distance;
    }
  });
  return best;
}
