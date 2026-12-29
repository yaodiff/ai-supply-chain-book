"""由 en/book 的英文稿生成静态选读页。只读本地文件，不联网。"""
import posixpath
import re
from html import escape
from urllib.parse import quote, unquote, urlsplit
from build import KIT, ROOT, render_lesson, source
from share import tags

BOOK = 'Hands-On AI for Supply Chains'
# 章号、目录里的一句话
CHAPTERS = [
    ('01', 'Two stores sold the same amount. One of them had been empty for 12 hours.'),
    ('03', '24 bottles on hand, two days until delivery. How many cases today?'),
    ('04', 'The cash box is ¥1,456 fuller than on day 1. How much of that is profit?'),
    ('14', 'New forecast, new ordering rule, ¥38 less a month. Which one is to blame?'),
    ('26', 'An ad says the same car sells for ¥120,000. What did the buyer actually pay?'),
    ('30', 'One reviewer, five papers, an assistant that marks them up. Is it worth paying for?'),
]
CSS = '''
body{margin:0;background:var(--desk);color:var(--ink);font:18px/1.7 Georgia,"Iowan Old Style","Times New Roman",serif}
.top{display:flex;flex-wrap:wrap;gap:4px 20px;align-items:center;padding:8px 24px;background:var(--surface);border-bottom:1px solid var(--line-strong);font:500 15px/1.4 system-ui,sans-serif}
.top a,.next a{display:inline-flex;align-items:center;min-height:44px}.top a:first-child{margin-right:auto;font-weight:700}
main{box-sizing:border-box;max-width:800px;margin:0 auto;padding:36px 40px 72px;background:var(--surface);overflow-wrap:break-word}
a{color:var(--teal-ink);text-underline-offset:.19em}a:focus-visible,summary:focus-visible,.tab-wrap:focus-visible{outline:2px solid var(--teal-ink);outline-offset:2px}
h1{margin:0 0 24px;padding-bottom:18px;border-bottom:2px solid var(--ink);font-size:40px;line-height:1.2;text-wrap:balance}
h2{margin:1.9em 0 .6em;font-size:1.45em;line-height:1.3;text-wrap:balance}h2::before{content:"";display:block;width:34px;height:4px;margin-bottom:12px;background:var(--teal)}h3{margin:1.5em 0 .5em;font-size:1.12em;line-height:1.4}
p,ul,ol,pre,blockquote{margin:0 0 1em}ul{padding-inline-start:1.4em;list-style:disc}ol{padding-inline-start:1.6em;list-style:decimal}li{margin:.35em 0}
blockquote{padding:14px 22px;border-top:2px solid var(--teal);background:var(--surface-inset)}blockquote p:last-child{margin:0}
details{margin:1.2em 0;border-block:1px solid var(--line-strong)}summary{padding:.75em 0;color:var(--teal-ink);font:600 16px/1.5 system-ui,sans-serif;cursor:pointer}
code{padding:2px 4px;background:var(--surface-alt);font:.86em/1.6 var(--font-mono);overflow-wrap:anywhere}pre{overflow:auto;padding:14px 18px;background:var(--surface-alt)}pre code{padding:0;overflow-wrap:normal}
.tab-wrap{overflow-x:auto;margin:1em 0}table{min-width:100%;border-collapse:collapse;font:15px/1.5 system-ui,sans-serif;overflow-wrap:normal}th,td{padding:8px 12px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}th{border-bottom:1.5px solid var(--ink)}
.play{display:inline-block;padding:12px 20px;background:var(--teal-ink);color:var(--ink-inv);font:600 17px/1.4 system-ui,sans-serif;text-decoration:none}
.list{padding:0;list-style:none}.list li{margin:0;border-bottom:1px solid var(--line)}.list a{display:grid;grid-template-columns:2.4em 1fr;padding:14px 0;text-decoration:none}.list b{color:var(--teal-ink);font-size:21px}.list strong{color:var(--ink);font-size:19px;line-height:1.4}.list span{grid-column:2;color:var(--ink-2);font-size:16px}
.next{display:flex;flex-wrap:wrap;justify-content:space-between;gap:4px 20px;margin-top:40px;padding-top:12px;border-top:1px solid var(--line-strong);font:500 16px/1.4 system-ui,sans-serif}.note{color:var(--ink-2);font-size:16px}
@media(max-width:650px){body{font-size:17px}main{padding:22px 18px 48px}.top{gap:4px 14px;padding:4px 18px;font-size:14px}@media(max-width:389px){.top{gap:4px 10px;padding:4px 12px;font-size:12.5px}}h1{font-size:29px}th,td{padding:7px 6px}table{font-size:13px}}
'''

def page(title, body, home, text, path):
    return f'''<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{escape(title)}</title>
{tags(title, text, path, 'en')}
<script>if(matchMedia('(prefers-color-scheme:dark)').matches)document.documentElement.dataset.theme='dark'</script>
<style>{source('shell/tokens.css')}{CSS}</style>
</head>
<body>
<nav class="top" aria-label="Site"><a href="{home}">{BOOK}</a><a href="try.html">Play</a><a href="../index.html" lang="zh-CN">中文</a></nav>
<main>
{body}
</main>
</body>
</html>
'''

def bare(title):
    return re.sub(r'^(Chapter )?\d+[ .:·—-]*', '', title)

def chapter(no):
    name = f'en/book/{no}.md'
    doc = render_lesson((ROOT/name).read_text(encoding='utf-8'), name)
    title = doc.find('h1').get_text().strip()
    for a in doc.select('a[href]'):
        u = urlsplit(a['href'])
        if u.scheme:
            continue
        path = posixpath.normpath(posixpath.join('en/book', unquote(u.path)))
        if not (ROOT/path).is_file():
            raise ValueError(f'{name} 的链接不存在：{a["href"]}')
        if m := re.fullmatch(r'en/book/(\d\d)\.md', path):
            a['href'] = m[1]+'.html'
            continue
        a['href'] = posixpath.relpath(path, 'en') + ('#'+u.fragment if u.fragment else '')
        if not path.endswith('.html'):
            a['download'] = ''
    for table in doc.select('table'):
        table.wrap(doc.new_tag('div', attrs={'class':'tab-wrap', 'tabindex':'0', 'role':'region', 'aria-label':'Table'}))
    return title, doc

def build():
    made = {no: chapter(no) for no, _ in CHAPTERS}
    order = list(made)
    for i, (no, (title, doc)) in enumerate(made.items()):
        turn = f'<a href="{order[i-1]}.html">← Chapter {int(order[i-1])}</a>' if i else '<a href="index.html">← Contents</a>'
        turn += f'<a href="{order[i+1]}.html">Chapter {int(order[i+1])} →</a>' if i+1 < len(order) else '<a href="index.html">Back to contents</a>'
        (ROOT/'en'/f'{no}.html').write_text(page(f'{title} · {BOOK}', f'{doc}\n<p class="note">Forms, ledgers and programs for every chapter: <a href="../downloads/{quote(KIT)}" download>download the lab pack</a> (0.9 MB). File contents are in Chinese.</p>\n<nav class="next" aria-label="Chapters">{turn}</nav>', 'index.html', dict(CHAPTERS)[no], f'en/{no}.html'), encoding='utf-8')
    items = ''.join(f'<li><a href="{no}.html"><b>{no}</b><strong>{escape(bare(made[no][0]))}</strong><span>{escape(line)}</span></a></li>' for no, line in CHAPTERS)
    body = f'''<h1>{BOOK}</h1>
<p>You run a small shop. There are 24 bottles of yogurt on the shelf, and anything you order today arrives the morning after tomorrow. How many cases do you order?</p>
<p><a class="play" href="try.html">Place your first order</a></p>
<p>This book teaches supply-chain decisions one small bill at a time. You decide first, then check the books, then see whether an AI model would have done better. Often it doesn’t.</p>
<h2>Six chapters in English</h2>
<ul class="list">{items}</ul>
<p class="note">The full book has 34 chapters, three business games and hands-on labs. Those are <a href="../index.html">in Chinese</a> for now. The shops, cars and orders are made up for teaching, except the public sales data credited in Chapter 1. Nothing here is a claim about real profits.</p>
<p class="note">Original work is under the <a href="../LICENSE">MIT license</a>. The FreshRetailNet-50K data and what is derived from it stay under CC BY 4.0. <a href="https://github.com/yaodiff/ai-supply-chain-book">Source on GitHub</a></p>'''
    (ROOT/'en'/'index.html').write_text(page(BOOK, body, 'index.html', 'Decide first, then check the books and see whether an AI model would have done better. Six chapters and a playable first order in English.', 'en/'), encoding='utf-8')
    print('已生成英文首页和', len(made), '章')

if __name__ == '__main__':
    build()
