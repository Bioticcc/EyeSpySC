// Pure helpers for the results panel. No imports, so `node --test` can load this
// file directly (Node strips the type annotations).

/** One row of summary.csv, as the CLI reports it with --json-progress. */
export type ImageSummary = {
  total_sperm: number;
  intact: number;
  tailless: number;
  headless: number;
  total_heads: number;
  total_tails: number;
  /** Null if the method does not measure it. */
  barely_visible: number | null;
  overlap_clusters: number;
  /** Grayscale only: how this image was counted. */
  method?: "standard" | "traced";
  /** Tail tracing only: head-less tails that leave the frame. Not in the total. */
  edge_tails?: number | null;
  /** Grayscale at 20x: smooth round non-sperm cells. Null or absent if not measured. */
  round_cells?: number | null;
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

/** The two counting pipelines, matching `eyespysc --stain`. */
export type Stain = "grayscale" | "silver";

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
};

export const STAINS: Record<Stain, StainInfo> = {
  grayscale: {
    label: "Grayscale",
    imaging: "Unstained, phase contrast",
    objective: "20x",
    accepted: "8- or 16-bit grayscale phase contrast; color images are converted to gray.",
    barelyVisible: true,
    folderTag: "",
  },
  silver: {
    label: "Silver stain",
    imaging: "Silver-stained, bright field, color",
    objective: "40x",
    accepted: "Color bright-field images of silver-stained sperm, such as 4800x3600 TIFFs.",
    barelyVisible: false,
    folderTag: " silver",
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
  | "round_cells";

export const COUNT_ROWS: { key: CountKey; label: string }[] = [
  { key: "total_sperm", label: "Total sperm" },
  { key: "intact", label: "Intact" },
  { key: "tailless", label: "Tail-less" },
  { key: "headless", label: "Head-less" },
  { key: "total_heads", label: "Total heads" },
  { key: "total_tails", label: "Total tails" },
  { key: "barely_visible", label: "Barely visible" },
  { key: "round_cells", label: "Round cells" },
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

/** The overlay's color key for one image. Only the grayscale pipeline finds round cells. */
export function colorKeyFor(stain: Stain, method?: ImageSummary["method"]) {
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

/** Last path component, ignoring a trailing slash. */
export function baseName(path: string): string {
  const parts = path.replace(/\/+$/, "").split("/");
  return parts[parts.length - 1] || path;
}

/** Parent folder of a path ("/" for top-level entries). */
export function parentPath(path: string): string {
  const trimmed = path.replace(/\/+$/, "");
  const index = trimmed.lastIndexOf("/");
  return index > 0 ? trimmed.slice(0, index) : "/";
}
