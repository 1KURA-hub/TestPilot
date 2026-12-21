from aitp_ci.indexer import Index
from aitp_ci.inspection import scan
from aitp_ci.sync import collected


def test_nested_and_collection(tmp_path):
    (tmp_path / "pytest.ini").write_text("[pytest]")
    (tmp_path / "conftest.py").write_text("@pytest.fixture\ndef actor(): pass")
    sub = tmp_path / "nested"
    sub.mkdir()
    (sub / "conftest.py").write_text(
        "@pytest.fixture\ndef actor(client):\n    yield client.create()\n    client.delete()"
    )
    (sub / "test_x.py").write_text(
        "raise Exception()\n@pytest.mark.parametrize('n',[1,2])\ndef test_x(actor,n): pass"
    )
    config = scan(tmp_path).roots[0]
    data = Index(tmp_path, config).build()
    test = next(x for x in data if x.kind == "test")
    fixture = next(x for x in data if x.scope == "nested")
    assert test.dependencies == [fixture.key] and test.parameterized
    assert fixture.cleanup == ["client.delete"] and fixture.resources == ["client.create"]
    report = tmp_path / "manifest"
    report.write_text("nested/test_x.py::test_x[1]\nnested/test_x.py::test_x[2]")
    collected(config, data, report)
    assert len(set(test.instances)) == 2 and test.collected


def test_ts_composition(tmp_path):
    (tmp_path / "playwright.config.ts").write_text("export default defineConfig({testDir:'.'})")
    (tmp_path / "tsconfig.json").write_text('{"compilerOptions":{"paths":{"@lib/*":["lib/*"]}}}')
    (tmp_path / "lib").mkdir()
    (tmp_path / "lib/page.ts").write_text(
        "export class Modal { open(){this.page.getByText('secret-value')} } export class CartPage { constructor(){this.box=new Modal()} }"
    )
    (tmp_path / "a.spec.ts").write_text(
        "import { CartPage as Cart } from '@lib/page'; import {test} from '@playwright/test'; test('check',async ({page})=>{const cart=new Cart();cart.box.open()})"
    )
    data = Index(tmp_path, scan(tmp_path).roots[0]).build()
    assert not any("secret-value" in s.model_dump_json() for s in data)
    rows = {s.name: s for s in data}
    for a, b in [
        ("check", "CartPage"),
        ("CartPage", "CartPage.constructor"),
        ("CartPage.constructor", "Modal"),
        ("Modal", "Modal.open"),
    ]:
        assert rows[b].key in rows[a].dependencies


def test_typed_component_and_fixture_reexport(tmp_path):
    (tmp_path / "playwright.config.ts").write_text("export default defineConfig({testDir:'.'})")
    (tmp_path / "modal.ts").write_text("export class Modal { publish() { new URL('https://example.org') } }")
    (tmp_path / "fixture.ts").write_text("import {expect,test} from '@playwright/test'; export {expect,test};")
    (tmp_path / "page.ts").write_text("import {Modal} from './modal'; export class FeedPage { readonly modal: Modal; }")
    (tmp_path / "a.spec.ts").write_text(
        "import {test,expect} from './fixture'; import {FeedPage} from './page'; "
        "test('post', async ({page})=>{const feed=new FeedPage();feed.modal.publish();expect(page)})"
    )
    rows = {x.name: x for x in Index(tmp_path, scan(tmp_path).roots[0]).build()}
    assert rows["Modal.publish"].key in rows["post"].dependencies
    assert not rows["post"].unresolved and not rows["Modal.publish"].unresolved
