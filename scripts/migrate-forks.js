import { listRepos, migrateFork } from "../src/hub.js";

async function migrate() {
  for (const repo of listRepos()) {
    if (repo.backend !== "disk" || !repo.forkedFrom || repo.branch) continue;
    const migrated = await migrateFork(repo.name);
    if (migrated) console.log(migrated.name, "preserved head", migrated.head);
  }
}

migrate().catch(error => {
  console.error("Migration failed", error.name, error.code, error.status);
  process.exitCode = 1;
});
