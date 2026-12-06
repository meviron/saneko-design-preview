#!/usr/bin/env python3
"""Deterministic checks for related reading, using only the standard library."""
from __future__ import annotations

import copy
import importlib
import io
import json
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from html.parser import HTMLParser
from pathlib import Path
from unittest.mock import patch
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
import build

ARTICLE_DIR = ROOT / "source/blog/articles"
COVER_DIR = ROOT / "assets/blog"
ARTICLES = json.loads((ROOT / "source/blog/index.json").read_text())["articles"]


class Element:
    def __init__(self, tag, attrs=(), parent=None):
        self.tag, self.attrs, self.parent = tag, dict(attrs), parent
        self.children = []

    def find(self, *, tag=None, cls=None):
        result = []
        for child in self.children:
            if isinstance(child, Element):
                if (tag is None or child.tag == tag) and (cls is None or cls in child.attrs.get("class", "").split()):
                    result.append(child)
                result.extend(child.find(tag=tag, cls=cls))
        return result

    def text(self):
        return "".join(child.text() if isinstance(child, Element) else child for child in self.children)


class Document(HTMLParser):
    VOID = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"}

    def __init__(self, markup):
        super().__init__(convert_charrefs=True)
        self.root = Element("document")
        self.stack = [self.root]
        self.feed(markup)

    def handle_starttag(self, tag, attrs):
        node = Element(tag, attrs, self.stack[-1])
        self.stack[-1].children.append(node)
        if tag not in self.VOID:
            self.stack.append(node)

    def handle_endtag(self, tag):
        for index in range(len(self.stack) - 1, 0, -1):
            if self.stack[index].tag == tag:
                del self.stack[index:]
                break

    def handle_data(self, data):
        self.stack[-1].children.append(data)


class BuiltArticleTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        # A complete build verifies the real hook without changing tracked docs
        # or page-manifest.json while another agent may be working on them.
        cls.temp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(cls.temp.cleanup)
        temp_root = Path(cls.temp.name)
        (temp_root / "assets").symlink_to(ROOT / "assets", target_is_directory=True)
        (temp_root / "source").mkdir()
        cls.output = temp_root / "docs"
        with patch.multiple(build, ROOT=temp_root, OUT=cls.output), redirect_stdout(io.StringIO()):
            build.build()

    def test_every_article_has_three_complete_unique_local_cards_after_prose(self):
        local = {a["slug"]: a for a in ARTICLES if (ARTICLE_DIR / (a["slug"] + ".json")).is_file()}
        self.assertEqual(len(local), 13)
        for slug in local:
            with self.subTest(article=slug):
                page = self.output / "blog" / slug / "index.html"
                document = Document(page.read_text()).root
                sections = document.find(tag="section", cls="related-articles")
                self.assertEqual(len(sections), 1)
                section = sections[0]
                prose = document.find(tag="article", cls="article-body")[0]
                self.assertIs(section.parent, prose.parent.parent)
                self.assertGreater(section.parent.children.index(section), section.parent.children.index(prose.parent))
                self.assertEqual(len(section.find(tag="h2")), 1)
                cards = section.find(tag="article", cls="related-article-card")
                self.assertGreaterEqual(len(cards), 3)
                targets = []
                for card in cards:
                    anchors = card.find(tag="a")
                    self.assertEqual(len(anchors), 1, "One keyboard stop per card")
                    anchor = anchors[0]
                    href = anchor.attrs["href"]
                    parsed = urlsplit(href)
                    self.assertFalse(parsed.scheme or parsed.netloc or parsed.query or parsed.fragment)
                    target = (page.parent / parsed.path).resolve()
                    self.assertTrue((target / "index.html").is_file(), href)
                    related_slug = target.name
                    self.assertIn(related_slug, local)
                    self.assertNotEqual(related_slug, slug)
                    targets.append(related_slug)
                    title = card.find(tag="h3")
                    self.assertEqual(len(title), 1)
                    self.assertEqual(title[0].text(), local[related_slug]["title"])
                    self.assertEqual(anchor.attrs.get("aria-labelledby"), title[0].attrs.get("id"))
                    self.assertEqual(card.find(tag="p")[0].text(), local[related_slug]["summary"])
                    action = card.find(cls="related-article-action")
                    self.assertEqual(len(action), 1)
                    self.assertIn("Читать статью", action[0].text())
                    self.assertNotIn("hidden", action[0].attrs)
                    images = card.find(tag="img")
                    self.assertEqual(len(images), 1)
                    image = images[0].attrs
                    self.assertTrue((page.parent / image["src"]).resolve().is_file())
                    self.assertEqual(image["alt"], local[related_slug]["cover_alt"])
                    self.assertTrue(image.get("width") and image.get("height"))
                    self.assertEqual(image.get("loading"), "lazy")
                    for tag in ("button", "input", "select", "textarea"):
                        self.assertFalse(card.find(tag=tag), "No nested interactive element")
                self.assertEqual(len(set(targets)), len(targets))


class RelatedSelectionTests(unittest.TestCase):
    def setUp(self):
        self.module = importlib.import_module("related_articles")
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.article_dir = Path(self.temp.name) / "articles"
        self.cover_dir = Path(self.temp.name) / "covers"
        self.article_dir.mkdir()
        self.cover_dir.mkdir()

    def candidate(self, slug, category="plesen", **changes):
        article = {"slug": slug, "category": category, "title": "Заголовок " + slug,
                   "summary": "Описание " + slug, "published_at": "2026-11-20",
                   "cover": "/assets/img/blog/" + slug + ".webp", "cover_alt": "Обложка " + slug}
        article.update(changes)
        (self.article_dir / (slug + ".json")).write_text("{}")
        (self.cover_dir / (slug + ".webp")).write_bytes(b"fixture")
        return article

    def select(self, current, articles, **kwargs):
        return self.module.select_related_articles(current, articles, self.article_dir, self.cover_dir, **kwargs)

    def test_known_topics_are_curated_and_independent_of_index_order(self):
        for current in ARTICLES:
            with self.subTest(article=current["slug"]):
                forward = self.module.select_related_articles(current, ARTICLES, ARTICLE_DIR, COVER_DIR)
                reverse = self.module.select_related_articles(current, list(reversed(ARTICLES)), ARTICLE_DIR, COVER_DIR)
                slugs = [a["slug"] for a in forward]
                self.assertEqual(len(slugs), 3)
                self.assertEqual(slugs, list(self.module.CURATED_RELATED[current["slug"]][:3]))
                self.assertEqual(forward, reverse)
                self.assertNotIn(current["slug"], slugs)
                self.assertEqual(len(set(slugs)), 3)

    def test_same_category_then_adjacent_category_is_stable_when_curated_entries_are_unavailable(self):
        current = self.candidate("new-mold-article")
        a = self.candidate("a-mold")
        b = self.candidate("b-mold")
        c = self.candidate("a-odor", "zapahi")
        unrelated = self.candidate("a-insect", "nasekomye")
        articles = [unrelated, c, current, b, a]
        self.assertEqual([x["slug"] for x in self.select(current, articles)], ["a-mold", "b-mold", "a-odor"])
        self.assertEqual(self.select(current, articles), self.select(current, list(reversed(articles))))

    def test_missing_draft_incomplete_duplicate_and_self_entries_are_not_recommended(self):
        current = self.candidate("current")
        valid = self.candidate("valid")
        missing_source = self.candidate("missing-source")
        (self.article_dir / "missing-source.json").unlink()
        missing_cover = self.candidate("missing-cover")
        (self.cover_dir / "missing-cover.webp").unlink()
        draft = self.candidate("draft", status="draft")
        no_date = self.candidate("no-date", published_at="")
        no_title = self.candidate("no-title", title="")
        no_summary = self.candidate("no-summary", summary=" ")
        unsafe_slug = dict(valid, slug="../valid")
        self.candidate("not-in-index")
        articles = [current, valid, copy.deepcopy(valid), missing_source, missing_cover, draft, no_date, no_title, no_summary, unsafe_slug]
        self.assertEqual(self.select(current, articles), [valid])

    def test_scarcity_never_fabricates_articles_or_uses_an_unrelated_category(self):
        current = self.candidate("current", "unknown")
        same = self.candidate("same", "unknown")
        unrelated = self.candidate("unrelated", "nasekomye")
        self.assertEqual(self.select(current, [current, same, unrelated]), [same])
        self.assertEqual(self.select(current, [current, same], limit=0), [])
        with self.assertRaisesRegex(ValueError, "current.*3"):
            self.module.render_related_articles(current, [current, same], self.article_dir, self.cover_dir, {})

    def test_render_escapes_text_and_attributes_without_extra_links_or_scripts(self):
        current = ARTICLES[-1]
        articles = copy.deepcopy(ARTICLES)
        payload = '<script>alert("x")</script> & "quoted"'
        for article in articles:
            article.update(title=payload, summary=payload, cover_alt=payload)
        ctx = {"h": build.h, "link": build.link, "image": build.image, "icon": build.icon, "blog_categories": build.CAT_NAMES}
        with patch.object(build, "CURRENT", "/blog/" + current["slug"] + "/"):
            markup = self.module.render_related_articles(current, articles, ARTICLE_DIR, COVER_DIR, ctx)
        document = Document(markup).root
        self.assertFalse(document.find(tag="script"))
        self.assertEqual(len(document.find(tag="a")), 3)
        for title in document.find(tag="h3"):
            self.assertEqual(title.text(), payload)
        for paragraph in document.find(tag="p"):
            self.assertEqual(paragraph.text(), payload)
        for image in document.find(tag="img"):
            self.assertEqual(image.attrs["alt"], payload)
            self.assertNotIn("onerror", image.attrs)
        self.assertIn("&lt;script&gt;", markup)
        self.assertIn("&quot;", markup)


if __name__ == "__main__":
    unittest.main()
