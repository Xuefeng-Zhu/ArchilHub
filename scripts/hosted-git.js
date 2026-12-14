import { readFileSync } from "node:fs";
import { archil, validateRemote } from "../src/archil-storage.js";
import { getRepo } from "../src/hub.js";

export const installLfs = `if ! test -x tools/usr/bin/git-lfs; then
  curl -fsSL https://deb.debian.org/debian/pool/main/g/git-lfs/git-lfs_3.6.1-1+deb13u1_amd64.deb -o lfs.deb
  echo "fcb3e7a6c042e70fc541d05b163c88fffd3364d509c961e83dec881e7cda5bca  lfs.deb" | sha256sum -c -
  dpkg-deb -x lfs.deb tools; rm lfs.deb
fi`;

// Basic auth can fail behind the workspace proxy. Only use the existing owner-checked
// hub sandbox, where the original checkpoint is already mounted read-only.
export async function sandboxGit(remote, digest, push) {
  const load = name => JSON.parse(readFileSync(`.hf-data/${name}.json`));
  const labels = { archilhub: load("state").owner };
  const name = "archilhub-web";
  const id = load("deploy").sandboxId;
  const sb = (await archil.sandboxes.list({ name, labels })).find(s =>
    s.id === id && s.name === name && s.labels?.archilhub === labels.archilhub && s.status === "running");
  if (!sb) throw Error("Running hub sandbox required");
  const source = getRepo("hf-signal-mini");
  const { env } = await archil.git.tokens.credentials(remote, { scope: push ? "write" : "read", ttlSeconds: 600 });
  const result = await sb.exec(`set -eu
    umask 077
    cd /srv/hub
    ${installLfs}
    export PATH="$PWD/tools/usr/bin:$PATH" GIT_TERMINAL_PROMPT=0
    work=$(mktemp -d)
    trap 'rm -rf "$work"' EXIT
    cd "$work"
    start=$(date +%s%3N)
    git -c credential.helper= clone "$REMOTE" checkout
    cd checkout
    git lfs install --local
    ${push ? `
      git --git-dir="/mnt/$DISK/hub.git" cat-file blob "$HEAD_OID:model.safetensors" > model.safetensors
      echo "$DIGEST  model.safetensors" | sha256sum -c -
      git lfs track model.safetensors
      git add .gitattributes model.safetensors
      git -c user.name=ArchilHub -c user.email=hub@archilhub.local commit -m "Track Signal Mini weights with Git LFS"
      start=$(date +%s%3N)
      git -c credential.helper= push origin HEAD:main
    ` : 'git -c credential.helper= lfs pull'}
    echo "elapsed=$(( $(date +%s%3N) - start ))"
    echo "$DIGEST  model.safetensors" | sha256sum -c -
  `, { timeoutSeconds: 300, env: { ...env, REMOTE: validateRemote(remote.remoteUrl),
    DISK: source.diskId, HEAD_OID: source.head, DIGEST: digest } });
  if (result.exitCode) {
    const reason = result.stderr.match(/401|403|404|413|502|503|timeout|certificate|not found|authentication|hash mismatch|batch response|permission denied/ig);
    throw Error("Sandbox Git failed " + result.exitCode + " " + (reason || []).join(" "));
  }
  console.log(push ? "Sandbox LFS push" : "Sandbox clone including LFS", result.stdout.match(/elapsed=(\d+)/)[1], "ms");
}
