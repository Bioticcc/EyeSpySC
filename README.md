# EyeSpySC

EyeSpySC (formerly ColorMask-SpermCount-CellCount) is a smaller, practical
offshoot of **Sperm Color Pixels (SCP)**
([SCP-SpermColorPixels](https://github.com/Bioticcc/SCP-SpermColorPixels),
`Algorithmic_Pixel_Mask_For_Tails/algorithmic_tail_mask.py`). This project highlights and counts sperm in
**low-contrast grayscale phase-contrast images** of the kind the lab already
produces (for example, `EXAMPLE_testis_0007_TRANS.tif`). It needs no change to
the current imaging setup.

A second pipeline counts **silver-stained 40x bright-field color images** (the
Ward images SCP was built on): `eyespysc --stain silver`, or the **Silver
stain** page of the desktop app. See
[Silver-stain pipeline](#silver-stain-pipeline-backendsrceyespyscsilver_stainpy).

A third pipeline counts **live and dead sperm in 20x fluorescence images** (live green, dead
red): `eyespysc --stain livedead`, or the **Live/dead** page. See
[Live/dead pipeline](#livedead-pipeline-backendsrceyespysclive_deadpy).

Like SCP, it is fully deterministic image processing. There is no model
training and no learned image recognition.

**Status: prerelease.** Counts are provisional. The counting rule comes from
the supervisor, and the first comparison with the supervisor's reference counts
shows work still to do (see
[Validation status](#validation-status-and-open-counting-rules)).

## Install

Releases are on the GitHub releases page, with one ZIP per kind of computer. Each holds
the installer, `SHA256SUMS`, and `installation.md`. No Python is needed.

| Computer | ZIP |
|---|---|
| Windows 10 or 11 (x86_64), after v0.1.0-rc.10 | `EyeSpySC_ver<version>_Windows-x86_64.zip` |
| Ubuntu 22.04+, Debian 12+ (x86_64), or Windows 10/11 through WSL2 Ubuntu | `EyeSpySC_ver<version>_Linux-x86_64_Ubuntu-Debian.zip` |
| Mac with Apple Silicon (M1 or newer), macOS 14+ | `EyeSpySC_ver<version>_macOS_Apple-Silicon.zip` |
| Mac with an Intel processor, macOS 14+ | `EyeSpySC_ver<version>_macOS_Intel.zip` |

**Windows.** Extract the ZIP and run the `-setup.exe`. It installs for you only, so it needs
no administrator. The app is not signed, so Windows probably shows "Windows protected your
PC" the first time: choose **More info**, then **Run anyway**. Computers with Smart App
Control turned on, and some managed by a university or company, block unsigned apps with no
such button. There, use WSL2 or another computer. The command-line tool is
`%LOCALAPPDATA%\EyeSpySC\eyespysc.exe`. Uninstall under Settings → Apps → Installed apps.

**Mac.** Open the `.dmg` and drag EyeSpySC onto Applications. The app is not registered
with Apple, so the first time you open it, macOS blocks it: choose **Done**, then **Open
Anyway** under System Settings → Privacy & Security. The command-line tool is
`/Applications/EyeSpySC.app/Contents/MacOS/eyespysc`. The Mac version is new in
v0.1.0-rc.6: it is built and started automatically on GitHub's Macs, but has not been
used by a person yet.

**Linux.**

```bash
unzip EyeSpySC_ver<version>_Linux-x86_64_Ubuntu-Debian.zip
sha256sum --check SHA256SUMS
sudo apt install ./eyespysc_<version>_linux-x86_64.deb
```

The Linux package installs two things:

- the **EyeSpySC desktop app**: open "EyeSpySC" from the applications menu, or
  run `eyespysc-desktop`;
- the **`eyespysc` command**, which takes the options described under
  [Run](#run).

Uninstall with `sudo apt remove eyespysc`. On WSL, the app opens through
WSLg. Keep images under the Linux filesystem (`~/...`): it is much faster than
`/mnt/c/...`.

## Desktop app

The sidebar has one page per kind of image: **Grayscale** (unstained 20x phase
contrast), **Silver stain** (silver-stained 40x bright field) and **Live/dead** (20x
fluorescence, live sperm green and dead sperm red). The top of
each page names its staining. The pages work the same way and keep their own
images and results when you switch between them.

1. **Choose folder…** or **Choose images…** (file types under
   [Input requirements](#input-requirements)). The images open as a slideshow. Move through them with
   Prev / Next, the arrow keys, or the thumbnails.
2. **Count sperm.** Each image switches to its overlay as soon as it is
   counted. The count shows on its thumbnail.
3. The side panel shows the current image's counts (total sperm, intact,
   tail-less, head-less, total heads, total tails, and, on the grayscale page,
   barely visible), and a
   table with the total, mean, median, and range of each across the batch. A
   color key under the image explains the overlay.

**Tail tracing** (grayscale page). This setting chooses how crowded images are counted:

| Setting | What it does | Use it for |
|---|---|---|
| **Automatic** (default) | Tries [tail tracing](#tail-tracing-for-crowded-images-backendsrceyespysctail_tracingpy) on each image, and uses the standard method if tracing finds fewer than 5 heads | Most images |
| **On** | Always traces | Crowded images where the heads have a bright halo |
| **Off** | Always uses the standard method | Images with faint halos, where tracing misses most heads |

The side panel and `summary.csv` say which method counted each image. To compare, change
the setting after counting and press **Count again**: it saves to a new folder.

**Hand count page.** Count sperm and other cells yourself, with no automatic counting:

1. Choose what to mark: **Heads and tails**, or **Live/dead** for fluorescence images.
   Then choose a folder of images and a CSV file: a new one, or one you already have. An
   existing file needs an `image` column. Its other columns and rows are kept.
2. Mark each sperm by what is left of it, clicking on the head, or on the front end of a
   tail with no head:
   - **Left-click** an intact sperm (head and tail).
   - **Shift+click** a loose head (no tail).
   - **Ctrl+click** a tail with no head (**Option-click** on a Mac, where Control-click is a
     right click).

   On live/dead images there are two types instead: **left-click** a live sperm (green) and
   **Shift+click** a dead one (red). Zoom in where heads are close together. As on the
   Live/dead page, only the combined image of each field is shown.

   **Right-click** a cell that is not a sperm (on a Mac trackpad, click with two fingers, or
   hold Control and click). Click a point again the same way to remove it.
3. If an image has none, press **No sperm** or **No cells** to save a 0. An empty count means
   nobody has counted it.
4. Every click is saved. **Save** writes everything you changed again, if you want to be
   sure, and the line above it shows when the file was last saved.

Undo is Ctrl+Z (⌘Z on a Mac), the arrow keys change image, and H or **Hidden** hides the
points. The total follows the same rule as the counts EyeSpySC makes: intact + the larger of
loose heads and tails with no head, or live + dead. One image is marked by heads and tails or
by live and dead, never both.

| File | One row per | Columns the page writes |
|---|---|---|
| The CSV you chose, `<name>.csv` | image | `hand_count` (total sperm), `hand_intact`, `hand_tailless` (loose heads), `hand_headless` (tails with no head), `hand_cells` (other cells). `hand_live` and `hand_dead` are added with the first live or dead mark |
| `<name>_points.csv`, made beside it | point | `image`, `number`, `x`, `y`, `type` (`intact`, `tailless`, `headless`, `live`, `dead`, `sperm` or `cell`) |

`x` and `y` are pixels of the original image, from its top-left corner. Keep the two files
together, so you can stop and continue later. Once an image has a typed sperm, a type it has
none of is saved as 0.

Close the CSV in Excel while you count. On Windows, Excel does not let other programs change
a file it has open: the page then says so and keeps your marks. Close the file, then press
**Save**.

Older files keep working. Files made before v0.1.0-rc.8 have no `type`: their points are
sperm. Sperm marked before the three types existed keep the type `sperm`, show in yellow, and
still count toward `hand_count`. They are never given a type later. Open files with cells in
rc.8 or newer only, files with typed sperm in rc.9 or newer only, and files with live or
dead marks in rc.10 or newer only: older versions read
those points wrongly and rewrite them when they save.

A count that was typed into the CSV has no points. Clicking for that kind is off on that
image until you clear the count, so it is not replaced by accident. A typed `hand_count` with
no type columns turns off every sperm click, because each one would be added on top of it.

Every run saves to a new folder, by default
`~/EyeSpySC results/<folder name> <date time>/` ("Change…" picks another
place; on Windows the default is `C:\Users\<you>\EyeSpySC results\`). It contains `summary.csv`, `batch_stats.csv` and, per image, `original.png`,
`overlay.png`, and `candidate_pixels.png` (the CLI's `--minimal` output).
Silver-stain runs add "silver" to the folder name, live/dead runs "live-dead". Earlier
results are never overwritten. The magnification is fixed per page: 20x for grayscale and
live/dead, 40x for silver stain.

The app runs the bundled `eyespysc` command for the work. Its counts are the
same as the command line's.

## Input requirements

| Requirement | Expected |
|---|---|
| Magnification | **20x objective for all inputs.** Every pixel setting is tuned for 20x |
| Imaging | Grayscale phase contrast (TRANS channel), as currently acquired by the lab |
| Format | `.tif`, `.tiff`, `.png`, `.jpg`, `.jpeg`, or `.bmp` (any letter case). 8-bit or 16-bit (16-bit is scaled to 8-bit); color is converted to gray. TIFF straight from the microscope is best: JPEG compression was never validated |
| Frame size | About 2048×1536. Larger frames scale settings up |
| Density | **Reasonable density.** Sperm are mostly separable, and occasional crossing or touching tails are fine |

**Out of scope:**
- Other magnifications, such as the `*_40x_*` test images.
- Extremely crowded frames with hundreds of tangled sperm, such as
  `20231002 cauda_0035`.

Neither is expected in normal use.

**Busy but reasonable frames are in scope.** For example,
`20231215 cauda_0020` counts 52 and visually looks close to complete.

The **silver-stain** pipeline (`--stain silver`) expects instead:

| Requirement | Expected |
|---|---|
| Magnification | **40x objective** |
| Imaging | Bright field, color (RGB). Silver-stained sperm: dark heads, tan to brown tails, on a light background |
| Frame size | Any size of the same field of view: every image is resized to a 2400 px long side first. The Ward images are 4800×3600 (one is 1600×1200) |
| Density | As for grayscale. The Ward 40x images hold 5 to 20 sperm each |

The **live/dead** pipeline (`--stain livedead`) expects:

| Requirement | Expected |
|---|---|
| Magnification | **20x objective** |
| Imaging | Fluorescence, color (RGB): live sperm green, dead sperm red, black background |
| Files | One image per field with both colors. If the folder also has each color on its own (`<name>_ch00`, `<name>_ch01`), those copies are skipped, and so is the microscope's `MetaData` folder |
| Frame size | 1280×960 (0.486 µm per pixel). Larger captures of the same field are reduced to a 1280 px long side first |
| Annotation | A burned-in white scale bar is ignored |

## How this differs from SCP

| | SCP (parent project) | This project |
|---|---|---|
| Input | High-contrast RGB Ward TIFFs, brown stain on a light background | 8-bit grayscale phase contrast (RGB inputs are converted to gray) |
| Sperm-pixel cue | Brown/olive HSV stain gate plus local darkness | Hessian ridge (line) filter plus local darkness |
| Overlap | The main open research problem (R1–R4 path search and assignment) | Assumed rare. If tails do connect, the whole mass is highlighted and its heads and tails are counted |
| Main output | Per-sperm crops for morphology review | A **sperm count** per image, plus masks, crops, and an overlay |

The SCP overlap-resolution work (R-series experiments) is on hold. Nothing in
this folder depends on it or changes it.

## What was reused from SCP

- **Local-background darkness:** grayscale minus a heavily blurred background
  (`build_candidate_masks` in SCP). This is the part of SCP's pixel masking
  that still works without color.
- **SCP helpers, copied unchanged into `backend/src/eyespysc/scp_helpers.py`:**
  `skeletonize_binary` with its Zhang–Suen fallback, `prune_skeleton_endpoints`,
  and `remove_small_components`. The file header records the source commit.
  The pipeline calls Zhang–Suen directly, so an OpenCV-contrib install cannot
  switch it to `cv2.ximgproc.thinning`.
- **The longest-path idea** from SCP's `skeleton_longest_path`. It is
  reimplemented here so it returns ordered points, which makes arc length and
  straightness measurable.
- **Scale handling:** pixel thresholds only grow for frames larger than the
  reference size.

SCP's stain gate (`hue`/`sat` thresholds) cannot work on grayscale input, so it
was replaced rather than retuned.

## Pipeline (`backend/src/eyespysc/sperm_count.py`)

1. **Background flattening and noise estimate.** A large Gaussian background
   is subtracted. A robust (MAD) noise sigma is measured.
2. **Tail pixels.** A multi-scale Hessian ridge filter (σ = 1.5, 2.5 px)
   responds to thin dark lines. A hysteresis threshold keeps faint tail
   stretches only when they connect to strong ones. Thresholds are expressed
   as median + k·MAD of the ridge response, so they do not drift with sperm
   density or debris load. A small closing (3 px) bridges single-pixel gaps.
   The low threshold (k = 3.36) and the closing were set in v0.1.0-rc.9 from 30
   hand-counted images. Together they keep neighboring sperm in dense frames from
   merging into one mass.
3. **Dark blobs.** Pixels at least 5 noise-sigmas darker than the background
   are candidate heads, midpieces, or debris.
4. **Sperm masses.** These are connected components of (ridge ∪ dark blob).
   A component is kept as sperm-bearing only when its longest skeleton path:
   - is at least 100 px long;
   - has at least 100 px of *thin* path (half-width ≤ 3.5 px);
   - is **locally** straight (median windowed chord/arc ≥ 0.9). Tails are
     locally straight even where they cross, while debris outlines curl at
     every scale.

   An earlier gate (the longest path must make up at least 40% of the
   skeleton) was removed. It rejected whole tangles of several sperm, and the
   local-straightness test already rejects debris on its own.
5. **Heads.** A morphological opening strips the midpiece and tail, leaving
   thick "cores". It runs twice:
   - with a 7 px opening, for normal heads;
   - with a 5 px opening, for slender side-on heads.

   Accepted heads from the two passes are merged. Two heads count as one when
   they share a dark blob or lie within 15 px of each other. In the thin pass a
   core is also rejected when any other skeleton segment of 15 px or more
   leaves it, because otherwise a dark midpiece segment can pass for a head.
   Nearby cores are grouped. The skeleton is split at true
   junctions (crossing number ≥ 3). A core is a head only when **exactly one
   tail-like segment terminates at it**:
   - debris that a tail passes *through* has two terminating segments, so it
     is rejected;
   - debris that only touches the *side* of a tail has none, so it is
     rejected;
   - a core with no tail attached is rejected.

   Inside a multi-head mass, a candidate whose neck (first 30 px of tail) is
   much fainter than the others is treated as debris on a tail end. Real
   midpieces are dark. This rule is applied after the two passes are merged.
6. **Heads the tail test cannot see.** A dark blob with the slender lens shape
   of a sperm head (length at least twice the width, 6.5–14 px wide, at most
   70 px long, smooth outline) is also a head. On a mass it is a head resting on
   a tail, and must be at least 8 px wide so a dark midpiece does not pass. Off
   a mass it is a tail-less sperm, and must keep its shape at a lower darkness
   threshold, where debris clumps and pieces of round cells grow larger and
   rounder. A blob with a pinched waist (touching cells, clumped debris) is not a
   head.

   Every head, from this step or the last, must also be as wide as a head. Its
   half-width at the lower threshold, with holes filled, must be 4–10 px: a plain
   tail end is thinner, and a round cell or a debris sheet is wider. A hollow head
   seen edge-on can be as thin as 3 px, so between 3 and 4 px a head passes only
   with a bright center.

   Debris can hide a head from both tests, but the midpiece beside it stays clear.
   So each tail is followed through its junctions, pairing the segments that turn
   it least (at most 50 degrees). A dark stretch at least 40 px long, reaching
   within 70 px of the tail's end, is a midpiece. If no head lies within 60 px of
   it and the tail's end runs into something wide (half-width above 4.4 px), a head
   is added at that end. A midpiece that ends cleanly adds nothing, because a tail
   that has lost its head keeps its midpiece.
7. **Tails.** Each mass is split at junctions, and the free ends of its long,
   thin branches (at least 40 px, median half-width at most 3.5 px) are counted.
   A tail has two ends and a crossing of two tails leaves four, so a mass holds
   ceil(ends / 2) tails, and never fewer than its heads.
8. **Barely visible tails.** A second pass lowers the bar for the strongest
   pixel of a tail (`ridge_faint_high_k`) and keeps only long, thin, locally
   straight masses that the main pass did not already see.
9. **Categories and count.**

   | Category | What it is | Overlay |
   |---|---|---|
   | Intact | Head and tail | Green mass, red head marker |
   | Tail-less | Head with no tail | Magenta ring |
   | Head-less | Tail with no head | Blue mass |
   | Barely visible | Faint tail, reported separately | Yellow mass |

   A mass holding more than one sperm is orange (`overlap_cluster`), labeled with
   its heads and tails, for example `#7 3H 5T`. Its heads pair with its tails:
   the pairs are intact and the extra tails are head-less.

   **Total sperm = intact + the larger of tail-less and head-less**, for each
   image. A loose head and a loose tail are probably parts of one sperm, so
   adding both would count it twice. This equals the larger of total heads and
   total tails. Barely visible tails are not in the total.

Every head candidate is written to `instances.json` with its measurements and
an accept/reject `reason`, so threshold tuning can be done from data.

## Tail tracing for crowded images (`backend/src/eyespysc/tail_tracing.py`)

Tail tracing is a second way to count grayscale images, for crowded images whose sperm
have **bright halos**. Images with weak halos show it almost no heads, so the default,
`--method auto`, traces each 20x image and uses the standard method if it finds fewer than
5 heads. That limit sits in a wide gap: tracing found 0 or 1 heads on each of 93 weak-halo
images, and at least 10 on each of 89 bright-halo ones. No other image sets have been tried.
An image with only a few sperm also gets the standard method, which handles those well.

1. **False halo lines.** A thick tail's halo makes the ridge filter see a second line
   beside it. A ridge pixel that is not dark itself is dropped when a darker, stronger
   line runs parallel within 10 px.
2. **Cells.** Anything with a half-width above 10 px is a cell or debris sheet. It is not
   erased, because sperm lie across cells. Tails are followed across it.
3. **Tracing.** Each mass's skeleton is split at its crossings. Everything between long
   pieces is merged into one hub, and at each hub the pieces that continue each other
   with the least turn (at most 50 degrees) are joined. A tail is at least 150 px long
   and locally straight.
4. **Heads** are dark spots wider than a tail, with a bright halo. A tail takes at most
   one head at each end. A tail with a head at both ends is two sperm. A second head
   close to the first, along the same tail, is the same sperm's coiled midpiece. A head
   with no tail must have the shape of a sperm head.
5. **Count.** The total-sperm rule is unchanged. A head-less tail that leaves the frame
   is reported (`edge_tails`) but not counted, because its head is probably outside.

**Validation status.** On the 7 hand-counted caput images of a crowded set, the average
error per image is 6.8% in v0.1.0-rc.9 (8.2% in rc.7 and rc.8), against 43.5% for the
standard method in v0.1.0-rc.5. One of the 7 was used to choose settings. Without it the
error was 8.8% in rc.7. On the 12 weak-halo review images
tracing is worse than the standard method (17.1% against 11.4% outside the reference range).
**Testis images have no reference counts.** By eye, debris there is often counted as
tail-less heads and many real heads are missed. Totals are more reliable than the split
into intact, tail-less, and head-less.

## Silver-stain pipeline (`backend/src/eyespysc/silver_stain.py`)

Silver stain gives far more contrast than phase contrast, so this pipeline
uses color instead of the Hessian ridge filter. Everything after detection
(instances, the counting rule, overlay, and output files) is shared with the
grayscale pipeline. All settings are in `SilverSettings`.

1. **Working size.** Resize the image to a 2400 px long side, so one set of
   pixel settings fits every capture of the 40x field.
2. **Local background.** A 61 px median filter (removes sperm) and a Gaussian
   blur give the background color around every pixel.
3. **Head mask: relative darkness** `1 - pixel / background` of at least 0.35.
   An opening 9 px across strips dark midpieces and tails off heads. A head is a
   blob of 550–1400 px, 30–75 px long and at least 9 px wide; on the Ward images
   heads measure 676–1180 px and debris specks at most about 460.
4. **Tail mask: yellowness.** Silver-stained tails absorb blue more than red and
   green, relative to the background: `(R + G) / 2 - B` of the
   background-relative ratios, with hysteresis from 0.03 to 0.07. The grey
   bubbles in the background are dark but colorless, and the white scratches
   are brighter than the background, so neither enters.
5. **Masses.** Tails, dark pixels, and heads grown by 5 px form connected
   masses. Small holes (up to 1500 px) are filled, because each head's yellow
   color fringe would otherwise leave a ring around it.
6. **Count.** A mass's tails are ceil(ends / 2) of its skeleton (branches of at
   least 60 px), as for grayscale; its heads are the head blobs in it. A mass
   with no head needs a skeleton path of 150 px to count as a tail; a mass with
   a head needs only 60 px of tail, since its tail may leave the frame. A head
   with no tail mass is tail-less. Total sperm = intact + the larger of
   tail-less and head-less.

There is no barely-visible category: silver-stained tails are not faint.

**Validation status.** Not yet checked against expert counts. On the 15 Ward
40x images (B6, Prssly, and Teyorf1, A–E; 146 heads in all) a non-expert
by-eye review of the overlays (2026-11-06) agreed with every head the pipeline
reports and found no missed heads. Tails are less certain: tails entering from
the frame edge count as head-less, as the counting rule says, and the review
found these errors:

- A tail broken by a white bubble counts as a second, head-less tail.
- A head lying beside a stained ring or clump can count as intact rather than
  tail-less (the total is the same).
- Short curls of tan debris longer than about 150 px count as head-less tails.

## Live/dead pipeline (`backend/src/eyespysc/live_dead.py`)

Living sperm are green and dead sperm are red. Most tails are invisible, so **one head is one
sperm** and there are no intact, tail-less or head-less counts. The stains also color round
cells, nuclei and debris, so only spots shaped like a sperm head count. All settings are in
`LiveDeadSettings`.

1. **Spots.** Each color is searched on its own for brightness peaks above the local
   background. Two peaks are two spots if the brightness dips at least 20% between them. A
   spot too large for one head is searched again for heads pressed together (a 7% dip).
2. **Outlines.** Each spot is outlined at half its own peak, so bright and dim heads measure
   the same size. A saturated head that blooms is outlined near full brightness instead.
3. **Head shape.** A head is about 8–12 × 5–8 px (4–6 × 2.5–4 µm) and at least 1.2 times as
   long as wide. Any head that can be told from the black background counts, however dim: the
   lowest peak is 7 of 255 above the local background, and higher where the tissue glows.
   Out-of-focus heads are larger, so a larger dim spot counts if it fades smoothly from its
   middle. A cell is evenly bright.
4. **Not heads.** Specks on a round cell, and dim round droplets on a tail, are left out.
5. **Both colors.** A head seen in both colors counts once, in its stronger color.
   `both_colors` says how many counted heads show both. Some are two overlapping sperm.

**The overlay** rings each counted head, light blue for live and pink for dead. Dim objects are
brightened there so every counted head can be seen. `original.png` is not changed.

**The white box marked "100 µm"** in the bottom right corner is the scale bar. The microscope
software (Leica LAS X) burned it into the image files; EyeSpySC does not add it. It is left out
of the count. It covers about 0.6% of the image, and sperm under it cannot be counted.

**Validation status: none yet.** There are no reference counts. The settings were chosen by
eye on the lab's first batch (148 fields, one image each):

| Sample | Images | Live | Dead | % live |
|---|---|---|---|---|
| CaputS | 20 | 296 | 805 | 26.9 |
| CaputS_cent_bottom | 6 | 20 | 104 | 16.1 |
| CaputS_cent_up | 16 | 139 | 543 | 20.4 |
| CaudaS | 33 | 4,692 | 6,767 | 40.9 |
| CdS_cent | 17 | 2,944 | 4,584 | 39.1 |
| TS | 19 | 670 | 187 | 78.2 |
| TS_cent_bottom | 12 | 860 | 146 | 85.5 |
| TS_cent_up | 23 | 1,677 | 810 | 67.4 |
| Image001 and Image002 | 2 | 163 | 74 | 68.8 |
| **All** | **148** | **11,461** | **14,020** | **45.0** |

These are the program's counts, not checked ones. By eye, cauda, CdS and caput look good.
**Testis is the least reliable:** some dim round cells and granules are still counted, mostly
as live. Tight clumps are undercounted, and some elongated nuclei of dead cells count as dead
sperm.

**Making the reference.** On the Hand count page, choose **Live/dead** and mark about 16
fields, two from each of the 8 samples. Start with testis if time is short. Mark every sperm in
the image, dim ones included, before looking at the program's count for it. Keep both files,
`<name>.csv` and `<name>_points.csv`: the points show which sperm the program missed or added.
Half of the fields are for tuning, and the other half for checking the result.

## Round cells (`backend/src/eyespysc/cell_count.py`)

Every 20x grayscale image also gets a count of **smooth round non-sperm cells**: an even,
dark body with a round outline and a bright halo. Irregular grainy clumps are left out on
purpose for now, and so are round bodies under about 24 px across, which the lab does not
mark as cells. Cells are found on their own and do not change the sperm counts.

1. **Circles.** A circle search on the edges (Hough gradient) finds candidates with a radius
   of 12–42 px. Working on edges keeps a cell whole when a tail lies across it, and keeps
   touching cells apart.
2. **Checks.** A circle is a cell when its middle is dark (at least 4 noise units) and even
   (median high-pass deviation at most 2 noise units), the ring just outside it is bright
   (at least 4) and mostly free of dark pixels, and its edge goes from dark to bright.
   Grainy clumps fail the evenness check.
3. **One per cell.** Of two circles on one cell, the one with the sharper edge is kept.

The overlay outlines each cell in white, a color no sperm type uses.

**Validation status.** A lab member clicked every cell in the 89 CD1 images. The clicks in 24
of them were sorted by eye into round, grainy, and unclear. The thresholds were chosen on
12 images and checked on the other 12, where the counter found 62 round cells against 56
(mean difference 1.2 cells per image). About a third of round cells are still missed, and
some found cells are small round cells that the clicks left out. Weak-halo images (the
2023-2024 sets) have no cell reference, and there the counter misses faint cells. Other
magnifications are not measured (`round_cells` is empty).

Cells barely help the sperm count. Dropping heads inside a found cell removed 2 of 86
extra heads on 7 hand-counted TS images, so the sperm counts are left as they are.

## Setup

Requires Python 3.11+, and for the desktop app Node.js 22 and the Rust
toolchain pinned in `rust-toolchain.toml` (plus the Tauri Linux packages:
`libwebkit2gtk-4.1-dev`, `librsvg2-dev`, `libayatana-appindicator3-dev`). From
this folder:

```bash
make backend-install    # backend/.venv with the eyespysc package and dev tools
make frontend-install   # desktop/node_modules
make desktop-dev        # run the app from source (counts with backend/.venv)
```

The GUI follows the house style (`SOFTWARE_RELEASE_STANDARD.md` section 3).
`desktop/src/houseStyle.css` is copied verbatim from Missus Tom; EyeSpySC's own
rules are in `desktop/src/styles.css`.

`backend/pyproject.toml` pins the exact versions used for the validated counts
(numpy 2.2.6, opencv-python-headless 4.13.0.92, Pillow 12.2.0). Use plain
OpenCV, never contrib.

Test images (`inputsTest/`), outputs (`outputs/`), and validation counts are
lab data. They are git-ignored and never committed.

## Run

From this folder:

```bash
backend/.venv/bin/eyespysc --input inputsTest/EXAMPLE_testis_0007_TRANS.tif \
  --output-root outputs/run --overwrite
```

- `--input` (required) is an image file or a folder, searched recursively.
  Repeat it to count several files or folders together. Subfolders named
  `outputs` are skipped. Output folders mirror the input subfolders, because
  the same file name recurs across sessions. If two inputs would write to the
  same output folder, the command stops before counting.
- `--output-root` (required) is created for the results.
- `--minimal` writes only `original.png` (the input as an unannotated 8-bit
  PNG, for comparison), `overlay.png`, and `candidate_pixels.png` per image,
  plus the root `summary.csv`.
- `--stain silver` counts silver-stained 40x color images with the
  [silver-stain pipeline](#silver-stain-pipeline-backendsrceyespyscsilver_stainpy).
  The default is `--stain grayscale`. The magnification options below apply to
  grayscale only; with the other stains they are refused.
- `--stain livedead` counts live and dead sperm in 20x fluorescence images with the
  [live/dead pipeline](#livedead-pipeline-backendsrceyespysclive_deadpy).
- `--method auto` (default), `traced` or `standard` sets how grayscale images are counted.
  See [tail tracing](#tail-tracing-for-crowded-images-backendsrceyespysctail_tracingpy).
- `--magnification N` defaults to **20**, the lab standard. Leave it alone for
  normal use. Other values scale every length and area by N/20 and switch on
  an experimental relief-contrast mode from 40x up. Neither is validated, and
  both are kept only for experiments.
- `--magnification-from-filename` reads a `_<N>x_` token from file names (for
  example `caput_40x_0019`) and otherwise falls back to `--magnification`. It
  is only useful for test folders that mix in non-20x images.
- 16-bit PNG/TIFF inputs are scaled to 8 bits by dropping the low byte, which
  keeps them in the same brightness range as the 8-bit captures.

Full batch over the test set:

```bash
backend/.venv/bin/eyespysc --input inputsTest --output-root outputs/runFull \
  --minimal --magnification-from-filename --overwrite
```

- `--overwrite` deletes and recreates the output root. Without it, the command
  refuses to touch an existing output folder.
- `eyespysc --version` prints the version. `python -m eyespysc` also works.
- `--json-progress` prints one JSON object per line (`start`, one `image` per
  image with its summary row and output paths, `done`) instead of text. The
  desktop app reads this.
- `--preview-only` counts nothing. It writes an 8-bit `preview.png` (long side
  at most 1600 px) and `thumb.png` (240 px) per image, for the app's slideshow.
  With `--stain silver` and `--stain livedead` they stay in color.

## Outputs

`<output-root>/summary.csv` holds one row per image: `total_sperm`, `intact`,
`tailless`, `headless`, `total_heads`, `total_tails`, `barely_visible`,
`overlap_clusters`, `magnification`, `method` (`traced` or `standard`), `edge_tails`,
`round_cells`, and noise and threshold values. `barely_visible` is empty for traced images
and `edge_tails` is empty for standard ones, because those methods do not measure them.
`round_cells` is empty at magnifications other than 20x. Silver-stain
runs have a `stain` column (`silver`) in place of the method, noise and threshold
values, and `barely_visible` is always 0. Live/dead runs have only `total_sperm`, `live`,
`dead`, `percent_live`, `both_colors`, `magnification` and `stain` (`livedead`).
`percent_live` is empty for an image with no sperm.

`<output-root>/batch_stats.csv` holds one row per count, with its total, mean,
median, minimum, and maximum across the images that measured it. Each image's total sperm is
worked out on its own and then summed, so the batch total can differ from
applying the rule to the batch's tail-less and head-less totals. In the `percent_live` row,
`total` is all live sperm over all sperm in the batch, while `mean` averages the images.

Each image also gets a folder, `<output-root>/<image-stem>/`, containing:

| File | Contents |
|---|---|
| `original.png` | The input as an 8-bit grayscale PNG (color for silver stain), unannotated |
| `overlay.png` | Colored instances, numbered head markers, round cells in white, and the counts with a color key |
| `sperm_mask.png` | Binary union of the accepted sperm masses |
| `instance_labels.png` | 16-bit instance id map (0 = background) |
| `candidate_pixels.png` | Raw ridge ∪ dark-blob mask before shape filtering (debug) |
| `instances.json` | Summary, per-instance geometry and head-candidate diagnostics, and each round cell's center and radius |
| `crops/NNN_<kind>.png` | One padded crop per instance |

## Tests

```bash
./scripts/check.sh   # version consistency, ruff, mypy --strict, pytest,
                     # desktop lint, tests, typecheck, and build
```

CI runs the same script on every push, plus `cargo test` for the desktop shell.

## Packaging and releases

Releases are built only by GitHub Actions from an annotated tag; see
[docs/RELEASING.md](docs/RELEASING.md). The build:

1. installs hash-locked dependencies (`backend/requirements-build.lock`,
   regenerated with `scripts/generate-python-build-lock.sh`);
2. freezes the CLI with PyInstaller (`scripts/build-linux-sidecars.sh`);
3. smoke-tests the binary on a synthetic image (`scripts/smoke-packaged-cli.sh`);
4. builds the Tauri desktop app with the CLI as its sidecar
   (`npm run tauri:release`), producing one `.deb` with `/usr/bin/eyespysc`
   and `/usr/bin/eyespysc-desktop`;
5. checks the package contents and smoke-tests the packaged CLI again, then
   writes the release ZIP (`scripts/create-linux-release-zip.sh`).

Versions are changed only with `./scripts/update-release-version.sh vX.Y.Z`.

The tests use synthetic phase-contrast-like images. They cover:

- a single sperm and two separate sperm;
- crossing tails (one overlap cluster, two heads counted), and a tail crossing a
  sperm (one intact, one head-less);
- debris and round cells (not counted);
- debris in the middle of a tail (not a second head);
- head-less, tail-less, and barely visible sperm, and the total-sperm rule;
- pure noise;
- determinism;
- junction and endpoint helpers, local straightness, and ordered path
  measurement;
- output files, including RGB input, 16-bit input, and minimal mode;
- magnification scaling, file-name parsing, and the 40x preset;
- the command line, end to end (`--version`, batch run, overwrite refusal,
  JSON progress, preview-only, several inputs and output collisions);
- Zhang–Suen thinning even when OpenCV-contrib is present.

Silver stain, round cells, tail tracing and live/dead counting each have their own
synthetic tests.

## Current results on the example image

`EXAMPLE_testis_0007_TRANS.tif` gives **13 sperm**: 12 intact, 1 tail-less, and
1 head-less (13 heads, 13 tails), plus 2 barely visible tails.

## Known limitations

- **Live/dead counts** have not been checked against hand counts, and are least reliable in
  testis samples. See "Live/dead pipeline".
- **Round cells** are a first version. About a third are missed, grainy cells are not
  counted at all, and the counter is unchecked on weak-halo images. See "Round cells".
- **Sperm cut off by the image border** are missed when less than about
  100 px of tail is visible. One head on the bottom edge whose tail runs
  through another sperm is also suppressed by the faint-neck rule.
- **Debris on the far end of a tail** looks like a head-at-terminus. It is
  rejected only when the mass also contains a real head with a darker neck.
- **Head-less tails that cross a headed sperm** are included in that sperm's
  mask. They are not counted, but the mask is larger than one sperm.
- **The thresholds were tuned on a single example image.** The local
  straightness margin is narrow: real tails scored 0.91–0.96 and the worst
  debris scored 0.89. Validate on more images before relying on the counts.
- **Overlap clusters are not yet validated against manual counts.** They pass
  the synthetic tests and look right on busy frames such as
  `20231215 cauda_0020`.
- **Non-20x images are out of scope.** At 40x, sperm look different, not just
  bigger: there is relief contrast, the head is an open, hollow hook, and the
  midpiece is a thick two-edged band. The experimental 40x preset misses most
  heads.
- **Some counted heads are still false.** Before heads were added at midpieces,
  hand labeling the 12 review images found 13 of the 202 counted heads to be false,
  mostly debris or cells of head-like width. Those labels were also used to choose
  the thresholds, and a later review disagreed with four of them, so treat this as
  approximate. Total sperm usually follows total heads, so these errors reach the
  total directly.
- **Heads added at midpieces are inferred and not validated on cauda.** They raise
  the 20x batch total by 15%, and cauda by 21% (1241 to 1498), but no reference
  counts include cauda. By eye, about 4 in 5 of a sample on unseen images had a real
  head beside them. Some land where a tail only runs into debris.
- **The head checks remove some real heads.** On 24 images not used for tuning,
  about 5 of the 25 removed heads looked real, mostly hollow heads where tails
  cross.
- **Some heads are counted twice.** A single sperm lying on a large cell or
  debris can get two heads (`20231002 testis_0008`, `20231215 M3O4_0003`). Asking
  whether a head sits mid-tail does not fix this: it removes more real heads
  (a tail lying across them looks the same) than false ones.
- **Barely visible heads are not detected**, only barely visible tails.
- **Heads lying on another sperm's tail** are recovered only when they are
  lens-shaped and at least 8 px wide.
- **Extremely crowded frames** (for example `20231002 cauda_0035`, with
  hundreds of tangled sperm) are out of scope, and their counts are not
  meaningful. See [Input requirements](#input-requirements).
- **Abnormal sperm lower accuracy.** The head checks assume normal head shapes,
  so unusually thin heads can be missed. Expect lower accuracy on samples known
  to contain abnormal sperm, such as knockout lines, and on images where sperm
  overlap. The app says this on its start screen and on About.
- **Some headless tails may have a curled head** that wasn't recognized (for
  example #5 in `20231215 cauda_0020`). This can make counts slightly low.

## Validation status and open counting rules

**Counting rule, from the supervisor (2026-11-02).**

| Question | Answer |
|---|---|
| Count tails with no head? | Yes |
| Count heads with no tail? | Yes |
| Count faint or out-of-focus sperm? | Yes, every visible instance when counting by hand. For the software, ignore them if it cannot tell |
| Which total? | Intact + the larger of tail-less and head-less |

Still open:

- Are barely visible sperm added to the total? They are reported separately for
  now.
- Is the rule applied to each image or to a whole sample? It is applied to each
  image for now.
- How should sperm cut off by the image border be handled?

**Reference counts.** `outputs/Kyle_review_bundle/count_sheet_supervisor_updated.csv`
(local only) has two totals for the 12 review images, which serve as lower and
upper bounds for testing. `total_count_with_tailless` counts every head, tail,
and intact sperm found, before the total-sperm rule. `total_count` is the lower
figure. The sheet has totals only, so misses and false detections cannot be told
apart. No thresholds have been fitted to these counts; the head checks came from
hand labels of individual heads, with the sheet used only to measure the result.

| Compared with the upper bound (251) | Total | Mean error per image | Correlation | Within ±2 |
|---|---:|---:|---:|---:|
| Intact + tail-less + head-less (like for like) | 261 | 3.17 | 0.93 | 3/12 |
| The same plus barely visible | 281 | 4.00 | 0.90 | 4/12 |
| Heads only (the count before these categories) | 126 | 10.58 | 0.61 | 2/12 |

The figures in this paragraph and the table are for v0.1.0-rc.6 to rc.8; see
"Tuning against hand counts" below for rc.9. Total sperm under the rule comes to 228,
between the batch bounds of 194 and 251, and falls inside the bounds on 4 of the 12 images. It is too high on five
(`caput_0014`, `caput_0026`, `testis_0008`, `M3O4_0003`, `testis_0007`), by 1 to 4,
and too low on three (`caput_0016`, `testis_0003` from 20240819, `caput_0023`).

**Object-by-object review (developer, non-expert, 2026-11-04).** Four review images
(`testis_0003` and `testis_0008` from 20231002, `M3O4_0003`, `testis_0007`) were
checked object by object. Against that review, heads missed fell from 11 to 4 of 46
and extra heads went from 3 to 4 when heads were added at midpieces. These images
chose the midpiece rule, so this is optimistic. The review's totals are 12, 18–20,
9–10, and 14, against 12, 20, 11, and 15 from the software. `M3O4` images are
treated as knockout samples and are not used to choose thresholds.

**Provisional (non-expert) counts** for the same 12 images, made by the project's
developer, are in `validation/provisional_counts_2026-10-28.csv` (the only
lab-data file committed to this repository). They total 182, against 126 for the
head-only count the algorithm used on that date.

**Tuning against hand counts (v0.1.0-rc.9, 2026-12-09).** The developer
counted 30 images by type and position:
- 15 CD1 images with bright halos: 8 caput and 7 TS.
- 15 older weak-halo images: caput, cauda and testis.

Every setting was swept, then tuned on one half and tested on the other. Only the
two line-mask settings above improved both halves. The other settings that scored
well traded caput sperm for fewer false objects on the TS images, and were left
unchanged (`docs/Dev_Diary.md`, 2026-12-09).

With the new line mask:
- **Supervisor's 12 review images:** mean accuracy against the bounds goes from
  88.6% to 89.9%, and the count falls inside the bounds on 6 images instead of 4.
  The rule total is 229.
- **Lab's 7 crowded caput images:** average error goes from 8.2% to 6.8%.
- **Dense cauda frames:** totals rise by about a quarter and come closer to hand
  counts, but many of their heads are still missed.
- **TS testis images:** about as many false objects as real ones, mostly debris.

**Thinning implementation (ZhengTest).** On the same 12 images, OpenCV-contrib's
`cv2.ximgproc.thinning` and the numpy Zhang–Suen used here give the same count:
- 2026-11-04: on 11 images; `M3O4_0003` got one more with contrib.
- v0.1.0-rc.9: on 10 images; `M3O4_0003` and `caput_0016` differ by one head each.

The numpy version stays.
`scripts/zheng-test.sh` repeats the comparison and must be rerun after the
algorithm is re-tuned against the reference counts.

## Next steps

1. **Non-sperm cells.** Smooth round cells are counted (see "Round cells"). Still to do:
   miss fewer of them, decide whether small round bodies count, and count irregular
   grainy cells, which first needs a rule for telling them from debris.
2. **Validation set.** Collect more lab images with manual sperm counts and
   measure count error before further tuning.
3. **Expert counts for the silver-stain images (to do).** The user plans to get
   expert counts (intact, tail-less, head-less) for the 15 Ward 40x images.
   Until then the silver-stain counts rest on a non-expert by-eye review. When
   they arrive, score the pipeline against them before tuning
   `SilverSettings`, and focus on tails: heads already matched the review.
4. **Hand counts for the live/dead images (to do).** The lab will mark live and dead heads
   after trying the first version. Tune `LiveDeadSettings` on half of them and check on the
   other half, starting with testis.
5. **Higher-contrast imaging, if needed.** The lab **can** produce
   higher-contrast images. This project deliberately starts with the current
   low-contrast images because that requires **no change to lab methodology**.
   If count accuracy, especially for faint tails or cell-versus-debris
   separation, proves insufficient, switching to higher-contrast acquisition
   is the fallback. SCP's stain-based masking already works on that kind of
   input.
