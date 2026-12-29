"""生成中文轻量阅读版：每章一页，只有正文，慢网络也能很快打开。内容取自互动版同一份书稿。"""
import re
from html import escape
from urllib.parse import quote
from bs4 import BeautifulSoup
from build import ROOT, embedded_book, source
from build_en import CSS
from share import tags

BOOK = '动手学 AI 供应链'
LABS = {1, 3, 4, 11, 14, 16, 17, 26, 27, 30, 32, 33, 34}
ZH = '''
body{font-family:var(--serif);line-height:1.9}h1{line-height:1.3}
.command-flag{display:inline-block;max-width:100%}.lab{padding:12px 16px;background:var(--surface-inset);border-left:3px solid var(--teal);font:500 16px/1.7 var(--font-sans)}
.list b{font-size:19px}.list strong{font-weight:400}.list li a{padding:11px 0}
'''

def page(title, body, text, path):
    return f'''<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{escape(title)}</title>
{tags(title, text, path)}
<script>if(matchMedia('(prefers-color-scheme:dark)').matches)document.documentElement.dataset.theme='dark'</script>
<style>{source('shell/tokens.css')}{CSS}{ZH}</style>
</head>
<body>
<nav class="top" aria-label="全站"><a href="index.html">{BOOK}</a><a href="../try.html">试玩</a><a href="../index.html">互动版</a></nav>
<main>
{body}
</main>
</body>
</html>
'''

def file_link(name):
    return ('../downloads/' if name.endswith('.zip') else '../book/') + quote(name)

def lesson(html, key):
    doc = BeautifulSoup(html, 'html.parser')
    for a in doc.select('a[data-go]'):
        a['href'] = a['data-go'] + '.html'
        del a['data-go']
    for a in doc.select('a[data-file]'):
        name = a['data-file']
        path = ROOT / ('downloads' if name.endswith('.zip') else 'book') / name
        if not path.is_file():
            raise ValueError(f'{key} 的附件不存在：{name}')
        a['href'], a['download'] = file_link(name), ''
        del a['data-file']
    for wrap in doc.select('.tab-wrap'):
        wrap['role'], wrap['aria-label'] = 'region', '表格'
    if doc.select('[data-go],[data-file],a[href="#"]'):
        raise ValueError(f'{key} 还有没换好的链接')
    head = doc.find('h1')
    title = head.get_text().strip()
    if (m := re.fullmatch(r'ch(\d\d)', key)) and int(m[1]) in LABS:
        note = BeautifulSoup(f'<p class="lab">这一章有能动手操作的练习，正文里说“在网页上”点的，也都在<a href="../index.html#{key}">互动版的这一章</a>。这一页只有文字，打开更快。</p>', 'html.parser')
        head.insert_after(note)
    return title, doc

def opening(doc):
    """预览文字取正文开头几段，跳过练习提示。"""
    text = ' '.join(p.get_text().strip() for p in doc.find_all('p', recursive=False)[:4] if 'lab' not in p.get('class', []))
    return re.sub(r'\s+', ' ', text)[:110]

def build():
    pages = embedded_book()['pages']
    toc = BeautifulSoup(pages.pop('toc'), 'html.parser')
    out = ROOT / 'read'
    out.mkdir(exist_ok=True)
    made = {key: lesson(html, key) for key, html in pages.items()}
    order = list(made)
    for i, (key, (title, doc)) in enumerate(made.items()):
        turn = f'<a href="{order[i-1]}.html">← 上一篇</a>' if i else ''
        turn += '<a href="index.html">目录</a>'
        turn += f'<a href="{order[i+1]}.html">下一篇 →</a>' if i+1 < len(order) else ''
        (out/f'{key}.html').write_text(page(f'{title} · {BOOK}', f'{doc}\n<nav class="next" aria-label="翻页">{turn}</nav>', opening(doc), f'read/{key}.html'), encoding='utf-8')
    parts = []
    for part in toc.select('section.part'):
        items = ''.join(f'<li><a href="{b["data-go"]}.html"><b>{b.span.get_text().replace("附 ","附")}</b><strong>{escape(b.get_text()[len(b.span.get_text()):])}</strong></a></li>' for b in part.select('button[data-go]'))
        parts.append(f'<h2>{" ".join(s.get_text() for s in part.select("h2 small, h2 span"))}</h2>\n<ul class="list">{items}</ul>')
    body = f'''<h1>{BOOK}</h1>
<p>先当店长签一张补货单，再学 AI 供应链。每章从一件小事算起，先自己写个数，再打开答案。</p>
<p><a class="play" href="../try.html">先玩一局：今天订几箱？</a></p>
<p class="note">这是<strong>文字版</strong>，每章一页，打开快。想在网页上填单、玩 30 天酸奶店和 180 天车场，请到<a href="../index.html">互动版</a>（第一次打开约 0.7 MB）。第一次来，可以<a href="start.html">先看从哪读起</a>。</p>
{chr(10).join(parts)}'''
    (out/'index.html').write_text(page(BOOK, body, '34 道经营题，每章从一件小事算起。先自己写个数，再打开答案。', 'read/'), encoding='utf-8')
    print('已生成文字版目录和', len(made), '篇')

if __name__ == '__main__':
    build()
