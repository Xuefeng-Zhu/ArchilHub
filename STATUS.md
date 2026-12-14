# Verification record · 2026-12-14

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

### Public verification

All 11 Node tests and the Vite production build passed. After `node scripts/deploy.js`, the public health check passed, the served bundle described the Amazon split and the recorded experiment matched the operator catalog exactly. The public Git log confirmed the original head. All three new lineage entries matched their scores and fork revision. Each branch shared the original model blob and changed only its card and classifier, with three distinct classifier blobs. Anonymous POST requests for repository creation, Signal Mini upload, live experiment and fine-tuning all returned HTTP 403.

### Earlier deployment checks for the 32-review run

Both deployments reached the public hub. Playwright used the installed Chromium with live HTTP requests forwarded through curl. The walkthrough created temporary forks, ran both sentiment models and queried Diamonds. The earlier tuned fork showed `model.safetensors` as same and `classifier.safetensors` as added. After redeployment the [recorded results](docs/features/experiment.png) and [lineage](docs/features/lineage.png) showed all three branches. Each inherited the same Git head and model blob, with three distinct classifier IDs. The comparison fit a 390 px viewport.

The CLI ran the actual experiment. A local Playwright test streamed recorded events to the operator UI and verified an intermediate message and four result rows. All ten Node tests and the production build passed. Health and lineage returned 200. Anonymous repository creation, an upload to Signal Mini, a named hosted fork request and live experiment execution returned 403.

## Git round 2 · 2026-12-14

Gateway `https://8080-agrhm3jtjb5dtdezgyk43ml5ei.prod-aws-us-east-1-green.archil.app` returned 200 for the repository list. The SDK uses a dedicated proxy client in the prepared workspace. Local Git clone and ls-remote failed authentication with scoped credentials. The same read credentials worked from the existing hub sandbox. Its unauthenticated Git API request returned 401. The sandbox ran a temporary checkout with scoped write access for the push and a separate read-only clone.

| Hosted operation | Signal Mini | Diamonds |
| --- | ---: | ---: |
| Create repository | 3,803 ms | 1,595 ms |
| Initial commit via API | 870 ms | 1,156 ms |
| Push 267,832,558 bytes via Git LFS | 1,373 ms | — |
| Clone including LFS checkout | 2,488 ms | — |
| Hosted `repo.fork` | 6,082 ms | — |

These are single observations from December 14, 2026. Create and commit include the operator hub calls and catalog updates. The Signal Mini API commit contains the card, license and tokenizer files. The push timer starts after staging and committing the weights. Clone includes local LFS setup and pull. Both Git timers exclude credential minting and the final checksum. Fork measures the SDK call alone.

* [Signal Mini](https://4500-agrhl67uo57jjlfwnw3x5d73hi.prod-aws-us-east-1-green.archil.app/repo/hf-signal-mini-hosted) and [its fork](https://4500-agrhl67uo57jjlfwnw3x5d73hi.prod-aws-us-east-1-green.archil.app/repo/hf-signal-mini-hosted-fork) shared head `0178cdb6cc012adbca01ab2762912a0de83c698c`, two commits and matching seven-entry trees. The LFS pointer, resolved API blob, clone and public download matched SHA-256 `7c3919835e442510166d267fe7cbe847e0c51cd26d9ba07b89a57b952b49b8aa`.
* [Diamonds](https://4500-agrhl67uo57jjlfwnw3x5d73hi.prod-aws-us-east-1-green.archil.app/repo/hf-diamonds-hosted) had one commit, a card and 53,940 CSV data rows. The hosted list contained only these three repos after removal of an empty test fixture. SDK tests now disable workspace proxy authentication and target an invalid hostname.
* All eight Node tests and the Vite production build passed. `node scripts/deploy.js` refreshed the same public hub with read-only hosted snapshots. No Archil account key was installed. Curl verified health, the Archil Git label, credential-free clone commands, trees, history and cards for all three hosted pages. The weights HEAD response reported 267,832,558 bytes.
* Anonymous repository creation, hosted upload and fork, disk source upload and Space shutdown returned 403. The disk-backed Signal Mini, Signal Branch, Diamonds and Mood Meter trees returned 200.

## Feature round · 2026-12-14

Redeployed [the hub](https://4500-agrhl67uo57jjlfwnw3x5d73hi.prod-aws-us-east-1-green.archil.app) to the recorded owner-labeled sandbox. The service uses read-only disk mounts without an Archil account key. The only two owned sandboxes observed after training were the web hub and the original Space.

| Public curl check | First deploy | Final deploy |
| --- | ---: | ---: |
| Signal Mini cold start and prediction | 1,304 ms | 1,418 ms |
| Same input on warm worker | 35 ms | 32 ms |
| Diamonds average price by cut, five groups | 7.6 ms | 3.4 ms |
| Fine-tuned fork cold start and prediction | 698 ms | 876 ms |

Both runs returned HTTP 200 for all four requests. Signal Mini scored “A witty, beautifully acted comedy.” 99.99% positive. The trained fork scored “Great cast, wasted on a predictable script.” 96.98% negative. SQL returned 21,551 Ideal diamonds at an average price of 3,457.54. SQL timing excludes staging and import. Public lineage included the trained fork and a temporary note.

The operator ran `node bin/ahub.js finetune hf-signal-mini` once. The writable branch took 298 ms, serverless training took 1,585 ms including feature extraction, and commit took 1,759 ms. The disposable exec exited and the branch mount was released. Eight full-batch SGD steps on eight labeled reviews reduced training cross-entropy from 0.52887 to 0.28945. Generalization was not evaluated.

The [child](https://4500-agrhl67uo57jjlfwnw3x5d73hi.prod-aws-us-east-1-green.archil.app/repo/hf-signal-mini-tune-106a2444) at `0e5bdee3f1ef4491a3aae6f7f04e80e176f5a7c7` added a 6,304-byte classifier overlay and replaced its README with a 1,026-byte model card. The parent remained at `6349d997f3134da7a8a6510e556e98c8db0096d2`. Both trees retained the same 267,832,558-byte base model blob.

The production Vite build and all five Node tests passed. Coverage includes SQL file and network restrictions, read-only statements, configuration locking, combined and individual file views, row cap, five-second termination, shared request quota, public training denial and note lineage. Local Chromium smoke tests measured 9,536 ms cold including remote disk reads, 64 ms warm and 6.3 ms for the query. Captured and inspected [inference](docs/features/inference.png), [SQL](docs/features/sql.png) and [lineage](docs/features/lineage.png).

## Fix round 1 · 2026-12-14

Redeployed [ArchilHub](https://4500-agrhl67uo57jjlfwnw3x5d73hi.prod-aws-us-east-1-green.archil.app) to the recorded sandbox and URL. Four Node tests and the production Vite build passed. Local Chromium showed the three featured repos in order and matching Signal Mini weight IDs with a note only on the fork.

Local and public checks returned 21,551 Ideal matches across the first two page requests and a HEAD size of 267,832,558 bytes. Public curl checks created a temporary fork, committed one experiment note, verified the parent tree and matching files, checked history and liked the fork. Repeating the note returned 409. Unauthenticated general uploads, repo creation, logs, preview and Space start, stop and duplicate returned 403. An isolated local public server accepted a valid admin credential through to request validation.

Mood Meter reported running. Public duplication remains disabled. The 3.1 s display uses the earlier measured run below. Space lifecycle and failure recovery were tested with simulated sandboxes in this round.

## Historical public deployment · 2026-12-14

[ArchilHub](https://4500-agrhl67uo57jjlfwnw3x5d73hi.prod-aws-us-east-1-green.archil.app) runs on the owner-labeled `archilhub-web` sandbox. Verified the 86,400-second idle limit, four read-only mounts and a fresh sandbox install of disk 1.20.0. A second deploy preserved the URL and the test fork. After a cold stop/start the supervised service returned HTTP 200 at the same URL.

* Public curl checks passed for the hub, repo pages, catalog, file trees, head commits and card responses across all 11 seed repos and the temporary fork. Signal Mini's README downloaded successfully. Diamonds returned 53,940 rows total and 21,551 matches for Ideal, with ten rows on page two. Mood Meter returned HTTP 200.
* Forking Signal Mini returned HTTP 201. Temporary forks use independent Git refs in a bare repo with Archil object stores as alternates. This permits expiry without leaving permanent Archil disk branches. The deployment imported missing branch commits as Git packs.
* Public create, upload, delete, Space up/down, logs and cross-origin fork requests returned HTTP 403. Both Node test suites passed, including the 21st fork rejection and expiry of real Git refs. Sandbox ownership, the ten-sandbox cap including the hub and original, and duplicate deletion after 15 minutes were tested with simulated sandboxes.
* **Blocked** — Archil returned HTTP 401 for listing and creating API tokens. No deployment token was issued or recorded. The live service uses no account key. Public Space duplication returns HTTP 403 until a dedicated token can be provisioned. The original Space status comes from the deployed catalog in this mode.

## Live Archil checks

| Source | Writable Archil branch | Weight bytes | Checkpoint + branch |
| --- | --- | ---: | ---: |
| hf-signal-mini | hf-signal-mini-bench-1797273593672 | 267,832,558 | 239 ms |
| hf-weights-2g | hf-weights-2g-bench-1797273594987 | 2,147,483,648 | 238 ms |

* The paired run in aws-us-east-1 checked file sizes and Git blob IDs after timing. The random file was generated and committed inside serverless exec. The separately reported full rehash has no saved digest or reproduction command. The repeatable benchmark checks tree metadata only. No 2 GiB upload or download passed through the proxy.
* The SDK omits branch selection from serverless mount specs. A raw exec request with a nonexistent branch still listed root files. The default image supplied the CLI for explicit branch mounts and checkpoint creation. An initial mount probe left the branch hf-signal-cow on the Signal Mini disk. Archil does not support individual branch deletion.
* A separate Signal Mini fork took 261 ms. Its signed download matched the upstream SHA-256 for all 267,832,558 bytes. The original head and tree stayed unchanged. Forking that fork took 625 ms including mounting the source branch. Writing different contents at the same path on parent and child produced distinct signed downloads. Repeated verification passed.
* Migrated hf-signal-lab and hf-signal-1797273031 with their original heads intact. Repeating migration skipped both. The experiment note remained readable.
* The CLI forked Diamonds in 251 ms, read the first row from the fork and cloned its bundle at the expected commit. The API checked 53,940 rows, 21,551 Ideal matches and a maximum price of 18,823. The second verification run fetched page two in 1,280 ms.
* The production web build passed and the server served the app. The serverless Mood Meter preview returned a negative score for “bad awful”. Simulated tests passed for Space capacity, duplication, ownership and cleanup.

## Reproduce

After sourcing the environment and seeding the hub in disk mode, run the server and use a second shell from the same project root.

```bash
source devenv.sh
node --test test/*.js
node scripts/benchmark.js
NO_PROXY=127.0.0.1 node scripts/verify.js
```

The benchmark retains two new branches per run. Verification reuses hf-signal-branch and hf-signal-child, updates their test notes and increments download counters. It checks the large fork when present. It starts or reuses Mood Meter, makes predictions, checks the fork and deletes its temporary copy. Run with `--spaces-only` for just the live checks. Avoid concurrent predictions during the counter test.

## Remaining live checks

The [initial probe](docs/hub-probe.md) predates gateway configuration. See the Git round above for the current result.

## Historical Mood Meter fork · 2026-12-14

The disk-backed app at commit 5eb94afbfe served HTTPS 4,646 ms after create. “great amazing” scored Positive +2 and brought the in-memory prediction count to 1. A running sandbox fork took 2,701 ms to reach running and 3,078 ms from fork call to public HTTP 200. Its separate URL initially showed 1. “bad awful” scored Negative −2 on the copy and advanced it to 2 while the original stayed at 1. Only explicit text submissions increment the counter.

Chromium showed Running, the live Mood Meter iframe and Prediction 1 in Logs. A second Chromium pass loaded the public iframe directly via the workspace proxy (HTTP 200). Duplicate returned HTTP 201 and the toast reported 3.09 s live (2.69 s sandbox fork). Stop copy returned 200. Starting an already running Space returned 409. After removing both test copies, the account listed one ArchilHub sandbox, the original, with idle TTL 7,200 s and maximum TTL 43,200 s.

The full verification script passed, including the serverless preview and a 2,999 ms duplicate with counters 2 and 3. The Space portion of the demo reused the original and removed its 2,472 ms copy. A separate server with isolated local state and the same owner tested POST up (201), the public Mood Meter page and POST down (200) without interrupting the demo. All temporary sandboxes were removed.

[Original Mood Meter](https://8080-agrhlz4vzf3uffxvw263qfeiqi.prod-aws-us-east-1-green.archil.app) was serving at handoff. The URL is temporary. After expiry, clear the old record with `node bin/ahub.js space down mood-meter` and launch again with `node bin/ahub.js space up mood-meter`.
