// Reading and updating the hand-count CSV files. No imports, so `node --test` can load
// this file directly. Everything here takes and returns text: the page re-reads the file
// before every change, so edits made elsewhere (other columns, other rows) are kept.

/** A counted sperm, in pixels of the original image. */
export type Point = { x: number; y: number };

export const COUNT_COLUMN = "hand_count";
const IMAGE_COLUMNS = ["image", "image_name", "filename", "file_name", "file", "source_file", "name"];
const POINT_HEADER = ["image", "number", "x", "y"];

export const NEW_COUNT_FILE = `image,${COUNT_COLUMN}\n`;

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

/** The count saved for each image. Images with no count are left out. */
export function readCounts(text: string, names: string[]): Map<string, number> {
  const counts = new Map<string, number>();
  const [header, ...rows] = parseCsv(text);
  if (!header) return counts;
  const image = imageColumn(header);
  const column = header.findIndex((cell) => cell.trim() === COUNT_COLUMN);
  if (column < 0) return counts;
  for (const row of rows) {
    const name = matchImage(row[image] ?? "", names);
    const value = (row[column] ?? "").trim();
    if (name !== null && /^\d+$/.test(value)) counts.set(name, Number(value));
  }
  return counts;
}

/** The file with one image's count changed (null clears it). Everything else is kept. */
export function setCount(text: string, name: string, names: string[], count: number | null): string {
  // Excel needs the byte-order mark, if the file had one, to read accented text.
  const mark = text.startsWith("\uFEFF") ? "\uFEFF" : "";
  const rows = parseCsv(text);
  if (rows.length === 0) rows.push(["image", COUNT_COLUMN]);
  const header = rows[0];
  const image = imageColumn(header);
  let column = header.findIndex((cell) => cell.trim() === COUNT_COLUMN);
  if (column < 0) {
    column = header.length;
    header.push(COUNT_COLUMN);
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

export function readPoints(text: string, names: string[]): Map<string, Point[]> {
  const points = new Map<string, Point[]>();
  for (const row of parseCsv(text).slice(1)) {
    const name = matchImage(row[0] ?? "", names);
    const [x, y] = [Number(row[2]), Number(row[3])];
    if (name === null || !row[2] || !row[3] || !Number.isFinite(x) || !Number.isFinite(y)) continue;
    points.set(name, [...(points.get(name) ?? []), { x, y }]);
  }
  return points;
}

export function setPoints(text: string, name: string, names: string[], points: Point[]): string {
  const others = parseCsv(text)
    .slice(1)
    .filter((row) => matchImage(row[0] ?? "", names) !== name);
  const own = points.map(({ x, y }, index) => [name, String(index + 1), x.toFixed(1), y.toFixed(1)]);
  return toCsv([POINT_HEADER, ...others, ...own]);
}

/** Index of the point within reach of a click, nearest first, or -1. */
export function pointNear(points: Point[], at: Point, reach: number): number {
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
