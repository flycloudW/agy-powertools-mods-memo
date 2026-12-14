#!/bin/sh
set -eu

PLUGIN_ID="agy-powertools-mods-memo"
PLUGIN_DIR="${HOME}/.gemini/config/plugins/${PLUGIN_ID}"
DATA_DIR="${HOME}/.gemini/antigravity/plugin_data/${PLUGIN_ID}"
REMOVE_DATA=0

for arg in "$@"; do
  if [ "${arg}" = "--remove-data" ]; then
    REMOVE_DATA=1
  fi
done

if [ -d "${PLUGIN_DIR}" ]; then
  rm -rf "${PLUGIN_DIR}"
  echo "[ptmod-memo] Removed plugin directory: ${PLUGIN_DIR}"
else
  echo "[ptmod-memo] Plugin directory not found: ${PLUGIN_DIR}"
fi

if [ "${REMOVE_DATA}" -eq 1 ]; then
  if [ -d "${DATA_DIR}" ]; then
    rm -rf "${DATA_DIR}"
    echo "[ptmod-memo] Removed plugin data directory: ${DATA_DIR}"
  fi
else
  echo "[ptmod-memo] Preserved user data at: ${DATA_DIR} (pass --remove-data to delete it)"
fi
