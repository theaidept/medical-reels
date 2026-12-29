#!/bin/bash
# Installs the speech-to-text engine and downloads its English model (about 480 MB).
set -euo pipefail
cd "$(dirname "$0")/.."
[ -x .venv/bin/python ] || python3 -m venv .venv
.venv/bin/pip -q install -r server/requirements.txt
out=data/models/small.en
mkdir -p "$out"
for f in config.json tokenizer.json vocabulary.txt model.bin; do
  [ -s "$out/$f" ] && continue
  curl -fSL --retry 3 -o "$out/$f.part" "https://huggingface.co/Systran/faster-whisper-small.en/resolve/main/$f"
  mv "$out/$f.part" "$out/$f"
done
echo "Speech model ready in $out"
