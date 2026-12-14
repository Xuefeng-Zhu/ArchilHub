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

The workspace is already built and seeded. To restart just run `source devenv.sh && node src/server.js`. Open [ArchilHub](http://127.0.0.1:4500), fork [Signal Mini](http://127.0.0.1:4500/repo/hf-signal-mini), search [Diamonds](http://127.0.0.1:4500/repo/hf-diamonds) for Ideal, or try [Mood Meter](http://127.0.0.1:4500/repo/hf-mood-meter). Run `bash scripts/demo.sh` for a narrated walkthrough. It leaves a new model fork each run.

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
* **Disk mode** is the default here. Each original gets a bare Git repository on an Archil disk. Serverless Git creates commits and independent branch refs sharing immutable objects. Separate files keyed by blob ID allow signed downloads. A clone uses a temporary Git bundle and has no persistent remote. Use `ahub upload` to publish changes. Existing repositories keep their original backend.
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

Only start a sandbox when there is room. The project defaults to one. For a temporary duplicate while the original is running, first check `node scripts/probe.js`. With at most four total sandboxes, run `ahub space dup mood-meter mood-copy --allow-second`, inspect the live link and immediately run `ahub space down mood-copy`. The engine rechecks capacity. The server only enables duplication with `AHUB_ALLOW_SECOND=1`. Stop the copy in the UI after inspecting it. Down deletes the sandbox and retains the repo.

## Measurements

Observed on 2026-12-14 in aws-us-east-1. Fork timing covers the Archil serverless Git command round trip. The checkpoint was 267,832,558 bytes (255.43 MiB).

| Operation | Elapsed |
| --- | ---: |
| Signal Mini to Signal Lab, shared Git objects on Archil disk | 830 ms |
| Same source, fresh fork during CLI demo | 786 ms |
| Warm Diamonds API page with stats, page 2, two rows | 582 ms |

These are individual measurements. Hosted Git fork and sandbox duplication timings remain unmeasured. See [STATUS.md](STATUS.md) for the verification record.

## Limits

This is a single-user local service without login or authorization. Keep it on loopback and use trusted repositories. Upload JSON is limited to 64 MiB including base64 overhead. Use the CLI for weights and allow RAM for file buffers. Disk mode stores both Git objects and downloadable files. Dataset previews cap files at 16 MiB and pages at 200 rows. There is no Parquet reader. Cards cap at 256 KiB and history shows 30 commits. Space apps must listen on PORT, serve a successful GET at / and supply their dependencies. Sandboxes have a 30-minute maximum lifetime. Use down to clear a stale reservation before restarting.
