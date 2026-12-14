#!/usr/bin/env node
import { stat, readdir, readFile } from "node:fs/promises";
import { basename, isAbsolute, join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import { forkTimings } from "../src/fork-timings.js";
import * as hub from "../src/hub.js";

const help = `ArchilHub · models, datasets, and Spaces on Archil

  ahub deploy
  ahub repo create <model|dataset|space> <name>
  ahub upload <repo> <path...> [-m <message>]
  ahub ls <repo> [directory]
  ahub fork <repo> <newname>
  ahub finetune <repo>
  ahub experiment
  ahub clone <repo> [directory]
  ahub push <repo> [directory]
  ahub dataset head <repo> [file] [-n 10]
  ahub space up <repo>
  ahub space dup <space> [newname]
  ahub space down <space>
  ahub space status <space>
  ahub space logs <space>

Limits: ARCHILHUB_SANDBOX_CAP (20 active), ARCHILHUB_MAX_SPACES (10 owned).`;

const duration = (ms) => `${ms} ms (${(ms / 1000).toFixed(2)} s)`;
const size = (bytes) => bytes >= 1024 ** 2 ? `${(bytes / 1024 ** 2).toFixed(2)} MiB` :
  bytes >= 1024 ? `${(bytes / 1024).toFixed(1)} KiB` : `${bytes} B`;
const presence = (args, min, max = min) => {
  if (args.length < min || args.length > max) throw new Error("Wrong number of arguments. Run ahub --help.");
};

async function collect(path, base, files) {
  const info = await stat(path);
  if (info.isDirectory()) {
    for (const entry of await readdir(path, { withFileTypes: true })) {
      if (entry.name === ".git" || entry.name === ".hf-data" || entry.isSymbolicLink()) continue;
      await collect(join(path, entry.name), base, files);
    }
  } else if (info.isFile()) {
    const name = relative(base, path).split("\\").join("/");
    files.push({ path: name || basename(path), content: await readFile(path), mode: info.mode & 0o111 ? "100755" : "100644" });
  } else {
    throw new Error("Only regular files and directories can be uploaded.");
  }
}

async function main() {
  const { positionals: [command, ...args], values } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: "boolean", short: "h" }, n: { type: "string", short: "n" },
      message: { type: "string", short: "m" }, "allow-second": { type: "boolean" },
    },
  });
  if (values.help || !command) return console.log(help);
  switch (command) {
    case "experiment": {
      presence(args, 0);
      const run = await hub.experiment(({ message, trial }) => {
        if (message) return console.log(message);
        const accuracy = n => `${n}/${trial.total} (${(100 * n / trial.total).toFixed(2)}%)`;
        console.log(`Base ${accuracy(trial.base)} · lr ${trial.rate} ${accuracy(trial.correct)}`);
        console.log(`Fork ${trial.forkMs} ms · train ${trial.trainMs} ms · evaluate ${trial.evalMs} ms · commit ${trial.commitMs} ms`);
      });
      return console.log(`Recommended ${run.best} · base unchanged at ${run.head} · ${run.elapsedMs} ms`);
    }
    case "finetune":
      presence(args, 1);
      return console.log(await hub.fineTune(args[0]));
    case "deploy":
      presence(args, 0);
      return (await import("../scripts/deploy.js")).deploy();
    case "repo": {
      presence(args, 3);
      if (args[0] !== "create") throw new Error("Use ahub repo create.");
      const repo = await hub.createRepo(args[1], args[2]);
      return console.log(`Created ${repo.type} ${repo.name} on Archil (${repo.backend === "hosted" ? "hosted Git" : "disk Git"}).`);
    }
    case "upload": {
      presence(args, 2, 1001);
      const [repo, ...paths] = args;
      const files = [];
      for (const input of paths) {
        const absolute = resolve(input);
        const fromCwd = relative(process.cwd(), absolute);
        const base = isAbsolute(input) || fromCwd === ".." || fromCwd.startsWith("../") ? join(absolute, "..") : process.cwd();
        await collect(absolute, base, files);
      }
      const result = await hub.uploadFiles(repo, files, values.message);
      return console.log(`Committed ${files.length} file(s), ${size(files.reduce((sum, file) => sum + file.content.length, 0))} · ${result.commit.slice(0, 10)}`);
    }
    case "ls": {
      presence(args, 1, 2);
      const entries = await hub.listTree(...args);
      if (!entries.length) return console.log("Directory is empty.");
      for (const entry of entries) console.log(`${entry.type === "tree" ? "directory" : entry.size === null ? entry.type : size(entry.size)}\t${entry.path}`);
      return;
    }
    case "fork": {
      presence(args, 2);
      const repo = await hub.forkRepo(...args);
      const method = repo.branch ? "Archil copy-on-write branch" : "Archil Git fork";
      console.log(`Forked ${repo.forkedFrom} → ${repo.name} in ${duration(repo.forkMs)} (${method}).`);
      if (repo.branch) console.log(forkTimings);
      return;
    }
    case "clone": {
      presence(args, 1, 2);
      await hub.cloneRepo(...args);
      return console.log(`Cloned ${hub.repoName(args[0])} → ${args[1] || hub.repoName(args[0])}`);
    }
    case "push": {
      presence(args, 1, 2);
      const commit = await hub.pushRepo(...args);
      return console.log(`Pushed ${hub.repoName(args[0])} · ${commit.slice(0, 10)}`);
    }
    case "dataset": {
      presence(args, 2, 3);
      if (args[0] !== "head") throw new Error("Use ahub dataset head.");
      const result = await hub.viewDataset(args[1], { file: args[2], limit: values.n ?? 10 });
      console.log(`${result.file} · ${result.total.toLocaleString()} rows · first ${result.rows.length}`);
      return console.table(result.rows, result.columns);
    }
    case "space": {
      presence(args, 2, 3);
      const [operation, name, newName] = args;
      if (newName && operation !== "dup") throw new Error("Only space dup accepts a new name.");
      switch (operation) {
        case "up": {
          const space = await hub.startSpace(name);
          return console.log(`${space.name} live in ${duration(space.readyMs)} · ${space.url}`);
        }
        case "dup": {
          const space = await hub.duplicateSpace(name, { name: newName });
          return console.log(`Duplicated ${name} → ${space.name} in ${duration(space.computeMs)} · live in ${duration(space.readyMs)} · ${space.url}`);
        }
        case "down": {
          const space = await hub.stopSpace(name);
          return console.log(`${space.name} stopped.`);
        }
        case "status": {
          const space = await hub.spaceStatus(name);
          return console.log([space.name, space.status, space.url].filter(Boolean).join(" · "));
        }
        case "logs": return console.log(await hub.spaceLogs(name));
        default: throw new Error("Use ahub space up, dup, down, status, or logs.");
      }
    }
    default: throw new Error("Unknown command. Run ahub --help.");
  }
}

main().catch((error) => {
  if (process.argv[2] === "deploy") { console.error("Deployment failed", error.status || error.name); process.exitCode = 1; return; }
  const detail = error.constructor === Error ? error.message : error.code || error.name;
  console.error(`ahub: ${detail}`);
  process.exitCode = 1;
});
