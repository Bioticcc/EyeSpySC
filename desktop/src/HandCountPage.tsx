import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";

import {
  COUNT_COLUMN,
  NEW_COUNT_FILE,
  pointNear,
  pointsPath,
  readCounts,
  readPoints,
  setCount,
  setPoints,
  type Point,
} from "./handCount";
import {
  ACCEPTED_TYPES_TEXT,
  chooseCsv,
  chooseFolder,
  chooseNewCsv,
  imageUrl,
  previewImages,
  readCsvFile,
  writeCsvFile,
} from "./native";
import { baseName } from "./stats";
import { message, plural } from "./text";

type Change = { name: string; points: Point[]; count: number | null };
type Item = { name: string; preview: string; thumb?: string; width: number; height: number };

const ZOOMS = [1, 1.5, 2, 3, 4];
/** Clicking this close to a point, in screen pixels, removes it. */
const REMOVE_REACH = 9;

/** Count sperm by hand: click each one, and the CSV file keeps the total per image. */
export function HandCountPage({ active }: { active: boolean }) {
  const [folder, setFolder] = useState("");
  const [csv, setCsv] = useState("");
  const [items, setItems] = useState<Item[]>([]);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [current, setCurrent] = useState(0);
  const [points, setPointsState] = useState<Map<string, Point[]>>(new Map());
  const [counts, setCounts] = useState<Map<string, number>>(new Map());
  const [history, setHistory] = useState<Map<string, Point[][]>>(new Map());
  const [showPoints, setShowPoints] = useState(true);
  const [zoom, setZoom] = useState(0);
  const [saving, setSaving] = useState(0);
  const [changed, setChanged] = useState<Set<string>>(new Set());
  const [savedAt, setSavedAt] = useState("");
  const [saveFailed, setSaveFailed] = useState(false);
  const [error, setError] = useState("");
  const saves = useRef<Promise<void>>(Promise.resolve());
  const frameRef = useRef<HTMLDivElement>(null);
  const thumbRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const names = useMemo(() => items.map((item) => item.name), [items]);
  const loading = progress !== null;
  const item = items[current] as Item | undefined;
  const own = useMemo(() => (item ? (points.get(item.name) ?? []) : []), [item, points]);
  const count = item ? counts.get(item.name) : undefined;
  // A count typed into the file by hand has no points. It is never replaced by accident.
  const countWithoutPoints = count !== undefined && count > 0 && own.length === 0;
  const ready = Boolean(csv && item && !loading);

  const pickFolder = async () => {
    setError("");
    try {
      const chosen = await chooseFolder("Choose the folder of images to count");
      if (!chosen) return;
      await saves.current;
      setFolder(chosen);
      setCsv("");
      setItems([]);
      setCurrent(0);
      setZoom(0);
      setPointsState(new Map());
      setCounts(new Map());
      setHistory(new Map());
      setProgress({ done: 0, total: 0 });
      const loaded: Item[] = [];
      await previewImages([chosen], "hand", (event) => {
        if (event.event === "start") setProgress({ done: 0, total: event.total });
        if (event.event !== "image" || !event.preview || !event.width || !event.height) return;
        loaded.push({ name: event.name, preview: event.preview, thumb: event.thumb, width: event.width, height: event.height });
        setItems([...loaded]);
        setProgress({ done: event.index, total: event.total });
      });
    } catch (reason) {
      setError(message(reason));
      setItems((found) => {
        if (found.length === 0) setFolder("");
        return found;
      });
    } finally {
      setProgress(null);
    }
  };

  const openCsv = async (path: string | null, isNew: boolean) => {
    if (!path) return;
    if (isNew) {
      // The save dialog already asked before replacing a file of this name.
      await writeCsvFile(path, NEW_COUNT_FILE);
      if ((await readCsvFile(pointsPath(path))) !== null) await writeCsvFile(pointsPath(path), setPoints("", "", [], []));
    }
    const text = (await readCsvFile(path)) ?? "";
    const savedCounts = readCounts(text, names);
    const savedPoints = readPoints((await readCsvFile(pointsPath(path))) ?? "", names);
    // If the count was edited elsewhere, the points no longer describe it.
    for (const [name, list] of savedPoints) if (savedCounts.get(name) !== list.length) savedPoints.delete(name);
    setCounts(savedCounts);
    setPointsState(savedPoints);
    setHistory(new Map());
    setChanged(new Set());
    setSavedAt("");
    setSaveFailed(false);
    setCsv(path);
    const firstOpen = names.findIndex((name) => !savedCounts.has(name));
    setCurrent(Math.max(firstOpen, 0));
  };

  const pickCsv = async (isNew: boolean) => {
    setError("");
    try {
      await saves.current;
      const path = isNew ? await chooseNewCsv(`${folder}/hand_counts.csv`) : await chooseCsv(folder);
      await openCsv(path, isNew);
    } catch (reason) {
      setError(message(reason));
    }
  };

  /** Saves run one after another. Each re-reads the files, so edits made elsewhere are kept. */
  const write = useCallback(
    (changes: Change[], everything: boolean) => {
      setSaving((pending) => pending + 1);
      saves.current = saves.current
        .then(async () => {
          let pointText = (await readCsvFile(pointsPath(csv))) ?? "";
          let text = (await readCsvFile(csv)) ?? NEW_COUNT_FILE;
          for (const entry of changes) {
            pointText = setPoints(pointText, entry.name, names, entry.points);
            text = setCount(text, entry.name, names, entry.count);
          }
          await writeCsvFile(pointsPath(csv), pointText);
          await writeCsvFile(csv, text);
          setSavedAt(new Date().toLocaleTimeString());
          // Saving one image does not recover an earlier change that failed on another.
          if (everything) setSaveFailed(false);
        })
        .catch((reason) => {
          setSaveFailed(true);
          setError(`The last change was not saved. ${message(reason)}`);
        })
        .finally(() => setSaving((pending) => pending - 1));
    },
    [csv, names],
  );

  const store = useCallback(
    (name: string, next: Point[], nextCount: number | null) => {
      setPointsState((previous) => new Map(previous).set(name, next));
      setCounts((previous) => {
        const copy = new Map(previous);
        if (nextCount === null) copy.delete(name);
        else copy.set(name, nextCount);
        return copy;
      });
      setChanged((previous) => new Set(previous).add(name));
      write([{ name, points: next, count: nextCount }], false);
    },
    [write],
  );

  /** The Save button: write every image changed since the file was opened. */
  const saveAll = () => {
    setError("");
    write([...changed].map((name) => ({ name, points: points.get(name) ?? [], count: counts.get(name) ?? null })), true);
  };

  const change = useCallback(
    (next: Point[]) => {
      if (!item) return;
      setHistory((previous) => new Map(previous).set(item.name, [...(previous.get(item.name) ?? []), own]));
      store(item.name, next, next.length || null);
    },
    [item, own, store],
  );

  const undo = useCallback(() => {
    const past = item ? (history.get(item.name) ?? []) : [];
    if (!item || past.length === 0) return;
    const previous = past[past.length - 1];
    setHistory((all) => new Map(all).set(item.name, past.slice(0, -1)));
    store(item.name, previous, previous.length || null);
  }, [history, item, store]);

  const click = (event: MouseEvent<HTMLDivElement>) => {
    if (!ready || !item || !showPoints || countWithoutPoints) return;
    const box = event.currentTarget.getBoundingClientRect();
    const perPixel = item.width / box.width;
    const at = { x: (event.clientX - box.left) * perPixel, y: (event.clientY - box.top) * perPixel };
    const hit = pointNear(own, at, REMOVE_REACH * perPixel);
    change(hit >= 0 ? own.filter((_, index) => index !== hit) : [...own, at]);
  };

  const go = useCallback(
    (index: number) => {
      if (items.length > 0) setCurrent((index + items.length) % items.length);
    },
    [items.length],
  );

  useEffect(() => {
    if (!active || items.length === 0) return;
    const onKey = (event: KeyboardEvent) => {
      const command = event.ctrlKey || event.metaKey;
      if (event.key === "ArrowLeft") go(current - 1);
      else if (event.key === "ArrowRight") go(current + 1);
      else if (command && event.key.toLowerCase() === "z") undo();
      else if (!command && event.key.toLowerCase() === "h") setShowPoints((shown) => !shown);
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, items.length, current, go, undo]);

  // Zoom around the middle of what is on screen.
  const changeZoom = (next: number) => {
    const frame = frameRef.current;
    if (!frame || next < 0 || next >= ZOOMS.length) return;
    const ratio = ZOOMS[next] / ZOOMS[zoom];
    const middle = {
      x: (frame.scrollLeft + frame.clientWidth / 2) * ratio,
      y: (frame.scrollTop + frame.clientHeight / 2) * ratio,
    };
    setZoom(next);
    requestAnimationFrame(() => {
      frame.scrollLeft = middle.x - frame.clientWidth / 2;
      frame.scrollTop = middle.y - frame.clientHeight / 2;
    });
  };

  useEffect(() => {
    const thumb = thumbRefs.current[current];
    const strip = thumb?.parentElement;
    if (!thumb || !strip) return;
    const thumbBox = thumb.getBoundingClientRect();
    const stripBox = strip.getBoundingClientRect();
    if (thumbBox.left < stripBox.left) strip.scrollLeft -= stripBox.left - thumbBox.left;
    else if (thumbBox.right > stripBox.right) strip.scrollLeft += thumbBox.right - stripBox.right;
  }, [current]);

  const counted = names.filter((name) => counts.has(name)).length;
  const total = names.reduce((sum, name) => sum + (counts.get(name) ?? 0), 0);

  return (
    <div className="page-stack count-page" hidden={!active}>
      <header className="page-header">
        <div>
          <p className="eyebrow">{folder ? baseName(folder) : "Hand count"}</p>
          <h1>{csv ? `${counted} of ${plural(items.length, "image")} counted` : "Count sperm by hand"}</h1>
        </div>
        {folder && (
          <div className="page-header-actions">
            <button className="button secondary" type="button" disabled={loading} onClick={() => void pickFolder()}>
              Choose folder…
            </button>
          </div>
        )}
      </header>

      {error && (
        <div className="inline-error" role="alert">
          <strong>Something went wrong</strong>
          <span>{error}</span>
          <button type="button" aria-label="Dismiss" onClick={() => setError("")}>×</button>
        </div>
      )}

      {!folder ? (
        <section className="dropzone">
          <strong>Choose a folder of images</strong>
          <p>Then click each sperm to count it. The total for every image is saved to a CSV file as you go.</p>
          <p className="accepted-types">Accepted files: {ACCEPTED_TYPES_TEXT}.</p>
          <div className="dropzone-actions">
            <button className="button primary" type="button" onClick={() => void pickFolder()}>
              Choose folder…
            </button>
          </div>
        </section>
      ) : !csv ? (
        <section className="dropzone">
          {loading ? (
            <>
              <strong>Loading images</strong>
              <div className="progress hand-progress" aria-hidden="true">
                <i style={{ width: `${progress.total ? (progress.done / progress.total) * 100 : 0}%` }} />
              </div>
              <p role="status">{progress.total ? `${progress.done} of ${progress.total} loaded` : "Finding images…"}</p>
            </>
          ) : (
            <>
              <strong>Where should the counts go?</strong>
              <p>
                {plural(items.length, "image")} loaded. Use a CSV file you already have, or make a new one.
                An existing file needs an <code>image</code> column. Counts go in its <code>{COUNT_COLUMN}</code>{" "}
                column, and nothing else in it changes.
              </p>
              <div className="dropzone-actions">
                <button className="button primary" type="button" onClick={() => void pickCsv(true)}>
                  Make a new CSV…
                </button>
                <button className="button secondary" type="button" onClick={() => void pickCsv(false)}>
                  Use an existing CSV…
                </button>
              </div>
            </>
          )}
        </section>
      ) : (
        <section className="panel workspace">
          <div className="viewer">
            <div className="viewer-head">
              <button className="button secondary small" type="button" aria-label="Previous image" disabled={items.length < 2} onClick={() => go(current - 1)}>
                ‹ Prev
              </button>
              <span className="viewer-position">{`Image ${current + 1} of ${items.length}`}</span>
              <button className="button secondary small" type="button" aria-label="Next image" disabled={items.length < 2} onClick={() => go(current + 1)}>
                Next ›
              </button>
              <span className="viewer-name" title={item?.name}>{item?.name ?? ""}</span>
              <div className="segmented" role="group" aria-label="Zoom">
                <button type="button" aria-label="Zoom out" disabled={zoom === 0} onClick={() => changeZoom(zoom - 1)}>−</button>
                <span className="zoom-level">{ZOOMS[zoom] * 100}%</span>
                <button type="button" aria-label="Zoom in" disabled={zoom === ZOOMS.length - 1} onClick={() => changeZoom(zoom + 1)}>+</button>
              </div>
              <div className="segmented" role="group" aria-label="Points">
                <button type="button" aria-pressed={showPoints} onClick={() => setShowPoints(true)}>Points</button>
                <button type="button" aria-pressed={!showPoints} onClick={() => setShowPoints(false)}>Hidden</button>
              </div>
            </div>
            <div className="hand-frame" ref={frameRef}>
              {item && (
                <div
                  className={showPoints && !countWithoutPoints ? "hand-canvas" : "hand-canvas locked"}
                  style={{ width: `${ZOOMS[zoom] * 100}%`, aspectRatio: `${item.width} / ${item.height}` }}
                  onClick={click}
                >
                  <img
                    key={item.preview}
                    src={imageUrl(item.preview)}
                    alt={item.name}
                    draggable={false}
                    onError={() => setError(`Could not show ${item.name}.`)}
                  />
                  {showPoints &&
                    own.map((point, index) => (
                      <span
                        key={`${point.x},${point.y}`}
                        className="hand-point"
                        style={{ left: `${(point.x / item.width) * 100}%`, top: `${(point.y / item.height) * 100}%` }}
                      >
                        <b>{index + 1}</b>
                      </span>
                    ))}
                </div>
              )}
            </div>
            <div className="filmstrip" role="group" aria-label="All images">
              {items.map((entry, index) => (
                <button
                  key={entry.name}
                  ref={(element) => {
                    thumbRefs.current[index] = element;
                  }}
                  type="button"
                  className="thumb"
                  aria-current={index === current}
                  aria-label={counts.has(entry.name) ? `${entry.name}, ${counts.get(entry.name)} sperm` : `${entry.name}, not counted`}
                  title={entry.name}
                  onClick={() => setCurrent(index)}
                >
                  {entry.thumb ? <img src={imageUrl(entry.thumb)} alt="" loading="lazy" /> : <span className="thumb-empty" />}
                  {counts.has(entry.name) && <b>{counts.get(entry.name)}</b>}
                </button>
              ))}
            </div>
          </div>

          <aside className="side-panel">
            <section>
              <h2 className="side-heading">This image</h2>
              <div className="big-count">
                <strong>{count ?? "–"}</strong>
                <span>{count === undefined ? "not counted yet" : "sperm"}</span>
              </div>
              {countWithoutPoints ? (
                <>
                  <p className="versus">This count is from the file and has no points. Clicking is off so it is not replaced by accident.</p>
                  <button className="button secondary small hand-button" type="button" onClick={() => item && store(item.name, [], null)}>
                    Clear it and count again
                  </button>
                </>
              ) : (
                <>
                  <p className="run-status">
                    {showPoints ? "Click a sperm to count it. Click a point to remove it." : "Show the points to keep counting."}
                  </p>
                  <div className="hand-actions">
                    <button className="button secondary small" type="button" disabled={!item || !history.get(item.name)?.length} onClick={undo}>
                      Undo
                    </button>
                    <button className="button secondary small" type="button" disabled={own.length === 0} onClick={() => change([])}>
                      Clear
                    </button>
                    <button className="button secondary small" type="button" disabled={own.length > 0 || count === 0} onClick={() => item && store(item.name, [], 0)}>
                      No sperm
                    </button>
                  </div>
                </>
              )}
            </section>
            <section>
              <h2 className="side-heading">All images</h2>
              <div className="kv"><span>Counted</span><b>{counted} of {items.length}</b></div>
              <div className="kv"><span>Total sperm</span><b>{total}</b></div>
              <div className="kv"><span>Mean per image</span><b>{counted ? (total / counted).toFixed(1) : "–"}</b></div>
            </section>
            <section>
              <p className="saved-note" role="status">
                {saving > 0 ? "Saving…" : saveFailed ? "Not saved. Press Save to try again:" : savedAt ? `Saved at ${savedAt} to` : "Counts save to"}{" "}
                <code>{csv}</code>
              </p>
              <button className="button secondary small hand-save" type="button" disabled={changed.size === 0 || saving > 0} onClick={saveAll}>
                Save
              </button>
              <p className="run-status">Keys: ← → change image, H hides points, Ctrl+Z (⌘Z) undoes.</p>
            </section>
          </aside>
        </section>
      )}
    </div>
  );
}
