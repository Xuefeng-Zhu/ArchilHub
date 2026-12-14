#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
source devenv.sh
export NODE_NO_WARNINGS=1
ahub() { node bin/ahub.js "$@"; }
narrate() { printf '\n▶ %s\n' "$*"; sleep "${DEMO_PAUSE:-1}"; }
space_info() {
  node --input-type=module -e 'import { sandboxCapacity, spaceStatus } from "./src/hub.js";
    const {active, cap, owned, maxSpaces} = await sandboxCapacity();
    const {status} = await spaceStatus("mood-meter");
    console.log(status, active < cap && owned < maxSpaces ? "room" : "full");'
}
stamp=$(date +%s)
fork="signal-$stamp"
copy="mood-$stamp"
duplicated=0
cleanup() {
  if (( duplicated )); then ahub space down "$copy"; fi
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
read -r status available < <(space_info)
if [[ $status == running ]]; then
  ahub space status mood-meter
elif [[ $status != stopped || $available == full ]]; then
  narrate "Cannot launch a fresh Space. Try the serverless preview at http://127.0.0.1:${PORT:-4500}/repo/hf-mood-meter"
  node --input-type=module -e 'import {previewMoodMeter} from "./src/archil-storage.js";
    import {getRepo} from "./src/hub.js";
    const repo=getRepo("mood-meter");
    if(repo.backend==="disk") previewMoodMeter(repo,"Great acting and amazing music").then(html=>console.log(html.match(/<h2>(.*?)<\/h2>/)[1])).catch(()=>process.exitCode=1)'
  exit 0
else
  ahub space up mood-meter
  read -r status available < <(space_info)
fi
if [[ $available == room ]]; then
  narrate "Duplicate the live Space, check the link and release the extra sandbox."
  ahub space dup mood-meter "$copy"
  duplicated=1
  ahub space status "$copy"
  ahub space down "$copy"
  duplicated=0
else
  narrate "No room for a second sandbox. Skipping duplication."
fi
narrate "Mood Meter remains available at the original URL."
