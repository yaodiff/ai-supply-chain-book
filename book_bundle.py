"""从分章和附录生成合订稿。只读取调用者已选入的文件。"""
import posixpath
import re
from urllib.parse import unquote, urlsplit

BUNDLE = '动手学AI供应链.md'
DIRS = 'demand shelf orders ledger fresh fresh network network network cars cars quotes guard match assort assort bakery bakery buffer freight freight hub reserve reserve capital appraisal appraisal portfolio capital assistantcase assistantcase migration arrival arrival'.split()
CHAPTERS = {f'{d}/{i:02}.md': f'ch{i:02}' for i, d in enumerate(DIRS, 1)}
# 网页单列书根说明，合订稿把这页用作扉页。
READING = {
    'chain90/README.md': 'chain90',
    'lot180/README.md': 'lot180',
    'workbook/README.md': 'practice',
    'SOURCES.md': 'sources',
    'CONTRIBUTING.md': 'contribute',
    'README.md': 'start',
    'quotes/forms/12-盲填约定.md': 'quote-terms',
}
APPENDIX = {name: key for name, key in READING.items() if name != 'README.md'}
ANCHORS = {**CHAPTERS, **APPENDIX, BUNDLE: 'home', 'README.md': 'home'}
ANCHOR = '<a id="{}"></a>\n\n'


def rooted(base, name):
    dest = posixpath.normpath(posixpath.join(posixpath.dirname(base), unquote(name)))
    if dest == '..' or dest.startswith(('/', '../')):
        raise ValueError((base, name))
    return dest


def section(src, files):
    def link(m):
        raw = m.group(1)
        u = urlsplit(raw)
        if u.scheme or not u.path:
            return m.group(0)
        dest = rooted(src, u.path)
        if dest in ANCHORS and not u.fragment:
            dest = '#' + ANCHORS[dest]
        elif u.fragment:
            dest += '#' + u.fragment
        return '](' + dest + ')'

    lines = []
    fence = ''
    for row in files[src].decode('utf-8').splitlines():
        if fence:
            if row.strip() == fence:
                fence = ''
        elif m := re.match(r'^\s*(' + chr(96) + r'{3,}|~{3,})', row):
            fence = m[1]
        else:
            if src != 'README.md' and re.match(r'^#{1,5} ', row):
                row = '#' + row
            if src == 'README.md' and row.startswith('## 三十四个经营决定'):
                lines.append(ANCHOR.format('contents').rstrip() + '\n')
            if src == 'README.md' and '[全书合订 Markdown]' in row:
                row = '[经营练习簿说明](#practice) · [数据、核算与复现说明](#sources) · [怎样补充一个案例](#contribute)'
            row = re.sub(r'\]\(([^)\s]+)\)', link, row)
        lines.append(row)
    if fence:
        raise ValueError('代码块缺少结束符 ' + src)
    return '\n'.join(lines).strip()


def combine(files):
    lead = section('README.md', files)
    title, intro = lead.split('\n', 1)
    nav = (f'**中文合订本 · {len(CHAPTERS)} 章**　[跳到目录](#contents)　[练习簿用法](#practice)　[数据出处](#sources)\n\n'
           '[十店 90 天](#chain90)　[车场 180 天](#lot180)　只读本文可按题面手算。'
           '想改公式或运行代码，请解压完整资料，保留原有文件夹。')
    parts = [title + '\n\n' + ANCHOR.format('home') + nav + '\n\n' + intro.strip()]
    items = list(CHAPTERS) + list(APPENDIX)
    for i, name in enumerate(items):
        footer = ['[返回目录](#contents)']
        if i:
            footer.insert(0, '[上一节](#' + ANCHORS[items[i-1]] + ')')
        if i+1 < len(items):
            footer.append('[下一节](#' + ANCHORS[items[i+1]] + ')')
        parts.append(ANCHOR.format(ANCHORS[name]) + section(name, files) + '\n\n' + '　·　'.join(footer))
    return '\n\n---\n\n'.join(parts) + '\n'
