# Releasing EyeSpySC

Human runbook. Follows `/home/kyle/Desktop/Adam/SOFTWARE_RELEASE_STANDARD.md`
section 9. Releases are built only by GitHub Actions
(`.github/workflows/release.yml`) from an annotated tag on a commit that
already passed CI. Never upload a locally built package.

```bash
# 0. Access
git remote -v && gh auth status && ssh -T git@github.com

# 1. Test
./scripts/check.sh
# Regression: counts must equal outputs/runFull_2026-12-09/summary.csv unless meant to change
# Leave out inputsTest/phlorescent (live/dead images): it is not in the baseline
backend/.venv/bin/eyespysc --input <each other folder in inputsTest> --output-root <scratch dir> \
  --minimal --magnification-from-filename --method standard

# Optional local packaging dry run (needs backend[packaging], Node 22, Rust 1.98)
scripts/build-linux-sidecars.sh
scripts/smoke-packaged-cli.sh backend/dist/sidecars/eyespysc-cli-x86_64-unknown-linux-gnu \
  "$(git rev-parse HEAD)"
(cd desktop && npm run tauri:release)   # deb under desktop/src-tauri/target/.../bundle/deb
# Manual GUI check: choose a folder, browse, Count sperm, browse overlays

# 2. Pick the version
git fetch origin --tags
git tag --list 'v*' --sort=-v:refname | head
./scripts/update-release-version.sh v0.1.0-rc.1

# 3. Commit and push. Stage files explicitly; review before committing
git status --short
git add <files>
git diff --cached --check
git commit -m "EyeSpySC v0.1.0-rc.1: <short title>"
git push origin main
gh run list --branch main --limit 3      # wait for CI on this exact commit

# Build and check Linux, both Macs and Windows on GitHub without publishing. Mac and Windows
# builds cannot be tried locally, and a failed tag cannot be reused, so do this before tagging.
gh workflow run release.yml --ref main

# 4. Tag the exact commit CI approved
git tag -a v0.1.0-rc.1 <commit-sha> -m "EyeSpySC v0.1.0-rc.1: <short title>"
git push origin v0.1.0-rc.1
gh run watch                             # release workflow
gh release view v0.1.0-rc.1
```

Every release has one ZIP per platform, and is published only if all of them build:

- `EyeSpySC_ver<version>_Linux-x86_64_Ubuntu-Debian.zip` (a `.deb`)
- `EyeSpySC_ver<version>_macOS_Apple-Silicon.zip` (a `.dmg`)
- `EyeSpySC_ver<version>_macOS_Intel.zip` (a `.dmg`)
- `EyeSpySC_ver<version>_Windows-x86_64.zip` (a `-setup.exe`)

Each also holds `SHA256SUMS` and `installation.md`. The Mac app is signed ad hoc, not
notarized, so users approve it once in System Settings. The Windows installer is not signed, so
users choose **More info > Run anyway** once. Versions containing `-` are published as prereleases.

The Windows installer is NSIS, not MSI, because MSI does not accept versions like
`0.1.0-rc.11`. It installs per user. It carries Microsoft's small WebView2 installer
(`embedBootstrapper`, about 2 MB) for computers that lack WebView2. Windows 11 always has it,
so the full 127 MB offline copy is not worth the download.

The Windows job also installs the app and uses it on synthetic images
(`scripts/check-windows-app.mjs`). Its screenshots are the `windows-app-screenshots` artifact of
the run. It does not check real images, the Windows file dialogs, or the unsigned-app warnings.

| Situation | Tag |
|---|---|
| Not yet verified by a clean-machine install | `vX.Y.Z-rc.N` |
| An rc passed the clean-machine check (standard section 10) | `vX.Y.Z`, same code |
| A bug found after a stable release | `vX.Y.(Z+1)` |

A failed tag stays bound to its commit. Never delete, move, or reuse it; fix
the problem and cut the next rc.

**A Mac build shows "cancelled" and has no steps.** GitHub had no free machine of that kind and
gave up after 15 minutes (rc.10, Apple Silicon). Nothing is wrong with the code. Run only that
build again, on the same commit or tag: `gh run rerun <run id> --failed`.

**`git push` says "Permission denied (publickey)".** The SSH key is not loaded:
`ssh-add ~/.ssh/id_ed25519`.
