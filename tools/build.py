#!/usr/bin/env python3
"""Build static design pages from an explicitly exported public content snapshot.

No PHP, remote requests, credentials, CRM, analytics or form endpoints are emitted.
The build is standard-library-only; the deployed site is HTML + one CSS + one JS.
"""
from __future__ import annotations

import html
import hashlib
import json
import os
import re
import shutil
from datetime import datetime
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / 'source'
OUT = ROOT / 'docs'
ASSET_VERSIONS = {
    name: hashlib.sha256((ROOT / 'assets' / name).read_bytes()).hexdigest()[:12]
    for name in ('app.css', 'app.js')
}

def load(name, fallback=None):
    p = SRC / name
    return json.loads(p.read_text(encoding='utf-8-sig')) if p.exists() else fallback

SITE = load('site.json')
STRUCTURE = load('structure.json')
PRICING = load('pricing.json')
FAQ = load('faq.json')
CITIES = load('cities.json')
CATS = load('blog/categories.json', [])
ARTICLES = load('blog/index.json', {'articles': []})['articles']
CITY_SLUGS = {p.stem for p in (SRC / 'cities').glob('*.json')}
PREVIEW_CITIES = [c for c in CITIES if c['slug'] in CITY_SLUGS]
CONTENT = {x['url']: load('content/' + x['url'].strip('/') + '.json', {}) for x in STRUCTURE if x['url'] != '/'}
TITLES = {x['url']: x['name'] for x in STRUCTURE}
CAT_NAMES = {c['slug']: c['name'] for c in CATS}
ROUTES = {x['url'] for x in STRUCTURE} | {c['url'] for c in PREVIEW_CITIES} | {'/blog/', '/spasibo/', '/404/', '/all-pages/', '/preview/'}
ROUTES |= {'/blog/' + c['slug'] + '/' for c in CATS}
ROUTES |= {'/blog/' + a['slug'] + '/' for a in ARTICLES if (SRC / 'blog' / 'articles' / (a['slug'] + '.json')).exists()}
CURRENT = '/'

def h(value):
    return html.escape(str(value if value is not None else ''), quote=True)

def rel(path):
    """Use relative links so the same files work below any GitHub project prefix."""
    here = CURRENT.strip('/')
    target = path.lstrip('/')
    result = os.path.relpath(target or '.', here or '.').replace(os.sep, '/')
    if path.endswith('/') or path == '/':
        result = './' if result == '.' else result.rstrip('/') + '/'
    return result

def url(route):
    if route.startswith(('https://', 'http://', 'tel:', 'mailto:', '#')):
        if route.startswith(SITE['domain'] + '/'):
            route = route[len(SITE['domain']):]
        else:
            return route
    base, _, anchor = route.partition('#')
    if base in ROUTES:
        return rel(base) + (('#' + anchor) if anchor else '')
    if base.startswith('/assets/'):
        return rel(base)
    # An unrepresented city or editorial article is a real existing public page.
    # Explicit labels are attached in link(), so this is never a fake preview route.
    return SITE['domain'] + route

def link(route, label, cls='', extra=''):
    dest = url(route)
    external = dest.startswith(SITE['domain'])
    attrs = ' target="_blank" rel="noopener"' if external else ''
    attrs += (' class="' + h(cls) + '"') if cls else ''
    if route == CURRENT:
        attrs += ' aria-current="page"'
    suffix = '<span class="sr-only"> — на действующем сайте, в новой вкладке</span>' if external else ''
    return f'<a href="{h(dest)}"{attrs}{(" " + extra) if extra else ""}>{label}{suffix}</a>'

ICONS = {
    'menu': '<path d="M4 7h16M4 12h16M4 17h16"/>',
    'back': '<path d="M19 12H5m7-7-7 7 7 7"/>',
    'close': '<path d="m6 6 12 12M18 6 6 18"/>',
    'chevron': '<path d="m9 5 7 7-7 7"/>',
    'down': '<path d="m6 9 6 6 6-6"/>',
    'pin': '<path d="M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0Z"/><circle cx="12" cy="10" r="2.5"/>',
    'phone': '<path d="m8 3 2 5-3 2c1.5 3.2 3.8 5.5 7 7l2-3 5 2c0 3-2 5-5 5C9 20 4 15 3 8c0-3 2-5 5-5Z"/>',
    'callback': '<path d="m8 3 2 5-3 2c1.5 3.2 3.8 5.5 7 7l2-3 5 2c0 3-2 5-5 5C9 20 4 15 3 8c0-3 2-5 5-5Z"/><path d="M16 2v6h6m0-6-6 6"/>',
    'grid': '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
    'ruble': '<path d="M8 21V3h6a5 5 0 0 1 0 10H5M5 17h10"/>',
    'calc': '<rect x="5" y="2" width="14" height="20" rx="2"/><path d="M8 6h8M8 11h1m6 0h1M8 15h1m6 0h1M8 19h1m6 0h1"/>',
    'search': '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/>',
    'check': '<path d="m5 12 4 4L19 6"/>',
    'shield': '<path d="m12 2 8 3v6c0 6-8 11-8 11S4 17 4 11V5Z"/><path d="m8 11 3 3 5-6"/>',
    'leaf': '<path d="M20 3C8 2 2 7 5 15c7 5 15 0 15-12Z"/><path d="M3 21 15 9M9 15v-5m0 5h5"/>',
    'bug': '<rect x="7" y="7" width="10" height="13" rx="5"/><path d="M9 7V5a3 3 0 0 1 6 0v2M12 8v12M3 8l4 2m10 0 4-2M3 14h4m10 0h4M4 20l4-3m8 0 4 3"/>',
    'mouse': '<path d="M5 11c0-4 5-5 7-2 4 0 8 3 8 6s-4 5-8 5-8-2-8-5"/><circle cx="7" cy="7" r="3"/><path d="M4 15c-5 0-3-7 0-6M17 13h.01M20 15h2"/>',
    'building': '<path d="M4 21V3h10v18M14 9h6v12M2 21h20M8 7h2M8 11h2M8 15h2M8 19h2M17 13h.01M17 17h.01"/>',
    'home': '<path d="m2 11 10-9 10 9M5 9v12h14V9M9 21v-8h6v8"/>',
    'book': '<path d="M12 5C8 2 5 3 2 4v16c4-2 7-1 10 1 3-2 6-3 10-1V4c-3-1-6-2-10 1Zm0 0v16"/>',
    'wind': '<path d="M3 8h12c5 0 4-6 1-5M2 12h18c4 0 4 6 0 6M4 16h8c4 0 3 6 0 5"/>',
    'clock': '<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/>',
    'doc': '<path d="M14 2H5v20h14V7Zm0 0v5h5M8 11h8M8 15h8M8 18h5"/>',
}
def icon(name):
    return f'<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">{ICONS.get(name, ICONS["shield"])}</svg>'

def image(name, alt, cls='', eager=False):
    # name may be an image filename, an asset-relative path or a source image URL.
    if name.startswith('https://'):
        src = name
    elif name.startswith('/assets/'):
        src = rel(name)
    elif name.startswith('images/') or name.startswith('blog/'):
        src = rel('/assets/' + name)
    else:
        src = rel('/assets/images/' + name)
    asset = ROOT / 'assets' / name.lstrip('/').removeprefix('assets/')
    if not asset.exists():
        asset = ROOT / 'assets/images' / name
    dims = 'width="1200" height="750"'
    try:
        # Dimensions are recorded by the export, Pillow is not a build dependency.
        manifest = load('image-dimensions.json', {})
        info = manifest.get(name) or manifest.get(name.split('/')[-1])
        if info:
            dims = f'width="{info[0]}" height="{info[1]}"'
    except Exception:
        pass
    return f'<img src="{h(src)}" alt="{h(alt)}" {dims} class="{h(cls)}" loading="{"eager" if eager else "lazy"}" decoding="async"{(" fetchpriority=\"high\"") if eager else ""}>'

def image_url(source_url):
    path=urlsplit(str(source_url)).path
    if '/assets/img/blog/' in path:
        return rel('/assets/blog/'+Path(path).name)
    return source_url

def button(label='Рассчитать стоимость', service='', cls='button button--primary'):
    return f'<button type="button" class="{cls}" data-open-dialog="lead-dialog"{(" data-lead-service=\"" + h(service) + "\"") if service else ""}>{label}</button>'

def breadcrumb(items):
    pieces = [link('/', 'Главная')]
    for label, route in items:
        pieces.append('<span aria-hidden="true">/</span>')
        pieces.append(link(route, h(label)) if route and route != CURRENT else f'<span class="current">{h(label)}</span>')
    return '<nav class="breadcrumbs container" aria-label="Хлебные крошки">' + ''.join(pieces) + '</nav>'

def faq(items):
    out = []
    for index, item in enumerate(items):
        q = item.get('q') or item.get('question') or item.get('title', '')
        a = item.get('a') or item.get('answer') or item.get('text', '')
        out.append(f'<details{" open" if index == 0 else ""}><summary>{h(q)}</summary><div>{h(a)}</div></details>')
    return '<div class="faq-list" data-faq-group>' + ''.join(out) + '</div>'

def cta(title='', text=''):
    title = title or 'Начнём с вашей задачи'
    text = text or 'Расскажите, что произошло, и назовите город. Поможем подобрать специалиста и разобраться с дальнейшими шагами.'
    return f'<section class="final-cta"><div class="container cta-layout"><div><span class="eyebrow">СанЭко рядом</span><h2>{h(title)}</h2><p>{h(text)}</p></div><div class="actions">{button()}<a class="cta-phone" href="tel:{h(SITE["phone_href"])}">{h(SITE["phone_display"])}</a></div></div></section>'

def cost(row, table=None):
    table = table or {}
    if row.get('format') == 'request' or row.get('price') is None:
        return 'По запросу'
    value = row['price']
    unit = row.get('unit', '')
    if row.get('minimum_dominates') and row.get('min_total'):
        value = row['min_total']
        unit = 'мес' if 'мес' in unit else ''
    number = f'{value:,.0f}'.replace(',', '\u00a0')
    prefix = 'от ' if row.get('format') == 'from' else ''
    suffix = ('/' + unit) if unit and unit != 'объект' else ''
    return prefix + number + '\u00a0₽' + suffix

def rows(table):
    out = list(table.get('rows', []))
    for group in table.get('groups', []):
        out.extend(group.get('rows', []))
    return out

def price_table(key):
    t = PRICING['tables'][key]
    columns = t.get('columns', [])
    thead = '<th scope="col">Объект</th>'
    if columns:
        thead += ''.join(f'<th scope="col">{h(c["label"])}</th>' for c in columns)
    else:
        thead += '<th scope="col">Стоимость</th>'
    body = ''
    for row in rows(t):
        cells = row.get('cells', [row])
        body += '<tr><th scope="row">' + h(row.get('name', '')) + '</th>'
        for i, cell in enumerate(cells):
            label = columns[i]['label'] if i < len(columns) else 'Стоимость'
            note = cell.get('note', '')
            # Preserve tariff minimums and units; remove internal research notes.
            if note.startswith('выборка'):
                note = ''
            if cell.get('min_total') and not cell.get('minimum_dominates') and cell.get('unit'):
                minimum = f'{cell["min_total"]:,.0f}'.replace(',', '\u00a0')
                if 'мин.' not in note:
                    note = (note + '; ' if note else '') + 'минимум ' + minimum + '\u00a0₽'
            body += f'<td data-label="{h(label)}"><span>{h(cost(cell,t))}{("<small>"+h(note)+"</small>") if note else ""}</span></td>'
        body += '</tr>'
    heading = t.get('service', '')
    title = t.get('title', '')
    if title and title != heading:
        heading += ' · ' + title
    return f'<div class="price-block" id="price-{h(key)}"><h3>{h(heading)}</h3><table class="price-table"><caption>{h(t.get("unit",""))} · действующий тариф СанЭко</caption><thead><tr>{thead}</tr></thead><tbody>{body}</tbody></table><p class="price-condition">{h(t.get("conditions",""))}</p><div class="price-action">{button("Уточнить стоимость",t.get("service",""),"button button--secondary button--small")}</div></div>'

def price_tables(route):
    keys = PRICING['pages'].get(route, {}).get('tables', [])
    return ''.join(price_table(k) for k in keys if k in PRICING['tables'])

def page_hero(title, lead='', eyebrow='', crumb=True):
    return (breadcrumb([(title, '')]) if crumb else '') + f'<section class="page-hero"><div class="container">{("<span class=\"eyebrow\">"+h(eyebrow)+"</span>") if eyebrow else ""}<h1>{h(title)}</h1>{("<p class=\"lead\">"+h(lead)+"</p>") if lead else ""}</div></section>'

def section_head(kicker, title, action=''):
    return f'<div class="section-head"><div><span class="eyebrow">{h(kicker)}</span><h2>{title}</h2></div>{action}</div>'

POPULAR = [
    ('Клопы','/unichtozhenie-klopov/','bug','Квартиры, дома и гостиницы'),
    ('Тараканы','/unichtozhenie-tarakanov/','bug','Квартиры, общепит и склады'),
    ('Крысы и мыши','/deratizaciya/','mouse','Помещения и общие зоны'),
    ('Клещи на участке','/obrabotka-ot-kleshchey/','leaf','Дачи и открытые территории'),
    ('Плесень','/udalenie-pleseni/','shield','Поражённые поверхности и сырость'),
    ('Запахи','/udalenie-zapahov/','wind','Квартиры и нежилые помещения'),
]
def services_list():
    return '<div class="service-list">' + ''.join(link(r, f'<span class="row-icon">{icon(i)}</span><span><h3>{h(n)}</h3><p>{h(d)}</p></span>{icon("chevron")}', 'service-row') for n,r,i,d in POPULAR) + '</div>'

def date_label(value):
    try:
        d = datetime.fromisoformat(value[:10]); months = ['января','февраля','марта','апреля','мая','июня','июля','августа','сентября','октября','ноября','декабря']
        return f'{d.day} {months[d.month-1]} {d.year}'
    except (ValueError,TypeError):
        return value or ''

def article_card(a):
    img = a.get('cover', '')
    # Original public covers are exported to assets/blog, names stay traceable.
    path = 'blog/' + Path(img).name if img else 'images/case-1.webp'
    meta = f'<span class="tag">{h(CAT_NAMES.get(a.get("category"), "Журнал СанЭко"))}</span>'
    body = image(path,a.get('cover_alt',a['title'])) + meta + '<h3>' + h(a['title']) + '</h3>'
    return f'<article class="article-card">{link("/blog/"+a["slug"]+"/",body)}<p>{h(a.get("summary",""))}</p><time datetime="{h(a.get("published_at",""))}">{h(date_label(a.get("published_at","")))}</time></article>'

def home():
    quick = ''.join(link(r,h(n)) for n,r,_,_ in POPULAR[:5])
    popular = services_list()
    prices = ''.join(f'<div class="price-line"><span>{h(r["name"])}</span><strong>{h(cost(r))}</strong></div>' for r in rows(PRICING['tables']['apt-insects'])[1:4])
    cities = ''.join(link(c['url'],f'<span>{h(c["name"])}</span>'+icon('chevron'),'',f'data-city-slug="{h(c["slug"])}" data-city-name="{h(c["name"])}"') for c in PREVIEW_CITIES)
    cards = ''.join(article_card(a) for a in ARTICLES[-3:])
    return f'''<section class="home-hero"><div class="container">
<div class="home-hero-grid"><div class="hero-copy"><span class="eyebrow">Санитарный сервис · по всей России</span>
<h1>Пусть дома будет <span class="serif">спокойно.</span></h1>
<p class="lead">Насекомые, грызуны, плесень или запахи — поможем разобраться и подобрать специалиста. Для квартиры, загородного дома и бизнеса.</p>
<div class="actions">{button()}{link('/uslugi/','Найти услугу','button button--secondary hero-secondary')}</div>
<p class="hero-note">{icon('check')} Стоимость согласуется до начала работ</p></div>
<figure class="hero-visual">{image('case-5.webp','Светлый участок у дома с газоном и кустарниками',eager=True)}
<div class="hero-stamp" aria-hidden="true">{icon('shield')}Забота о вашем пространстве</div><figcaption><span>Дом. Участок. Бизнес.</span><span>Иллюстрация</span></figcaption></figure></div>
<div class="quick-picks"><span>Что вас беспокоит?</span><nav aria-label="Частые задачи">{quick}</nav></div></div></section>
<section class="section section--white"><div class="container">{section_head('Поможем с вашей задачей','Что нужно <span class="serif">решить?</span>',link('/uslugi/','Все услуги','text-link'))}{popular}<div class="help-line"><div><strong>Не знаете, кто поселился дома?</strong> Опишите, что заметили.</div>{button('Помочь с выбором','','button button--secondary button--small')}</div></div></section>
<section class="section"><div class="container editorial-split"><div><span class="eyebrow">О сервисе</span><h2 class="big-statement">Сначала разобраться.<br><span class="serif">Затем действовать.</span></h2></div><div class="prose"><p>Одна и та же проблема в квартире, на участке и в ресторане требует разного подхода. СанЭко помогает подобрать специалиста, уточнить условия и согласовать работы.</p><div class="fact-line"><strong>Без догадок о цене</strong><p>Объём и стоимость обсуждаются до начала обработки.</p></div><div class="fact-line"><strong>С учётом вашего объекта</strong><p>Площадь, дети, питомцы, график работы — детали имеют значение.</p></div><div class="fact-line"><strong>Понятный следующий шаг</strong><p>Подготовка, порядок возвращения и рекомендации от исполнителя.</p></div>{link('/o-kompanii/','Как устроен СанЭко','text-link')}</div></div></section>
<section class="section section--sage"><div class="container">{section_head('Порядок работы','От первого вопроса<br>до понятного плана')}<div class="process-grid"><div class="process-item"><h3>Расскажите о ситуации</h3><p>Город, тип объекта и что произошло. Название услуги знать необязательно.</p></div><div class="process-item"><h3>Согласуйте решение</h3><p>Специалист уточнит детали, предложит метод и объяснит, что входит в стоимость.</p></div><div class="process-item"><h3>Подготовьтесь к визиту</h3><p>Уточните время, подготовку помещения и правила после обработки.</p></div></div></div></section>
<section class="section"><div class="container"><div class="business-band"><div><span class="eyebrow">Для организаций</span><h2>Пока вы занимаетесь <span class="serif">своим делом.</span></h2><p>Санитарное обслуживание кафе, гостиниц, складов и производств. Разовые работы и пест-контроль по согласованному графику.</p><div class="actions">{link('/biznesu/','Решения для бизнеса','button button--lime')}</div></div>{image('case-3.webp','Иллюстрация: рабочие зоны кухни кафе')}</div></div></section>
<section class="section section--white"><div class="container price-preview"><div class="prose"><span class="eyebrow">Стоимость</span><h2>Понятный ориентир<br><span class="serif">до обращения.</span></h2><p>Стоимость дезинсекции стандартной квартиры. Для других услуг и объектов — отдельные тарифы.</p>{link('/ceny/','Посмотреть все цены','text-link')}</div><div><div class="price-lines">{prices}</div><p class="price-note">Итог зависит от задачи, площади и объёма работ. Согласуйте его с исполнителем заранее.</p></div></div></section>
<section class="section"><div class="container geography"><div><span class="eyebrow">География</span><h2>Ваш город.<br><span class="serif">Ваша задача.</span></h2><p class="lead">Подбираем специалистов по всей России.</p>{link('/goroda/','Найти свой город','text-link')}</div><div class="city-grid">{cities}</div></div></section>
<section class="section section--white"><div class="container faq-layout"><div><span class="eyebrow">Перед обращением</span><h2>Когда есть<br><span class="serif">вопросы.</span></h2><p class="lead">Коротко о том, что обычно важно знать перед обработкой.</p>{link('/faq/','Все вопросы','text-link')}</div>{faq(FAQ[:4])}</div></section>
<section class="section"><div class="container">{section_head('Журнал СанЭко','Разобраться <span class="serif">самостоятельно.</span>',link('/blog/','Все материалы','text-link'))}<div class="article-grid">{cards}</div></div></section>{cta()}'''

FILTER_CATS = {'Дезинсекция':'insects','Дератизация':'rodents','Дезинфекция':'disinfection','Обработка территорий':'territory','Фумигация':'fumigation','Спецуслуги':'special','Для бизнеса':'business'}
def catalog():
    data = CONTENT.get('/uslugi/', {}).get('catalog', {})
    items = [x for x in STRUCTURE if x.get('section') == 'Услуги' or 'B2B' in x.get('type','') or x.get('type')=='Отраслевая']
    cards = ''
    for x in items:
        group = x.get('subsection') or 'Для бизнеса'
        category = FILTER_CATS.get(group, 'business')
        cards += link(x['url'], f'<small>{h(group)}</small><h2>{h(x["name"])}</h2>{icon("chevron")}', 'catalog-item', f'data-service-card data-search="{h(x["name"]+" "+group)}" data-category="{category}"')
    filters = '<button type="button" class="filter" data-filter="all" aria-pressed="true">Все услуги</button>'
    filters += ''.join(f'<button type="button" class="filter" data-filter="{v}" aria-pressed="false">{h(k)}</button>' for k,v in FILTER_CATS.items())
    return page_hero('Для каждой задачи — своё решение',data.get('lead',''),'Каталог услуг')+f'<section class="section section--white"><div class="container" data-service-catalog><label class="search-field">{icon("search")}<span class="sr-only">Поиск услуги</span><input type="search" placeholder="Например, тараканы или плесень" data-service-search autocomplete="off"></label><div class="filters" aria-label="Направления">{filters}</div><p class="catalog-status">Найдено услуг: <span data-service-count>{len(items)}</span></p><div class="catalog-grid" data-service-list>{cards}</div><p class="empty-state" data-service-empty hidden>По вашему запросу ничего не нашлось. Попробуйте другое название или опишите задачу координатору.</p></div></section>'+cta(data.get('help_title',''),data.get('help_text',''))

def prices():
    groups = [
        ('Квартиры и дома','home',[k for k in PRICING['tables'] if k.startswith(('apt-','house-','nest-'))]),
        ('Для бизнеса','business',[k for k in PRICING['tables'] if k.startswith('biz-')]),
        ('Участки и территории','territory',[k for k in PRICING['tables'] if k.startswith('territory-')]),
        ('Специальные работы','special',[k for k in PRICING['tables'] if not k.startswith(('apt-','house-','nest-','biz-','territory-'))]),
    ]
    nav = ''.join(link('#'+ident,h(title)) for title,ident,keys in groups if keys)
    body = ''.join(f'<section class="prices-group" id="{ident}"><h2>{h(title)}</h2><div class="prices-grid">{"".join(price_table(k) for k in keys)}</div></section>' for title,ident,keys in groups if keys)
    return page_hero('Стоимость санитарных услуг','Сравните тарифы по услуге и типу объекта. Условия и состав работ указаны рядом с каждой таблицей.','Цены')+f'<section class="section section--white"><div class="container"><nav class="price-categories" aria-label="Разделы прайса">{nav}</nav>{body}</div></section>'+cta()

def city_directory():
    cards = ''.join(link(c['url'],h(c['name'])+f'<small>{h(c["region"])}</small>','',f'data-city-slug="{h(c["slug"])}" data-city-name="{h(c["name"])}"') for c in PREVIEW_CITIES)
    return page_hero('СанЭко в вашем городе','Начните с города, в котором находится объект. Затем выберите нужную услугу или расскажите о ситуации.','География')+f'<section class="section section--white"><div class="container" data-city-filter><label class="search-field">{icon("search")}<span class="sr-only">Найти город</span><input type="search" placeholder="Название города" data-city-search autocomplete="off"></label><p class="city-note">В этой версии представлены шесть городских страниц. Полная география действующего сервиса — по всей России.</p><p class="catalog-status">Городов в предпросмотре: <span data-city-count>{len(PREVIEW_CITIES)}</span></p><div class="city-directory" data-city-list>{cards}</div><p class="empty-state" data-city-empty hidden>В предпросмотре пока нет этого города. Можно открыть расчёт и указать свой населённый пункт.</p></div></section>'+cta('Не нашли свой город?','Укажите населённый пункт и задачу. Координатор уточнит возможность и условия выезда.')

def city(c):
    d = load('cities/'+c['slug']+'.json',{})
    title = d.get('seo',{}).get('h1','Санитарные услуги — '+c['name'])
    lead = d.get('hero',{}).get('lead','')
    trust = ''.join('<li>'+icon('check')+h(x)+'</li>' for x in d.get('hero',{}).get('trust',[]))
    contexts = d.get('local_context',[])
    context_html = ''.join('<p>'+h(t)+'</p>' for t in contexts)
    local_title = d.get('sections',{}).get('local',{}).get('title','Особенности объектов в городе')
    tasks = ''.join(f'<div><h3>{h(t.get("title",""))}</h3><p>{h(t.get("text",""))}</p></div>' for t in d.get('common_tasks',[]))
    return breadcrumb([('Города','/goroda/'),(c['name'],'')])+f'<section class="page-hero"><div class="container city-feature"><div><span class="eyebrow">{h(c["name"])} · {h(c["region"])}</span><h1>{h(title)}</h1><p class="lead">{h(lead)}</p><div class="actions">{button()}<button type="button" class="button button--secondary" data-open-dialog="city-dialog">Другой город</button></div><ul class="benefit-list">{trust}</ul></div><figure>{image("case-1.webp","Иллюстрация жилого помещения",eager=True)}<figcaption>Для квартир, домов и коммерческих объектов</figcaption></figure></div></section><section class="section section--white"><div class="container">{section_head('С чего начать','Что нужно решить?',link('/uslugi/','Все услуги','text-link'))}{services_list()}</div></section><section class="section"><div class="container editorial-split"><div><span class="eyebrow">Город и объекты</span><h2>{h(local_title)}</h2></div><div class="prose">{context_html}</div></div></section><section class="section section--white"><div class="container">{section_head('Тип объекта','У каждой задачи свои детали')}<div class="detail-list split">{tasks}</div></div></section><section class="section"><div class="container faq-layout"><div><span class="eyebrow">Перед обращением</span><h2>Вопросы об обслуживании</h2></div>{faq(d.get('faq',FAQ))}</div></section>'+cta(d.get('cta',{}).get('title',''),d.get('cta',{}).get('text',''))

def business():
    d = CONTENT['/biznesu/']
    industries = [x for x in STRUCTURE if x.get('type')=='Отраслевая']
    cards = ''.join(link(x['url'],icon('building')+'<h2><span>'+h(x['name'])+'</span>'+icon('chevron')+'</h2><p>Задачи, условия и организация работ</p>','industry-card') for x in industries)
    return page_hero('Санитарная защита для вашего бизнеса',d.get('lead',''),'Для организаций')+f'<section class="section section--white"><div class="container">{section_head('Учитываем специфику','Какой у вас объект?')}<div class="industry-grid">{cards}</div></div></section><section class="section"><div class="container business-band"><div><span class="eyebrow">Пест-контроль</span><h2>Работа по графику.<br><span class="serif">Внимание к деталям.</span></h2><p>Мониторинг, контрольные точки и меры по результатам осмотров. График, доступ к объекту и документы согласуются с исполнителем.</p><div class="actions">{link('/pest-kontrol/','Подробнее о пест-контроле','button button--lime')}</div></div>{image('case-4.webp','Иллюстрация: проходы между стеллажами на складе')}</div></section><section class="section section--white"><div class="container editorial-split"><div><span class="eyebrow">Одна точка входа</span><h2>Один объект<br>или <span class="serif">целая сеть.</span></h2></div><div class="prose"><p>Укажите адреса, назначение помещений, площади и график работы. Для каждого объекта уточняются условия доступа и объём обработки.</p><div class="related-links">{link('/abonentskoe-obsluzhivanie/','Абонентское обслуживание')}{link('/setevoj-biznes/','Сетевые объекты')}</div></div></div></section>'+cta('Обсудим вашу задачу','Укажите тип и количество объектов, города и задачу. Подберём формат санитарного обслуживания.')

def cases():
    d = CONTENT['/nashi-raboty/']
    cards = ''
    for item in d.get('cases',[]):
        figure = ''
        if item.get('image'):
            name = Path(item['image']).name
            figure = f'<figure>{image(name,item.get("alt","Иллюстрация типового объекта"))}<figcaption>{h(item.get("caption","Иллюстрация типовой ситуации"))}</figcaption></figure>'
        cards += f'<article class="case-card">{figure}<h2>{h(item.get("type",""))}</h2><p>{h(item.get("task",""))}</p><details><summary>Что проверяет специалист</summary><p>{h(item.get("limits",""))}</p><p>{h(item.get("format",""))}</p><p><strong>Что сообщить:</strong> {h(item.get("notes",""))}</p></details>{link(item.get("service_url","/uslugi/"),h(item.get("service_label","Подходящая услуга")),"text-link")}</article>'
    return page_hero(d.get('cases_title','Типовые ситуации'),d.get('cases_intro',''),'Практические примеры')+f'<section class="section section--white"><div class="container cases-grid">{cards}</div></section>'+cta()

def company():
    return page_hero('Помогаем найти решение. И специалиста.','СанЭко — сервис подбора и координации специалистов по санитарной обработке. Работаем с обращениями частных клиентов и организаций по России.','О СанЭко')+f'<section class="section section--white"><div class="container editorial-split"><div><h2>Понятный процесс<br>с первого <span class="serif">обращения.</span></h2>{image("case-5.webp","Иллюстрация: благоустроенная придомовая территория","feature-image")}</div><ul class="trust-list"><li><h3>Подбираем под вашу задачу</h3><p>Уточняем объект, город и признаки проблемы. Помогаем согласовать выезд специалиста.</p></li><li><h3>Обсуждаем условия заранее</h3><p>Метод, состав работ, стоимость и ограничения согласуются с исполнителем до обработки.</p></li><li><h3>Помогаем с дальнейшими шагами</h3><p>После работ важны памятка, наблюдение и связь с исполнителем. Условия гарантии и повторного выезда закрепляются в договоре.</p></li></ul></div></section><section class="section"><div class="container guide-grid">{link('/preparaty-i-oborudovanie/',icon('shield')+'<h2>Методы и оборудование</h2><p>Как выбираются средства под задачу</p>','guide-card')}{link('/garantiya/',icon('doc')+'<h2>После обработки</h2><p>Контроль результата и условия обращения</p>','guide-card')}{link('/kontakty/',icon('phone')+'<h2>Связаться с нами</h2><p>Телефон и форма расчёта</p>','guide-card')}</div></section>'+cta()

def contacts():
    return page_hero('Давайте разберёмся в вашей задаче.','Позвоните или оставьте заявку. Подскажем, какие сведения нужны для подбора специалиста.','Контакты')+f'<section class="section section--white"><div class="container contact-layout"><div><span class="eyebrow">Телефон для обращений по России</span><a class="contact-phone" href="tel:{h(SITE["phone_href"])}">{h(SITE["phone_display"])}</a><p class="lead">Для квартир, домов, участков и организаций.</p><div class="related-links">{link('/goroda/','Города обслуживания')}{link('/biznesu/','Для бизнеса')}</div></div><div class="contact-card"><h2>Что рассказать координатору</h2><ul class="check-list"><li>Город и тип объекта</li><li>Что заметили и где</li><li>Примерная площадь</li><li>Проводилась ли обработка раньше</li></ul>{button('Открыть расчёт','','button button--primary button--full')}</div></div></section>'+cta()

GUIDES = [('/podgotovka-k-obrabotke/','Подготовка к обработке','Что уточнить и подготовить до визита','doc'),('/posle-obrabotki/','После обработки','Когда вернуться и как организовать уборку','home'),('/bezopasnost/','Люди и животные','О чём предупредить специалиста заранее','shield')]
def instructions():
    cards = ''.join(link(r,icon(i)+'<h2>'+h(t)+'</h2><p>'+h(d)+'</p>','guide-card') for r,t,d,i in GUIDES)
    return page_hero('Понятно, что делать дальше.','Подготовка, ограничения и уход за помещением после работ. Собрали основные памятки в одном месте.','Инструкции')+f'<section class="section section--white"><div class="container guide-grid">{cards}</div></section><section class="section"><div class="container editorial-split"><div><span class="eyebrow">Как это работает</span><h2>Разобраться<br>в <span class="serif">методах.</span></h2></div><div class="prose"><p>Метод выбирают по задаче, объекту и ограничениям. «Туман» обозначает способ нанесения средства и сам по себе не определяет, подходит ли он в вашей ситуации.</p><div class="related-links">{link('/metody-obrabotki/','Обзор методов')}{link('/holodnyj-tuman/','Холодный туман')}{link('/goryachij-tuman/','Горячий туман')}{link('/barernaya-obrabotka/','Барьерная обработка')}</div></div></div></section><section class="section section--white"><div class="container">{section_head('Журнал СанЭко','Полезные материалы',link('/blog/','Все статьи','text-link'))}<div class="article-grid">{''.join(article_card(a) for a in ARTICLES[-3:])}</div></div></section>'+cta()

def blog(category=None):
    if category:
        title = category['name']; lead = category['description']
        arts = [a for a in ARTICLES if a['category']==category['slug']]
    else:
        title = 'Знать больше. Действовать увереннее.'; lead = 'О том, как распознать проблему, проверить причины и выбрать следующий шаг. Спокойно и по делу.'
        arts = ARTICLES
    nav = link('/blog/','Все материалы') + ''.join(link('/blog/'+c['slug']+'/',h(c['name'])) for c in CATS)
    cards = ''.join(article_card(a) for a in reversed(arts))
    return page_hero(title,lead,'Журнал СанЭко')+f'<section class="section section--white blog-index"><div class="container"><nav class="price-categories" aria-label="Темы журнала">{nav}</nav><div class="article-grid">{cards}</div></div></section>'+cta()

def status_page(success=False):
    if success:
        title='Так выглядит подтверждение'; text='Это демонстрационный экран. Заявка не отправлена, данные не сохранялись.'; mark=icon('check')
    else:
        title='Кажется, вы свернули не туда'; text='Такой страницы здесь нет. Вернитесь на главную или найдите нужную услугу.'; mark='404'
    return breadcrumb([(title,'')])+f'<div class="container"><section class="status-page"><div class="status-mark" aria-hidden="true">{mark}</div><h1>{title}</h1><p class="lead">{text}</p><div class="actions">{link("/","На главную","button button--primary")}{link("/uslugi/","Каталог услуг","button button--secondary")}</div></section></div>'

PAGE_KINDS = {}
def index_page():
    groups = {}
    for route,meta in sorted(PAGE_KINDS.items(),key=lambda x:x[1]['kind']):
        if route == '/all-pages/': continue
        groups.setdefault(meta['kind'],[]).append((route,meta['title']))
    content = ''.join('<section'+(' class="page-index-group--wide"' if len(pages)>12 else '')+'><h2>'+h(kind)+'</h2><div class="page-index-links">'+''.join(link(r,h(t)) for r,t in pages)+'</div></section>' for kind,pages in groups.items())
    return page_hero('Весь дизайн в одном месте','Откройте любой тип страницы. Это отдельная статическая версия: формы ничего не отправляют.','Карта предпросмотра')+f'<div class="container">{link("/preview/","Посмотреть телефон, планшет и компьютер","button button--primary")}</div><section class="section section--white"><div class="container page-index">{content}</div></section>'

def preview_page():
    options = ''.join(f'<option value="{h(url(route))}">{h(meta["kind"]+" · "+meta["title"])}</option>' for route,meta in PAGE_KINDS.items() if route not in ['/all-pages/','/preview/'])
    return page_hero('Один сайт. Разные экраны.','Выберите страницу и ширину экрана. Режим компьютера можно рассмотреть прямо с телефона.','Студия предпросмотра')+f'''<section class="section preview-workspace"><div class="container"><div class="preview-toolbar"><label class="field"><span>Страница</span><select data-preview-select aria-label="Страница для просмотра">{options}</select></label><div class="preview-sizes" role="group" aria-label="Ширина экрана"><button type="button" data-preview-size="390" aria-pressed="true">Телефон</button><button type="button" data-preview-size="768" aria-pressed="false">Планшет</button><button type="button" data-preview-size="1440" aria-pressed="false">Компьютер</button></div>{link('/','Открыть без рамки','text-link','data-preview-open target="_blank" rel="noopener"')}</div><p class="preview-dimensions" data-preview-label role="status">Телефон · 390 × 960 px</p><div class="preview-stage" data-preview-stage><div class="preview-frame-wrap" data-preview-wrap><iframe src="{h(url('/'))}" title="Дизайн СанЭко — выбранный экран" data-preview-frame width="390" height="960" loading="lazy"></iframe></div></div><p class="preview-caption">Внутри рамки можно прокручивать страницу, открывать меню и переходить по ссылкам. Для просмотра в натуральном размере нажмите «Открыть без рамки».</p><noscript><p>Для смены размера нужен JavaScript. {link('/all-pages/','Открыть список всех страниц')}.</p></noscript></div></section>'''

def layout(body,title,kind):
    parent_nav = {
        'Каталог услуг':'/uslugi/', 'Направление услуг':'/uslugi/', 'Услуга':'/uslugi/',
        'Бизнес':'/biznesu/', 'Отрасль бизнеса':'/biznesu/',
        'Журнал':'/blog/', 'Категория журнала':'/blog/', 'Статья':'/blog/',
        'Инструкции':'/instrukcii/', 'Руководство':'/instrukcii/',
        'География':'/goroda/', 'Город':'/goroda/',
    }.get(kind)
    def nav_link(route, label, cls='', attrs=''):
        extra = 'aria-current="true"' if route == parent_nav and route != CURRENT else ''
        return link(route, label, cls, ' '.join(x for x in [extra, attrs] if x))
    services_current = ' aria-current="true"' if parent_nav == '/uslugi/' else ''
    mobile_menu = '<button type="button" class="icon-button mobile-control mobile-menu" data-open-dialog="nav-dialog" aria-label="Открыть меню" title="Меню">' + icon('menu') + '</button>'
    mobile_services = nav_link('/uslugi/', icon('grid'), 'icon-button mobile-control mobile-services', 'aria-label="Услуги" title="Услуги"')
    mobile_journal = nav_link('/blog/', icon('book'), 'icon-button mobile-control mobile-journal', 'aria-label="Журнал" title="Журнал"')
    mobile_calc = '<button type="button" class="icon-button mobile-control mobile-calc" data-open-dialog="lead-dialog" aria-label="Рассчитать стоимость" title="Рассчитать стоимость">' + icon('calc') + '</button>'
    mega_groups = [
        ('Для дома',POPULAR[:3]),
        ('Для пространства',POPULAR[3:]),
        ('Для организаций',[('Пест-контроль','/pest-kontrol/','',''),('Абонентское обслуживание','/abonentskoe-obsluzhivanie/','',''),('Решения по отраслям','/biznesu/','','')]),
    ]
    mega = ''.join('<div class="mega-group"><strong>'+h(g)+'</strong>'+''.join(link(r,h(n)) for n,r,_,_ in items)+'</div>' for g,items in mega_groups)
    nav_items = [('/uslugi/','Услуги'),('/ceny/','Цены'),('/biznesu/','Для бизнеса'),('/blog/','Журнал'),('/instrukcii/','Инструкции'),('/o-kompanii/','О компании'),('/goroda/','Города'),('/kontakty/','Контакты')]
    nav_icons = ['grid','ruble','building','book','doc','shield','pin','phone']
    mobile_links = ''.join(nav_link(r,icon(symbol)+'<span>'+h(n)+'</span>'+icon('chevron')) for (r,n),symbol in zip(nav_items,nav_icons))
    city_links = ''.join(link(c['url'],h(c['name'])+'<small>'+h(c['region'])+'</small>','',f'data-city-slug="{h(c["slug"])}" data-city-name="{h(c["name"])}"') for c in PREVIEW_CITIES)
    page_city = next((c for c in PREVIEW_CITIES if CURRENT==c['url']), None)
    page_city_slug = page_city['slug'] if page_city else ''
    current_city = page_city['name'] if page_city else 'Ваш город'
    city_action_label = 'Ваш город. Выбрать город' if current_city == 'Ваш город' else 'Город: ' + current_city + '. Выбрать другой'
    form_city = current_city if current_city != 'Ваш город' else ''
    options = '<option value="">Нужна помощь с выбором</option>'+''.join(f'<option value="{h(n)}">{h(n)}</option>' for n in ['Клопы','Тараканы','Крысы и мыши','Клещи на участке','Плесень','Запахи','Дезинфекция','Для бизнеса'])
    # No form action, method=dialog, no field names for contact details, and disabled
    # submit until the JS prevention handler is active provide layered no-send behavior.
    phone_pattern = r'\+7 \([0-9]{3}\) [0-9]{3}-[0-9]{2}-[0-9]{2}'
    form=f'''<form class="demo-form" data-demo-form method="dialog"><div class="field"><label for="lead-service">Что требуется</label><select id="lead-service" name="service">{options}</select></div><div class="field-row"><div class="field"><label for="lead-city">Город</label><input id="lead-city" data-lead-city type="text" autocomplete="address-level2" enterkeyhint="next" value="{h(form_city)}" placeholder="Например, Казань" required></div><div class="field"><label for="lead-object">Тип объекта</label><select id="lead-object"><option>Квартира</option><option>Частный дом</option><option>Участок</option><option>Организация</option><option>Другое</option></select></div></div><div class="field"><label for="lead-description">Опишите ситуацию <span class="field-optional">(необязательно)</span></label><textarea id="lead-description" rows="4" placeholder="Что произошло и что уже сделали?"></textarea></div><div class="field"><label for="lead-phone">Телефон</label><input id="lead-phone" type="tel" inputmode="tel" autocomplete="tel" enterkeyhint="done" placeholder="+7 (___) ___-__-__" required pattern="{phone_pattern}" data-phone-input aria-describedby="lead-phone-hint"><small id="lead-phone-hint">В демонстрации можно использовать вымышленный номер.</small></div><button type="submit" class="button button--primary button--full" data-demo-submit disabled>Проверить форму</button><p class="form-status" role="status" aria-live="polite" data-form-status></p><noscript><p>Это предпросмотр. Отправка формы отключена.</p></noscript></form>'''
    footer_links = lambda paths: ''.join(link(r,h(n)) for r,n in paths)
    return f'''<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><title>{h(title)} — СанЭко · дизайн</title><meta name="description" content="Предпросмотр нового дизайна СанЭко. HTML, CSS и JavaScript. Демонстрационные формы без отправки."><meta name="robots" content="noindex, nofollow"><meta name="theme-color" content="#204d3d"><link rel="icon" type="image/svg+xml" href="{rel('/assets/favicon.svg')}"><link rel="stylesheet" href="{rel('/assets/app.css')}?v={ASSET_VERSIONS['app.css']}"><script src="{rel('/assets/app.js')}?v={ASSET_VERSIONS['app.js']}" defer></script></head>
<body data-page-type="{h(kind)}" data-page-city="{h(page_city_slug)}"><a class="skip-link" href="#main">Перейти к содержимому</a><div class="preview-strip">Предпросмотр СанЭко {link('/all-pages/','Все страницы')} {link('/preview/','Экраны')}</div>
<header class="site-header"><div class="container header-inner">{link('/',f'<img src="{rel("/assets/logo.svg")}" width="164" height="48" alt="СанЭко — главная">','brand')}<nav class="desktop-nav" aria-label="Основная навигация"><details class="mega" data-mega><summary{services_current}>Услуги {icon('down')}</summary><div class="mega-panel"><div class="container"><div class="mega-grid">{mega}</div><div class="mega-footer">{link('/uslugi/','Все услуги','text-link')}{link('/preparaty-i-oborudovanie/','Методы и оборудование','text-link')}</div></div></div></details>{nav_link('/ceny/','Цены')}{nav_link('/biznesu/','Для бизнеса')}{nav_link('/blog/','Журнал')}{nav_link('/o-kompanii/','О компании')}</nav><div class="header-right">{mobile_menu}<button type="button" class="city-trigger" data-open-dialog="city-dialog" aria-label="{h(city_action_label)}" title="{h(city_action_label)}">{icon('pin')} <span class="city-label">{h(current_city)}</span><span class="mobile-city-chevron">{icon("down")}</span></button>{mobile_services}{mobile_journal}{mobile_calc}<a href="tel:{h(SITE['phone_href'])}" class="icon-button header-call" aria-label="Позвонить в СанЭко">{icon('phone')}</a>{button('Рассчитать','','button button--primary button--small')}<button type="button" class="icon-button header-menu" data-open-dialog="nav-dialog" aria-label="Открыть меню">{icon('menu')}</button></div></div></header>
<noscript><div class="no-js-note">Формы в этой версии демонстрационные.<nav class="noscript-links">{footer_links(nav_items[:5])}</nav></div></noscript>
<main id="main" tabindex="-1">{body}</main>
<footer class="site-footer"><div class="container"><div class="footer-top"><div class="footer-brand">{link('/',f'<img src="{rel("/assets/logo-inverse.svg")}" width="164" height="48" alt="СанЭко">')}<p>Санитарный сервис для дома, территории и бизнеса. По всей России.</p></div><div class="footer-column"><strong>Услуги</strong><div>{footer_links([('/dezinsekciya/','Дезинсекция'),('/deratizaciya/','Дератизация'),('/dezinfekciya/','Дезинфекция'),('/obrabotka-territorij/','Территории'),('/ceny/','Цены')])}</div></div><div class="footer-column"><strong>Полезное</strong><div>{footer_links([('/blog/','Журнал'),('/instrukcii/','Инструкции'),('/faq/','Вопросы и ответы'),('/nashi-raboty/','Типовые ситуации'),('/garantiya/','Гарантия')])}</div></div><div class="footer-column"><strong>СанЭко</strong><div>{footer_links([('/o-kompanii/','О компании'),('/biznesu/','Для бизнеса'),('/goroda/','Города'),('/kontakty/','Контакты'),('/all-pages/','Карта дизайна')])}</div></div></div><div class="footer-bottom"><span>© 2026 СанЭко</span><p>{h(SITE['legal_notice'])} Предпросмотр: формы не отправляют данные.</p></div></div></footer>
<div class="bottom-nav" role="group" aria-label="Связаться с СанЭко"><a class="bottom-primary" href="tel:{h(SITE['phone_href'])}">{icon('phone')}<span>Позвонить</span></a><button type="button" data-open-dialog="lead-dialog" data-lead-intent="callback">{icon('callback')}<span>Заказать звонок</span></button></div>
<dialog id="nav-dialog" class="nav-dialog" aria-labelledby="nav-title"><div class="dialog-head">{link('/',icon('home'),'icon-button nav-home','aria-label="Главная" title="Главная"')}<h2 id="nav-title" tabindex="-1" data-dialog-initial-focus>Меню</h2><button type="button" class="icon-button" data-close-dialog aria-label="Закрыть меню">{icon('close')}</button></div><div class="dialog-content"><nav class="nav-links" aria-label="Разделы сайта">{mobile_links}</nav><div class="nav-secondary">{link('/nashi-raboty/','Типовые ситуации')}{link('/faq/','Частые вопросы')}</div><div class="nav-contact"><a href="tel:{h(SITE['phone_href'])}">{icon('phone')}{h(SITE['phone_display'])}</a>{button('Расчёт стоимости')}</div><div class="preview-tools"><span>Предпросмотр дизайна</span><nav aria-label="Инструменты предпросмотра">{link('/all-pages/','Все страницы')}{link('/preview/','Экраны')}</nav></div></div></dialog>
<dialog id="city-dialog" aria-labelledby="city-title"><div class="dialog-head"><h2 id="city-title" tabindex="-1" data-dialog-initial-focus>Выберите город</h2><button type="button" class="icon-button" data-close-dialog aria-label="Закрыть выбор города">{icon('close')}</button></div><div class="dialog-content"><p class="dialog-note">Выберите город или укажите свой в форме расчёта.</p><label class="search-field">{icon('search')}<span class="sr-only">Поиск города</span><input type="search" placeholder="Название города" data-city-search autocomplete="off"></label><div class="dialog-city-list" data-city-list>{city_links}</div><p class="empty-state" data-city-empty hidden>Этот город пока не представлен в макетах.</p><p class="dialog-count" role="status" aria-live="polite">Найдено: <span data-city-count>{len(PREVIEW_CITIES)}</span></p><div class="city-sheet-actions">{button('Указать другой город','','button button--primary button--full')}{link('/goroda/','Все города','text-link')}</div></div></dialog>
<dialog id="lead-dialog" aria-labelledby="lead-title"><div class="dialog-head"><h2 id="lead-title" tabindex="-1" data-dialog-initial-focus data-lead-title>Расчёт стоимости</h2><button type="button" class="icon-button" data-close-dialog aria-label="Закрыть форму">{icon('close')}</button></div><div class="dialog-content"><p class="dialog-note">Предпросмотр: заявка не отправляется, данные формы не сохраняются.</p>{form}</div></dialog></body></html>'''

def classify(route):
    if route=='/': return 'Главная'
    if route=='/uslugi/': return 'Каталог услуг'
    if route=='/ceny/': return 'Цены'
    if route=='/goroda/': return 'География'
    if route=='/biznesu/': return 'Бизнес'
    if route.startswith('/biznesu/'): return 'Отрасль бизнеса'
    if route=='/nashi-raboty/': return 'Типовые ситуации'
    if route=='/o-kompanii/': return 'О компании'
    if route=='/kontakty/': return 'Контакты'
    if route=='/faq/': return 'Вопросы и ответы'
    if route=='/instrukcii/': return 'Инструкции'
    if route in [r for r,_,_,_ in GUIDES] or route in ['/metody-obrabotki/','/holodnyj-tuman/','/goryachij-tuman/','/barernaya-obrabotka/']: return 'Руководство'
    if route in ['/garantiya/','/preparaty-i-oborudovanie/']: return 'Доверие и методы'
    meta = next((x for x in STRUCTURE if x['url']==route),{})
    if meta.get('type')=='Хаб': return 'Направление услуг'
    return 'Услуга'

def build():
    global CURRENT
    from content_templates import render_service, render_article, render_guide
    from related_articles import render_related_articles
    # docs is the Pages publish root. Preserve source evidence markdown outside it.
    OUT.mkdir(exist_ok=True)
    if (OUT / 'assets').exists(): shutil.rmtree(OUT / 'assets')
    shutil.copytree(ROOT / 'assets',OUT / 'assets')
    ctx={'h':h,'link':link,'icon':icon,'image':image,'image_url':image_url,'price_tables':price_tables,'cta':cta,'breadcrumb':breadcrumb,'faq':faq,'blog_categories':CAT_NAMES,'route_titles':TITLES}
    rendered = {}
    for x in STRUCTURE:
        CURRENT = route = x['url']; title=x['name']; kind=classify(route); data=CONTENT.get(route,{})
        if route=='/': body=home();title='Санитарный сервис для дома и бизнеса'
        elif route=='/uslugi/': body=catalog()
        elif route=='/ceny/': body=prices()
        elif route=='/goroda/': body=city_directory()
        elif route=='/biznesu/': body=business()
        elif route=='/o-kompanii/': body=company()
        elif route=='/kontakty/': body=contacts()
        elif route=='/nashi-raboty/': body=cases();title=data.get('cases_title',title)
        elif route=='/instrukcii/': body=instructions()
        elif route=='/faq/': body=page_hero('Ответы на частые вопросы','О выборе услуги, подготовке и порядке работ.','Помощь')+'<section class="section section--white"><div class="container"><div class="prose">'+faq(FAQ)+'</div></div></section>'+cta()
        elif kind=='Руководство':
            body=render_guide(data,data.get('heading',title),ctx)
        else: body=render_service(data,title,route,ctx)
        rendered[route]=(body,title,kind)
        PAGE_KINDS[route]={'title':title,'kind':kind,'source_template':'public/views/'+('page.php' if kind in ['Услуга','Направление услуг','Отрасль бизнеса','Доверие и методы'] else {'Главная':'home.php','Каталог услуг':'services.php','Цены':'prices.php','География':'cities.php','Бизнес':'business.php','О компании':'company.php','Контакты':'contacts.php','Типовые ситуации':'cases.php','Инструкции':'knowledge.php','Руководство':'guide.php','Вопросы и ответы':'faq.php'}[kind])}
    for c in PREVIEW_CITIES:
        CURRENT=c['url'];body=city(c);title=c['name'];kind='Город'
        rendered[CURRENT]=(body,title,kind);PAGE_KINDS[CURRENT]={'title':title,'kind':kind,'source_template':'public/views/city.php'}
    CURRENT='/blog/';rendered[CURRENT]=(blog(),'Журнал СанЭко','Журнал');PAGE_KINDS[CURRENT]={'title':'Журнал СанЭко','kind':'Журнал','source_template':'public/views/blog-index.php'}
    for c in CATS:
        CURRENT='/blog/'+c['slug']+'/'
        rendered[CURRENT]=(blog(c),c['name'],'Категория журнала');PAGE_KINDS[CURRENT]={'title':c['name'],'kind':'Категория журнала','source_template':'public/views/blog-category.php'}
    for a in ARTICLES:
        p=SRC/'blog/articles'/f'{a["slug"]}.json'
        if not p.exists(): continue
        CURRENT='/blog/'+a['slug']+'/'
        body=render_article(json.loads(p.read_text()),ctx)
        body+=render_related_articles(a,ARTICLES,SRC/'blog/articles',ROOT/'assets/blog',ctx)
        rendered[CURRENT]=(body,a['title'],'Статья');PAGE_KINDS[CURRENT]={'title':a['title'],'kind':'Статья','source_template':'public/views/blog-article.php'}
    for path,succ in [('/spasibo/',True),('/404/',False)]:
        CURRENT=path;title='Демонстрация подтверждения' if succ else 'Страница не найдена'
        rendered[path]=(status_page(succ),title,'Служебная');PAGE_KINDS[path]={'title':title,'kind':'Служебная','source_template':'public/views/thank-you.php' if succ else 'public/views/404.php'}
    CURRENT='/all-pages/';rendered[CURRENT]=(index_page(),'Карта предпросмотра','Карта макетов');PAGE_KINDS[CURRENT]={'title':'Все страницы дизайна','kind':'Карта макетов','source_template':None}
    CURRENT='/preview/';rendered[CURRENT]=(preview_page(),'Просмотр на разных экранах','Инструмент просмотра');PAGE_KINDS[CURRENT]={'title':'Телефон, планшет, компьютер','kind':'Инструмент просмотра','source_template':None}
    for path,(body,title,kind) in rendered.items():
        CURRENT=path; dest=OUT/path.strip('/')/'index.html';dest.parent.mkdir(parents=True,exist_ok=True);dest.write_text(layout(body,title,kind),encoding='utf-8')
    # A GitHub Pages error page must use the repository prefix at unknown depths.
    # The version under /404/ remains the full navigable design specimen.
    err='<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Страница не найдена — СанЭко</title></head><body><main><h1>Страница не найдена</h1><p>Откройте главную страницу предпросмотра.</p><a id="home" href="./">На главную</a></main><script>const p=location.pathname.split("/").filter(Boolean);if(location.hostname.endsWith("github.io"))document.getElementById("home").href="/"+(p[0]?p[0]+"/":"");</script></body></html>'
    (OUT/'404.html').write_text(err,encoding='utf-8')
    (OUT/'.nojekyll').write_text('')
    (OUT/'robots.txt').write_text('User-agent: *\nDisallow: /\n',encoding='utf-8')
    (ROOT/'source/page-manifest.json').write_text(json.dumps(PAGE_KINDS,ensure_ascii=False,indent=2),encoding='utf-8')
    print(json.dumps({'pages':len(rendered),'types':len(set(x['kind'] for x in PAGE_KINDS.values())),'output':str(OUT)},ensure_ascii=False))

if __name__=='__main__':
    build()
