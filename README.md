# ArchilHub

Fork AI models as easily as code, run independent experiments on Archil copy-on-write branches and compare results without copying gigabytes of weights up front.

[Live demo](https://4500-agrhl67uo57jjlfwnw3x5d73hi.prod-aws-us-east-1-green.archil.app) · [Watch the demo on YouTube](https://youtu.be/t0ygp5wdAY0) · [Updated demo (experiment agent)](https://youtu.be/5fbAHAUMPmI)

![ArchilHub walkthrough with paired sentiment predictions](docs/features/walkthrough.png)

## 30-second walkthrough

1. **Fork a model** → **Fork Signal Mini**. Check the elapsed time and matching weight IDs, then add a note. Only the temporary fork gets the note.
2. **Compare models** → **Run both**. Edit the review and compare both sentiment scores for the original and the fine-tuned classifier. [Inspect the fork](https://4500-agrhl67uo57jjlfwnw3x5d73hi.prod-aws-us-east-1-green.archil.app/repo/hf-signal-mini-tune-106a2444) to see the added classifier alongside the shared model.
3. **Explore a dataset** → **Run query**. DuckDB groups Diamonds by cut and reports average price and row count.

The seeds use [DistilBERT SST-2](https://huggingface.co/distilbert/distilbert-base-uncased-finetuned-sst-2-english) and [Diamonds](https://github.com/mwaskom/seaborn-data/blob/master/diamonds.csv).

Public forks share Git objects on read-only Archil mounts. Each gets a separate writable Git ref on the hub sandbox disk, prefixed with `hf-public-`. The demo accepts 20 forks per rolling hour across all visitors and removes them after two hours. Visitors can like a repo and add one 500-character experiment note to a temporary model fork. Other writes, logs and serverless previews require operator authorization. Mood Meter opens in its existing sandbox. **Live duplication is unavailable** because the Archil tokens API returned HTTP 401 during deployment.

## Benchmarks

Measured on 2026-12-14 in aws-us-east-1. For model forks the timer starts immediately before serverless checkpoint creation and stops when Archil returns the writable branch. It excludes disk lookup, initial transfer disk setup, data generation and verification.

| Archil operation | Weight bytes | Elapsed |
| --- | ---: | ---: |
| Signal Mini · DistilBERT (268 MB) | 267,832,558 | 239 ms |
| [Random weights](http://127.0.0.1:4500/repo/hf-weights-2g) (2 GiB) | 2,147,483,648 | 238 ms |
| Mood Meter Space cold start | — | 4,646 ms |
| Mood Meter Space duplicate | — | 3,078 ms |

Space times run from the create or fork call through the first successful public HTTPS GET. The duplicate inherited the original’s prediction count of 1. Scoring on the duplicate raised it to 2 while the original stayed at 1.

The two model observations differ by 1 ms across an eightfold increase in size. The application transfers no weights during checkpoint and branch creation. One pair cannot establish scaling or physical bytes copied. The CLI and web toast show this reference pair alongside each new disk fork's own time.

| Public computation | Elapsed |
| --- | ---: |
| Signal Mini cold / warm | 1,304 / 35 ms |
| Diamonds aggregation, SQL only | 7.6 ms |
| Fine-tune branch / train / commit | 298 / 1,585 / 1,759 ms |

| Hosted operation | Signal Mini | Diamonds |
| --- | ---: | ---: |
| Create repository | 3,803 ms | 1,595 ms |
| Initial commit via API | 870 ms | 1,156 ms |
| Push 267,832,558 bytes via Git LFS | 1,373 ms | — |
| Clone including LFS checkout | 2,488 ms | — |
| Hosted `repo.fork` | 6,082 ms | — |

These are single observations from December 14, 2026. Create and commit include the operator hub calls and catalog updates. The Signal Mini API commit contains the card, license and tokenizer files. The push timer starts after staging and committing the weights. Clone includes local LFS setup and pull. Both Git timers exclude credential minting and the final checksum. Fork measures the SDK call alone.

## Signal Mini experiment

Choose **Run experiment** on [Signal Mini](https://4500-agrhl67uo57jjlfwnw3x5d73hi.prod-aws-us-east-1-green.archil.app/repo/hf-signal-mini). The public page displays a recorded run without starting compute or writing branches. The local operator UI streams progress. Run `ahub experiment` or `node bin/ahub.js experiment` from the prepared operator workspace for the same workflow. Each run retains three Archil CoW branches. Redeploy to publish the latest results and [lineage](https://4500-agrhl67uo57jjlfwnw3x5d73hi.prod-aws-us-east-1-green.archil.app/repo/hf-signal-mini?tab=lineage).

**Keep Signal Mini.** The base tied both lower rates. The highest rate missed one additional review despite the lowest training loss. One review changes accuracy by 0.625 percentage points, so this small difference gives little evidence of a reliable ranking.

We used the Amazon product reviews from D. Kotzias (2015), [Sentiment Labelled Sentences](https://doi.org/10.24432/C57604), UCI, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). See Kotzias et al., *From Group to Individual Labels Using Deep Features*, KDD 2015. The shift from movies to products and the focus on longer sentences bring in domain-specific language, negation and mixed opinions.

To reproduce the split, run `python3 scripts/split-reviews.py path/to/archive.zip` with the [UCI archive](https://archive.ics.uci.edu/static/public/331/sentiment+labelled+sentences.zip). From 1,000 Amazon rows we kept the first occurrence of each case-folded alphanumeric string, then took the 160 longest sentences per label by word count, breaking ties in file order. Odd ranks went to [training](src/training.json) and even ranks to [validation](src/heldout.json). Each split contains 80 positive and 80 negative reviews. The worker checks for duplicates within and across splits before training.

All three branches started at `6349d997f3134da7a8a6510e556e98c8db0096d2` and trained only the classifier for 100 full-batch SGD steps on CPU. We ran the fixed grid once, selecting by validation accuracy with ties favoring the original, then the lowest rate. These are selection scores. We did not run an independent test.

| Model | Learning rate | Accuracy | Final training loss | Fork | Train | Evaluate | Commit |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Signal Mini | — | 144/160 (90%) | 0.37221 | — | — | — | — |
| hf-signal-mini-tune-b1c3b677 | 0.001 | 144/160 (90%) | 0.30708 | 252 ms | 11,072 ms | 9,624 ms | 1,690 ms |
| hf-signal-mini-tune-52f9036b | 0.01 | 144/160 (90%) | 0.23366 | 274 ms | 10,872 ms | 9,503 ms | 1,608 ms |
| hf-signal-mini-tune-02c15b53 | 0.05 | 143/160 (89.375%) | 0.21728 | 292 ms | 10,804 ms | 9,534 ms | 1,543 ms |

The December 14 run took **82,053 ms** from the first revision check through final verification, including serverless startup and package installation. Training includes model loading and feature extraction. Evaluation includes held-out features and scoring both heads. Git history and the catalog confirmed that the base head stayed unchanged.

## Architecture

```text
React + Tailwind ── Express :4500 ──┐
ahub CLI ───────────────────────────┴─ hub.js ── local catalog
                                         │
                                  archil-storage.js
                                         ├─ Disks → checkpoints → writable CoW branches
                                         ├─ Hosted Git → commits, forks and Git LFS weights
                                         ├─ Serverless exec → disk Git, training, stopped Space previews
                                         └─ Sandboxes → hub and live Spaces → HTTPS previews
                                                     └─ sandbox fork → duplicate running Space
```

* **Repositories** use the hosted Git SDK when a workspace Git gateway is configured via `ARCHIL_GIT_URL` before creation. Small uploads use the commit API. Files of 32 MiB or more require Git LFS. Trees, history and blobs come from the read API. A hosted fork calls `repo.fork`. Clone and push pass temporary scoped credentials through the Git process environment.
* **Disk forks** use Archil checkpoints and writable branches. Each original has a bare Git repository on a disk. A fork checkpoints the current mount and calls `createBranch`, passing the source branch for nested forks. The hub stores the disk ID, branch name, checkpoint and inherited Git ref. Each branch advances the same ref in its own filesystem. Run `node scripts/migrate-forks.js` once on older installations to snapshot existing ref-based forks and verify their heads.
* **Branch access** uses the default serverless image and `archil mount --branch` with a fresh disk token revoked after the command. The installed SDK cannot select a branch for exec, object operations or shares. A separate transfer disk per hub stages uploads, signed downloads and temporary clone bundles. The mounted branch supplies the exported bytes and receives the uploaded files. A download can take time proportional to file size before the redirect. Clones have no persistent remote. Publish disk changes with `node bin/ahub.js upload`.
* **Viewer** reads one CSV, JSONL or NDJSON file through Archil. Node parses and caches up to two files and calculates stats on the filtered rows. The web client receives one page at a time. Markdown cards support YAML front matter.
* **Spaces** clone into a Node Bookworm sandbox, run Python or Node under Archil services, check port 8080 and expose it over HTTPS. Duplication forks the running sandbox and checks the new endpoint. When stopped, disk-backed Mood Meter can run one HTTP request per serverless execution. The preview checks the Git file against the shipped app's SHA-256 before execution.
* **Local state** holds repository metadata, counters, fork timings and sandbox ownership. Keep the same working directory for the server and CLI or set the same absolute `AHUB_DATA_DIR` for both. Keep this directory private and preserve it across restarts.

## Setup

Keep the patched root disk SDK intact. The proxy supplies Archil authentication here.

```bash
source devenv.sh
python3 -m pip install --no-deps -r src/requirements.txt
npm --prefix web run build
node src/server.js
```

Open [the local hub](http://127.0.0.1:4500). For an empty catalog only, run `node scripts/seed.js` after sourcing the environment and before starting the server.

The operator demo script retains a new disk branch and checkpoint. It starts or reuses Mood Meter and removes the temporary runtime copy. Run `bash scripts/demo.sh` when ready.

## Deploy

From the project root, run the following commands with a seeded disk-backed catalog and installed local dependencies.

```bash
source devenv.sh
node bin/ahub.js deploy
```

`node bin/ahub.js deploy` runs `scripts/deploy.js`. It checks the catalog, reuses the owner-labeled `archilhub-web` sandbox, builds the UI locally and installs dependencies from the lockfile inside the sandbox. The supervised `hub` service listens on port 4500 with `ARCHILHUB_PUBLIC=1`. Redeploying preserves temporary forks, quota history, counters and duplicate cleanup deadlines. The hub requests a 24-hour idle and session limit. Rerun deploy if Archil pauses it.

The deployer leaves public duplication disabled and installs no Archil account key. It preserves a generated admin token in mode 0600 in /srv/hub/admin.env or accepts ARCHILHUB_ADMIN_TOKEN (24–128 URL-safe letters, digits, underscores or hyphens). Protected routes require that token as a Bearer credential. Operations needing Archil credentials still require the operator workspace.

## CLI

```bash
source devenv.sh
node bin/ahub.js repo create model my-model
node bin/ahub.js upload my-model README.md -m "Add a card"
node bin/ahub.js ls my-model
node bin/ahub.js fork my-model my-copy
node bin/ahub.js clone my-copy ./checkout
node bin/ahub.js dataset head diamonds diamonds.csv -n 10
node bin/ahub.js space up mood-meter
node bin/ahub.js space status mood-meter
node bin/ahub.js space logs mood-meter
node bin/ahub.js space down mood-meter
```

Names get an automatic `hf-` prefix. Upload accepts multiple files and directories. Use `node bin/ahub.js push my-copy ./checkout` for hosted Git. Use `node bin/ahub.js --help` for more options.

Run `node bin/ahub.js space dup mood-meter mood-copy` or click **Duplicate this Space**. Use `node bin/ahub.js space down mood-copy` to delete the runtime. **Fork** creates an independent repository. **Duplicate** copies live memory and points at the same source repo. Stopping a duplicate leaves its name occupied by a stopped record. The CLI and server check account activity (`ARCHILHUB_SANDBOX_CAP`, default 20) and owned Spaces (`ARCHILHUB_MAX_SPACES`, default 10). The legacy `--allow-second` flag is accepted and ignored. Operations require the saved sandbox name and matching ArchilHub owner label.


After seeding in disk mode, run `node scripts/benchmark.js` to repeat the comparison. The first run generates `model-00001-of-00001.safetensors` with `head -c 2G /dev/urandom` inside serverless exec and commits it on Archil. The file contains arbitrary bytes and cannot be loaded as a model. Subsequent runs reuse the source. Each run retains two new forks and checks both file sizes and Git blob IDs. Archil currently retains checkpoints and branches. See [STATUS.md](STATUS.md) for verification details.

## Inference, SQL and lineage

**[Run Signal Mini](https://4500-agrhl67uo57jjlfwnw3x5d73hi.prod-aws-us-east-1-green.archil.app/repo/hf-signal-mini)** twice with the same review. On Dec 14 the public CPU worker took **1,304 ms cold and 35 ms warm** for “A witty, beautifully acted comedy.” These are single server-side observations. Cold time includes loading the revision and the first prediction. The server keeps one DistilBERT revision warm and reloads when the Git head changes. The worker uses NumPy with approximate GELU, uncased WordPiece and safetensors. It resolves blobs at the checked revision from read-only Archil mounts and the deployment's Git packs for branch changes. It never imports code from model repos.

**[Query Diamonds](https://4500-agrhl67uo57jjlfwnw3x5d73hi.prod-aws-us-east-1-green.archil.app/repo/hf-diamonds?tab=sql)** with the prefilled price-by-cut query. The public run returned five groups in **7.6 ms** of SQL time, excluding file loading and worker startup. DuckDB combines CSV and JSONL/NDJSON files by column name in `data`. Query individual files as `file_1`, `file_2` and so on. The results include the file mapping. Each request gets a new in-memory database with external access disabled and configuration locked before a single read-only SELECT or WITH statement. Limits are 32 files, 16 MiB total input, 3,000 SQL characters, 1,000 result rows, 4 MiB output and five seconds for the Python process after staging.

Both POST routes share a rolling budget of 30 requests per minute per IP. Public mode assumes one trusted ingress proxy. Each worker accepts one request at a time. Inference accepts 1,000 characters, truncates to 128 tokens and times out after 60 seconds. The public JSON body limit is 4 KiB.

```bash
curl -sS localhost:4500/api/repos/hf-signal-mini/inference -H 'Content-Type: application/json' -d '{"text":"A witty, beautifully acted comedy."}'
curl -sS localhost:4500/api/repos/hf-diamonds/sql -H 'Content-Type: application/json' -d '{"sql":"SELECT count(*) FROM data"}'
```

**[Inspect the lineage](https://4500-agrhl67uo57jjlfwnw3x5d73hi.prod-aws-us-east-1-green.archil.app/repo/hf-signal-mini?tab=lineage)** to see [the trained fork](https://4500-agrhl67uo57jjlfwnw3x5d73hi.prod-aws-us-east-1-green.archil.app/repo/hf-signal-mini-tune-106a2444) and experiment notes. Bytes count complete changed blobs, including the old size for deletions. They do not measure physical storage. New forks record the parent commit at fork time. Older entries compare against the current parent.

Run `ahub finetune hf-signal-mini` (or `node bin/ahub.js finetune hf-signal-mini`) in an operator workspace. This creates a durable CoW branch, trains only the output layer in disposable serverless exec on the writable branch, then commits a card and `classifier.safetensors`. The hub applies that overlay automatically. Loading only `model.safetensors` in another runtime gives the original model. Redeploy to publish new permanent forks.

The earlier single fine-tune fork took **298 ms**, training including feature extraction **1,585 ms** and commit **1,759 ms**. Timings exclude serverless provisioning and package installation. Eight SGD steps on eight hand-written reviews reduced training cross-entropy from 0.52887 to 0.28945. There was no validation set.

## Hosted Git and LFS

The prepared workspace sets `ARCHIL_GIT_URL` and puts the project-local Git LFS binary on PATH. New operator repos default to Archil Git. The original demo seeds and disk benchmark explicitly use Archil Disk so checkpoint and copy-on-write forks still work. To create a disk repo manually, unset `ARCHIL_GIT_URL` for the creation command.

Browse [Signal Mini](https://4500-agrhl67uo57jjlfwnw3x5d73hi.prod-aws-us-east-1-green.archil.app/repo/hf-signal-mini-hosted), [its hosted fork](https://4500-agrhl67uo57jjlfwnw3x5d73hi.prod-aws-us-east-1-green.archil.app/repo/hf-signal-mini-hosted-fork) and [Diamonds](https://4500-agrhl67uo57jjlfwnw3x5d73hi.prod-aws-us-east-1-green.archil.app/repo/hf-diamonds-hosted). **Use with git** shows a credential-free clone command. Install Git LFS before cloning Signal Mini and supply your own scoped read token.

The prepared workspace uses `https://8080-agrhm3jtjb5dtdezgyk43ml5ei.prod-aws-us-east-1-green.archil.app`. With `ARCHIL_GIT_PROXY_AUTH=1`, the SDK leaves authentication to the wire proxy. Local HTTPS Git authentication failed here. The following commands use the existing owner-checked hub sandbox for Git transfers with temporary repository credentials. The original Signal Mini disk must already be mounted there.

```bash
source devenv.sh
node scripts/seed-hosted.js --sandbox
node scripts/deploy.js
```

The seed script reuses completed steps, checks both repositories through the read API, verifies the weights against the pinned SHA-256 and compares the fork head and tree. Omit `--sandbox` for local Git on a network that supports scoped Basic authentication. Outside the proxy workspace, unset `ARCHIL_GIT_PROXY_AUTH` to use standard SDK authentication.

Deployment fetches the catalog revisions and LFS objects using short-lived read credentials. The public service serves read-only hosted snapshots without an account key. Redeploy after updating the operator catalog. Hosted uploads and forks require operator access. Public temporary forks remain available on the disk-backed originals.

## Limitations

The default loopback service trusts local users. Exposed hosts require an admin token for protected operations. Rolling hourly limits are 20 creations, 20 forks and 30 combined starts and duplicates per catalog. Four downloads can run concurrently. Keep it on loopback and use trusted repositories. Upload JSON is limited to 64 MiB including base64 overhead. Use the CLI for weights and allow RAM for file buffers. Disk mode stores both Git objects and downloadable files. Dataset previews cap files at 16 MiB and pages at 200 rows. There is no Parquet reader. Cards cap at 256 KiB and history shows 30 commits. Space apps must listen on PORT, serve a successful GET at / and supply their dependencies. Explicit Space starts request a two-hour idle timeout and a 12-hour maximum lifetime. Duplicate TTLs were not recorded. Public page views may not reset idle expiry. Use down to clear a stale reservation before restarting.
