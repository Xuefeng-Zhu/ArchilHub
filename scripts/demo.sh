#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
source devenv.sh
export NODE_NO_WARNINGS=1
ahub() { node bin/ahub.js "$@"; }
narrate() { printf '\n▶ %s\n' "$*"; sleep "${DEMO_PAUSE:-1}"; }
capacity() {
  node --input-type=module -e 'import {sandboxCapacity} from "./src/hub.js";
    sandboxCapacity().then(({total,active})=>console.log(total,active)).catch(()=>process.exitCode=1)'
}
stamp=$(date +%s)
fork="signal-$stamp"
copy="mood-$stamp"
started=0
duplicated=0
cleanup() {
  if (( duplicated )); then ahub space down "$copy"; fi
  if (( started )); then ahub space down mood-meter; fi
}
trap cleanup EXIT
trap 'exit 130' INT TERM

narrate "Signal Mini holds real DistilBERT sentiment weights. Let's inspect the files."
ahub ls signal-mini
narrate "Fork the model on Archil and measure the operation."
ahub fork signal-mini "$fork"
ahub ls "$fork"
narrate "Read the first five rows of the Diamonds CSV from Archil."
ahub dataset head diamonds -n 5
narrate "Check account capacity before launching Mood Meter."
read -r total active < <(capacity)
if (( active >= 5 )); then
  narrate "All sandbox slots are busy. Try the serverless preview at http://127.0.0.1:${PORT:-4500}/repo/hf-mood-meter"
  node --input-type=module -e 'import {previewMoodMeter} from "./src/archil-storage.js";
    import {getRepo} from "./src/hub.js";
    const repo=getRepo("mood-meter");
    if(repo.backend==="disk") previewMoodMeter(repo,"Great acting and amazing music").then(html=>console.log(html.match(/<h2>(.*?)<\/h2>/)[1])).catch(()=>process.exitCode=1)'
  exit 0
fi
ahub space up mood-meter
started=1
read -r total active < <(capacity)
if (( total <= 4 )); then
  narrate "Duplicate the live Space, check the link and release the extra sandbox."
  ahub space dup mood-meter "$copy" --allow-second
  duplicated=1
  ahub space status "$copy"
  ahub space down "$copy"
  duplicated=0
else
  narrate "No room for a second sandbox. Skipping duplication."
fi
ahub space down mood-meter
started=0
