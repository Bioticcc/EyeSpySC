#!/usr/bin/env bash
set -euo pipefail

# Run on the Mac that built the DMG. Makes the one ZIP users download for that kind of Mac.
if [[ $# -ne 4 ]]; then
  echo "Usage: $0 VERSION TARGET APP.dmg OUTPUT_DIRECTORY" >&2
  exit 2
fi
release_version="$1"
target="$2"
dmg_source="$3"
output_directory="$4"

if [[ ! "${release_version}" =~ ^[0-9][0-9A-Za-z.+-]*$ ]]; then
  echo "Release version is not valid: ${release_version}" >&2
  exit 2
fi
case "${target}" in
  aarch64-apple-darwin)
    mac_kind="Apple-Silicon"
    mac_text="Apple Silicon (M1 or newer)"
    ;;
  x86_64-apple-darwin)
    mac_kind="Intel"
    mac_text="Intel"
    ;;
  *)
    echo "Unsupported target: ${target}" >&2
    exit 2
    ;;
esac
if [[ ! -f "${dmg_source}" ]]; then
  echo "Disk image does not exist: ${dmg_source}" >&2
  exit 2
fi

mkdir -p "${output_directory}"
output_directory="$(cd "${output_directory}" && pwd -P)"
zip_path="${output_directory}/EyeSpySC_ver${release_version}_macOS_${mac_kind}.zip"
if [[ -e "${zip_path}" ]]; then
  echo "Release ZIP already exists: ${zip_path}" >&2
  exit 2
fi

staging_directory="$(mktemp -d)"
trap 'rm -rf "${staging_directory}"' EXIT
dmg_name="eyespysc_${release_version}_macos_${mac_kind}.dmg"
install -m 0644 "${dmg_source}" "${staging_directory}/${dmg_name}"
cd "${staging_directory}"
shasum -a 256 "${dmg_name}" >SHA256SUMS
cat >installation.md <<EOF
# Install EyeSpySC on a Mac

This download is for Macs with an **${mac_text}** processor and macOS 14 or
newer. To check yours, open the Apple menu and choose **About This Mac**. If
the processor does not match, download the other Mac ZIP from the same page.

1. Double-click \`${dmg_name}\`, then drag **EyeSpySC** onto **Applications**.

2. Open EyeSpySC from Applications. The first time, macOS says it could not
   check the app, because the app is not registered with Apple. Choose
   **Done**, not "Move to Trash".

3. Open **System Settings**, then **Privacy & Security**. Scroll down to the
   message about EyeSpySC and choose **Open Anyway**. You only do this once
   per version.

4. If macOS asks whether EyeSpySC may use a folder, such as Documents or
   Downloads, choose **Allow**. The app needs it to read your images and save
   your counts.

**Hand count** lets you mark what you see: left-click each sperm, and right-click
each cell that is not a sperm (on a trackpad, click with two fingers, or hold
Control and click). The totals are saved to a CSV file.
**Grayscale**, **Silver stain** and **Live/dead** count automatically. Results from
those are saved in the \`EyeSpySC results\` folder in your home folder.

Automatic settings are tuned for 20x grayscale phase-contrast images. 40x
silver-stained images and 20x live/dead fluorescence images have their own pages. Those counts are provisional until
validated against expert counts.

## Optional

Check the download in Terminal, from the folder this file is in. It should
print \`${dmg_name}: OK\`:

\`\`\`bash
shasum -a 256 --check SHA256SUMS
\`\`\`

Count from Terminal (add \`--help\` for all options):

\`\`\`bash
/Applications/EyeSpySC.app/Contents/MacOS/eyespysc --input /path/to/images --output-root /path/to/results
\`\`\`

To uninstall, move EyeSpySC from Applications to the Trash.
EOF
zip -q "${zip_path}" "${dmg_name}" SHA256SUMS installation.md
echo "${zip_path}"
