import { installLfs } from "./hosted-git.js";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { archil, branchPack, validateRemote } from "../src/archil-storage.js";
import { sandboxCapacity } from "../src/hub.js";

const name = "archilhub-web";
const record = ".hf-data/deploy.json";
const load = path => JSON.parse(readFileSync(path, "utf8"));

async function provision(state, deployment) {
  const labels = { archilhub: state.owner };
  const save = () => writeFileSync(record, JSON.stringify(deployment, null, 2) + "\n", { mode: 0o600 });
  let sb = (await archil.sandboxes.list({ name, labels })).find(s => s.name === name && s.status !== "deleted");
  if (!sb) {
    if (deployment.sandboxId) throw Error("Recorded sandbox unavailable");
    const { active, cap, owned, maxSpaces } = await sandboxCapacity(state);
    if (active >= cap || owned >= maxSpaces) throw Error("Sandbox limit reached");
    sb = await archil.sandboxes.create({ name, labels, baseImage: "node:24-bookworm",
      vcpuCount: 1, memSizeMiB: 1024, maxTtlSeconds: 86400, idleTtlSeconds: 86400 });
  }
  function verify() {
    if (sb.name !== name || sb.labels?.archilhub !== state.owner ||
        (deployment.sandboxId && deployment.sandboxId !== sb.id)) throw Error("Sandbox identity mismatch");
  }
  verify();
  deployment.sandboxId = sb.id;
  save();
  if (sb.status === "paused") sb = await sb.resume();
  if (sb.status === "stopped") sb = await sb.start();
  verify();
  if (sb.status !== "running") throw Error("Sandbox unavailable");
  const mounts = [...new Set(Object.values(state.repos).filter(repo => repo.backend === "disk").map(repo => repo.diskId))]
    .map(disk => ({ disk, readOnly: true, path: "/mnt/" + disk }));
  if (mounts.some(m => !sb.mounts.some(s => s.diskId === m.disk && s.path === m.path && s.readOnly))) {
    await sb.stop();
    await sb.start({ mounts });
    verify();
  }
  return { sb, save };
}

export function checkCatalog(state) {
  const fields = new Set(("experiment trials trial rate trainMs evalMs base correct total steps before after commit commitMs best elapsedMs repos spaces owner createTimes forkTimes launchTimes transferDiskId backend id remoteUrl diskId defaultBranch name type title description task license createdAt updatedAt likes downloads head forkHead forkMs forkedFrom branch checkpoint gitRef repo status sandboxName sandboxId computeMs url readyMs duplicatedFrom").split(" "));
  const validName = /^hf-[a-z0-9-]+$/;
  JSON.stringify(state, (key, value) => {
    if (key && !/^\d+$/.test(key) && !fields.has(key) && !validName.test(key)) throw Error("Unexpected catalog field");
    // A hosted URL joins two public identifiers with a slash. Check them separately.
    const inspected = key === "remoteUrl" ? validateRemote(value).replaceAll("/", " ") : value;
    if (typeof value === "string" && (/bearer |password|secret|token|key-|[a-z0-9_+/=-]{48,}/i.test(inspected) && key !== "url" ||
        value.includes(process.env.ARCHIL_API_KEY || "\0"))) throw Error("Possible catalog credential");
    if (key === "url" && !/^https:\/\/[a-z0-9.-]+\.archil\.app$/.test(value)) throw Error("Unexpected Space URL");
    return value;
  });
  if (!/^[a-f0-9-]{36}$/.test(state.owner)) throw Error("Invalid owner");
  for (const [key, repo] of Object.entries(state.repos)) {
    if (!validName.test(key) || key !== repo.name || !/^[a-f0-9]{40}$/.test(repo.head)) throw Error("Invalid repository");
    if (repo.backend === "hosted") {
      const path = new URL(validateRemote(repo.remoteUrl)).pathname;
      if (!/^\/[a-zA-Z0-9_-]+\/[^/]+$/.test(path) || !path.endsWith("/" + key + ".git")) throw Error("Invalid hosted path");
    } else if (repo.backend !== "disk" || repo.remoteUrl || !/^dsk-[a-f0-9]+$/.test(repo.diskId)) throw Error("Invalid disk repository");
  }
}

export async function deploy() {
  process.chdir(fileURLToPath(new URL("../", import.meta.url)));
  const state = load(".hf-data/state.json");
  checkCatalog(state);
  const gateway = process.env.ARCHIL_GIT_URL;
  if (!/^https:\/\/[a-z0-9.-]+\.archil\.app$/.test(gateway)) throw Error("Source devenv.sh before deploying");
  const deployment = existsSync(record) ? load(record) : {};
  const { sb, save } = await provision(state, deployment);
  const owned = await archil.sandboxes.list({ labels: { archilhub: state.owner } });
  for (const space of Object.values(state.spaces)) {
    if (!space.sandboxId) continue;
    const sandbox = owned.find(s => s.id === space.sandboxId && s.labels?.archilhub === state.owner);
    if (!sandbox || sandbox.name !== space.sandboxName || !sandbox.name.startsWith("hf-")) throw Error("Invalid Space owner");
    space.status = sandbox.status;
  }
  async function run(command, env) {
    const result = await sb.exec("set -eu; umask 077; mkdir -p /srv/hub; cd /srv/hub; " + command, { env, timeoutSeconds: 180 });
    if (result.exitCode !== 0) throw Error("Sandbox command failed");
    return result.stdout.trim();
  }
  async function upload(data, path) {
    const encoded = data.toString("base64");
    const chunkSize = 32000;
    for (let i = 0; i < encoded.length; i += chunkSize) {
      // Overwrite each range on retry, even if the previous acknowledgement was lost.
      for (let attempt = 1; ; attempt++) {
        try {
          await run(`printf %s "$DATA" | base64 -d | dd of=${path}.part bs=1 seek=${i * 3 / 4} status=none`,
            { DATA: encoded.slice(i, i + chunkSize) });
          break;
        } catch (error) {
          if (attempt === 3) throw error;
          console.warn("Retrying upload chunk", i / chunkSize);
        }
      }
    }
    const digest = createHash("sha256").update(data).digest("hex");
    await run(`echo "${digest}  ${path}.part" | sha256sum --check --status; mv ${path}.part ${path}`);
  }
  // Install only a hub-specific admin secret. Public sandboxes need no account key.
  if (process.env.ARCHILHUB_ADMIN_TOKEN) {
    if (!/^[a-zA-Z0-9_-]{24,128}$/.test(process.env.ARCHILHUB_ADMIN_TOKEN)) throw Error("Invalid admin token format");
    await run('printf "ARCHILHUB_ADMIN_TOKEN=%s\\n" "$ADMIN" > admin.env', { ADMIN: process.env.ARCHILHUB_ADMIN_TOKEN });
  } else {
    await run('test -s admin.env || printf "ARCHILHUB_ADMIN_TOKEN=%s\\n" "$(openssl rand -hex 32)" > admin.env');
  }
  await run("chmod 600 admin.env");
  console.log("Building and uploading hub");
  execFileSync("npm", ["--prefix", "web", "run", "build"], { stdio: "inherit" });
  await upload(execFileSync("tar", ["czf", "-", "package.json", "package-lock.json", "src", "web/dist", "scripts/app.py"]), "app.tar.gz");
  console.log("Installing dependencies in sandbox");
  await run("rm -rf staging; mkdir staging; tar xzf app.tar.gz -C staging; cd staging; npm ci --omit=dev --ignore-scripts --no-audit --no-fund");
  await run(`cd staging
    if ! python3 -m pip --version >/dev/null 2>&1; then
      curl -fsSL https://bootstrap.pypa.io/get-pip.py -o bootstrap.py
      python3 bootstrap.py --target pip-tools
      export PYTHONPATH="$PWD/pip-tools"
    fi
    python3 -m pip install --no-deps --only-binary=:all: --target python -r src/requirements.txt
    PYTHONPATH=python python3 -c 'import numpy, safetensors, tokenizers, duckdb'`);
  const repos = Object.values(state.repos);
  const paths = [...new Set(repos.filter(repo => repo.backend === "disk").map(repo => "/mnt/" + repo.diskId + "/hub.git/objects"))];
  await run(`git init -q --bare catalog.git; printf '%s\\n' ${paths.join(" ")} > catalog.git/objects/info/alternates`);
  // Snapshot hosted refs and LFS objects without giving the running service credentials.
  const hosted = repos.filter(repo => repo.backend === "hosted");
  if (hosted.length) {
    await run(installLfs);
    for (const repo of hosted) {
      console.log("Fetching hosted snapshot", repo.name);
      const remote = await archil.git.repos.get(repo.id);
      if (remote.remoteUrl !== repo.remoteUrl) throw Error("Hosted remote mismatch");
      const { env } = await archil.git.tokens.credentials(remote, { scope: "read", ttlSeconds: 600 });
      await run(`export PATH="$PWD/tools/usr/bin:$PATH" GIT_TERMINAL_PROMPT=0
        cd catalog.git
        git -c credential.helper= fetch --no-tags "$REMOTE" ${repo.head}
        git -c remote.origin.url="$REMOTE" lfs fetch origin ${repo.head}`, { ...env, REMOTE: repo.remoteUrl });
    }
  }
  console.log("Checking Git objects");
  const available = new Set((await run(`for oid in ${repos.map(r => r.head).join(" ")}; do
    if git --git-dir=catalog.git cat-file -e "$oid"; then echo "$oid"; fi
  done`)).split("\n"));
  for (const repo of repos) {
    if (available.has(repo.head)) continue;
    const base = repos.find(r => !r.branch && r.diskId === repo.diskId);
    if (!base || !repo.branch) throw Error("Missing root commit");
    const pack = Buffer.from(await branchPack(repo, base.head), "base64");
    await upload(pack, "branch.pack");
    await run("git --git-dir=catalog.git index-pack --stdin < branch.pack; rm branch.pack");
    available.add(repo.head);
  }
  await upload(Buffer.from(JSON.stringify(state)), "seed.json");
  console.log("Starting supervised service");
  const refs = repos.map(r => `git --git-dir=catalog.git update-ref refs/heads/${r.name} ${r.head}`).join("\n");
  const key = "--env-file=/srv/hub/admin.env";
  await run(`mkdir -p data
    ${refs}
    if archil-sandbox services get hub >/dev/null 2>&1; then archil-sandbox services stop hub; fi
    node --input-type=module -e '
      import fs from "node:fs";
      const read = path => JSON.parse(fs.readFileSync(path));
      const seed = read("seed.json");
      const file = "data/state.json";
      if (fs.existsSync(file)) {
        const old = read(file);
        if (old.owner !== seed.owner) process.exit(1);
        for (const field of ["forkTimes", "launchTimes", "createTimes"]) seed[field] = old[field];
        for (const [name, repo] of Object.entries(old.repos)) {
          if (repo.expiresAt) seed.repos[name] = repo;
          else if (seed.repos[name]) Object.assign(seed.repos[name], { likes: repo.likes, downloads: repo.downloads });
        }
        for (const [name, space] of Object.entries(old.spaces)) {
          if (space.expiresAt) seed.spaces[name] = space;
        }
      }
      fs.writeFileSync(file + ".tmp", JSON.stringify(seed));
      fs.renameSync(file + ".tmp", file);
    '
    rmdir data/write.lock 2>/dev/null || true
    rm -rf previous
    if [ -d app ]; then mv app previous; fi
    mv staging app
    if archil-sandbox services get hub >/dev/null 2>&1; then archil-sandbox services delete hub; fi
    archil-sandbox services create hub --tcp-port 4500 --dir /srv/hub/app --env ARCHIL_GIT_URL=${gateway} --env ARCHILHUB_PUBLIC=1 --env ARCHILHUB_MAX_SPACES=10 --env AHUB_PYTHONPATH=/srv/hub/app/python --env AHUB_HOST=0.0.0.0 --env AHUB_DATA_DIR=/srv/hub/data --env AHUB_GIT_DIR=/srv/hub/catalog.git -- node ${key} src/server.js`);
  const hostname = (await sb.listPorts()).find(p => p.port === 4500)?.hostname || await sb.exposePort(4500);
  deployment.url = "https://" + hostname;
  save();
  console.log(deployment.url);
  execFileSync("curl", ["-fsS", "--retry", "6", "--retry-all-errors", "--max-time", "15", deployment.url + "/api/health"]);
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) deploy().catch(e => {
  console.error("Deployment failed", e.status || e.name, e.code || "");
  process.exitCode = 1;
});
