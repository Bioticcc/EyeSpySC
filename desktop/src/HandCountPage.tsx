import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";

import {
  clearPoints,
  clickMarks,
  COUNT_COLUMNS,
  isTyped,
  KINDS,
  markedOtherwise,
  NEW_COUNT_FILE,
  NO_MARKS,
  numbered,
  pointsPath,
  readMarks,
  SCHEME_KINDS,
  setPoints,
  totalSperm,
  writeMarks,
  type Kind,
  type Marks,
  type Scheme,
} from "./handCount";
import {
  ACCEPTED_TYPES_TEXT,
  chooseCsv,
  chooseFolder,
  chooseNewCsv,
  imageUrl,
  IS_MAC,
  previewImages,
  readCsvFile,
  writeCsvFile,
} from "./native";
import { baseName, joinPath } from "./stats";
import { message, plural } from "./text";

type Item = { name: string; preview: string; thumb?: string; width: number; height: number };

const ZOOMS = [1, 1.5, 2, 3, 4];
// Control-click is a right click on a Mac, so a headless tail is Option-click there.
const KIND_TEXT: Record<Kind, { button: string; what: string; plural: string }> = {
  intact: { button: "Left-click", what: "intact sperm (head and tail)", plural: "intact sperm" },
  tailless: { button: "Shift+click", what: "loose head (no tail)", plural: "loose heads" },
  headless: { button: IS_MAC ? "Option-click" : "Ctrl+click", what: "tail with no head", plural: "tails with no head" },
  live: { button: "Left-click", what: "live sperm (green)", plural: "live sperm" },
  dead: { button: "Shift+click", what: "dead sperm (red)", plural: "dead sperm" },
  sperm: { button: "Before rc.9", what: "sperm marked without a type", plural: "sperm without a type" },
  cell: { button: "Right-click", what: "non-sperm cell", plural: "cells" },
};
const SCHEME_TEXT: Record<Scheme, { label: string; rule: string }> = {
  parts: { label: "Heads and tails", rule: "Intact + the larger of loose heads and tails with no head" },
  livedead: { label: "Live/dead", rule: "Live + dead" },
};

/** Which kind a left click marks, from the keys held. Null: it marks nothing. */
function leftClickKind(event: MouseEvent<HTMLDivElement>, scheme: Scheme): Kind | null {
  if (IS_MAC && event.ctrlKey) return null;
  if (scheme === "livedead") {
    if (event.ctrlKey || event.altKey) return null;
    return event.shiftKey ? "dead" : "live";
  }
  if (event.shiftKey) return "tailless";
  if (IS_MAC ? event.altKey : event.ctrlKey) return "headless";
  return "intact";
}
/** Clicking this close to a point, in screen pixels, removes it. */
const REMOVE_REACH = 9;
/** Live/dead heads lie closer together than that, so there the reach is also at most this many image pixels. */
const LIVE_DEAD_REACH = 6;

/** Count by hand: left-click sperm (keys held give the type), right-click other cells. */
export function HandCountPage({ active }: { active: boolean }) {
  const [scheme, setScheme] = useState<Scheme>("parts");
  const [folder, setFolder] = useState("");
  const [csv, setCsv] = useState("");
  const [items, setItems] = useState<Item[]>([]);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [current, setCurrent] = useState(0);
  const [marks, setMarks] = useState<Map<string, Marks>>(new Map());
  const [history, setHistory] = useState<Map<string, Marks[]>>(new Map());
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
  const own = (item && marks.get(item.name)) ?? NO_MARKS;
  const ready = Boolean(csv && item && !loading);

  const pickFolder = async () => {
    setError("");
    try {
      const chosen = await chooseFolder("Choose the folder of images to count");
      if (chosen) await loadFolder(chosen, scheme);
    } catch (reason) {
      setError(message(reason));
    }
  };

  /** Live/dead folders load differently (one image per field), so the folder is read again. */
  const changeScheme = (next: Scheme) => {
    if (next === scheme) return;
    setScheme(next);
    if (folder) void loadFolder(folder, next);
  };

  const loadFolder = async (chosen: string, by: Scheme) => {
    setError("");
    try {
      setProgress({ done: 0, total: 0 });
      await saves.current;
      setFolder(chosen);
      setCsv("");
      setItems([]);
      setCurrent(0);
      setZoom(0);
      setMarks(new Map());
      setHistory(new Map());
      const loaded: Item[] = [];
      await previewImages([chosen], by === "livedead" ? "hand-livedead" : "hand", (event) => {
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
    const saved = readMarks(text, (await readCsvFile(pointsPath(path))) ?? "", names);
    setMarks(saved);
    setHistory(new Map());
    setChanged(new Set());
    setSavedAt("");
    setSaveFailed(false);
    setCsv(path);
    const firstOpen = names.findIndex((name) => totalSperm((saved.get(name) ?? NO_MARKS).counts) === null);
    setCurrent(Math.max(firstOpen, 0));
  };

  const pickCsv = async (isNew: boolean) => {
    setError("");
    try {
      await saves.current;
      const path = isNew ? await chooseNewCsv(joinPath(folder, "hand_counts.csv")) : await chooseCsv(folder);
      await openCsv(path, isNew);
    } catch (reason) {
      setError(message(reason));
    }
  };

  /** Saves run one after another. Each re-reads the files, so edits made elsewhere are kept. */
  const write = useCallback(
    (changes: [string, Marks][], everything: boolean) => {
      setSaving((pending) => pending + 1);
      saves.current = saves.current
        .then(async () => {
          let pointText = (await readCsvFile(pointsPath(csv))) ?? "";
          let text = (await readCsvFile(csv)) ?? NEW_COUNT_FILE;
          for (const [name, next] of changes) {
            const files = writeMarks(text, pointText, name, names, next);
            text = files.counts;
            pointText = files.points;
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
    (name: string, next: Marks) => {
      setMarks((previous) => new Map(previous).set(name, next));
      setChanged((previous) => new Set(previous).add(name));
      write([[name, next]], false);
    },
    [write],
  );

  /** The Save button: write every image changed since the file was opened. */
  const saveAll = () => {
    setError("");
    write([...changed].map((name) => [name, marks.get(name) ?? NO_MARKS]), true);
  };

  const change = (next: Marks) => {
    if (!item || next === own) return;
    setHistory((previous) => new Map(previous).set(item.name, [...(previous.get(item.name) ?? []), own]));
    store(item.name, next);
  };

  const setOwnCounts = (kinds: Kind[], count: 0 | null) =>
    change({ ...own, counts: { ...own.counts, ...Object.fromEntries(kinds.map((kind) => [kind, count])) } });

  const undo = useCallback(() => {
    const past = item ? (history.get(item.name) ?? []) : [];
    if (!item || past.length === 0) return;
    setHistory((all) => new Map(all).set(item.name, past.slice(0, -1)));
    store(item.name, past[past.length - 1]);
  }, [history, item, store]);

  const click = (event: MouseEvent<HTMLDivElement>, kind: Kind | null) => {
    // Control-click is a right click on a Mac, and is handled as one.
    if (!ready || !item || !showPoints || kind === null) return;
    const box = event.currentTarget.getBoundingClientRect();
    const perPixel = item.width / box.width;
    const at = { x: (event.clientX - box.left) * perPixel, y: (event.clientY - box.top) * perPixel };
    const reach = REMOVE_REACH * perPixel;
    change(clickMarks(own, kind, at, scheme === "livedead" ? Math.min(reach, LIVE_DEAD_REACH) : reach));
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

  const allCounts = names.map((name) => (marks.get(name) ?? NO_MARKS).counts);
  const sum = (values: (number | null)[]) => {
    const counted = values.filter((value): value is number => value !== null);
    return { images: counted.length, total: counted.reduce((all, value) => all + value, 0) };
  };
  const totals = [
    { label: "sperm", ...sum(allCounts.map(totalSperm)) },
    { label: "cells", ...sum(allCounts.map((counts) => counts.cell)) },
  ];
  // Types only, so a total is not repeated. Types of the other scheme, and untyped sperm,
  // only if a file has some.
  const typeTotals = KINDS.filter((kind) => kind !== "cell")
    .map((kind) => ({ kind, total: sum(allCounts.map((counts) => counts[kind])).total }))
    .filter(({ kind, total }) => SCHEME_KINDS[scheme].includes(kind) || total > 0);
  const totalOf = (kind: Kind) => typeTotals.find((entry) => entry.kind === kind)?.total ?? 0;
  const liveAndDead = totalOf("live") + totalOf("dead");
  const badge = (name: string) => {
    const counts = (marks.get(name) ?? NO_MARKS).counts;
    const sperm = totalSperm(counts);
    const { cell } = counts;
    return { sperm, cell, text: sperm === null && cell === null ? "not counted" : `${sperm ?? "no count of"} sperm${cell === null ? "" : `, ${cell} cells`}` };
  };
  const ownSperm = totalSperm(own.counts);
  const shownKinds = KINDS.filter((kind) => kind === "cell" || SCHEME_KINDS[scheme].includes(kind) || (own.counts[kind] ?? 0) > 0);
  const otherwise = markedOtherwise(own, scheme);
  const rule = SCHEME_TEXT[scheme].rule;
  const schemeChoice = (
    <div className="segmented" role="group" aria-label="What to mark">
      {(Object.keys(SCHEME_TEXT) as Scheme[]).map((choice) => (
        <button key={choice} type="button" aria-pressed={scheme === choice} disabled={loading} onClick={() => changeScheme(choice)}>
          {SCHEME_TEXT[choice].label}
        </button>
      ))}
    </div>
  );

  return (
    <div className="page-stack count-page" hidden={!active}>
      <header className="page-header">
        <div>
          <p className="eyebrow">{folder ? baseName(folder) : "Hand count"}</p>
          <h1>{csv ? `${totals[0].images} of ${plural(items.length, "image")} counted` : "Count by hand"}</h1>
        </div>
        {folder && (
          <div className="page-header-actions">
            {schemeChoice}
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
          {schemeChoice}
          {scheme === "livedead" ? (
            <p>
              For fluorescence images. Left-click each live sperm (green) and Shift+click each dead
              one (red). Right-click each cell that is not a sperm. The totals for every image are
              saved to a CSV file as you go.
            </p>
          ) : (
            <p>
              Then left-click each intact sperm, Shift+click each loose head, and{" "}
              {KIND_TEXT.headless.button.toLowerCase()} each tail with no head. Right-click each cell
              that is not a sperm. The totals for every image are saved to a CSV file as you go.
            </p>
          )}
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
                An existing file needs an <code>image</code> column. Total sperm go in its{" "}
                <code>{COUNT_COLUMNS.sperm}</code> column, each type in its own column, and other cells in{" "}
                <code>{COUNT_COLUMNS.cell}</code>. Nothing else in it changes.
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
            {/* No browser menu here: a right click beside the image would offer to reload the app. */}
            <div className="hand-frame" ref={frameRef} onContextMenu={(event) => event.preventDefault()}>
              {item && (
                <div
                  className={showPoints ? "hand-canvas" : "hand-canvas locked"}
                  style={{ width: `${ZOOMS[zoom] * 100}%`, aspectRatio: `${item.width} / ${item.height}` }}
                  onClick={(event) => click(event, leftClickKind(event, scheme))}
                  onContextMenu={(event) => click(event, "cell")}
                >
                  <img
                    key={item.preview}
                    src={imageUrl(item.preview)}
                    alt={item.name}
                    draggable={false}
                    onError={() => setError(`Could not show ${item.name}.`)}
                  />
                  {showPoints &&
                    numbered(own.points).map((point) => (
                      <span
                        key={`${point.kind},${point.x},${point.y}`}
                        className={`hand-point ${point.kind}`}
                        style={{ left: `${(point.x / item.width) * 100}%`, top: `${(point.y / item.height) * 100}%` }}
                      >
                        <b>{point.number}</b>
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
                  aria-label={`${entry.name}, ${badge(entry.name).text}`}
                  title={`${entry.name}, ${badge(entry.name).text}`}
                  onClick={() => setCurrent(index)}
                >
                  {entry.thumb ? <img src={imageUrl(entry.thumb)} alt="" loading="lazy" /> : <span className="thumb-empty" />}
                  {marks.has(entry.name) && badge(entry.name).text !== "not counted" && (
                    <b>
                      {badge(entry.name).sperm ?? "–"}
                      {badge(entry.name).cell !== null && <i> {badge(entry.name).cell}</i>}
                    </b>
                  )}
                </button>
              ))}
            </div>
          </div>

          <aside className="side-panel">
            <section>
              <h2 className="side-heading">This image</h2>
              {shownKinds.map((kind) => (
                <div key={kind} className="hand-tally">
                  <i className={`hand-swatch ${kind}`} aria-hidden="true" />
                  <span>
                    <b>{KIND_TEXT[kind].button}</b>
                    {KIND_TEXT[kind].what}
                  </span>
                  <strong title={own.counts[kind] === null ? "Not counted yet" : undefined}>{own.counts[kind] ?? "–"}</strong>
                </div>
              ))}
              <div className="hand-tally hand-total" title={rule}>
                <span>
                  <b>Total sperm</b>
                  {rule.toLowerCase()}
                </span>
                <strong>{ownSperm ?? "–"}</strong>
              </div>
              <p className="run-status">
                {showPoints
                  ? `Click a point again the same way to remove it.${IS_MAC ? " On a trackpad, right-click with two fingers, or hold Control and click." : ""}`
                  : "Show the points to keep counting."}
                {showPoints && scheme === "livedead" ? " Zoom in where heads are close together." : ""}
              </p>
              {otherwise && (
                <div className="versus">
                  The sperm on this image are marked by {SCHEME_TEXT[scheme === "parts" ? "livedead" : "parts"].label.toLowerCase()}.
                  Marking sperm is off so none are counted twice. Change the choice at the top of the page, or clear these marks first.
                </div>
              )}
              {KINDS.filter((kind) => isTyped(own, kind)).map((kind) => (
                <div key={kind} className="versus">
                  The count of {KIND_TEXT[kind].plural} is from the file and has no points.{" "}
                  {kind === "sperm" ? "Marking sperm" : KIND_TEXT[kind].button} is off so it is not replaced by accident.{" "}
                  <button className="text-button" type="button" onClick={() => setOwnCounts([kind], null)}>
                    Clear it and count again
                  </button>
                </div>
              ))}
              <div className="hand-actions">
                <button className="button secondary small" type="button" disabled={!item || !history.get(item.name)?.length} onClick={undo}>
                  Undo
                </button>
                <button className="button secondary small" type="button" disabled={own.points.length === 0} onClick={() => change(clearPoints(own))}>
                  Clear
                </button>
                <button className="button secondary small" type="button" disabled={!ready || ownSperm !== null} onClick={() => setOwnCounts(SCHEME_KINDS[scheme], 0)}>
                  No sperm
                </button>
                <button className="button secondary small" type="button" disabled={!ready || own.counts.cell !== null} onClick={() => setOwnCounts(["cell"], 0)}>
                  No cells
                </button>
              </div>
            </section>
            <section>
              <h2 className="side-heading">All images</h2>
              {totals.map(({ label, images, total }) => (
                <div key={label} className="hand-totals">
                  <div className="kv"><span>Images with {label} counted</span><b>{images} of {items.length}</b></div>
                  <div className="kv"><span>Total {label}</span><b>{total}</b></div>
                  <div className="kv"><span>Mean per image</span><b>{images ? (total / images).toFixed(1) : "–"}</b></div>
                  {label === "sperm" &&
                    typeTotals.map(({ kind, total: typeTotal }) => (
                      <div key={kind} className="kv hand-type-total"><span>{KIND_TEXT[kind].plural}</span><b>{typeTotal}</b></div>
                    ))}
                  {label === "sperm" && liveAndDead > 0 && (
                    <div className="kv"><span>Percent live</span><b>{((100 * totalOf("live")) / liveAndDead).toFixed(1)}%</b></div>
                  )}
                </div>
              ))}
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
