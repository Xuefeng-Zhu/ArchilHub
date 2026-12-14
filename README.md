# ArchilHub

Browse and fork models, explore datasets, and run small web apps on Archil. The seeded hub includes a [DistilBERT sentiment checkpoint](https://huggingface.co/distilbert/distilbert-base-uncased-finetuned-sst-2-english), [53,940 diamond observations](https://github.com/mwaskom/seaborn-data/blob/master/diamonds.csv) and Mood Meter, a Python word scorer.

## Quickstart

Run from the project root in the supplied environment. Keep the patched root `node_modules/disk` intact. Do not reinstall root dependencies. The proxy supplies Archil authentication here.

```bash
source devenv.sh
npm --prefix web run build
node scripts/seed.js
node src/server.js
```

The workspace is already built and seeded. To restart just run `source devenv.sh && node src/server.js`. Open [ArchilHub](http://127.0.0.1:4500), fork [Signal Mini](http://127.0.0.1:4500/repo/hf-signal-mini), search [Diamonds](http://127.0.0.1:4500/repo/hf-diamonds) for Ideal, or try [Mood Meter](http://127.0.0.1:4500/repo/hf-mood-meter). Run `bash scripts/demo.sh` for a narrated walkthrough. It leaves a new model fork each run, reuses or starts Mood Meter, and removes its temporary Space copy.

## Architecture

```text
React / Vite / Tailwind --> Express :4500 --+
                                            |
ahub CLI ---------------------------------> hub.js --> .hf-data/state.json
                                            |
                                  archil-storage.js (disk SDK)
                                    |        |         |
                              hosted Git   disks    sandboxes
                              + Git LFS      |      + public HTTPS
                                          files
                                       serverless Git
                                       demo preview
```

* **Repositories** use the hosted Git SDK when a workspace Git gateway is configured via `ARCHIL_GIT_URL` before creation. Small uploads use the commit API. Large uploads use Git and, when installed, Git LFS. Trees, history and blobs come from the read API. A hosted fork calls `repo.fork`. Clone and push pass temporary scoped credentials through the Git process environment.
* **Disk forks** use [Archil checkpoints and writable branches](docs-archil/concepts_branches-and-checkpoints.md). Each original has a bare Git repository on a disk. A fork checkpoints the current mount and calls `createBranch`, passing the source branch for nested forks. The hub stores the disk ID, branch name, checkpoint and inherited Git ref. Each branch advances the same ref in its own filesystem. Run `node scripts/migrate-forks.js` once on older installations to snapshot existing ref-based forks and verify their heads.
* **Branch access** uses the default serverless image and `archil mount --branch` with a fresh disk token revoked after the command. The installed SDK cannot select a branch for exec, object operations or shares. A separate transfer disk per hub stages uploads, signed downloads and temporary clone bundles. The mounted branch supplies the exported bytes and receives the uploaded files. A download can take time proportional to file size before the redirect. Clones have no persistent remote. Publish disk changes with `ahub upload`.
* **Viewer** reads one CSV, JSONL or NDJSON file through Archil. Node parses and caches up to two files and calculates stats on the filtered rows. The web client receives one page at a time. Markdown cards support YAML front matter.
* **Spaces** clone into a Node Bookworm sandbox, run Python or Node under Archil services, check port 8080 and expose it over HTTPS. Duplication forks the running sandbox and checks the new endpoint. When stopped, disk-backed Mood Meter can run one HTTP request per serverless execution. The preview checks the Git file against the shipped app's SHA-256 before execution.
* **Local state** holds repository metadata, counters, fork timings and sandbox ownership. Keep the same working directory for the server and CLI or set the same absolute `AHUB_DATA_DIR` for both. Keep this directory private and preserve it across restarts.

## CLI

```bash
source devenv.sh
export PATH="$PWD/bin:$PATH"
ahub repo create model my-model
ahub upload my-model README.md -m "Add a card"
ahub ls my-model
ahub fork my-model my-copy
ahub clone my-copy ./checkout
ahub dataset head diamonds diamonds.csv -n 10
ahub space up mood-meter
ahub space status mood-meter
ahub space logs mood-meter
ahub space down mood-meter
```

Names get an automatic `hf-` prefix. Upload accepts multiple files and directories. Use `ahub push my-copy ./checkout` for hosted Git. Use `ahub --help` for more options.

Run `ahub space dup mood-meter mood-copy` or click **Duplicate this Space**. Use `ahub space down mood-copy` to delete the copy and retain the repo. The CLI and server check account activity (`ARCHILHUB_SANDBOX_CAP`, default 20) and owned Spaces (`ARCHILHUB_MAX_SPACES`, default 10). The legacy `--allow-second` flag is accepted and ignored. Operations require the saved sandbox name and matching ArchilHub owner label.


## Measurements

Measured on 2026-12-14 in aws-us-east-1. For model forks the timer starts immediately before serverless checkpoint creation and stops when Archil returns the writable branch. It excludes disk lookup, initial transfer disk setup, data generation and verification.

| Archil operation | Weight bytes | Elapsed |
| --- | ---: | ---: |
| Signal Mini · DistilBERT (268 MB) | 267,832,558 | 239 ms |
| [Random weights](http://127.0.0.1:4500/repo/hf-weights-2g) (2 GiB) | 2,147,483,648 | 238 ms |
| Mood Meter Space cold start | — | 4,646 ms |
| Mood Meter Space duplicate | — | 3,078 ms |

Space times run from the create or fork call through the first successful public HTTPS GET. The duplicate inherited the original’s prediction count of 1. Scoring on the duplicate raised it to 2 while the original stayed at 1.

The two model observations differ by 1 ms across an eightfold increase in size. No file data is copied during fork creation. The CLI and web toast show this reference pair alongside each new disk fork's own time.

After seeding in disk mode, run `node scripts/benchmark.js` to repeat the comparison. The first run generates `model-00001-of-00001.safetensors` with `head -c 2G /dev/urandom` inside serverless exec and commits it on Archil. The file contains arbitrary bytes and cannot be loaded as a model. Subsequent runs reuse the source. Each run retains two new forks and checks both file sizes and Git blob IDs. Archil currently retains checkpoints and branches. See [STATUS.md](STATUS.md) for verification details.

## Limits

This is a single-user local service without login or authorization. Keep it on loopback and use trusted repositories. Upload JSON is limited to 64 MiB including base64 overhead. Use the CLI for weights and allow RAM for file buffers. Disk mode stores both Git objects and downloadable files. Dataset previews cap files at 16 MiB and pages at 200 rows. There is no Parquet reader. Cards cap at 256 KiB and history shows 30 commits. Space apps must listen on PORT, serve a successful GET at / and supply their dependencies. New Spaces have a two-hour idle timeout and a 12-hour maximum lifetime. Public page views may not reset idle expiry. Use down to clear a stale reservation before restarting.
