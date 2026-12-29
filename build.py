"""由本地书稿和三个独立引擎重建离线阅读与经营挑战。"""
import base64
import csv
import hashlib
import io
import json
import math
import posixpath
import re
from html import escape
from pathlib import Path
from urllib.parse import urlsplit, unquote
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo
from bs4 import BeautifulSoup
from markdown_it import MarkdownIt
from book_bundle import BUNDLE, CHAPTERS, READING, combine

ROOT = Path(__file__).resolve().parent
SRC, BOOK = ROOT / 'src', ROOT / 'book'
md = MarkdownIt('commonmark', {'html':False}).enable('table')

def render_lesson(text, name):
    """仅解析教材约定的答案折叠块。正文继续禁用原始 HTML。"""
    doc = BeautifulSoup(md.render(text), 'html.parser')
    current = None
    for node in list(doc.contents):
        raw = node.string if node.name == 'p' and not node.find(True) else None
        start = re.fullmatch(r'<details>\s*<summary>([^<>\n]+)</summary>', raw or '')
        if start:
            if current is not None:
                raise ValueError(f'{name} 不能嵌套答案')
            current = doc.new_tag('details')
            label = doc.new_tag('summary')
            label.string = start[1]
            current.append(label)
            node.replace_with(current)
        elif raw == '</details>':
            if current is None:
                raise ValueError(f'{name} 多出一个折叠结尾')
            node.extract()
            current = None
        elif current is not None:
            current.append(node.extract())
    if current is not None:
        raise ValueError(f'{name} 缺少折叠结尾')
    return doc

KIT = '动手学AI供应链-随书实验.zip'
MODEL_KIT = '四模型实验包.zip'


def read_book():
    """先读清单中的分章。网页、合订稿和可下载的附件共用这些内容。"""
    names = json.loads(source('reader/bookfiles.json'))
    if not isinstance(names, list) or not all(isinstance(n, str) for n in names):
        raise ValueError('资料清单必须逐项列出文件名')
    if len(names) != len({n.casefold() for n in names}):
        raise ValueError('资料清单中的文件名重复')
    required = {*CHAPTERS, *READING, BUNDLE, 'demo.py', 'common.py',
                'match/swap.py', 'match/demand.json', 'orders/policies.py', 'ledger/engine.py'}
    if missing := required.difference(names):
        raise ValueError('随书清单缺少 ' + '、'.join(sorted(missing)))
    files = {}
    for name in names:
        parts = name.split('/')
        if (any(not p or p.startswith('.') or p == '__pycache__' for p in parts)
                or any(c in name for c in ('\\', ':', '\x00'))
                or Path(name).suffix not in {'.py', '.ipynb', '.md', '.csv', '.txt', '.json', '.xlsx', '.sql'}):
            raise ValueError(f'无效的随书路径 {name!r}')
        path = BOOK / name
        if path.is_symlink() or path.resolve() != path:
            raise ValueError(f'不能收录符号链接 {name!r}')
        if name != BUNDLE:
            if not path.is_file():
                raise ValueError(f'随书文件不存在 {name!r}')
            files[name] = path.read_bytes()
    files[BUNDLE] = combine(files).encode('utf-8')
    return files


def experiment_kit(files=None):
    """把同一批代码、输入和来源说明按原目录交给单页读者。"""
    if files is None:
        files = read_book()
    data = io.BytesIO()
    with ZipFile(data, 'w') as archive:
        for name in sorted(files):
            info = ZipInfo('book/'+name, (2026,12,27,0,0,0))
            info.create_system = 3
            info.external_attr = 0o100644 << 16
            archive.writestr(info, files[name], compress_type=ZIP_DEFLATED, compresslevel=9)
    return data.getvalue()


def model_kit(files):
    """同时带走笔记本、本地依赖和练习数据，解压后能直接进入实验目录。"""
    bundle = io.BytesIO()
    contents = {'book/' + k: body for k, body in files.items() if
                k.startswith(('labs/', 'demand/transfer.')) or k in
                ('demand/sample.csv', 'demand/sample.sql', 'demand/pairs.sql',
                 'demand/reproduce.py', 'demand/forms/01-shift.csv', 'demand/forms/01-next.csv')}
    for name in ('运行笔记本.md', 'start_lab.py', 'requirements-lab.txt'):
        contents[name] = (ROOT/name).read_bytes()
    # 留下署名、抽取步骤和复核入口，去掉只适用于整本书的章节链接。
    sources = files['SOURCES.md'].decode('utf-8').split('## 哪些记录来自公开数据\n', 1)[1]
    excerpt = sources.split('## 同一本书里', 1)[0].replace('[第 01 章](demand/01.md)', '第 01 章')
    lines = [s for s in excerpt.splitlines() if not s.startswith(('- **近邻题单**', '- **巡架排班**'))]
    contents['book/SOURCES.md'] = ('# 公开样本出处与加工说明（摘录）\n'+'\n'.join(lines)).encode('utf-8')
    with ZipFile(bundle, 'w') as archive:
        for name, body in sorted(contents.items()):
            entry = ZipInfo('四模型实验/'+name, (2026,12,28,0,0,0))
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            archive.writestr(entry, body, compress_type=ZIP_DEFLATED, compresslevel=9)
    return bundle.getvalue()


def model_rows(files, *, contract=False):
    """按月份和方法配对；不在普通阅读器构建期间重训模型。"""
    name, batch, extras = ('contract', 4, (3,6,9)) if contract else ('advanced', 3, (6,))
    table = csv.DictReader(io.StringIO(files[f'labs/{name}.csv'].decode('utf-8-sig')))
    methods = ('mean', 'tree', 'lightgbm', 'mlp')
    months = {**{f'P{i:02}': {} for i in range(1,13)}, **{f'B{i:03}': {} for i in range(1,101)}}
    for row in table:
        month, model = row['month'], row['model']
        extra = int(row['extra'])
        key = f'{model}/{extra}' if contract else model
        if month not in months or model not in methods or key in months[month] or extra not in extras:
            raise ValueError(f'四模型记录重复或未知 {month}/{model}')
        practice = month.startswith('P')
        if (row['phase'], int(row['batch'])) != (
                ('practice', 0) if practice else ('blind', batch)):
            raise ValueError(f'练习、核对批次或余量错误 {month}/{model}')
        r = {k: int(row[k]) for k in 'demand sold net missed wasted stock transit'.split()}
        r['mae'] = float(row['mae'])
        r['passed'] = 100*r['sold'] >= 95*r['demand']
        if (any(not math.isfinite(float(row[k])) or float(row[k]) < 0 for k in ('mae','own_mae'))
                or r['demand'] <= 0 or
                any(r[k] < 0 for k in ('sold','missed','wasted','stock','transit')) or
                r['sold']+r['missed'] != r['demand'] or row['passed'] != str(r['passed']) or
                r['net'] != 4*r['sold'] - 6*r['wasted'] - 4*(r['stock']+r['transit']-24)):
            raise ValueError(f'四模型金额、缺货、误差或达标口径不符 {month}/{model}')
        months[month][key] = r
    for month, scores in months.items():
        if len(scores) != len(methods)*len(extras) or len({r['demand'] for r in scores.values()}) != 1:
            raise ValueError(f'{month} 缺少模型或各店需求不相同')
        if contract:
            for method in methods:
                if len({scores[f'{method}/{n}']['mae'] for n in extras}) != 1:
                    raise ValueError(f'共同历史预测误差不一致 {month}/{method}')
    return months


# 网页自己要读的几份账。在线版只内嵌这些，其余附件点了才下载。
READ_IN_PAGE = ('demand/forms/01-shift.csv','demand/forms/01-near.csv','orders/forms/03-resign-1.csv','orders/forms/03-resign-2.csv')

def online_book(data):
    """从离线版的数据里拿掉附件，返回在线版数据和要单独存放的压缩包。"""
    data = dict(data)
    blobs = data['attachments']
    kept = {name: blobs[name] for name in READ_IN_PAGE}
    name = 'match/expected/14.json'
    runs = json.loads(base64.b64decode(blobs[name]))['tests']['30_liquidation']['runs']
    fields = ('demand','sold','delta_cents','violations')
    slim = {'tests':{'30_liquidation':{'runs':{k:{g:{f:run[g][f] for f in fields} for g in 'ABCD'} for k,run in runs.items() if k.startswith('H')}}}}
    kept[name] = base64.b64encode(json.dumps(slim,separators=(',',':')).encode()).decode('ascii')
    data['attachments'], data['remote'] = kept, True
    return data, {k: base64.b64decode(v) for k, v in blobs.items() if k in (KIT, MODEL_KIT)}

def pack(data):
    return json.dumps(data,ensure_ascii=False,separators=(',',':')).replace('<',r'\u003c')

def embedded_book(files=None):
    if files is None:
        files = read_book()
    index = {**CHAPTERS, **READING}
    pages, blobs, titles = {}, {}, {}
    blobs[KIT] = base64.b64encode(experiment_kit(files)).decode('ascii')
    blobs[MODEL_KIT] = base64.b64encode(model_kit(files)).decode('ascii')
    kit_link = f'<a href="#" data-file="{KIT}" download="{KIT}">下载随书实验包</a>'
    for name, key in index.items():
        doc = render_lesson(files[name].decode('utf-8'), name)
        titles[key] = re.sub(r'^\d\d\s+', '', doc.find('h1').get_text()).strip()
        for a in doc.select('a[href]'):
            u = urlsplit(a['href'])
            if u.scheme in ('https','http'):
                a['target'], a['rel'] = '_blank','noopener noreferrer'
                continue
            path = posixpath.normpath(posixpath.join(posixpath.dirname(name),unquote(u.path)))
            if u.scheme or u.netloc or u.fragment or path not in files:
                raise ValueError(f'{name} 的本地引用不在随书清单内或格式有误：{unquote(a["href"])}')
            if path in index:
                a['data-go'] = index[path]
            else:
                blobs[path] = base64.b64encode(files[path]).decode()
                a['data-file'] = path
                a['title'] = '保存 '+path
            a['href'] = '#'
        # 首个命令可能藏在答案里。跳过答案的读者也应能直接下载依赖。
        commands = doc.select('pre > code.language-sh, pre > code.language-bash, pre > code.language-shell')
        for command in commands:
            folded = command.find_parent('details') is not None
            if folded and command is not commands[0]:
                continue
            helper = BeautifulSoup(
                '<p class="aux-text">只有这一页？'+kit_link+
                '，解压后进入 <code>book</code> 文件夹再运行命令。</p>', 'html.parser')
            command.parent.insert_before(helper.p)
            if not folded:
                break
        # 第 01 章的第二个实验在后半章，直接在排班命令旁提供依赖。
        quota = doc.select_one('a[data-file="demand/quota.py"]')
        if quota:
            bundle = BeautifulSoup(
                '<p class="aux-text">'+kit_link+'，解压后进入 <code>book</code>。'
                '排班需要练习单和配套程序，单独保存脚本无法运行。</p>', 'html.parser')
            quota.find_parent('p').insert_after(bundle.p)
        # 重签题的读者可直接从答案里取程序，不必向前翻到首单。
        if key == 'ch03':
            checker = doc.select_one('a[data-file="orders/first.py"]')
            if checker:
                kit = BeautifulSoup('<p class="aux-text">'+kit_link+'，内含核对程序和它需要的文件。</p>', 'html.parser')
                checker.find_parent('p').insert_after(kit.p)
            for command in commands:
                if '--keep ' in command.get_text():
                    helper = BeautifulSoup(
                        '<p class="aux-text">'+kit_link+'，解压后运行。</p>',
                        'html.parser')
                    command.parent.insert_before(helper.p)
        # 章末加练也需要原签收单，读者无需向上翻找实验包。
        trail = doc.select_one('a[data-file="ledger/trail.py"]')
        if trail:
            trail.insert_after('，或', BeautifulSoup(kit_link, 'html.parser').a)
        morning = doc.select_one('a[data-file="arrival/morning.py"]')
        if morning:
            morning.insert_after('，或', BeautifulSoup(kit_link, 'html.parser').a)
        # 单条命令可折行。保持参数完整，复制时不插入空格、换行或控制字符。
        for snippet in doc.select("code"):
            body = snippet.string
            if not body or not re.search(r"(?:^|\s)-[a-zA-Z-]", body):
                continue
            if snippet.parent.name == "pre":
                if not ({"language-sh", "language-bash", "language-shell"} &
                        set(snippet.get("class", ()))) or len(body.splitlines()) != 1:
                    continue
                snippet.parent["class"] = "single-command"
            snippet.clear()
            # 保留选项和单张表的文件名，手机上优先在参数之间换行。
            arg = r"--?[A-Za-z][A-Za-z0-9_-]*|forms/[\w.-]+\.csv"
            for part in re.split(r"(?<!\S)(" + arg + ")", body):
                if re.fullmatch(arg, part):
                    flag = doc.new_tag("span")
                    flag["class"] = "command-flag"
                    flag.string = part
                    snippet.append(flag)
                else:
                    snippet.append(part)
        for table in doc.select('table'):
            wrap = doc.new_tag('div')
            wrap['class'],wrap['tabindex'] = 'tab-wrap','0'
            if key == 'ch04' and table.select_one('a[data-file^="ledger/"]'):
                table['class'] = 'ledger-pairs' if table.select_one('a[data-file^="ledger/forms/"]') else 'trail-files'
                columns = table.select('thead th')
                for row in table.select('tbody tr'):
                    day, *cells = row.find_all('td')
                    day.name, day['scope'] = 'th', 'row'
                    for col, cell in zip(columns[1:], cells, strict=True):
                        link = cell.find('a')
                        link['aria-label'] = f'{day.text}，{col.text}，{link.text}，下载日账'
            if key == 'ch03':
                heads = table.select('thead th')
                if len(heads) == 4 or [cell.get_text() for cell in heads] == ['日', '原 B', '改后']:
                    wrap['class'] += ' order-sheet'
                    for cell in table.select('tbody tr > td:first-child'):
                        cell.name,cell['scope'] = 'th','row'
            table.wrap(wrap)
        pages[key] = str(doc)
    toc = ['<header class="toc-head"><div class="toc-cover" data-art="cover"></div><h1>动手学 AI 供应链</h1><p class="toc-lead">第一次来，<button type="button" data-go="start">先看从哪读起</button>。也可以顺着目录读，关上书就回到刚才那一局。</p></header>']
    for part, (caption, first, last) in enumerate([('01 – 08　从一瓶酸奶到十店分货',1,8),('09 – 16　从总部对账到一米货架',9,16),('17 – 24　从临期折价到主仓停摆',17,24),('25 – 32　从资金占用到新城派车',25,32),('33 – 34　从签收单到派车规则',33,len(CHAPTERS)),('附录与复现资料',len(CHAPTERS)+1,len(index))]):
        label, _, title = caption.partition('　')
        head = f'<h2><small>{label}</small><span>{title}</span></h2>' if title else f'<h2><span>{caption}</span></h2>'
        toc.append(f'<section class="part"><div class="part-head"><div class="part-art" data-art="{part}"></div>{head}</div><div class="reading-list">')
        for i in range(first,last+1):
            key=list(titles)[i-1]
            number = (f'<span>{i:02}</span>' if i <= len(CHAPTERS) else
                      f'<span class="appendix-no">附 {i - len(CHAPTERS)}</span>')
            toc.append(f'<button type="button" data-go="{key}">{number}{escape(titles[key])}</button>')
        toc.append('</div></section>')
    toc.append('<footer class="toc-foot"><p>'+kit_link+'　包含书稿、样本、程序和练习簿。解压后打开 <code>book</code> 文件夹。</p><p class="aux-text">↓ 可直接保存随书文件。↗ 是外部资料，打开时才需要联网。宽表可左右滑动。</p></footer>')
    pages['toc']=''.join(toc)
    labs = lab_tables(files)
    labs['models'] = model_rows(files)
    labs['contract'] = model_rows(files, contract=True)
    for name, payload in files.items():
        if name.startswith(('labs/', 'demand/transfer.')) or name=='demand/sample.csv':
            blobs[name] = base64.b64encode(payload).decode('ascii')
    # 每 1000 字符留一个空格，避免超长行；atob 会忽略空格，下载内容不变
    blobs = {name: ' '.join(text[i:i+1000] for i in range(0, len(text), 1000)) for name, text in blobs.items()}
    return dict(pages=pages,attachments=blobs,labs=labs)


def lab_tables(files):
    """把成绩表和附件绑在同一份文件上，拒绝缺行、错列、重复或不平的账。"""
    result = {}
    schema = {
        'chain': 'case policy net sold demand trips late worst remaining',
        'shop': 'case model spare net sold demand passed wasted left first end_stock in_transit',
        'lot': 'case policy net urgent forced vacant cash mark hold',
    }
    for scene, columns in schema.items():
        table = csv.DictReader(io.StringIO(files['labs/'+scene+'.csv'].decode('utf-8-sig')))
        if table.fieldnames != columns.split():
            raise ValueError(scene+' 成绩表列名有误')
        ref = {f'{dict(chain="C", shop="H", lot="L")[scene]}{i}' for i in range(101,201)}
        if scene == 'shop':
            ref.update(['H02','S01','S02'])
            needed = {(c, m, spare) for c in ref for m in ['mean7','tree'] for spare in [0,6]}
        else:
            needed = {(c, p) for c in ref for p in ['base','book','auto']}
        result[scene] = []
        for record in table:
            r = {k: v if k in ('case','policy','model') else float(v) if k=='worst' else int(v)
                 for k, v in record.items()}
            key = (r['case'], r['model'], r['spare']) if scene == 'shop' else (r['case'], r['policy'])
            if key not in needed:
                raise ValueError(f'{scene} 局号或策略重复、未知 {key}')
            needed.remove(key)
            if scene == 'chain':
                ok = 0 <= r['worst'] <= 1 and 0 <= r['late'] <= r['trips'] <= 90
                ok &= r['net']==4*r['sold']-12*r['trips']-6*r['late']-3*r['remaining']
            elif scene == 'shop':
                ok = (r['passed']==int(100*r['sold']>=95*r['demand']))
                ok &= r['end_stock'] >= 0 and r['in_transit'] >= 0 and r['in_transit'] % 6 == 0
                ok &= r['left'] == r['end_stock'] + r['in_transit']
                ok &= r['net']==4*r['sold']-6*r['wasted']-4*(r['left']-24)
            else:
                ok = r['net']==r['cash']+r['mark']-155000
                ok &= 95*(r['urgent']-r['cash']+155000)==75*r['mark']
            if not ok:
                raise ValueError(f'{scene} 金额或服务率有误 {key}')
            result[scene].append(r)
        if needed:
            raise ValueError(f'{scene} 缺 {len(needed)} 行')
    return result

def js(text):
    assert '</script' not in text.lower()
    return '<script>\n'+text+'\n</script>'

def source(name):
    return (SRC/name).read_text(encoding='utf-8')

# 进度版本依据对局规则。新手挑战只添加可选参数，原局三层树和零余量未变。
# 仅对已核对过的这一份完整引擎复用旧版标识。后续改动仍生成新版本。
RULES = {'shop':['shop/engine.js'], 'chain':['chain/data.js','chain/engine.js'], 'lot':['lot/data.js','lot/engine.js']}

def progress_versions():
    versions = {}
    for scene, names in RULES.items():
        key = hashlib.sha256('\0'.join(source(n) for n in names).encode('utf-8')).hexdigest()
        if scene == 'shop' and key == '9db63f625d35dec6ff7efb8149b1702f23667c71a21f9542f37b76a31b8f3721':
            key = '50b0418aa61c0698018948c93e32f4cee500f7eb78fd1abe5374ff905af9f29a'
        versions[scene] = '2-' + key[:12]
    return versions

def shell(name):
    text = source('shell/'+name)
    if name == 'progress.js':
        assert text.count('/*VERSIONS*/') == 1
        text = text.replace('/*VERSIONS*/', json.dumps(progress_versions()))
    return js(text)

def field_sales(files):
    """公开样本按四小时一班汇总，以 0.01 点为单位，保留日期供分段。"""
    from decimal import Decimal
    source_csv = files['demand/sample.csv']
    rows = csv.DictReader(io.StringIO(source_csv.decode('utf-8-sig')))
    data = {}
    for r in rows:
        k = (int(r['city']), int(r['store']), int(r['product']))
        days = data.setdefault(k, {})
        day = r['date']
        if day in days or not '2024-06-26' <= day <= '2024-07-02':
            raise ValueError(f'公开样本重复或日期越界 {k} {day}')
        hours = [Decimal(r[str(i)]) * 100 for i in range(6, 22)]
        if any(x < 0 or x != int(x) for x in hours):
            raise ValueError(f'时段指数格式有误 {k} {day}')
        days[day] = [int(sum(hours[i:i+4])) for i in range(0, 16, 4)]
    series = []
    for (city, store, product), days in sorted(data.items()):
        train = [days[f'2024-06-{i}'] for i in range(26, 30)]
        test = [[d[5:], days[d]] for d in sorted(days) if d > '2024-06-29']
        series.append(dict(city=city, store=store, product=product, train=train, test=test))
    if len(series) != 24 or sum(bool(s['test']) for s in series) != 15 or sum(len(s['test']) for s in series) != 26:
        raise ValueError('公开样本与第 1 章口径不符')
    return json.dumps(series, separators=(',', ':'))


def neighbors_data(files):
    """直接从随书原始车表与收款表生成第 26 章互动数据，并与预期文件核对，不硬编码答案。"""
    def parse_csv(name):
        text = files[name].decode('utf-8-sig')
        return list(csv.DictReader(io.StringIO(text)))

    cars = [
        {'id': r['车号'], 'date': r['记录日'], 'model': r['款型'], 'grade': r['检测'],
         'km': int(r['公里']), 'list': int(r['挂牌元']), 'cost': int(r['收车本金元'])}
        for r in parse_csv('appraisal/cars.csv')
    ]
    sales = [
        {'id': r['车号'], 'date': r['成交确认日'], 'price': int(r['成交元'])}
        for r in parse_csv('appraisal/sales.csv')
    ]
    expected = json.loads(files['appraisal/expected/26.json'].decode('utf-8'))
    assert expected['逐车']['T1']['基准'] == 94000.0 and expected['逐车']['T1']['近邻'] == 99000
    assert len(cars) == 17 and len(sales) == 11
    payload = {'start': expected['训练截止开区间'], 'end': expected['观察截至'], 'cars': cars, 'sales': sales}
    return json.dumps(payload, ensure_ascii=False, separators=(',', ':')).replace('<', r'\u003c')


def queue_data(files):
    """从 assistantcase 原始记录生成第 30 章教学数据，并与 expected/30.json 核对。"""
    rows = list(csv.DictReader(io.StringIO(files['assistantcase/records.csv'].decode('utf-8'))))
    replay = json.loads(files['assistantcase/replay.json'].decode('utf-8'))
    labels = json.loads(files['assistantcase/labels.json'].decode('utf-8'))
    expected = json.loads(files['assistantcase/expected/30.json'].decode('utf-8'))
    records = [{
        'day': r['日'],
        'id': r['原号'],
        'type': r['类型'],
        'form': r['表单'],
        'excerpt': r['原件摘录'],
        'dur': int(r['查证分钟']),
        'limit': int(r['限时分钟']),
    } for r in rows]
    # 构建时核对关键总量，避免源数据漂移
    assert len(records) == expected['固定']['合计']['原件数'] == 10
    assert expected['固定']['合计']['总成本分'] == 700
    assert expected['加助手']['合计']['总成本分'] == 2500
    payload = dict(
        records=records,
        replay=replay,
        labels=labels,
        wage=expected['每分钟分'],
        fee=expected['每次分'],
        budgetPerTimely=1500,
    )
    return json.dumps(payload, ensure_ascii=False, separators=(',', ':')).replace('<', r'\u003c')


def carton_data(files):
    """第 03 章首单的单价和小树缺口直接沿用随书表。"""
    rows = csv.DictReader(io.StringIO(files['orders/forms/03-example.csv'].decode('utf-8-sig')))
    row, = [r for r in rows if r['预测法'] == '小树' and r['下单日'] == '1']
    payload = dict(box=int(row['每箱瓶']), cost=int(row['进价元每瓶']),
                   price=int(row['售价元每瓶']), salvage=int(row['回收估值元每瓶']),
                   gap=float(row['到货日缺口瓶']))
    plan = json.loads(files['orders/expected/03.json'])['rule']['tree']['first_plan']
    assert payload['gap'] == plan['gap'] == 1.75
    assert payload['box'] == 6 and payload['box'] * payload['cost'] == 36
    assert payload['salvage'] == 2 and payload['price'] == 10
    return json.dumps(payload, allow_nan=False)


def vacancy_data(files):
    """从第 11 章示例 CSV 与预期文件提取原始输入并核对口径，不硬编码计算结果。"""
    rows = list(csv.DictReader(io.StringIO(files['cars/forms/11-example.csv'].decode('utf-8-sig'))))
    expected = json.loads(files['cars/expected/11.json'].decode('utf-8'))
    assert len(rows) == len(expected['单据']) == 6
    first = rows[0]
    immed = next(r for r in rows if r['后继可立即接续'] == '是')
    advances = sorted({int(r['提前天']) for r in rows})
    assert advances == [0, 14, 21]
    assert expected['库存'][0]['车号'] == first['车号'] == 'T'
    assert expected['未售总占款元'] == 157000
    assert expected['单据'][0]['回本整天'] == 84 and expected['单据'][1]['回本整天'] == 17
    assert expected['单据'][3]['净变化元'] == -660 and expected['单据'][5]['净变化元'] == 1510
    slip_meta = {0: ('甲', '无效，日期不变'), 14: ('乙', '轻微有效，提前 14 天'), 21: ('丙', '明显有效，提前 21 天')}
    payload = {
        'car': first['车号'],
        'inDate': first['入库日'],
        'cutoff': first['截止日'],
        'observed': int(first['已观察天数']),
        'principal': int(first['未售占款元']),
        'remaining': int(first['原剩余天']),
        'discount': int(first['让利元']),
        'saving': int(first['日节省元']),
        'extra': int(immed['日新增净贡献元']),
        'slips': [{'code': slip_meta[d][0], 'title': slip_meta[d][1], 'd': d} for d in advances],
    }
    return json.dumps(payload, ensure_ascii=False, separators=(',', ':')).replace('<', r'\u003c')


def forecast_data(files):
    """直接从 arrival/receipts.csv 生成第 33 章十天独立试运数据，并与 expected/33.json 核对。"""
    rows = list(csv.DictReader(io.StringIO(files['arrival/receipts.csv'].decode('utf-8-sig'))))
    expected = json.loads(files['arrival/expected/33.json'].decode('utf-8'))
    assert [r['日'] for r in rows] == [str(i) for i in range(1, 11)]
    receipts = []
    for r in rows:
        assert r['签收'] in ('准时', '晚到')
        receipts.append({'day': int(r['日']), 'onTime': r['签收'] == '准时'})
    # 构建时核对源数据与既有预期口径一致，不写死交互答案
    assert expected['固定']['累计净增元'] == -34.0 and expected['更新']['累计净增元'] == -12.0
    assert expected['固定']['平均平方误差'] == 0.22
    assert round(expected['更新']['平均平方误差'], 6) == 0.233204
    assert expected['更新']['逐日'][8]['概率'] == '10/13'
    assert expected['更新']['逐日'][9]['概率'] == '11/14'
    payload = dict(
        receipts=receipts,
        marginCents=3200,
        lateCents=600,
        baseFareCents=2400,
        initWhite=4,
        initBlack=1,
        fixedNum=4,
        fixedDen=5,
    )
    return json.dumps(payload, ensure_ascii=False, separators=(',', ':')).replace('<', r'\u003c')


def missing_data(files):
    """直接从 arrival/dispatch.csv 生成第 34 章互动数据，并与 expected/34.json 核对。"""
    rows = list(csv.DictReader(io.StringIO(files['arrival/dispatch.csv'].decode('utf-8-sig'))))
    expected = json.loads(files['arrival/expected/34.json'].decode('utf-8'))
    cleaned = []
    for r in rows:
        sent = r['发车'] == '是'
        receipt = r['签收']
        assert (r['发车'], receipt) in {('是', '准时'), ('是', '晚到'), ('否', '')}
        cleaned.append({'batch': r['批次'], 'id': r['机会'], 'sent': sent, 'receipt': receipt})
    old = [r for r in cleaned if r['batch'] == '旧单']
    trial = [r for r in cleaned if r['batch'] == '抽签']
    assert len(old) == 10 and sum(r['sent'] for r in old) == expected['旧单']['共同已发'] == 6
    assert sum(not r['sent'] for r in old) == expected['旧单']['原来停发'] == 4
    assert len(trial) == expected['抽签']['合格机会'] == 8
    assert sum(r['sent'] for r in trial) == expected['抽签']['抽中'] == 4
    assert sum(r['receipt'] == '准时' for r in trial) == expected['抽签']['准时'] == 3
    payload = {'rows': cleaned}
    return json.dumps(payload, ensure_ascii=False, separators=(',', ':')).replace('<', r'\u003c')


def shelf_data(files):
    """直接从 assort/sample.json 读取第 16 章 01 店原始输入，并与 expected/16.json 核对口径，不硬编码计算结果。"""
    sample = json.loads(files['assort/sample.json'].decode('utf-8'))
    expected = json.loads(files['assort/expected/16.json'].decode('utf-8'))
    store01 = sample['首选件数']['01']
    assert sample['预算元'] == 100 and sample['格数'] == 10 and sample['每款件数'] == 10
    assert len(store01) == 6 and all(len(row) == 5 for row in store01)
    assert [sum(col) // 4 for col in zip(*store01[:4])] == expected['预测件'] == [8, 8, 7, 6, 4]
    assert expected['排序']['入选'] == 'AEB' and expected['不转购']['排序']['预计']['毛利元'] == 52
    assert expected['不转购']['组合']['入选'] == 'ABC' and expected['不转购']['组合']['预计']['毛利元'] == 54
    assert expected['半数转购']['组合']['入选'] == 'ACE' and expected['半数转购']['组合']['预计']['毛利元'] == 56
    assert len(expected['不转购']['可行毛利元']) == 20 and len(expected['半数转购']['可行毛利元']) == 20
    catalog = {
        k: {'name': v[0], 'cost': int(v[1]), 'price': int(v[2]), 'slots': int(v[3])}
        for k, v in sample['目录'].items()
    }
    payload = {
        'store': '01',
        'budget': int(sample['预算元']),
        'slots': int(sample['格数']),
        'packSize': int(sample['每款件数']),
        'catalog': catalog,
        'history': store01[:4],
        'period5': store01[4],
    }
    return json.dumps(payload, ensure_ascii=False, separators=(',', ':')).replace('<', r'\u003c')


def bread_data(files):
    """直接从第 17 章空表与预期文件提取原题输入并核对口径，不硬编码计算结果。"""
    rows = list(csv.DictReader(io.StringIO(files['bakery/forms/17-blank.csv'].decode('utf-8-sig'))))
    expected = json.loads(files['bakery/expected/17.json'].decode('utf-8'))
    assert len(rows) == 9
    first = rows[0]
    stock = int(first['库存个'])
    base = int(first['原价需求个'])
    cost = int(first['单个原料元'])
    salvage = int(first['单个回收元'])
    fee = int(first['单个处理元'])
    prices = [int(r['单价元']) for r in rows[:3]]
    elasticity_vals = [rows[i]['弹性绝对值'] for i in (0, 3, 6)]
    assert prices == [10, 8, 6] and elasticity_vals == ['0.5', '1.5', '2.5']
    assert expected['库存'] == stock == 20 and expected['原价需求'] == base == 10 and expected['每个处理费'] == fee == 2
    assert [r['贡献'] for r in expected['情景'][0]['各价']] == [10, -1, -16]
    assert [r['贡献'] for r in expected['情景'][1]['各价']] == [10, 17, 12]
    assert [r['贡献'] for r in expected['情景'][2]['各价']] == [10, 35, 40]
    assert expected['情景'][1]['各价'][1]['售出'] == 13 and expected['情景'][1]['各价'][1]['余货'] == 7
    assert expected['情景'][2]['各价'][1]['销售额'] == expected['情景'][2]['各价'][2]['销售额'] == 120
    el_meta = {
        '0.5': ('weak', '弱', 5, '5%'),
        '1.5': ('mid', '中', 15, '15%'),
        '2.5': ('strong', '强', 25, '25%'),
    }
    payload = {
        'stock': stock,
        'base': base,
        'fee': fee,
        'cost': cost,
        'salvage': salvage,
        'prices': prices,
        'elasticities': [
            {
                'code': el_meta[v][0],
                'label': el_meta[v][1],
                'value': v,
                'tenths': el_meta[v][2],
                'pctPerTen': el_meta[v][3],
            }
            for v in elasticity_vals
        ],
    }
    return json.dumps(payload, ensure_ascii=False, separators=(',', ':')).replace('<', r'\u003c')


def turnover_data(files):
    """直接从随书原始车表与收款表生成第 27 章互动数据，并与 expected/27.json 核对口径。"""
    def parse_csv(name):
        text = files[name].decode('utf-8-sig')
        return list(csv.DictReader(io.StringIO(text)))

    cars = [
        {'id': r['车号'], 'date': r['记录日'], 'model': r['款型'], 'grade': r['检测'],
         'km': int(r['公里']), 'list': int(r['挂牌元']), 'cost': int(r['收车本金元'])}
        for r in parse_csv('appraisal/cars.csv')
    ]
    sales = [
        {'id': r['车号'], 'date': r['成交确认日'], 'price': int(r['成交元'])}
        for r in parse_csv('appraisal/sales.csv')
    ]
    expected = json.loads(files['appraisal/expected/27.json'].decode('utf-8'))
    assert expected['截至'] == '2026-05-31'
    assert expected['已售辆'] == 4 and expected['未售辆'] == 4
    assert expected['未售本金元'] == 282000 and expected['已售均值天'] == 12.5
    assert expected['限制天数'] == 20 and round(expected['受限平均天'], 6) == round(3025 / 192, 6)
    assert expected['曲线'][0]['风险集辆'] == 8 and expected['曲线'][0]['仍在库比例'] == '7/8'
    payload = {
        'start': '2026-05-01',
        'end': expected['截至'],
        'horizon': expected['限制天数'],
        'threshold': 15,
        'cars': cars,
        'sales': sales,
    }
    return json.dumps(payload, ensure_ascii=False, separators=(',', ':')).replace('<', r'\u003c')


def trail_data(files):
    """从实签导出的日账与进度生成第 04 章的同局对照。"""
    from book.ledger.trail import compare
    history = {name: compare(lambda path: files['ledger/' + path], name)
               for name in ('rule', 'model')}
    if history['rule'][:4] != history['model'][:4]:
        raise ValueError('第 5 天之前，后续规则不应改变初始账')
    return json.dumps(history, separators=(',', ':'))


def tree_lab_data(files):
    """从 common.py 提取开局 28 天实售与门店起点，并用 orders/policies.py 核对首日回归树口径。"""
    import sys
    book_dir = str(BOOK)
    added = book_dir not in sys.path
    if added:
        sys.path.insert(0, book_dir)
    try:
        from book.common import HISTORY, scenario
        from book.orders.policies import explain
    finally:
        if added and book_dir in sys.path:
            sys.path.remove(book_dir)
    sc = scenario()
    obs = {
        'history': list(HISTORY),
        'day': 1,
        'lead_days': sc['lead_days'],
        'pay_days': sc['pay_days'],
        'life_days': sc['life_days'],
        'box': sc['box'],
        'cost_cents': sc['cost_cents'],
        'price_cents': sc['price_cents'],
        'salvage_cents': sc['salvage_cents'],
        'cash_cents': sc['cash_cents'],
        'payable_cents': 0,
        'max_boxes': sc['cash_cents'] // (sc['box'] * sc['cost_cents']),
        'batches': [(sc['life_days'], sc['stock'])],
        'pipeline': [],
    }
    plan = explain(obs, forecast='tree', decision='rule')
    assert len(HISTORY) == 28 and len(HISTORY) - 7 == 21
    assert plan['forecasts'] == [7.75, 9.0, 9.0]
    assert plan['available'] == 7.25 and plan['gap'] == 1.75 and plan['boxes'] == 1
    payload = {
        'history': list(HISTORY),
        'stock': sc['stock'],
        'box': sc['box'],
        'costCents': sc['cost_cents'],
        'priceCents': sc['price_cents'],
        'salvageCents': sc['salvage_cents'],
        'cashCents': sc['cash_cents'],
        'leadDays': sc['lead_days'],
        'payDays': sc['pay_days'],
        'lifeDays': sc['life_days'],
        'maxBoxes': obs['max_boxes'],
    }
    return json.dumps(payload, separators=(',', ':'))


def build():
    files = read_book()
    page = source('shell/index.html')
    full = embedded_book(files)
    online, archives = online_book(full)
    code = source('reader/reader.js')
    libs = ['shop/engine.js','chain/data.js','chain/engine.js','lot/data.js','lot/engine.js','replay/explain.js']
    lessons = [
        source('reader/labs.js'),
        source('reader/models.js'),
        source('reader/contract.js'),
        source('reader/field.js').replace('/*HOURLY_SALES*/', field_sales(files)),
        source('reader/duel-engine.js'),
        *(source('reader/lab-'+scene+'.js') for scene in ('chain','shop','lot','duel')),
        source('reader/trail.js').replace('/*TRAIL_DATA*/', trail_data(files)),
        source('reader/carton.js').replace('/*CARTON_DATA*/', carton_data(files)),
        source('reader/tree-lab.js').replace('/*TREE_LAB_DATA*/', tree_lab_data(files)),
        source('reader/shelf.js').replace('/*SHELF_DATA*/', shelf_data(files)),
        source('reader/bread.js').replace('/*BREAD_DATA*/', bread_data(files)),
        source('reader/neighbors.js').replace('/*NEIGHBORS_DATA*/', neighbors_data(files)),
        source('reader/turnover.js').replace('/*TURNOVER_DATA*/', turnover_data(files)),
        source('reader/queue.js').replace('/*QUEUE_DATA*/', queue_data(files)),
        source('reader/city.js'),
        source('reader/first-order.js'),
        source('reader/vacancy.js').replace('/*VACANCY_DATA*/', vacancy_data(files)),
        source('reader/forecast.js').replace('/*FORECAST_DATA*/', forecast_data(files)),
        source('reader/missing.js').replace('/*MISSING_DATA*/', missing_data(files)),
        code,
    ]
    lesson_css = ''.join(source('reader/' + name + '.css') for name in ('practice', 'carton', 'ledger', 'shelf', 'bread', 'neighbors', 'turnover', 'queue', 'city', 'vacancy', 'forecast', 'missing', 'tree-lab', 'first-order'))
    lesson_css += ''.join(source('reader/'+name+'.css') for name in ('labs','lab-chain','lab-shop','lab-lot','lab-duel','models','contract'))
    changes = [
        ('</head>', '<style>\n'+source('shell/tokens.css')+source('shell/book.css')+source('shell/handset.css')+source('shell/comparison.css')+source('shell/opening.css')+source('shell/shelves.css')+source('shell/polish.css')+source('shell/dispatch.css')+source('shell/pricing.css')+source('shell/bays.css')+source('shell/evening.css')+source('shell/fares.css')+source('shell/closing.css')+source('reader/reader.css')+'</style>\n</head>'),
        # 章节样式放在开头画面之后，慢网络下先看到页面再等其余内容。
        ('<!--ENGINES-->','<style>\n'+lesson_css+'</style>\n'+source('reader/panel.html')+'\n'+'\n'.join(js(source(name)) for name in libs)),
        ('<!--APP-->','\n'.join(js(script) for script in lessons)+'\n'+'\n'.join(shell(n) for n in ('art.js','iso.js','goods.js','town.js','streets.js','dairy.js','yard.js','plates.js','miniatures.js','review.js','comparison.js','shelves.js','progress.js','dispatch.js','pricing.js','bays.js','evening.js','fares.js','app.js','opening.js')))]
    for mark, body in changes:
        assert page.count(mark) == 1
        page = page.replace(mark,body)
    volume = BOOK / BUNDLE
    if not volume.exists() or volume.read_bytes() != files[BUNDLE]:
        volume.write_bytes(files[BUNDLE])
    assert page.count('/*BOOK_DATA*/') == 1
    (ROOT/'index.html').write_bytes(page.replace('/*BOOK_DATA*/',pack(online)).encode('utf-8'))
    (ROOT/'dist').mkdir(exist_ok=True)
    (ROOT/'dist'/'动手学AI供应链-离线版.html').write_bytes(page.replace('/*BOOK_DATA*/',pack(full)).encode('utf-8'))
    (ROOT/'downloads').mkdir(exist_ok=True)
    for name, body in archives.items():
        (ROOT/'downloads'/name).write_bytes(body)
    print(f'已同步合订稿和 index.html，含三场对局、{len(CHAPTERS)} 章正文和 {len(READING)} 份阅读资料。')

if __name__ == '__main__':
    build()
