// Reading and updating the hand-count CSV files. No imports, so `node --test` can load
// this file directly. Everything here takes and returns text: the page re-reads the file
// before every change, so edits made elsewhere (other columns, other rows) are kept.

/**
 * What a point marks. A left click marks a sperm: plain for an intact one (head and tail),
 * with Shift for a loose head (no tail), with Ctrl (Option on a Mac) for a tail with no head.
 * A right click marks a cell that is not a sperm. "sperm" is a sperm marked before the three
 * types existed (v0.1.0-rc.8 and older): it keeps that meaning and is never reassigned a type.
 * On live/dead images a left click marks a live sperm, and with Shift a dead one.
 */
export type Kind = "intact" | "tailless" | "headless" | "live" | "dead" | "sperm" | "cell";
export const KINDS: Kind[] = ["intact", "tailless", "headless", "live", "dead", "sperm", "cell"];

/** What the sperm on an image are marked by. An image uses one of the two, never both. */
export type Scheme = "parts" | "livedead";
/** The sperm types a click can make now. */
export const SCHEME_KINDS: Record<Scheme, Kind[]> = {
  parts: ["intact", "tailless", "headless"],
  livedead: ["live", "dead"],
};
const SCHEMES = Object.keys(SCHEME_KINDS) as Scheme[];
const SPERM_KINDS: Kind[] = [...SCHEMES.flatMap((scheme) => SCHEME_KINDS[scheme]), "sperm"];
const schemeOf = (kind: Kind) => SCHEMES.find((scheme) => SCHEME_KINDS[scheme].includes(kind));

/** A marked sperm or cell, in pixels of the original image. */
export type Point = { x: number; y: number; kind: Kind };

/**
 * One image's points and saved counts. A null count means not counted yet. counts.sperm is
 * the part of hand_count that no type explains: sperm counted before the types existed.
 */
export type Marks = { points: Point[]; counts: Record<Kind, number | null> };
export const NO_MARKS: Marks = {
  points: [],
  counts: { intact: null, tailless: null, headless: null, live: null, dead: null, sperm: null, cell: null },
};

/**
 * hand_count is the image's total sperm, as files made before the types already have it.
 * With types it is intact + the larger of loose heads and headless tails: the lab's rule,
 * the same one EyeSpySC counts by. On live/dead images it is live + dead. The type columns
 * keep the parts.
 */
export const COUNT_COLUMNS: Record<Kind, string> = {
  sperm: "hand_count",
  intact: "hand_intact",
  tailless: "hand_tailless",
  headless: "hand_headless",
  live: "hand_live",
  dead: "hand_dead",
  cell: "hand_cells",
};
const IMAGE_COLUMNS = ["image", "image_name", "filename", "file_name", "file", "source_file", "name"];
const POINT_HEADER = ["image", "number", "x", "y", "type"];

const { sperm: total, intact, tailless, headless, cell } = COUNT_COLUMNS;
// The live and dead columns are added when the first one is marked.
export const NEW_COUNT_FILE = `image,${total},${intact},${tailless},${headless},${cell}\n`;

/** Total sperm of one image by the lab's rule, or null if no sperm count is saved. */
export function totalSperm(counts: Record<Kind, number | null>): number | null {
  if (SPERM_KINDS.every((kind) => counts[kind] === null)) return null;
  const value = (kind: Kind) => counts[kind] ?? 0;
  return value("sperm") + value("intact") + Math.max(value("tailless"), value("headless")) + value("live") + value("dead");
}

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

/** The type column of a points row. Files from before cells were added have none: sperm. */
const typeOf = (row: string[]): string => row[4]?.trim() || "sperm";
const isKind = (type: string): type is Kind => (KINDS as string[]).includes(type);

export function readPoints(text: string, names: string[]): Map<string, Point[]> {
  const points = new Map<string, Point[]>();
  for (const row of parseCsv(text).slice(1)) {
    const name = matchImage(row[0] ?? "", names);
    const [x, y] = [Number(row[2]), Number(row[3])];
    const kind = typeOf(row);
    if (name === null || !isKind(kind) || !row[2] || !row[3] || !Number.isFinite(x) || !Number.isFinite(y)) continue;
    points.set(name, [...(points.get(name) ?? []), { x, y, kind }]);
  }
  return points;
}

/** Points with the number shown beside each. Each type is numbered separately. */
export function numbered(points: Point[]): (Point & { number: number })[] {
  const last: Record<Kind, number> = { intact: 0, tailless: 0, headless: 0, live: 0, dead: 0, sperm: 0, cell: 0 };
  return points.map((point) => ({ ...point, number: (last[point.kind] += 1) }));
}

/** The points file with one image's points replaced. Rows of a type this version does not know are kept. */
export function setPoints(text: string, name: string, names: string[], points: Point[]): string {
  const others = parseCsv(text)
    .slice(1)
    .filter((row) => matchImage(row[0] ?? "", names) !== name || !isKind(typeOf(row)))
    .map((row) => [...row.slice(0, 4), typeOf(row)]);
  const own = numbered(points).map(({ x, y, kind, number }) => [name, String(number), x.toFixed(1), y.toFixed(1), kind]);
  return toCsv([POINT_HEADER, ...others, ...own]);
}

/** Every image's marks, from the text of the two files. */
export function readMarks(countText: string, pointText: string, names: string[]): Map<string, Marks> {
  const columns = new Map(KINDS.map((kind) => [kind, readCounts(countText, names, kind)]));
  const points = readPoints(pointText, names);
  const marks = new Map<string, Marks>();
  for (const name of names) {
    const own = { ...NO_MARKS.counts };
    for (const kind of KINDS) own[kind] = columns.get(kind)?.get(name) ?? null;
    // hand_count holds the total. Only what the types do not explain is untyped sperm.
    const total = own.sperm;
    own.sperm = null;
    if (total !== null) {
      const typed = totalSperm(own);
      own.sperm = typed === null ? total : total > typed ? total - typed : null;
    }
    const all = points.get(name) ?? [];
    // If a count was edited elsewhere, that kind's points no longer describe it.
    const kept = all.filter(({ kind }) => own[kind] === all.filter((point) => point.kind === kind).length);
    if (kept.length > 0 || KINDS.some((kind) => own[kind] !== null)) marks.set(name, { points: kept, counts: own });
  }
  return marks;
}

/** Both files with one image's marks changed. */
export function writeMarks(countText: string, pointText: string, name: string, names: string[], marks: Marks) {
  let counts = countText;
  for (const scheme of SCHEMES) {
    // Once any type is counted, the image has been looked at for all of them: none seen is 0.
    const kinds = SCHEME_KINDS[scheme];
    const typed = kinds.some((kind) => marks.counts[kind] !== null);
    for (const kind of kinds) counts = setCount(counts, name, names, kind, typed ? (marks.counts[kind] ?? 0) : null);
  }
  counts = setCount(counts, name, names, "sperm", totalSperm(marks.counts));
  counts = setCount(counts, name, names, "cell", marks.counts.cell);
  return { counts, points: setPoints(pointText, name, names, marks.points) };
}

/** A count typed into the file has no points of its kind. */
export function isTyped(marks: Marks, kind: Kind): boolean {
  return (marks.counts[kind] ?? 0) > 0 && !marks.points.some((point) => point.kind === kind);
}

/** Whether the image's sperm are already marked by the other scheme: marking them again would count them twice. */
export function markedOtherwise(marks: Marks, scheme: Scheme): boolean {
  return SCHEMES.some((other) => other !== scheme && SCHEME_KINDS[other].some((kind) => (marks.counts[kind] ?? 0) > 0));
}

/**
 * Clicking must not replace a typed count by accident. An untyped sperm total from the file
 * also stops every sperm click, since each one would be added on top of it.
 */
export function isLocked(marks: Marks, kind: Kind): boolean {
  const scheme = schemeOf(kind);
  if (scheme && markedOtherwise(marks, scheme)) return true;
  return isTyped(marks, kind) || (SPERM_KINDS.includes(kind) && isTyped(marks, "sperm"));
}

/** The marks after a click: removes a point of the same kind within reach, or adds one. */
export function clickMarks(marks: Marks, kind: Kind, at: { x: number; y: number }, reach: number): Marks {
  if (isLocked(marks, kind)) return marks;
  const same = marks.points.filter((point) => point.kind === kind);
  const hit = same[pointNear(same, at, reach)];
  const points = hit ? marks.points.filter((point) => point !== hit) : [...marks.points, { x: at.x, y: at.y, kind }];
  const count = points.filter((point) => point.kind === kind).length;
  const counts = { ...marks.counts, [kind]: count || null };
  const scheme = schemeOf(kind);
  if (!scheme) return { points, counts };
  // The other scheme can only hold zeros here, from "No sperm". This click replaces them.
  for (const other of SPERM_KINDS) if (![scheme, undefined].includes(schemeOf(other))) counts[other] = null;
  return { points, counts: uncountIfEmpty(counts, points, scheme) };
}

/** The marks with every point removed. Counts that have no points are kept. */
export function clearPoints(marks: Marks): Marks {
  let counts = { ...marks.counts };
  for (const { kind } of marks.points) counts[kind] = null;
  for (const scheme of SCHEMES) {
    if (marks.points.some(({ kind }) => schemeOf(kind) === scheme)) counts = uncountIfEmpty(counts, [], scheme);
  }
  return { points: [], counts };
}

/**
 * A saved image keeps 0 for the types it has none of. Once its last typed sperm point is
 * removed, those zeros would make it look counted with no sperm: it is not counted again.
 */
function uncountIfEmpty(counts: Marks["counts"], points: Point[], scheme: Scheme): Marks["counts"] {
  if (points.some(({ kind }) => schemeOf(kind) === scheme)) return counts;
  const next = { ...counts };
  for (const kind of SCHEME_KINDS[scheme]) if (next[kind] === 0) next[kind] = null;
  return next;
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
