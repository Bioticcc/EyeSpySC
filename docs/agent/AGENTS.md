# EyeSpySC agent guide

## GitHub push and releases

- Name every release commit, annotated tag message, and GitHub release title
  `EyeSpySC v<version>: <short title>`, for example
  `EyeSpySC v0.1.0-rc.1: CLI-only release pipeline`. Tags are `v<version>`.
- Do not create a release tag until the exact intended commit has passed CI.
- A failed tag stays tied to its commit. Never reuse, move, or delete it; fix
  the problem and cut the next rc.
- **Every release covers Linux, Mac and Windows** (user, 2026-12-04 and 2026-12-21), unless
  one of them has a problem. `release.yml` builds Linux, Apple Silicon, Intel and Windows, and
  publishes nothing unless all four pass. Leaving a platform out is the user's decision.
- Release readiness means the Debian package, Mac app and Windows installer checks, the packaged smoke
  tests, the build-revision match, and the one-ZIP-per-platform contract all pass.
- Run the release workflow by hand on the commit before tagging it
  (`docs/RELEASING.md`). It builds everything and publishes nothing.
- Agents do not push tags or publish releases unless the user explicitly asks
  for that specific release.
- Change versions only with `./scripts/update-release-version.sh vX.Y.Z`.

Shared workspace rules (no GitHub attribution, lab-data handling, release
standard) are in `/home/kyle/Desktop/Adam/CLAUDE.md`. Read it if your tool did
not load it automatically.

## What this is

EyeSpySC counts sperm in low-contrast grayscale **20x phase-contrast** images.
It uses deterministic image processing only, with no model training. It came
out of the SCP project as `ColorMask-SpermCount-CellCount` and moved here on
2026-10-30. `README.md` documents the pipeline, outputs, limitations, and
validation status. Read it before changing behavior.

- Repo: `github.com/Bioticcc/EyeSpySC` (**public**: check `git ls-files` for data
  before pushing). License: MIT, Yan Lab.
- `backend/src/eyespysc/sperm_count.py`: the whole pipeline and the
  `eyespysc` CLI (`main`).
- `backend/src/eyespysc/scp_helpers.py`: 4 functions copied unchanged from SCP
  (the header records the source commit). Do not edit them without recording
  the change. mypy strict is relaxed for this module only, to keep it verbatim.
- `backend/src/eyespysc/cell_count.py`: smooth round non-sperm cells (`round_cells`), found
  apart from sperm and drawn in white. It must not change any sperm count.
- `backend/src/eyespysc/live_dead.py`: live (green) and dead (red) heads in 20x fluorescence
  images, `--stain livedead`. One head is one sperm. Apart from the other pipelines.
- `backend/src/eyespysc/tail_tracing.py`: for crowded images with bright halos. `--method auto`
  (default in the CLI and the app) traces, then uses the standard method if tracing finds
  fewer than `AUTO_MIN_HEADS`. The standard method must not change when tracing does.
- `desktop/src/HandCountPage.tsx` and `handCount.ts`: click-to-count page. It re-reads the
  user's CSV before every save and must keep all other columns and rows. Left click marks an
  intact sperm, Shift+click a loose head, Ctrl+click (Option on a Mac) a tail with no head
  (`hand_intact`, `hand_tailless`, `hand_headless`); `hand_count` is the total by the lab's
  rule. In live/dead mode left click is live and Shift+click dead. Right click marks other cells (`hand_cells`). Points of type `sperm` are from before
  the types and stay untyped. An empty count means not counted, 0 means none. The points are meant as training and test data for later
  algorithms, so never lose or reinterpret them, and keep older files readable.
- `backend/tests/test_sperm_count.py`: synthetic-image tests (no lab data).
- `desktop/`: the Tauri 2 + React GUI. It runs the `eyespysc` CLI once per
  job with `--json-progress` (and `--preview-only` for the slideshow) and
  never counts by itself. `src-tauri/src/lib.rs` holds the native commands;
  `src/App.tsx` the one workspace screen. `src/houseStyle.css` is a verbatim
  copy from Missus Tom; edit `src/styles.css` instead.
- `desktop/src-tauri/src/windows_job.rs`: on Windows, stops both processes of the packaged CLI
  when a run ends or the app closes. Path helpers for Windows are in `desktop/src/stats.ts`.
- `scripts/check-windows-app.mjs`: the release workflow uses it to try out the installed
  Windows app. Its `dialogAnswer` part stands in for the file dialogs.
- `scripts/check.sh`: the single quality gate, run locally and by CI. Works in Git Bash.

## Setup and checks

```bash
make backend-install    # backend/.venv, Python 3.11
make frontend-install   # desktop/node_modules
./scripts/check.sh
make desktop-dev        # run the GUI from source
```

Regression baseline (since rc.9): the full test-image batch below must give a `summary.csv`
with the same counts as `outputs/runFull_2026-12-09/summary.csv` unless the change is meant
to alter counts. That run covers every image in `inputsTest/`: the 100 older images and
`CD1_TS_CPS_20261202/`, all with the standard method. `outputs/runFull_2026-11-04/` was the
baseline up to rc.8 (100 images). The default `--method auto` must give the same counts on
the 100 older images, all "standard", and all "traced" on `CD1_TS_CPS_20261202/`. Ignore
macOS `._*` files when listing images by hand; they are not images. The baseline leaves out
`inputsTest/phlorescent/` (live/dead images, added 2026-12-11), so the command below needs one
`--input` per other folder. To save time, run the images as parallel shards.

```bash
backend/.venv/bin/eyespysc --input inputsTest --output-root <scratch dir> \
  --minimal --magnification-from-filename --method standard
```

## Invariants

- Image names in JSON events and hand-count files always use `/`, also on Windows, so the files
  move between computers. Files the CLI writes are UTF-8 on every system. Use `write_png`, not
  `cv2.imwrite`, which cannot open every Windows path.
- **Pinned dependencies** (`backend/pyproject.toml`): numpy 2.2.6,
  opencv-python-headless 4.13.0.92, Pillow 12.2.0. Use **plain** OpenCV, never
  contrib. SCP's `skeletonize_binary` would switch to `cv2.ximgproc.thinning`
  under contrib, so the pipeline calls `zhang_suen_thinning` directly through
  `skeletonize()`. A test enforces this.
- Every pixel setting is tuned for 20x. Other magnifications are experimental.
- `--overwrite` deletes the output root. Use scratch or `outputs/` paths only.
- **Tauri versions must match.** `@tauri-apps/api`, `@tauri-apps/cli` and
  `@tauri-apps/plugin-dialog` stay on the same major.minor as the pinned
  `tauri` and `tauri-plugin-dialog` crates (a test enforces it). rc.3 broke on
  a mismatch; see `docs/Dev_Diary.md`.
- The GUI never passes `--overwrite`: every run writes a new time-stamped
  folder. The installed commands are `/usr/bin/eyespysc` (CLI, unchanged
  since rc.1) and `/usr/bin/eyespysc-desktop` (GUI).

## Data

`inputsTest/`, `outputs/`, and `validation/` are lab data and are git-ignored.
They stay local. Never commit images, CSVs, or ZIPs, and never modify the
input images.

- **One exception, approved by the user on 2026-10-30:**
  `validation/provisional_counts_2026-10-28.csv` (the user's own non-expert
  counts for the 12 review images) is committed. Commit expert counts only
  if the user approves that too.
- **No testing environment.** The user decided EyeSpySC skips the standard's
  `EyeSpySC_Testing-Environment/` (section 11 and Appendix A). Lab data stays
  in this folder, git-ignored.

## Status (2026-12-21, newest first)

- **v0.1.0-rc.11** adds the Windows version (2026-12-21): an unsigned, per-user NSIS
  `setup.exe`. No count changed. GitHub's Windows machine builds, installs and uses it on
  synthetic images. No person has used it yet, and its counts on real images have not been
  compared with Linux. The user tests the install, and the lab tests it on a Windows 11 PC
  that is not on the university network, with `outputs/windows_check_2026-12-21/checklist.md`.
- **v0.1.0-rc.10** adds the round cell counter and live/dead counting. Published 2026-12-21
  for Linux and both Macs. The downloaded Linux program gave the same counts as the source on 4
  live/dead images. No person has opened this version on a Mac yet.
- **Waiting on the lab:** live/dead hand marks, made with rc.10. How to make them and how they
  will be used is in README, "Live/dead pipeline".
- **Live/dead counting (no reference counts yet).** `live_dead.py` and the Live/dead page.
  Images: `inputsTest/phlorescent/LIVEDEAD_MRT_TS_CPS_CDS_20261211/`, 148 fields. The user's
  decisions (2026-12-21): count any head that can be told from the black background, however
  dim; a head in both colors takes the stronger one; the lab makes hand marks after trying the
  release that has this. Do not tune further before those marks arrive.
  - Files: `<name>.tif` is the merged image and the only one read; `_ch00` is red, `_ch01`
    green. The "100 µm" box is Leica's scale bar, and `annotation_mask` leaves it out.
  - Weak spot: testis, where dim cells and granules still count as live. Plan and prototype:
    `outputs/livedead_plan_2026-12-21/`. Baseline: `outputs/livedead_run_2026-12-21/`.
  - The Hand count page marks live and dead (`hand_live`, `hand_dead`; point types `live`,
    `dead`), chosen at the top of the page. An image uses one scheme, never both. New files
    get those columns only with the first such mark.
- **Round cell counter (from rc.10).** `cell_count.py` counts smooth round
  cells only; the user chose to leave grainy clumps out for now (2026-12-09). Reference: a lab
  member's clicks on all 89 CD1 images,
  `inputsTest/CD1_TS_CPS_20261202/cells_*_2026-12-09.csv` and `_points.csv` (renamed from
  `inputsTest/hand_counts*.csv`). The clicks cover all cell types; the round subset for 24
  images is `outputs/cells_2026-12-09/round_reference.csv`. Holdout: 62 found against 56
  round, about a third missed. Sperm counts and the regression baseline are unchanged. Cells
  do not help the sperm count (tested; see `docs/Dev_Diary.md`).
  - Open with the user: do small round bodies (under ~24 px across) count as cells, and should
    `round_cells` be shown for weak-halo images, where it misses faint cells?
- **v0.1.0-rc.9** adds typed clicks to the Hand count page (Shift+click loose head,
  Ctrl+click or Option+click tail with no head). It also tightens the line mask: `ridge_low_k`
  2.1 → 3.36 and `ridge_close_px` 5 → 3.
  - The change comes from a tuning study on 30 hand-counted images
    (`outputs/tuning_2026-12-07/REPORT.md`) and its CLI trial
    (`outputs/ridge_trial_2026-12-09/RESULTS.md`).
  - Results: the 7 lab caput images go from 8.2% to 6.8% error, the supervisor sheet from
    88.6% to 89.9%, and the old cauda totals rise 23%.
  - The study's tracing-only settings were **not** adopted: each one trades caput sperm for
    fewer TS false objects.
- **Hand-count set** `outputs/hand_count_set_2026-12-07/` (30 images, typed points, tune and
  holdout halves). The developer counts 8–17% more than the supervisor and the lab on the
  calibration images.
- **Next:** TS false objects (debris and round cells, about as many as real objects), then
  heads missed in dense cauda.

- **The supervisor-side test of rc.5 is in.** It failed on crowded images (43.5% average
  error on 7 hand-counted caput images of `inputsTest/CD1_TS_CPS_20261202/`). All images
  will be 20x; the user skips any that are not.
- **v0.1.0-rc.6** adds the Hand count page, the silver-stain pipeline, tail tracing and the
  first Mac builds. It also has the head and midpiece changes from `c0d3f30`, so its
  standard counts differ from rc.5.
- **v0.1.0-rc.8** adds non-sperm cells to the Hand count page (right click). The user wants
  them to build and check an automatic cell counter. The final version should count every
  sperm and every other cell in an image. No cell algorithm has been started.
- **v0.1.0-rc.7** makes tail tracing the automatic default, as the user meant for rc.6, with
  an Automatic / On / Off setting, a tooltip, and Count again on the Grayscale page.
- **Tail tracing** had 8.2% average error on
  those 7 images (6.8% from rc.9). Testis images are unchecked and look unreliable. Results for both versions:
  `outputs/Sing_outputs/` (`statistics.txt`, `sperm_count_updated.csv`). "rc-6" there
  means `--method traced`, which the app only uses from rc.7 on.
- **Hand count page.** The CSV logic is tested. The page has not been clicked through in a
  running app, and no person has used the Mac version yet.
- **Next:** hand counts for TS images, scored by position against `_points.csv`; then testis
  heads (debris). `outputs/tester_overlap_2026-12-04/` has the prototype scripts.

## Status (2026-11-04)

- **Waiting on the supervisor, expected Friday 2026-11-06.** They are testing
  **rc.5** and answering the open questions below, so their feedback describes rc.5,
  not `main`. The user wants that reply before continuing: do not re-tune thresholds
  or cut an rc until then unless the user asks.
- **Code state.** Latest release: `v0.1.0-rc.5` (`46c836f`). `main` is ahead of it at
  `c0d3f30` (CI passed, no tag): head width and waist checks, heads added at
  midpieces, and the abnormal-sample note in the GUI. An rc.5 install has none of
  these. The user chose not to cut an rc yet. See `docs/Dev_Diary.md`, 2026-11-02
  and 2026-11-04, and README "Validation status".
- **Results at `c0d3f30`.** Baseline `outputs/runFull_2026-11-04/`. Rule total against
  the sheet's bounds: 228 (bounds 194–251), inside on 4 of 12 images, mean accuracy
  88.6% (89.1% before the midpiece rule). Against the user's object-by-object review
  of images 01, 04, 05, 06: heads missed 11 to 4 of 46, extra heads 3 to 4. That
  review is in `outputs/Kyle_review_bundle/object_review_2026-11-04.csv`, numbered
  as in the overlays of `outputs/runFull_2026-11-02b/`. It is non-expert and shaped
  the rule. `outputs/Kyle_review_bundle/score_against_references.py` prints the
  comparison.
- **Target (user, 2026-11-04).** About 90% accuracy, not exact counts. Exactly what
  90% measures is still undecided. The suggestion is at least 90% of images within
  10% of an expert count (7 of 12 today).
- **Open with the supervisor.**
  1. Intact, tail-less, and head-less counts for `testis_0003`, `testis_0008`
     (20231002), `M3O4_0003`, `testis_0007` (20231215), where both columns match, and
     whether debris made anything too hard to judge.
  2. Marks on copies of `M3O4_0003` and `testis_0007` showing what was counted.
  3. Were abnormal-looking sperm in `M3O4_0003` left out?
  4. Did the counts include very faint sperm, and do those join the total? The
     rule is also still open: per image or per sample?
- **Open with the user.** Three cauda overlays in `outputs/runFull_2026-11-04/`
  (`cauda_0024`, `cauda_0034`, `cauda_0023`), because the midpiece rule raises cauda
  21% with no reference counts. Also: move the legend off the image? It hides objects
  in the top-left corner.
- **Next work, once the replies arrive.**
  1. Act on the cauda check: keep, narrow, or remove the midpiece rule.
  2. Link faint tails to nearby heads, so a faint-tailed sperm counts as intact and
     the rest as head-less. All barely visible objects are tails today.
  3. Try the user's hook check on loose heads. 3 of the 9 they reviewed were debris.
  4. Debris on a tail still counts as a head (for example head 5 on 04 #2). Removing
     heads mid-tail has failed twice, because real heads with a tail across them
     look the same. Do not retry that without a new signal.
  5. Check the GUI by eye. Its recent changes have never been seen on screen.
- **Possible feature: update button (not started, the user deferred it on
  2026-11-04; do not start it unless they bring it back).** The plan is
  `tauri-plugin-updater`, started only by the user, never automatic. It needs a signing
  key, raw `.deb`, `.sig`, and `latest.json` release assets (changes the single-ZIP
  contract in the release standard), an endpoint that also serves prereleases
  (GitHub's `releases/latest` skips them), and About no longer saying "no network
  access".
- **Counting rule (supervisor, 2026-11-02).** Four categories: intact,
  tail-less, head-less, barely visible. Total sperm = intact + the larger of
  tail-less and head-less, per image. Barely visible tails are reported
  separately. See README "Validation status and open counting rules".
- **Reference counts:** `outputs/Kyle_review_bundle/count_sheet_supervisor_updated.csv`
  (git-ignored). `total_count_with_tailless` counts every head, tail, and intact
  sperm found, before the rule, so compare it with intact + tail-less + head-less.
  With `total_count` it gives lower and upper bounds for testing. Use this sheet
  for tuning, not the provisional (non-expert) counts. Thresholds have not been
  tuned against it yet, and these 12 images should not be the only check: tuning
  needs a held-out set that includes cauda.
- **Rerun the ZhengTest after re-tuning.** After any further algorithm change, run
  `scripts/zheng-test.sh` again (numpy Zhang–Suen vs OpenCV-contrib thinning on the
  12 review images). On 2026-11-04 counts matched on 11 images, `M3O4_0003` gave one
  more with contrib, and heads moved on two images; we kept the numpy version.
  See `docs/Dev_Diary.md`.
- **Release prep.** Following
  `/home/kyle/Desktop/Adam/SOFTWARE_RELEASE_STANDARD.md`, **Appendix A**.
  CLI-only releases `v0.1.0-rc.1` and `rc.2` are published by CI. `rc.2`
  passed the clean-machine install check on a fresh Ubuntu VM and WSL2
  Ubuntu (2026-10-30). `v0.1.0-rc.3` adds the GUI, `rc.4` fixes image loading, and
  `rc.5` adds the four categories. The user decided (2026-10-30) that the GUI ships
  within 0.1.0, and that 0.1.0 is published after they test the GUI by hand.
- **GUI: implemented in rc.3, designed with the user.** User requirements
  (2026-10-30):
  1. Missus Tom house style (standard section 3) with the logo in the sidebar
     and on About (principle 7).
  2. **Minimal clutter.** The user gives one image or a folder, and the app
     reports the sperm count and statistics. That is the whole job.
  3. **20x is fixed.** Show "20x objective" as read-only text. There is no
     magnification control.
  4. **Results are shown in the app and also saved to files** (the CLI's
     outputs). One workspace screen does the whole job:
     - Choosing an image or a folder opens the originals as a slideshow
       (prev/next, arrow keys, thumbnails).
     - Count sperm switches each image to its overlay as it finishes.
     - A side panel then shows the stats for the current image and for the
       whole batch (total, mean per image, ...).

     More stats will be added later.
  5. Non-sperm cell counting comes later, after the sperm counts are good.

  Approved mock-up: https://claude.ai/artifact/7iQUUDxCBjqDtFWzQ81bnD. Ask
  before adding screens or controls beyond these. Missus Tom
  (`/home/kyle/Desktop/Adam/MissusTom/`) is the reference implementation.

## Reference code (read-only)

The SCP research project is at
`/home/kyle/Desktop/Adam/Sperm_Morphology_Recognition/Algorithmic_Pixel_Mask_For_Tails/`
(`algorithmic_tail_mask.py` and the overlap-resolution modules). Read it for
algorithm ideas, but never modify it from EyeSpySC work, and never import from
it: copy code in with provenance instead.
