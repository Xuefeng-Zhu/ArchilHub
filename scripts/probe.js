import { archil } from "../src/archil-storage.js";
import { sandboxCapacity } from "../src/hub.js";

const existingDiskId = process.argv[2];
async function probe(label, fn) {
  try {
    console.log(label, await fn());
  } catch (error) {
    console.log(label, error.code || error.name, error.status || "");
    process.exitCode = 1;
  }
}

await probe("Hosted Git", async () => {
  if (!process.env.ARCHIL_GIT_URL) return "ARCHIL_GIT_URL missing";
  await archil.git.repos.listPage({ limit: 1 });
  return "reachable";
});
await probe("Sandbox count", sandboxCapacity);
if (existingDiskId) {
  await probe("Disk object read, signed download, serverless Git", async () => {
    const disk = await archil.disks.get(existingDiskId);
    const file = "archilhub-probe.txt";
    try {
      await disk.putObject(file, "ArchilHub probe");
      const bytes = await disk.getObject(file);
      const { url } = await disk.share(file, { expiresIn: 60 });
      const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
      const result = await disk.exec("git --version", { baseImage: "node:24-bookworm", timeoutSeconds: 15 });
      return { bytes: bytes.length, download: response.status, git: result.stdout.trim() };
    } finally {
      await disk.deleteObject(file);
    }
  });
}
