#!/usr/bin/env python3
"""Generate auditable, editable Office proofs from prepare.mjs's local content IR.

Not a public API or an arbitrary-template importer. Private OOXML operations are
deliberately isolated below and covered by package/content regression checks.
"""
from __future__ import annotations

import argparse
from copy import deepcopy
from datetime import datetime
import hashlib
import html
import json
import re
from pathlib import Path
from zoneinfo import ZoneInfo

from PIL import ImageFont
from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE_TYPE
from pptx.enum.text import MSO_ANCHOR, MSO_AUTO_SIZE, PP_ALIGN
from pptx.oxml.xmlchemy import OxmlElement as PptElement
from pptx.util import Inches, Pt
from docx import Document
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Inches as WordInches, Pt as WordPt, RGBColor as WordColor
from docx.opc.constants import RELATIONSHIP_TYPE as REL

ROOT = Path(__file__).resolve().parents[4]
HERE = Path(__file__).resolve().parent


def load_template_profile(now: datetime | None = None) -> dict:
    """Resolve copyright once per job, never at process startup or in body text."""
    zone = ZoneInfo('Asia/Shanghai')
    instant = now if now is not None else datetime.now(zone)
    if instant.tzinfo is None:
        raise ValueError('Copyright year requires a timezone-aware datetime')
    year = str(instant.astimezone(zone).year)
    profile = json.loads((HERE / 'template-profile.json').read_text(encoding='utf-8'))
    for kind in ('pptx', 'docx'):
        profile[kind]['copyright'] = profile[kind]['copyright'].replace('{year}', year)
    return profile


def text_of(runs: list[dict]) -> str:
    return "".join(run.get("text", "") for run in runs)


def safe_asset(directory: Path, relative: str) -> Path:
    file = (directory / relative).resolve()
    if not file.is_relative_to((directory / "assets").resolve()) or not file.is_file():
        raise ValueError(f"Asset is outside the generated assets directory: {relative}")
    return file


def slice_runs(runs: list[dict], start: int, end: int) -> list[dict]:
    """Lossless text slicing; asset-bearing runs must use the inline-graphic path."""
    result, offset = [], 0
    for run in runs:
        if "asset" in run:
            raise ValueError("Cannot silently flatten an inline graphic")
        value = run.get("text", "")
        lo, hi = max(0, start - offset), min(len(value), end - offset)
        if hi > lo:
            result.append({**run, "text": value[lo:hi]})
        offset += len(value)
    return result


class Metrics:
    """Conservative preflight, NOT an Office layout engine or a delivery verdict."""
    def __init__(self, font_file: Path):
        self.file = font_file
        self.font = ImageFont.truetype(str(font_file), 100)

    def width(self, text: str, size: float) -> float:
        # A safety allowance for bold/fallback faces and target-app differences.
        return self.font.getlength(text.expandtabs(4)) * size / 100 * 1.12

    def lines(self, text: str, width: float, size: float) -> list[tuple[int, int]]:
        result, start, used = [], 0, 0.0
        for i, char in enumerate(text):
            if char == "\n":
                result.append((start, i + 1)); start, used = i + 1, 0.0
                continue
            advance = self.width(char, size)
            if advance > width:
                raise ValueError("A character is wider than the available text area")
            if used + advance > width and i > start:
                result.append((start, i)); start, used = i, 0.0
            used += advance
        if start < len(text) or not result:
            result.append((start, len(text)))
        return result


TAKEAWAY = re.compile(r'^\s*(?:(?:核心结论|结论|总结|建议|要点|提示|注意事项|关键发现|Takeaway|Summary)\s*[:：]|建议(?:把|将|优先|采用))', re.I)
MEASURE = re.compile(r'[^:：\n]{1,14}[:：] *(?P<value>[+−-]?\d[\d,]*(?:\.\d+)? *(?:%|％|倍|×|ms|s|秒|分钟|小时|天|万|亿|元|个|次|条|GB|MB|TB|QPS|TPS)?) *', re.I)


def plain_paragraph(block):
    return (block['type'] == 'paragraph' and not block.get('list') and not block.get('prefix')
            and not any('asset' in r for r in block['runs']))


def label_bounds(text, cut):
    """Only omit a separator adjacent to a real title/body split."""
    end = len(text[:cut].rstrip())
    start = len(text) - len(text[cut:].lstrip())
    if end and text[end-1] in ':：':
        end -= 1
    elif text[start:start+1] in (':', '：'):
        start += 1
    else:
        return cut, cut
    end = len(text[:end].rstrip())
    start = len(text) - len(text[start:].lstrip())
    if (not end or start == len(text) or text[start] in '/:：'
            or (text[end-1].isdigit() and text[start].isdigit())):
        return cut, cut
    return end, start


def sequential(items):
    if not all(b.get('list') == 'ol' and not b.get('listLevel')
               and re.fullmatch(r'\d+\. ', b.get('prefix', '')) for b in items):
        return False
    start = int(items[0]['prefix'][:-2])
    return all(int(b['prefix'][:-2]) == start + i for i, b in enumerate(items))


class Planner:
    def __init__(self, source: dict, profile: dict, metrics: Metrics):
        self.source, self.profile, self.metrics = source, profile, metrics
        self.assets = {asset["id"]: asset for asset in source["assets"]}
        self.pages: list[dict] = []
        self.title = "Markdown 文档"
        self.page: dict | None = None
        self.y = 0.0
        self.box = [value * 72 for value in profile["pptx"]["body_inches"]]
        self.sequence = 0
        # Persists across automatic continuation pages; reset only for a new H2.
        self.section_has_subsection = False

    def heading(self, runs, width, height, sizes, max_lines, label, prefer_main_title=True):
        """Explicit line layout shared by PPT and previews; source runs stay intact."""
        text = text_of(runs)
        # A substantial Chinese main-title prefix is a better line boundary than
        # leaving its colon (or final character) at the start of the next line.
        preferred = text.find('：') + 1 if prefer_main_title else 0
        if not preferred or preferred == len(text) or '\n' in text[:preferred] or not (
            width * .5 <= sum(self.metrics.width(c, min(sizes)) for c in text[:preferred]) <= width - 14
        ):
            preferred = 0
        for size in sizes:
            if preferred and sum(self.metrics.width(c, size) for c in text[:preferred]) > width - 14:
                continue
            spans, start, used, failed = [], 0, 0.0, False
            # Keep identifiers such as GRAPH_TABLE intact instead of character wrapping.
            for match in re.finditer(r'(?:[A-Za-z0-9_]+(?:[.-][A-Za-z0-9_]+)*|[^\n])[,.;:!?，。；：！？、）】》”’]*|\n', text):
                token = match.group()
                if token == '\n':
                    spans.append((start, match.start())); start, used = match.end(), 0.0
                    continue
                advance = sum(self.metrics.width(char, size) for char in token)
                if advance > width - 14:
                    failed = True; break
                if used + advance > width - 14 and match.start() > start:
                    spans.append((start, match.start())); start, used = match.start(), 0.0
                used += advance
                if preferred and match.end() == preferred:
                    spans.append((start, preferred)); start, used = preferred, 0.0
            if failed:
                continue
            spans.append((start, len(text)))
            measured = len(spans) * size * 1.4 + 4
            if len(spans) <= max_lines and measured <= height:
                return {'size': size, 'h': measured, 'runs': runs,
                        'line_runs': [slice_runs(runs, a, b) for a, b in spans]}
        if preferred:
            return self.heading(runs, width, height, sizes, max_lines, label, prefer_main_title=False)
        raise ValueError(f'{label}过长：已尝试自动换行及缩小至 {min(sizes)} pt，仍超出 {max_lines} 行的安全区域。请缩短标题或拆分章节；不会截断原文。')

    def new_page(self, title: str | None = None, block: str | None = None, runs=None):
        if len(self.pages) >= 160:
            raise ValueError('幻灯片超过 160 页，请拆分文档后导出。')
        if title is not None:
            self.title = title
        display = self.title
        title_runs = runs if runs is not None else [{"text": display}]
        heading = self.heading(title_runs, 11.67 * 72, 94, (32, 30, 28, 26, 24), 2, '章节标题')
        self.page = {"layout": "content", "title": display, "elements": []}
        self.pages.append(self.page)
        self.add({"kind": "text", "block": block, "x": .84 * 72, "y": .2 * 72, "w": 11.67 * 72,
                  "bold": True, **heading})
        self.y = self.box[1]

    def add(self, element: dict, role: str = ""):
        if self.sequence >= 6000:
            raise ValueError('页面对象超过 6,000 个，请拆分文档后导出。')
        self.sequence += 1
        element["name"] = f"tk:{element.get('block') or 'context'}:{self.sequence}"
        if role:
            element["name"] += ":" + role
        self.page["elements"].append(element)

    def room(self, height: float):
        if height > self.box[3] + .01:
            raise ValueError("An indivisible element exceeds the slide body; manual layout required")
        if self.page is None or self.y + height > self.box[1] + self.box[3]:
            self.new_page()

    def paragraph(self, block: dict, runs: list[dict], size: float, code=False):
        if any("asset" in run for run in runs):
            return self.inline_graphics(block, runs, size)
        text = text_of(runs)
        if not text:
            return
        line_height = size * 1.40
        list_indent = min(block.get('listLevel', 0), 5) * 22 if block.get('list') else 0
        x, width = self.box[0] + list_indent, self.box[2] - list_indent
        # Account for frame margins and avoid consuming the footer's safety zone.
        lines = self.metrics.lines(text, width - 14, size)
        position = 0
        while position < len(lines):
            self.room(line_height + 8)
            available = int((self.box[1] + self.box[3] - self.y - 8) // line_height)
            count = max(1, min(available, len(lines) - position))
            end = lines[position + count - 1][1]
            chunk = slice_runs(runs, lines[position][0], end)
            height = count * line_height + 8
            self.add({"kind": "text", "block": block["id"], "x": x, "y": self.y, "w": width, "h": height,
                      "size": size, "code": code, "quote": block.get("quote", False), "runs": chunk})
            self.y += height + 8
            position += count

    def inline_graphics(self, block, runs, size):
        # Lay out native text fragments and embedded formula pictures in reading order.
        list_indent = min(block.get('listLevel', 0), 5) * 22 if block.get('list') else 0
        left, right = self.box[0] + list_indent, self.box[0] + self.box[2]
        x, line_height = left, size * 1.6
        self.room(line_height)
        for run in runs:
            if "asset" in run:
                asset = self.assets[run["asset"]]
                height = size * 1.25
                width = height * asset["width"] / asset["height"]
                if width > right - left:
                    raise ValueError("Inline formula too wide; use a display formula")
                if x + width > self.box[0] + self.box[2]:
                    self.y += line_height; self.room(line_height); x = left
                self.add({"kind": "image", "block": block["id"], "asset": asset["id"], "x": x, "y": self.y + 3, "w": width, "h": height})
                x += width + 4
                continue
            value, start = run.get("text", ""), 0
            while start < len(value):
                # Both the canvas and PPT text frames reserve 3pt on each side.
                # Short runs such as a bullet before inline math need that too.
                available = right - x - 10
                if available < size * 1.2:
                    self.y += line_height; self.room(line_height); x = left; continue
                end = self.metrics.lines(value[start:], available, size)[0][1] + start
                fragment = value[start:end]
                width = self.metrics.width(fragment.rstrip('\n'), size) + 10
                if block.get('list') == 'ul' and fragment == block.get('prefix'):
                    # The bullet can occupy a full em in a CJK fallback face.
                    width = max(width, size * 1.25 + 6)
                self.add({"kind": "text", "block": block["id"], "x": x, "y": self.y, "w": width, "h": line_height,
                          "size": size, "runs": [{**run, "text": fragment}], "nowrap": True})
                x += width; start = end
                if start < len(value) or fragment.endswith('\n'):
                    self.y += line_height; self.room(line_height); x = left
        self.y += line_height + 8

    def panel(self, block, role, runs, x, y, w, h, size, **style):
        self.add({'kind': 'text', 'block': block['id'], 'runs': runs, 'size': size,
                  'x': x, 'y': y, 'w': w, 'h': h, **style}, role)

    def panel_height(self, text, width, size):
        return len(self.metrics.lines(text, width - 36, size)) * size * 1.4 + 22

    def fits_here(self, height):
        # Specialized layouts are optional: don't push an H3 onto a page by itself.
        return height <= self.box[3] and (self.page is None or self.y + height <= self.box[1] + self.box[3])

    def takeaway(self, block):
        if not plain_paragraph(block):
            return False
        text = text_of(block['runs'])
        if not TAKEAWAY.match(text):
            return False
        h = self.panel_height(text, self.box[2] - 6, 19)
        if h > 80 or not self.fits_here(h):
            return False
        self.room(h)
        self.add({'kind': 'rule', 'block': None, 'x': self.box[0], 'y': self.y, 'w': 5, 'h': h}, 'accent')
        self.panel(block, 'takeaway', block['runs'], self.box[0] + 5, self.y, self.box[2] - 5, h, 19, bold=True)
        self.y += h + 12
        return True

    def code_explanation(self, index):
        pair = self.source['blocks'][index:index+2]
        if len(pair) != 2 or {b['type'] for b in pair} != {'paragraph', 'code'}:
            return False
        code, note = pair if pair[0]['type'] == 'code' else reversed(pair)
        # A screenshot paired with either block takes precedence.
        if (not plain_paragraph(note) or code.get('language') == 'mermaid'
                or not code.get('text', '').strip() or self.text_graphic_group(index + 1)):
            return False
        text = text_of(note['runs'])
        if not text.strip() or len(text) > 160 or TAKEAWAY.match(text):
            return False
        cw = self.box[2] * .58
        nw = self.box[2] - cw - 16
        size = self.profile['pptx']['code_pt']
        if len(code['text']) > 800 or any(self.metrics.width(line, size) > cw - 36 for line in code['text'].splitlines()):
            return False
        h = max(112, (code['text'].count('\n') + 1) * size * 1.4 + 22, self.panel_height(text, nw, 19))
        if h > 260 or not self.fits_here(h):
            return False
        self.room(h)
        x = self.box[0]
        for part in pair:
            if part is code:
                self.panel(code, 'snippet', [{'text': code['text']}], x, self.y, cw, h, size, code=True)
                x += cw + 16
            else:
                self.panel(note, 'explanation', note['runs'], x, self.y, nw, h, 19)
                x += nw + 16
        self.y += h + 14
        return True

    def rail(self, x, y, height, width=4, role='accent'):
        self.add({'kind': 'rule', 'block': None, 'x': x, 'y': y, 'w': width, 'h': height}, role)

    def prose_pair(self, index):
        """Only explicit, similarly sized labeled paragraphs may share a row."""
        pair = self.source['blocks'][index:index+3]
        if len(pair) < 2 or (len(pair) == 3 and pair[2]['type'] in ('graphic', 'code')):
            return False
        width = (self.box[2] - 16) / 2
        heights = []
        for b in pair[:2]:
            if not plain_paragraph(b) or b.get('quote') or len(b['runs']) < 2:
                return False
            first = b['runs'][0]
            text = text_of(b['runs'])
            if (not first.get('bold') or not 1 <= len(first['text']) <= 16
                    or not 35 <= len(text) <= 150 or TAKEAWAY.match(text)):
                return False
            heights.append(self.panel_height(text, width - 4, 19))
        h = max(heights)
        if h > min(heights) * 1.4 or not self.fits_here(h):
            return False
        self.room(h)
        for i, b in enumerate(pair[:2]):
            x = self.box[0] + i * (width + 16)
            self.rail(x, self.y, h)
            self.panel(b, 'prose', b['runs'], x + 4, self.y, width - 4, h, 19)
        self.y += h + 12
        return True

    def prose(self, index):
        """Keep short paragraphs and specialized content on their existing paths."""
        blocks = self.source['blocks']
        block = blocks[index]
        if not plain_paragraph(block) or block.get('quote'):
            return False
        text = text_of(block['runs'])
        left, top, width, height = self.box
        if len(text) < 60 or (len(text) < 150 and self.metrics.width(text, 20) < width * 1.45):
            return False
        lead = index == 0 or blocks[index-1]['type'] == 'heading'
        size = 21 if lead else 20
        line_h = size * 1.4
        lines = self.metrics.lines(text, width - 46, size)
        pos = 0
        while pos < len(lines):
            remaining = len(lines) - pos
            whole = remaining * line_h + 22
            # Keep paragraphs whole where possible, without leaving an H3 behind.
            if pos == 0 and not lead and whole <= height:
                self.room(whole)
            self.room(min(2, remaining) * line_h + 22)
            count = min(remaining, int((top + height - self.y - 22) // line_h))
            if remaining - count == 1 and count >= 3:
                count -= 1
            h = count * line_h + 22
            chunk = slice_runs(block['runs'], lines[pos][0], lines[pos + count - 1][1])
            intro = lead and not pos
            if intro:
                self.rail(left, self.y, h)
            else:
                self.rail(left, self.y, 1, width, 'guide')
            offset, border = (4, 0) if intro else (0, 1)
            self.panel(block, 'prose-lead' if intro else 'prose', chunk,
                       left + offset, self.y + border, width - offset, h - border, size)
            self.y += h + 12
            pos += count
        return True

    def heading_cards(self, index):
        """Keep adjacent H4 + simple list groups together without changing source levels."""
        blocks = self.source['blocks']
        items = []
        groups = 0
        while index < len(blocks) and groups < 4:
            heading = blocks[index]
            if heading['type'] != 'heading' or heading['level'] != 4:
                break
            start = index + 1
            index = start
            while index < len(blocks) and blocks[index].get('list'):
                index += 1
            children = blocks[start:index]
            if (not children or any(b.get('listLevel') or not b.get('prefix') for b in children)
                    or any('asset' in r for b in blocks[start-1:index] for r in b['runs'])
                    or (index < len(blocks) and blocks[index]['type'] == 'graphic')):
                break
            items.append(heading)
            items.extend({**b, 'listLevel': 1} for b in children)
            groups += 1
        return self.tree_cards(items) if groups >= 2 else []

    def tree_cards(self, items):
        """Measure whole sibling groups before committing to a grid or a vertical tree."""
        left, _, width, height = self.box
        groups = []
        for b in items:
            if not b.get('listLevel'):
                groups.append([])
            if not groups:
                return []
            groups[-1].append(b)

        def measure(w):
            result = []
            for group in groups:
                rows = []
                for b in group:
                    depth = b.get('listLevel', 0)
                    size = (21, 19, 18, 17, 16, 16)[depth]
                    runs = [{'text': b['prefix']}, *b['runs']] if b.get('list') == 'ol' else b['runs']
                    h = self.panel_height(text_of(runs), w - 22 * depth - 6, size)
                    rows.append((b, runs, depth, size, h))
                result.append(rows)
            return result

        def draw(row, x, y, w):
            b, runs, depth, size, h = row
            x += depth * 22
            role = 'tree-title' if not depth else 'tree-branch' if depth == 1 else 'tree-leaf'
            if not depth:
                self.rail(x, y, h)
            else:
                self.rail(x - 12, y, h, 1, 'guide')
                if b['list'] == 'ul':
                    mark = 7 if depth == 1 else 2
                    self.rail(x - 15, y + (h - mark) / 2, mark, 7)
            inset = 0 if depth else 4
            self.panel(b, role, runs, x + inset, y, w - depth * 22 - inset, h, size, bold=depth < 2)

        gap = 12
        if (2 <= len(groups) <= 4 and all(len(g) > 1 for g in groups)
                and max(b.get('listLevel', 0) for b in items) <= 2):
            cols = 3 if len(groups) == 3 else 2
            w = (width - gap * (cols - 1)) / cols
            grid = measure(w)
            heights = [max(sum(r[-1] for r in group) for group in grid[i:i+cols])
                       for i in range(0, len(grid), cols)]
            total = sum(heights) + gap * (len(heights) - 1)
            if self.fits_here(total) and all(r[-1] <= 82 for g in grid for r in g):
                self.room(total)
                for i, group in enumerate(grid):
                    y = self.y
                    for row in group:
                        draw(row, left + i % cols * (w + gap), y, w)
                        y += row[-1]
                    if (i + 1) % cols == 0:
                        self.y += heights[i // cols] + gap
                return items

        groups = measure(width)
        if any(row[-1] > height for group in groups for row in group):
            return []
        for i, group in enumerate(groups):
            total = sum(row[-1] for row in group)
            if i and total <= height:
                self.room(total)
            for j, row in enumerate(group):
                reserve = row[-1]
                if j + 1 < len(group) and group[j + 1][2] > row[2]:
                    reserve += group[j + 1][-1]
                if not i and not j and not self.fits_here(reserve) and self.section_has_subsection:
                    return []
                self.room(reserve if reserve <= height else row[-1])
                draw(row, left, self.y, width)
                self.y += row[-1]
            self.y += gap
        return items

    def feature_row(self, items, texts, leads, marker):
        """One horizontal row: labeled measurements, two alternatives or a numbered sequence."""
        n = len(items)
        if n > 5 or len({b['list'] for b in items}) != 1:
            return False
        metrics = [MEASURE.fullmatch(t) for t in texts]
        labels = [re.match(r'[^:：。！？!?]{1,14}[:：] *', t) for t in texts]
        cuts = [lead or (m.end() if m and label_bounds(t, m.end())[0] < m.end() else 0)
                for lead, m, t in zip(leads, labels, texts)]
        if n <= 4 and all(metrics):
            mode = 'metric'
            cuts = [m.start('value') for m in metrics]
        elif n == 2 and all(cuts) and all(t[k:].strip() for t, k in zip(texts, cuts)):
            mode = 'compare'
        elif n >= 3 and sequential(items):
            mode = 'step'
            if not all(cuts) or not all(t[k:].strip() for t, k in zip(texts, cuts)):
                cuts = [0] * n
        else:
            return False
        gap = 16
        w = (self.box[2] - gap * (n - 1)) / n
        if items[0]['list'] == 'ul':
            marker = 0
        if w - marker < 90:
            return False
        head_size = 20 if n <= 3 else 17
        body_size = 19 if n <= 3 else 17
        if mode == 'metric':
            body_size = next((s for s in (38, 34, 30, 26) if all(
                self.metrics.width(t[k:], s) <= w - 36 for t, k in zip(texts, cuts))), 0)
            if not body_size:
                return False
        splits = [label_bounds(t, k) if k else (0, 0) for t, k in zip(texts, cuts)]
        head_h = max(self.panel_height(t[:a], w - marker, head_size) for t, (a, _) in zip(texts, splits))
        body_h = max(80, max(self.panel_height(t[b:], w, body_size) for t, (_, b) in zip(texts, splits)))
        if head_h > 80 or body_h > (195 if mode == 'compare' else 130) or not self.fits_here(head_h + body_h):
            return False
        self.room(head_h + body_h)
        for i, (block, text, (cut, start)) in enumerate(zip(items, texts, splits)):
            x = self.box[0] + i * (w + gap)
            runs = block['runs']
            if marker:
                self.panel(block, 'list-marker', [{'text': block['prefix']}], x, self.y,
                           marker if cut else w, head_h, head_size, bold=True)
            if cut:
                self.panel(block, mode + '-title', slice_runs(runs, 0, cut), x + marker,
                           self.y, w - marker, head_h, head_size, bold=True)
            self.panel(block, mode + '-body', slice_runs(runs, start, len(text)), x, self.y + head_h,
                       w, body_h, body_size, bold=mode == 'metric')
            if mode == 'step' and i < n - 1:
                self.add({'kind': 'rule', 'block': None, 'x': x + w, 'y': self.y + head_h / 2,
                          'w': gap, 'h': 2}, 'accent')
        self.y += head_h + body_h + 16
        return True

    def short_cards(self, items, texts):
        """Fit short parallel items by measured width, never by rewriting the text."""
        n = len(items)
        if not 2 <= n <= 9:
            return False
        left, _, width, _ = self.box
        gap = 14
        widest = max(self.metrics.width(t, 20) for t in texts)
        if n <= 5 and widest <= 20 * 6 and not any(re.search(r'[：:。！？]', t) for t in texts):
            w = (width - gap * (n - 1)) / n
            size = next((s for s in (30, 28, 26) if widest * s / 20 <= w - 36), None)
            if size and self.fits_here(108):
                self.room(108)
                for i, block in enumerate(items):
                    x = left + i * (w + gap)
                    self.rail(x, self.y, 4, w)
                    self.panel(block, 'list-keyword', block['runs'], x, self.y + 4, w, 104, size, bold=True)
                self.y += 108 + gap
                return True

        if n in (5, 7) and widest <= width * .7:
            h = 46
            if not self.fits_here(n * h):
                return False
            self.room(n * h)
            w = max(width * .55, widest + 72)
            x = left + (width - w) / 2
            for i, block in enumerate(items):
                self.panel(block, 'list-compact', block['runs'], x + 24, self.y, w - 24, h, 20)
                if i < n - 1:
                    self.rail(x + 10, self.y + h / 2, h, 1, 'guide')
                self.rail(x + 7, self.y + (h - 7) / 2, 7, 7)
                self.y += h
            self.y += gap
            return True

        candidates = {2: (2,), 3: (3,), 4: (2,), 6: (3, 2), 8: (4, 2), 9: (3,)}
        for cols in candidates.get(n, ()):
            w = (width - gap * (cols - 1)) / cols
            lines = max(len(self.metrics.lines(t, w - 40, 20)) for t in texts)
            if lines > 2:
                continue
            h = 64 if n // cols == 4 and lines == 1 else 72 if lines == 1 else 90
            total = (h + gap) * (n // cols) - gap
            if not self.fits_here(total):
                continue
            self.room(total)
            for i, block in enumerate(items):
                x = left + i % cols * (w + gap)
                y = self.y + i // cols * (h + gap)
                self.rail(x, y, h)
                self.panel(block, 'list-grid', block['runs'], x + 4, y, w - 4, h, 20)
            self.y += total + gap
            return True
        return False

    def list_cards(self, start: int):
        """Plan a flat list before emitting anything, so complex lists can fall back intact."""
        items = []
        for block in self.source['blocks'][start:]:
            if not block.get('list'):
                break
            if (block['type'] != 'paragraph' or block.get('quote')
                    or not block.get('prefix') or any('asset' in r for r in block['runs'])):
                return []
            items.append(block)
        if len(items) < 2:
            return []
        size = min(20, self.profile['pptx']['body_pt'])
        marker = max(46, max(self.metrics.width(b['prefix'], size) for b in items) + 12)
        left, top, width, height = self.box
        if marker > 90:
            return []
        gap = 12
        texts = [text_of(b['runs']) for b in items]
        if any(not t.strip() or '\n' in t for t in texts):
            return []
        if any(b.get('listLevel') for b in items):
            return self.tree_cards(items)
        if all(b['list'] == 'ul' for b in items):
            marker = 4
        # Prefer parallel claim/explanation columns for lists with explicit bold leads.
        leads = []
        for block, text in zip(items, texts):
            end = 0
            for run in block['runs']:
                if not run.get('bold'):
                    break
                end += len(run['text'])
            leads.append(end if 0 < end <= 32 and text[end:].strip() else 0)
        if self.feature_row(items, texts, leads, marker):
            return items
        if all(b['list'] == 'ul' for b in items) and not any(leads) and self.short_cards(items, texts):
            return items
        label_width = 0
        cols = 1
        if all(leads) and max(map(len, texts)) >= 24:
            size = min(size, 18)
            label_width = width * .32
            splits = [label_bounds(t, n) for t, n in zip(texts, leads)]
            counts = [max(len(self.metrics.lines(t[:a], label_width - 32, size)),
                          len(self.metrics.lines(t[b:], width - marker - label_width - 32, size)))
                      for t, (a, b) in zip(texts, splits)]
        else:
            # Keep each row in reading order. Never leave an unpaired half-width card.
            if len(items) % 2 == 0:
                counts = [len(self.metrics.lines(t, (width - gap) / 2 - marker - 32, size)) for t in texts]
                if max(counts) <= 3:
                    cols = 2
            if cols == 1:
                counts = [len(self.metrics.lines(t, width - marker - 32, size)) for t in texts]
        card = (width - gap * (cols - 1)) / cols
        if max(counts) > 6:
            return []
        rows = [max(counts[i:i+cols]) * size * 1.4 + 20 for i in range(0, len(items), cols)]
        total = sum(rows) + gap * (len(rows) - 1)
        if self.page is not None and self.y > top and self.y + total > top + height:
            # Do not strand an H3 or introductory sentence just to keep cards together.
            if self.y + rows[0] > top + height:
                return []
            if total <= height and not self.section_has_subsection:
                self.room(total)
        for row, h in enumerate(rows):
            self.room(h)
            for col in range(cols):
                index = row * cols + col
                block, text = items[index], texts[index]
                runs = block['runs']
                # Highlight an existing short label, never synthesize or rewrite one.
                label = re.match(r'[^:：。！？!?]{1,14}(?:：|: )', text)
                if not leads[index] and label and label.end() < len(text):
                    runs = [{**r, 'bold': True} for r in slice_runs(runs, 0, label.end())] + slice_runs(runs, label.end(), len(text))
                x = left + col * (card + gap)
                base = {'kind': 'text', 'block': block['id'], 'y': self.y, 'h': h, 'size': size}
                if block['list'] == 'ul':
                    self.rail(x, self.y, h)
                else:
                    self.add({**base, 'x': x, 'w': marker, 'bold': True,
                              'runs': [{'text': block['prefix']}]}, 'list-marker')
                if label_width:
                    end, start_body = splits[index]
                    self.add({**base, 'x': x + marker, 'w': label_width,
                              'runs': slice_runs(runs, 0, end)}, 'list-label')
                    runs = slice_runs(runs, start_body, len(text))
                self.add({**base, 'x': x + marker + label_width,
                          'w': card - marker - label_width, 'runs': runs}, 'list-body')
            self.y += h + gap
        return items

    def graphic_steps(self, blocks):
        if not 2 <= len(blocks) <= 5 or not sequential(blocks):
            return None
        marker = max(44, max(self.metrics.width(b['prefix'], 18) for b in blocks) + 12)
        if marker > 90:
            return None
        width = self.box[2] * .38 - marker
        heights = [self.panel_height(text_of(b['runs']), width, 18) for b in blocks]
        total = sum(heights) + 8 * (len(blocks) - 1)
        return (marker, heights, total) if total <= self.box[3] else None

    def text_graphic_group(self, start: int):
        """Return short prose or code followed by a landscape graphic for two-column layout."""
        blocks = self.source['blocks']
        if start >= len(blocks):
            return None
        kind = blocks[start]['type']
        if kind not in ('paragraph', 'code'):
            return None
        if kind == 'paragraph' and start > 0 and blocks[start - 1]['type'] == 'paragraph':
            return None
        text_blocks = []
        index = start
        if kind == 'code':
            block = blocks[index]
            if block.get('language') == 'mermaid':
                return None
            text_blocks.append(block)
            index += 1
        else:
            while index < len(blocks) and blocks[index]['type'] == 'paragraph' and len(text_blocks) < 5:
                block = blocks[index]
                if block.get('quote') or any('asset' in run for run in block.get('runs', [])):
                    return None
                text_blocks.append(block)
                index += 1
        if not text_blocks or index >= len(blocks) or blocks[index]['type'] != 'graphic':
            return None
        graphic = blocks[index]
        asset = self.assets[graphic['asset']]
        if asset['kind'] == 'formula' or asset['width'] / asset['height'] < 1.15:
            return None
        left_width = self.box[2] * .38
        if self.graphic_steps(text_blocks):
            return text_blocks, graphic
        line_count = 0
        for block in text_blocks:
            size = self.profile['pptx']['code_pt'] if block['type'] == 'code' else self.profile['pptx']['body_pt']
            indent = min(block.get('listLevel', 0), 5) * 18 if block.get('list') else 0
            text = block.get('text', '') if block['type'] == 'code' else block.get('prefix', '') + text_of(block['runs'])
            line_count += len(self.metrics.lines(text, left_width - indent - 14, size))
        if line_count > (7 if kind == 'code' else 9):
            return None
        return text_blocks, graphic

    def text_graphic(self, text_blocks, graphic):
        """Lay out concise editable prose/code beside a readable, uncropped landscape image."""
        asset = self.assets[graphic['asset']]
        ratio = asset['width'] / asset['height']
        gap = 28
        left_width = self.box[2] * .38
        right_width = self.box[2] - left_width - gap
        steps = self.graphic_steps(text_blocks)
        text_parts = []
        text_height = 0
        for block in ([] if steps else text_blocks):
            code = block['type'] == 'code'
            size = self.profile['pptx']['code_pt'] if code else self.profile['pptx']['body_pt']
            line_height = size * 1.4
            indent = min(block.get('listLevel', 0), 5) * 18 if block.get('list') else 0
            if code:
                runs = [{'text': block.get('text', '')}]
            else:
                runs = ([{'text': block['prefix']}] + block['runs']) if block.get('prefix') else block['runs']
            lines = self.metrics.lines(text_of(runs), left_width - indent - 14, size)
            height = max(1, len(lines)) * line_height + 8
            text_parts.append((block, runs, indent, height, size, code))
            text_height += height + 8
        text_height = steps[2] if steps else max(1, text_height - 8)

        def dimensions(available):
            height = min(available, right_width / ratio)
            return height * ratio, height

        if self.page is None:
            self.new_page()
        available = self.box[1] + self.box[3] - self.y
        image_width, image_height = dimensions(available)
        minimum_width = self.box[2] * .45
        if max(text_height, image_height) > available or image_width < minimum_width:
            if self.section_has_subsection and self.y > self.box[1]:
                return False
            self.new_page()
            available = self.box[3]
            image_width, image_height = dimensions(available)
        # If a very wide screenshot cannot reach the preferred width even on a fresh
        # page, the full-width graphic path is more readable than a narrow column.
        if image_width < minimum_width:
            return False

        pair_height = max(text_height, image_height)
        text_y = self.y + max(0, (pair_height - text_height) / 2)
        if steps:
            marker, heights, _ = steps
            for block, h in zip(text_blocks, heights):
                self.panel(block, 'list-marker', [{'text': block['prefix']}], self.box[0], text_y,
                           marker, h, 18, bold=True)
                self.panel(block, 'step-side', block['runs'], self.box[0] + marker, text_y,
                           left_width - marker, h, 18)
                text_y += h + 8
        for block, runs, indent, height, size, code in text_parts:
            element = {'kind': 'text', 'block': block['id'], 'x': self.box[0] + indent, 'y': text_y,
                       'w': left_width - indent, 'h': height, 'size': size, 'runs': runs}
            if code:
                element['code'] = True
            self.add(element)
            text_y += height + 8
        self.add({'kind': 'image', 'block': graphic['id'], 'asset': asset['id'],
                  'x': self.box[0] + left_width + gap + (right_width - image_width) / 2,
                  'y': self.y + max(0, (pair_height - image_height) / 2),
                  'w': image_width, 'h': image_height})
        self.y += pair_height + 18
        return True

    def graphic(self, block, following=None):
        asset = self.assets[block["asset"]]
        ratio = asset["width"] / asset["height"]
        # Formula images are kept at readable natural size rather than blown up and
        # may still reserve room for a short explanatory paragraph.
        reserve = 0
        if asset['kind'] == 'formula' and following and following['type'] == 'paragraph' and not any('asset' in run for run in following['runs']):
            size = self.profile['pptx']['body_pt']
            count = len(self.metrics.lines(following.get('prefix', '') + text_of(following['runs']), self.box[2] - 14, size))
            if count <= 3: reserve = count * size * 1.4 + 16
        maximum_h = min(self.box[3] - 26 - reserve, 80 if asset["kind"] == "formula" else self.box[3] - 26)
        width, height = min(self.box[2], maximum_h * ratio), min(maximum_h, self.box[2] / ratio)
        # A regular screenshot may shrink moderately, but it must move to a fresh
        # slide rather than collapse into the small remainder beneath body text.
        if self.page is not None:
            remaining = self.box[1] + self.box[3] - self.y - 26 - reserve
            minimum_height = min(height, max(180, height * .72)) if asset['kind'] != 'formula' else height * .75
            if minimum_height <= remaining < height:
                height = remaining; width = height * ratio
        self.room(height + 26 + reserve)
        self.add({"kind": "image", "block": block["id"], "asset": asset["id"], "x": self.box[0] + (self.box[2] - width) / 2,
                  "y": self.y, "w": width, "h": height})
        self.y += height + 26

    def table(self, block):
        rows = block["rows"]
        if not rows or not rows[0]:
            raise ValueError("Empty table")
        if any(len(row) != len(rows[0]) for row in rows):
            raise ValueError("Inconsistent table columns")
        if any('asset' in run for row in rows for cell in row for run in cell):
            raise ValueError("Table cells with graphics require manual layout in this proof")
        size, count = self.profile["pptx"]["table_pt"], len(rows[0])
        if count > 6:
            raise ValueError("Proof supports at most 6 table columns; no silent shrinking")
        widths = [self.box[2] / count] * count
        if count == 3:
            widths = [self.box[2] * .15, self.box[2] * .40, self.box[2] * .45]
        heights = [max(len(self.metrics.lines(text_of(cell), widths[i] - 20, size)) for i, cell in enumerate(row)) * size * 1.4 + 14 for row in rows]
        if any(h + heights[0] > self.box[3] for h in heights[1:]):
            raise ValueError("A table row exceeds a slide; manual restructuring required")
        start = 1
        while start < len(rows):
            self.room(heights[0] + heights[start])
            end, height = start, heights[0]
            while end < len(rows) and self.y + height + heights[end] <= self.box[1] + self.box[3]:
                height += heights[end]; end += 1
            self.add({"kind": "table", "block": block["id"], "x": self.box[0], "y": self.y, "w": self.box[2], "h": height,
                      "size": size, "rows": [rows[0], *rows[start:end]], "row_indices": [0, *range(start, end)],
                      "widths": widths, "heights": [heights[0], *heights[start:end]]})
            self.y += height + 12
            start = end
        if len(rows) == 1:
            self.room(heights[0])
            self.add({"kind": "table", "block": block["id"], "x": self.box[0], "y": self.y, "w": self.box[2], "h": heights[0],
                      "size": size, "rows": rows, "row_indices": [0], "widths": widths, "heights": heights})
            self.y += heights[0] + 12

    def subsection_reserve(self, index: int) -> float:
        """Keep an H3 with the start of its own content instead of orphaning it."""
        size = self.profile['pptx']['body_pt']
        group = self.text_graphic_group(index + 1)
        if group:
            text_blocks, graphic = group
            left_width = self.box[2] * .38
            text_height = 0
            for block in text_blocks:
                size = self.profile['pptx']['code_pt'] if block['type'] == 'code' else self.profile['pptx']['body_pt']
                indent = min(block.get('listLevel', 0), 5) * 18 if block.get('list') else 0
                text = block.get('text', '') if block['type'] == 'code' else block.get('prefix', '') + text_of(block['runs'])
                text_height += len(self.metrics.lines(text, left_width - indent - 14, size)) * size * 1.4 + 16
            asset = self.assets[graphic['asset']]
            steps = self.graphic_steps(text_blocks)
            if steps:
                text_height = steps[2]
            image_height = (self.box[2] - left_width - 28) * asset['height'] / asset['width']
            # If a whole group cannot share a page with the H3, keep the heading
            # with ordinary paragraphs instead of reserving an impossible height.
            return max(text_height, image_height)
        for candidate in self.source['blocks'][index + 1:]:
            kind = candidate['type']
            if kind == 'break' or (kind == 'heading' and candidate['level'] <= 3):
                return 0
            if kind in ('paragraph', 'heading'):
                text = candidate.get('prefix', '') + text_of(candidate['runs'])
                indent = min(candidate.get('listLevel', 0), 5) * 22 if candidate.get('list') else 0
                return min(2, max(1, len(self.metrics.lines(text, self.box[2] - indent - 14, size)))) * size * 1.4 + 16
            if kind == 'code':
                return size * 1.4 + 16
            if kind == 'graphic':
                return 120
            if kind == 'table':
                return size * 1.4 + 28
        return 0

    def build(self):
        consumed = set()
        for index, block in enumerate(self.source["blocks"]):
            if block['id'] in consumed:
                continue
            kind = block["type"]
            if index == 0 and kind == "heading" and block["level"] == 1:
                title = text_of(block["runs"])
                if any('asset' in run for run in block['runs']):
                    raise ValueError('封面标题暂不支持图片或公式，请移至正文。')
                heading = self.heading(block['runs'], 7 * 72, 160, (36, 34, 32, 30, 28), 3, '封面标题')
                subtitle_y = max(3.85 * 72, 2.35 * 72 + heading['h'] + 12)
                version_y = max(4.97 * 72, subtitle_y + .6 * 72 + 20)
                self.page = {"layout": "cover", "title": title, "elements": []}
                self.pages.append(self.page)
                self.add({"kind": "text", "block": block["id"], "x": .87 * 72, "y": 2.35 * 72, "w": 7 * 72,
                          "bold": True, **heading})
                self.add({"kind": "text", "block": None, "x": .87 * 72, "y": subtitle_y, "w": 7 * 72, "h": .6 * 72,
                          "size": 16, "runs": [{"text": self.profile['sample_metadata']['subtitle']}]})
                self.add({"kind": "text", "block": None, "x": .87 * 72, "y": version_y, "w": 5.55 * 72, "h": .6 * 72,
                          "size": 14, "runs": [{"text": self.profile['sample_metadata']['version']}]})
                self.page = None; self.title = "概览"
                self.section_has_subsection = False
            elif kind == "heading" and block["level"] <= 2:
                if any('asset' in run for run in block['runs']):
                    raise ValueError('章节标题暂不支持图片或公式，请移至正文。')
                self.section_has_subsection = False
                self.new_page(text_of(block["runs"]), block["id"], block['runs'])
            elif kind == "heading" and block["level"] == 3:
                # One third-level topic per content page makes numbered subsections
                # scannable, while the reserve prevents a heading at the page bottom.
                if self.page is not None and self.section_has_subsection:
                    self.new_page()
                size = self.profile['pptx']['body_pt']
                heading_height = max(1, len(self.metrics.lines(text_of(block['runs']), self.box[2] - 14, size))) * size * 1.4 + 8
                reserve = self.subsection_reserve(index)
                self.room(min(self.box[3], heading_height + 8 + reserve))
                self.section_has_subsection = True
                self.paragraph(block, [{**run, "bold": True} for run in block['runs']], size)
            elif kind in ("paragraph", "heading"):
                if kind == 'heading' and block['level'] == 4:
                    cards = self.heading_cards(index)
                    if cards:
                        consumed.update(item['id'] for item in cards)
                        continue
                group = self.text_graphic_group(index) if kind == 'paragraph' else None
                if group:
                    paragraphs, graphic = group
                    if self.text_graphic(paragraphs, graphic):
                        consumed.update(item['id'] for item in paragraphs)
                        consumed.add(graphic['id'])
                        continue
                if kind == 'paragraph' and self.takeaway(block):
                    continue
                if kind == 'paragraph' and self.code_explanation(index):
                    consumed.add(self.source['blocks'][index+1]['id'])
                    continue
                if kind == 'paragraph' and self.prose_pair(index):
                    consumed.add(self.source['blocks'][index+1]['id'])
                    continue
                if kind == 'paragraph' and self.prose(index):
                    continue
                if block.get('list') and (index == 0 or not self.source['blocks'][index - 1].get('list')):
                    cards = self.list_cards(index)
                    if cards:
                        consumed.update(item['id'] for item in cards)
                        continue
                    # Keep a short contiguous list together instead of orphaning its last item.
                    height = 0
                    for candidate in self.source['blocks'][index:]:
                        if not candidate.get('list') or any('asset' in run for run in candidate.get('runs', [])): break
                        size = self.profile['pptx']['body_pt']
                        indent = min(candidate.get('listLevel', 0), 5) * 22
                        height += len(self.metrics.lines(candidate.get('prefix', '') + text_of(candidate['runs']), self.box[2] - indent - 14, size)) * size * 1.4 + 16
                    if 0 < height <= self.box[3]: self.room(height)
                runs = [{"text": block["prefix"]}] + block['runs'] if block.get('prefix') else block['runs']
                if kind == "heading":
                    runs = [{**run, "bold": True} for run in runs]
                self.paragraph(block, runs, self.profile["pptx"]["body_pt"])
            elif kind == "code":
                if block.get('language') == 'mermaid':
                    if self.page is None: self.new_page()
                    self.page.setdefault('notes', []).append({'block': block['id'], 'text': block['text']})
                else:
                    group = self.text_graphic_group(index)
                    if group:
                        text_blocks, graphic = group
                        if self.text_graphic(text_blocks, graphic):
                            consumed.update(item['id'] for item in text_blocks)
                            consumed.add(graphic['id'])
                            continue
                    if self.code_explanation(index):
                        consumed.add(self.source['blocks'][index+1]['id'])
                        continue
                    self.paragraph(block, [{"text": block["text"]}], self.profile["pptx"]["code_pt"], code=True)
            elif kind == "graphic":
                next_index = index + 1
                if next_index < len(self.source['blocks']) and self.source['blocks'][next_index].get('language') == 'mermaid': next_index += 1
                following = self.source['blocks'][next_index] if next_index < len(self.source['blocks']) else None
                self.graphic(block, following)
            elif kind == "table":
                self.table(block)
            elif kind == "break":
                self.page = None
            elif kind == "rule":
                self.room(12)
                self.add({"kind": "rule", "block": block["id"], "x": self.box[0], "y": self.y, "w": self.box[2], "h": 2})
                self.y += 12
            else:
                raise ValueError(f"Unsupported block: {kind}")
        # Balance standalone panels only after pagination. Do not shift ordinary
        # prose, images or headings, or change which source blocks share a slide.
        for page in self.pages:
            body = page['elements'][1:]
            if page['layout'] != 'content' or not body:
                continue
            roles = {e['name'].rsplit(':', 1)[-1] for e in body}
            if not roles <= PANEL_COLORS.keys() | {'accent', 'guide'}:
                continue
            bottom = max(e['y'] + e['h'] for e in body)
            shift = max(0, self.box[1] + self.box[3] - bottom) * .42
            for element in body:
                element['y'] += shift
        return self.pages


# Shape roles also identify the matching OfficeCanvas styles. Tuple: fill, ink.
GUIDE_COLOR = 'DED8D0'
MIDDLE_PANELS = {'list-marker', 'list-keyword', 'list-grid', 'list-compact', 'list-label', 'list-body'}
PANEL_COLORS = {
    'list-keyword': ('F2E9DE', None), 'list-grid': ('F4F1ED', None), 'list-compact': ('F4F1ED', None),
    'tree-title': ('F2E9DE', None), 'tree-branch': ('F4F1ED', None), 'tree-leaf': ('FAF8F5', None),
    'prose-lead': ('F2E9DE', None), 'prose': ('FAF8F5', None),
    'list-marker': ('F9E6DF', 'C74634'), 'list-label': ('F2E9DE', None), 'list-body': ('F4F1ED', None),
    'takeaway': ('F9E6DF', None), 'snippet': ('F4F1ED', None), 'explanation': ('E9F1EF', None),
    'compare-title': ('F2E9DE', None), 'compare-body': ('F4F1ED', None),
    'step-title': ('F2E9DE', None), 'step-body': ('F4F1ED', None), 'step-side': ('F4F1ED', None),
    'metric-title': ('F2E9DE', None), 'metric-body': ('F4F1ED', 'A63726'),
}


def ppt_font(run, size, profile, bold=False, code=False):
    run.font.size = Pt(size)
    run.font.name = profile['fonts']['code' if code else 'latin']
    run.font.bold = bold
    run.font.color.rgb = RGBColor.from_string(profile['colors']['text'])
    rpr = run._r.get_or_add_rPr()
    ea = PptElement('a:ea'); ea.set('typeface', profile['fonts']['east_asia']); rpr.append(ea)


def ppt_text(frame, runs, size, profile, *, bold=False, code=False, nowrap=False):
    frame.clear(); frame.word_wrap = not nowrap
    frame.auto_size = MSO_AUTO_SIZE.NONE
    frame.margin_left = frame.margin_right = Pt(3)
    frame.margin_top = frame.margin_bottom = Pt(1)
    frame.vertical_anchor = MSO_ANCHOR.TOP
    paragraph = frame.paragraphs[0]
    paragraph.line_spacing = Pt(size * 1.4)
    paragraph.space_before = paragraph.space_after = Pt(0)
    for item in runs:
        if 'asset' in item:
            raise ValueError('Unplaced inline asset')
        pieces = item.get('text', '').split('\n')
        for i, text in enumerate(pieces):
            if i:
                paragraph.add_line_break()
            if text:
                run = paragraph.add_run(); run.text = text
                ppt_font(run, size, profile, bold or item.get('bold', False), code or item.get('code', False))
                run.font.italic = item.get('italic', False)
                rpr = run._r.get_or_add_rPr()
                if item.get('underline'): rpr.set('u', 'sng')
                if item.get('strike'): rpr.set('strike', 'sngStrike')
                if item.get('href'):
                    run.hyperlink.address = item['href']


def clean_presentation(prs):
    # Drop all example slides and their relationships, not just the visible IDs.
    for item in list(prs.slides._sldIdLst):
        prs.part.drop_rel(item.rId); prs.slides._sldIdLst.remove(item)
    for owner in [*prs.slide_masters, *prs.slide_layouts]:
        for shape in list(owner.shapes):
            if shape.is_placeholder:
                # Clear demonstration strings, but retain template styles/geometry.
                if shape.has_text_frame:
                    for p in shape.text_frame.paragraphs:
                        for child in list(p._p):
                            if child.tag.rsplit('}', 1)[-1] != 'pPr':
                                p._p.remove(child)
                if shape.placeholder_format.type in (13, 15, 16):  # slide number, footer, date
                    shape._element.getparent().remove(shape._element)


def write_pptx(source, profile, pages, directory):
    prs = Presentation(ROOT / profile['pptx']['path'])
    expected = profile['pptx']['expected_slide_inches']
    if abs(prs.slide_width / 914400 - expected[0]) > .001 or abs(prs.slide_height / 914400 - expected[1]) > .001:
        raise ValueError('Template slide size changed; adapter must be reviewed')
    clean_presentation(prs)
    layouts = {layout.name: layout for layout in prs.slide_layouts}
    assets = {asset['id']: asset for asset in source['assets']}
    for number, page in enumerate(pages, 1):
        layout = layouts[profile['pptx']['layouts'][page['layout']]]
        slide = prs.slides.add_slide(layout)
        for shape in list(slide.placeholders):
            shape._element.getparent().remove(shape._element)
        for element in page['elements']:
            x, y, w, h = [Pt(element[key]) for key in ('x', 'y', 'w', 'h')]
            if element['kind'] == 'text':
                shape = slide.shapes.add_textbox(x, y, w, h)
                runs = element['runs']
                if 'line_runs' in element:
                    runs = []
                    for i, line in enumerate(element['line_runs']):
                        if i: runs.append({'text': '\n'})
                        runs.extend(line)
                ppt_text(shape.text_frame, runs, element['size'], profile, bold=element.get('bold', False), code=element.get('code', False), nowrap='line_runs' in element or element.get('nowrap', False))
                role = element['name'].rsplit(':', 1)[-1]
                if role in PANEL_COLORS:
                    fill, ink = PANEL_COLORS[role]
                    frame = shape.text_frame
                    if role in MIDDLE_PANELS:
                        frame.vertical_anchor = MSO_ANCHOR.MIDDLE
                    else:
                        frame.margin_top = Pt(9)
                    if role in ('list-marker', 'list-keyword'):
                        frame.paragraphs[0].alignment = PP_ALIGN.CENTER
                    if role != 'list-marker':
                        frame.margin_left = frame.margin_right = Pt(12)
                    shape.fill.solid()
                    shape.fill.fore_color.rgb = RGBColor.from_string(fill)
                    if ink:
                        for run in frame.paragraphs[0].runs:
                            run.font.color.rgb = RGBColor.from_string(ink)
                elif element.get('code') or element.get('quote'):
                    shape.fill.solid(); shape.fill.fore_color.rgb = RGBColor.from_string(profile['colors']['table_alternate'])
            elif element['kind'] == 'image':
                asset = assets[element['asset']]
                shape = slide.shapes.add_picture(str(safe_asset(directory, asset['file'])), x, y, width=w, height=h)
                shape._element.nvPicPr.cNvPr.set('descr', asset['alt'])
            elif element['kind'] == 'table':
                shape = slide.shapes.add_table(len(element['rows']), len(element['widths']), x, y, w, h)
                table = shape.table
                for i, width in enumerate(element['widths']): table.columns[i].width = Pt(width)
                for i, row in enumerate(element['rows']):
                    table.rows[i].height = Pt(element['heights'][i])
                    for j, runs in enumerate(row):
                        cell = table.cell(i, j)
                        ppt_text(cell.text_frame, runs, element['size'], profile, bold=i == 0)
                        cell.margin_top = Pt(6); cell.margin_bottom = Pt(4)
                        cell.margin_left = cell.margin_right = Pt(8)
                        cell.fill.solid(); cell.fill.fore_color.rgb = RGBColor.from_string(profile['colors']['table_header'] if i == 0 else profile['colors']['table_alternate'] if i % 2 else 'FFFFFF')
                        if i == 0:
                            for run in cell.text_frame.paragraphs[0].runs: run.font.color.rgb = RGBColor(255, 255, 255)
            elif element['kind'] == 'rule':
                shape = slide.shapes.add_shape(1, x, y, w, h)
                shape.text_frame.auto_size = MSO_AUTO_SIZE.NONE
                color = GUIDE_COLOR if element['name'].endswith(':guide') else profile['colors']['accent']
                shape.fill.solid(); shape.fill.fore_color.rgb = RGBColor.from_string(color)
                shape.line.fill.background()
            else:
                raise ValueError(f"Unsupported layout element: {element['kind']}")
            shape.name = element['name']
        for x, width, text in [(.84, .35, str(number)), (1.23, 7.0, profile['pptx']['copyright']), (9, 3.6, profile['sample_metadata']['footer'])]:
            box = slide.shapes.add_textbox(Inches(x), Inches(7.04), Inches(width), Inches(.28))
            box.name = 'tk:footer'
            ppt_text(box.text_frame, [{'text': text}], 8, profile)
        if page.get('notes'):
            slide.notes_slide.notes_text_frame.text = '\n\n'.join(f'Markdown source [{item["block"]}]\n{item["text"]}' for item in page['notes'])
    prs.core_properties.title = pages[0]['title']
    prs.core_properties.author = ''; prs.core_properties.last_modified_by = ''
    prs.core_properties.subject = profile.get('document_subject', 'Template adaptation proof — not delivery-approved')
    prs.core_properties.keywords = ''; prs.core_properties.comments = ''
    prs.save(directory / 'aibs-markdown-proof.pptx')


def word_font(run, profile, size=None, code=False):
    # DOCX keeps each original template style's Latin font (Title/Heading/Normal).
    if code: run.font.name = profile['fonts']['code']
    if size: run.font.size = WordPt(size)
    rfonts = run._element.get_or_add_rPr().get_or_add_rFonts()
    rfonts.set(qn('w:eastAsia'), profile['fonts']['east_asia'])


def word_runs(paragraph, runs, profile, assets, directory, code=False):
    for item in runs:
        run = paragraph.add_run()
        if 'asset' in item:
            asset = assets[item['asset']]
            graphic = run.add_picture(str(safe_asset(directory, asset['file'])), height=WordPt(15))
            graphic._inline.docPr.set('descr', asset['alt'])
            continue
        run.text = item.get('text', '')
        if 'bold' in item: run.bold = item['bold']
        if 'italic' in item: run.italic = item['italic']
        if item.get('underline'):
            underline = OxmlElement('w:u'); underline.set(qn('w:val'), 'single'); run._element.get_or_add_rPr().append(underline)
        if item.get('strike'):
            strike = OxmlElement('w:strike'); run._element.get_or_add_rPr().append(strike)
        word_font(run, profile, 9 if code else None, code or item.get('code', False))
        if item.get('href'):
            link = OxmlElement('w:hyperlink')
            link.set(qn('r:id'), paragraph.part.relate_to(item['href'], REL.HYPERLINK, is_external=True))
            run.font.color.rgb = WordColor.from_string('2C5967'); run.font.underline = True
            link.append(run._r); paragraph._p.append(link)


def word_field(paragraph, instruction, cached):
    field = OxmlElement('w:fldSimple'); field.set(qn('w:instr'), instruction)
    run = OxmlElement('w:r'); text = OxmlElement('w:t'); text.text = cached
    run.append(text); field.append(run); paragraph._p.append(field)


def write_docx(source, profile, directory):
    doc = Document(ROOT / profile['docx']['path'])
    if len(doc.sections) != 2:
        raise ValueError('Word section structure changed; adapter must be reviewed')
    cover_section = deepcopy(doc.sections[0]._sectPr)
    body_section = deepcopy(doc.sections[1]._sectPr)
    body = doc.element.body
    for element in list(body): body.remove(element)
    body.append(body_section)
    assets = {asset['id']: asset for asset in source['assets']}
    for name in profile['docx']['styles'].values():
        if name not in doc.styles: raise ValueError(f'Missing Word style: {name}')
    # Keep template paragraph design; apply an explicit Chinese font proposal.
    for name in profile['docx']['styles'].values():
        style = doc.styles[name]
        rpr = style.element.get_or_add_rPr()
        fonts = rpr.find(qn('w:rFonts'))
        if fonts is None: fonts = OxmlElement('w:rFonts'); rpr.insert(0, fonts)
        fonts.set(qn('w:eastAsia'), profile['fonts']['east_asia'])
    blocks = source['blocks']
    has_title = bool(blocks and blocks[0]['type'] == 'heading' and blocks[0]['level'] == 1)
    title = text_of(blocks[0]['runs']) if has_title else 'Markdown 文档'
    paragraph = doc.add_paragraph(style='Title')
    word_runs(paragraph, blocks[0]['runs'] if has_title else [{'text': title}], profile, assets, directory)
    for text, style in [(profile['sample_metadata']['subtitle'], 'Subtitle'), (profile['sample_metadata']['version'], 'Cover date and Info'), (profile['docx']['copyright'], 'Cover date and Info')]:
        paragraph = doc.add_paragraph(style=style); word_runs(paragraph, [{'text': text}], profile, assets, directory)
    boundary = doc.add_paragraph()
    boundary._p.get_or_add_pPr().append(cover_section)
    # TOC is deliberately not fabricated: pagination must be verified in Office.
    for block in blocks[1:] if has_title else blocks:
        kind = block['type']
        if kind in ('paragraph', 'heading', 'code'):
            style = 'Heading ' + str(min(3, block['level'])) if kind == 'heading' else 'Code' if kind == 'code' else 'Normal'
            paragraph = doc.add_paragraph(style=style)
            if kind == 'code':
                paragraph.paragraph_format.keep_with_next = False
                paragraph.paragraph_format.keep_together = False
                paragraph.paragraph_format.space_before = WordPt(6)
                paragraph.paragraph_format.space_after = WordPt(8)
                shade = OxmlElement('w:shd'); shade.set(qn('w:fill'), profile['colors']['table_alternate']); paragraph._p.get_or_add_pPr().append(shade)
            if block.get('quote'):
                paragraph.paragraph_format.left_indent = WordInches(.2)
            if block.get('list'):
                # Markers remain editable literal text, but preserve Markdown hierarchy
                # with a hanging indent so wrapped lines align after the marker.
                indent = WordInches(.28 * (block.get('listLevel', 0) + 1))
                paragraph.paragraph_format.left_indent = indent
                paragraph.paragraph_format.first_line_indent = WordInches(-.18)
            if block.get('prefix'):
                word_runs(paragraph, [{'text': block['prefix']}], profile, assets, directory)
            runs = [{'text': block['text']}] if kind == 'code' else block['runs']
            word_runs(paragraph, runs, profile, assets, directory, code=kind == 'code')
        elif kind == 'graphic':
            asset = assets[block['asset']]
            section = doc.sections[-1]
            width = (section.page_width - section.left_margin - section.right_margin) / 914400
            max_height = 5.8 if asset['kind'] != 'formula' else .7
            width = min(width, max_height * asset['width'] / asset['height'])
            paragraph = doc.add_paragraph()
            paragraph.paragraph_format.keep_together = True
            picture = paragraph.add_run().add_picture(str(safe_asset(directory, asset['file'])), width=WordInches(width))
            picture._inline.docPr.set('descr', asset['alt'])
        elif kind == 'table':
            table = doc.add_table(rows=0, cols=len(block['rows'][0]))
            table.autofit = False
            table.style = 'Table Grid'
            section = doc.sections[-1]
            width = (section.page_width - section.left_margin - section.right_margin) / 914400
            for column in table.columns: column.width = WordInches(width / len(table.columns))
            for index, row in enumerate(block['rows']):
                cells = table.add_row().cells
                props = table.rows[-1]._tr.get_or_add_trPr()
                props.append(OxmlElement('w:cantSplit'))
                if index == 0: props.append(OxmlElement('w:tblHeader'))
                for cell, runs in zip(cells, row):
                    word_runs(cell.paragraphs[0], runs, profile, assets, directory)
                    shade = OxmlElement('w:shd'); shade.set(qn('w:fill'), profile['colors']['table_header'] if index == 0 else profile['colors']['table_alternate'] if index % 2 else 'FFFFFF')
                    cell._tc.get_or_add_tcPr().append(shade)
                    if index == 0:
                        for run in cell.paragraphs[0].runs:
                            run.bold = True; run.font.color.rgb = WordColor(255, 255, 255)
            doc.add_paragraph()
        elif kind == 'rule':
            paragraph = doc.add_paragraph()
            border = OxmlElement('w:pBdr'); bottom = OxmlElement('w:bottom')
            for key, value in {'val': 'single', 'sz': '8', 'color': profile['colors']['accent']}.items(): bottom.set(qn('w:' + key), value)
            border.append(bottom); paragraph._p.get_or_add_pPr().append(border)
        elif kind == 'break':
            # Slide directives do not force unrelated Word page breaks.
            continue
        else:
            raise ValueError(f'Unsupported Word block: {kind}')
    for section in doc.sections:
        for footer in (section.footer, section.first_page_footer, section.even_page_footer):
            footer.is_linked_to_previous = False
            for child in list(footer._element): footer._element.remove(child)
            paragraph = footer.add_paragraph()
            word_runs(paragraph, [{'text': profile['docx']['copyright'] + ' / ' + profile['sample_metadata']['footer'] + ' / '}], profile, assets, directory)
            for run in paragraph.runs: run.font.size = WordPt(8)
            word_field(paragraph, 'PAGE', '1')
    update = doc.settings.element.find(qn('w:updateFields'))
    if update is None: update = OxmlElement('w:updateFields'); doc.settings.element.append(update)
    update.set(qn('w:val'), 'true')
    doc.core_properties.title = title
    doc.core_properties.author = ''; doc.core_properties.last_modified_by = ''
    doc.core_properties.subject = profile.get('document_subject', 'Template adaptation proof — not delivery-approved')
    doc.core_properties.keywords = ''; doc.core_properties.comments = ''
    # Remove stale example comments/embeddings/custom data relationships after body replacement.
    for rel in list(doc.part.rels.values()):
        if rel.reltype.rsplit('/', 1)[-1] in ('comments', 'customXml', 'chart', 'oleObject', 'package'):
            doc.part.drop_rel(rel.rId)
    doc.save(directory / 'aibs-markdown-proof.docx')


def write_preview(source, profile, pages, directory):
    """An explicitly approximate HTML layout proof, never labelled an Office render."""
    template = Presentation(ROOT / profile['pptx']['path'])
    layouts = {layout.name: layout for layout in template.slide_layouts}
    assets = {asset['id']: asset for asset in source['assets']}
    def styled_runs(runs):
        out = []
        for run in runs:
            text = html.escape(run.get('text', ''))
            if run.get('bold'): text = f'<b>{text}</b>'
            if run.get('italic'): text = f'<i>{text}</i>'
            if run.get('underline'): text = f'<u>{text}</u>'
            if run.get('strike'): text = f'<s>{text}</s>'
            if run.get('code'): text = f'<code>{text}</code>'
            out.append(text)
        return ''.join(out)
    markup = ['<!doctype html><meta charset="utf-8"><title>AIBS 排版检查样稿</title>',
              '<style>body{background:#e7e5e4;margin:24px;color:#312d2a;font-family:"Noto Sans CJK SC",Arial,sans-serif} .page{position:relative;width:960pt;height:540pt;margin:24px 0;background:#fcfbfa;overflow:hidden} .item{position:absolute;box-sizing:border-box} .text{padding:1pt 3pt;white-space:pre-wrap;overflow:hidden} table{border-collapse:collapse;table-layout:fixed} td{padding:6pt 8pt;vertical-align:top;overflow:hidden} .warning{max-width:1000px;background:#fff4dc;padding:16px} code{font-family:Consolas,monospace}</style>',
              '<div class="warning"><b>仅供排版检查：HTML 近似预览，不是 Office 文件渲染。</b><br>原模板装饰图＋生成布局；字体替换、Word 分页和 Office 兼容性仍须人工验收。文字与表格在 PPTX 中不是整页截图。<br>浏览器不能显示的 WMF 母版装饰用虚线框标记；PPTX 中保留原始图形。</div>']
    for number, page in enumerate(pages, 1):
        markup.append(f'<section class="page" data-page="{number}">')
        layout = layouts[profile['pptx']['layouts'][page['layout']]]
        owners = [layout.slide_master, layout] if layout._element.get('showMasterSp') != '0' else [layout]
        for owner_index, owner in enumerate(owners):
            for i, shape in enumerate(owner.shapes):
                if shape.shape_type == MSO_SHAPE_TYPE.PICTURE:
                    image = shape.image
                    if image.ext not in ('png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'):
                        markup.append(f'<div class="item" data-preview-placeholder="{image.ext}" title="{image.ext} decoration retained in PPTX, not rendered here" style="left:{shape.left/12700}pt;top:{shape.top/12700}pt;width:{shape.width/12700}pt;height:{shape.height/12700}pt;border:1px dashed #c74634;font-size:6pt">{image.ext}</div>')
                        continue
                    name = f'assets/template-{page["layout"]}-{owner_index}-{i}.{image.ext}'
                    (directory / name).write_bytes(image.blob)
                    markup.append(f'<img class="item" src="{name}" alt="" style="left:{shape.left/12700}pt;top:{shape.top/12700}pt;width:{shape.width/12700}pt;height:{shape.height/12700}pt">')
        for element in page['elements']:
            geometry = ';'.join(f'{css}:{element[key]}pt' for css, key in [('left', 'x'), ('top', 'y'), ('width', 'w'), ('height', 'h')])
            kind = element['kind']
            if kind == 'text':
                extra = 'font-family:Consolas,"Noto Sans CJK SC",monospace;' if element.get('code') else ''
                extra += 'font-weight:bold;' if element.get('bold') else ''
                extra += 'background:#f4f1ed;' if element.get('code') or element.get('quote') else ''
                role = element['name'].rsplit(':', 1)[-1]
                if role in PANEL_COLORS:
                    fill, ink = PANEL_COLORS[role]
                    padding = '0 12pt' if role in MIDDLE_PANELS else '9pt 12pt 0'
                    if role == 'list-marker':
                        padding = '0;white-space:normal'
                    if role in MIDDLE_PANELS:
                        extra += 'display:grid;align-items:center;'
                    if role in ('list-marker', 'list-keyword'):
                        extra += 'text-align:center;'
                    extra += f'background:#{fill};padding:{padding};'
                    if ink:
                        extra += f'color:#{ink};'
                content = ''.join(f'<div style="white-space:pre;min-height:1.4em">{styled_runs(line)}</div>' for line in element['line_runs']) if 'line_runs' in element else styled_runs(element['runs'])
                if role in MIDDLE_PANELS:
                    content = f'<span>{content}</span>'
                markup.append(f'<div class="item text" data-object="{element["name"]}" style="{geometry};font-size:{element["size"]}pt;line-height:1.4;{extra}">{content}</div>')
            elif kind == 'image':
                asset = assets[element['asset']]
                markup.append(f'<img class="item" src="{asset["file"]}" alt="{html.escape(asset["alt"], quote=True)}" style="{geometry}">')
            elif kind == 'table':
                markup.append(f'<table class="item" data-object="{element["name"]}" style="{geometry};font-size:{element["size"]}pt;line-height:1.4"><colgroup>')
                markup.extend(f'<col style="width:{width}pt">' for width in element['widths'])
                markup.append('</colgroup>')
                for i, row in enumerate(element['rows']):
                    color = 'background:#312d2a;color:white;font-weight:bold' if i == 0 else 'background:#f4f1ed' if i % 2 else 'background:white'
                    markup.append(f'<tr style="height:{element["heights"][i]}pt;{color}">')
                    markup.extend(f'<td>{styled_runs(cell)}</td>' for cell in row)
                    markup.append('</tr>')
                markup.append('</table>')
            else:
                color = GUIDE_COLOR if element['name'].endswith(':guide') else profile['colors']['accent']
                markup.append(f'<div class="item" style="{geometry};background:#{color}"></div>')
        markup.append(f'<div class="item" style="left:60pt;top:507pt;font-size:8pt">{number}　{html.escape(profile["pptx"]["copyright"])}　 ·　{profile["sample_metadata"]["footer"]}</div></section>')
    (directory / 'ppt-layout-preview.html').write_text('\n'.join(markup), encoding='utf-8')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directory', type=Path)
    parser.add_argument('--measure-font', type=Path, required=True, help='Existing local font file for conservative layout metrics; not embedded')
    args = parser.parse_args()
    directory = args.directory.resolve()
    source = json.loads((directory / 'source.json').read_text())
    if source.get('schema') != 1: raise ValueError('Unsupported IR schema')
    if hashlib.sha256((directory / 'source.md').read_bytes()).hexdigest() != source['source_sha256']:
        raise ValueError('Source snapshot hash mismatch')
    for name in ('aibs-markdown-proof.pptx', 'aibs-markdown-proof.docx'):
        if (directory / name).exists(): raise ValueError(f'Refusing to overwrite {name}')
    profile = load_template_profile()
    for asset in source['assets']: safe_asset(directory, asset['file'])
    pages = Planner(source, profile, Metrics(args.measure_font)).build()
    write_pptx(source, profile, pages, directory)
    write_docx(source, profile, directory)
    write_preview(source, profile, pages, directory)
    report = {
        'schema': 1, 'status': 'generated-unvalidated', 'delivery_approved': False,
        'source_sha256': source['source_sha256'], 'profile': profile, 'pages': pages,
        'measurement_font': str(args.measure_font),
        'template_sha256': {kind: hashlib.sha256((ROOT / profile[kind]['path']).read_bytes()).hexdigest() for kind in ('pptx', 'docx')},
        'warnings': source['warnings'] + ['Layout measurement is approximate, not Microsoft Office rendering.', 'WMF template decorations are preserved in PPTX but shown as labelled placeholders in HTML.', 'Word TOC is intentionally deferred; no stale cached TOC or STYLEREF is carried over.', 'Word lists have editable literal markers in this proof; native list numbering is deferred.'],
        'native_office_acceptance': {'macOS': 'not_run', 'Windows': 'not_run'},
    }
    (directory / 'layout-plan.json').write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
    print(json.dumps({'slides': len(pages), 'directory': str(directory), 'delivery_approved': False}))


if __name__ == '__main__': main()
