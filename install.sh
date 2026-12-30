#!/bin/sh
set -eu

PLUGIN_ID="agy-powertools-mods-memo"
SOURCE_ROOT=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
TARGET_DIR="${HOME}/.gemini/config/plugins/${PLUGIN_ID}"

mkdir -p "${TARGET_DIR}"

for rel in plugin.json LICENSE README.md assets bin lib sidecars skills; do
  src="${SOURCE_ROOT}/${rel}"
  dst="${TARGET_DIR}/${rel}"
  if [ ! -e "${src}" ]; then
    echo "[ptmod-memo] Missing required plugin asset: ${rel}" >&2
    exit 1
  fi
  rm -rf "${dst}"
  cp -R "${src}" "${dst}"
done

if [ -f "${TARGET_DIR}/bin/memo.mjs" ]; then
  chmod +x "${TARGET_DIR}/bin/memo.mjs"
fi

echo "[ptmod-memo] Installed to ${TARGET_DIR}"
echo "[ptmod-memo] Personal data stays isolated at ${HOME}/.gemini/antigravity/plugin_data/${PLUGIN_ID}/memo.json"
echo "[ptmod-memo] Requires Antigravity running with --remote-debugging-port=0 (shared with Agy Powertools)."
