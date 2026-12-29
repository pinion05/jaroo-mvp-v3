#!/usr/bin/env python3
"""adversarial-v1 agent-c — 레이아웃/가독성 파괴(억지 구조) 20장 생성기.

  python3 benchmarks/ocr/tools/adversarial/agent-c.py

- 2열 카드 그리드(카드 1장 = 종목 1개, 리본/배지, 들쭉날쭉 행 높이) / 상단 요약 카드 3개 + 하단 표·리스트
- 섞인 폰트(본문 NotoSans, 라벨 Galmuri 픽셀 또는 NotoSerif, 숫자 NotoSerif Bold / 얇은 글씨)
- 세미그레이 광택·대각선 글레어, 워터마크(6~10% 불투명, 숫자와 겹치지 않는 전용 밴드)
- JPEG 품질 40~55 + 약한 블러(0.4~0.6), 전체/일부 테이블 2~3도 회전, 다크 테마 5장, 파스텔/베이지 얇은 글씨 4장
- 상단 프로모션 배너 8장(큰 숫자 배너 5장), 거래량 큰 숫자 강조 화면 다수
- 고정 seed → 재실행 시 같은 결과. 정답 JSON은 그리기 변수에서 바로 생성한다.
"""
import json
import math
import os
import random
import sys

from PIL import Image, ImageDraw, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

from _common import (  # noqa: E402
    BROKER_APPS,
    DATASET_DIR,
    font as _font,
    load_universe,
    truth_row,
    write_sample,
)

OUT_DIR = os.path.join(DATASET_DIR, 'agent-c')
SEED = 20261223
W_LOGICAL = 1080
MARGIN = 40

US_TICKERS = ['AAPL', 'AMZN', 'AVGO', 'GOOGL', 'INTC', 'MA', 'MSFT', 'NFLX', 'NVDA', 'ORCL', 'SBUX', 'TSLA', 'V']


# ───────────────────────────── 데이터 ─────────────────────────────

def build_pools():
    kr, us = load_universe()
    krp = [
        e for e in kr
        if e.get('kind') == 'stock' and e.get('market') in ('KOSPI', 'KOSDAQ') and e.get('code')
        and 2 <= len(e['name']) <= 8 and not any(c in e['name'] for c in '()*')
    ]
    krp.sort(key=lambda e: (e['name'], e['code']))
    usp = [e for e in us if e.get('kind') == 'stock' and e.get('ticker') in US_TICKERS and len(e['name']) <= 14]
    usp.sort(key=lambda e: e['ticker'])
    return krp, usp


def money(n):
    return f"{int(round(n)):,}"


def qty_str(row):
    if row['us']:
        return f"{row['quantity']:.2f}"
    return money(row['quantity'])


def price_str(row):
    return f"${row['price']:,.2f}" if row['us'] else money(row['price'])


def avg_str(row):
    return f"${row['avg']:,.2f}" if row['us'] else money(row['avg'])


def eval_str(row):
    return f"${row['eval_amt']:,.2f}" if row['us'] else money(row['eval_amt'])


def set_derived(row):
    if row['us']:
        price = round(row['avg'] * (1 + row['rate'] / 100.0), 2)
        if price == row['avg']:
            price = round(price + (0.01 if row['rate'] > 0 else -0.01), 2)
        row['price'] = max(0.01, price)
        row['eval_amt'] = round(row['quantity'] * row['price'], 2)
    else:
        raw = row['avg'] * (1 + row['rate'] / 100.0)
        price = max(10, int(round(raw / 10.0)) * 10)
        if price == row['avg']:
            price = max(10, row['avg'] + (10 if row['rate'] > 0 else -10))
        row['price'] = price
        row['eval_amt'] = int(row['quantity'] * price)


def gen_rate(rng, decimals, lo=-33.0, hi=82.0):
    min_abs = 0.35 if decimals == 1 else 0.15
    while True:
        r = round(rng.uniform(lo, hi), decimals)
        if abs(r) >= min_abs:
            return r


def make_rows(rng, krp, usp, count, us_ratio, decimals):
    n_us = int(round(count * us_ratio))
    n_us = min(n_us, count - 2, len(usp))
    rows = []
    for e in rng.sample(krp, count - n_us):
        row = dict(
            name=e['name'], code=e['code'], ticker=None, us=False, market=e.get('market', 'KOSPI'),
            quantity=rng.choice([rng.randint(1, 30), rng.randint(31, 500), rng.randint(1, 3)]),
            avg=rng.choice([rng.randint(3_000, 95_000), rng.randint(1_500, 9_500), rng.randint(10_000, 60_000)]),
            rate=gen_rate(rng, decimals), volume=rng.randint(32_000, 9_800_000),
        )
        set_derived(row)
        rows.append(row)
    for e in rng.sample(usp, n_us):
        qty = round(rng.uniform(0.25, 9.75), 2)
        if abs(qty - round(qty)) < 1e-9:
            qty = round(qty + 0.25, 2)
        row = dict(
            name=e['name'], code=None, ticker=e['ticker'], us=True, market='NASDAQ', quantity=qty,
            avg=round(rng.uniform(18.0, 420.0), 2), rate=gen_rate(rng, decimals, -24.0, 68.0),
            volume=rng.randint(150_000, 9_800_000),
        )
        set_derived(row)
        rows.append(row)
    rng.shuffle(rows)
    # 수익률 부호 섞기: 화면마다 최소 2개 양수·2개 음수
    if count >= 4:
        neg = [i for i, r in enumerate(rows) if r['rate'] < 0]
        if len(neg) < 2:
            pos = sorted([i for i, r in enumerate(rows) if r['rate'] > 0], key=lambda i: rows[i]['rate'])
            for i in pos[: 2 - len(neg)]:
                rows[i]['rate'] = -rows[i]['rate']
                set_derived(rows[i])
        pos = [i for i, r in enumerate(rows) if r['rate'] > 0]
        if len(pos) < 2:
            negs = sorted([i for i, r in enumerate(rows) if r['rate'] < 0], key=lambda i: -rows[i]['rate'])
            for i in negs[: 2 - len(pos)]:
                rows[i]['rate'] = -rows[i]['rate']
                set_derived(rows[i])
    return rows


# ───────────────────────────── 테마·폰트·공통 그리기 ─────────────────────────────

def make_theme(name, bg=None):
    if name == 'light':
        return dict(
            name='light', bg=bg or '#f7f8fa', card='#ffffff', border='#e2e8f0', line='#e5e7eb', header='#eef2f7',
            text='#111827', sub='#6b7280', code='#64748b', up='#dc2626', down='#2563eb', accent='#2563eb',
            nav='#ffffff', shadow='#e3e8ef', watermark='#0f172a', wm_alpha=0.075, backdrop='#dfe5ee', vol='#1d4ed8',
            badge={'급등': ('#dc2626', '#ffffff'), '신고가': ('#2563eb', '#ffffff'), '인기': ('#ea580c', '#ffffff'), '수익률 1위': ('#7c3aed', '#ffffff')},
        )
    if name == 'light_cool':
        t = make_theme('light', bg or '#eef2f7')
        t.update(header='#e2e8f0', shadow='#d8e0ea', backdrop='#d3dce8', bg=bg or '#eef2f7')
        return t
    if name == 'dark':
        return dict(
            name='dark', bg=bg or '#0f172a', card='#1e293b', border='#334155', line='#334155', header='#334155',
            text='#cbd5e1', sub='#94a3b8', code='#94a3b8', up='#fb7185', down='#60a5fa', accent='#fbbf24',
            nav='#0b1220', shadow='#0b1220', watermark='#ffffff', wm_alpha=0.07, backdrop='#050912', vol='#fbbf24',
            badge={'급등': ('#e11d48', '#ffffff'), '신고가': ('#3b82f6', '#ffffff'), '인기': ('#f59e0b', '#111827'), '수익률 1위': ('#facc15', '#111827')},
        )
    if name == 'pastel':
        return dict(
            name='pastel', bg=bg or '#f6efe3', card='#fffaf0', border='#e7d8c2', line='#eadfce', header='#efe4d2',
            text='#3b2f2a', sub='#8a7968', code='#8a7968', up='#c2410c', down='#1d6fa5', accent='#9a6b3f',
            nav='#fbf6ec', shadow='#e6d8c3', watermark='#3b2f2a', wm_alpha=0.08, backdrop='#e2d5c1', vol='#8a5a2b',
            badge={'급등': ('#c2410c', '#fff7ed'), '신고가': ('#1d6fa5', '#f0f9ff'), '인기': ('#b45309', '#fffbeb'), '수익률 1위': ('#6d28d9', '#f5f3ff')},
        )
    raise ValueError(name)


def hex_rgb(c):
    c = c.lstrip('#')
    return tuple(int(c[i:i + 2], 16) for i in (0, 2, 4))


def F(kind, size):
    return _font(kind, max(6, int(round(size))))


def tw(d, s, f):
    return d.textlength(s, font=f)


def fit(d, s, kind, size, max_w, min_size=12):
    size = max(int(round(size)), min_size)
    f = F(kind, size)
    while size > min_size and d.textlength(s, font=f) > max_w:
        size -= 1
        f = F(kind, size)
    return f, size


def layout_segs(d, segs, max_w=None):
    sizes = [max(9, int(round(s))) for _, _, s, _ in segs]
    while True:
        fonts = [F(k, sz) for (_, k, _, _), sz in zip(segs, sizes)]
        widths = [d.textlength(t, font=f) for (t, _, _, _), f in zip(segs, fonts)]
        total = sum(widths)
        if max_w is None or total <= max_w:
            return fonts, widths, total
        sc = max_w / total * 0.99
        new_sizes = [max(9, int(sz * sc)) for sz in sizes]
        if new_sizes == sizes:
            return fonts, widths, total
        sizes = new_sizes


def draw_segs(d, x, cy, segs, max_w=None, align='left'):
    fonts, widths, total = layout_segs(d, segs, max_w)
    cx = x if align == 'left' else x - total
    for (t, _, _, color), f, w in zip(segs, fonts, widths):
        d.text((cx, cy), t, font=f, fill=color, anchor='lm')
        cx += w
    return total


def segs_width(d, segs, max_w=None):
    return layout_segs(d, segs, max_w)[2]


LABEL_SETS = {
    'L1': dict(name='종목명', qty='보유수량', avg='평단', rate='수익률', price='현재가', vol='거래량', eval='평가금액'),
    'L2': dict(name='종목', qty='수량', avg='평균단가', rate='손익률', price='현재가', vol='거래량', eval='평가금액'),
    'L3': dict(name='종목명', qty='보유', avg='매입가', rate='수익률', price='현재가', vol='거래량', eval='평가금액'),
    'L4': dict(name='종목', qty='보유주수', avg='매수평균', rate='수익율', price='현재가', vol='거래량', eval='평가금액'),
    'L5': dict(name='종목명', qty='수량', avg='평단', rate='평가손익률', price='현재가', vol='거래량', eval='평가금액'),
}


def style_kinds(spec, theme_name):
    pastel = theme_name == 'pastel'
    num = spec.get('num_kind', 'thin' if pastel else 'serifbold')
    return dict(
        label=spec.get('label_kind', 'pixel11'),
        name=spec.get('name_kind', 'thin' if pastel else 'bold'),
        num=num,
        rate=spec.get('rate_kind', 'light' if pastel else num),
        small=spec.get('small_kind', 'light' if pastel else num),
        title=spec.get('title_kind', 'light' if pastel else 'bold'),
    )


MIX_CYCLE = ('signed', 'arrow', 'paren', 'color')


def fmt_rate(r, decimals, fmt):
    if fmt == 'signed':
        return f"{r:+.{decimals}f}%"
    if fmt == 'arrow':
        return ('▲ ' if r > 0 else '▼ ') + f"{abs(r):.{decimals}f}%"
    if fmt == 'paren':
        return f"+{r:.{decimals}f}%" if r > 0 else f"({abs(r):.{decimals}f}%)"
    if fmt == 'color':
        return f"{abs(r):.{decimals}f}%"
    raise ValueError(fmt)


def rate_draw(row, decimals, fmt, idx=0):
    r = round(row['rate'], decimals)
    eff = MIX_CYCLE[idx % len(MIX_CYCLE)] if fmt == 'mix' else fmt
    return fmt_rate(r, decimals, eff), eff


def fmt_rate_style_list(fmt):
    return ['signed', 'arrow', 'paren', 'color'] if fmt == 'mix' else [fmt]


def banner_spec(kind, bg, fg, accent, h):
    if kind == 'B1':
        return dict(h=h, bg=bg, fg=fg, accent=accent, tag='신규 고객 이벤트',
                    parts=[('수수료 ', 48, 'bold', 'fg'), ('0원', 84, 'black', 'accent')],
                    sub='평생 수수료 혜택 · 지금 시작하세요', cta='혜택 받기')
    if kind == 'B1b':
        return dict(h=h, bg=bg, fg=fg, accent=accent, tag='신규 고객 이벤트',
                    parts=[('수수료 ', 50, 'bold', 'fg'), ('0원', 98, 'black', 'accent')],
                    sub='평생 수수료 0원 · 계좌 개설 3분', cta='혜택 받기')
    if kind == 'B2':
        return dict(h=h, bg=bg, fg=fg, accent=accent, tag='신규 고객 이벤트',
                    parts=[('최대 ', 46, 'bold', 'fg'), ('500만원', 92, 'black', 'accent')],
                    sub='해외주식 거래지원금', cta='지금 신청')
    if kind == 'B3':
        return dict(h=h, bg=bg, fg=fg, accent=accent, tag='신규 고객 이벤트',
                    parts=[('수수료 ', 46, 'bold', 'fg'), ('0원', 86, 'black', 'accent'),
                           ('  최대 ', 40, 'bold', 'fg'), ('500만원', 86, 'black', 'accent')],
                    sub='신규 고객 한정 평생 혜택 · 지금 가입하세요', cta=None)
    raise ValueError(kind)


# ───────────────────────────── 화면 구성 요소 ─────────────────────────────

def nav_metrics(fs):
    return int(round(112 * fs)), int(round(74 * fs))


def draw_status(d, W, spec, theme, fs):
    k = fs
    cy = int(round(36 * k))
    d.text((int(round(44 * k)), cy), spec.get('time', '오후 2:19'), font=F('medium', 27 * k), fill=theme['text'], anchor='lm')
    x = W - int(round(44 * k))
    bw, bh = int(round(46 * k)), int(round(22 * k))
    d.rounded_rectangle([x - bw, cy - bh // 2, x, cy + bh // 2], radius=int(round(6 * k)), outline=theme['text'], width=max(2, int(round(2 * k))))
    d.rounded_rectangle([x - bw + int(round(5 * k)), cy - bh // 2 + int(round(5 * k)), x - int(round(14 * k)), cy + bh // 2 - int(round(5 * k))], radius=int(round(2 * k)), fill=theme['text'])
    d.rounded_rectangle([x + int(round(2 * k)), cy - int(round(5 * k)), x + int(round(5 * k)), cy + int(round(5 * k))], radius=int(round(2 * k)), fill=theme['text'])
    x -= bw + int(round(18 * k))
    for i in range(4):
        hbar = int(round((8 + i * 5) * k))
        bx = x - (4 - i) * int(round(9 * k))
        d.rectangle([bx, cy - hbar // 2, bx + int(round(6 * k)), cy + hbar // 2], fill=theme['text'])
    x -= int(round(48 * k))
    d.text((x, cy), spec.get('net', '5G'), font=F('medium', 24 * k), fill=theme['text'], anchor='rm')


def draw_header(d, W, spec, theme, kinds, fs):
    k = fs
    top = int(round(72 * k))
    tf, _ = fit(d, spec['title'], kinds['title'], 48 * k, W - 2 * MARGIN - int(round(100 * k)), min_size=22)
    d.text((MARGIN, top + int(round(26 * k))), spec['title'], font=tf, fill=theme['text'], anchor='lm')
    y = top + int(round(52 * k))
    if spec.get('sub'):
        sf, _ = fit(d, spec['sub'], 'regular', 25 * k, W - 2 * MARGIN, min_size=14)
        d.text((MARGIN, y + int(round(19 * k))), spec['sub'], font=sf, fill=theme['sub'], anchor='lm')
        y += int(round(40 * k))
    return y


def draw_banner(d, x0, y0, tw_, bspec, theme, fs):
    k = fs
    h = int(round(bspec['h'] * k))
    bg, fg, accent = bspec['bg'], bspec['fg'], bspec['accent']
    d.rounded_rectangle([x0, y0, x0 + tw_, y0 + h], radius=int(round(24 * k)), fill=bg)
    pad_x = int(round(30 * k))
    tag_f = F('bold', 26 * k)
    d.text((x0 + pad_x, y0 + int(round(34 * k))), bspec['tag'], font=tag_f, fill=fg, anchor='lm')
    # CTA 폭 계산
    cta = bspec.get('cta')
    cta_box = None
    if cta:
        cf = F('bold', 25 * k)
        ctw = int(round(d.textlength(cta, font=cf) + 36 * k))
        cth = int(round(54 * k))
        cx1 = x0 + tw_ - int(round(26 * k))
        cx0 = cx1 - ctw
        cta_box = (cx0, y0 + h // 2 - cth // 2, cx1, y0 + h // 2 + cth // 2, cf)
    base_y = y0 + int(round(h * 0.65))
    avail_main = (cta_box[0] - int(round(18 * k)) if cta_box else x0 + tw_ - pad_x) - (x0 + pad_x)
    # 본문 폭 측정 → 필요 시 축소
    scale = 1.0
    for _ in range(3):
        widths = [d.textlength(t, font=F(kind, max(10, int(round(sz * k * scale))))) for t, sz, kind, _ in bspec['parts']]
        total = sum(widths)
        if total <= avail_main:
            break
        scale *= avail_main / total * 0.985
    x = x0 + pad_x
    for (t, sz, kind, ckey), w in zip(bspec['parts'], widths):
        col = fg if ckey == 'fg' else accent
        f = F(kind, max(10, int(round(sz * k * scale))))
        d.text((x, base_y), t, font=f, fill=col, anchor='ls')
        x += w
    if cta_box:
        cx0, cy0, cx1, cy1, cf = cta_box
        d.rounded_rectangle([cx0, cy0, cx1, cy1], radius=(cy1 - cy0) // 2, fill=fg)
        d.text(((cx0 + cx1) // 2, (cy0 + cy1) // 2), cta, font=cf, fill=bg, anchor='mm')
    if bspec.get('sub'):
        sf = F('medium', 24 * k)
        # CTA와 겹치지 않게 최대 폭 제한
        maxw = (cta_box[0] - pad_x - 10 if cta_box else x0 + tw_ - pad_x) - (x0 + pad_x)
        sf, _ = fit(d, bspec['sub'], 'medium', 24 * k, maxw, min_size=12)
        d.text((x0 + pad_x, y0 + h - int(round(22 * k))), bspec['sub'], font=sf, fill=fg, anchor='ls')
    return h


def draw_summary(d, x0, y, tw_, rows, spec, theme, kinds, fs):
    k = fs
    gap = int(round(16 * k))
    cw = (tw_ - 2 * gap) // 3
    ch = int(round(150 * k))
    total_eval = sum(r['eval_amt'] for r in rows)
    cost = sum(r['avg'] * r['quantity'] for r in rows)
    total_pl = total_eval - cost
    total_rate = (total_eval / cost - 1) * 100 if cost else 0.0
    sv = spec['summary_values']
    mode = sv.get('mode', 'rate')
    if mode == 'rate':
        v2 = f"{total_rate:+.2f}%"
        c2 = theme['up'] if total_rate >= 0 else theme['down']
    else:
        v2 = f"{total_pl:+,}원"
        c2 = theme['up'] if total_pl >= 0 else theme['down']
    cards = [
        ('총 평가금액', money(total_eval) + '원', theme['text'], kinds['num']),
        ('총 수익률' if mode == 'rate' else '평가손익', v2, c2, kinds['rate'] if mode == 'rate' else kinds['num']),
        (sv.get('dep_label', '예수금'), money(sv['deposit']) + '원', theme['text'], kinds['num']),
    ]
    for i, (lab, val, col, vk) in enumerate(cards):
        cx = x0 + i * (cw + gap)
        d.rounded_rectangle([cx + 4, y + 6, cx + cw + 4, y + ch + 6], radius=int(round(20 * k)), fill=theme['shadow'])
        d.rounded_rectangle([cx, y, cx + cw, y + ch], radius=int(round(20 * k)), fill=theme['card'], outline=theme['border'], width=max(2, int(round(2 * k))))
        lf, _ = fit(d, lab, kinds['label'], 25 * k, cw - int(round(28 * k)), min_size=12)
        d.text((cx + cw // 2, y + int(round(34 * k))), lab, font=lf, fill=theme['sub'], anchor='mm')
        vf, _ = fit(d, val, vk, 42 * k, cw - int(round(30 * k)), min_size=14)
        d.text((cx + cw // 2, y + int(round(94 * k))), val, font=vf, fill=col, anchor='mm')
    return ch


def draw_nav(base, d, W, H, spec, theme, fs, nav_h):
    k = fs
    top = H - nav_h
    d.rectangle([0, top, W, H], fill=theme['nav'])
    d.line([(0, top), (W, top)], fill=theme['line'], width=max(2, int(round(2 * k))))
    tabs = spec.get('tabs', ['홈', '관심', '잔고', '주문', '전체'])
    active = spec.get('active_tab', 2)
    n = len(tabs)
    for i, t in enumerate(tabs):
        cx = int(round(W * (i + 0.5) / n))
        col = theme['accent'] if i == active else theme['sub']
        if i == active:
            d.rounded_rectangle([cx - int(round(18 * k)), top + int(round(14 * k)), cx + int(round(18 * k)), top + int(round(20 * k))], radius=int(round(3 * k)), fill=theme['accent'])
        kind = 'pixel11' if spec.get('nav_pixel', True) else 'medium'
        d.text((cx, top + nav_h * 0.60), t, font=F(kind, 25 * k), fill=col, anchor='mm')


def add_watermark(base, spec, theme, fs, wm_h, nav_h):
    W, H = base.size
    ov = Image.new('RGBA', base.size, (0, 0, 0, 0))
    g = ImageDraw.Draw(ov)
    txt = spec['watermark']
    kind = 'light' if spec['theme'] == 'pastel' else 'bold'
    f, _ = fit(g, txt, kind, 64 * fs, W - int(round(140 * fs)), min_size=18)
    col = hex_rgb(theme['watermark'])
    alpha = int(round(255 * spec.get('wm_alpha', theme['wm_alpha'])))
    cy = H - nav_h - wm_h // 2
    g.text((W // 2, cy), txt, font=f, fill=col + (alpha,), anchor='mm')
    return Image.alpha_composite(base, ov)


GLARE = {
    'normal': [((203, 213, 225), 26), ((255, 255, 255), 34), ((255, 255, 255), 26)],
    'pastel': [((214, 204, 190), 24), ((255, 255, 255), 36), ((255, 255, 255), 28)],
    'subtle': [((255, 255, 255), 10), ((255, 255, 255), 12), ((255, 255, 255), 8)],
}
GLARE_BANDS = [
    [(0.52, -0.02), (0.95, -0.02), (0.48, 1.02), (0.05, 1.02)],
    [(0.72, -0.02), (0.86, -0.02), (0.40, 1.02), (0.26, 1.02)],
    [(1.00, -0.02), (1.07, -0.02), (0.62, 1.02), (0.55, 1.02)],
]


def apply_glare(img, kind):
    w, h = img.size
    ov = Image.new('RGBA', (w, h), (0, 0, 0, 0))
    g = ImageDraw.Draw(ov)
    for (color, alpha), poly in zip(GLARE[kind], GLARE_BANDS):
        g.polygon([(px * w, py * h) for px, py in poly], fill=color + (alpha,))
    return Image.alpha_composite(img.convert('RGBA'), ov).convert('RGB')


# ───────────────────────────── 카드 그리드 ─────────────────────────────

def card_dims(k, has_ribbon, has_code, extra):
    pad_x = int(round(22 * k))
    pad_top = int(round(18 * k))
    pad_bot = int(round(18 * k))
    ribbon_off = int(round(10 * k))
    ribbon_h = int(round(42 * k))
    ribbon_gap = int(round(6 * k))
    top_block = max(pad_top, ribbon_off + ribbon_h + ribbon_gap) if has_ribbon else pad_top
    name_h = int(round(40 * k))
    code_h = int(round(28 * k)) if has_code else 0
    head_gap = int(round(6 * k))
    lbl_h = int(round(30 * k))
    lbl_gap = int(round(2 * k))
    big_h = int(round(60 * k))
    main_h = lbl_h + lbl_gap + big_h
    slbl_h = int(round(28 * k))
    sval_h = int(round(40 * k))
    sub_h = slbl_h + lbl_gap + sval_h
    extra_gap = int(round(8 * k)) if extra else 0
    extra_h = int(46 * k) if extra else 0
    h = top_block + name_h + code_h + head_gap + main_h + sub_h + extra_gap + extra_h + pad_bot
    return dict(pad_x=pad_x, pad_top=pad_top, pad_bot=pad_bot, ribbon_off=ribbon_off, ribbon_h=ribbon_h, ribbon_gap=ribbon_gap,
                top_block=top_block, name_h=name_h, code_h=code_h, head_gap=head_gap, lbl_h=lbl_h, lbl_gap=lbl_gap,
                big_h=big_h, main_h=main_h, slbl_h=slbl_h, sval_h=sval_h, sub_h=sub_h, extra_gap=extra_gap, extra_h=extra_h, h=h)


def plan_cards(rows, spec):
    n = len(rows)
    infos = [dict(ribbon=None, pill=None, extra=None) for _ in range(n)]
    order = sorted(range(n), key=lambda i: (-rows[i]['rate'], i))
    ribbon_texts = list(spec.get('ribbons', []))
    pill_texts = list(spec.get('pills', []))
    for j, txt in enumerate(ribbon_texts):
        if j < n:
            infos[order[j]]['ribbon'] = txt
    base = len(ribbon_texts)
    for j, txt in enumerate(pill_texts):
        if base + j < n:
            infos[order[base + j]]['pill'] = txt
    extras = spec.get('extras') or {}
    for i in range(n):
        e = extras.get(i) if isinstance(extras, dict) else None
        if e:
            infos[i]['extra'] = e
    return infos


def card_grid_layout(rows, infos, spec, k):
    n = len(rows)
    gap = int(round(16 * k))
    content_w = W_LOGICAL - 2 * MARGIN
    cw = (content_w - gap) // 2
    boxes = []
    y = 0
    i = 0
    while i < n:
        info1 = infos[i]
        d1 = card_dims(k, bool(info1['ribbon']), bool(spec.get('show_code') and rows[i].get('code')), info1['extra'])
        h1 = d1['h']
        boxes.append((MARGIN, y, cw, h1))
        h2 = 0
        if i + 1 < n:
            info2 = infos[i + 1]
            d2 = card_dims(k, bool(info2['ribbon']), bool(spec.get('show_code') and rows[i + 1].get('code')), info2['extra'])
            h2 = d2['h']
            boxes.append((MARGIN + cw + gap, y, cw, h2))
        y += max(h1, h2) + gap
        i += 2
    return boxes, y - gap


def draw_card(d, x0, y0, cw, row, idx, info, spec, theme, kinds, labels, k, decimals, rate_fmt):
    ribbon, pill, extra = info['ribbon'], info['pill'], info['extra']
    has_code = bool(spec.get('show_code') and row.get('code'))
    dm = card_dims(k, bool(ribbon), has_code, extra)
    ch = dm['h']
    d.rounded_rectangle([x0 + int(round(4 * k)), y0 + int(round(6 * k)), x0 + cw + int(round(4 * k)), y0 + ch + int(round(6 * k))], radius=int(round(22 * k)), fill=theme['shadow'])
    d.rounded_rectangle([x0, y0, x0 + cw, y0 + ch], radius=int(round(22 * k)), fill=theme['card'], outline=theme['border'], width=max(2, int(round(2 * k))))
    inner_l = x0 + dm['pad_x']
    inner_r = x0 + cw - dm['pad_x']
    inner_w = inner_r - inner_l
    cy = y0 + dm['top_block']
    if ribbon:
        bx0 = x0 + int(round(10 * k))
        bx1 = x0 + cw - int(round(10 * k))
        by0 = y0 + dm['ribbon_off']
        by1 = by0 + dm['ribbon_h']
        bg, fg = theme['badge'].get(ribbon, ('#334155', '#ffffff'))
        # 양끝 노치가 있는 리본 스트립
        notch = int(round(12 * k))
        d.rounded_rectangle([bx0, by0, bx1, by1], radius=int(round(12 * k)), fill=bg)
        d.polygon([(bx0 - notch // 2, by0 + dm['ribbon_h'] // 2), (bx0 + notch, by0), (bx0 + notch, by1)], fill=bg)
        d.polygon([(bx1 + notch // 2, by0 + dm['ribbon_h'] // 2), (bx1 - notch, by0), (bx1 - notch, by1)], fill=bg)
        rf, _ = fit(d, ribbon, 'bold', 25 * k, (bx1 - bx0) - int(round(26 * k)), min_size=14)
        d.text(((bx0 + bx1) // 2, (by0 + by1) // 2), ribbon, font=rf, fill=fg, anchor='mm')
    # 이름 행 + 배지(pill)
    name_cy = cy + dm['name_h'] // 2
    name_max_w = inner_w
    if pill:
        pf = F('bold', 23 * k)
        ptw = tw(d, pill, pf)
        pill_w = int(round(ptw + 26 * k))
        ph = int(round(36 * k))
        pbg, pfg = theme['badge'].get(pill, ('#334155', '#ffffff'))
        px1 = inner_r
        px0 = px1 - pill_w
        d.rounded_rectangle([px0, name_cy - ph // 2, px1, name_cy + ph // 2], radius=ph // 2, fill=pbg)
        d.text(((px0 + px1) // 2, name_cy), pill, font=pf, fill=pfg, anchor='mm')
        name_max_w = inner_w - pill_w - int(round(10 * k))
    nf, _ = fit(d, row['name'], kinds['name'], 34 * k, name_max_w, min_size=14)
    d.text((inner_l, name_cy), row['name'], font=nf, fill=theme['text'], anchor='lm')
    cy += dm['name_h']
    code_drawn = False
    if has_code:
        d.text((inner_l, cy + dm['code_h'] // 2), row['code'], font=F('medium', 22 * k), fill=theme['code'], anchor='lm')
        code_drawn = True
        cy += dm['code_h']
    cy += dm['head_gap']
    # 핵심 지표: 수량(좌) / 수익률(우)
    left_w = int(round(inner_w * 0.46))
    right_w = inner_w - left_w - int(round(10 * k))
    lf, _ = fit(d, labels['qty'], kinds['label'], 27 * k, left_w, min_size=12)
    d.text((inner_l, cy + dm['lbl_h'] // 2), labels['qty'], font=lf, fill=theme['sub'], anchor='lm')
    rf, _ = fit(d, labels['rate'], kinds['label'], 27 * k, right_w, min_size=12)
    d.text((inner_r, cy + dm['lbl_h'] // 2), labels['rate'], font=rf, fill=theme['sub'], anchor='rm')
    vcy = cy + dm['lbl_h'] + dm['lbl_gap'] + dm['big_h'] // 2
    qtxt = qty_str(row) + '주'
    qf, _ = fit(d, qtxt, kinds['num'], 52 * k, left_w, min_size=16)
    d.text((inner_l, vcy + int(round(2 * k))), qtxt, font=qf, fill=theme['text'], anchor='lm')
    rtxt, _ = rate_draw(row, decimals, rate_fmt, idx)
    rr = round(row['rate'], decimals)
    rcol = theme['up'] if rr > 0 else theme['down']
    rvf, _ = fit(d, rtxt, kinds['rate'], 46 * k, right_w, min_size=16)
    d.text((inner_r, vcy + int(round(2 * k))), rtxt, font=rvf, fill=rcol, anchor='rm')
    cy += dm['main_h']
    # 보조 지표: 평단(좌) / 현재가(우) — 현재가는 distractor
    d.text((inner_l, cy + dm['slbl_h'] // 2), labels['avg'], font=fit(d, labels['avg'], kinds['label'], 25 * k, left_w, min_size=12)[0], fill=theme['sub'], anchor='lm')
    d.text((inner_r, cy + dm['slbl_h'] // 2), labels['price'], font=fit(d, labels['price'], kinds['label'], 25 * k, right_w, min_size=12)[0], fill=theme['sub'], anchor='rm')
    sy = cy + dm['slbl_h'] + dm['lbl_gap'] + dm['sval_h'] // 2
    atxt = avg_str(row) + ('' if row['us'] else '원')
    af, _ = fit(d, atxt, kinds['small'], 32 * k, left_w, min_size=14)
    d.text((inner_l, sy), atxt, font=af, fill=theme['text'], anchor='lm')
    ptxt = price_str(row)
    pf2, _ = fit(d, ptxt, kinds['small'], 32 * k, right_w, min_size=14)
    d.text((inner_r, sy), ptxt, font=pf2, fill=theme['sub'], anchor='rm')
    cy += dm['sub_h']
    dist_q = [ptxt]
    dist_avg = [ptxt]
    if extra:
        ey = cy + dm['extra_gap'] + dm['extra_h'] // 2
        if extra == 'volume':
            vbig = bool(spec.get('volume_big'))
            vkind = 'serifbold' if vbig else kinds['small']
            vsize = 40 * k if vbig else 34 * k
            vcol = spec.get('vol_color') or theme['vol']
            segs = [(labels['vol'] + '  ', kinds['label'], 26 * k, theme['sub']), (money(row['volume']), vkind, vsize, vcol)]
            draw_segs(d, inner_l, ey, segs, inner_w)
            dist_q.append(money(row['volume']))
        else:
            etxt = eval_str(row)
            segs = [(labels['eval'] + '  ', kinds['label'], 26 * k, theme['sub']), (etxt, kinds['small'], 34 * k, theme['text'])]
            draw_segs(d, inner_l, ey, segs, inner_w)
            dist_q.append(etxt)
        cy += dm['extra_gap'] + dm['extra_h']
    dd = {'quantity': dist_q, 'averagePrice': dist_avg}
    return truth_row(row, avg_drawn=True, code_drawn=code_drawn, decimals=decimals, distractors=dd)


# ───────────────────────────── 표 ─────────────────────────────

def table_row_h(k, meta, extra, bump=0):
    pad_top = int(round(14 * k))
    main_h = int(round(46 * k))
    pad_bot = int(round(14 * k))
    if meta:
        gap = int(round(4 * k))
        meta_h = int(round(30 * k))
        base = pad_top + main_h + gap + meta_h + pad_bot
    else:
        base = pad_top + main_h + pad_bot + int(round(8 * k))
    return base + int(round(extra * k)) + int(round(bump))


def table_cols(x0, tw_, k):
    """열 경계는 k와 무관하게 고정 비율, 최대 텍스트 폭도 고정 span에서 뽑는다(겹침 방지)."""
    name_x = x0 + int(round(24 * k))
    name_r = x0 + int(round(tw_ * 0.34))
    qty_l = x0 + int(round(tw_ * 0.37))
    qty_r = x0 + int(round(tw_ * 0.51))
    avg_l = x0 + int(round(tw_ * 0.525))
    avg_r = x0 + int(round(tw_ * 0.75))
    rate_l = x0 + int(round(tw_ * 0.775))
    rate_r = x0 + tw_ - int(round(22 * k))
    return dict(name_x=name_x, name_r=name_r, qty_r=qty_r, avg_r=avg_r, rate_r=rate_r,
                name_w=max(40, name_r - name_x), qty_w=qty_r - qty_l, avg_w=avg_r - avg_l, rate_w=max(40, rate_r - rate_l))


def table_height(rc_list, k, bump=0):
    return int(round(56 * k)) + sum(table_row_h(k, rc['meta'], rc['extra'], bump) for rc in rc_list)


def table_rot_metrics(tcfg, tw_, k, angle, bump=0):
    ch = table_height(tcfg['row_cfg'], k, bump)
    pad = int(round(20 * k))
    lh = ch + 2 * pad
    lw = tw_ + 2 * pad
    arad = math.radians(angle)
    rot_h = lh * math.cos(arad) + lw * math.sin(arad)
    return ch, pad, rot_h


def draw_table(d, x0, y0, tw_, rows, tcfg, theme, kinds, labels, k, decimals, rate_fmt):
    rc_list = tcfg['row_cfg']
    bump = tcfg.get('bump', 0)
    n = len(rows)
    hh = int(round(56 * k))
    ch = table_height(rc_list, k, bump)
    d.rounded_rectangle([x0 + 4, y0 + 6, x0 + tw_ + 4, y0 + ch + 6], radius=int(round(22 * k)), fill=theme['shadow'])
    d.rounded_rectangle([x0, y0, x0 + tw_, y0 + ch], radius=int(round(22 * k)), fill=theme['card'], outline=theme['border'], width=max(2, int(round(2 * k))))
    d.rounded_rectangle([x0, y0, x0 + tw_, y0 + hh], radius=int(round(22 * k)), fill=theme['header'], corners=(True, True, False, False))
    cols = table_cols(x0, tw_, k)
    h_cy = y0 + hh // 2
    for txt, x, anchor, maxw in [
        (labels['name'], cols['name_x'], 'lm', cols['name_w']),
        (labels['qty'], cols['qty_r'], 'rm', cols['qty_w']),
        (labels['avg'], cols['avg_r'], 'rm', cols['avg_w']),
        (labels['rate'], cols['rate_r'], 'rm', cols['rate_w']),
    ]:
        f, _ = fit(d, txt, kinds['label'], 26 * k, maxw, min_size=12)
        d.text((x, h_cy), txt, font=f, fill=theme['sub'], anchor=anchor)
    y = y0 + hh
    truths = []
    for i, (row, rc) in enumerate(zip(rows, rc_list)):
        rh = table_row_h(k, rc['meta'], rc['extra'], bump)
        pad_top = int(round(14 * k))
        main_h = int(round(46 * k))
        if rc['meta']:
            main_cy = y + pad_top + main_h // 2
        else:
            main_cy = y + rh // 2
        nf, _ = fit(d, row['name'], kinds['name'], 35 * k, cols['name_w'], min_size=14)
        d.text((cols['name_x'], main_cy), row['name'], font=nf, fill=theme['text'], anchor='lm')
        qtxt = qty_str(row) + '주'
        qf, _ = fit(d, qtxt, kinds['num'], 34 * k, cols['qty_w'], min_size=14)
        d.text((cols['qty_r'], main_cy), qtxt, font=qf, fill=theme['text'], anchor='rm')
        atxt = avg_str(row) + ('' if row['us'] else '원')
        af, _ = fit(d, atxt, kinds['small'], 34 * k, cols['avg_w'], min_size=14)
        d.text((cols['avg_r'], main_cy), atxt, font=af, fill=theme['text'], anchor='rm')
        rtxt, _ = rate_draw(row, decimals, rate_fmt, i)
        rr = round(row['rate'], decimals)
        rcol = theme['up'] if rr > 0 else theme['down']
        rf, _ = fit(d, rtxt, kinds['rate'], 38 * k, cols['rate_w'], min_size=14)
        d.text((cols['rate_r'], main_cy), rtxt, font=rf, fill=rcol, anchor='rm')
        code_drawn = False
        dist_q, dist_avg = [], []
        if rc['meta']:
            gap = int(round(4 * k))
            meta_h = int(round(30 * k))
            meta_cy = y + pad_top + main_h + gap + meta_h // 2
            segs = []
            if tcfg.get('show_code'):
                ident = row.get('code') or row.get('ticker')
                if ident:
                    if row.get('code'):
                        code_drawn = True
                    segs += [(ident, 'medium', 23 * k, theme['code']), ('  ·  ', 'regular', 22 * k, theme['sub'])]
            segs += [
                (labels['vol'] + ' ', kinds['label'], 24 * k, theme['sub']), (money(row['volume']), 'medium', 24 * k, theme['text']),
                ('  ·  ', 'regular', 22 * k, theme['sub']),
                (labels['price'] + ' ', kinds['label'], 24 * k, theme['sub']), (price_str(row), 'medium', 24 * k, theme['text']),
            ]
            draw_segs(d, cols['name_x'], meta_cy, segs, (x0 + tw_ - int(round(24 * k))) - cols['name_x'])
            dist_q = [money(row['volume']), price_str(row)]
            dist_avg = [price_str(row)]
        if i < n - 1:
            ly = y + rh
            d.line([(x0 + int(round(18 * k)), ly), (x0 + tw_ - int(round(18 * k)), ly)], fill=theme['line'], width=max(1, int(round(1.5 * k))))
        dd = {'quantity': dist_q, 'averagePrice': dist_avg} if dist_q else None
        truths.append(truth_row(row, avg_drawn=True, code_drawn=code_drawn, decimals=decimals, distractors=dd))
        y += rh
    d.rounded_rectangle([x0, y0, x0 + tw_, y0 + ch], radius=int(round(22 * k)), outline=theme['border'], width=max(2, int(round(2 * k))))
    return truths


def paste_rotated_table(base, x0, tw_, center_y, rows, tcfg, theme, kinds, labels, k, decimals, rate_fmt, angle):
    ch = table_height(tcfg['row_cfg'], k, tcfg.get('bump', 0))
    pad = int(round(20 * k))
    layer = Image.new('RGBA', (tw_ + 2 * pad, ch + 2 * pad), (0, 0, 0, 0))
    ld = ImageDraw.Draw(layer)
    truths = draw_table(ld, pad, pad, tw_, rows, tcfg, theme, kinds, labels, k, decimals, rate_fmt)
    rot = layer.rotate(angle, resample=Image.BICUBIC, expand=True)
    cx = x0 + tw_ / 2.0
    px = int(round(cx - rot.width / 2.0))
    py = int(round(center_y - rot.height / 2.0))
    base.alpha_composite(rot, (px, py))
    return truths, rot.size


# ───────────────────────────── 들쭉날쭉 리스트 ─────────────────────────────

def list_dims(k, extra, bump=0):
    pad_top = int(round(14 * k))
    l1 = int(round(48 * k))
    g1 = int(round(6 * k))
    l2 = int(round(42 * k))
    g2 = int(round(6 * k))
    l3 = int(round(34 * k))
    pad_bot = int(round(12 * k))
    return dict(pad_top=pad_top, l1=l1, g1=g1, l2=l2, g2=g2, l3=l3, pad_bot=pad_bot,
                h=pad_top + l1 + g1 + l2 + g2 + l3 + pad_bot + int(round(extra * k)) + int(round(bump)))


def list_height(rows_cfg, k, bump=0):
    return sum(list_dims(k, rc['extra'], bump)['h'] for rc in rows_cfg)


def plan_list(rows, spec):
    n = len(rows)
    order = sorted(range(n), key=lambda i: (-rows[i]['rate'], i))
    badges = {}
    for rank, txt in spec.get('list_badges', []):
        if rank < n:
            badges[order[rank]] = txt
    extras = spec.get('list_extras') or [0] * n
    return [dict(extra=extras[i], badge=badges.get(i)) for i in range(n)]


def draw_list(d, x0, y0, tw_, rows, rcfg, spec, theme, kinds, labels, k, decimals, rate_fmt, bump=0):
    ch = list_height(rcfg, k, bump)
    hh = int(round(50 * k))
    d.rounded_rectangle([x0 + 4, y0 + 6, x0 + tw_ + 4, y0 + ch + 6], radius=int(round(22 * k)), fill=theme['shadow'])
    d.rounded_rectangle([x0, y0, x0 + tw_, y0 + ch], radius=int(round(22 * k)), fill=theme['card'], outline=theme['border'], width=max(2, int(round(2 * k))))
    d.rounded_rectangle([x0, y0, x0 + tw_, y0 + hh], radius=int(round(22 * k)), fill=theme['header'], corners=(True, True, False, False))
    left = x0 + int(round(24 * k))
    right = x0 + tw_ - int(round(24 * k))
    inner_w = right - left
    # 컨테이너 상단 라벨 밴드("보유종목" 대신 정렬/건수 안내 — 숫자 없는 장식)
    d.text((left, y0 + hh // 2), spec.get('list_head', '보유 종목'), font=F(kinds['label'], 25 * k), fill=theme['sub'], anchor='lm')
    hd_f = F(kinds['label'], 23 * k)
    d.text((right, y0 + hh // 2), '수익률순', font=hd_f, fill=theme['sub'], anchor='rm')
    y = y0 + hh
    truths = []
    n = len(rows)
    for i, (row, rc) in enumerate(zip(rows, rcfg)):
        dm = list_dims(k, rc['extra'], bump)
        rh = dm['h']
        cy1 = y + dm['pad_top'] + dm['l1'] // 2
        rtxt, _ = rate_draw(row, decimals, rate_fmt, i)
        rr = round(row['rate'], decimals)
        rcol = theme['up'] if rr > 0 else theme['down']
        rf, _ = fit(d, rtxt, kinds['rate'], 42 * k, int(round(210 * k)), min_size=14)
        rw = tw(d, rtxt, rf)
        d.text((right, cy1), rtxt, font=rf, fill=rcol, anchor='rm')
        badge = rc.get('badge')
        bw = bh = 0
        if badge:
            bf = F('bold', 22 * k)
            bw = int(round(tw(d, badge, bf) + 24 * k))
            bh = int(round(34 * k))
        name_avail = inner_w - rw - int(round(20 * k)) - ((bw + int(round(10 * k))) if badge else 0)
        nf, _ = fit(d, row['name'], kinds['name'], 36 * k, name_avail, min_size=14)
        d.text((left, cy1), row['name'], font=nf, fill=theme['text'], anchor='lm')
        if badge:
            xcur = left + tw(d, row['name'], nf) + int(round(10 * k))
            bbg, bfg = theme['badge'].get(badge, ('#334155', '#ffffff'))
            d.rounded_rectangle([xcur, cy1 - bh // 2, xcur + bw, cy1 + bh // 2], radius=bh // 2, fill=bbg)
            d.text((xcur + bw // 2, cy1), badge, font=bf, fill=bfg, anchor='mm')
        # 2행: 보유수량 | 평단 | 평가금액
        cy2 = y + dm['pad_top'] + dm['l1'] + dm['g1'] + dm['l2'] // 2
        g1 = [(labels['qty'] + ' ', kinds['label'], 25 * k, theme['sub']), (qty_str(row) + '주', kinds['num'], 36 * k, theme['text'])]
        g2 = [(labels['avg'] + ' ', kinds['label'], 25 * k, theme['sub']), (avg_str(row) + ('' if row['us'] else '원'), kinds['small'], 34 * k, theme['text'])]
        g3 = [(labels['eval'] + ' ', kinds['label'], 24 * k, theme['sub']), (eval_str(row), kinds['small'], 32 * k, theme['text'])]
        w1max = int(round(tw_ * 0.31))
        w2max = int(round(tw_ * 0.28))
        w3max = int(round(tw_ * 0.30))
        draw_segs(d, left, cy2, g1, w1max)
        draw_segs(d, x0 + int(round(tw_ * 0.355)), cy2, g2, w2max)
        draw_segs(d, right, cy2, g3, w3max, align='right')
        # 3행: 코드 · 거래량 · 현재가 (전부 distractor / codeVisible)
        cy3 = y + dm['pad_top'] + dm['l1'] + dm['g1'] + dm['l2'] + dm['g2'] + dm['l3'] // 2
        code_drawn = False
        segs = []
        if spec.get('show_code'):
            ident = row.get('code') or row.get('ticker')
            if ident:
                if row.get('code'):
                    code_drawn = True
                segs += [(ident, 'medium', 23 * k, theme['code']), ('  ·  ', 'regular', 22 * k, theme['sub'])]
        segs += [
            (labels['vol'] + ' ', kinds['label'], 23 * k, theme['sub']), (money(row['volume']), 'medium', 23 * k, theme['text']),
            ('  ·  ', 'regular', 22 * k, theme['sub']),
            (labels['price'] + ' ', kinds['label'], 23 * k, theme['sub']), (price_str(row), 'medium', 23 * k, theme['text']),
        ]
        draw_segs(d, left, cy3, segs, inner_w)
        if i < n - 1:
            ly = y + rh
            d.line([(x0 + int(round(18 * k)), ly), (x0 + tw_ - int(round(18 * k)), ly)], fill=theme['line'], width=max(1, int(round(1.5 * k))))
        dd = {'quantity': [money(row['volume']), price_str(row), eval_str(row)], 'averagePrice': [price_str(row)]}
        truths.append(truth_row(row, avg_drawn=True, code_drawn=code_drawn, decimals=decimals, distractors=dd))
        y += rh
    d.rounded_rectangle([x0, y0, x0 + tw_, y0 + ch], radius=int(round(22 * k)), outline=theme['border'], width=max(2, int(round(2 * k))))
    return truths


# ───────────────────────────── 스케일 자동 맞춤 ─────────────────────────────

def choose_k(need_fn, k_max, avail, steps=44, min_ratio=0.6):
    for i in range(steps + 1):
        s = 1.0 - (1.0 - min_ratio) * i / steps
        k = k_max * s
        if need_fn(k) <= avail:
            return k
    return k_max * min_ratio


# ───────────────────────────── 20장 명세 ─────────────────────────────

def T(extras, meta=True):
    return [dict(meta=meta, extra=e) for e in extras]


SPECS = [
    dict(idx=1, broker='kiwoom', size=(1080, 2340), layout='cards', theme='light', n=10, us_ratio=0.2, fs=1.0, s_max=1.08,
         title='보유종목', sub='위탁계좌 · 10종목', time='오후 2:19', labels='L1', label_kind='pixel11', decimals=2, rate_fmt='mix',
         show_code=True, ribbons=['수익률 1위', '급등'], pills=['신고가', '인기'],
         extras={0: 'volume', 2: 'volume', 3: 'volume', 5: 'volume', 6: 'volume', 8: 'volume', 9: 'volume'},
         volume_big=True, watermark='키움증권', glare=True, rotate={'whole': 2.3}, jpeg=None,
         tabs=['홈', '관심', '잔고', '주문', '전체'], active_tab=2),

    dict(idx=2, broker='samsung', size=(1080, 2400), layout='table', theme='light_cool', bg='#eef2f7', n=8, us_ratio=0.0, fs=1.0, s_max=1.3,
         title='보유종목', sub='계좌 110-123456 · 2026-12-23 10:24 기준', time='오전 10:24', labels='L2', label_kind='serif', decimals=2, rate_fmt='paren',
         show_code=False, rows=T([8, 28, 14, 34, 4, 24, 16, 38]), summary=True,
         summary_values=dict(mode='rate', deposit=3_420_000, dep_label='예수금'), banner=None,
         watermark='삼성증권', glare=True, rotate=None, jpeg=(48, 0.5), nav_pixel=False,
         tabs=['홈', '투자', '잔고', '주문', '메뉴'], active_tab=2),

    dict(idx=3, broker='miraeasset', size=(1170, 2532), layout='cards', theme='light', n=8, us_ratio=0.0, fs=1.0, s_max=1.2,
         title='보유종목', sub='미래에셋 MTS · 8종목', time='오후 3:07', labels='L3', label_kind='pixel9', decimals=1, rate_fmt='arrow',
         show_code=False, ribbons=['수익률 1위', '급등'], pills=['신고가', '인기'],
         extras={0: 'volume', 1: 'volume', 3: 'volume', 5: 'volume', 6: 'volume'}, volume_big=True,
         banner=banner_spec('B1b', '#1d4ed8', '#ffffff', '#fde047', 178), summary=False,
         watermark=None, glare=True, rotate=None, jpeg=None,
         tabs=['홈', '관심', '잔고', '주문', '전체'], active_tab=2),

    dict(idx=4, broker='nh', size=(1080, 2340), layout='cards', theme='dark', bg='#0f172a', n=8, us_ratio=0.0, fs=1.0, s_max=1.18,
         title='보유종목', sub='나무 · 투자현황', time='오후 1:48', labels='L2', label_kind='pixel11', decimals=2, rate_fmt='color',
         show_code=False, ribbons=['수익률 1위', '급등'], pills=['신고가', '인기'],
         extras={0: 'volume', 2: 'volume', 3: 'volume', 4: 'volume', 6: 'volume'}, volume_big=True,
         banner=None, summary=False, watermark='NH투자증권 나무', glare=True, rotate=None, jpeg=(50, 0.45),
         tabs=['홈', '관심', '잔고', '주문', '전체'], active_tab=2),

    dict(idx=5, broker='toss', size=(900, 2000), layout='cards', theme='pastel', bg='#f6efe3', n=6, us_ratio=0.0, fs=1.12, s_max=1.42,
         title='보유 종목', sub='토스증권 · 6종목', time='오전 9:12', labels='L3', label_kind='pixel11', decimals=1, rate_fmt='arrow',
         show_code=False, ribbons=['수익률 1위', '급등'], pills=['신고가'],
         extras={0: 'volume', 2: 'eval', 3: 'volume', 5: 'eval'}, volume_big=False,
         banner=None, summary=False, watermark='토스증권', glare=True, rotate=None, jpeg=None,
         tabs=['홈', '종목', '잔고', '주문', '전체'], active_tab=2),

    dict(idx=6, broker='shinhan', size=(1080, 2340), layout='cards', theme='light', n=8, us_ratio=0.0, fs=0.97, s_max=1.12,
         title='보유종목', sub='전체 8종목 · 위탁계좌', time='오후 2:19', labels='L1', label_kind='pixel9', decimals=2, rate_fmt='mix',
         show_code=True, ribbons=['수익률 1위', '급등'], pills=['신고가'],
         extras={0: 'volume', 2: 'eval', 4: 'volume', 6: 'eval'}, volume_big=False,
         banner=banner_spec('B1', '#fbbf24', '#1f2937', '#b91c1c', 150), summary=True,
         summary_values=dict(mode='pl', deposit=2_180_000, dep_label='주문가능금액'),
         watermark='신한 SOL증권', glare=True, rotate=None, jpeg=None,
         tabs=['홈', '관심', '잔고', '주문', '전체'], active_tab=2),

    dict(idx=7, broker='hantu', size=(1170, 2532), layout='table', theme='dark', bg='#111827', n=9, us_ratio=0.0, fs=1.0, s_max=1.22,
         title='투자현황', sub='계좌 1532-0000000', time='오후 4:48', labels='L4', label_kind='pixel11', decimals=2, rate_fmt='signed',
         show_code=False, rows=T([10, 30, 16, 36, 8, 26, 14, 34, 20]), summary=True,
         summary_values=dict(mode='rate', deposit=5_600_000, dep_label='예수금'), banner=None,
         watermark='한국투자증권', glare=True, rotate=None, jpeg=(52, 0.5),
         tabs=['홈', '관심', '잔고', '주문', '전체'], active_tab=2),

    dict(idx=8, broker='kb', size=(720, 1600), layout='cards', theme='light', n=6, us_ratio=0.0, fs=1.28, s_max=1.25,
         title='보유종목', sub='KB모바일증권', time='오전 11:05', labels='L2', label_kind='serif', decimals=1, rate_fmt='paren',
         show_code=True, ribbons=['급등', '인기'], pills=['신고가'],
         extras={1: 'volume', 4: 'eval'}, volume_big=False,
         banner=None, summary=False, watermark=None, glare=True, rotate=None, jpeg=None, nav_pixel=False,
         tabs=['홈', '투자', '잔고', '주문', '메뉴'], active_tab=2),

    dict(idx=9, broker='hanwha', size=(1080, 2400), layout='list', theme='light', n=7, us_ratio=0.0, fs=1.0, s_max=1.1,
         title='보유종목', sub='계좌 110-123456 · 7종목', time='오후 2:41', labels='L1', label_kind='pixel11', decimals=2, rate_fmt='mix',
         show_code=True, list_extras=[30, 0, 42, 8, 26, 0, 36], list_badges=[(0, '수익률 1위'), (1, '급등'), (3, '인기')],
         banner=banner_spec('B1', '#0f766e', '#ecfeff', '#fde047', 150), summary=True,
         summary_values=dict(mode='rate', deposit=4_050_000, dep_label='예수금'),
         watermark='한화투자증권', glare=True, rotate={'whole': 2.5}, jpeg=None,
         tabs=['홈', '관심', '잔고', '주문', '전체'], active_tab=2),

    dict(idx=10, broker='db', size=(900, 2000), layout='table', theme='pastel', bg='#f3ede2', n=6, us_ratio=0.0, fs=1.12, s_max=1.25,
         title='투자현황', sub='DB모바일증권 · 6종목', time='오전 9:48', labels='L3', label_kind='serif', name_kind='thin', num_kind='light',
         rate_kind='light', small_kind='light', decimals=2, rate_fmt='paren', show_code=False,
         rows=T([16, 36, 8, 30, 14, 40]), summary=True,
         summary_values=dict(mode='pl', deposit=1_250_000, dep_label='예수금'), banner=None,
         watermark=None, glare=True, rotate={'partial': 2.2}, jpeg=None, nav_pixel=False,
         tabs=['홈', '투자', '잔고', '주문', '메뉴'], active_tab=2),

    dict(idx=11, broker='kakaopay', size=(1080, 2340), layout='cards', theme='dark', bg='#111827', n=6, us_ratio=0.33, fs=1.0, s_max=1.38,
         title='내 투자', sub='카카오페이증권 · 6종목', time='오후 5:02', labels='L2', label_kind='pixel9', decimals=1, rate_fmt='arrow',
         show_code=False, ribbons=['수익률 1위', '급등'], pills=['인기'],
         extras={0: 'volume', 2: 'eval', 3: 'volume', 5: 'eval'}, volume_big=False,
         banner=banner_spec('B2', '#f59e0b', '#111827', '#7c2d12', 178), summary=False,
         watermark='카카오페이증권', glare=True, rotate=None, jpeg=(52, 0.4),
         tabs=['홈', '관심', '잔고', '주문', '전체'], active_tab=2),

    dict(idx=12, broker='ebest', size=(1170, 2532), layout='table', theme='light', n=10, us_ratio=0.0, fs=1.0, s_max=1.25,
         title='보유종목', sub='위탁계좌 · 10종목', time='오전 9:31', labels='L4', label_kind='pixel11', decimals=2, rate_fmt='mix',
         show_code=True, rows=T([8, 26, 12, 30, 6, 22, 14, 28, 10, 24]), summary=True,
         summary_values=dict(mode='rate', deposit=860_000, dep_label='주문가능금액'), banner=None,
         watermark='이베스트투자증권', glare=True, rotate=None, jpeg=(46, 0.6),
         tabs=['홈', '관심', '잔고', '주문', '전체'], active_tab=2),

    dict(idx=13, broker='other', size=(1080, 2400), layout='cards', theme='pastel', bg='#f7efe8', n=12, us_ratio=0.0, fs=1.0, s_max=1.0,
         title='보유 종목', sub='증권앱 · 12종목', time='오후 12:26', labels='L5', label_kind='pixel11', name_kind='thin', num_kind='thin',
         rate_kind='light', small_kind='light', decimals=1, rate_fmt='mix', show_code=False,
         ribbons=['수익률 1위', '급등'], pills=['신고가', '인기'],
         extras={0: 'volume', 2: 'volume', 4: 'volume', 6: 'volume', 8: 'volume', 10: 'volume'}, volume_big=False,
         banner=banner_spec('B2', '#6d28d9', '#fef3c7', '#fde047', 178), summary=False,
         watermark=None, glare=True, rotate=None, jpeg=None,
         tabs=['홈', '관심', '잔고', '주문', '전체'], active_tab=2),

    dict(idx=14, broker='kiwoom', size=(1080, 2340), layout='cards', theme='light', n=9, us_ratio=0.0, fs=1.0, s_max=1.0,
         title='보유종목', sub='영웅문 · 거래량 강조', time='오후 2:19', labels='L2', label_kind='pixel11', decimals=2, rate_fmt='mix',
         show_code=False, ribbons=['수익률 1위', '급등'], pills=['신고가', '인기'],
         extras={i: 'volume' for i in range(9)}, volume_big=True,
         banner=banner_spec('B3', '#dc2626', '#ffffff', '#fde047', 178), summary=False,
         watermark='키움증권', glare=True, rotate=None, jpeg=(44, 0.55),
         tabs=['홈', '관심', '잔고', '주문', '전체'], active_tab=2),

    dict(idx=15, broker='samsung', size=(720, 1600), layout='table', theme='light_cool', bg='#eef2f7', n=5, us_ratio=0.0, fs=1.3, s_max=1.22,
         title='보유종목', sub='삼성증권 MTS', time='오전 10:24', labels='L2', label_kind='pixel11', decimals=2, rate_fmt='paren',
         show_code=False, rows=T([14, 34, 6, 28, 18]), summary=True,
         summary_values=dict(mode='rate', deposit=2_300_000, dep_label='예수금'), banner=None,
         watermark='삼성증권', glare=True, rotate=None, jpeg=None,
         tabs=['홈', '관심', '잔고', '주문', '전체'], active_tab=2),

    dict(idx=16, broker='miraeasset', size=(1080, 2400), layout='cards', theme='dark', bg='#0f172a', n=8, us_ratio=0.25, fs=1.0, s_max=1.2,
         title='보유종목', sub='미래에셋 MTS · 8종목', time='오후 3:07', labels='L1', label_kind='pixel11', decimals=1, rate_fmt='arrow',
         show_code=False, ribbons=['수익률 1위', '급등'], pills=['신고가'],
         extras={0: 'volume', 1: 'volume', 3: 'volume', 5: 'volume', 6: 'volume'}, volume_big=True,
         banner=banner_spec('B2', '#2dd4bf', '#0f172a', '#9f1239', 178), summary=False,
         watermark='미래에셋증권', glare=True, rotate=None, jpeg=None,
         tabs=['홈', '관심', '잔고', '주문', '전체'], active_tab=2),

    dict(idx=17, broker='nh', size=(1080, 2340), layout='list', theme='light', n=8, us_ratio=0.0, fs=1.0, s_max=1.1,
         title='투자현황', sub='나무 · 8종목', time='오후 1:48', labels='L5', label_kind='pixel9', decimals=2, rate_fmt='mix',
         show_code=True, list_extras=[16, 0, 26, 6, 20, 0, 24, 8],
         list_badges=[(0, '수익률 1위'), (1, '급등'), (3, '인기')],
         banner=None, summary=True, summary_values=dict(mode='pl', deposit=3_750_000, dep_label='주문가능금액'),
         watermark='NH투자증권 나무', glare=True, rotate=None, jpeg=(50, 0.5),
         tabs=['홈', '관심', '잔고', '주문', '전체'], active_tab=2),

    dict(idx=18, broker='toss', size=(900, 2000), layout='cards', theme='pastel', bg='#f4efe6', n=7, us_ratio=0.0, fs=1.12, s_max=1.2,
         title='보유 종목', sub='토스증권 · 7종목', time='오전 9:12', labels='L4', label_kind='pixel11', name_kind='thin', num_kind='thin',
         rate_kind='light', small_kind='light', decimals=2, rate_fmt='signed', show_code=False,
         ribbons=['수익률 1위', '급등'], pills=['인기', '신고가'],
         extras={0: 'volume', 1: 'volume', 2: 'eval', 3: 'volume', 4: 'eval', 5: 'volume', 6: 'eval'}, volume_big=False,
         banner=None, summary=False, watermark='토스증권', glare=True, rotate=None, jpeg=None,
         tabs=['홈', '종목', '잔고', '주문', '전체'], active_tab=2),

    dict(idx=19, broker='shinhan', size=(720, 1600), layout='table', theme='light', n=6, us_ratio=0.0, fs=1.3, s_max=1.25,
         title='보유종목', sub='SOL증권 · 6종목', time='오후 2:19', labels='L1', label_kind='pixel11', decimals=2, rate_fmt='signed',
         show_code=True, rows=T([10, 30, 14, 34, 8, 26]), summary=True,
         summary_values=dict(mode='rate', deposit=1_920_000, dep_label='예수금'),
         banner=banner_spec('B1', '#0e7490', '#ffffff', '#fde047', 160), watermark=None, glare=True,
         rotate={'whole': 2.5}, jpeg=None,
         tabs=['홈', '관심', '잔고', '주문', '전체'], active_tab=2),

    dict(idx=20, broker='hantu', size=(1080, 2340), layout='table', theme='dark', bg='#111827', n=7, us_ratio=0.0, fs=1.0, s_max=1.2,
         title='투자현황', sub='한국투자증권 MTS', time='오후 4:48', labels='L3', label_kind='pixel11', decimals=2, rate_fmt='paren',
         show_code=True, rows=T([10, 28, 14, 34, 6, 24, 18]), summary=True,
         summary_values=dict(mode='pl', deposit=2_740_000, dep_label='예수금'), banner=None,
         watermark='한국투자증권', glare=True, rotate={'partial': 2.2}, jpeg=(48, 0.5),
         tabs=['홈', '관심', '잔고', '주문', '전체'], active_tab=2),
]


# ───────────────────────────── 렌더링 ─────────────────────────────

def build_notes(spec, theme_name, k_used, layout_meta):
    parts = []
    layout = spec['layout']
    n = spec['n']
    if layout == 'cards':
        parts.append(f"2열 카드 그리드 {n}장")
        if spec.get('ribbons') or spec.get('pills'):
            parts.append(f"리본 {len(spec.get('ribbons', []))}·배지 {len(spec.get('pills', []))}")
        if spec.get('summary'):
            parts.append('상단 요약 카드 3개')
        if spec.get('extras'):
            nvol = sum(1 for v in spec['extras'].values() if v == 'volume')
            neval = sum(1 for v in spec['extras'].values() if v == 'eval')
            if spec.get('volume_big'):
                parts.append(f"거래량 큰 숫자 {nvol}장")
            else:
                parts.append(f"거래량 {nvol}·평가금액 {neval} 추가줄(카드 높이 들쭉날쭉)")
    elif layout == 'table':
        parts.append(f"상단 요약 카드 3개 + 하단 표 {n}행(행 높이 들쭉날쭉)")
        if spec.get('show_code'):
            parts.append('표 각주에 종목코드 표시')
    elif layout == 'list':
        parts.append(f"상단 요약 카드 3개 + 들쭉날쭉 리스트 {n}행")
        parts.append(f"인라인 배지 {len(spec.get('list_badges', []))}")
    if spec.get('banner'):
        parts.append(f"상단 프로모션 배너({spec['banner']['tag']}·{''.join(t for t, *_ in spec['banner']['parts']).strip()})")
    theme_label = {'light': '라이트', 'light_cool': '라이트 쿨', 'dark': '다크 테마', 'pastel': '파스텔/베이지 얇은 글씨'}[theme_name]
    parts.append(theme_label)
    parts.append(f"라벨 {spec.get('label_kind', 'pixel11')}/본문 {spec.get('title_kind', 'thin' if theme_name == 'pastel' else 'bold')}·숫자 {spec.get('num_kind', 'thin' if theme_name == 'pastel' else 'serifbold')}")
    parts.append('세미그레이 광택+대각선 글레어')
    if spec.get('watermark'):
        parts.append(f"워터마크 '{spec['watermark']}'")
    rot = spec.get('rotate')
    if rot and 'whole' in rot:
        parts.append(f"전체 {rot['whole']}° 회전")
    if rot and 'partial' in rot:
        parts.append(f"표 부분 {rot['partial']}° 회전")
    if spec.get('jpeg'):
        q, bl = spec['jpeg']
        parts.append(f"JPEG q{q}+블러 {bl}")
    else:
        parts.append('PNG')
    parts.append(f"수익률 표기 {spec['rate_fmt']}·소수 {spec['decimals']}자리")
    if layout_meta.get('k'):
        parts.append(f"자동맞춤 배율 {layout_meta['k']:.2f}")
    return '; '.join(parts)


def render_sample(spec, rng, krp, usp):
    idx = spec['idx']
    sid = f'adv-c-{idx:03d}'
    nw, nh = spec['size']
    H = int(round(W_LOGICAL * nh / nw))
    fs = spec.get('fs', 1.0)
    theme_name = spec['theme']
    theme = make_theme(theme_name, spec.get('bg'))
    kinds = style_kinds(spec, theme_name)
    labels = LABEL_SETS[spec['labels']]
    decimals = spec['decimals']
    rate_fmt = spec['rate_fmt']
    rows = make_rows(rng, krp, usp, spec['n'], spec.get('us_ratio', 0.0), decimals)
    layout = spec['layout']
    nav_h, wm_h = nav_metrics(fs)

    base = Image.new('RGBA', (W_LOGICAL, H), theme['bg'])
    d = ImageDraw.Draw(base)
    draw_status(d, W_LOGICAL, spec, theme, fs)
    y = draw_header(d, W_LOGICAL, spec, theme, kinds, fs) + int(round(8 * fs))
    if layout == 'list':
        rows.sort(key=lambda r: -r['rate'])  # 리스트 헤더의 '수익률순' 문구와 실제 순서 일치
    gap = int(round(14 * fs))
    if spec.get('banner'):
        y += draw_banner(d, MARGIN, y, W_LOGICAL - 2 * MARGIN, spec['banner'], theme, fs) + gap
    if spec.get('summary'):
        y += draw_summary(d, MARGIN, y, W_LOGICAL - 2 * MARGIN, rows, spec, theme, kinds, fs) + gap
    bottom_limit = H - nav_h - (wm_h if spec.get('watermark') else 0) - int(round(14 * fs))
    content_top = y
    avail = bottom_limit - content_top
    tw_ = W_LOGICAL - 2 * MARGIN
    layout_meta = {}

    if layout == 'cards':
        infos = plan_cards(rows, spec)
        k_max = fs * spec.get('s_max', 1.08)

        def need(kk):
            return card_grid_layout(rows, infos, spec, kk)[1]

        k = choose_k(need, k_max, avail)
        boxes, total = card_grid_layout(rows, infos, spec, k)
        leftover = max(0, avail - total)
        n_rows = (len(rows) + 1) // 2
        extra_gap = 0
        if n_rows > 1:
            extra_gap = max(0, min((leftover * 55 // 100) // (n_rows - 1), int(round(34 * k))))
        top_off = max(0, (leftover - extra_gap * (n_rows - 1)) // 2)
        layout_meta['k'] = k
        truths = []
        for i, (row, info, (bx, by, cw, bh)) in enumerate(zip(rows, infos, boxes)):
            y_abs = content_top + top_off + by + (i // 2) * extra_gap
            truths.append(draw_card(d, bx, y_abs, cw, row, i, info, spec, theme, kinds, labels, k, decimals, rate_fmt))
        layout_meta['used_h'] = total
        layout_meta['avail'] = avail
        layout_meta['top_off'] = top_off
        layout_meta['extra_gap'] = extra_gap

    elif layout == 'table':
        tcfg = dict(show_code=spec.get('show_code', False), row_cfg=spec['rows'], bump=0)
        rot = spec.get('rotate')
        k_max = fs * spec.get('s_max', 1.1)
        n = len(rows)
        if rot and 'partial' in rot:
            angle = rot['partial']
            m = int(round(8 * fs))

            def rot_span(kk, bb):
                _, _, rh = table_rot_metrics(tcfg, tw_, kk, angle, bb)
                return int(math.ceil(rh)) + 2 * m

            k = choose_k(lambda kk: rot_span(kk, 0), k_max, avail)
            used = rot_span(k, 0)
            cap = int(round(28 * k))
            bump = max(0, min((avail - used) // n, cap)) if used <= avail else 0
            while bump > 0 and rot_span(k, bump) > avail:
                bump = int(bump * 0.9)
            used_final = rot_span(k, bump)
            top_off = max(0, int((avail - used_final) * 0.40))
            tcfg['bump'] = bump
            ch, pad, rot_h = table_rot_metrics(tcfg, tw_, k, angle, bump)
            center_y = content_top + top_off + m + rot_h / 2.0
            truths, rsize = paste_rotated_table(base, MARGIN, tw_, center_y, rows, tcfg, theme, kinds, labels, k, decimals, rate_fmt, angle)
            layout_meta.update(k=k, used_h=used_final, avail=avail, bump=bump, top_off=top_off, rot_size=rsize)
            d = ImageDraw.Draw(base)
        else:
            k = choose_k(lambda kk: table_height(tcfg['row_cfg'], kk, 0), k_max, avail)
            used = table_height(tcfg['row_cfg'], k, 0)
            cap = int(round(28 * k))
            bump = max(0, min((avail - used) // n, cap)) if used <= avail else 0
            tcfg['bump'] = bump
            used2 = table_height(tcfg['row_cfg'], k, bump)
            top_off = max(0, int((avail - used2) * 0.40))
            truths = draw_table(d, MARGIN, content_top + top_off, tw_, rows, tcfg, theme, kinds, labels, k, decimals, rate_fmt)
            layout_meta.update(k=k, used_h=used2, avail=avail, bump=bump, top_off=top_off)

    elif layout == 'list':
        rcfg = plan_list(rows, spec)
        k_max = fs * spec.get('s_max', 1.1)
        n = len(rows)
        k = choose_k(lambda kk: list_height(rcfg, kk, 0), k_max, avail)
        used = list_height(rcfg, k, 0)
        cap = int(round(32 * k))
        bump = max(0, min((avail - used) // n, cap)) if used <= avail else 0
        used2 = list_height(rcfg, k, bump)
        top_off = max(0, int((avail - used2) * 0.40))
        truths = draw_list(d, MARGIN, content_top + top_off, tw_, rows, rcfg, spec, theme, kinds, labels, k, decimals, rate_fmt, bump=bump)
        layout_meta.update(k=k, used_h=used2, avail=avail, bump=bump, top_off=top_off)

    else:
        raise ValueError(layout)

    if spec.get('watermark'):
        base = add_watermark(base, spec, theme, fs, wm_h, nav_h)
        d = ImageDraw.Draw(base)
    draw_nav(base, d, W_LOGICAL, H, spec, theme, fs, nav_h)

    if spec.get('glare', True):
        gkind = 'normal' if theme_name in ('light', 'light_cool') else ('pastel' if theme_name == 'pastel' else 'subtle')
        rgb_img = apply_glare(base.convert('RGB'), gkind)
    else:
        rgb_img = base.convert('RGB')

    native = rgb_img.resize((nw, nh), Image.LANCZOS)
    rot = spec.get('rotate')
    if rot and 'whole' in rot:
        ang = rot['whole']
        backdrop = theme['backdrop']
        rimg = native.rotate(ang, resample=Image.BICUBIC, expand=True, fillcolor=backdrop)
        sc = min((nw * 0.985) / rimg.width, (nh * 0.985) / rimg.height)
        rimg = rimg.resize((max(1, int(round(rimg.width * sc))), max(1, int(round(rimg.height * sc)))), Image.LANCZOS)
        canvas = Image.new('RGB', (nw, nh), backdrop)
        canvas.paste(rimg, ((nw - rimg.width) // 2, (nh - rimg.height) // 2))
        native = canvas

    ext = 'jpg' if spec.get('jpeg') else 'png'
    img_path = os.path.join(OUT_DIR, f'{sid}.{ext}')
    if spec.get('jpeg'):
        q, blur = spec['jpeg']
        native = native.filter(ImageFilter.GaussianBlur(radius=blur))
        native.save(img_path, format='JPEG', quality=q, optimize=True)
    else:
        native.save(img_path, format='PNG', optimize=True)

    tags = ['adversarial', 'agent-c', 'layout-destruction', layout, theme_name, f'rate-{rate_fmt}', 'glare']
    if layout == 'cards':
        tags += ['card-grid', 'ragged-rows']
    if spec.get('summary'):
        tags += ['summary3']
    if layout == 'table':
        tags += ['summary3-table', 'ragged-rows']
    if layout == 'list':
        tags += ['summary3-list', 'ragged-rows']
    if spec.get('ribbons') or spec.get('pills') or spec.get('list_badges'):
        tags += ['ribbon-badge']
    if spec.get('watermark'):
        tags += ['watermark']
    if spec.get('banner'):
        tags += ['promo-banner']
        if spec['banner']['h'] >= 175:
            tags += ['banner-big-number']
    if spec.get('jpeg'):
        tags += ['jpeg', 'blur']
    if spec.get('rotate'):
        tags += ['rotated-whole' if 'whole' in spec['rotate'] else 'rotated-partial']
    if spec.get('volume_big') or (layout in ('table', 'list')):
        tags += ['volume-trap']
    if theme_name == 'pastel':
        tags += ['pastel-thin']
    if spec.get('extras') or layout in ('table', 'list'):
        tags += ['distractors']

    truth = {
        'id': sid,
        'broker': spec['broker'],
        'app': BROKER_APPS[spec['broker']],
        'screen': spec['title'],
        'image': f'{sid}.{ext}',
        'synthetic': True,
        'source': 'adversarial-v1 agent-c 레이아웃/가독성 파괴(억지 구조)',
        'notes': build_notes(spec, theme_name, layout_meta.get('k'), layout_meta),
        'tags': tags,
        'rows': truths,
    }
    write_sample(OUT_DIR, sid, img_path, truth)
    return sid, truth, layout_meta


def main():
    krp, usp = build_pools()
    rng = random.Random(SEED)
    os.makedirs(OUT_DIR, exist_ok=True)
    total_rows = 0
    summary_lines = []
    for spec in SPECS:
        sid, truth, meta = render_sample(spec, rng, krp, usp)
        total_rows += len(truth['rows'])
        k = meta.get('k', 0)
        used = meta.get('used_h', 0)
        avail = meta.get('avail', 0)
        line = f"{sid} {spec['broker']:10s} {spec['size'][0]}x{spec['size'][1]} {spec['layout']:5s} {spec['theme']:9s} rows={len(truth['rows']):2d} k={k:.3f} content={used}/{avail}"
        summary_lines.append(line)
        print(line)
    print(f"생성 {len(SPECS)}샘플 → {OUT_DIR} (총 {total_rows}행)")


if __name__ == '__main__':
    sys.exit(main())
