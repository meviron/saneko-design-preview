"""Related reading for the published local snapshot; no remote or random links."""
from __future__ import annotations

import re
from pathlib import Path
from urllib.parse import urlsplit

_FLEAS = "blohi-v-dome"
_BITES = "ukusy-postelnyh-klopov"
_BEDBUGS = "kak-izbavitsya-ot-domashnih-klopov"
_RATS = "krysy-v-dome-kak-obnaruzhit-i-chto-pomogaet"
_MOLES = "kroty-na-uchastke-kak-opredelit-hody"
_WALL_MOLD = "plesen-na-stenah-prichiny-i-ustranenie"
_BATH_MOLD = "plesen-v-vannoj-prichiny-i-profilaktika"
_CAT_ODOR = "kak-ubrat-koshachij-zapah-v-kvartire"
_ODOR_SOURCE = "kak-opredelit-istochnik-zapaha-v-kvartire"
_CLEANERS = "dezinficiruyushchie-sredstva-dlya-uborki-vidy-i-mery-bezopasnosti"
_PREVENTION = "profilakticheskaya-dezinfekciya-vidy-i-zadachi"
_METHODS = "dezinfekciya-i-dezinsekciya-v-chem-raznica"
_FOG = "holodnyj-tuman-kak-rabotaet"

# The snapshot has no editorial related_articles field and only 1–3 articles
# per category. These ordered links reflect the actual article subjects:
# insect identification and treatment; rodents as a flea source; inspection
# of a private home/yard; dampness and odors; cleaning and treatment safety.
# For the sole mole article, rats, choosing the right kind of pest control,
# and flea sources in outbuildings/yard are adjacent home-and-garden reading.
# This does not imply that moles are rodents or require disinfection.
CURATED_RELATED = {
    _FLEAS: (_BITES, _BEDBUGS, _RATS),
    _BITES: (_BEDBUGS, _FLEAS, _FOG),
    _BEDBUGS: (_BITES, _FLEAS, _FOG),
    _RATS: (_MOLES, _FLEAS, _CLEANERS),
    _MOLES: (_RATS, _METHODS, _FLEAS),
    _WALL_MOLD: (_BATH_MOLD, _ODOR_SOURCE, _CLEANERS),
    _BATH_MOLD: (_WALL_MOLD, _ODOR_SOURCE, _CLEANERS),
    _CAT_ODOR: (_ODOR_SOURCE, _CLEANERS, _FLEAS),
    _ODOR_SOURCE: (_CAT_ODOR, _WALL_MOLD, _BATH_MOLD),
    _CLEANERS: (_PREVENTION, _METHODS, _WALL_MOLD),
    _PREVENTION: (_CLEANERS, _METHODS, _FOG),
    _METHODS: (_PREVENTION, _CLEANERS, _FOG),
    _FOG: (_METHODS, _BEDBUGS, _BITES),
}

# If the snapshot changes, fill missing curated choices from the same category,
# then these adjacent subjects in a stable slug order. Never fall back to an
# arbitrary global article merely to reach the required card count.
_ADJACENT_CATEGORIES = {
    "nasekomye": ("metody", "gryzuny"),
    "gryzuny": ("metody", "nasekomye", "dezinfekciya"),
    "plesen": ("zapahi", "dezinfekciya"),
    "zapahi": ("plesen", "dezinfekciya"),
    "dezinfekciya": ("metody", "plesen", "zapahi"),
    "metody": ("dezinfekciya", "nasekomye", "gryzuny"),
}


def _cover_name(article: dict) -> str:
    return Path(urlsplit(str(article.get("cover") or "")).path).name


def select_related_articles(current: dict, articles: list[dict], article_dir: Path,
                            cover_dir: Path, limit: int = 3) -> list[dict]:
    """Use only indexed, published local articles with complete card content."""
    if limit <= 0:
        return []
    available = {}
    for article in articles:
        slug = str(article.get("slug") or "")
        if slug == current.get("slug") or not re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", slug):
            continue
        if article.get("status", "published") != "published" or not article.get("published_at"):
            continue
        if not all(str(article.get(key) or "").strip() for key in ("title", "summary", "cover")):
            continue
        if not (article_dir / (slug + ".json")).is_file() or not (cover_dir / _cover_name(article)).is_file():
            continue
        available.setdefault(slug, article)

    order = list(CURATED_RELATED.get(current.get("slug"), ()))
    category = current.get("category")
    for related_category in (category, *_ADJACENT_CATEGORIES.get(category, ())):
        order.extend(slug for slug in sorted(available) if available[slug].get("category") == related_category)
    selected = []
    seen = set()
    for slug in order:
        if slug in available and slug not in seen:
            selected.append(available[slug])
            seen.add(slug)
            if len(selected) == limit:
                break
    return selected


def render_related_articles(current: dict, articles: list[dict], article_dir: Path,
                            cover_dir: Path, ctx: dict) -> str:
    """Render a full-width section after the article, with one link per card."""
    related = select_related_articles(current, articles, article_dir, cover_dir)
    if len(related) < 3:
        raise ValueError(f"Article {current.get('slug')}: at least 3 related local articles with covers are required")
    h = ctx["h"]
    cards = []
    for index, article in enumerate(related, 1):
        heading_id = f"related-article-title-{index}"
        photo = ctx["image"]("blog/" + _cover_name(article), article.get("cover_alt") or article["title"], "related-article-image")
        category = ctx.get("blog_categories", {}).get(article.get("category"), "Журнал СанЭко")
        content = (photo + '<div class="related-article-copy">'
                   + '<span class="tag">' + h(category) + '</span>'
                   + f'<h3 id="{heading_id}">' + h(article["title"]) + '</h3>'
                   + '<p>' + h(article["summary"]) + '</p>'
                   + '<span class="button button--secondary related-article-action" aria-hidden="true">Читать статью'
                   + ctx["icon"]("chevron") + '</span></div>')
        anchor = ctx["link"]("/blog/" + article["slug"] + "/", content, "related-article-link",
                             f'aria-labelledby="{heading_id}"')
        cards.append('<article class="related-article-card">' + anchor + '</article>')
    return ('<section class="section related-articles" aria-labelledby="related-articles-title"><div class="container">'
            '<div class="section-head"><div><span class="eyebrow">Журнал СанЭко</span>'
            '<h2 id="related-articles-title">Читайте также</h2></div></div>'
            '<div class="related-articles-grid">' + ''.join(cards) + '</div></div></section>')
