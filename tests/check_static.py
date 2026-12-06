#!/usr/bin/env python3
"""Deterministic release gate for the design-only static export."""
import json
import re
from collections import Counter
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote, urlsplit

ROOT=Path(__file__).resolve().parents[1]
PUBLIC=ROOT/'docs'

class Page(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.ids=[];self.refs=[];self.h1=0;self.forms=[];self.images=[];self.headings=[];self.noindex=False;self.lang='';self.scripts=[]
    def handle_starttag(self,tag,attrs):
        a=dict(attrs)
        if a.get('id'):self.ids.append(a['id'])
        if tag=='h1':self.h1+=1
        if tag=='html':self.lang=a.get('lang','')
        if tag=='form':self.forms.append(a)
        if tag=='img':self.images.append(a)
        if tag=='script':self.scripts.append(a)
        if tag=='meta' and a.get('name')=='robots' and 'noindex' in a.get('content',''):self.noindex=True
        for key in ['href','src','srcset']:
            if a.get(key):
                for ref in a[key].split(',') if key=='srcset' else [a[key]]:
                    self.refs.append(ref.strip().split()[0])

def main():
    files=list(PUBLIC.rglob('*.html'));pages={};errors=[];external=set();checked_links=0
    for f in files:
        s=f.read_text();p=Page();p.feed(s);pages[f.resolve()]=p
        if p.h1!=1:errors.append(f'{f.relative_to(PUBLIC)}: H1={p.h1}')
        if p.lang!='ru':errors.append(f'{f.name}: missing ru language')
        if not p.noindex:errors.append(f'{f.name}: missing noindex')
        duplicates=[i for i,n in Counter(p.ids).items() if n>1]
        if duplicates:errors.append(f'{f.relative_to(PUBLIC)}: duplicate ids {duplicates}')
        if '<?php' in s or '/api/lead' in s or 'mc.yandex' in s or 'googletagmanager' in s:errors.append(f'{f.name}: backend/analytics leak')
        for form in p.forms:
            if form.get('method')!='dialog' or form.get('action') or 'data-demo-form' not in form:errors.append(f'{f.name}: unsafe form')
        for im in p.images:
            if 'alt' not in im or not im.get('width') or not im.get('height'):errors.append(f'{f.name}: image missing alt/dimensions')
            if im.get('src','').startswith('http'):errors.append(f'{f.name}: external image')
    for f,p in pages.items():
        for ref in p.refs:
            u=urlsplit(ref)
            if u.scheme or u.netloc:
                if u.scheme in ['http','https']:external.add(ref)
                continue
            if not u.path:
                target=f
            else:
                target=(f.parent/unquote(u.path)).resolve()
                if target.is_dir():target=target/'index.html'
            if not target.is_file():errors.append(f'{f.relative_to(PUBLIC)}: missing {ref}');continue
            checked_links+=1
            if u.fragment and target in pages and unquote(u.fragment) not in pages[target].ids:
                errors.append(f'{f.relative_to(PUBLIC)}: missing anchor {ref}')
    for pattern in ['*.php','*.sqlite','*.env','*.pem','*.key']:
        if list(PUBLIC.rglob(pattern)):errors.append('forbidden public files: '+pattern)
    js=(ROOT/'assets/app.js').read_text()
    if re.search(r'\b(fetch|XMLHttpRequest|sendBeacon|localStorage)\s*[.(]|document\.cookie',js):
        errors.append('network, cookies or persistent storage API in demo JS')
    # The only authorized persistence is a selected city slug for this tab.
    # Keep form/contact data outside storage, even as the preview gains state.
    city_match = re.search(r'  function initializeCityPreference\(onChange\) \{[\s\S]*?\n  \}\n\n(?=  function initialize\(\))', js)
    city_js = city_match.group() if city_match else ''
    other_js = js.replace(city_js, '', 1) if city_js else js
    if re.search(r'\bsessionStorage\b', other_js):
        errors.append('sessionStorage outside the explicit city preference component')
    if city_js:
        allowed = {('getItem', 'key'), ('removeItem', 'key'), ('setItem', 'key, city.slug')}
        calls = re.findall(r'\bsessionStorage\.(\w+)\(([^)]*)\)', city_js)
        if 'const key = "saneko.preview.city.v1";' not in city_js or any(call not in allowed for call in calls):
            errors.append('city persistence must use only the namespaced key and a city slug')
    manifest=json.loads((ROOT/'source/page-manifest.json').read_text())
    result={'status':'FAIL' if errors else 'PASS','html_files':len(files),'design_pages':len(manifest),'page_types':len(set(x['kind'] for x in manifest.values())),'checked_local_references':checked_links,'external_links':len(external),'errors':errors[:80]}
    print(json.dumps(result,ensure_ascii=False,indent=2))
    (ROOT/'tests/static-result.json').write_text(json.dumps(result,ensure_ascii=False,indent=2))
    raise SystemExit(bool(errors))

if __name__=='__main__':main()
