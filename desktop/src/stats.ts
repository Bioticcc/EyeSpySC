// Pure helpers for the results panel. No imports, so `node --test` can load this
// file directly (Node strips the type annotations).

/** One row of summary.csv, as the CLI reports it with --json-progress. */
export type ImageSummary = {
  total_sperm: number;
  /** The next seven are not in live/dead images, where most tails are invisible. */
  intact?: number;
  tailless?: number;
  headless?: number;
  total_heads?: number;
  total_tails?: number;
  /** Null if the method does not measure it. */
  barely_visible?: number | null;
  overlap_clusters?: number;
  /** Grayscale only: how this image was counted. */
  method?: "standard" | "traced";
  /** Tail tracing only: head-less tails that leave the frame. Not in the total. */
  edge_tails?: number | null;
  /** Grayscale at 20x: smooth round non-sperm cells. Null or absent if not measured. */
  round_cells?: number | null;
  /** Live/dead images only. */
  live?: number;
  dead?: number;
  /** Null when no sperm were found. */
  percent_live?: number | null;
  /** Heads showing both colors, already counted as live or dead by the stronger one. */
  both_colors?: number;
};

/** Tail tracing on the grayscale page, matching `eyespysc --method`. */
export type Method = "auto" | "traced" | "standard";

export const METHOD_CHOICES: { method: Method; label: string }[] = [
  { method: "auto", label: "Automatic" },
  { method: "traced", label: "On" },
  { method: "standard", label: "Off" },
];

/** Automatic uses the standard method below this. Same as AUTO_MIN_HEADS in tail_tracing.py. */
export const AUTO_MIN_HEADS = 5;

/** The counting pipelines, matching `eyespysc --stain`. */
export type Stain = "grayscale" | "silver" | "livedead";

export type StainInfo = {
  /** Sidebar and page name. */
  label: string;
  /** What kind of image the page expects, shown at the top of the page. */
  imaging: string;
  objective: string;
  accepted: string;
  /** Only the grayscale pipeline reports barely visible tails. */
  barelyVisible: boolean;
  /** Added to the results folder name, so the two kinds are told apart. */
  folderTag: string;
  /** Where counts are least reliable, shown before images are chosen. */
  caution: string;
};

const CROWDED_CAUTION =
  "Counts are less accurate on crowded images with overlapping sperm, and on samples known to contain abnormal sperm.";

export const STAINS: Record<Stain, StainInfo> = {
  grayscale: {
    label: "Grayscale",
    imaging: "Unstained, phase contrast",
    objective: "20x",
    accepted: "8- or 16-bit grayscale phase contrast; color images are converted to gray.",
    barelyVisible: true,
    folderTag: "",
    caution: CROWDED_CAUTION,
  },
  silver: {
    label: "Silver stain",
    imaging: "Silver-stained, bright field, color",
    objective: "40x",
    accepted: "Color bright-field images of silver-stained sperm, such as 4800x3600 TIFFs.",
    barelyVisible: false,
    folderTag: " silver",
    caution: CROWDED_CAUTION,
  },
  livedead: {
    label: "Live/dead",
    imaging: "Fluorescence, live sperm green, dead sperm red",
    objective: "20x",
    accepted:
      "Color images with both stains. If a folder also has each color on its own (names ending in _ch00 and _ch01), only the combined image is counted.",
    barelyVisible: false,
    folderTag: " live-dead",
    caution:
      "Only spots shaped like a sperm head are counted. Counts are least reliable in testis samples, where round cells take up the same stains.",
  },
};

type CountKey =
  | "total_sperm"
  | "intact"
  | "tailless"
  | "headless"
  | "total_heads"
  | "total_tails"
  | "barely_visible"
  | "round_cells"
  | "live"
  | "dead"
  | "both_colors";

export const COUNT_ROWS: { key: CountKey; label: string }[] = [
  { key: "total_sperm", label: "Total sperm" },
  { key: "intact", label: "Intact" },
  { key: "tailless", label: "Tail-less" },
  { key: "headless", label: "Head-less" },
  { key: "total_heads", label: "Total heads" },
  { key: "total_tails", label: "Total tails" },
  { key: "barely_visible", label: "Barely visible" },
  { key: "round_cells", label: "Round cells" },
  { key: "live", label: "Live" },
  { key: "dead", label: "Dead" },
  { key: "both_colors", label: "Both colors" },
];

/** The overlay's colors. A test keeps them equal to the ones in sperm_count.py.
 * onGray: drawn on a gray dot, because the color (white) would vanish on the panel. */
export const COLOR_KEY: {
  label: string;
  constant: string;
  rgb: [number, number, number];
  ring?: boolean;
  onGray?: boolean;
}[] = [
  { label: "Intact", constant: "INTACT_COLOR", rgb: [0, 220, 90] },
  { label: "Tail-less", constant: "TAILLESS_COLOR", rgb: [230, 70, 230], ring: true },
  { label: "Head-less", constant: "HEADLESS_COLOR", rgb: [0, 170, 255] },
  { label: "Barely visible", constant: "BARELY_VISIBLE_COLOR", rgb: [240, 220, 60] },
  { label: "Overlap cluster", constant: "CLUSTER_COLOR", rgb: [255, 140, 0] },
  { label: "Head on a tail", constant: "HEAD_COLOR", rgb: [255, 40, 40], ring: true },
  { label: "Round cell, not sperm", constant: "CELL_COLOR", rgb: [255, 255, 255], ring: true, onGray: true },
];

export type BatchStats = {
  images: number;
  total: number;
  mean: number;
  median: number;
  min: number;
  max: number;
};

export function batchStats(counts: number[]): BatchStats | null {
  if (counts.length === 0) return null;
  const sorted = [...counts].sort((a, b) => a - b);
  const n = sorted.length;
  const total = sorted.reduce((sum, value) => sum + value, 0);
  const middle = Math.floor(n / 2);
  const median = n % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  return { images: n, total, mean: total / n, median, min: sorted[0], max: sorted[n - 1] };
}

/** Tail tracing draws its overlay differently. These colors are in tail_tracing.py. */
const TRACED_KEY: typeof COLOR_KEY = [
  { label: "Intact (each its own color)", constant: "TAIL_COLORS", rgb: [0, 220, 90] },
  ...COLOR_KEY.filter(({ constant }) =>
    ["TAILLESS_COLOR", "HEADLESS_COLOR", "HEAD_COLOR", "CELL_COLOR"].includes(constant),
  ),
  { label: "Leaves the frame, not counted", constant: "EDGE_COLOR", rgb: [150, 150, 150] },
];

/** The rings on live/dead overlays. These colors are in sperm_count.py too. */
export const LIVE_DEAD_KEY: typeof COLOR_KEY = [
  { label: "Live", constant: "LIVE_COLOR", rgb: [110, 255, 255], ring: true, onGray: true },
  { label: "Dead", constant: "DEAD_COLOR", rgb: [255, 150, 200], ring: true, onGray: true },
];

/** The overlay's color key for one image. Only the grayscale pipeline finds round cells. */
export function colorKeyFor(stain: Stain, method?: ImageSummary["method"]) {
  if (stain === "livedead") return LIVE_DEAD_KEY;
  if (method === "traced") return TRACED_KEY;
  const grayscaleOnly = ["BARELY_VISIBLE_COLOR", "CELL_COLOR"];
  return COLOR_KEY.filter(({ constant }) => STAINS[stain].barelyVisible || !grayscaleOnly.includes(constant));
}

/** Batch stats for every count the pipeline reports, in display order. */
export function countTable(summaries: ImageSummary[], stain: Stain = "grayscale") {
  const rows = COUNT_ROWS.filter(({ key }) => STAINS[stain].barelyVisible || key !== "barely_visible");
  return rows.flatMap(({ key, label }) => {
    const stats = batchStats(summaries.flatMap((summary) => summary[key] ?? []));
    return stats ? [{ key, label, stats }] : [];
  });
}

/** Live share of a batch: all live sperm over all sperm, not the mean of the images' shares.
 * Null when there are none. */
export function percentLive(summaries: ImageSummary[]): number | null {
  const total = summaries.reduce((sum, { total_sperm }) => sum + total_sperm, 0);
  const live = summaries.reduce((sum, summary) => sum + (summary.live ?? 0), 0);
  return total ? (100 * live) / total : null;
}

/** Whole numbers stay whole; everything else gets one decimal. */
export function formatNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

/** "+2.4 vs. the mean of 15.6" style comparison for one image. */
export function compareToMean(count: number, mean: number): string {
  const difference = count - mean;
  const sign = difference >= 0 ? "+" : "−";
  return `${sign}${Math.abs(difference).toFixed(1)} vs. the mean of ${mean.toFixed(1)}`;
}

/** Local time as "2026-10-30 14.52.07", safe in folder names. */
export function folderTimestamp(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}.${pad(date.getMinutes())}.${pad(date.getSeconds())}`
  );
}

/** Windows paths start with a drive (C:\) or a network share (\\server\share). Only
 * there is a backslash a separator: on Linux and Mac it can be part of a file name. */
const isWindowsPath = (path: string) => /^([A-Za-z]:|\\\\)/.test(path);
const separators = (path: string) => (isWindowsPath(path) ? /[\\/]+/ : /\/+/);

/** A folder path without a trailing slash. Drive roots keep theirs: "D:" alone means the
 * current folder of drive D, not its top. */
export function trimFolder(path: string): string {
  const trimmed = path.replace(isWindowsPath(path) ? /[\\/]+$/ : /\/+$/, "");
  if (/^[A-Za-z]:$/.test(trimmed)) return `${trimmed}\\`;
  return trimmed || "/";
}

/** The path of an entry in a folder, with the folder's own kind of slash. */
export function joinPath(folder: string, name: string): string {
  const parent = trimFolder(folder);
  const slash = isWindowsPath(parent) ? "\\" : "/";
  return parent.endsWith(slash) ? parent + name : parent + slash + name;
}

/** Last path component, ignoring a trailing slash. A drive root gives its letter, because
 * this also names results folders and "D:" cannot be in one. */
export function baseName(path: string): string {
  const parts = path.split(separators(path)).filter(Boolean);
  const last = parts[parts.length - 1] ?? path;
  return isWindowsPath(path) ? last.replace(/:$/, "") : last;
}

/** Parent folder of a path ("/" or "D:\" for top-level entries). */
export function parentPath(path: string): string {
  const trimmed = trimFolder(path);
  const index = Math.max(trimmed.lastIndexOf("/"), isWindowsPath(path) ? trimmed.lastIndexOf("\\") : -1);
  return trimFolder(trimmed.slice(0, index + 1));
}
