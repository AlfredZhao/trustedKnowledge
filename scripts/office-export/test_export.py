"""Run: python -m unittest discover -s scripts/office-export -p 'test_*.py' -v"""
import hashlib
import json
from pathlib import Path
import tempfile
import unittest

from PIL import Image
from pptx import Presentation
from pptx.enum.text import MSO_ANCHOR, MSO_AUTO_SIZE, PP_ALIGN
from docx import Document

from generate import HERE, ROOT, Metrics, Planner, safe_asset, slice_runs, text_of, write_pptx, write_docx, load_template_profile
from validate import validate, package_errors


class DeterministicMetrics(Metrics):
    def __init__(self): pass
    def width(self, text, size):
        return sum(1 if ord(char) > 127 else .65 for char in text.expandtabs(4)) * size


class LayoutTests(unittest.TestCase):
    def setUp(self):
        self.profile = load_template_profile()
        self.metrics = DeterministicMetrics()

    def test_auto_layout_preserves_source_order_and_manual_breaks(self):
        def items(tag, texts):
            return [{'type': 'paragraph', 'id': f'{tag}{i}', 'list': tag,
                     'prefix': f'{i}. ' if tag == 'ol' else '• ', 'runs': [{'text': t}]}
                    for i, t in enumerate(texts, 7)]
        blocks = [
            *items('ul', ['准时率：98%', '耗时：12 分钟']),
            {'type': 'paragraph', 'id': 'tip', 'runs': [{'text': '建议：优先检查数据。'}]},
            {'type': 'break', 'id': 'split'},
            *items('ol', ['准备', '执行', '检查']),
            {'type': 'break', 'id': 'again'},
            {'type': 'code', 'id': 'code', 'text': 'SELECT id\n  FROM orders;\n'},
            {'type': 'paragraph', 'id': 'explain', 'runs': [{'text': '返回订单编号。'}]},
        ]
        source = {'blocks': blocks, 'assets': []}
        pages = Planner(source, self.profile, self.metrics).build()
        self.assertEqual(len(pages), 3)
        for page, roles in zip(pages, [('metric-body', 'takeaway'), ('step-body',), ('snippet', 'explanation')]):
            self.assertTrue(set(roles) <= {e['name'].split(':')[-1] for e in page['elements']})
        with tempfile.TemporaryDirectory() as tmp:
            write_pptx(source, self.profile, pages, Path(tmp))
            slides = Presentation(Path(tmp) / 'aibs-markdown-proof.pptx').slides
            actual = ''.join(s.text.replace('\v', '\n') for slide in slides for s in slide.shapes
                             if s.has_text_frame and s.name.startswith('tk:') and not s.name.startswith(('tk:context:', 'tk:footer')))
            expected = '准时率98%耗时12 分钟' + ''.join(
                b.get('prefix', '') + b.get('text', text_of(b.get('runs', []))) for b in blocks[2:])
            self.assertEqual(actual, expected)

    def test_short_lists_measure_columns_and_center_compact_groups(self):
        for n, cols in [(2, 2), (3, 3), (4, 2), (5, 1), (6, 3), (7, 1), (8, 4), (9, 3)]:
            items = [{'type': 'paragraph', 'id': str(i), 'list': 'ul', 'prefix': '• ',
                      'runs': [{'text': '企业知识管理能力'}]} for i in range(n)]
            planner = Planner({'blocks': items, 'assets': []}, self.profile, self.metrics)
            page, = planner.build()
            role = ':list-compact' if cols == 1 else ':list-grid'
            cards = [e for e in page['elements'] if e['name'].endswith(role)]
            self.assertEqual(len(cards), n)
            self.assertEqual(len({e['x'] for e in cards}), cols)
            self.assertLess(cards[0]['w'], planner.box[2])
            self.assertEqual([e['block'] for e in cards], [b['id'] for b in items])

    def test_list_separators_are_visual_only_and_scoped_to_the_label_boundary(self):
        items = []
        for i, (title, sep) in enumerate([('效率', '：'), ('效率：', ''), ('效率', ': '), ('效率:', ' ')]):
            items.append({'type': 'paragraph', 'id': str(i), 'list': 'ul', 'prefix': '• ',
                          'runs': [{'text': title, 'bold': True},
                                   {'text': sep + '时间：12:30，比例 2:1，https://example.com'}]})
        pages = Planner({'blocks': items, 'assets': []}, self.profile, self.metrics).build()
        for suffix, expected in [(':list-label', '效率'), (':list-body', '时间：12:30，比例 2:1，https://example.com')]:
            self.assertEqual([text_of(e['runs']) for p in pages for e in p['elements']
                              if e['name'].endswith(suffix)], [expected] * 4)
        self.assertEqual(text_of(items[0]['runs'])[:3], '效率：')

    def test_auto_layout_rejects_nested_steps_oversize_code_and_mixed_metrics(self):
        for nested, texts in [(False, ['响应：12ms', '备注：未验证', '成本：1元']),
                              (True, ['准备', '子任务', '完成'])]:
            blocks = [{'type': 'paragraph', 'id': str(i), 'list': 'ol' if nested else 'ul',
                       'prefix': f'{i}. ' if nested else '• ', 'listLevel': int(nested and i == 2),
                       'runs': [{'text': t}]} for i, t in enumerate(texts, 1)]
            blocks.extend([{'type': 'code', 'id': 'code', 'text': 'x' * 180},
                           {'type': 'paragraph', 'id': 'note', 'runs': [{'text': '普通段落。'}]}])
            pages = Planner({'blocks': blocks, 'assets': []}, self.profile, self.metrics).build()
            roles = {e['name'].split(':')[-1] for p in pages for e in p['elements']}
            self.assertFalse(roles & {'step-body', 'metric-body', 'takeaway', 'snippet'})
            if nested:
                self.assertNotIn('list-marker', roles)

    def test_list_card_rows_preserve_editable_source_across_pages(self):
        blocks = [{'type': 'paragraph', 'list': 'ol', 'prefix': f'{i}. ', 'id': str(i),
                   'runs': [{'text': '选择场景。', 'bold': True}, {'text': '追溯说明' * 10}]}
                  for i in range(7, 16)]
        source = {'blocks': blocks, 'assets': []}
        pages = Planner(source, self.profile, self.metrics).build()
        self.assertGreater(len(pages), 1)
        with tempfile.TemporaryDirectory() as tmp:
            write_pptx(source, self.profile, pages, Path(tmp))
            slides = Presentation(Path(tmp) / 'aibs-markdown-proof.pptx').slides
            actual = []
            for slide in slides:
                cards = [s for s in slide.shapes if ':list-' in s.name]
                self.assertEqual(len(cards) % 3, 0)
                for i in range(0, len(cards), 3):
                    marker, label, body = cards[i:i+3]
                    self.assertEqual(marker.top, body.top)
                    self.assertEqual(marker.text_frame.vertical_anchor, MSO_ANCHOR.MIDDLE)
                    self.assertEqual(marker.text_frame.paragraphs[0].alignment, PP_ALIGN.CENTER)
                    self.assertTrue(label.text_frame.paragraphs[0].runs[0].font.bold)
                    self.assertLessEqual(body.top + body.height, 6.65 * 914400)
                    actual.append(marker.text + label.text + body.text)
            self.assertEqual(actual, [b['prefix'] + text_of(b['runs']) for b in blocks])

    def test_tree_cards_keep_siblings_and_deep_order(self):
        for count in (2, 3, 4, 6):
            blocks = []
            for n in range(count):
                for depth in range(6 if count == 6 else 2):
                    blocks.append({'id': f'g{n}d{depth}', 'type': 'paragraph', 'listLevel': depth,
                                   'list': 'ul' if depth else 'ol', 'prefix': '• ' if depth else f'{n+7}. ',
                                   'runs': [{'text': f'节点{n}-{depth}'}]})
            pages = Planner({'blocks': blocks, 'assets': []}, self.profile, self.metrics).build()
            tree = [e for p in pages for e in p['elements'] if ':tree-' in e['name']]
            self.assertEqual([e['block'] for e in tree], [b['id'] for b in blocks])
            self.assertEqual(text_of(tree[0]['runs']), '7. 节点0-0')
            self.assertTrue(all(e['y'] + e['h'] <= 479 for e in tree))
            if count == 6:
                self.assertGreater(len(pages), 1)
                self.assertEqual(len({e['x'] for e in tree[:6]}), 6)
            else:
                self.assertEqual(len({e['x'] for e in tree[::2]}), 3 if count == 3 else 2)

    def test_paired_prose_requires_explicit_headings(self):
        blocks = [{'type': 'paragraph', 'id': str(n),
                   'runs': [{'text': title, 'bold': True}, {'text': '知识治理与应用。' * 6}]}
                  for n, title in enumerate(('现状', '目标'))]
        for labeled in (True, False):
            blocks[1]['runs'][0]['bold'] = labeled
            page = Planner({'blocks': blocks, 'assets': []}, self.profile, self.metrics).build()[0]
            a, b = [e for e in page['elements'] if e.get('block')]
            self.assertEqual(a['y'] == b['y'], labeled)
            self.assertEqual(a['x'] < b['x'], labeled)

    def test_prose_paginates_losslessly_and_rails_follow_multiline_bodies(self):
        blocks = [{'type': 'heading', 'level': 3, 'id': 'h', 'runs': [{'text': '章节'}]},
                  {'type': 'paragraph', 'id': 'p', 'runs': [{'text': '引导段落。' * 180, 'italic': True}]},
                  {'type': 'break', 'id': 'split'}]
        blocks.extend({'type': 'paragraph', 'id': str(n), 'list': 'ul', 'prefix': '• ',
                       'runs': [{'text': '长文本' * n}]} for n in (30, 2, 3))
        pages = Planner({'blocks': blocks, 'assets': []}, self.profile, self.metrics).build()
        parts = [e for page in pages for e in page['elements'] if e.get('block') == 'p']
        self.assertTrue(parts[0]['name'].endswith(':prose-lead'))
        self.assertTrue(parts[1]['name'].endswith(':prose'))
        self.assertTrue(all(e['runs'][0]['italic'] for e in parts))
        self.assertEqual(''.join(text_of(e['runs']) for e in parts), text_of(blocks[1]['runs']))
        rails = [e for e in pages[-1]['elements'] if e['name'].endswith(':accent')]
        cards = [e for e in pages[-1]['elements'] if e['name'].endswith(':list-body')]
        self.assertEqual(len(rails), 3)
        self.assertGreater(rails[0]['h'], rails[1]['h'])
        for rail, card in zip(rails, cards):
            self.assertEqual(rail['h'], card['h'])
            self.assertAlmostEqual(rail['y'] + rail['h']/2, card['y'] + card['h']/2)

    def test_slice_runs_preserves_styles_links_and_unicode(self):
        runs = [{'text': '中文😀', 'bold': True}, {'text': 'foo_bar', 'href': 'https://example.com'}]
        parts = [slice_runs(runs, i, i + 2) for i in range(0, len(text_of(runs)), 2)]
        self.assertEqual(''.join(text_of(part) for part in parts), text_of(runs))
        self.assertTrue(parts[0][0]['bold'])
        self.assertEqual(parts[-1][-1]['href'], 'https://example.com')

    def test_slice_never_silently_discards_formula(self):
        with self.assertRaisesRegex(ValueError, 'inline graphic'):
            slice_runs([{'asset': 'a'}], 0, 1)

    def test_code_line_ranges_reconstruct_exact_whitespace(self):
        value = '    keep_indent_and_underscores\n\n' + '中😀\t' * 30 + '\n'
        lines = self.metrics.lines(value, 100, 16)
        self.assertGreater(len(lines), 3)
        self.assertEqual(''.join(value[a:b] for a, b in lines), value)

    def test_unsupported_block_is_an_error(self):
        with self.assertRaisesRegex(ValueError, 'Unsupported block'):
            Planner({'blocks': [{'id': 'x', 'type': 'unknown'}], 'assets': []}, self.profile, self.metrics).build()

    def test_long_title_requires_review_instead_of_clipping(self):
        with self.assertRaisesRegex(ValueError, '标题过长'):
            Planner({'blocks': [{'id': 'x', 'type': 'heading', 'level': 1, 'runs': [{'text': '过长标题' * 100}]}], 'assets': []}, self.profile, self.metrics).build()

    def test_title_layout_preserves_styled_runs_and_identifiers(self):
        runs = [{'text': '揭开 Oracle 属性图的神秘面纱：给 DBA 的 ', 'bold': True}, {'text': 'GRAPH_TABLE', 'href': 'https://example.com'}, {'text': ' 内部机制指南'}]
        source = {'blocks': [{'id': 'title', 'type': 'heading', 'level': 1, 'runs': runs}], 'assets': []}
        elements = Planner(source, self.profile, self.metrics).build()[0]['elements']
        heading = elements[0]
        self.assertEqual(''.join(text_of(line) for line in heading['line_runs']), text_of(runs))
        self.assertEqual(heading['runs'], runs)
        self.assertTrue(any(any(run.get('href') == 'https://example.com' and run['text'] == 'GRAPH_TABLE' for run in line) for line in heading['line_runs']))
        for first, second in zip(elements, elements[1:]):
            self.assertLess(first['y'] + first['h'], second['y'])

    def test_section_titles_repeat_without_continuation_suffix_and_stay_above_body(self):
        title = '章节标题 GRAPH_TABLE 机制 ' * 3
        planner = Planner({'assets': [], 'blocks': []}, self.profile, self.metrics)
        planner.new_page(title, 'heading')
        planner.new_page()
        for page in planner.pages:
            item = page['elements'][0]
            self.assertLess(item['y'] + item['h'], planner.box[1])
            self.assertEqual(''.join(text_of(line) for line in item['line_runs']), text_of(item['runs']))
        self.assertEqual([page['title'] for page in planner.pages], [title, title])
        self.assertEqual(text_of(planner.pages[-1]['elements'][0]['runs']), title)

    def test_preferred_colon_break_never_rejects_otherwise_fitting_title(self):
        title = '主' * 10 + '：' + '文' * 25
        planner = Planner({'assets': [], 'blocks': []}, self.profile, self.metrics)
        item = planner.heading([{'text': title}], 400, 80, (20,), 2, '章节标题')
        self.assertEqual(len(item['line_runs']), 2)
        self.assertEqual(''.join(text_of(line) for line in item['line_runs']), title)

    def test_oversized_table_row_rejected(self):
        source = {'assets': [], 'blocks': [{'id': 'table', 'type': 'table', 'rows': [[[{'text': '表头'}]], [[{'text': '不能缩成小字' * 1000}]]]}]}
        with self.assertRaisesRegex(ValueError, 'table row'):
            Planner(source, self.profile, self.metrics).build()

    def test_assets_cannot_escape_local_output(self):
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            (directory / 'secret').write_text('not an asset')
            with self.assertRaisesRegex(ValueError, 'outside'):
                safe_asset(directory, 'secret')


class RoundTripTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temporary = tempfile.TemporaryDirectory()
        cls.directory = Path(cls.temporary.name)
        (cls.directory / 'assets').mkdir()
        Image.new('RGB', (160, 60), 'white').save(cls.directory / 'assets/test.png')
        profile = load_template_profile()
        cls.profile = profile
        cls.template_hashes = {kind: hashlib.sha256((ROOT / profile[kind]['path']).read_bytes()).hexdigest() for kind in ('pptx', 'docx')}
        cls.source = {
            'schema': 1, 'source_sha256': hashlib.sha256(b'proof fixture').hexdigest(),
            'assets': [{'id': 'a1', 'file': 'assets/test.png', 'width': 160, 'height': 60, 'kind': 'formula', 'alt': 'E=mc^2'}],
            'blocks': [
                {'id': 'title', 'type': 'heading', 'level': 1, 'runs': [{'text': '揭开 Oracle 属性图的神秘面纱：给 DBA 的 GRAPH_TABLE 内部机制指南'}]},
                {'id': 'heading', 'type': 'heading', 'level': 2, 'runs': [{'text': '完整内容'}]},
                {'id': 'body', 'type': 'paragraph', 'runs': [{'text': '保真长文。' * 250, 'bold': True}]},
                {'id': 'code', 'type': 'code', 'text': ''.join(f'    line_{i} = {i}\n' for i in range(75))},
                {'id': 'table', 'type': 'table', 'rows': [[[{'text': 'ID'}], [{'text': '内容'}]]] + [[[{'text': str(i)}], [{'text': f'row_{i}'}]] for i in range(36)]},
                {'id': 'inline', 'type': 'paragraph', 'runs': [{'text': '公式前'}, {'asset': 'a1', 'alt': 'E=mc^2'}, {'text': '公式后'}]},
                {'id': 'graphic', 'type': 'graphic', 'asset': 'a1'},
                {'id': 'mermaid-source', 'type': 'code', 'language': 'mermaid', 'text': 'flowchart LR\n  A[Start] --> B[End]'},
                {'id': 'link', 'type': 'paragraph', 'prefix': '7. ', 'runs': [{'text': 'example', 'href': 'https://example.com/docs'}]},
                {'id': 'manual', 'type': 'break'},
                {'id': 'end', 'type': 'paragraph', 'runs': [{'text': 'END-OF-FIXTURE'}]},
            ],
        }
        cls.pages = Planner(cls.source, profile, DeterministicMetrics()).build()
        write_pptx(cls.source, profile, cls.pages, cls.directory)
        write_docx(cls.source, profile, cls.directory)
        (cls.directory / 'source.md').write_bytes(b'proof fixture')
        (cls.directory / 'source.json').write_text(json.dumps(cls.source))
        (cls.directory / 'layout-plan.json').write_text(json.dumps({
            'pages': cls.pages, 'profile': profile, 'template_sha256': cls.template_hashes, 'warnings': [],
            'native_office_acceptance': {'macOS': 'not_run', 'Windows': 'not_run'},
        }))

    @classmethod
    def tearDownClass(cls): cls.temporary.cleanup()

    def test_roundtrip_has_no_structural_errors_but_never_approves_delivery(self):
        report = validate(self.directory)
        self.assertEqual(report['errors'], [])
        self.assertGreater(report['counts']['slides'], 10)
        self.assertFalse(report['delivery_approved'])
        self.assertEqual(report['native_office_acceptance']['macOS'], 'not_run')

    def test_original_templates_remain_byte_identical(self):
        for kind, before in self.template_hashes.items():
            self.assertEqual(hashlib.sha256((ROOT / self.profile[kind]['path']).read_bytes()).hexdigest(), before)

    def test_ppt_table_continuations_have_identical_headers(self):
        parts = [e for page in self.pages for e in page['elements'] if e['kind'] == 'table']
        self.assertGreater(len(parts), 1)
        self.assertTrue(all(e['row_indices'][0] == 0 for e in parts))
        self.assertEqual([i for e in parts for i in e['row_indices'][1:]], list(range(1, 37)))

    def test_no_dangling_package_relationships(self):
        for kind in ('pptx', 'docx'):
            self.assertEqual(package_errors(self.directory / f'aibs-markdown-proof.{kind}'), [])

    def test_fixed_ppt_boxes_do_not_auto_resize_in_office(self):
        prs = Presentation(self.directory / 'aibs-markdown-proof.pptx')
        for slide in prs.slides:
            for shape in slide.shapes:
                if shape.has_text_frame:
                    self.assertEqual(shape.text_frame.auto_size, MSO_AUTO_SIZE.NONE)

    def test_mermaid_source_remains_editable_in_speaker_notes(self):
        prs = Presentation(self.directory / 'aibs-markdown-proof.pptx')
        notes = '\n'.join(slide.notes_slide.notes_text_frame.text for slide in prs.slides if slide.has_notes_slide)
        self.assertIn('flowchart LR\n  A[Start] --> B[End]', notes)

    def test_word_keeps_template_heading_font_and_removes_example_fields(self):
        doc = Document(self.directory / 'aibs-markdown-proof.docx')
        template = Document(ROOT / self.profile['docx']['path'])
        self.assertEqual(doc.styles['Heading 1'].font.name, template.styles['Heading 1'].font.name)
        headings = [p for p in doc.paragraphs if p.style.name.startswith('Heading')]
        self.assertTrue(headings)
        self.assertTrue(all(run.font.name is None for p in headings for run in p.runs))
        self.assertNotIn('STYLEREF', doc.element.xml)
        self.assertEqual(len(doc.tables), 1)

    def test_validator_detects_missing_ppt_text(self):
        file = self.directory / 'aibs-markdown-proof.pptx'
        original = file.read_bytes()
        try:
            prs = Presentation(file)
            target = next(s for slide in prs.slides for s in slide.shapes if s.name.startswith('tk:body:'))
            target.text = 'tampered'
            prs.save(file)
            self.assertTrue(any('text differs' in e for e in validate(self.directory)['errors']))
        finally: file.write_bytes(original)

    def test_validator_detects_changed_code_indentation(self):
        file = self.directory / 'aibs-markdown-proof.docx'
        original = file.read_bytes()
        try:
            doc = Document(file)
            paragraph = next(p for p in doc.paragraphs if p.style.name == 'Code')
            paragraph.text = paragraph.text.replace('    ', '')
            doc.save(file)
            self.assertTrue(any('code whitespace' in e for e in validate(self.directory)['errors']))
        finally: file.write_bytes(original)


if __name__ == '__main__': unittest.main()
