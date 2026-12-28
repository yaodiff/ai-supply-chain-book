"""街区材质的配色。把一组底色推成顶面、受光面、背光面，浅色和夜色各一套，写回 src/shell/tokens.css 的标记段。
改这里的底色后运行 python3 design/tones.py，再运行 python3 build.py。可以反复运行，每次整段替换。"""
import re
from pathlib import Path

B = dict(cream='EBDDC1', brick='C78A70', rose='DDB0A0', ochre='D9BC82', sage='A9BD9F', slate='8DA3AF', plum='A38E9B',
         stone='D3CEC1', tile='5C6F79', teal='138A74', ink='2B3A42', wood='E6A33A', far='E9DEC8', leaf='3F8F73', leafb='7FAE8B', trunk='8E6A4B')
rgb = lambda h: [int(h[i:i+2], 16) for i in (0, 2, 4)]
hx = lambda c: '#' + ''.join(f'{round(max(0, min(255, v))):02X}' for v in c)
mix = lambda a, b, k: [x + (y - x) * k for x, y in zip(a, b)]
def light(c, n):
    c = rgb(c); return mix(c, rgb('FFF8E6'), .44 if n not in ('ink', 'tile', 'teal', 'leaf') else .2), c, mix(c, rgb('7A6A5C') if n == 'far' else rgb('33466A'), .22 if n == 'far' else .3)
def dark(c, n):
    c = rgb(c); keep = {'wood': .2, 'teal': .3, 'leaf': .62, 'leafb': .66}.get(n, .66)
    d = mix(c, rgb('13212C'), keep); return mix(d, rgb('9FC0CF'), .13), d, mix(d, rgb('050B11'), .42)
lines = lambda fn: ''.join('  ' + ''.join(f'--m-{n}-{s}:{hx(v)};' for s, v in zip('tlr', fn(c, n))) + '\n' for n, c in B.items())
DAY = '''  --g-road:#C3D8D6;--g-walk:#FBF2DF;--g-curb:#DCCDAE;--g-paint:#FFFDF6;--g-grass:#C3D6A2;--g-water:#9CCBD2;--g-shadow:rgba(52,66,112,.17);--g-gap:#6B4A1D;--g-shine:rgba(255,250,230,.75);--g-walk-far:#F1E8D5;--g-zebra:#EFF4EE;--w-far:#CDBFA4;--short:#CF4520;--board-paper:#FFFDF6;--board-ink:#172126;
  --w-lit:#FFE3A0;--w-dim:#8FA9B1;--w-shine:rgba(255,255,255,.3);--w-lamp:#FFE9B0;--w-glow:0;--skin:#E3B48F;--go:#0B8770;--go-deep:#076957;--go-soft:rgba(11,135,112,.2);--go-mid:rgba(11,135,112,.55);
'''
NIGHT = '''  --g-road:#1D282F;--g-walk:#2A363D;--g-curb:#35434B;--g-paint:#8C9A9C;--g-grass:#26383A;--g-water:#1C3540;--g-shadow:rgba(2,7,11,.42);--g-gap:#2B1D09;--g-shine:rgba(255,236,190,.4);--g-walk-far:#222D34;--g-zebra:#34424A;--w-far:#4C5558;--short:#CB4420;--board-paper:#E9DFC9;--board-ink:#172126;
  --w-lit:#FFD27A;--w-dim:#34505B;--w-shine:rgba(255,255,255,.12);--w-lamp:#FFD98C;--w-glow:1;--skin:#A98367;--go:#35D0B0;--go-deep:#0B7A66;--go-soft:rgba(53,208,176,.2);--go-mid:rgba(53,208,176,.5);
'''
A, Z = '  /* 街区材质：每种颜色依次是顶面、受光面、背光面，由 design/tones.py 从底色推出 */\n', '  /* 街区材质完 */\n'
css = Path(__file__).resolve().parent.parent / 'src/shell/tokens.css'
s = css.read_text(encoding='utf-8')
s = re.sub(re.escape(A) + r'.*?' + re.escape(Z), '', s, flags=re.S)
i = s.index('}\n[data-theme=dark]{')
s = s[:i] + A + DAY + lines(light) + Z + s[i:]
j = s.index('}\n*,*::before')
s = s[:j] + A + NIGHT + lines(dark) + Z + s[j:]
css.write_text(s, encoding='utf-8')
print('已写入', css, len(s))
