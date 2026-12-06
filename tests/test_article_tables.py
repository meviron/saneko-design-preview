"""Keep editorial tables complete and accessible while their mobile layout stacks."""

import json
import sys
import unittest
from html import escape
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
from content_templates import _article_block, render_article


class Element:
    def __init__(self, tag, attrs=()):
        self.tag = tag
        self.attrs = dict(attrs)
        self.children = []

    def find(self, tag=None, cls=None):
        result = []
        for child in self.children:
            if not isinstance(child, Element):
                continue
            if (tag is None or child.tag == tag) and (cls is None or cls in child.attrs.get("class", "").split()):
                result.append(child)
            result.extend(child.find(tag, cls))
        return result

    def text(self):
        return "".join(child.text() if isinstance(child, Element) else child for child in self.children)


class Document(HTMLParser):
    def __init__(self, source):
        super().__init__(convert_charrefs=True)
        self.root = Element("root")
        self.stack = [self.root]
        self.feed(source)

    def handle_starttag(self, tag, attrs):
        node = Element(tag, attrs)
        self.stack[-1].children.append(node)
        if tag not in {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"}:
            self.stack.append(node)

    def handle_endtag(self, tag):
        for index in range(len(self.stack) - 1, 0, -1):
            if self.stack[index].tag == tag:
                del self.stack[index:]
                break

    def handle_data(self, data):
        self.stack[-1].children.append(data)


CTX = {
    "h": escape,
    "link": lambda route, label, cls="": f'<a href="{escape(route)}" class="{escape(cls)}">{label}</a>',
    "breadcrumb": lambda items: "",
    "article_table_caption": "Сравнение методов",
}
EXAMPLE = {"type": "table", "headers": ["Метод", "Что даёт", "Ограничение"], "rows": [["Сушка", "Обработка вещей", "Не обрабатывает мебель"]]}


class ArticleTableTests(unittest.TestCase):
    def table(self, block=EXAMPLE):
        return Document(_article_block(block, CTX)).root.find("table")[0]

    def test_existing_tables_preserve_all_headers_rows_and_values(self):
        count = rows = 0
        for path in sorted((ROOT / "source/blog/articles").glob("*.json")):
            article = json.loads(path.read_text(encoding="utf-8-sig"))
            for section in article.get("sections", []):
                for block in section.get("blocks", []):
                    if block.get("type") != "table":
                        continue
                    with self.subTest(article=path.stem, section=section.get("id")):
                        table = self.table(block)
                        self.assertIn("article-table", table.attrs.get("class", "").split())
                        self.assertEqual([cell.text() for cell in table.find("thead")[0].find("th")], block["headers"])
                        actual_rows = table.find("tbody")[0].find("tr")
                        self.assertEqual(len(actual_rows), len(block["rows"]))
                        for actual, expected in zip(actual_rows, block["rows"]):
                            self.assertEqual([cell.text() for cell in actual.find(cls="article-table-value")], expected)
                        count += 1
                        rows += len(actual_rows)
        self.assertEqual((count, rows), (25, 105))

    def test_visible_mobile_labels_have_no_duplicate_accessible_names(self):
        table = self.table()
        labels = table.find("tbody")[0].find(cls="article-table-label")
        self.assertEqual([label.text() for label in labels], EXAMPLE["headers"])
        self.assertTrue(all(label.attrs.get("aria-hidden") == "true" for label in labels))
        self.assertNotIn("aria-hidden", table.find("thead")[0].attrs)

    def test_native_scope_and_complete_table_roles_survive_layout_changes(self):
        table = self.table()
        self.assertEqual(table.attrs.get("role"), "table")
        for group in table.find("thead") + table.find("tbody"):
            self.assertEqual(group.attrs.get("role"), "rowgroup")
            self.assertNotIn("hidden", group.attrs)
        self.assertTrue(all(row.attrs.get("role") == "row" for row in table.find("tr")))
        for column in table.find("thead")[0].find("th"):
            self.assertEqual((column.attrs.get("role"), column.attrs.get("scope")), ("columnheader", "col"))
        for row in table.find("tbody")[0].find("th"):
            self.assertEqual((row.attrs.get("role"), row.attrs.get("scope")), ("rowheader", "row"))
        self.assertTrue(all(cell.attrs.get("role") == "cell" for cell in table.find("td")))

    def test_table_is_named_without_an_extra_keyboard_scroll_stop(self):
        html = _article_block(EXAMPLE, CTX)
        self.assertNotIn("tabindex", html)
        self.assertNotIn('role="region"', html)
        self.assertEqual(self.table().find("caption")[0].text(), "Сравнение методов")

    def test_headers_labels_and_values_escape_editorial_markup(self):
        block = {"type": "table", "headers": ['<b>Метод</b>', 'A & B'], "rows": [['<script>unsafe()</script>', '"a" & <img src=x>']]}
        table = self.table(block)
        self.assertFalse(table.find("script") + table.find("img") + table.find("b"))
        self.assertEqual([label.text() for label in table.find(cls="article-table-label")], block["headers"])
        self.assertEqual([cell.text() for cell in table.find(cls="article-table-value")], block["rows"][0])

    def test_each_table_caption_uses_its_article_section(self):
        data = {"title": "Материал", "sections": [{"id": "first", "title": "Первый раздел", "blocks": [EXAMPLE]}, {"id": "second", "title": "Второй раздел", "blocks": [EXAMPLE]}]}
        doc = Document(render_article(data, CTX)).root
        self.assertEqual([caption.text() for caption in doc.find("caption")], ["Первый раздел", "Второй раздел"])


if __name__ == "__main__":
    unittest.main()
