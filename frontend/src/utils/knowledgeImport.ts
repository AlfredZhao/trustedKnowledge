export const KNOWLEDGE_IMPORT_MAX_BYTES = 2_000_000;

export interface KnowledgeImportPreview {
  fileName: string;
  question: string;
  answer: string;
  source: string;
  topicTag: string;
  warnings: string[];
}

const SUPPORTED_EXTENSIONS = [".md", ".markdown", ".txt"];

function fileExtension(fileName: string) {
  const normalized = fileName.trim().toLowerCase();
  return SUPPORTED_EXTENSIONS.find((extension) => normalized.endsWith(extension)) ?? "";
}

function fileNameWithoutExtension(fileName: string) {
  const extension = fileExtension(fileName);
  return (extension ? fileName.slice(0, -extension.length) : fileName).trim() || "导入的可信知识";
}

function decodeFileContent(buffer: ArrayBuffer) {
  const bytes = new Uint8Array(buffer);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes.subarray(2));
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder("utf-8").decode(bytes.subarray(3));
  }

  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    try {
      return new TextDecoder("gb18030", { fatal: true }).decode(bytes);
    } catch {
      throw new Error("文件编码无法识别，请将文件另存为 UTF-8 后重试。");
    }
  }
}

function unwrapScalar(value: string) {
  const trimmed = value.trim();
  if (
    trimmed.length >= 2
    && ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function parseTags(value: string) {
  const scalar = unwrapScalar(value).replace(/^\[/, "").replace(/\]$/, "");
  return scalar
    .split(/[,，]/)
    .map((item) => unwrapScalar(item))
    .filter(Boolean)
    .join(",");
}

function parseFrontMatter(markdown: string) {
  const lines = markdown.split("\n");
  if (lines[0]?.trim() !== "---") {
    return { body: markdown, title: "", source: "", topicTag: "", warning: "" };
  }

  const closingIndex = lines.slice(1, 102).findIndex((line) => /^(---|\.\.\.)\s*$/.test(line));
  if (closingIndex < 0) {
    return {
      body: markdown,
      title: "",
      source: "",
      topicTag: "",
      warning: "检测到未闭合的 Front Matter，已按普通 Markdown 正文导入。",
    };
  }

  const metadataLines = lines.slice(1, closingIndex + 1);
  const metadata = new Map<string, string>();
  for (const line of metadataLines) {
    const match = line.match(/^([A-Za-z][A-Za-z0-9_-]*)\s*:\s*(.*)$/);
    if (match) metadata.set(match[1].toLowerCase(), match[2]);
  }

  return {
    body: lines.slice(closingIndex + 2).join("\n").replace(/^\n+/, ""),
    title: unwrapScalar(metadata.get("title") ?? ""),
    source: unwrapScalar(metadata.get("source") ?? ""),
    topicTag: parseTags(metadata.get("tags") ?? metadata.get("tag") ?? metadata.get("topic_tag") ?? ""),
    warning: "",
  };
}

function extractFirstHeading(markdown: string) {
  const lines = markdown.split("\n");
  let inCodeFence = false;
  const headingIndex = lines.findIndex((line) => {
    if (/^```/.test(line.trim())) {
      inCodeFence = !inCodeFence;
      return false;
    }
    return !inCodeFence && /^#\s+\S/.test(line.trim());
  });
  if (headingIndex < 0) return { title: "", body: markdown };

  const title = lines[headingIndex].trim().replace(/^#\s+/, "").trim();
  lines.splice(headingIndex, 1);
  if (lines[headingIndex]?.trim() === "") lines.splice(headingIndex, 1);
  return { title, body: lines.join("\n").replace(/^\n+/, "") };
}

function hasLocalMarkdownImages(markdown: string) {
  return Array.from(markdown.matchAll(/!\[[^\]]*\]\(([^)\s]+)(?:\s+["'][^"']*["'])?\)/g)).some((match) => {
    const target = match[1].replace(/^<|>$/g, "").trim();
    return !/^(?:https?:|data:|\/api\/media\/|#)/i.test(target);
  });
}

export async function parseKnowledgeImportFile(file: File): Promise<KnowledgeImportPreview> {
  const extension = fileExtension(file.name);
  if (!extension) throw new Error("仅支持 .md、.markdown 和 .txt 文件。");
  if (file.size <= 0) throw new Error("文件为空，无法导入。");
  if (file.size > KNOWLEDGE_IMPORT_MAX_BYTES) throw new Error("文件不能超过 2 MB。");

  const decoded = decodeFileContent(await file.arrayBuffer());
  const normalized = decoded.replace(/\u0000/g, "").replace(/\r\n?/g, "\n").trim();
  if (!normalized) throw new Error("文件没有可导入的文本内容。");

  if (extension === ".txt") {
    return {
      fileName: file.name,
      question: fileNameWithoutExtension(file.name),
      answer: normalized,
      source: "local-file",
      topicTag: "",
      warnings: [],
    };
  }

  const frontMatter = parseFrontMatter(normalized);
  const firstHeading = extractFirstHeading(frontMatter.body);
  const heading = frontMatter.title
    ? { title: "", body: firstHeading.title === frontMatter.title ? firstHeading.body : frontMatter.body }
    : firstHeading;
  const answer = heading.body.trim();
  const warnings = frontMatter.warning ? [frontMatter.warning] : [];
  const topicTag = frontMatter.topicTag.slice(0, 100);
  if (topicTag && !/^[A-Za-z0-9_, ]+$/.test(topicTag)) {
    warnings.push("Front Matter 中的标签不符合英文逗号分隔规则，已跳过标签填入。");
  }
  if (hasLocalMarkdownImages(answer)) {
    warnings.push("正文包含本地相对路径图片；本次只导入文本，图片需在编辑器中另行上传。");
  }

  return {
    fileName: file.name,
    question: (frontMatter.title || heading.title || fileNameWithoutExtension(file.name)).slice(0, 4000),
    answer,
    source: (frontMatter.source || "local-file").slice(0, 200),
    topicTag: topicTag && /^[A-Za-z0-9_, ]+$/.test(topicTag) ? topicTag : "",
    warnings,
  };
}
