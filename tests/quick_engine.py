#!/usr/bin/env python3
"""Quick engine check: inject content/jopani.js into test pages and print findings."""
import http.server, threading, functools, json, sys, os, pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent
LOCAL_LIBS = ROOT / '.browser-libs'
if LOCAL_LIBS.exists():
    paths = [str(ROOT/'.browser-libs-extra/usr/lib/x86_64-linux-gnu'), str(ROOT/'.browser-libs-extra/lib/x86_64-linux-gnu'), str(LOCAL_LIBS / 'usr/lib/x86_64-linux-gnu'), str(LOCAL_LIBS / 'lib/x86_64-linux-gnu')]
    os.environ['LD_LIBRARY_PATH'] = ':'.join(paths + ([os.environ.get('LD_LIBRARY_PATH', '')] if os.environ.get('LD_LIBRARY_PATH') else []))
from playwright.sync_api import sync_playwright

DIR = str(ROOT / 'tests')
Handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=DIR)
class Q(http.server.ThreadingHTTPServer):
    allow_reuse_address = True
    def log_message(self, *a): pass
httpd = Q(('127.0.0.1', 0), Handler)
port = httpd.server_address[1]
threading.Thread(target=httpd.serve_forever, daemon=True).start()

engine = (ROOT / 'content' / 'jopani.js').read_text(encoding='utf-8')
names = sys.argv[1:] or ['bad-korean-page.html', 'good-korean-page.html']
with sync_playwright() as p:
    b = p.chromium.launch(headless=True)
    ctx = b.new_context(viewport={'width': 1280, 'height': 900})
    for name in names:
        page = ctx.new_page()
        page.on('console', lambda m: print('  [console]', m.type, m.text))
        page.on('pageerror', lambda e: print('  [pageerror]', e))
        page.goto(f'http://127.0.0.1:{port}/{name}', wait_until='load')
        page.add_script_tag(content=engine)
        rep = page.evaluate("() => window.__jopani.scan()")
        print('=====', name, 'score', rep['score'], rep['grade'], rep['counts'], 'elapsed', rep['elapsedMs'])
        print('perRule:', {k: v['total'] for k, v in rep['perRule'].items()})
        for f in rep['findings']:
            print(f"  [{f['rule']}/{f['severity']}] {f['title']} :: {f['message']} | sel={f['selector']} | fix={f['fix']}")
        page.close()
    b.close()
httpd.shutdown()
