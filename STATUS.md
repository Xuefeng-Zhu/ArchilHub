# Verification record · 2026-12-14

## Live Archil checks

* The supplied proxy reached Archil disks, serverless execution, signed downloads and the sandbox inventory. The [initial probe](docs-archil/hub-probe.md) records the hosted Git configuration gap.
* Created and populated disk repositories for Signal Mini, Diamonds and Mood Meter. Reran the seed script and confirmed it skipped existing content. The CLI listed files and cloned the initial small Signal Mini repository through an Archil bundle.
* The 267,832,558-byte DistilBERT checkpoint forked in 830 ms using a Git ref on the same disk. The source and fork had identical blob IDs. A signed download from the fork matched the upstream SHA-256. Uploading notes to the fork left the source tree and head unchanged. The narrated demo repeated the fork in 786 ms.
* Checked the built frontend entry point, API health, model card, history, nested files, download, pagination and stats. The warm Diamonds page took 582 ms. Searching for Ideal returned 21,551 of 53,940 rows. The maximum price was 18,823.
* Mood Meter served positive and negative results from the committed Python file using Archil serverless execution. The narrated CLI demo reached the serverless fallback. Vite production build passed. Browser interaction was not automated.

## Remaining live checks

* No workspace Git endpoint was provided. The SDK reported `not_configured` and the general API host did not serve Git. Hosted commits, LFS, HTTPS clone/push and hosted disk-branch forks remain unverified. Disk mode uses Git refs and serverless exec. No 2 GB benchmark was run.
* The account repeatedly reported five active sandboxes and six total. The start guard refused the request before creation. No existing sandbox was changed. No live sandbox startup, exposed URL, logs or memory fork timing was obtained. The account must have a free active slot to start and at most four total immediately before duplication. Simulated tests covered both capacity checks, opt-in, ownership, cleanup on failure and removal of a duplicate.

## Reproduce

With the server running, use a second shell from the same project root.

```bash
source devenv.sh
node --test test/spaces.test.js
node scripts/probe.js
NO_PROXY=127.0.0.1 node scripts/verify.js
DEMO_PAUSE=0 bash scripts/demo.sh
```

Verification uses the seeded repos and reserves the name hf-signal-lab for its test fork. It downloads the checkpoint, increments the local download count and adds one experiment note on a fresh fork. When capacity permits, it starts Mood Meter, tests the public URL, conditionally duplicates it and removes the test sandboxes in cleanup. Run it with no existing ArchilHub Space active. The demo creates a separate timestamped fork and checks capacity independently.
