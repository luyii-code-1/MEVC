#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
BACKENDS_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
STAGE_DIR="${SCRIPT_DIR}/.stage"
OUT_DIR="${SCRIPT_DIR}/dist"
OUT_ZIP="${OUT_DIR}/mevc-tencent-scf.zip"

rm -rf "${STAGE_DIR}"
mkdir -p "${STAGE_DIR}" "${OUT_DIR}"
rm -f "${OUT_ZIP}"

# Install production deps in backends/ if missing
if [ ! -d "${BACKENDS_DIR}/node_modules" ]; then
  echo "[MEVC] Installing production dependencies..."
  (cd "${BACKENDS_DIR}" && npm install --omit=dev)
fi

cp "${SCRIPT_DIR}/scf_bootstrap" "${STAGE_DIR}/"
cp "${SCRIPT_DIR}/server.js" "${STAGE_DIR}/"
cp "${SCRIPT_DIR}/index.js" "${STAGE_DIR}/"
cp "${BACKENDS_DIR}/package.json" "${STAGE_DIR}/package.json"
cp -R "${BACKENDS_DIR}/core" "${STAGE_DIR}/core"
cp -R "${BACKENDS_DIR}/node_modules" "${STAGE_DIR}/node_modules"
chmod +x "${STAGE_DIR}/scf_bootstrap"

echo "[MEVC] Packaging Tencent Cloud SCF zip -> ${OUT_ZIP}"
(cd "${STAGE_DIR}" && zip -r -q "${OUT_ZIP}" . -x "*.DS_Store")

rm -rf "${STAGE_DIR}"
ls -lh "${OUT_ZIP}"
echo "[MEVC] Done! Upload dist/mevc-tencent-scf.zip in Tencent Cloud SCF Console (Nodejs 20.19+)."
