"""链接预览和页签图标。各页共用，图片由试玩页画面截出。"""
from html import escape

SITE = 'https://yaodiff.github.io/ai-supply-chain-book/'
ICON = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='6' fill='%23FFFDF9'/%3E%3Crect x='7' y='4' width='18' height='7' rx='2' fill='%23076957'/%3E%3Cpath d='M8 12h16l-1 16H9z' fill='%230B8770'/%3E%3C/svg%3E"

def tags(title, text, path, lang='zh'):
    image = SITE + f'assets/share-{lang}.png'
    return '\n'.join([
        f'<meta name="description" content="{escape(text)}">',
        f'<link rel="icon" href="{ICON}">',
        f'<meta property="og:type" content="website">',
        f'<meta property="og:title" content="{escape(title)}">',
        f'<meta property="og:description" content="{escape(text)}">',
        f'<meta property="og:url" content="{SITE}{path}">',
        f'<meta property="og:image" content="{image}">',
        f'<meta property="og:image:width" content="1200">',
        f'<meta property="og:image:height" content="630">',
        f'<meta name="twitter:card" content="summary_large_image">',
    ])
