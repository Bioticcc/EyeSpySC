#!/usr/bin/env bash
set -euo pipefail

# Makes the one ZIP Windows users download. CI runs it in Git Bash, which has no zip command,
# so Python writes the ZIP.
if [[ $# -ne 3 ]]; then
  echo "Usage: $0 VERSION SETUP.exe OUTPUT_DIRECTORY" >&2
  exit 2
fi
release_version="$1"
setup_source="$2"
output_directory="$3"

if [[ ! "${release_version}" =~ ^[0-9][0-9A-Za-z.+-]*$ ]]; then
  echo "Release version is not valid: ${release_version}" >&2
  exit 2
fi
if [[ ! -f "${setup_source}" ]]; then
  echo "Installer does not exist: ${setup_source}" >&2
  exit 2
fi

mkdir -p "${output_directory}"
output_directory="$(cd "${output_directory}" && pwd -P)"
zip_path="${output_directory}/EyeSpySC_ver${release_version}_Windows-x86_64.zip"
if [[ -e "${zip_path}" ]]; then
  echo "Release ZIP already exists: ${zip_path}" >&2
  exit 2
fi

staging_directory="$(mktemp -d)"
trap 'rm -rf "${staging_directory}"' EXIT
setup_name="eyespysc_${release_version}_windows-x86_64-setup.exe"
cp "${setup_source}" "${staging_directory}/${setup_name}"
cd "${staging_directory}"
sha256sum --text "${setup_name}" >SHA256SUMS
cat >installation.md <<EOF
# Install EyeSpySC on Windows

This download is for **Windows 10 or 11** on a normal Intel or AMD computer
(x86_64). You do not need to be an administrator, and you do not need Python.

1. Right-click the ZIP and choose **Extract All**. Open the new folder and
   double-click \`${setup_name}\`.

2. Windows probably shows **Windows protected your PC**, because the app is not
   signed with a paid certificate. Choose **More info**, then **Run anyway**.
   You only do this once per version.

   If there is no **Run anyway**, that computer blocks unsigned apps. See
   "If Windows blocks it" below.

3. Follow the installer, then open **EyeSpySC** from the Start menu. If the
   computer lacks Microsoft's WebView2, which Windows 11 always has, the
   installer adds it. Only that needs the internet.

**Grayscale**, **Silver stain** and **Live/dead** count automatically: choose a
folder or images, look through them, then press **Count sperm**. Results are
saved in the \`EyeSpySC results\` folder in your user folder, for example
\`C:\\Users\\you\\EyeSpySC results\`.

**Hand count** lets you mark what you see: left-click each sperm, and
right-click each cell that is not a sperm. The totals are saved to a CSV file.
**Close that CSV in Excel while you count**: Excel does not let other programs
change a file it has open. If you forget, EyeSpySC says so and keeps your
marks. Close the file in Excel, then press **Save**.

Automatic settings are tuned for 20x grayscale phase-contrast images. 40x
silver-stained images and 20x live/dead fluorescence images have their own
pages. Those counts are provisional until validated against expert counts.

## If Windows blocks it

- **Smart App Control** (some Windows 11 computers) blocks unsigned apps and
  offers no way around it for one app. See whether it is on under
  **Windows Security > App & browser control > Smart App Control settings**.
- **A computer managed by a university or company** can block unsigned apps too.

Ask whoever looks after the computer before you change its security settings.
Another computer, or the Linux version inside WSL2, also works.

## Optional

Check the download in PowerShell, from the folder this file is in. The long
code should match the one in \`SHA256SUMS\` (capital letters do not matter):

\`\`\`powershell
Get-FileHash .\\${setup_name}
\`\`\`

Count from PowerShell (use \`--help\` for all options):

\`\`\`powershell
& "\$env:LOCALAPPDATA\\EyeSpySC\\eyespysc.exe" --input C:\\path\\to\\images --output-root C:\\path\\to\\results
\`\`\`

To uninstall, open **Settings > Apps > Installed apps**, find EyeSpySC and
choose **Uninstall**. Your images, results and hand counts stay.
EOF
python3 - "${setup_name}" SHA256SUMS installation.md <<'PY'
import sys
import zipfile

with zipfile.ZipFile("release.zip", "w", zipfile.ZIP_DEFLATED) as archive:
    for name in sys.argv[1:]:
        archive.write(name)
PY
mv release.zip "${zip_path}"
echo "${zip_path}"
