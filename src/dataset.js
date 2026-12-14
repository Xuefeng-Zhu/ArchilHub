import { fail } from "./archil-storage.js";

function checkShape(rows, columns) {
  if (rows > 200000 || columns > 128 || rows * columns > 2000000) {
    throw fail("Preview supports 200,000 rows, 128 columns and 2 million cells.", 413);
  }
}

function csv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < text.length; index++) {
    if (field.length > 65536) throw fail("CSV cell too large.", 413);
    const char = text[index];
    if (quoted && char === '"' && text[index + 1] === '"') {
      field += '"';
      index++;
    } else if (char === '"' && (quoted || !field)) {
      quoted = !quoted;
    } else if (!quoted && (char === "," || char === "\n" || char === "\r")) {
      checkShape(rows.length, Math.max(rows[0]?.length || 0, row.length + 1));
      row.push(field);
      field = "";
      if (char === ",") continue;
      if (char === "\r" && text[index + 1] === "\n") index++;
      rows.push(row);
      row = [];
    } else {
      field += char;
    }
  }
  if (quoted) throw fail("CSV contains an unterminated quoted field.");
  if (row.length || field) rows.push([...row, field]);
  checkShape(rows.length - 1, Math.max(rows[0]?.length || 0, rows.at(-1)?.length || 0));
  const columns = rows.shift() || [];
  if (new Set(columns).size !== columns.length) throw fail("CSV column names must be unique.");
  return {
    columns,
    rows: rows.filter((cells) => cells.length > 1 || cells[0] !== "")
      .map((cells) => Object.fromEntries(columns.map((key, index) => [key, cells[index] ?? null]))),
  };
}

export function parseDataset(bytes, file) {
  const text = bytes.toString("utf8").replace(/^\uFEFF/, "");
  if (/\.csv$/i.test(file)) return csv(text);
  const rows = [];
  const columns = new Set();
  let index = 0;
  for (const [line] of text.matchAll(/[^\n]+|\n/g)) {
    if (line === "\n") { index++; continue; }
    if (!line.trim()) continue;
    if (line.length > 65536) throw fail("JSONL row too large.", 413);
    let row;
    try {
      row = JSON.parse(line);
      JSON.stringify(row);
    } catch {
      throw fail(`Invalid or deeply nested JSON on line ${index + 1}.`);
    }
    if (!row || Array.isArray(row) || typeof row !== "object") throw fail(`Expected a JSON object on line ${index + 1}.`);
    for (const key of Object.keys(row)) columns.add(key);
    rows.push(row);
    checkShape(rows.length, columns.size);
  }
  return { rows, columns: [...columns] };
}

function summarize({ rows, columns }, q) {
  const selected = [];
  rows.forEach((row, i) => {
    if (!q || Object.values(row).some(value => JSON.stringify(value)?.toLowerCase().includes(q))) selected.push(i);
  });
  const stats = columns.map((name) => {
    let missing = 0;
    let numeric = 0;
    let min = Infinity;
    let max = -Infinity;
    const distinct = new Set();
    for (const index of selected) {
      const row = rows[index];
      const value = Object.hasOwn(row, name) ? row[name] : null;
      if (value == null || value === "") {
        missing++;
        continue;
      }
      distinct.add(JSON.stringify(value));
      const number = typeof value === "number" || (typeof value === "string" && value.trim()) ? Number(value) : NaN;
      if (Number.isFinite(number)) {
        numeric++;
        min = Math.min(min, number);
        max = Math.max(max, number);
      }
    }
    return { name, missing, distinct: distinct.size, ...(numeric && numeric === selected.length - missing ? { min, max } : {}) };
  });
  return { selected, stats };
}

const queries = new WeakMap();
export function datasetPage(dataset, { file, page, limit, query }) {
  const { rows, columns } = dataset;
  const q = query.trim().toLowerCase();
  if (!queries.has(dataset)) queries.set(dataset, new Map());
  const cache = queries.get(dataset);
  if (!cache.has(q)) {
    if (cache.size >= 8) cache.delete(cache.keys().next().value);
    cache.set(q, summarize(dataset, q));
  }
  const { selected, stats } = cache.get(q);
  return {
    file, page, limit, query, total: selected.length, columns, stats,
    rows: selected.slice((page - 1) * limit, page * limit).map(i => rows[i]),
  };
}
