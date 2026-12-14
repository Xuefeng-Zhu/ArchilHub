import { forkTimings } from "../../src/fork-timings.js";
import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import ReactMarkdown from "react-markdown";
import { parse as parseYaml } from "yaml";
import {
  ArrowDownToLine, ArrowLeft, ArrowRight, ArrowUpRight, Box, ChevronLeft, ChevronRight,
  Database, File, FileText, Folder, GitCommitHorizontal, GitFork, Heart, Layers3, Play,
  Search, Square, Terminal, X,
} from "lucide-react";
import "./style.css";

const groups = {
  model: { label: "Models", one: "Model", icon: Box },
  dataset: { label: "Datasets", one: "Dataset", icon: Database },
  space: { label: "Spaces", one: "Space", icon: Layers3 },
};
const number = new Intl.NumberFormat();
const date = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" });
const timing = (ms) => ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${ms} ms`;
const repoUrl = (name) => `/repo/${encodeURIComponent(name)}`;
const repoApi = (name, suffix = "") => `/api/repos/${encodeURIComponent(name)}${suffix}`;
const spaceApi = (name, suffix = "") => `/api/spaces/${encodeURIComponent(name)}${suffix}`;
const searchUrl = (parameters) => `?${new URLSearchParams(parameters)}`;

async function request(url, options) {
  const response = await fetch(url, options);
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error || "The request failed.");
  return payload;
}

const post = (url, data = {}) => request(url, {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data),
});

function useResource(url, refresh = 0) {
  const [result, setResult] = useState({});
  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    request(url, { signal: controller.signal }).then(
      (data) => setResult({ url, data }),
      (error) => { if (!controller.signal.aborted) setResult({ url, error: error.message }); },
    );
    return () => controller.abort();
  }, [url, refresh]);
  return result.url === url ? result : {};
}

function Brand() {
  return <a href="/" className="brand"><span className="brand-mark"><Layers3 size={20} strokeWidth={2.5} /></span>Archil<span>Hub</span></a>;
}

function Header({ type, initialQuery }) {
  return <header className="top">
    <div className="wrap top-inner">
      <Brand />
      <form action="/" className="global-search">
        <Search size={17} aria-hidden="true" />
        <input aria-label="Search the hub" name="q" defaultValue={initialQuery} placeholder="Search models, datasets, spaces…" />
      </form>
      <nav aria-label="Hub">
        {Object.entries(groups).map(([key, group]) => <a key={key} href={`/?type=${key}`} aria-current={type === key ? "page" : undefined}>{group.label}</a>)}
      </nav>
    </div>
  </header>;
}

function TypeIcon({ type, size = 19 }) {
  const Icon = groups[type].icon;
  return <span className={`type-icon ${type}`}><Icon size={size} aria-hidden="true" /></span>;
}

function Provenance({ fork }) {
  const { data } = useResource(fork.type === "model" && repoApi(fork.name, "/tree"));
  const model = weight(data);
  return <div className="provenance">
    <strong>{fork.forkedFrom} → {fork.branch || fork.name}</strong>
    <p>{fork.expiresAt ? "Temporary Git ref" : fork.branch ? "Checkpoint + branch" : "Git fork"} · {timing(fork.forkMs)}{model && ` · ${fileSize(model.size)} weights`}</p>
    {fork.checkpoint && <p>Checkpoint <code>{fork.checkpoint}</code></p>}
    <small>{forkTimings}</small>
  </div>;
}

function Widget({ fork }) {
  return <div className="hero-widget">
    <div className="widget-heading"><GitFork size={17} /> Copy-on-write forks</div>
    {fork && <Provenance fork={fork} />}
    <div className="widget-footer">
      {fork ? <><a href={repoUrl(fork.name)}>View measured fork <ArrowUpRight size={14} /></a></> : <span>Fork a repo to see its live timing.</span>}
    </div>
  </div>;
}

function Card({ repo }) {
  return <a className="repo-card" href={repoUrl(repo.name)}>
    <div className="card-top"><TypeIcon type={repo.type} /><span className="kind">{groups[repo.type].one}</span><ArrowUpRight size={17} className="card-arrow" /></div>
    <h3>{repo.title}</h3>
    <p>{repo.description || repo.name}</p>
    <div className="card-meta">
      {repo.task && <span className="chip">{repo.task}</span>}
      <span>{date.format(new Date(repo.updatedAt))}</span>
    </div>
    <div className="card-counts"><span title="Likes"><Heart size={15} /> {number.format(repo.likes)}</span><span title="Downloads"><ArrowDownToLine size={15} /> {number.format(repo.downloads)}</span></div>
  </a>;
}

const featured = ["hf-signal-mini", "hf-diamonds", "hf-mood-meter"];
const visible = repo => !/^hf-public-|test/i.test(repo.name);

function Family({ repo, childrenByName }) {
  const forks = childrenByName.get(repo.name) || [];
  return <div className="family">
    <Card repo={repo} />
    {forks.length ? <details><summary>{forks.length} {forks.length === 1 ? "fork" : "forks"}</summary>
      {forks.map(child => <Family key={child.name} repo={child} childrenByName={childrenByName} />)}
    </details> : <small>0 forks</small>}
  </div>;
}

function Catalog({ type, query }) {
  const { data: repos, error } = useResource("/api/repos");
  const [sort, setSort] = useState("");
  const [task, setTask] = useState("");
  const [license, setLicense] = useState("");
  const options = key => [...new Set((repos || []).map(repo => repo[key]).filter(Boolean))].sort();
  const matches = (repo) => [repo.name, repo.title, repo.description, repo.task].some((value) => value?.toLowerCase().includes(query.toLowerCase()));
  const filtered = (repos || []).filter((repo) => (!type || type === repo.type) && (!task || repo.task === task) && (!license || repo.license === license) && matches(repo) && (query || visible(repo)));
  if (sort) filtered.sort((a,b) => b[sort] - a[sort]);
  const names = new Set(filtered.map(repo => repo.name));
  const childrenByName = new Map();
  const roots = filtered.filter(repo => {
    if (!names.has(repo.forkedFrom)) return true;
    if (!childrenByName.has(repo.forkedFrom)) childrenByName.set(repo.forkedFrom, []);
    childrenByName.get(repo.forkedFrom).push(repo);
    return false;
  });
  const rank = repo => featured.includes(repo.name) ? featured.indexOf(repo.name) : featured.length;
  if (!sort) roots.sort((a, b) => rank(a) - rank(b));
  const latestFork = (repos || []).filter(visible).sort((a,b) => b.createdAt.localeCompare(a.createdAt)).find((repo) => Number.isFinite(repo.forkMs) && (repo.branch || repo.backend === "hosted"));
  return <main className="wrap">
    <section className="hero">
      <div className="hero-main">
        <p className="hero-label"><span className="dot" /> AI assets on Archil</p>
        <h1>Build on each<br />other’s work.</h1>
        <p>Explore models, open datasets, and run interactive Spaces. Fork a repository to start your own version.</p>
      </div>
      <Widget fork={latestFork} />
    </section>
    <section className="catalog">
      <div className="section-title"><h2>{query ? `Search results for “${query}”` : "Explore the hub"}</h2>{repos && <span>{number.format(filtered.length)} repositories</span>}</div>
      <div className="tabs" aria-label="Repository types">
        {[["", "All repos"], ...Object.entries(groups).map(([key, group]) => [key, group.label])].map(([key, label]) => (
          <a key={key} className={type === key ? "selected" : ""} href={searchUrl({ ...(key ? { type: key } : {}), ...(query ? { q: query } : {}) })}>{label}</a>
        ))}
      </div>
      <div className="filters">
        <select className="button" aria-label="Sort repositories" value={sort} onChange={e => setSort(e.target.value)}>
          <option value="">Featured</option><option value="likes">Most liked</option><option value="downloads">Most downloaded</option>
        </select>
        <select className="button" aria-label="Filter by task" value={task} onChange={e => setTask(e.target.value)}>
          <option value="">All tasks</option>{options("task").map(value => <option key={value}>{value}</option>)}
        </select>
        <select className="button" aria-label="Filter by license" value={license} onChange={e => setLicense(e.target.value)}>
          <option value="">All licenses</option>{options("license").map(value => <option key={value}>{value}</option>)}
        </select>
      </div>
      {error ? <Notice error>{error}</Notice> : !repos ? <Notice>Loading repositories…</Notice>
        : filtered.length ? <div className="grid-cards">{roots.map(repo => <Family key={repo.name} repo={repo} childrenByName={childrenByName} />)}</div>
        : <Notice>{query ? "No repositories match your search." : "No repositories in this category yet."}</Notice>}
    </section>
  </main>;
}

function Notice({ children, error = false }) {
  return <div className={`notice${error ? " error" : ""}`} role={error ? "alert" : undefined}>{children}</div>;
}

function splitCard(raw) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(raw);
  if (!match) return { markdown: raw, metadata: {} };
  try {
    const metadata = parseYaml(match[1]);
    return { markdown: raw.slice(match[0].length), metadata: metadata && typeof metadata === "object" ? metadata : {} };
  } catch {
    return { markdown: raw, metadata: {} };
  }
}

function MarkdownCard({ repo }) {
  const { data, error } = useResource(repoApi(repo.name, "/card"));
  if (error) return <Notice error>{error}</Notice>;
  if (!data) return <Notice>Loading card…</Notice>;
  if (!data.markdown) return <Notice>This repository has no README yet.</Notice>;
  const { markdown, metadata } = splitCard(data.markdown);
  return <section className="panel">
    <div className="panel-heading"><FileText size={18} /> README.md</div>
    {Object.keys(metadata).length > 0 && <dl className="metadata">{Object.entries(metadata).map(([key, value]) =>
      <div key={key}><dt>{key.replaceAll("_", " ")}</dt><dd>{Array.isArray(value) && value.every((item) => typeof item !== "object") ? value.join(", ") : typeof value === "object" ? JSON.stringify(value) : String(value)}</dd></div>)}</dl>}
    <div className="markdown"><ReactMarkdown>{markdown}</ReactMarkdown></div>
  </section>;
}

function fileSize(size) {
  if (size === null || size === undefined) return "";
  if (size < 1024) return `${size} B`;
  if (size < 1024 ** 2) return `${(size / 1024).toFixed(1)} KiB`;
  return `${(size / 1024 ** 2).toFixed(1)} MiB`;
}

function Files({ repo }) {
  const folder = new URLSearchParams(location.search).get("folder") || "";
  const setFolder = folder => location.assign(searchUrl({ tab: "files", folder }));
  const { data, error } = useResource(repoApi(repo.name, `/tree${searchUrl({ path: folder })}`));
  const crumbs = folder ? folder.split("/") : [];
  return <section className="panel">
    <div className="panel-heading breadcrumbs">
      <span className="chip">{repo.defaultBranch}</span>
      <button onClick={() => setFolder("")}>Files</button>
      {crumbs.map((crumb, index) => <React.Fragment key={index}><ChevronRight size={14} /><button onClick={() => setFolder(crumbs.slice(0, index + 1).join("/"))}>{crumb}</button></React.Fragment>)}
    </div>
    {error ? <Notice error>{error}</Notice> : !data ? <Notice>Loading files…</Notice> : !data.length ? <Notice>This directory is empty.</Notice> :
      <div>{data.map((entry) => <div className="file-row" key={entry.path}>
        {entry.type === "tree" ? <button onClick={() => setFolder(entry.path)}><Folder size={17} /> {entry.name}</button>
          : repo.type === "dataset" && /[.](csv|jsonl|ndjson)$/i.test(entry.name)
          ? <a className="viewer" href={searchUrl({ tab: "dataset", file: entry.path })}><File size={17} />{entry.name}</a>
          : <span><File size={17} /> {entry.name}</span>}
        <span className="file-size">{fileSize(entry.size)}</span>
        {entry.type === "blob" && <a aria-label={`Download ${entry.name}`} title={`Download ${entry.name}`} href={repoApi(repo.name, `/download${searchUrl({ path: entry.path })}`)}><ArrowDownToLine size={18} /></a>}
      </div>)}</div>}
  </section>;
}

function Commits({ repo }) {
  const { data, error } = useResource(repoApi(repo.name, "/commits"));
  return <section className="panel">
    <div className="panel-heading"><GitCommitHorizontal size={19} /> Commit history</div>
    {error ? <Notice error>{error}</Notice> : !data ? <Notice>Loading history…</Notice> : !data.length ? <Notice>No commits yet.</Notice> :
      data.map((commit) => <div className="commit-row" key={commit.oid}>
        <GitCommitHorizontal size={18} /><div><strong>{commit.message.split("\n")[0]}</strong><p>{commit.author} {commit.date ? ` · ${date.format(new Date(commit.date))}` : ""}</p></div><code>{commit.oid.slice(0, 8)}</code><Copy value={commit.oid} label="Copy hash" />
      </div>)}
  </section>;
}

function Dataset({ repo, initialFile }) {
  const [file, setFile] = useState(initialFile);
  const [input, setInput] = useState(initialFile);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const { data, error } = useResource(repoApi(repo.name, `/dataset${searchUrl({ page, q: query, ...(file ? { file } : {}) })}`));
  const pages = data ? Math.max(1, Math.ceil(data.total / data.limit)) : 1;
  return <section className="panel">
    <div className="panel-heading dataset-controls">
      <form onSubmit={(event) => { event.preventDefault(); setFile(input.trim()); setPage(1); }}>
        <label htmlFor="dataset-file">Dataset file</label>
        <input id="dataset-file" placeholder={data?.file || "Default CSV or JSONL"} value={input} onChange={(event) => setInput(event.target.value)} />
        <button className="button">Open</button>
      </form>
      <form onSubmit={(event) => { event.preventDefault(); setQuery(new FormData(event.target).get("query")); setPage(1); }}>
        <input aria-label="Search rows" name="query" placeholder="Search rows…" />
        <button aria-label="Search rows" className="button"><Search size={17} /></button>
      </form>
    </div>
    {error ? <Notice error>{error}</Notice> : !data ? <Notice>Loading the dataset from Archil…</Notice> : <>
      <div className="dataset-summary"><strong>{data.file}</strong><span>{number.format(data.total)} rows</span></div>
      <details className="stats"><summary>Column statistics</summary>
        <ul>{data.stats.map((stat) => <li key={stat.name}><strong>{stat.name}</strong><span>{number.format(stat.distinct)} distinct · {number.format(stat.missing)} missing{stat.min !== undefined && ` · ${stat.min} to ${stat.max}`}</span></li>)}</ul>
      </details>
      <div className="table-overflow"><table><thead><tr>{data.columns.map((column) => <th key={column} scope="col">{column}</th>)}</tr></thead>
        <tbody>{data.rows.map((row, index) => <tr key={index}>{data.columns.map((column) => {
          const value = Object.hasOwn(row, column) ? row[column] : null;
          return <td key={column}>{value == null ? "—" : typeof value === "object" ? JSON.stringify(value) : String(value)}</td>;
        })}</tr>)}</tbody></table></div>
      {!data.rows.length && <Notice>No rows match your search.</Notice>}
      <div className="pagination"><span>Page {page} of {number.format(pages)}</span><button className="button" disabled={page <= 1} onClick={() => setPage(page - 1)}><ChevronLeft size={17} /> Previous</button><button className="button" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next <ChevronRight size={17} /></button></div>
    </>}
  </section>;
}

function Space({ repo, toast }) {
  const [revision, refresh] = useState(0);
  const { data: status, error } = useResource(spaceApi(repo.name), revision);
  useEffect(() => {
    const update = () => refresh(n => n + 1);
    window.addEventListener("focus", update);
    return () => window.removeEventListener("focus", update);
  }, []);
  const data = status || (error && { name: repo.name, status: "unknown", publicDemo: repo.publicDemo });
  const [busy, setBusy] = useState(false);
  const [logs, setLogs] = useState(null);
  const action = async (name, operation) => {
    setBusy(true);
    try {
      const result = await post(spaceApi(name, `/${operation}`));
      if (operation === "duplicate") toast({ message: `Duplicate live in ${timing(result.readyMs)} (sandbox fork ${timing(result.computeMs)}).`, href: result.url, label: "Open duplicate" });
      else if (operation === "up") toast({ message: `Space live in ${timing(result.readyMs)}.`, href: result.url, label: "Open Space" });
      else toast({ message: "Space stopped." });
      if (operation === "down" && name === repo.name) setLogs(null);
    } catch (cause) {
      toast({ message: cause.message, error: true });
    } finally {
      refresh((value) => value + 1);
      setBusy(false);
    }
  };
  if (!data) return <Notice>Checking Space status…</Notice>;
  const running = data.status === "running" && data.url;
  const hasSandbox = data.sandboxId || data.reserved;
  return <section className="panel">
    {error && <Notice error>{error} <button className="button" onClick={() => refresh(n => n + 1)}>Retry status</button></Notice>}
    <div className="panel-heading space-toolbar">
      <span className="space-status"><i className={running ? "live" : ""} /> {data.status}</span>
      {running && <a className="button" href={data.url} target="_blank" rel="noreferrer">Open app <ArrowUpRight size={17} /></a>}
      {!error && !data.publicDemo && (hasSandbox ? <button className="button" disabled={busy} onClick={() => action(repo.name, "down")}><Square size={16} /> {data.cleanupFailed ? "Retry cleanup" : data.status === "missing" ? "Clear missing Space" : "Stop Space"}</button>
        : <button className="button primary" disabled={busy} onClick={() => action(repo.name, "up")}><Play size={16} /> Start Space</button>)}
      {running && data.canDuplicate && <button className="button primary" disabled={busy} onClick={() => action(repo.name, "duplicate")}><GitFork size={18} /> Duplicate this Space</button>}
      {running && !data.publicDemo && <button className="button" disabled={busy} onClick={async () => {
        try { setLogs((await request(spaceApi(repo.name, "/logs"))).logs || "No service output yet."); }
        catch (cause) { toast({ message: cause.message, error: true }); }
      }}><Terminal size={17} /> Logs</button>}
    </div>
    {busy && <Notice>Waiting for Archil…</Notice>}
    {data.publicDemo && !data.canDuplicate && <Notice>Duplicate runs from the CLI/operator console. Measured 3.1 s to ready on Dec 14, 2026. Mood Meter inherited count 1, then advanced to 2 while the original stayed at 1.</Notice>}
    {running && data.canDuplicate && repo.name === "hf-mood-meter" && <Notice>Score once on the original, duplicate, then score only on the copy. Compare the prediction counts below.</Notice>}
    <div className="runtimes">
      {[data, ...(data.duplicates || [])].map((space, i) => <div key={space.name}>
        <div className="file-row"><strong>{i ? "Copy" : "Original"} · {space.name}</strong>
          <span>{space.status}{space.readyMs != null && space.status === "running" && ` in ${timing(space.readyMs)}`}</span>
          {i > 0 && space.url && <a href={space.url} target="_blank" rel="noreferrer">Open</a>}
          {i > 0 && !data.publicDemo && <button className="button" disabled={busy} onClick={() => action(space.name, "down")}>{space.cleanupFailed ? "Retry cleanup" : space.status === "running" ? "Stop copy" : "Clear copy"}</button>}
        </div>
        {space.status === "running" && space.url ? <iframe className="space-frame" src={space.url} title={space.name} sandbox="allow-forms allow-scripts allow-same-origin" /> :
          !i && !data.publicDemo && repo.name === "hf-mood-meter" && repo.backend === "disk" ? <>
            <Notice>Serverless preview · Each submission runs on Archil.</Notice>
            <iframe className="space-frame" src={spaceApi(repo.name, "/preview")} title="Serverless Mood Meter" sandbox="allow-forms" />
          </> : <Notice>{data.publicDemo ? "The operator needs to restart this Space." : "Start this Space to open its app."}</Notice>}
      </div>)}
    </div>
    {logs !== null && <pre className="logs">{logs}</pre>}
  </section>;
}

const notePath = "notes/experiment.md";
const weight = tree => tree?.find(entry => entry.type === "blob" && /[.](safetensors|bin|gguf)$/i.test(entry.name));

function TreeEvidence({ name, refresh, report }) {
  const root = useResource(repoApi(name, "/tree?refresh=" + refresh));
  const hasNotes = root.data?.some(item => item.type === "tree" && item.name === "notes");
  const notes = useResource(hasNotes && repoApi(name, "/tree?path=notes&refresh=" + refresh));
  const note = notes.data?.find(item => item.path === notePath);
  const model = weight(root.data);
  const loaded = root.data && (!hasNotes || notes.data);
  useEffect(() => { report(loaded ? { model, note } : null); }, [loaded, model, note, report]);
  return <div>
    <a href={repoUrl(name) + "?tab=commits"}>{name} history</a>
    {root.error || notes.error ? <Notice error>{root.error || notes.error}</Notice> : !loaded ? <p>Checking files…</p> : <>
      <p>{model ? model.name + " · " + fileSize(model.size) : "No root weight file"}</p>
      <code>{model?.oid}</code>
      <p>{note ? <a href={repoApi(name, "/download?path=" + notePath)}>{notePath}</a> : "No experiment note"}</p>
    </>}
  </div>;
}

function Comparison({ repo, toast }) {
  const [parent, setParent] = useState(null);
  const [child, setChild] = useState(null);
  const [busy, setBusy] = useState(false);
  const [revision, refresh] = useState(0);
  async function add(event) {
    event.preventDefault();
    setBusy(true);
    try {
      const content = new FormData(event.currentTarget).get("note").trim();
      await post(repoApi(repo.name, "/upload"), { files: [{ path: notePath, content }], message: "Add experiment note" });
      refresh(n => n + 1);
    } catch (error) { toast({ error: true, message: error.message }); }
    finally { setBusy(false); }
  }
  return <section className="panel evidence">
    <h2>Compare files</h2>
    <div className="comparison">
      <TreeEvidence name={repo.forkedFrom} refresh={revision} report={setParent} />
      <TreeEvidence name={repo.name} refresh={revision} report={setChild} />
    </div>
    {parent?.model?.oid && child?.model && <strong>{parent.model.oid === child.model.oid ? "Matching weight blob IDs" : "Weight blob IDs differ"}</strong>}
    {child && !child.note && (!repo.publicDemo || repo.expiresAt) && <form className="fork-form" onSubmit={add}>
      <input name="note" aria-label="Experiment note" required pattern=".*\S.*" maxLength={500} placeholder="What will you try on this fork?" />
      <button className="button primary" disabled={busy}>Add experiment note</button>
    </form>}
  </section>;
}

function Copy({ value, label = "Copy" }) {
  const [state, setState] = useState("");
  return <button className="button" onClick={async () => {
    try { await navigator.clipboard.writeText(value); setState("Copied"); }
    catch { setState("Clipboard unavailable"); }
    setTimeout(() => setState(""), 2000);
  }}>{state || label}</button>;
}

// Git blob IDs of the verified Signal Mini release, including its tokenizer.
const signalFiles = {
  "config.json": "b57fe5dfcb8ec3f9bab35ed427c3434e3c7dd1ba",
  "model.safetensors": "5313b50205da6dcde2d9bf93d7881abcd22b2883",
  "tokenizer_config.json": "3ed34255a7cb8e6706a8bb21993836e99e7b959f",
  "vocab.txt": "fb140275c155a9c7c5a3b3e0e77a9e839594a938",
};

function UseModel({ repo }) {
  const { data } = useResource(repoApi(repo.name, "/tree"));
  const compatible = data && Object.entries(signalFiles).every(([name, oid]) =>
    data.some(file => file.name === name && file.oid === oid));
  const commands = `node bin/ahub.js clone ${repo.name} ./${repo.name}
cd ${repo.name}` + (compatible ? `
python - <<'PYTHON'
from transformers import pipeline
classify = pipeline("text-classification", model=".", tokenizer=".")
print(classify("A witty, beautifully acted comedy."))
PYTHON` : "");
  return <details className="panel evidence">
    <summary>Use this model</summary>
    {repo.expiresAt ? <p>Temporary public refs are available through Files and versions. Clone the permanent source from its operator workspace.</p> : <>
      <p>Run from the prepared hub workspace.{compatible && " Install PyTorch and Transformers first."}</p>
      <pre className="logs">{commands}</pre>
      <Copy value={commands} label="Copy commands" />
    </>}
  </details>;
}

function RepoPage({ name, toast }) {
  const { data: repo, error } = useResource(repoApi(name));
  const params = new URLSearchParams(location.search);
  const selected = params.get("tab");
  const likeKey = "liked:" + name;
  const [liked, setLiked] = useState(() => {
    try { return Boolean(localStorage.getItem(likeKey)); } catch { return false; }
  });
  const [forking, setForking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [likes, setLikes] = useState(null);
  if (error) return <main className="wrap detail"><Notice error>{error}</Notice><a href="/">Back to the hub</a></main>;
  if (!repo) return <main className="wrap detail"><Notice>Loading repository…</Notice></main>;
  const tabs = {
    ...(repo.type === "space" ? { app: "App" } : repo.type === "dataset" ? { dataset: "Dataset viewer" } : {}),
    card: `${groups[repo.type].one} card`, files: "Files and versions", commits: "Commits",
  };
  const tab = Object.hasOwn(tabs, selected) ? selected : Object.keys(tabs)[0];
  const forkAction = async (event) => {
    event.preventDefault();
    setBusy(true);
    try {
      const result = await post(repoApi(repo.name, "/fork"), { name: new FormData(event.target).get("name") });
      setForking(false);
      const message = result.expiresAt ? `Temporary Git fork created in ${timing(result.forkMs)}. Expires in two hours.` : result.branch
        ? `Archil copy-on-write branch created in ${timing(result.forkMs)}. ${forkTimings}`
        : `Archil Git repository forked in ${timing(result.forkMs)}.`;
      toast({ message, href: repoUrl(result.name), label: "View fork" });
    } catch (cause) {
      toast({ message: cause.message, error: true });
    } finally {
      setBusy(false);
    }
  };
  return <main className="wrap detail">
    <a href={`/?type=${repo.type}`} className="back"><ArrowLeft size={17} /> {groups[repo.type].label}</a>
    <div className="repo-heading">
      <div><div className="repo-title"><TypeIcon type={repo.type} size={23} /><h1>{repo.title}</h1></div>
        <div className="repo-sub"><code>{repo.name}</code><Copy value={repo.name} label="Copy ID" />{repo.task && <span className="chip">{repo.task}</span>}
          {repo.forkedFrom && <a href={repoUrl(repo.forkedFrom)}><GitFork size={15} /> {repo.forkedFrom}</a>}
        </div>
        {repo.description && <p>{repo.description}</p>}
      </div>
      <div className="repo-actions">
        <button className="button" disabled={liked} aria-pressed={liked} onClick={async () => {
          setLiked(true);
          try {
            setLikes((await post(repoApi(repo.name, "/like"))).likes);
            try { localStorage.setItem(likeKey, "1"); } catch { /* Session only */ }
          } catch (cause) { setLiked(false); toast({ message: cause.message, error: true }); }
        }}><Heart size={17} fill={liked ? "currentColor" : "none"} /> {liked ? "Liked" : "Like"} {number.format(likes ?? repo.likes)}</button>
        <button className="button primary" aria-expanded={forking} onClick={() => setForking(!forking)}><GitFork size={18} /> Fork</button>
      </div>
    </div>
    {Number.isFinite(repo.forkMs) && <Provenance fork={repo} />}
    {repo.type === "model" && repo.forkedFrom && <Comparison repo={repo} toast={toast} />}
    {repo.type === "model" && <UseModel repo={repo} />}
    {forking && <form className="fork-form" onSubmit={forkAction}><label htmlFor="fork-name">Fork name</label><input id="fork-name" name="name" required pattern="(?=hf-|.{1,45}$)[a-z0-9](?:[a-z0-9\-]{0,46}[a-z0-9])?" title="Up to 48 characters including hf-" defaultValue={`${repo.name.slice(0, 34)}-copy-${crypto.randomUUID().slice(0,8)}`} /><button className="button primary" disabled={busy}>{busy ? "Forking…" : "Create fork"}</button></form>}
    <div className="tabs detail-tabs" aria-label="Repository sections">
      {Object.entries(tabs).map(([key, label]) => <a key={key} aria-current={tab === key ? "page" : undefined} className={tab === key ? "selected" : ""} href={searchUrl({ tab: key })}>{label}</a>)}
    </div>
    {tab === "card" && <MarkdownCard repo={repo} />}
    {tab === "files" && <Files repo={repo} />}
    {tab === "commits" && <Commits repo={repo} />}
    {tab === "dataset" && <Dataset repo={repo} initialFile={params.get("file") || ""} />}
    {tab === "app" && <Space repo={repo} toast={toast} />}
  </main>;
}

function App() {
  const [toast, setToast] = useState(null);
  const params = new URLSearchParams(window.location.search);
  const type = Object.hasOwn(groups, params.get("type")) ? params.get("type") : "";
  const query = (params.get("q") || "").trim();
  const repo = /^\/repo\/([a-z0-9-]+)\/?$/.exec(window.location.pathname);
  return <>
    <Header type={type} initialQuery={query} />
    {repo ? <RepoPage name={repo[1]} toast={setToast} /> : <Catalog type={type} query={query} />}
    <footer className="wrap footer"><Brand /><span>Models, datasets, and Spaces on Archil.</span></footer>
    {toast && <aside className={`toast${toast.error ? " toast-error" : ""}`} role={toast.error ? "alert" : "status"}>
      <div>{toast.message}{toast.href && <a href={toast.href}>{toast.label} <ArrowRight size={16} /></a>}</div>
      <button aria-label="Dismiss" onClick={() => setToast(null)}><X size={18} /></button>
    </aside>}
  </>;
}

createRoot(document.getElementById("root")).render(<App />);
