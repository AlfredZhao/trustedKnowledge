import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import css from "highlight.js/lib/languages/css";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import markdown from "highlight.js/lib/languages/markdown";
import python from "highlight.js/lib/languages/python";
import sql from "highlight.js/lib/languages/sql";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";

const LANGUAGE_ALIASES: Record<string, string> = {
  bash: "bash",
  sh: "bash",
  shell: "bash",
  zsh: "bash",
  python: "python",
  py: "python",
  sql: "sql",
  plsql: "sql",
  javascript: "javascript",
  js: "javascript",
  jsx: "javascript",
  typescript: "typescript",
  ts: "typescript",
  tsx: "typescript",
  json: "json",
  html: "xml",
  xml: "xml",
  svg: "xml",
  css: "css",
  yaml: "yaml",
  yml: "yaml",
  markdown: "markdown",
  md: "markdown",
};

const AUTO_DETECT_LANGUAGES = [
  "bash",
  "python",
  "sql",
  "javascript",
  "typescript",
  "json",
  "xml",
  "css",
  "yaml",
  "markdown",
];

hljs.registerLanguage("bash", bash);
hljs.registerLanguage("python", python);
hljs.registerLanguage("sql", sql);
hljs.registerLanguage("javascript", javascript);
hljs.registerLanguage("typescript", typescript);
hljs.registerLanguage("json", json);
hljs.registerLanguage("xml", xml);
hljs.registerLanguage("css", css);
hljs.registerLanguage("yaml", yaml);
hljs.registerLanguage("markdown", markdown);

export function normalizeCodeLanguage(language: string) {
  return LANGUAGE_ALIASES[language.trim().toLowerCase()] ?? "";
}

export function highlightCode(code: string, language: string) {
  const normalizedLanguage = normalizeCodeLanguage(language);
  if (!normalizedLanguage) return null;
  return hljs.highlight(code, { language: normalizedLanguage, ignoreIllegals: true }).value;
}

/** Detect only strong signals so an uncertain snippet stays an unlabelled code fence. */
export function detectCodeLanguage(code: string) {
  const trimmed = code.trim();
  if (trimmed.length < 12) return "";

  if (/^#!.*\b(?:bash|sh|zsh)\b/m.test(trimmed)) return "bash";

  try {
    const parsed = JSON.parse(trimmed);
    if (parsed !== null && typeof parsed === "object") return "json";
  } catch {
    // Continue with language-specific signals and conservative auto-detection.
  }

  if (/^<\?xml\b|^<!doctype\s+html\b|^<[a-z][\w:-]*(?:\s[^<>]*)?>[\s\S]*<\/[a-z][\w:-]*>$/i.test(trimmed)) return "xml";

  const sqlKeywords = trimmed.match(/\b(?:select|from|where|join|insert|into|update|delete|create|alter|drop|merge|values|group\s+by|order\s+by)\b/gi) ?? [];
  if (/^(?:with\b[\s\S]+?\bas\s*\(|select|insert|update|delete|create|alter|drop|merge)\b/i.test(trimmed) && sqlKeywords.length >= 2) return "sql";

  if (/^(?:from\s+[\w.]+\s+import\b|import\s+[\w.]+\b|def\s+\w+\s*\(|class\s+\w+.*:)/m.test(trimmed) || /\b(?:def|class)\s+\w+[^\n]*:\s*\n\s+/.test(trimmed)) return "python";

  if (/\b(?:interface|type|enum|namespace)\s+[A-Za-z_$][\w$]*/.test(trimmed) || /\b(?:const|let|var|function)\s+[A-Za-z_$][\w$]*\s*:\s*[A-Za-z_$][\w$<>{}\[\]| ]*/.test(trimmed)) return "typescript";
  if (/\b(?:const|let|var|function)\s+[A-Za-z_$][\w$]*|=>|\bconsole\.(?:log|warn|error)\s*\(/.test(trimmed)) return "javascript";

  const shellCommandLines = trimmed
    .split("\n")
    .filter((line) => /^\s*(?:\$\s*)?(?:sudo\s+)?(?:cd|ls|pwd|echo|printf|cat|grep|find|curl|wget|git|npm|npx|pnpm|yarn|docker|podman|kubectl|chmod|chown|mkdir|rm|cp|mv|export|source|set)\b/.test(line));
  if (shellCommandLines.length >= 2 || /\b(?:then|fi|done|esac)\b/.test(trimmed)) return "bash";

  if (/^[.#]?[A-Za-z][^{}\n]*\{[\s\S]*\b[a-z-]+\s*:\s*[^;{}]+;[\s\S]*\}$/i.test(trimmed)) return "css";

  const yamlKeyLines = trimmed.split("\n").filter((line) => /^\s*[\w.-]+\s*:\s*(?:[^{}\[].*)?$/.test(line));
  if (!/[{};]/.test(trimmed) && yamlKeyLines.length >= 2) return "yaml";

  const detected = hljs.highlightAuto(trimmed, AUTO_DETECT_LANGUAGES);
  const runnerUpRelevance = detected.secondBest?.relevance ?? 0;
  if (!detected.language || detected.relevance < 5 || detected.relevance - runnerUpRelevance < 2) return "";
  return detected.language;
}
