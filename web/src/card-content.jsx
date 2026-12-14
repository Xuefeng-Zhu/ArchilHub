import React from "react";
import { FileText } from "lucide-react";
import ReactMarkdown from "react-markdown";
import { parse as parseYaml } from "yaml";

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

export default function CardContent({ data }) {
  const { markdown, metadata } = splitCard(data.markdown);
  return <section className="panel">
    <div className="panel-heading"><FileText /> README.md</div>
    {Object.keys(metadata).length > 0 && <dl className="metadata">{Object.entries(metadata).map(([key, value]) =>
      <div key={key}><dt>{key.replaceAll("_", " ")}</dt><dd>{Array.isArray(value) && value.every((item) => typeof item !== "object") ? value.join(", ") : typeof value === "object" ? JSON.stringify(value) : String(value)}</dd></div>)}</dl>}
    <div className="markdown"><ReactMarkdown>{markdown}</ReactMarkdown></div>
  </section>;
}
