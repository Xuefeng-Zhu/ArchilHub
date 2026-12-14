import { compareWeights, weights } from "./weights";
import { forkTimings } from "../../src/fork-timings.js";
import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  ArrowDownToLine, ArrowLeft, ArrowRight, ArrowUpRight, Box, ChevronLeft, ChevronRight,
  Database, File, Folder, GitCommitHorizontal, GitFork, Heart, Layers3, Play,
  Search, Square, Terminal, X, ChevronDown, CornerDownRight, Download, Scale, ListFilter, ArrowDownWideNarrow, Copy as CopyIcon,
} from "lucide-react";
import { Button } from "./components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./components/ui/select";
import "./index.css";

const CardContent = React.lazy(() => import("./card-content"));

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
  return <a href="/" className="flex items-center gap-2 text-xl font-bold tracking-tight text-foreground">
    <svg width="28" height="28" viewBox="0 0 28 28" aria-hidden="true" fill="currentColor">
      <path d="M0 25 11 3h6L6 25Zm10 0 9-18 3 6-6 12Zm10 0 4-8 4 8Z" />
    </svg>ArchilHub
  </a>;
}

function Header({ type, initialQuery }) {
  return <header className="border-b bg-white">
    <div className="wrap top-inner">
      <Brand />
      <form action="/" className="global-search">
        <Search className="absolute left-3 text-secondary" />
        <input type="search" aria-label="Search the hub" name="q" defaultValue={initialQuery} placeholder="Search models, datasets, spaces…" />
      </form>
      <nav aria-label="Hub" className="flex items-center gap-5">
        {Object.entries(groups).map(([key, group]) => <a key={key} href={searchUrlForType(key, initialQuery)} aria-current={type === key ? "page" : undefined}><group.icon />{group.label}</a>)}
      </nav>
    </div>
  </header>;
}

function searchUrlForType(type, query) {
  return "/" + searchUrl({ type, ...(query ? { q: query } : {}) });
}

function TypeIcon({ type }) {
  const Icon = groups[type].icon;
  return <span className="type-icon" title={groups[type].one}><Icon aria-label={groups[type].one} /></span>;
}

function Provenance({ fork }) {
  const { data } = useResource(fork.type === "model" && repoApi(fork.name, "/tree"));
  const bytes = data && weights(data).reduce((sum, file) => sum + file.size, 0);
  return <div className="provenance">
    <p className="flex flex-wrap items-center gap-2">
      <a href={repoUrl(fork.forkedFrom)}>{fork.forkedFrom}</a><ArrowRight />
      <a href={repoUrl(fork.name)}>{fork.branch || fork.name}</a>
    </p>
    <p>{fork.expiresAt ? "Temporary Git ref" : fork.branch ? "Checkpoint + branch" : "Git fork"} <code>{fork.forkMs} ms</code> · {date.format(new Date(fork.createdAt))}{!!bytes && <code> · {fileSize(bytes)} weights</code>}</p>
    {fork.checkpoint && <p>Checkpoint <code>{fork.checkpoint}</code></p>}
    <p className="font-mono text-xs">{forkTimings}</p>
  </div>;
}

const featured = ["hf-signal-mini", "hf-diamonds", "hf-mood-meter", "hf-signal-mini-hosted"];
const backendLabel = repo => repo.expiresAt ? "Temporary Git ref" : repo.backend === "hosted" ? "Archil Git" : "Archil Disk";
const visible = repo => !/^hf-public-|test/i.test(repo.name);

function Family({ repo, childrenByName, nested = false }) {
  const forks = childrenByName.get(repo.name) || [];
  const [open, setOpen] = useState(false);
  return <>
    <div className="repo-row">
      <a className="repo-name" href={repoUrl(repo.name)} title={repo.title}>
        {nested && <CornerDownRight className="text-secondary" />}
        <TypeIcon type={repo.type} />
        <span><span className="font-normal">archil/</span>{repo.name}<small className="block text-secondary font-normal text-xs">{backendLabel(repo)}</small></span>
      </a>
      <span className="task">{repo.task || "—"}</span>
      <time>{date.format(new Date(repo.updatedAt))}</time>
      <span className="metric" title="Downloads"><Download />{number.format(repo.downloads)}</span>
      <span className="metric" title="Likes"><Heart />{number.format(repo.likes)}</span>
      {forks.length ? <button className="metric hover:text-primary" aria-expanded={open} onClick={() => setOpen(!open)} aria-label={`${forks.length} forks of ${repo.name}`}>
        <GitFork />{forks.length}<ChevronDown className={open ? "rotate-180" : ""} />
      </button> : <span className="metric pr-5"><GitFork />0</span>}
    </div>
    {open && forks.map(child => <Family nested key={child.name} repo={child} childrenByName={childrenByName} />)}
  </>;
}

function Filter({ label, value, onChange, entries, icon: Icon }) {
  return <Select value={value || "_"} onValueChange={key => onChange(key === "_" ? "" : key)}>
    <SelectTrigger aria-label={label}><Icon className="text-secondary" /><SelectValue /></SelectTrigger>
    <SelectContent>{entries.map(([key, text]) => <SelectItem value={key} key={key}>{text}</SelectItem>)}</SelectContent>
  </Select>;
}

const signal = "hf-signal-mini";
const tunedSignal = "hf-signal-mini-tune-106a2444";

function ForkDemo() {
  const { data: base, error: loadError } = useResource(repoApi(signal));
  const [fork, setFork] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function create() {
    setBusy(true);
    setError("");
    try {
      setFork(await post(repoApi(signal, "/fork"), { name: "signal-" + crypto.randomUUID().slice(0, 8) }));
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  return <div className="p-5">
    <div className="flex flex-wrap items-center justify-between gap-4">
      <div>
        <h2><a href={repoUrl(signal)}>Signal Mini</a> {fork && <>· Forked in {timing(fork.forkMs)}</>}</h2>
        <p className="mt-1 text-secondary">Share the weight blobs. Add an experiment note to your fork without changing the original.</p>
        {base && <p className="mt-2 text-xs text-secondary">{base.publicDemo ? "Public fork · expires after two hours" : "Operator workspace · creates a permanent branch"}</p>}
      </div>
      {fork ? <Button asChild><a href={repoUrl(fork.name)}>View fork <ArrowRight /></a></Button> :
        <Button variant="default" disabled={busy || !base} onClick={create}><GitFork />{busy ? "Forking…" : "Fork Signal Mini"}</Button>}
    </div>
    {(error || loadError) && <Notice error>{error || loadError}</Notice>}
    {fork && <Comparison repo={{ ...fork, publicDemo: base.publicDemo }} toast={({ message }) => setError(message)} />}
  </div>;
}

function Walkthrough() {
  const [step, setStep] = useState(0);
  return <section className="mb-9">
    <h1 className="text-3xl sm:text-[40px] leading-tight tracking-tight">Fork AI models as easily as you fork code.</h1>
    <p className="mt-2 text-base text-secondary">Start an independent experiment without copying gigabytes of model weights.</p>
    <div className="panel mt-6 overflow-hidden">
      <div className="grid grid-cols-3 border-b bg-muted">
        {[[GitFork, "Fork a model"], [Scale, "Compare models"], [Database, "Explore a dataset"]].map(([Icon, label], i) =>
          <button key={label} aria-pressed={step === i} onClick={() => setStep(i)}
            className="flex flex-col sm:flex-row items-center justify-center gap-2 p-3 font-medium text-secondary hover:text-primary border-b-2 border-transparent aria-pressed:bg-white aria-pressed:text-primary aria-pressed:border-primary focus-visible:-outline-offset-2">
            <Icon />{label}
          </button>)}
      </div>
      <div hidden={step !== 0}><ForkDemo /></div>
      <div hidden={step !== 1}><Inference repo={{ name: signal }} compare /></div>
      <div hidden={step !== 2}><SqlConsole repo={{ name: "hf-diamonds" }} /></div>
    </div>
  </section>;
}

function Catalog({ type, query }) {
  const { data: repos, error } = useResource("/api/repos");
  const [sort, setSort] = useState("");
  const [task, setTask] = useState("");
  const [license, setLicense] = useState("");
  const options = key => [...new Set((repos || []).map(repo => repo[key]).filter(Boolean))].sort();
  const matches = (repo) => ["archil/" + repo.name, repo.title, repo.description, repo.task].some((value) => value?.toLowerCase().includes(query.toLowerCase()));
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
  return <main className="wrap catalog">
    {!type && !query && <Walkthrough />}
    <div className="flex items-center gap-3">
      <h1>{query ? `Results for “${query}”` : type ? groups[type].label : "Repositories"}</h1>
      {repos && <span className="text-secondary font-mono">{filtered.length}</span>}
      {(type || query) && <a href="/">All repositories</a>}
    </div>
    <p className="mt-1 text-secondary">Browse models, datasets and Spaces. Archil forks repositories without copying their files up front.</p>
    <div className="filters">
      <Filter label="Filter by task" icon={ListFilter} value={task} onChange={setTask}
        entries={[["_", "All tasks"], ...options("task").map(v => [v,v])]} />
      <Filter label="Filter by license" icon={Scale} value={license} onChange={setLicense}
        entries={[["_", "All licenses"], ...options("license").map(v => [v,v])]} />
      <Filter label="Sort repositories" icon={ArrowDownWideNarrow} value={sort} onChange={setSort}
        entries={[["_", "Featured"], ["likes","Most liked"], ["downloads","Most downloaded"]]} />
    </div>
    {error ? <Notice error>{error}</Notice> : !repos ? <Notice>Loading repositories…</Notice>
      : filtered.length ? <div className="panel">
        <div className="repo-row row-labels"><span>Repository</span><span>Task</span><span>Updated</span><span>Downloads</span><span>Likes</span><span>Forks</span></div>
        {roots.map(repo => <Family key={repo.name} repo={repo} childrenByName={childrenByName} />)}
      </div> : <Notice>No matching repositories. <a href="/">Clear filters</a></Notice>}
    <section className="mt-8">
      <h2 className="flex gap-2 items-center"><GitFork />Copy-on-write forks</h2>
      {latestFork ? <Provenance fork={latestFork} /> : <p className="font-mono">{forkTimings}</p>}
    </section>
  </main>;
}

function Notice({ children, error = false }) {
  return <div className={`notice${error ? " error" : ""}`} role={error ? "alert" : undefined}>{children}</div>;
}

function MarkdownCard({ repo }) {
  const { data, error } = useResource(repoApi(repo.name, "/card"));
  if (error) return <Notice error>{error}</Notice>;
  if (!data) return <Notice>Loading card…</Notice>;
  if (!data.markdown) return <Notice>This repository has no README yet.</Notice>;
  return <React.Suspense fallback={<Notice>Rendering card…</Notice>}>
    <CardContent data={data} />
  </React.Suspense>;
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
      {crumbs.map((crumb, index) => <React.Fragment key={index}><ChevronRight /><button onClick={() => setFolder(crumbs.slice(0, index + 1).join("/"))}>{crumb}</button></React.Fragment>)}
    </div>
    {error ? <Notice error>{error}</Notice> : !data ? <Notice>Loading files…</Notice> : !data.length ? <Notice>This directory is empty.</Notice> :
      <div><div className="file-row row-labels"><span>Name</span><span>Object ID</span><span className="text-right">Size</span></div>{data.map((entry) => <div className="file-row" key={entry.path}>
        {entry.type === "tree" ? <button onClick={() => setFolder(entry.path)}><Folder /> {entry.name}</button>
          : repo.type === "dataset" && /[.](csv|jsonl|ndjson)$/i.test(entry.name)
          ? <a className="viewer" href={searchUrl({ tab: "dataset", file: entry.path })}><File />{entry.name}</a>
          : <span><File /> {entry.name}</span>}
        <code title={entry.oid}>{entry.oid?.slice(0,8)}</code>
        <span className="file-size">{entry.lfs && "LFS · "}{fileSize(entry.size)}</span>
        {entry.type === "blob" && <a aria-label={`Download ${entry.name}`} title={`Download ${entry.name}`} href={repoApi(repo.name, `/download${searchUrl({ path: entry.path })}`)}><ArrowDownToLine /></a>}
      </div>)}</div>}
  </section>;
}

function Commits({ repo }) {
  const { data, error } = useResource(repoApi(repo.name, "/commits"));
  return <section className="panel">
    <div className="panel-heading"><GitCommitHorizontal /> Commit history</div>
    {error ? <Notice error>{error}</Notice> : !data ? <Notice>Loading history…</Notice> : !data.length ? <Notice>No commits yet.</Notice> :
      data.map((commit) => <div className="commit-row" key={commit.oid}>
        <GitCommitHorizontal /><div><strong>{commit.message.split("\n")[0]}</strong><p>{commit.author} {commit.date ? ` · ${date.format(new Date(commit.date))}` : ""}</p></div><code>{commit.oid.slice(0, 8)}</code><Copy value={commit.oid} label="Copy hash" />
      </div>)}
  </section>;
}

function DataTable({ data, types }) {
  return <div className="table-overflow"><table>
    <thead><tr>{data.columns.map((column, i) => <th key={i} scope="col" data-type={types[i]}>{column}
      <span className="block text-xs text-secondary font-mono font-normal">{types[i]}</span></th>)}</tr></thead>
    <tbody>{data.rows.map((row, index) => <tr key={index}>{data.columns.map((column, i) => {
      const value = Array.isArray(row) ? row[i] : Object.hasOwn(row, column) ? row[column] : null;
      return <td key={i} data-type={types[i]}>{value == null ? "—" : typeof value === "object" ? JSON.stringify(value) : String(value)}</td>;
    })}</tr>)}</tbody>
  </table></div>;
}

function SqlConsole({ repo }) {
  const sample = "SELECT * FROM data LIMIT 10";
  const examples = {
    ...(/diamonds/i.test(repo.name + repo.description) ? {
      "Price by cut": "SELECT cut, round(avg(price), 2) AS average_price, count(*) AS diamonds\nFROM data\nGROUP BY cut\nORDER BY average_price DESC",
    } : {}),
    "First rows": sample, "Row count": "SELECT count(*) AS rows_total FROM data",
  };
  const [sql, setSql] = useState(Object.values(examples)[0]);
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  function edit(value) { setSql(value); setResult(null); setError(""); }
  async function run() {
    setBusy(true);
    edit(sql);
    try { setResult(await post(repoApi(repo.name, "/sql"), { sql })); }
    catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  return <section className="panel">
    <div className="panel-heading">DuckDB <span className="chip">Read only</span>
      <div className="flex flex-wrap gap-2 ml-auto">{Object.entries(examples).map(([title, value]) =>
        <Button key={title} disabled={busy} onClick={() => edit(value)}>{title}</Button>)}</div>
    </div>
    <div className="p-4">
      <textarea className="font-mono text-[13px] leading-6 w-full" rows={5} aria-label="SQL query"
        value={sql} disabled={busy} maxLength={3000} spellCheck={false} onChange={e => edit(e.target.value)} />
      <div className="flex gap-3 items-center"><Button variant="default" disabled={!sql.trim() || busy} onClick={run}>
        <Play />{busy ? "Running…" : "Run query"}</Button>
        <span className="text-secondary text-xs">Query data or file_1, file_2, … · 1,000 rows max · 5 s limit</span>
      </div>
    </div>
    {error && <Notice error>{error}</Notice>}
    {result && <>
      <div className="dataset-summary border-t bg-muted"><strong>{result.truncated ? "First " : ""}{number.format(result.rows.length)} rows · {result.ms} ms</strong>
        <span>{result.views.map(view => view.name + " = " + view.path).join(" · ")}</span></div>
      <DataTable data={result} types={result.types} />
    </>}
  </section>;
}

function Dataset({ repo, initialFile }) {
  const [file, setFile] = useState(initialFile);
  const [input, setInput] = useState(initialFile);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const { data, error } = useResource(repoApi(repo.name, `/dataset${searchUrl({ page, q: query, ...(file ? { file } : {}) })}`));
  const pages = data ? Math.max(1, Math.ceil(data.total / data.limit)) : 1;
  const types = data?.stats.map(stat => {
    if (stat.min !== undefined) return "number";
    if (stat.missing === data.total) return "unknown";
    const values = data.rows.map(row => row[stat.name]).filter(value => value != null && value !== "");
    const kinds = new Set(values.map(value => Array.isArray(value) ? "array" : typeof value));
    return kinds.size > 1 ? "mixed" : kinds.values().next().value || "unknown";
  });
  return <section className="panel">
    <div className="panel-heading dataset-controls">
      <form onSubmit={(event) => { event.preventDefault(); setFile(input.trim()); setPage(1); }}>
        <label htmlFor="dataset-file">Dataset file</label>
        <input id="dataset-file" placeholder={data?.file || "Default CSV or JSONL"} value={input} onChange={(event) => setInput(event.target.value)} />
        <Button>Open</Button>
      </form>
      <form onSubmit={(event) => { event.preventDefault(); setQuery(new FormData(event.target).get("query")); setPage(1); }}>
        <input aria-label="Search rows" name="query" placeholder="Search rows…" />
        <Button aria-label="Search rows"><Search /></Button>
      </form>
    </div>
    {error ? <Notice error>{error}</Notice> : !data ? <Notice>Loading the dataset from Archil…</Notice> : <>
      <div className="dataset-summary"><strong>{data.file}</strong><span>{number.format(data.total)} rows</span></div>
      <details className="stats"><summary>Column statistics</summary>
        <ul>{data.stats.map((stat) => <li key={stat.name}><strong>{stat.name}</strong><span>{number.format(stat.distinct)} distinct · {number.format(stat.missing)} missing{stat.min !== undefined && ` · ${stat.min} to ${stat.max}`}</span></li>)}</ul>
      </details>
      <DataTable data={data} types={types} />
      {!data.rows.length && <Notice>No rows match your search.</Notice>}
      <div className="pagination"><span>Page {page} of {number.format(pages)}</span><Button disabled={page <= 1} onClick={() => setPage(page - 1)}><ChevronLeft /> Previous</Button><Button disabled={page >= pages} onClick={() => setPage(page + 1)}>Next <ChevronRight /></Button></div>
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
    {error && <Notice error>{error} <Button onClick={() => refresh(n => n + 1)}>Retry status</Button></Notice>}
    {!data.publicDemo || (running && data.canDuplicate) ? <div className="panel-heading space-toolbar">
      {!error && !data.publicDemo && (hasSandbox ? <Button disabled={busy} onClick={() => action(repo.name, "down")}><Square /> {data.cleanupFailed ? "Retry cleanup" : data.status === "missing" ? "Clear missing Space" : "Stop Space"}</Button>
        : <Button variant="default" disabled={busy} onClick={() => action(repo.name, "up")}><Play /> Start Space</Button>)}
      {running && data.canDuplicate && <Button variant="default" disabled={busy} onClick={() => action(repo.name, "duplicate")}><GitFork /> Duplicate this Space</Button>}
      {running && !data.publicDemo && <Button disabled={busy} onClick={async () => {
        try { setLogs((await request(spaceApi(repo.name, "/logs"))).logs || "No service output yet."); }
        catch (cause) { toast({ message: cause.message, error: true }); }
      }}><Terminal /> Logs</Button>}
    </div> : null}
    {busy && <Notice>Waiting for Archil…</Notice>}
    {data.publicDemo && !data.canDuplicate && <Notice>Duplicate runs from the CLI/operator console. Measured <code>3,100 ms</code> to ready on Dec 14, 2026. Mood Meter inherited count 1, then advanced to 2 while the original stayed at 1.</Notice>}
    {running && data.canDuplicate && repo.name === "hf-mood-meter" && <Notice>Score once on the original, duplicate, then score only on the copy. Compare the prediction counts below.</Notice>}
    <div className="runtimes">
      {[data, ...(data.duplicates || [])].map((space, i) => <div key={space.name}>
        <div className="runtime-bar">
          <strong>{i ? "Copy" : "Original"} · {space.name}</strong>
          <span className="space-status"><i className={space.status === "running" ? "live" : ""} />{space.status}</span>
          {space.readyMs != null && <code>{i ? "Ready" : "Cold start"} {space.readyMs} ms</code>}
          {space.url && <Button asChild variant="ghost" className="h-auto min-w-0 shrink px-0 text-primary">
            <a href={space.url} target="_blank" rel="noreferrer"><span className="truncate">{space.url}</span><ArrowUpRight /></a>
          </Button>}
          {i > 0 && !data.publicDemo && <Button disabled={busy} onClick={() => action(space.name, "down")}>{space.cleanupFailed ? "Retry cleanup" : space.status === "running" ? "Stop copy" : "Clear copy"}</Button>}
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
function TreeEvidence({ name, refresh, report }) {
  const root = useResource(repoApi(name, "/tree?refresh=" + refresh));
  const hasNotes = root.data?.some(item => item.type === "tree" && item.name === "notes");
  const notes = useResource(hasNotes && repoApi(name, "/tree?path=notes&refresh=" + refresh));
  const note = notes.data?.find(item => item.path === notePath);
  const tree = root.data;
  const loaded = root.data && (!hasNotes || notes.data);
  useEffect(() => { report(loaded ? { tree, note } : null); }, [loaded, tree, note, report]);
  return <div>
    <a href={repoUrl(name) + "?tab=commits"}>{name} history</a>
    {root.error || notes.error ? <Notice error>{root.error || notes.error}</Notice> : !loaded ? <p>Checking files…</p> : <>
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
    {parent && child && <div className="overflow-x-auto">
      <table className="w-full text-left"><thead><tr><th>Weight file</th><th>Original</th><th>Fork</th><th>Status</th></tr></thead>
        <tbody>{compareWeights(parent.tree, child.tree).map(({ path, original, fork, status }) =>
          <tr key={path}><td>{path}</td>{[original, fork].map((oid, i) =>
            <td key={i}><code title={oid}>{oid?.slice(0, 10) || "—"}</code></td>)}<td>{status}</td></tr>)}</tbody>
      </table>
    </div>}
    {child && !child.note && (!repo.publicDemo || repo.expiresAt) && <form className="fork-form" onSubmit={add}>
      <input name="note" aria-label="Experiment note" required pattern=".*\S.*" maxLength={500} placeholder="What will you try on this fork?" />
      <Button variant="default" disabled={busy}>Add experiment note</Button>
    </form>}
  </section>;
}

function Copy({ value, label = "Copy" }) {
  const [state, setState] = useState("");
  return <Button onClick={async () => {
    try { await navigator.clipboard.writeText(value); setState("Copied"); }
    catch { setState("Clipboard unavailable"); }
    setTimeout(() => setState(""), 2000);
  }}><CopyIcon />{state || label}</Button>;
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
  const compatible = data && !data.some(f => f.name === "classifier.safetensors") && Object.entries(signalFiles).every(([name, oid]) =>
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

function Scores({ result }) {
  return <>
    {result.results.map(({ label, score }) => <div key={label}>
      <div className="flex justify-between mb-1 text-xs font-medium"><span>{label}</span>{(score * 100).toFixed(2)}%</div>
      <div className="bg-muted h-2 rounded-full"><div className="bg-primary h-full rounded-full" style={{ width: score * 100 + "%" }} /></div>
    </div>)}
    <p className="text-secondary text-xs">{result.cold ? "Cold start" : "Warm worker"} · {result.ms} ms · {result.revision.slice(0, 7)}</p>
  </>;
}

function Inference({ repo, compare = false }) {
  const [text, setText] = useState(compare ? "I liked the actors more than the story." : "A witty, beautifully acted comedy.");
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function run() {
    setBusy(true);
    setError("");
    setResult(null);
    try {
      const results = [await post(repoApi(repo.name, "/inference"), { text })];
      if (compare) results.push(await post(repoApi(tunedSignal, "/inference"), { text }));
      setResult(results);
    }
    catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  const form = <>
        <textarea aria-label="Review text" disabled={busy} rows={3} maxLength={1000}
          className="border rounded-md p-3 w-full" value={text}
          onChange={e => { setText(e.target.value); setResult(null); }} />
        <div className="flex items-center gap-3 mt-2">
          <Button variant="default" disabled={busy || !text.trim()} onClick={run}><Play />{busy ? "Running…" : compare ? "Run both" : "Run"}</Button>
          <span className="text-secondary text-xs">{text.length} / 1,000 characters · 128 tokens max</span>
        </div>
  </>;
  if (compare) return <div className="p-5">
    {form}
    {error && <Notice error>{error}</Notice>}
    <div aria-live="polite" className="mt-4 grid grid-cols-2 gap-5">
      {[signal, tunedSignal].map((name, i) => <div key={name} className="space-y-3">
        <a href={repoUrl(name)}>Signal Mini · {i ? "Fine-tuned" : "Original"}</a>
        {result && <Scores result={result[i]} />}
      </div>)}
    </div>
  </div>;
  return <section className="panel mb-5">
    <h2 className="panel-heading">Inference API <span className="chip">CPU</span></h2>
    <div className="p-4 grid gap-5 md:grid-cols-2">
      <div>
        {form}
      </div>
      <div aria-live="polite" className="space-y-3">
        {error ? <Notice error>{error}</Notice> : busy ? "Running sentiment analysis…" : result ? <>
          <Scores result={result[0]} />
        </> : <p className="text-secondary">Run a review to see sentiment scores and CPU latency.</p>}
      </div>
    </div>
  </section>;
}

const accuracy = (count, total) => `${count}/${total} (${(100 * count / total).toFixed(2)}%)`;

function Experiment({ repo }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [trials, setTrials] = useState([]);
  const [run, setRun] = useState(null);
  const recorded = repo.publicDemo;
  async function start() {
    setError("");
    setRun(null);
    setTrials([]);
    if (recorded) {
      setRun(repo.experiment);
      setTrials(repo.experiment.trials);
      return;
    }
    setBusy(true);
    try {
      const response = await fetch(repoApi(signal, "/experiment"), { method: "POST" });
      if (!response.ok) throw Error((await response.json()).error);
      let pending = "", complete = false;
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        const lines = (pending + value).split("\n");
        pending = lines.pop();
        for (const line of lines) {
          const event = JSON.parse(line);
          if (event.error) throw Error(event.error);
          if (event.message) setMessage(event.message);
          if (event.trial) setTrials(previous => [...previous, event.trial]);
          if (event.run) { setRun(event.run); complete = true; }
        }
      }
      if (!complete) throw Error("Connection lost. Check Lineage for completed branches.");
    } catch (cause) { setError(cause.message); }
    finally { setBusy(false); }
  }
  const first = trials[0];
  return <section className="panel my-4">
    <div className="panel-heading flex-wrap">
      <h2>Learning rate experiment</h2>
      <span className="chip">{recorded ? "Recorded run" : "Creates 3 permanent branches"}</span>
      <Button className="sm:ml-auto" variant="default" disabled={busy || (recorded && !repo.experiment)} onClick={start}>
        <Play />{busy ? "Running…" : "Run experiment"}
      </Button>
    </div>
    <div className="px-4 py-3 space-y-2">
      <p>Train only the classifier for 100 full-batch steps on 160 Amazon product reviews. Compare accuracy on 160 separate reviews from <a href="https://doi.org/10.24432/C57604">UCI Sentiment Labelled Sentences</a>.</p>
      {recorded && <p className="text-secondary">{repo.experiment ? "The public demo shows saved results. Run ahub experiment locally to train new branches." : "No recorded run available."}</p>}
      <div role="status">{busy && message}</div>
      {error && <Notice error>{error}</Notice>}
      {first && <div className="overflow-auto">
        <table className="whitespace-nowrap">
          <thead><tr>{["Model", "Learning rate", "Accuracy", "Fork", "Train", "Evaluate", "Commit"].map(label => <th key={label}>{label}</th>)}</tr></thead>
          <tbody>
            <tr><td>Original</td><td>—</td><td>{accuracy(first.base, first.total)}</td><td colSpan={4} /></tr>
            {trials.map(t => <tr key={t.name}>
              <td><a href={repoUrl(t.name)}>{t.name}</a></td><td>{t.rate}</td><td>{accuracy(t.correct, t.total)}</td>
              {[t.forkMs, t.trainMs, t.evalMs, t.commitMs].map((ms, i) => <td key={i}>{ms} ms</td>)}
            </tr>)}
          </tbody>
        </table>
      </div>}
      {run && <>
        <p><strong>Recommended · <a href={repoUrl(run.best)}>{run.best}</a></strong> {run.best === signal && "No branch beat the original."}</p>
        <p>Base unchanged at <code>{run.head.slice(0, 10)}</code> · {timing(run.elapsedMs)} total · <a href="?tab=lineage">View lineage</a></p>
      </>}
    </div>
  </section>;
}

function Lineage({ repo }) {
  const { data, error } = useResource(repoApi(repo.name, "/lineage"));
  if (error) return <Notice error>{error}</Notice>;
  if (!data) return <Notice>Comparing repository trees…</Notice>;
  function branch(node, root = false) {
    const files = node.changes;
    const tuned = files.some(f => !f.deleted && f.path === "classifier.safetensors");
    const run = repo.experiment;
    const baseline = run?.trials[0];
    const currentTrial = run?.trials.some(t => t.name === node.name);
    const kind = root ? "Source" : node.trial ? (run && !currentTrial ? "Earlier experiment" : "Experiment") : tuned ? "Fine-tune" : files.some(f => f.path.startsWith("notes/")) ? "Notes" : "Fork";
    return <li key={node.name}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3">
        {!root && <CornerDownRight className="text-secondary" />}
        <a className="font-medium" href={repoUrl(node.name)}>{node.name}</a>
        <span className="chip">{kind}</span>
        {root && baseline && <span>Base · {accuracy(baseline.base, baseline.total)}</span>}
        {node.name === run?.best && <strong className="text-primary">Recommended</strong>}
        {node.trial && <span>Learning rate {node.trial.rate} · {accuracy(node.trial.correct, node.trial.total)}</span>}
        {node.name === repo.name && <span className="text-secondary text-xs">Current</span>}
        {!root && <span className="sm:ml-auto text-xs text-secondary">
          {date.format(new Date(node.createdAt))} · {timing(node.forkMs)} · {files.length} {files.length === 1 ? "file" : "files"} · {number.format(files.reduce((sum, f) => sum + f.bytes, 0))} B
        </span>}
      </div>
      {files.length > 0 && <div className="ml-7 pb-3 flex flex-wrap gap-x-4 text-secondary text-xs">
        {files.map(f => <span key={f.path}>{f.path} · {f.deleted ? "deleted" : fileSize(f.bytes)}</span>)}
      </div>}
      {node.children.length > 0 && <ul className="border-l ml-1 sm:ml-3 pl-2 sm:pl-5 divide-y">{node.children.map(child => branch(child))}</ul>}
    </li>;
  }
  return <section className="panel">
    <h2 className="panel-heading">Repository lineage</h2>
    <ul className="px-4 pb-3">{branch(data, true)}</ul>
    {repo.type === "model" && repo.backend === "disk" && repo.task === "Text classification" && <div className="border-t p-4 flex gap-3 items-center flex-wrap">
      <strong>Fine-tune</strong><span className="text-secondary">Operator CLI</span>
      <code>ahub finetune {repo.name}</code><Copy value={"ahub finetune " + repo.name} />
    </div>}
  </section>;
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
    ...(repo.type === "space" ? { app: "App" } : repo.type === "dataset" ? { dataset: "Dataset viewer", sql: "SQL Console" } : {}),
    card: `${groups[repo.type].one} card`, files: "Files and versions", commits: "Commits", lineage: "Lineage",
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
    <a href={`/?type=${repo.type}`} className="back"><ArrowLeft /> {groups[repo.type].label}</a>
    <div className="repo-heading">
      <div><div className="repo-title"><TypeIcon type={repo.type} /><h1>{repo.title}</h1><span className="chip">{groups[repo.type].one}</span></div>
        <div className="repo-sub"><code>{repo.name}</code><Copy value={repo.name} label="Copy ID" /><span>{backendLabel(repo)}</span>{repo.task && <span>{repo.task}</span>}
          {repo.forkedFrom && <a href={repoUrl(repo.forkedFrom)}><GitFork /> {repo.forkedFrom}</a>}
        </div>
        {repo.description && <p>{repo.description}</p>}
      </div>
      <div className="repo-actions">
        <Button disabled={liked} aria-pressed={liked} onClick={async () => {
          setLiked(true);
          try {
            setLikes((await post(repoApi(repo.name, "/like"))).likes);
            try { localStorage.setItem(likeKey, "1"); } catch { /* Session only */ }
          } catch (cause) { setLiked(false); toast({ message: cause.message, error: true }); }
        }}><Heart fill={liked ? "currentColor" : "none"} /> {liked ? "Liked" : "Like"} {number.format(likes ?? repo.likes)}</Button>
        {!(repo.publicDemo && repo.backend === "hosted") && <Button variant="default" aria-expanded={forking} onClick={() => setForking(!forking)}><GitFork /> Fork</Button>}
      </div>
    </div>
    {name === signal && tab === "card" && <Experiment repo={repo} />}
    {repo.remoteUrl && <section className="panel p-4 my-4">
      <h2>Use with git</h2>
      <div className="my-2 flex items-center gap-2">
        <code className="flex-1 bg-muted p-2 rounded-md">git clone {repo.remoteUrl}</code>
        <Copy value={`git clone ${repo.remoteUrl}`} label="Copy clone command" />
      </div>
      <p className="text-secondary">Cloning requires an Archil Git read token. Install Git LFS first to download large files.</p>
    </section>}
    {Number.isFinite(repo.forkMs) && <Provenance fork={repo} />}
    {tab === "card" && repo.type === "model" && repo.forkedFrom && <Comparison repo={repo} toast={toast} />}
    {repo.type === "model" && <UseModel repo={repo} />}
    {forking && <form className="fork-form" onSubmit={forkAction}><label htmlFor="fork-name">Fork name</label><input id="fork-name" name="name" required pattern="(?=hf-|.{1,45}$)[a-z0-9](?:[a-z0-9\-]{0,46}[a-z0-9])?" title="Up to 48 characters including hf-" defaultValue={`${repo.name.slice(0, 34)}-copy-${crypto.randomUUID().slice(0,8)}`} /><Button variant="default" disabled={busy}>{busy ? "Forking…" : "Create fork"}</Button></form>}
    <div className="tabs" aria-label="Repository sections">
      {Object.entries(tabs).map(([key, label]) => <a key={key} aria-current={tab === key ? "page" : undefined} className={tab === key ? "selected" : ""} href={searchUrl({ tab: key })}>
        <span className="hidden sm:inline">{label}</span>
        <span className="sm:hidden">{{ dataset: "Viewer", sql: "SQL", card: "Card", files: "Files" }[key] || label}</span>
      </a>)}
    </div>
    {tab === "card" && repo.type === "model" && repo.task === "Text classification" && <Inference repo={repo} />}
    {tab === "card" && <MarkdownCard repo={repo} />}
    {tab === "files" && <Files repo={repo} />}
    {tab === "commits" && <Commits repo={repo} />}
    {tab === "lineage" && <Lineage repo={repo} />}
    {tab === "sql" && <SqlConsole repo={repo} />}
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
      <div>{toast.message}{toast.href && <a href={toast.href}>{toast.label} <ArrowRight /></a>}</div>
      <Button variant="ghost" aria-label="Dismiss" onClick={() => setToast(null)}><X /></Button>
    </aside>}
  </>;
}

createRoot(document.getElementById("root")).render(<App />);
