"""Regression: a backend that never answers must not leave the sign-in page blank.
Run: py -3.14 tools/test-backend-hang.py   (headless Firefox, serves the repo itself)
Every supabase.co request is black-holed; the offline panel has to appear within ~20 s.
"""
import functools, http.server, pathlib, threading, sys
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[1]
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass
handler = functools.partial(Quiet, directory=str(ROOT))
server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), handler)
threading.Thread(target=server.serve_forever, daemon=True).start()
base = f'http://127.0.0.1:{server.server_port}/'

ok = False
with sync_playwright() as p:
    browser = p.firefox.launch(headless=True)
    try:
        ctx = browser.new_context()
        ctx.route('**/*supabase.co/**', lambda route, req: None)  # never answers
        page = ctx.new_page()
        page.goto(base + 'login.html')
        page.locator('#offline').wait_for(state='visible', timeout=25000)
        ok = True
    finally:
        browser.close()
        server.shutdown()
print('PASS: offline panel shown when the backend hangs' if ok else 'FAIL')
sys.exit(0 if ok else 1)
