import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import type { OfficeElement, OfficePage, OfficePreview, OfficeRun, OfficeSource } from "../utils/officeTypes";
import OfficeCodeWindow, { type CodePositions } from "./OfficeCodeWindow";

export function OfficeRuns({ runs }: { runs: OfficeRun[] }) {
  return <>{runs.map((run, index) => {
    const decorations = [run.underline ? "underline" : "", run.strike ? "line-through" : ""].filter(Boolean).join(" ");
    const style: CSSProperties = { fontWeight: run.bold ? 700 : undefined, fontStyle: run.italic ? "italic" : undefined, fontFamily: run.code ? "Consolas, monospace" : undefined, textDecoration: decorations || undefined };
    return run.href ? <a key={index} href={run.href} target="_blank" rel="noreferrer" style={style}>{run.text}</a> : <span key={index} style={style}>{run.text}</span>;
  })}</>;
}

export function isSpeakerNote(source: OfficeSource, id: string) {
  return source.blocks.some(b => b.id === id && b.type === "code" && b.language?.toLowerCase() === "notes");
}

function ColumnImage({ src, alt, style }: { src: string; alt: string; style?: CSSProperties }) {
  const dialog = useRef<HTMLDialogElement>(null);
  return <>
    <button type="button" className="office-column-image" style={style} aria-label={`放大图片：${alt || "双栏配图"}`}
      onClick={() => dialog.current?.showModal()}>
      <img src={src} alt={alt} />
    </button>
    <dialog ref={dialog} className="office-image-dialog" aria-label="图片放大" onKeyDown={event => event.stopPropagation()}>
      <button type="button" className="slide-control" onClick={() => dialog.current?.close()}>关闭图片</button>
      <img src={src} alt={alt} />
    </dialog>
  </>;
}

export function OfficePageText({ page, source }: { page: OfficePage; source: OfficeSource }) {
  // Restore the original marker and runs only for intact cards, never for paginated text.
  const { assets, blocks } = source;
  const notes = page.notes || [];
  const speaker = notes.filter(n => isSpeakerNote(source, n.block));
  const diagrams = notes.filter(n => blocks.some(b => b.id === n.block && b.language === "mermaid"));
  const positions = useRef<CodePositions>(new Map());
  const paragraphs: OfficeElement[] = [];
  const cards = new Set<string>();
  for (const item of page.elements) {
    if (/:(accent|guide)$/.test(item.name)) continue;
    if (item.block && /:(list-|tree-|step-|metric-|compare-)/.test(item.name)) {
      if (cards.has(item.block)) continue;
      const block = blocks.find(b => b.id === item.block);
      if (block?.list) {
        cards.add(item.block);
        paragraphs.push({ ...item, bold: false, runs: [{ text: block.prefix }, ...(block.runs || [])] });
        continue;
      }
    }
    paragraphs.push(item);
  }
  return <div className="office-page-text">{paragraphs.map(item => item.name.endsWith(":code-window")
    ? <OfficeCodeWindow key={item.name} block={blocks.find(b => b.id === item.block)!} positions={positions.current} />
    : item.kind === "text"
    ? <p key={item.name} style={{ whiteSpace: "pre-wrap", fontWeight: item.bold ? "bold" : undefined }}><OfficeRuns runs={item.runs || []} /></p>
    : item.name.endsWith(":column-image") ? <ColumnImage key={item.name} src={`data:image/png;base64,${assets.find(asset => asset.id === item.asset)?.data || ""}`} alt={assets.find(asset => asset.id === item.asset)?.alt || ""} />
    : item.kind === "image" ? <img key={item.name} src={`data:image/png;base64,${assets.find(asset => asset.id === item.asset)?.data || ""}`} alt={assets.find(asset => asset.id === item.asset)?.alt || ""} />
    : item.kind === "table" ? <div key={item.name} className="office-table-scroll"><table><tbody>{item.rows?.map((row, i) => <tr key={i}>{row.map((cell, j) => <td key={j}><OfficeRuns runs={cell} /></td>)}</tr>)}</tbody></table></div>
    : <hr key={item.name} />)}
    {speaker.length > 0 && <details className="office-speaker-notes" open>
      <summary>演讲者备注</summary>
      {speaker.map(note => <p key={note.block}>{note.text}</p>)}
    </details>}
    {diagrams.map(note => <details key={note.block}><summary>Mermaid 源码（导出到演讲者备注）</summary><pre>{note.text}</pre></details>)}
  </div>;
}

export default function OfficeCanvas({ preview, page, source }: { preview: OfficePreview; page: OfficePage; source: OfficeSource }) {
  const { assets, blocks } = source;
  const positions = useRef<CodePositions>(new Map());
  const ref = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(.5);
  useLayoutEffect(() => {
    const node = ref.current!;
    const resize = () => setScale(Math.max(.01, Math.min(node.clientWidth / 960, node.clientHeight / 540)));
    const observer = new ResizeObserver(resize); observer.observe(node); resize();
    return () => observer.disconnect();
  }, []);
  const geometry = (item: { x: number; y: number; w: number; h: number }): CSSProperties => ({ position: "absolute", left: item.x, top: item.y, width: item.w, height: item.h, boxSizing: "border-box" });
  const element = (item: OfficeElement) => {
    const style = geometry(item);
    if (item.name.endsWith(":code-window")) {
      return <OfficeCodeWindow key={item.name} name={item.name} block={blocks.find(b => b.id === item.block)!}
        style={style} positions={positions.current} />;
    }
    if (item.kind === "text") return <div key={item.name} className="office-canvas-text" data-office-object={item.name} style={{ ...style, fontSize: item.size, fontWeight: item.bold ? 700 : undefined, fontFamily: item.code ? `${preview.fonts.code}, ${preview.fonts.east_asia}, monospace` : undefined, background: item.code || item.quote ? `#${preview.colors.table_alternate}` : undefined }}>{item.line_runs ? item.line_runs.map((runs, i) => <div key={i} style={{ whiteSpace: "pre", minHeight: "1.4em" }}><OfficeRuns runs={runs} /></div>) : <span><OfficeRuns runs={item.runs || []} /></span>}</div>;
    if (item.kind === "image") {
      const asset = assets.find(value => value.id === item.asset);
      if (item.name.endsWith(":column-image")) return <ColumnImage key={item.name} style={style} src={`data:image/png;base64,${asset?.data || ""}`} alt={asset?.alt || ""} />;
      return <img key={item.name} style={style} src={`data:image/png;base64,${asset?.data || ""}`} alt={asset?.alt || ""} />;
    }
    if (item.kind === "table") return <table key={item.name} className="office-canvas-table" data-office-object={item.name} style={{ ...style, fontSize: item.size }}><colgroup>{item.widths?.map((width, index) => <col key={index} style={{ width }} />)}</colgroup><tbody>{item.rows?.map((row, index) => <tr key={index} style={{ height: item.heights?.[index], background: index === 0 ? `#${preview.colors.table_header}` : index % 2 ? `#${preview.colors.table_alternate}` : "white", color: index === 0 ? "white" : undefined, fontWeight: index === 0 ? "bold" : undefined }}>{row.map((cell, i) => <td key={i}><OfficeRuns runs={cell} /></td>)}</tr>)}</tbody></table>;
    return <div key={item.name} style={{ ...style, background: item.name.endsWith(":guide") ? "#ded8d0" : `#${preview.colors.accent}` }} />;
  };
  return <div ref={ref} className="office-canvas-stage">
    <div style={{ width: 960 * scale, height: 540 * scale, position: "relative", flex: "none" }}>
      <article className="office-canvas" aria-label={`AIBS 模板页：${page.title}`} style={{ transform: `scale(${scale})`, background: `#${preview.colors.paper}`, color: `#${preview.colors.text}`, fontFamily: `${preview.fonts.latin}, ${preview.fonts.east_asia}, sans-serif` }}>
        {preview.decorations[page.layout]?.filter(item => item.src).map((item, index) => <img key={index} style={geometry(item)} src={item.src!} alt="" />)}
        {page.elements.map(element)}
        <span className="office-canvas-footer" style={{ left: 60 }}>{preview.pages.indexOf(page) + 1}</span>
        <span className="office-canvas-footer" style={{ left: 88 }}>{preview.copyright}</span>
        <span className="office-canvas-footer" style={{ left: 648 }}>{preview.footer}</span>
      </article>
    </div>
  </div>;
}
