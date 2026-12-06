"""Semantic content templates for the static SanEko design preview.

No framework, network calls or live forms. Display data comes from the source
snapshot; the caller owns the page shell, routes, assets and shared components.
Optional context: route_titles, blog_entries, blog_categories, current_route.
"""

from __future__ import annotations

from html import escape
from typing import Any


def _h(value: Any, ctx: dict) -> str:
    return ctx.get("h", escape)(str(value))


def _items(value: Any) -> list:
    if value is None or value == "":
        return []
    return value if isinstance(value, list) else [value]


def _route_label(route: str, ctx: dict, fallback: str = "Подробнее") -> str:
    titles = ctx.get("route_titles", {})
    title = titles.get(route) if isinstance(titles, dict) else None
    if isinstance(title, dict):
        title = title.get("name") or title.get("title")
    return str(title or fallback)


def _link(route: str, label: str, ctx: dict, cls: str = "") -> str:
    route = str(route)
    if route.startswith("//") or not route.startswith(("/", "#", "https://", "http://", "tel:", "mailto:")):
        return _h(label, ctx)
    return ctx["link"](route, _h(label, ctx), cls)


def _paragraphs(value: Any, ctx: dict, cls: str = "") -> str:
    attribute = f' class="{_h(cls, ctx)}"' if cls else ""
    return "".join(f"<p{attribute}>{_h(item, ctx)}</p>" for item in _items(value) if isinstance(item, (str, int, float)))


def _list(value: Any, ctx: dict, *, ordered: bool = False, level: int = 3) -> str:
    items = _items(value)
    if not items:
        return ""
    tag = "ol" if ordered else "ul"
    cls = "step-list" if ordered else "bullet-list"
    rows = "".join(f"<li>{_value(item, ctx, level=level)}</li>" for item in items)
    return f'<{tag} class="{cls}">{rows}</{tag}>'


def _links(value: Any, ctx: dict, *, cls: str = "related-links") -> str:
    links = []
    for item in _items(value):
        if isinstance(item, str):
            links.append(_link(item, _route_label(item, ctx), ctx))
        elif isinstance(item, (list, tuple)) and len(item) >= 2:
            a, b = str(item[0]), str(item[1])
            route, label = (a, b) if a.startswith(("/", "http", "#")) else (b, a)
            links.append(_link(route, label, ctx))
        elif isinstance(item, dict):
            route = item.get("url") or item.get("href")
            if route:
                links.append(_link(route, item.get("label") or item.get("title") or _route_label(route, ctx), ctx))
    return f'<div class="{_h(cls, ctx)}">' + "".join(links) + "</div>" if links else ""


def _heading(text: str, level: int, ctx: dict) -> str:
    level = max(2, min(level, 6))
    return f"<h{level}>{_h(text, ctx)}</h{level}>" if text else ""


def _value(value: Any, ctx: dict, *, level: int = 3, heading: bool = True) -> str:
    """Render all editorial leaves of the service/guide block schema once."""
    if value is None or isinstance(value, bool):
        return ""
    if isinstance(value, (str, int, float)):
        return _h(value, ctx)
    if isinstance(value, list):
        return _list(value, ctx, level=level)
    if not isinstance(value, dict):
        return ""

    title = value.get("title") or value.get("heading") or value.get("t") or ""
    parts = [_heading(title, level, ctx)] if heading and title else []
    child_level = level + 1 if heading and title else level
    used = {"title", "heading", "t", "manual_caption"}
    for key in ("intro", "text", "paragraphs", "d", "description"):
        if key in value:
            parts.append(_paragraphs(value[key], ctx))
            used.add(key)
    for key in ("items", "factors", "facts", "bullets"):
        if key in value:
            parts.append(_list(value[key], ctx, level=child_level))
            used.add(key)
    if "steps" in value:
        parts.append(_list(value["steps"], ctx, ordered=True, level=child_level))
        used.add("steps")
    for key in ("options", "groups", "topics", "sections"):
        if key in value:
            parts.append('<div class="detail-list">' + "".join(
                '<div class="prose">' + _value(item, ctx, level=child_level) + "</div>"
                for item in _items(value[key])
            ) + "</div>")
            used.add(key)
    if value.get("compare"):
        parts.append('<div class="note">' + _value(value["compare"], ctx, level=child_level) + "</div>")
        used.add("compare")
    if value.get("details"):
        details = value["details"]
        if isinstance(details, dict):
            label = details.get("summary") or details.get("title") or "Подробнее"
            detail_body = {k: v for k, v in details.items() if k not in ("summary", "title")}
            parts.append(f'<details class="note"><summary>{_h(label, ctx)}</summary><div class="prose">{_value(detail_body, ctx, level=child_level, heading=False)}</div></details>')
        else:
            parts.append(_value(details, ctx, level=child_level))
        used.add("details")
    for key in ("links", "guides"):
        if key in value:
            parts.append(_links(value[key], ctx))
            used.add(key)
    for key in ("note", "hero_note"):
        if value.get(key):
            parts.append('<aside class="note">' + _paragraphs(value[key], ctx) + "</aside>")
            used.add(key)
    if value.get("more"):
        route = str(value["more"])
        label = value.get("manual_caption") or _route_label(route, ctx)
        parts.append('<div class="related-links">' + _link(route, label, ctx) + "</div>")
        used.add("more")
    for key, item in value.items():
        if key in used or key.startswith("_") or key in {"layout", "sticky_columns", "url", "id"}:
            continue
        if isinstance(item, dict):
            parts.append(_value(item, ctx, level=child_level))
        elif isinstance(item, list):
            parts.append(_list(item, ctx, level=child_level))
        elif isinstance(item, (str, int, float)) and not isinstance(item, bool):
            parts.append(_paragraphs(item, ctx))
    return "".join(parts)


def _toc(sections: list[tuple[str, str]], ctx: dict) -> str:
    if not sections:
        return ""
    links = "".join("<li>" + _link("#" + key, title, ctx) + "</li>" for key, title in sections)
    return f'<aside class="content-aside"><details class="toc" open><summary>На этой странице</summary><ol>{links}</ol></details></aside>'


def _faq(items: Any, ctx: dict) -> str:
    normalized = []
    for item in _items(items):
        if not isinstance(item, dict):
            continue
        question = item.get("q") or item.get("question")
        answer = item.get("a") or item.get("answer")
        if question and answer:
            normalized.append({"q": question, "a": answer, "question": question, "answer": answer})
    return ctx["faq"](normalized) if normalized else ""


def render_service(data: dict, title: str, route: str, ctx: dict) -> str:
    """Service, direction and industry detail using the unchanged public copy."""
    h = lambda value: _h(value, ctx)
    summary = data.get("summary") or {}
    facts = []
    for key, label in (("objects", "Объекты"), ("calc", "Расчёт стоимости"), ("report", "Что сообщить")):
        if summary.get(key):
            facts.append(f"<div><dt>{label}</dt><dd>{h(summary[key])}</dd></div>")
    summary_html = '<aside class="service-summary" aria-label="Коротко об услуге"><span class="eyebrow">Перед обращением</span><dl>' + "".join(facts) + "</dl></aside>" if facts else ""
    price_html = ctx["price_tables"](route) or ""
    has_price = bool(price_html or data.get("price"))
    actions = _link("#stoimost", "Посмотреть стоимость", ctx, "button button--primary") if has_price else _link("/kontakty/", "Обсудить задачу", ctx, "button button--primary")
    if has_price:
        actions += _link("/kontakty/", "Обсудить задачу", ctx, "button button--secondary")
    check_icon = ctx.get("icon", lambda name: "")("check")
    benefits = "".join(f"<li>{check_icon}<span>{h(item)}</span></li>" for item in _items(data.get("benefits")))
    benefits_html = f'<ul class="benefit-list">{benefits}</ul>' if benefits else ""
    hero = ctx['breadcrumb']([(title, '')]) + f'''<section class="page-hero"><div class="container service-hero">
<div class="service-intro"><span class="eyebrow">{h(data.get('eyebrow') or 'СанЭко')}</span><h1>{h(title)}</h1>
{_paragraphs(data.get('lead'), ctx, 'lead')}{benefits_html}
<div class="actions">{actions}</div></div>{summary_html}</div></section>'''

    sections = []
    anchors = []
    if has_price:
        price_data = data.get("price") or {}
        price_title = price_data.get("title") or "Стоимость обработки"
        anchors.append(("stoimost", price_title))
        sections.append(f'<section class="section" id="stoimost"><div class="section-head"><div><span class="eyebrow">Стоимость</span><h2>{h(price_title)}</h2></div></div>{price_html}<div class="prose">{_value(price_data, ctx, heading=False)}</div></section>')

    definitions = [
        ("symptoms", "priznaki", "Что проверить"),
        ("causes", "prichiny", "Причины и условия"),
        ("methods", "metody", "Методы обработки"),
        ("process", "poryadok", "Порядок работ"),
        ("objects", "obekty", "Объекты"),
        ("b2b", "organizaciyam", "Для организаций"),
        ("prep", "podgotovka", "Подготовка"),
        ("safety", "bezopasnost", "Безопасность"),
        ("after", "posle-obrabotki", "После обработки"),
        ("control", "kontrol", "Контроль результата"),
        ("prevention", "profilaktika", "Профилактика"),
    ]
    for key, anchor, fallback in definitions:
        value = data.get(key)
        if not value:
            continue
        section_title = value.get("title", fallback) if isinstance(value, dict) else fallback
        anchors.append((anchor, section_title))
        content = _value(value, ctx, level=3, heading=False)
        sections.append(f'<section class="section prose" id="{anchor}"><h2 class="section-title">{h(section_title)}</h2>{content}</section>')
    for index, value in enumerate(_items(data.get("sections"))):
        if not isinstance(value, dict):
            continue
        anchor = "section-" + str(index + 1)
        section_title = value.get("heading") or value.get("title") or "Подробнее"
        anchors.append((anchor, section_title))
        sections.append(f'<section class="section prose" id="{anchor}"><h2>{h(section_title)}</h2>{_value(value, ctx, level=3, heading=False)}</section>')
    faq_html = _faq(data.get("faq"), ctx)
    if faq_html:
        faq_title = data.get("faq_title") or "Частые вопросы"
        anchors.append(("voprosy", faq_title))
        sections.append(f'<section class="section" id="voprosy"><h2>{h(faq_title)}</h2>{_paragraphs(data.get("faq_intro"), ctx, "lead")}{faq_html}</section>')
    if data.get("related_manual"):
        sections.append('<section class="section"><h2>Связанные направления</h2>' + _links(data["related_manual"], ctx) + "</section>")
    if data.get("sticky_points"):
        sections.append('<aside class="note"><h2>Что подготовить к разговору</h2>' + _list(data["sticky_points"], ctx) + "</aside>")
    final = data.get("final_cta") or {}
    final_title = final.get("title") or data.get("final_title") or "Обсудим вашу задачу"
    final_text = final.get("text") or data.get("final_text") or ""
    return hero + '<div class="container content-layout">' + _toc(anchors, ctx) + '<div class="content-main">' + "".join(sections) + "</div></div>" + ctx["cta"](final_title, final_text)


def _image_url(value: Any) -> str:
    value = str(value or "")
    if value.startswith("/assets/img/"):
        return "https://saneko-24.ru" + value
    return value if value.startswith(("https://", "http://")) else ""


def _figure(figure: dict, ctx: dict, *, eager: bool = False) -> str:
    def resolve(value: Any) -> str:
        if not value:
            return ""
        resolver = ctx.get("image_url")
        return str(resolver(value) or _image_url(value)) if callable(resolver) else _image_url(value)

    src = resolve(figure.get("src"))
    if not src:
        return ""
    h = lambda value: _h(value, ctx)
    mobile = resolve(figure.get("mobile"))
    width = figure.get("width") or 960
    height = figure.get("height") or 540
    dimensions = f' width="{int(width)}" height="{int(height)}"' if str(width).isdigit() and str(height).isdigit() else ""
    loading = ' fetchpriority="high"' if eager else ' loading="lazy"'
    picture = f'<picture><source media="(max-width: 640px)" srcset="{h(mobile)}">' if mobile else ""
    image = f'<img src="{h(src)}" alt="{h(figure.get("alt") or "")}"{dimensions}{loading} decoding="async">'
    caption = f'<figcaption>{h(figure["caption"])}</figcaption>' if figure.get("caption") else ""
    cls = "article-cover container" if eager else "article-cover"
    return f'<figure class="{cls}">' + picture + image + ("</picture>" if mobile else "") + caption + "</figure>"


def _article_block(block: dict, ctx: dict) -> str:
    kind = block.get("type")
    if kind == "paragraph":
        return _paragraphs(block.get("text"), ctx)
    if kind == "heading":
        return _heading(block.get("text", ""), 3, ctx)
    if kind == "note":
        return '<aside class="note">' + _paragraphs(block.get("text"), ctx) + "</aside>"
    if kind in ("list", "ordered_list"):
        return _list(block.get("items"), ctx, ordered=kind == "ordered_list")
    if kind == "image":
        return _figure(block, ctx)
    if kind == "table":
        column_names = block.get("headers", [])
        headers = "".join(f'<th scope="col" role="columnheader">{_h(v, ctx)}</th>' for v in column_names)
        caption = block.get("caption") or ctx.get("article_table_caption") or "Сравнение"
        rows = []
        for row in block.get("rows", []):
            cells = []
            for index, value in enumerate(row):
                label = column_names[index] if index < len(column_names) else ""
                content = f'<span class="article-table-label" aria-hidden="true">{_h(label, ctx)}</span><span class="article-table-value">{_h(value, ctx)}</span>'
                cells.append(f'<th scope="row" role="rowheader">{content}</th>' if index == 0 else f'<td role="cell">{content}</td>')
            rows.append('<tr role="row">' + "".join(cells) + "</tr>")
        # One copy of the data; mobile labels are visual only. Explicit roles
        # preserve the table model when small-screen CSS changes its display.
        return f'<div class="article-table-wrap"><table class="article-table" role="table"><caption class="sr-only">{_h(caption, ctx)}</caption><thead role="rowgroup"><tr role="row">{headers}</tr></thead><tbody role="rowgroup">{"".join(rows)}</tbody></table></div>'
    if kind in ("article_link", "page_link", "service_link"):
        return '<p>' + _h(block.get("text", ""), ctx) + " " + _link(block.get("url", ""), block.get("label") or "Подробнее", ctx) + _h(block.get("after", ""), ctx) + "</p>"
    return _value({k: v for k, v in block.items() if k != "type"}, ctx, level=3)


def render_article(data: dict, ctx: dict) -> str:
    h = lambda value: _h(value, ctx)
    title = str(data.get("title") or "Статья")
    category_slug = str(data.get("category") or "")
    category = ctx.get("blog_categories", {}).get(category_slug, "Полезные статьи")
    if isinstance(category, dict):
        category = category.get("name") or "Полезные статьи"
    crumbs = [("Статьи", "/blog/")]
    if category_slug:
        crumbs.append((str(category), "/blog/" + category_slug + "/"))
    crumbs.append((title, ""))
    updated = data.get("updated_at") or data.get("published_at") or ""
    date = ".".join(reversed(updated.split("-"))) if updated else ""
    date_label = "Обновлено" if updated and updated != data.get("published_at") else "Опубликовано"
    date_html = f'<span>{date_label} <time datetime="{h(updated)}">{h(date)}</time></span>' if updated else ""
    header = ctx["breadcrumb"](crumbs) + f'<header class="article-header container"><span class="eyebrow">{h(category)}</span><h1>{h(title)}</h1>{_paragraphs(data.get("lead"), ctx, "lead")}<div class="article-meta"><span>СанЭко</span>{date_html}</div></header>'
    cover = data.get("cover_figure") or {"src": data.get("cover"), "alt": data.get("cover_alt") or title}
    cover_html = _figure(cover, ctx, eager=True)
    parts = []
    anchors = []
    for index, section in enumerate(data.get("sections") or []):
        anchor = str(section.get("id") or "section-" + str(index + 1))
        section_title = str(section.get("title") or section.get("heading") or "")
        if section_title:
            anchors.append((anchor, section_title))
        block_context = {**ctx, "article_table_caption": section_title or title}
        blocks = "".join(_article_block(block, block_context) for block in section.get("blocks", []) if isinstance(block, dict))
        blocks += _paragraphs(section.get("paragraphs"), ctx)
        blocks += _list(section.get("bullets"), ctx)
        if section.get("note"):
            blocks += '<aside class="note">' + _paragraphs(section["note"], ctx) + "</aside>"
        parts.append(f'<section class="section" id="{h(anchor)}"><h2>{h(section_title)}</h2>{blocks}</section>')
    faq_html = _faq(data.get("faq"), ctx)
    if faq_html:
        anchors.append(("voprosy", "Частые вопросы"))
        parts.append('<section class="section" id="voprosy"><h2>Частые вопросы</h2>' + faq_html + "</section>")
    if data.get("related_services"):
        parts.append('<aside class="related-services" aria-labelledby="related-services-title"><span class="eyebrow">Когда нужна помощь</span><h2 id="related-services-title">Услуги по теме</h2>' + _links(data["related_services"], ctx, cls="related-services-list") + "</aside>")
    parts.append('<div class="related-links">' + _link("/blog/" + category_slug + "/" if category_slug else "/blog/", "Все статьи категории" if category_slug else "Все статьи", ctx, "button button--secondary") + "</div>")
    return header + cover_html + '<div class="container article-layout content-layout">' + _toc(anchors, ctx) + '<article class="article-body content-main prose">' + "".join(parts) + "</article></div>"


def render_guide(data: dict, title: str, ctx: dict) -> str:
    """Instruction/method page; _live_html must be sanitized by the caller."""
    h = lambda value: _h(value, ctx)
    page_title = data.get("heading") or title
    header = ctx["breadcrumb"]([("Инструкции", "/instrukcii/"), (title, "")]) + f'<section class="page-hero"><div class="container"><span class="eyebrow">{h(data.get("eyebrow") or "Практическая инструкция")}</span><h1>{h(page_title)}</h1>{_paragraphs(data.get("lead"), ctx, "lead")}</div></section>'
    anchors = []
    parts = []
    for index, section in enumerate(data.get("sections") or []):
        section_title = section.get("heading") or section.get("title") or ""
        anchor = str(section.get("id") or "section-" + str(index + 1))
        if section_title:
            anchors.append((anchor, section_title))
        content = "".join(_article_block(block, ctx) for block in section["blocks"] if isinstance(block, dict)) if "blocks" in section else _value(section, ctx, level=3, heading=False)
        parts.append(f'<section class="section" id="{h(anchor)}"><h2>{h(section_title)}</h2>{content}</section>')
    faq_html = _faq(data.get("faq"), ctx)
    if faq_html:
        anchors.append(("voprosy", "Частые вопросы"))
        parts.append('<section class="section" id="voprosy"><h2>Частые вопросы</h2>' + faq_html + '</section>')
    for key in ("related_services", "related_articles"):
        if data.get(key):
            parts.append('<section class="section">' + _value(data[key], ctx, level=2) + '</section>')
    if data.get("_live_html"):
        parts.append(str(data["_live_html"]))
    if not parts:
        parts.append(_value({k: v for k, v in data.items() if k not in {"eyebrow", "lead", "heading", "seo_title", "seo_description"} and not k.startswith("_")}, ctx, level=2, heading=False))
    return header + '<div class="container content-layout">' + _toc(anchors, ctx) + '<article class="content-main prose">' + "".join(parts) + "</article></div>" + ctx["cta"]()
