import { fail } from "./archil-storage.js";

function csv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (quoted && char === '"' && text[index + 1] === '"') {
      field += '"';
      index++;
    } else if (char === '"' && (quoted || !field)) {
      quoted = !quoted;
    } else if (!quoted && (char === "," || char === "\n" || char === "\r")) {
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
  const rows = text.split(/\r?\n/).flatMap((line, index) => {
    if (!line.trim()) return [];
    let row;
    try {
      row = JSON.parse(line);
    } catch {
      throw fail(`Invalid JSON on line ${index + 1}.`);
    }
    if (!row || Array.isArray(row) || typeof row !== "object") throw fail(`Expected a JSON object on line ${index + 1}.`);
    return [row];
  });
  return { rows, columns: [...new Set(rows.flatMap(Object.keys))] };
}

export function datasetPage({ rows, columns }, { file, page, limit, query }) {
  const q = query.trim().toLowerCase();
  const selected = q ? rows.filter((row) => Object.values(row).some((value) => JSON.stringify(value)?.toLowerCase().includes(q))) : rows;
  const stats = columns.map((name) => {
    let missing = 0;
    let numeric = 0;
    let min = Infinity;
    let max = -Infinity;
    const distinct = new Set();
    for (const row of selected) {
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
  return {
    file, page, limit, query, total: selected.length, columns, stats,
    rows: selected.slice((page - 1) * limit, page * limit),
  };
}
