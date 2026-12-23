import asyncio
import base64
from copy import deepcopy
from datetime import datetime, timezone
import hashlib
import io
import json
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, patch
from zipfile import ZipFile

import fastapi
from fastapi import FastAPI, HTTPException
import httpx
from PIL import Image
from pydantic import ValidationError

from tests.support import prepare_backend_imports
prepare_backend_imports()
from app.api.office import router
from app.core.security import require_current_user
from app.schemas.office import OfficeRequest
from app.schemas.office_limits import OfficeLimits
from app.services.office import jobs
from app.services.office import engine
from app.services.office.worker import generate, unpack_source


def payload():
    return {'template': 'aibs-v1', 'source': {'blocks': [
        {'id': 'title', 'type': 'heading', 'level': 1, 'runs': [{'text': '接口测试'}]},
        {'id': 'body', 'type': 'paragraph', 'runs': [{'text': '原文保留 ENGLISH', 'bold': True}]},
    ], 'assets': []}, 'metadata': {'subtitle': '', 'version': '', 'footer': ''}}


def image_payload(width=20, height=10):
    value = payload()
    image = Image.new('RGB', (width, height), 'white'); buffer = io.BytesIO(); image.save(buffer, 'PNG')
    value['source']['assets'] = [{'id': 'asset1', 'kind': 'image', 'alt': 'fixture', 'width': width, 'height': height, 'data': base64.b64encode(buffer.getvalue()).decode()}]
    value['source']['blocks'].append({'id': 'picture', 'type': 'graphic', 'asset': 'asset1'})
    return value


class CopyrightChecks(unittest.TestCase):
    def test_shanghai_year_and_new_year_boundary(self):
        for instant, year in [
            ('2026-10-09T00:00:00+00:00', 2026),
            ('2026-12-31T15:59:59+00:00', 2026),
            ('2026-12-31T16:00:00+00:00', 2027),
            ('2027-10-09T00:00:00+00:00', 2027),
        ]:
            with self.subTest(instant=instant):
                profile = engine.load_template_profile(datetime.fromisoformat(instant))
                for kind in ('pptx', 'docx'):
                    self.assertEqual(profile[kind]['copyright'], f'Copyright © {year}, Oracle and/or its affiliates')

    def test_profiles_are_fresh_per_job_and_do_not_modify_templates(self):
        original = (engine.HERE / 'template-profile.json').read_bytes()
        profile = engine.load_template_profile(datetime(2026, 1, 1, tzinfo=timezone.utc))
        hashes = {kind: hashlib.sha256((engine.ROOT / profile[kind]['path']).read_bytes()).hexdigest() for kind in ('pptx', 'docx')}
        profile['pptx']['copyright'] = 'changed only in memory'
        self.assertIn('2027', engine.load_template_profile(datetime(2027, 1, 1, tzinfo=timezone.utc))['pptx']['copyright'])
        self.assertEqual((engine.HERE / 'template-profile.json').read_bytes(), original)
        for kind in hashes:
            self.assertEqual(hashlib.sha256((engine.ROOT / profile[kind]['path']).read_bytes()).hexdigest(), hashes[kind])

    def test_naive_datetime_is_rejected(self):
        with self.assertRaisesRegex(ValueError, 'timezone-aware'):
            engine.load_template_profile(datetime(2026, 1, 1))

    def test_worker_preview_and_office_copyright_with_frozen_time(self):
        value = payload()
        value['source']['blocks'][1]['runs'] = [{'text': '历史记录 2025、2026 不应替换'}]
        font = jobs.resolve_font()
        for year in (2026, 2027):
            for kind in ('preview', 'pptx', 'docx'):
                with self.subTest(year=year, kind=kind), tempfile.TemporaryDirectory() as tmp, patch.object(engine, 'datetime') as clock:
                    clock.now.return_value = datetime(year, 10, 9, tzinfo=timezone.utc)
                    directory = Path(tmp)
                    generate(OfficeRequest.model_validate(value), directory, kind, font)
                    clock.now.assert_called_once()
                    copyright_text = f'Copyright © {year}, Oracle and/or its affiliates'
                    if kind == 'preview':
                        result = json.loads((directory / 'result.json').read_text())
                        self.assertEqual(result['copyright'], copyright_text)
                        self.assertIn('历史记录 2025、2026 不应替换', json.dumps(result, ensure_ascii=False))
                        continue
                    with ZipFile(directory / f'aibs-markdown-proof.{kind}') as archive:
                        parts = [name for name in archive.namelist() if (
                            name.startswith('ppt/slides/slide') or name.startswith('word/footer') or name == 'word/document.xml'
                        ) and name.endswith('.xml')]
                        self.assertGreaterEqual(len(parts), 2)
                        for name in parts:
                            text = archive.read(name).decode()
                            self.assertIn(copyright_text, text, name)
                            self.assertNotIn('{year}', text)
                        body = archive.read('ppt/slides/slide2.xml' if kind == 'pptx' else 'word/document.xml').decode()
                        self.assertIn('历史记录 2025、2026 不应替换', body)

    def test_offline_cli_uses_same_year_for_html_and_office(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(engine, 'datetime') as clock:
            clock.now.return_value = datetime(2026, 12, 31, 16, tzinfo=timezone.utc)
            directory = Path(tmp)
            (directory / 'assets').mkdir()
            (directory / 'source.md').write_bytes(b'fixture')
            source = payload()['source']
            source.update(schema=1, source_sha256=hashlib.sha256(b'fixture').hexdigest(), warnings=[])
            (directory / 'source.json').write_text(json.dumps(source))
            with patch('sys.argv', ['generate.py', tmp, '--measure-font', str(jobs.resolve_font())]), patch('builtins.print'):
                engine.main()
            clock.now.assert_called_once()
            plan = json.loads((directory / 'layout-plan.json').read_text())
            for kind in ('pptx', 'docx'):
                self.assertIn('2027', plan['profile'][kind]['copyright'])
                with ZipFile(directory / f'aibs-markdown-proof.{kind}') as archive:
                    part = 'ppt/slides/slide1.xml' if kind == 'pptx' else 'word/document.xml'
                    self.assertIn('Copyright © 2027', archive.read(part).decode())
            self.assertIn('Copyright © 2027', (directory / 'ppt-layout-preview.html').read_text())


class SchemaChecks(unittest.TestCase):
    def test_configurable_asset_count_and_encoded_boundaries(self):
        value = image_payload()
        seed = value['source']['assets'][0]
        def resize(count, data):
            value['source']['assets'] = [{**seed, 'id': f'a{i}', 'data': data} for i in range(count)]
            value['source']['blocks'] = payload()['source']['blocks'] + [{'id': f'b{i}', 'type': 'graphic', 'asset': f'a{i}'} for i in range(count)]
        resize(64, seed['data'])
        OfficeRequest.model_validate(value)
        resize(65, seed['data'])
        with self.assertRaisesRegex(ValidationError, '65.*64'): OfficeRequest.model_validate(value)
        OfficeRequest.model_validate(value, context={'office_limits': OfficeLimits(max_assets=80)})
        resize(12, 'A' * 4_000_000)
        OfficeRequest.model_validate(value)
        value['source']['assets'].append({**seed, 'id': 'extra', 'data': 'AAAA'})
        value['source']['blocks'].append({'id': 'extra', 'type': 'graphic', 'asset': 'extra'})
        with self.assertRaisesRegex(ValidationError, '48,000,004.*48 MB'): OfficeRequest.model_validate(value)
        resize(4, 'A' * 4_000_000)
        with self.assertRaisesRegex(ValidationError, '12 MB'):
            OfficeRequest.model_validate(value, context={'office_limits': OfficeLimits(max_total_bytes=12_000_000)})

    def test_policy_is_bounded_and_not_a_client_request_field(self):
        for values in ({'max_assets': 129}, {'max_assets': 0}, {'max_total_bytes': 100_000_000}, {'max_total_pixels': 300_000_000}):
            with self.assertRaises(ValidationError): OfficeLimits(**values)
        value = payload(); value['limits'] = {'max_assets': 99999}
        with self.assertRaises(ValidationError): OfficeRequest.model_validate(value)

    def test_nested_list_levels_are_bounded_and_preserved(self):
        value = payload()
        value['source']['blocks'] = [
            {'id': 'title', 'type': 'heading', 'level': 1, 'runs': [{'text': '嵌套列表'}]},
            {'id': 'top', 'type': 'paragraph', 'list': 'ol', 'listLevel': 0, 'prefix': '1. ', 'runs': [{'text': '父级'}]},
            {'id': 'child', 'type': 'paragraph', 'list': 'ul', 'listLevel': 1, 'prefix': '• ', 'runs': [{'text': '子级'}]},
            {'id': 'deep', 'type': 'paragraph', 'list': 'ol', 'listLevel': 5, 'prefix': '3. ', 'runs': [{'text': '第六层'}]},
        ]
        request = OfficeRequest.model_validate(value)
        self.assertEqual([block.listLevel for block in request.source.blocks[1:]], [0, 1, 5])
        value['source']['blocks'][-1]['listLevel'] = 6
        with self.assertRaises(ValidationError): OfficeRequest.model_validate(value)
        value['source']['blocks'][-1]['listLevel'] = 1
        value['source']['blocks'][-1]['list'] = None
        with self.assertRaisesRegex(ValidationError, '列表层级'): OfficeRequest.model_validate(value)

    def test_planner_starts_each_third_level_heading_on_a_readable_page(self):
        source = payload()['source']
        source['blocks'] = [
            {'id': 'title', 'type': 'heading', 'level': 1, 'runs': [{'text': '总览'}]},
            {'id': 'section', 'type': 'heading', 'level': 2, 'runs': [{'text': '章节'}]},
            {'id': 'one', 'type': 'heading', 'level': 3, 'runs': [{'text': '① 当前问题'}]},
            {'id': 'one-body', 'type': 'paragraph', 'runs': [{'text': '第一小节正文'}]},
            {'id': 'two', 'type': 'heading', 'level': 3, 'runs': [{'text': '② 解决方案'}]},
            {'id': 'two-body', 'type': 'paragraph', 'runs': [{'text': '第二小节正文'}]},
        ]
        class Metrics:
            def lines(self, text, width, size): return [(0, len(text))] if text else []
            def width(self, text, size): return len(text) * size
        pages = engine.Planner(source, engine.load_template_profile(), Metrics()).build()
        bodies = [[element['block'] for element in page['elements'] if element.get('block')] for page in pages]
        self.assertEqual(bodies, [['title'], ['section', 'one', 'one-body'], ['two', 'two-body']])

    def test_planner_keeps_next_third_level_heading_off_a_previous_subsection_continuation(self):
        source = payload()['source']
        source['blocks'] = [
            {'id': 'title', 'type': 'heading', 'level': 1, 'runs': [{'text': '总览'}]},
            {'id': 'section', 'type': 'heading', 'level': 2, 'runs': [{'text': '章节'}]},
            {'id': 'one', 'type': 'heading', 'level': 3, 'runs': [{'text': '① 当前问题'}]},
            {'id': 'one-body', 'type': 'paragraph', 'runs': [{'text': 'A' * 80}]},
            {'id': 'two', 'type': 'heading', 'level': 3, 'runs': [{'text': '② 解决方案'}]},
            {'id': 'two-body', 'type': 'paragraph', 'runs': [{'text': '第二小节正文'}]},
        ]
        class Metrics:
            def lines(self, text, width, size): return [(index, index + 1) for index in range(len(text))] or [(0, 0)]
            def width(self, text, size): return len(text) * size
        pages = engine.Planner(source, engine.load_template_profile(), Metrics()).build()
        second = next(page for page in pages if any(element.get('block') == 'two' for element in page['elements']))
        second_blocks = [element['block'] for element in second['elements'] if element.get('block')]
        self.assertEqual(second_blocks, ['two', 'two-body'])

    def test_planner_uses_two_columns_for_short_text_followed_by_landscape_image(self):
        source = payload()['source']
        source['assets'] = [{'id': 'screen', 'kind': 'image', 'alt': '界面截图', 'width': 1600, 'height': 900, 'data': 'AA=='}]
        source['blocks'] = [
            {'id': 'title', 'type': 'heading', 'level': 1, 'runs': [{'text': '总览'}]},
            {'id': 'section', 'type': 'heading', 'level': 2, 'runs': [{'text': '建设目标与统一查询入口'}]},
            {'id': 'topic', 'type': 'heading', 'level': 3, 'runs': [{'text': '① 统一查询入口'}]},
            {'id': 'intro', 'type': 'paragraph', 'runs': [{'text': '将制造事件、可追溯单片、检测事件与设备组织为可遍历的业务关系网络。'}]},
            {'id': 'screen-block', 'type': 'graphic', 'asset': 'screen'},
            {'id': 'next', 'type': 'paragraph', 'runs': [{'text': '核心关系链路：'}]},
        ]
        class Metrics:
            def lines(self, text, width, size):
                count = max(1, int(width // size))
                return [(start, min(len(text), start + count)) for start in range(0, len(text), count)] or [(0, 0)]
            def width(self, text, size): return len(text) * size
        planner = engine.Planner(source, engine.load_template_profile(), Metrics())
        pages = planner.build()
        page = next(item for item in pages if any(element.get('block') == 'screen-block' for element in item['elements']))
        intro = next(element for element in page['elements'] if element.get('block') == 'intro')
        image = next(element for element in page['elements'] if element.get('block') == 'screen-block')
        self.assertLess(intro['x'], image['x'])
        self.assertGreaterEqual(image['w'], planner.box[2] * .45)
        self.assertAlmostEqual(image['w'] / image['h'], 1600 / 900, places=5)
        self.assertFalse(any(element.get('block') == 'next' for element in page['elements']))

    def test_planner_uses_two_columns_for_short_code_followed_by_landscape_image(self):
        source = payload()['source']
        source['assets'] = [{'id': 'screen', 'kind': 'image', 'alt': '结果截图', 'width': 1600, 'height': 900, 'data': 'AA=='}]
        source['blocks'] = [
            {'id': 'title', 'type': 'heading', 'level': 1, 'runs': [{'text': '总览'}]},
            {'id': 'section', 'type': 'heading', 'level': 2, 'runs': [{'text': '示例'}]},
            {'id': 'code', 'type': 'code', 'language': 'sql', 'text': 'select *\nfrom factory;'},
            {'id': 'screen-block', 'type': 'graphic', 'asset': 'screen'},
        ]
        class Metrics:
            def lines(self, text, width, size):
                result, offset = [], 0
                for line in text.splitlines(True) or ['']:
                    result.append((offset, offset + len(line))); offset += len(line)
                return result
            def width(self, text, size): return len(text.expandtabs(4)) * size
        planner = engine.Planner(source, engine.load_template_profile(), Metrics())
        pages = planner.build()
        page = next(item for item in pages if any(element.get('block') == 'screen-block' for element in item['elements']))
        code = next(element for element in page['elements'] if element.get('block') == 'code')
        image = next(element for element in page['elements'] if element.get('block') == 'screen-block')
        self.assertTrue(code['code'])
        self.assertEqual(code['size'], planner.profile['pptx']['code_pt'])
        self.assertLess(code['x'], image['x'])
        self.assertLess(code['w'], planner.box[2] * .5)
        self.assertGreaterEqual(image['w'], planner.box[2] * .45)

    def test_planner_wraps_concise_code_inside_the_left_partition(self):
        source = payload()['source']
        source['assets'] = [{'id': 'screen', 'kind': 'image', 'alt': '结果截图', 'width': 1600, 'height': 900, 'data': 'AA=='}]
        source['blocks'] = [
            {'id': 'title', 'type': 'heading', 'level': 1, 'runs': [{'text': '总览'}]},
            {'id': 'section', 'type': 'heading', 'level': 2, 'runs': [{'text': '示例'}]},
            {'id': 'code', 'type': 'code', 'language': 'text', 'text': 'X' * 80},
            {'id': 'screen-block', 'type': 'graphic', 'asset': 'screen'},
        ]
        class Metrics:
            def lines(self, text, width, size):
                count = max(1, int(width // size))
                return [(start, min(len(text), start + count)) for start in range(0, len(text), count)] or [(0, 0)]
            def width(self, text, size): return len(text.expandtabs(4)) * size
        planner = engine.Planner(source, engine.load_template_profile(), Metrics())
        pages = planner.build()
        page = next(item for item in pages if any(element.get('block') == 'screen-block' for element in item['elements']))
        code = next(element for element in page['elements'] if element.get('block') == 'code')
        image = next(element for element in page['elements'] if element.get('block') == 'screen-block')
        self.assertTrue(code['code'])
        self.assertLess(code['x'], image['x'])
        self.assertLess(code['w'], planner.box[2] * .5)

    def test_planner_does_not_squeeze_long_code_beside_an_image(self):
        source = payload()['source']
        source['assets'] = [{'id': 'screen', 'kind': 'image', 'alt': '结果截图', 'width': 1600, 'height': 900, 'data': 'AA=='}]
        source['blocks'] = [
            {'id': 'title', 'type': 'heading', 'level': 1, 'runs': [{'text': '总览'}]},
            {'id': 'section', 'type': 'heading', 'level': 2, 'runs': [{'text': '示例'}]},
            {'id': 'code', 'type': 'code', 'language': 'text', 'text': 'X' * 240},
            {'id': 'screen-block', 'type': 'graphic', 'asset': 'screen'},
        ]
        class Metrics:
            def lines(self, text, width, size):
                count = max(1, int(width // size))
                return [(start, min(len(text), start + count)) for start in range(0, len(text), count)] or [(0, 0)]
            def width(self, text, size): return len(text.expandtabs(4)) * size
        planner = engine.Planner(source, engine.load_template_profile(), Metrics())
        pages = planner.build()
        code = next(element for page in pages for element in page['elements'] if element.get('block') == 'code')
        self.assertTrue(code['code'])
        self.assertEqual(code['w'], planner.box[2])

    def test_planner_moves_large_unpaired_screenshot_instead_of_shrinking_it_into_remainder(self):
        source = payload()['source']
        source['assets'] = [{'id': 'screen', 'kind': 'image', 'alt': '界面截图', 'width': 1800, 'height': 1000, 'data': 'AA=='}]
        source['blocks'] = [
            {'id': 'title', 'type': 'heading', 'level': 1, 'runs': [{'text': '总览'}]},
            {'id': 'section', 'type': 'heading', 'level': 2, 'runs': [{'text': '截图'}]},
            {'id': 'body', 'type': 'paragraph', 'runs': [{'text': '正文' * 180}]},
            {'id': 'screen-block', 'type': 'graphic', 'asset': 'screen'},
        ]
        class Metrics:
            def lines(self, text, width, size):
                count = max(1, int(width // size))
                return [(start, min(len(text), start + count)) for start in range(0, len(text), count)] or [(0, 0)]
            def width(self, text, size): return len(text) * size
        planner = engine.Planner(source, engine.load_template_profile(), Metrics())
        pages = planner.build()
        page_index = next(index for index, page in enumerate(pages) if any(element.get('block') == 'screen-block' for element in page['elements']))
        image = next(element for element in pages[page_index]['elements'] if element.get('block') == 'screen-block')
        self.assertGreater(page_index, 1)
        self.assertGreaterEqual(image['h'], 180)
        self.assertAlmostEqual(image['w'] / image['h'], 1.8, places=5)

    def test_worker_enforces_configured_decoded_pixel_budget(self):
        value = image_payload(3000, 3000)
        value['source']['assets'].append({**value['source']['assets'][0], 'id': 'asset2'})
        value['source']['blocks'].append({'id': 'picture2', 'type': 'graphic', 'asset': 'asset2'})
        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaisesRegex(ValueError, '18,000,000.*16,000,000'):
                unpack_source(OfficeRequest.model_validate(value), Path(tmp), OfficeLimits(max_total_pixels=16_000_000))

    def test_rejects_unknown_template_and_paths(self):
        for mutate in [lambda p: p.update(template='../secret'), lambda p: p['source'].update(path='/etc/passwd')]:
            value = payload(); mutate(value)
            with self.assertRaises(ValidationError): OfficeRequest.model_validate(value)

    def test_missing_duplicate_or_unused_asset_rejected(self):
        for index in range(3):
            value = image_payload()
            if index == 0: value['source']['assets'] = []
            elif index == 1: value['source']['assets'] *= 2
            else: value['source']['blocks'].pop()
            with self.assertRaises(ValidationError): OfficeRequest.model_validate(value)

    def test_control_characters_cleaned_only_in_office_copy(self):
        value = image_payload()
        title = '甲 \x0b乙\x0b丙'
        value['source']['blocks'][0]['runs'][0]['text'] = title
        value['source']['blocks'][1]['runs'][0]['text'] = 'A\x00\x1fB\t\r\n😀'
        value['source']['assets'][0]['alt'] = '图\x0c片'
        value['metadata']['footer'] = '页\uffff脚'
        value['source']['blocks'].extend([
            {'type': 'table', 'id': 't', 'rows': [[[{'text': '表\x01格'}]]]},
            {'type': 'code', 'id': 'n', 'language': 'notes', 'text': '备\x0b注'},
            {'type': 'code', 'id': 'c', 'language': 'sql', 'text': 'select\r\n\t1'},
        ])
        request = OfficeRequest.model_validate_json(json.dumps(value))
        blocks = request.source.blocks
        self.assertEqual(blocks[0].runs[0].text, '甲 乙 丙')
        self.assertEqual(blocks[1].runs[0].text, 'A B\t\r\n😀')
        self.assertEqual(request.source.assets[0].alt, '图 片')
        self.assertEqual(request.metadata.footer, '页 脚')
        self.assertEqual(blocks[3].rows[0][0][0].text, '表 格')
        self.assertEqual(blocks[4].text, '备 注')
        self.assertEqual(blocks[5].text, 'select\r\n\t1')
        self.assertEqual(OfficeRequest.model_validate_json(request.model_dump_json()), request)
        self.assertEqual(value['source']['blocks'][0]['runs'][0]['text'], title)

    def test_control_characters_and_unsafe_links_rejected(self):
        for run in [{'text': '\x00', 'code': True}, {'text': 'x', 'href': 'https://example.org/a\x0bb'}, {'text': 'x', 'href': 'file:///etc/passwd'}, {'text': 'x', 'href': 'javascript:alert(1)'}]:
            value = payload(); value['source']['blocks'][1]['runs'] = [run]
            with self.assertRaises(ValidationError): OfficeRequest.model_validate(value)

    def test_total_text_limit(self):
        value = payload(); value['source']['blocks'][1]['runs'] = [{'text': 'a' * 70_000}, {'text': 'b' * 70_000}]
        with self.assertRaises(ValidationError): OfficeRequest.model_validate(value)

    def test_metadata_never_accepts_overflowing_or_multiline_footer(self):
        for footer in ['a' * 25, 'a\nb']:
            value = payload(); value['metadata']['footer'] = footer
            with self.assertRaises(ValidationError): OfficeRequest.model_validate(value)

    def test_non_png_asset_cannot_reach_office_writer(self):
        value = image_payload(); value['source']['assets'][0]['data'] = base64.b64encode(b'<svg><script/></svg>').decode()
        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaises(Exception): unpack_source(OfficeRequest.model_validate(value), Path(tmp))

    def test_false_image_aspect_rejected(self):
        value = image_payload(); value['source']['assets'][0]['height'] = 100
        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaisesRegex(ValueError, '比例'): unpack_source(OfficeRequest.model_validate(value), Path(tmp))

    def test_valid_image_is_copied_under_generated_asset_directory(self):
        with tempfile.TemporaryDirectory() as tmp:
            source = unpack_source(OfficeRequest.model_validate(image_payload()), Path(tmp))
            self.assertNotIn('data', source['assets'][0])
            self.assertTrue((Path(tmp) / 'assets/asset1.png').is_file())


class ApiChecks(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.app = FastAPI(); self.app.include_router(router, prefix='/api')
        async def current_user(): return SimpleNamespace(user_id=999)
        self.app.dependency_overrides[require_current_user] = current_user
        self.client = httpx.AsyncClient(transport=httpx.ASGITransport(app=self.app), base_url='http://test')
        jobs.ACTIVE_USERS.clear()

    async def asyncTearDown(self):
        await self.client.aclose(); self.assertFalse(jobs.ACTIVE_USERS)

    async def test_authentication_required(self):
        self.app.dependency_overrides.clear()
        response = await self.client.post('/api/markdown/office/preview', json=payload())
        self.assertEqual(response.status_code, 401)
        self.assertEqual((await self.client.get('/api/markdown/office/limits')).status_code, 401)

    async def test_policy_endpoint_and_enforcement_share_admin_settings(self):
        with patch.object(jobs.settings, 'office_max_assets', 1, create=True), patch.object(jobs.settings, 'office_max_total_mb', 12, create=True):
            response = await self.client.get('/api/markdown/office/limits')
            self.assertEqual(response.status_code, 200)
            self.assertIn('no-store', response.headers['cache-control'])
            self.assertEqual(response.json()['max_assets'], 1)
            self.assertEqual(response.json()['max_total_bytes'], 12_000_000)
            self.assertEqual(response.json()['max_body_bytes'], 20_000_000)
            value = image_payload()
            value['source']['assets'].append({**value['source']['assets'][0], 'id': 'a2'})
            value['source']['blocks'].append({'id': 'b2', 'type': 'graphic', 'asset': 'a2'})
            with patch.object(jobs.asyncio, 'create_subprocess_exec', new=AsyncMock()) as process:
                response = await self.client.post('/api/markdown/office/preview', json=value)
                self.assertEqual(response.status_code, 422); process.assert_not_awaited()
                self.assertIn('上限 1 个', response.text)

    async def test_long_mixed_title_exports_without_truncation(self):
        title = '揭开 Oracle 属性图的神秘面纱：给 DBA 的 GRAPH_TABLE 内部机制指南'
        value = payload(); value['source']['blocks'][0]['runs'] = [{'text': title, 'bold': True}]
        value['metadata'] = {'subtitle': '副标题不重叠', 'version': '版本说明', 'footer': ''}
        response = await self.client.post('/api/markdown/office/preview', json=value)
        self.assertEqual(response.status_code, 200, response.text)
        heading, subtitle, version = response.json()['pages'][0]['elements']
        lines = [''.join(run['text'] for run in line) for line in heading['line_runs']]
        self.assertEqual(''.join(lines), title)
        self.assertEqual(len(lines), 3)
        self.assertTrue(lines[0].endswith('：'))
        self.assertTrue(any('GRAPH_TABLE' in line for line in lines))
        self.assertLess(heading['y'] + heading['h'], subtitle['y'])
        self.assertLess(subtitle['y'] + subtitle['h'], version['y'])
        self.assertLess(version['y'] + version['h'], 507)
        for kind in ('pptx', 'docx'):
            result = await self.client.post('/api/markdown/office/export/' + kind, json=value)
            self.assertEqual(result.status_code, 200)
            if kind == 'pptx':
                presentation = engine.Presentation(io.BytesIO(result.content))
                shape = next(s for s in presentation.slides[0].shapes if s.name.startswith('tk:title:'))
                self.assertEqual(shape.text.replace('\v', '').replace('\n', ''), title)
                self.assertFalse(shape.text_frame.word_wrap)
            else:
                document = engine.Document(io.BytesIO(result.content))
                self.assertIn(title, [p.text for p in document.paragraphs])

    async def test_admin_policy_snapshot_reaches_actual_worker(self):
        value = image_payload()
        seed = value['source']['assets'][0]
        value['source']['assets'] = [{**seed, 'id': f'a{i}'} for i in range(65)]
        value['source']['blocks'] = payload()['source']['blocks'] + [{'id': f'b{i}', 'type': 'graphic', 'asset': f'a{i}'} for i in range(65)]
        with patch.object(jobs.settings, 'office_max_assets', 80, create=True):
            result = await self.client.post('/api/markdown/office/preview', json=value)
            self.assertEqual(result.status_code, 200, result.text[:300])
        value = image_payload(3000, 3000)
        value['source']['assets'].append({**value['source']['assets'][0], 'id': 'a2'})
        value['source']['blocks'].append({'id': 'b2', 'type': 'graphic', 'asset': 'a2'})
        with patch.object(jobs.settings, 'office_max_total_pixels', 16_000_000, create=True):
            result = await self.client.post('/api/markdown/office/preview', json=value)
            self.assertEqual(result.status_code, 422)
            self.assertIn('18,000,000', result.text)
            self.assertIn('16,000,000', result.text)

    async def test_actual_preview_uses_fixed_canvas_and_blank_optional_metadata(self):
        response = await self.client.post('/api/markdown/office/preview', json=payload())
        self.assertEqual(response.status_code, 200, response.text)
        self.assertIn('no-store', response.headers['cache-control'])
        data = response.json()
        self.assertEqual(len(data['pages']), 2)
        self.assertEqual(data['footer'], '')
        self.assertNotIn('技术验证样稿', response.text)
        self.assertIn('warnings', data)

    async def test_actual_pptx_and_docx_are_native_valid_packages(self):
        for kind, part in [('pptx', 'ppt/slides/slide2.xml'), ('docx', 'word/document.xml')]:
            response = await self.client.post('/api/markdown/office/export/' + kind, json=payload())
            self.assertEqual(response.status_code, 200, response.text if response.status_code != 200 else '')
            self.assertIn('attachment', response.headers['content-disposition'])
            self.assertIn('no-store', response.headers['cache-control'])
            with ZipFile(io.BytesIO(response.content)) as archive:
                self.assertIsNone(archive.testzip())
                text = archive.read(part).decode()
                self.assertIn('原文保留 ENGLISH', text)
                self.assertNotIn('技术验证样稿', text)

    async def test_oversize_stream_rejected_before_worker(self):
        with patch.object(OfficeLimits, 'max_body_bytes', property(lambda _: 50)), patch.object(jobs.asyncio, 'create_subprocess_exec', new=AsyncMock()) as process:
            response = await self.client.post('/api/markdown/office/preview', json=payload())
            self.assertEqual(response.status_code, 413); process.assert_not_awaited()

    async def test_code_character_error_points_to_source_without_echoing_code(self):
        value = payload()
        value['source']['blocks'].append({'id': 'sql', 'type': 'code', 'language': 'sql',
            'sourceStart': 4, 'text': 'SELECT\nPRIVATE\x0bVALUE'})
        response = await self.client.post('/api/markdown/office/preview', json=value)
        self.assertEqual(response.status_code, 422)
        self.assertIn('代码块第 7 行', response.text)
        self.assertIn('U+000B', response.text)
        self.assertNotIn('PRIVATE', response.text)

    async def test_validation_errors_do_not_echo_private_input(self):
        value = payload(); value['source']['blocks'][1]['runs'][0]['href'] = 'file:///TOP-SECRET'
        response = await self.client.post('/api/markdown/office/preview', json=value)
        self.assertEqual(response.status_code, 422)
        self.assertNotIn('TOP-SECRET', response.text)

    async def test_per_user_and_global_concurrency_rejected(self):
        for users in [{999}, {1, 2}]:
            jobs.ACTIVE_USERS.update(users)
            response = await self.client.post('/api/markdown/office/preview', json=payload())
            self.assertEqual(response.status_code, 429)
            jobs.ACTIVE_USERS.clear()

    async def test_missing_font_explains_manual_configuration(self):
        with patch.object(jobs, 'resolve_font', side_effect=HTTPException(503, '字体未安装')):
            response = await self.client.post('/api/markdown/office/preview', json=payload())
            self.assertEqual(response.status_code, 503)

    async def test_spawn_failure_releases_slot_and_reports_environment_problem(self):
        with patch.object(jobs.asyncio, 'create_subprocess_exec', new=AsyncMock(side_effect=OSError('denied'))):
            response = await self.client.post('/api/markdown/office/preview', json=payload())
            self.assertEqual(response.status_code, 503)
            self.assertIn('进程', response.text)

    async def test_worker_timeout_kills_process_and_releases_slot(self):
        class FakeProcess:
            returncode = None
            event = asyncio.Event()
            async def wait(self): await self.event.wait(); return self.returncode
            def kill(self): self.returncode = -9; self.event.set()
        class FakeRequest:
            async def stream(self): yield json.dumps(payload()).encode()
            async def is_disconnected(self): return False
        process = FakeProcess()
        with patch.object(jobs.asyncio, 'create_subprocess_exec', new=AsyncMock(return_value=process)), patch.object(jobs.asyncio, 'wait', new=AsyncMock(return_value=(set(), set()))):
            with self.assertRaises(HTTPException) as caught: await jobs.execute(FakeRequest(), 77, 'preview')
            self.assertEqual(caught.exception.status_code, 504)
            self.assertEqual(process.returncode, -9)

    async def test_docx_does_not_depend_on_ppt_title_fit(self):
        value = payload(); value['source']['blocks'][0]['runs'][0]['text'] = '长标题' * 50
        with patch.object(jobs, 'resolve_font', side_effect=AssertionError('DOCX must not need PPT metrics')):
            response = await self.client.post('/api/markdown/office/export/docx', json=value)
            self.assertEqual(response.status_code, 200)

    async def test_titleless_source_gets_cover_without_removing_original_text(self):
        value = payload(); value['source']['blocks'].pop(0)
        response = await self.client.post('/api/markdown/office/preview', json=value)
        self.assertEqual(response.status_code, 200)
        pages = response.json()['pages']
        self.assertEqual(pages[0]['layout'], 'cover')
        self.assertIn('原文保留 ENGLISH', response.text)

    async def test_disconnect_kills_worker_and_removes_private_scratch(self):
        class FakeProcess:
            returncode = None
            event = asyncio.Event()
            async def wait(self): await self.event.wait(); return self.returncode
            def kill(self): self.returncode = -9; self.event.set()
        class FakeRequest:
            async def stream(self): yield json.dumps(payload()).encode()
            async def is_disconnected(self): return True
        process = FakeProcess()
        with patch.object(jobs.asyncio, 'create_subprocess_exec', new=AsyncMock(return_value=process)) as spawn:
            with self.assertRaises(HTTPException) as caught:
                await jobs.execute(FakeRequest(), 77, 'preview')
            self.assertEqual(caught.exception.status_code, 499)
            self.assertEqual(process.returncode, -9)
            scratch = Path(spawn.call_args.args[3])
            self.assertFalse(scratch.exists())
            self.assertNotIn('TRUSTED_KNOWLEDGE_DB_PASSWORD', spawn.call_args.kwargs['env'])


if __name__ == '__main__': unittest.main(verbosity=2)
