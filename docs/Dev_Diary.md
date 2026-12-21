# EyeSpySC development diary

## 2026-10-30: ZhengTest (thinning implementation comparison)

**Question.** SCP's `skeletonize_binary` uses OpenCV-contrib's
`cv2.ximgproc.thinning` when contrib is installed, and its own numpy
Zhang–Suen otherwise. EyeSpySC now always uses the numpy Zhang–Suen (commit
`a74a5d3`). How much would contrib's thinning change the results?

**Method.** `scripts/zheng-test.sh` ran both versions on the 12 images in
`outputs/Kyle_review_bundle/original_files/` (opencv-contrib-python-headless
4.13.0.92, same numpy and Pillow pins). Output: `outputs/runZhengTest/`.

**Result.**
- Sperm counts identical on all 12 images; they also equal the 2026-10-28
  algorithm counts in `validation/provisional_counts_2026-10-28.csv`.
- Instance masks identical pixel for pixel; overlays identical on 11 of 12.
- Skeletons differ: tail lengths shift by up to 7.2 px and straightness values
  change on about 20 of 140 instances. Only 2 images had identical
  `instances.json`.
- Image 05 (`20231215 M3O4_0003`), instance #8: same count (1) but a different
  head. Numpy marks the tail/loop junction on the bottom edge; contrib marks a
  debris clump in the bottom-right corner. Visually the numpy choice looks
  right (non-expert judgment).

**Decision.** Keep the numpy Zhang–Suen version from commit `a74a5d3`. Rerun
the ZhengTest after the supervisor's expert counts arrive and the algorithm is
re-tuned, because retuned thresholds may sit closer to the skeleton
differences.

## 2026-10-30: v0.1.0-rc.1 install test (development machine)

Released `v0.1.0-rc.1` ("Testing Install", commit `a42f1f6`), the first
CLI-only `.deb`. The ZIP downloaded from the GitHub release installed with
`apt` on the development machine. `eyespysc` run on the 12 review-bundle
images reproduced the counts from source (9, 11, 11, 14, 8, 10, 15, 15, 4,
8, 10, 11). This is not the clean-machine check: the machine already had
Python and OpenCV. Finding: `installation.md` did not say to unzip and `cd`
into the folder first; fixed in `v0.1.0-rc.2`.

Decisions: the developer's provisional counts are now committed
(`validation/provisional_counts_2026-10-28.csv`), and EyeSpySC skips the
standard's separate testing-environment folder.

## 2026-10-30: v0.1.0-rc.2 clean-machine install check

The developer installed `v0.1.0-rc.2` from the GitHub release ZIP, following
its `installation.md`, on a fresh Ubuntu VM and on WSL2 Ubuntu. The terminal
version worked correctly on both. This meets the standard's section 10 check
for the CLI-only package. Per Appendix A step 6, the first stable release
still waits for the expert counts and re-validation.

## 2026-10-30: Desktop GUI (v0.1.0-rc.3)

The user picked the Missus Tom style from four theme mock-ups, and that style
is now the house style for all our GUIs (standard section 3). The user's logo
is required in every app (standard principle 7); `Random/Logo.svg` is a
transparent vector trace of `Logo.png`.

Design decisions, all from the user:
- One screen does the whole job. Choosing images opens them as a slideshow;
  Count sperm switches each image to its overlay as it finishes; a side panel
  shows per-image and batch stats.
- 20x is fixed and shown as text, not a control. No crops, overwrite, or
  output-mode options. Each run saves to a new time-stamped folder.
- The GUI ships within 0.1.0 (not 0.2.0 as Appendix A planned).

Implementation: the GUI drives the existing CLI as a one-shot sidecar. The
CLI gained `--json-progress`, `--preview-only`, and a repeatable `--input`.
Counting code is untouched; the 100-image regression batch still matches
`outputs/runFull/summary.csv` exactly. The Tauri `.deb` replaces the
`dpkg-deb` CLI-only package and keeps `/usr/bin/eyespysc`.

## 2026-10-30: rc.3 GUI never showed images (fixed for rc.4)

The user's manual test of rc.3 on WSL: the app opened, but after choosing
images it stayed on "Loading…", with a broken-image icon where the image
should be. Two causes:

1. `@tauri-apps/api` 2.2 (copied from Missus Tom's pins) against the
   `tauri` 2.11 crate. The crate tags channel messages with `index`, the old
   JavaScript expects `id`, so every progress message was queued forever and
   the app never heard of any image. Missus Tom has the same mismatch but uses
   no channels. Fix: JavaScript packages now match the crates
   (`@tauri-apps/api` 2.11.1, `cli` 2.11.5, `plugin-dialog` 2.7.3), crates are
   pinned exactly, and `desktop/test/tauriVersions.test.ts` checks the pairing.
2. Images were passed as bytes over IPC and turned into blob URLs, which
   WebKitGTK did not display. Fix: the window loads PNGs through Tauri's asset
   protocol, allowed only for the preview folder and each results folder.
   `--preview-only` also writes `thumb.png`, so the app no longer resizes
   images itself.

Also: narrow windows (or scaled displays) put Count sperm above the images
instead of below them, and choosing a thumbnail no longer scrolls the page.
The accepted file types are listed on the start screen.

Verified locally with a temporary, uncommitted auto-load build: four real
images loaded, counted 15/20/11/21 (as in the regression baseline), and
overlays and stats displayed.


## 2026-11-02: Four sperm categories

The supervisor defined what to count. Sperm fall into four categories: intact,
tail-less, head-less, and barely visible. Total sperm = intact + the larger of
tail-less and head-less, because a loose head and a loose tail are probably
parts of one sperm. That is also the larger of total heads and total tails.

Changes:

- **Tails.** Each mass now has a tail count, from the free ends of its long,
  thin skeleton branches. A sperm with extra tails crossing it used to count as
  one object; those tails are now head-less sperm.
- **Heads.** Heads used to require a tail ending at them, so a head with no tail
  was invisible. A dark blob shaped like a head (slender lens, smooth, head-sized)
  now counts. Off a mass it is tail-less; on a mass it is a head resting on a tail.
  Hand labeling 100 detections showed 30 false ones (debris clumps, touching round
  cells, cell fragments). Requiring the blob to keep its shape at a lower darkness
  threshold removed 19 of those and lost 5 of the 70 real heads.
- **Barely visible.** A second pass with a lower bar for a tail's strongest pixel
  (`ridge_faint_high_k` = 10). Reported separately, not in the total.
- **Outputs.** New `summary.csv` columns, `batch_stats.csv`, a counts-and-key panel
  on every overlay, and a color key and batch table in the app.

Lowering the main threshold alone does not recover missed sperm: heads stayed at
126–130 across `ridge_high_k` 7–21 on the review images, because merged masses
lose heads. That is why faint tails get their own pass.

All thresholds here were set by inspecting images, not against reference counts,
so they may change. New regression baseline: `outputs/runFull_2026-11-02/`.

## 2026-11-02: False heads in debris-heavy images

Images with many cells and much debris counted too many sperm. Labeling all 222
counted heads by hand on the 12 review images found 32 false ones (and 16 unsure),
and they were not only loose lens shapes. The original tail-end test also produced
them: plain tail ends with no head, and markers on round cells or debris.

Three checks, all thresholds from those labels:

- **Width.** Half-width at the head, at the lower darkness threshold with holes
  filled, must be 4–10 px. A plain tail is thinner; a cell is wider.
- **Hollow heads.** The first version removed real hollow heads seen edge-on,
  mostly in cauda, which the review images do not include. Only a check on other
  images showed this. They are as thin as thick tails (3.3–3.8 px) and have no
  enclosed hole, but they do have a bright center (about -7 to -11 noise units,
  against -3 to -5 for tails). Between 3 and 4 px a head now needs that bright core.
- **Waist.** A loose lens with a pinched waist is touching cells or debris.

Rejected: a test for heads sitting mid-tail. At 135 degrees or more between the two
arms leaving a head, it removed 5 real heads to catch 3 false ones, because a real
head with a tail across it looks the same.

Result on the review images: 19 of the 32 false heads removed, 1 of 174 real heads
lost. Those labels chose the thresholds, so this is optimistic. On 24 further images,
25 of 705 heads were removed, and about 5 of those looked real.

New regression baseline: `outputs/runFull_2026-11-02b/`.

## 2026-11-04: Heads near debris

An object-by-object review of four images showed sperm lost where a head sits in or
beside debris: the head fails the tail-end test, the mass reads as one head-less
tail, and whole sperm disappear from the total. Direction-paired tail counting alone
did not help. It took the total only part of the way, because total sperm is the
larger of heads and tails, and it inflated crowded cauda (74 to 194, or 110 in a
stricter form).

What does separate these cases is the midpiece, a dark stretch at the head end of
the tail that stays visible when the head does not. Tails are now followed through
junctions by direction (the idea is from SCP's `junction_transitions`; SCP's full
resolver was built on stained color images and has not established real-image
accuracy), and a midpiece with no head near it adds one.

Two things went wrong first, both caught by checking on other images:

- **A midpiece does not prove a head.** Tails that lost their heads keep theirs, and
  caput has many. Heads jumped past the upper bound there until a head was required
  to lie at a tail end that runs into something wide. Clean blunt ends stay head-less.
- **Removing heads did more harm than good.** Dropping unexplained heads sitting
  mid-tail fixed `M3O4_0003`, but on unseen cauda most of the sampled removals were
  real heads with a faint tail lying across them. This matches the mid-tail test
  rejected on 2026-11-02. The removal step was dropped.

Result: on the four reviewed images, heads missed fell from 11 to 4 of 46 and extra
heads went from 3 to 4. Against the count sheet it is close to neutral: mean accuracy
of the rule total against the bounds went from 89.1% to 88.6%, with counts now more
often above the upper bound than below the lower one. Over the 94 20x images the
total went from 2425 to 2788, and cauda from 1241 to 1498. No reference counts cover
cauda, so that rise is unconfirmed; by eye, about 4 in 5 of a sample of added heads
on unseen images were beside a real head.

ZhengTest rerun: counts match on 11 of 12 images, `M3O4_0003` gives 12 with contrib
against 11, and heads moved on two images. The numpy thinning stays.

New regression baseline: `outputs/runFull_2026-11-04/`.

## 2026-11-06: Silver-stain pipeline (second counting mode)

While the supervisor tests rc.5, the user asked for a second mode for the Ward
images that SCP was built on: silver-stained, bright-field color, 40x. They live in
`Sperm_Morphology_Recognition/Algorithmic_Pixel_Mask_For_Tails/Raw_Ward_Data/Sperm
40x Raw Photos/` (15 images: B6, Prssly, Teyorf1, A–E; 4800x3600, except
`B6 A` at 1600x1200 of the same field). There are also 100x exemplars there; the
user asked for 40x only.

It is a separate module, `silver_stain.py`, not a set of new thresholds for the
grayscale pipeline. These images differ in kind: heads are near-black, tails are
strongly colored, and the background holds grey bubbles and white scratches. The
Hessian ridge and lens-shape tests exist to find faint grey tails and would only get
in the way. Instances, the counting rule, the overlay, and the output files are shared,
and the grayscale path is unchanged: the 100-image batch still gives a `summary.csv`
identical to `outputs/runFull_2026-11-04/`.

What mattered, in the order it was found:

- **Relative, not absolute, thresholds.** Head brightness ranges from V≈80 (`B6 A`)
  to V≈120 (`Teyorf1 D`) between exposures, so SCP's fixed HSV gates do not carry
  over. Darkness and yellowness are both taken relative to a median-filtered
  background.
- **Yellowness separates tails from bubbles.** `(R + G) / 2 - B` of the
  background-relative ratios: tails are strongly positive, bubbles are dark but near
  zero, scratches are brighter than the background.
- **Heads have a yellow color fringe** (chromatic aberration on one edge) and a
  faintly yellow inside, so the tail mask wraps each head. First attempts cut a band
  around each head and paired heads with tail ends. That also cut passing tails into
  pieces and added false ends. Counting on whole masses as the grayscale pipeline
  does (tails = ceil(ends / 2), with small holes filled to remove the fringe rings)
  was simpler and better: `Teyorf1 A` then matched the by-eye count.
- **A 9 px opening keeps lightly stained heads head-sized.** One head in `Prssly A`
  merged with its dark midpiece into a 228 px blob. After the opening, heads measure
  676–1180 px and debris specks at most about 460.
- **Two length tests.** A loose tail needs a 150 px skeleton *path* (a pixel count let
  a debris tangle through on `Prssly C`); a mass with a head needs only 60 px of tail,
  since a tail can leave the frame right after its head (`Prssly D`).

Result on the 15 images: 170 sperm (146 heads, 170 tails). A non-expert by-eye review
of every overlay found all heads and no false ones. Tail errors seen: a tail broken by a
white bubble counts twice (`Teyorf1 B`), a head beside a stained ring counts as intact
rather than tail-less (`Teyorf1 E`, same total), and short tan curls can count as
head-less tails. No expert counts exist for these images.

Desktop app: the sidebar now has a **Grayscale** and a **Silver stain** page; each
names its staining at the top and passes `--stain` to the CLI. Not yet checked by hand
in the packaged app; the browser build was checked in a headless screenshot.


## 2026-12-04: Tail tracing and the Hand count page

A lab member tested rc.5 on crowded images: overlapping sperm were miscounted, cells were
joined to sperm, and heads were missed. A new set of 89 images came with hand counts for 7
caput images. rc.5 counted about half the sperm on them, an average error of 43.5%.

**Theory.** The fewest continuous lines that draw a connected graph is half the number of
points where an odd number of lines meet (Euler). The standard rule, free ends / 2, leaves
out ends hidden against another sperm. On synthetic tangles of 45 real sperm outlines it is
off by 33%, against 6% for the odd-point rule and 5% for following each tail. Tracing was
chosen because it also says which tail belongs to which head.

**What mattered, in order.**

- **Halos draw false tails.** See README step 1. A plain darkness filter also removes them,
  but breaks faint tails.
- **Halo brightness finds heads.** Around a head it is 10 to 16 noise units, against a median
  near 4 for debris. The lab's older images have weak halos (4 to 6), so this finds no heads
  there. That is why tracing is a separate, opt-in method and the standard one is unchanged.
- **One head per tail end** removes the second marker on coiled sperm.
- **Straightness of a pixel path depends on its angle.** Straight tails at 20 to 35 degrees
  measured about 0.83 and were rejected. A synthetic test caught it. The path is now smoothed
  first. The standard method measures unsmoothed paths too, and was not changed.

**How settings were chosen.** Head settings by whether markers fell on heads marked by eye
on three images, not by the hand counts: 192 combinations were tried, and one that scored
4.6% against the counts was passed over, because picking it would fit the answers. The
straightness cut is the value 95% of caput tails with a head pass.

**Result.** 8.2% average error on the 7 images (8.8% without the one used for settings),
with a total almost equal to the hand count. Testis is not solved: on two marked testis
images it found 12 of 31 heads, with 14 false ones. The 100-image baseline is unchanged for the standard method.

**Hand count page.** The user asked for a simple click-to-count tool that runs on a Mac.
It is a page of EyeSpySC rather than a separate app: the Mac packaging is the same work
either way, and the folder loading and slideshow already existed. Each page now keeps its own
previews; before, loading images on one page deleted the other page's.

## 2026-12-04: v0.1.0-rc.6, first release with Mac builds

The user asked for a Save button on the Hand count page and for every release to cover Linux
and Mac. The Linux release workflow became `release.yml`, which builds Linux, Apple Silicon
and Intel and publishes only if all three pass. `macholib` is in the hash-checked lock file
for both systems, because PyInstaller needs it on a Mac; one lock file now serves both.

The Save button rewrites every image changed since the file was opened, so it also recovers
a change whose automatic save failed. Before this, the status line still said "Saved to"
after a failed save.

Tail tracing stays command line only. The app's grayscale page uses the standard method.

## 2026-12-04: v0.1.0-rc.7, automatic tail tracing

The user had meant tail tracing to be the main change in rc.6, but it was left on the command
line only. It cannot simply be always on. On the 12 review images, whose halos are weak, it
found no heads at all, and its error outside the reference range was 17.1% against 11.4% for
the standard method.

The number of heads tracing finds separates the two kinds of image: 0 or 1 on each of 93
weak-halo 20x images, at least 10 on each of 89 bright-halo ones. So `--method auto` traces
first, and uses the standard method below 5 heads. Both groups were known when the limit was
chosen, so a third kind of image could still land on the wrong side. The app shows the method
used for each image, and the user can force either one and count again.

One batch can now mix methods, so a count that a method does not measure is empty, not 0.

## 2026-12-04: v0.1.0-rc.8, marking other cells by hand

The user wants to count cells that are not sperm too, first by hand, then with an algorithm
checked against those marks. On the Hand count page a right click now marks a cell.

- Sperm stay in `hand_count`, so files from rc.6 and rc.7 still work. Cells go in
  `hand_cells`, and the points file has a new last column, `type`.
- A click only removes a point of its own kind. A cell can then be marked right beside a
  sperm without deleting it.
- "No cells" saves a 0, because an image nobody checked must not look like one without cells.
- Control-click on a Mac is a right click, and the left-click handler ignores it.
- Undo now restores the counts as well as the points, so it also takes back "No sperm" and
  clearing a typed count.

## 2026-12-07: Crossing directions from fitted curves (not adopted)

A reader of the user's r/bioinformatics post suggested turning the skeleton into curves
before joining branches at crossings by direction. Tail tracing joins the two ends at a
crossing that turn least, measuring each end's direction from its tip to the point 30 px
inside. Thinning bends the last pixels toward the crossing, so a fitted line or curve that
skips them might measure better.

**Method.** Tangles of known content: 10 to 60 real isolated sperm masks pasted at random
angles into a 2048×1536 frame, 6 frames per density, 3 seeds. Each traced tail was checked
against the masks it ran along. A wrong join is a tail that moves from one sperm to
another at a crossing. Variants: a least-squares line or a quadratic through the end,
skipping 0, 5 or 10 px. The 7 hand-counted caput images of the 2026 crowded set were the
real-image check.

**Result.** No variant beat the current direction by more than the spread between seeds:
8.0 wrong joins per 100 sperm now, 7.5 to 9.0 with fitted ends, count error about 3.4% for
all. On the 7 caput images the average error went from 8.2% to between 7.4% and 8.5%, about
one sperm per image either way. Tracing already merges short pieces near a crossing into it,
so the bent pixels rarely reach the direction estimate.

Checking every join at 30 to 60 sperm per frame (3,891 joins) showed where errors come from:
84% are right; 438 are where two sperm lie along each other and thin into one shared
stretch, with no crossing to decide; 84 are a direction picking the wrong partner; 84 are a
sperm that ends at a crossing being continued into another; 13 come from the order in which
crossings are decided. So searching for the smoothest whole path, another suggestion, would
have little to fix here. Side-by-side sperm are the larger target. The tangles have no
heads or halos, so they test the joining step only.

**Decision.** Keep the current direction estimate.

## 2026-12-07: Sperm types on the Hand count page

The lab's rule counts intact sperm + the larger of loose heads and tails with no head, so a
click that only says "sperm" cannot be checked against it, or used to score heads and tails
separately. A left click now marks an intact sperm, Shift+click a loose head, and Ctrl+click
a tail with no head. On a Mac Control-click is already a right click, so there it is
Option-click.

- New point types `intact`, `tailless` and `headless`, and count columns `hand_intact`,
  `hand_tailless` and `hand_headless`. `hand_count` stays the image's total sperm, now by the
  rule, so files from rc.8 and older still mean the same thing.
- Points of type `sperm` from older files keep that type. They show in yellow and count toward
  the total, and are never given a type: nobody recorded one.
- Once an image has a typed sperm, a type it has none of is saved as 0. Removing its last
  typed sperm makes it not counted again, not "0 sperm".
- Cells are orange squares now, because the blue for tails with no head was too close to
  their old color.
- Point rows of a type this version does not know are kept when the file is saved.

## 2026-12-09: A stricter line mask, from a tuning study on 30 hand-counted images

**Hand counts.** 30 images were counted with the typed clicks:
- 15 CD1 images with bright halos: 8 caput and 7 testis (TS).
- 15 older weak-halo images: 6 caput, 4 cauda and 5 testis.
- In all: 1,248 objects, which the rule turns into 1,179 sperm.

The set was split into two halves of 15 before counting, and each half has every group. Each image keeps its current automatic method. Scoring is by position: heads match within 30 px, and tails with no head within 25 px of the tail. The objective was the mean per-image object error: (missed + extra) ÷ clicked.

**Study** (local files only: `outputs/tuning_2026-12-07/REPORT.md`):
- **Sweep:** each of 91 settings alone at six values.
- **Tuning:** the key settings were tuned on one half and tested on the other, both ways, then retuned on all 30.

**Results:**
- **Biggest single gains:** `min_tail_straightness`, `ridge_low_k`, `loose_min_aspect`, `tail_end_halo` and `min_tail`, each 7 to 9% of the error.
- **No effect:** 20 settings change nothing at any value tried.
- **Fragile settings:** `min_local_straightness` and `max_tail_halfwidth` cost about 21% when moved the wrong way.
- **The full retune** cut the object error from 72% to 44%, mostly by removing false objects on the TS images. But it also halved the CD1 caput counts. Every tracing-only filter trades caput sperm for fewer TS false objects, so none of them was adopted.

**Change kept.** Only the two line-mask settings helped on both halves and in almost every image group, and each fold found one of them on its own:
- `ridge_low_k` 2.1 → 3.36: a higher low hysteresis threshold.
- `ridge_close_px` 5 → 3: a smaller closing.

Both affect the standard method and tracing.

| Check | Before | After |
|---|---|---|
| Lab hand counts, 7 CD1 caput images (mean error) | 8.2% | 6.8% |
| Supervisor sheet, 12 review images (mean accuracy) | 88.6% | 89.9% |
| Supervisor sheet: images inside the bounds | 4 | 6 |
| The 30 hand-counted images (mean count error) | 25.5% | 19.7% |

A larger `ridge_low_k` of 4.37 did better only on the 30 tuning images, so it was not kept.

**Effect on counts:**
- Old cauda totals rise 23%. The dense frames no longer merge into one overlap mass: on `cauda_0037`, the count goes from 77 to 129 against a hand count of 168. Most of the new sperm there are tails with no head, though, so missed heads now limit those images.
- Old testis totals fall 7%, and CD1 TS totals fall 6%.
- Caput totals barely move.

**Other checks:**
- The automatic method choice is unchanged on all 189 test images.
- ZhengTest: 10 of 12 images give the same count with both thinning methods; `M3O4_0003` and `caput_0016` differ by one head each.

New regression baseline: `outputs/runFull_2026-12-09/`.

**Open.** The TS false objects (about as many as real ones) are a debris and cell problem, not a threshold one.

## 2026-12-09: Counting smooth round cells

The first non-sperm cell counter, `cell_count.py`. The user chose to count **smooth round
cells only** for now and to leave irregular grainy clumps out.

**Reference.** A lab member clicked every cell in the 89 CD1 images (1,931 clicks, all
types). The clicks in 24 of those images (3 per slide group) were sorted by eye into round
(129), grainy (252), and unclear (114). Images from CaputS1, CaputS2, TS1 and TS2 were used
for tuning; CaputS3, CaputS4, TS3 and TS4 were held out. Splitting by slide keeps pictures of
one slide out of both halves. A found cell on a round click counts as right, on a grainy
click or on nothing as wrong, and on an unclear click as neither.

**Candidates.** Circles on the edges (Hough gradient) reach 121 of 129 round cells and only
a third of grainy clumps. Dark-blob outlines reach almost every clump, so circles were used.

**Checks.** The thresholds were chosen by a grid search on the tuning half (F1 0.67), then
checked on the holdout half (F1 0.64; 62 cells found against 56 round clicks, 1.2 cells per
image apart). Extra rules on body shape and nearby sperm heads did better on the tuning
half but worse on the holdout half (0.57), so they were left out.

**Findings.**
- Most small round bodies (8–12 px radius) were not clicked, while larger ones mostly were.
  The 12 px minimum follows that. Whether these count is a question for the lab.
- Some found cells are clear round cells with no click near them, so the wrong-detection
  rate above is an overestimate.
- About a third of round cells are missed: very light ones with a bright ring, very large
  faint ones, and ones half covered by debris.
- On the weak-halo images the counter marks real round cells but misses faint ones.

**Sperm.** Using cells against sperm did not help. On the 15 CD1 hand-count images, dropping
heads inside a round cell removed 2 of 86 extra TS heads; dropping heads inside any large
round object removed at most 4. Earlier, 18 extra TS heads were within 30 px of a clicked
cell, but most of them sit beside cells, not on them. Sperm counts are unchanged: the
regression run matches `outputs/runFull_2026-12-09/` on all 189 images.

**Output.** A `round_cells` column, white circles on both overlays, the cells in
`instances.json`, and a row in the app's panel and batch table. Study files, labels and
scripts are in `outputs/cells_2026-12-09/`.

## 2026-12-21: Live/dead counting

A third pipeline, `live_dead.py`, for the lab's 20x live/dead fluorescence images (live green,
dead red). The batch has 148 fields, each as a merged image and one file per color. The merged
image is exactly the sum of the other two, so only it is read.

**User decisions.** Count anything head-shaped that can be told from the black background,
however dim. A head in both colors takes the stronger one. Hand marks come after the lab
has tried the first version.

**Method.** Brightness peaks per color, outlined at half their own peak, then kept by shape.
Chosen by eye from fields and from contact sheets of randomly drawn counted and rejected
spots, in every sample type. There are no reference counts, so no accuracy is known.

**Findings.**
- Outlining at half the peak puts nearly all heads in one tight size group, 8-12 x 5-8 px.
- Elongation separates heads from the rest best: heads are 1.3-1.7 times as long as wide, dim
  testis spots mostly under 1.2.
- A blurred head and a round cell can have the same size. Smooth fading and low brightness tell
  them apart, because blur spreads the light.
- Bright testis heads saturate and look cell-sized at half peak, so those are outlined near
  full brightness.
- Dropping every dim spot near a bright head also removed real heads. Only dim, round spots on
  the tail of a lone sperm are dropped.

**Result.** 25,481 heads, 45.0% live. By sample: TS 78%, TS_cent_up 67%, TS_cent_bottom 86%,
CaputS 27%, CaputS_cent_up 20%, CaputS_cent_bottom 16%, CaudaS 41%, CdS_cent 39%.

**Known errors.** Dim cells and granules in testis counted as live, tight clumps undercounted,
some elongated nuclei counted as dead sperm.

Grayscale counts match `outputs/runFull_2026-12-09/` on all 189 images.

**Hand marks.** The Hand count page can now mark live and dead sperm, so the lab can make the
reference. It loads live/dead folders like the counter does, one image per field: before, it
would have shown each field three times and stopped at a broken single-color file.

**Speed.** A full batch took 3 min 24 s at first. Searching only the areas that hold an
oversized spot a second time, and saving PNGs with light compression, made it faster without
changing any count.

**Scale bar.** The user asked about the white "100 µm" box. It is Leica's scale bar, in the same
place in every image checked (147 of 148, where all three files open). It is left out of the
count.

## 2026-12-21: v0.1.0-rc.10 released

Round cells, live/dead counting, and live/dead marks on the Hand count page, for Linux, Apple
Silicon and Intel. The first trial build lost its Apple Silicon job: GitHub had no free machine
and cancelled it after 15 minutes. Running that job again worked. The checksums of all three
downloads match, and the downloaded Linux program counts 4 live/dead images like the source.
No person has opened this version on a Mac yet.

**Next.** The lab marks live and dead sperm by hand. A Windows version is planned separately.

## 2026-12-21: Windows version (branch `windows-build`, not released)

A native Windows app and command, in an unsigned NSIS `setup.exe` that installs per user. The
new `windows` job builds it on `windows-2022`, runs all checks, installs it, uses the installed
app on synthetic images, and uninstalls it. The user decided: NSIS, unsigned for now, same
screens as Linux. The lab's test PC runs Windows 11 and is not on the university network.

**What Windows needed.**
- Two processes. The packaged command is a one-file PyInstaller program, which runs as two.
  Stopping the first leaves the second counting. A job object (`windows_job.rs`) ends both, also
  when the app crashes. A stopped run also leaves its unpacked files, over 200 MB, so the app
  unpacks to its own temporary folder and removes that when it closes.
- Locked files. Excel stops other programs from replacing an open CSV. The app tries for about
  a second, since virus scanners also lock new files for a moment, then says what to do. The
  marks stay on screen until Save works.
- Text. Windows gives a program run by another a code page, not UTF-8. An image name outside it
  stopped the run. All output and files are UTF-8 now.
- Names. Images are named `day 1/a.tif` on every system, so hand-count files can move between
  computers.
- `cargo test` does not start on Windows without the manifest in `build.rs`, a known Tauri
  problem with its file dialogs. This was added ahead of time, not seen here.
- PyInstaller refuses `pefile` 2024.8.26, so the build lock has 2023.2.7.

**Counts.** No change on Linux: all 189 grayscale and 148 live/dead images match their
baselines.

**Not checked by the Windows job.** Real images (lab data stays off GitHub), the Windows file
dialogs, the warnings for unsigned apps, and Windows 10. Tiny differences between the Windows
and Linux math libraries could still move a count. `outputs/windows_check_2026-12-21/` has 12
real images with their Linux counts to compare on the lab's PC.
