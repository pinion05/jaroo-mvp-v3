#!/usr/bin/env python3
"""adversarial-v1 agent-d — "라벨·형식 다양성 + 미국주식" 합성 MTS 20장.

- 라벨 동의어(평단/수량/수익률/종목명)를 화면마다 다르게 섞는다.
- 미국주식 9화면(단독 6 + 한미 혼합 3): $ 가격, 영문 종목명+티커, 소수점 수량.
- ETF/ETN 5화면(전용 4 + 혼합 1): 유니버스의 긴 이름 종목, 폰트를 줄여 잘림 없이 그린다.
- 수익률 표기 7종: ▲/▼, +12.40(무단위), 색상만, (3.18%), '- 3.18 %', 0.00%(회색).
- 인라인 라벨 9화면(헤더 행 없음), 영문/한영 혼용 컬럼 헤더 6화면.
- broker 13개 id 전부 사용, 화면 5~15행, 5종 해상도.
- 정답은 그리기에 쓴 변수에서 바로 만든다.
"""
import argparse
import json
import os
import random
import sys

from PIL import Image, ImageDraw

from _common import BROKER_APPS, DATASET_DIR, font, load_universe, truth_row, write_sample

SEED = 20261223
OUT_DIR = os.path.join(DATASET_DIR, 'agent-d')

# ── 팔레트 ────────────────────────────────────────────────────────────────
INK = '#111827'
SUB = '#6B7280'
MUTED = '#9CA3AF'
LINE = '#E5E7EB'
SOFT = '#F1F5F9'
CARD = '#F8FAFC'
ALT = '#FAFBFD'
ACCENT = '#2563EB'
ACCENT_SOFT = '#E8F0FE'
RED = '#D92D20'          # 한국 증시 관례: 상승=빨강
BLUE = '#1D4ED8'         # 하락=파랑
GRAY_RATE = '#8C8C8C'    # 0.00% 회색

TIMES = ['오전 9:41', '오후 2:19', '오후 4:48', '오전 11:05', '오후 9:12']
BROKER_APP_SHORT = {
    'kiwoom': '키움증권', 'samsung': '삼성증권', 'miraeasset': '미래에셋증권',
    'nh': 'NH투자증권', 'toss': '토스증권', 'shinhan': '신한투자증권',
    'kb': 'KB증권', 'hantu': '한국투자증권', 'hanwha': '한화투자증권',
    'db': 'DB금융투자', 'kakaopay': '카카오페이증권', 'ebest': '이베스트투자증권',
    'other': '증권앱',
}

# ── 표기 라벨 동의어 ───────────────────────────────────────────────────────
AVG_LABELS = ['평단', '평균단가', '매입단가', '매입평균가격', '매입가', '평균가격', '단가', 'Avg Price', '평균매입가']
QTY_LABELS = ['수량', '보유수량', '보유주식수', '보유량', '잔고수량', '수량(주)', '보유', 'Qty', 'Shares']
RATE_LABELS = ['수익률', '손익률', '수익율', '평가손익률', 'Return', 'P&L', '수익률(%)']
NAME_LABELS = ['종목명', '종목', '상품명', 'Name']

# ── ETF/ETN/미국주식 풀 ────────────────────────────────────────────────────
ETF_CODES = [
    '252670', '482730', '486290', '381180', '219480', '371460', '472160', '381170',
    '494310', '305720', '122630', '114800', '233740', '251340', '360200', '438080',
    '418660', '489030', '466940', '276970', '458760', '304660', '474220', '488500',
    '394670', '0086B0',
    '520086', '580084', '520088', '530140', '500098', '580044', '520097', '700022',
]
US_TICKERS = (
    'NVDA AAPL MSFT TSLA AMZN GOOGL META AVGO AMD NFLX JPM V COST KO PEP DIS INTC QCOM '
    'ORCL CRM ADBE BABA TSM ASML PLTR UBER COIN LLY UNH XOM WMT MCD NKE SBUX BA CAT GE '
    'IBM MU AMAT PANW SNOW SHOP PYPL ROKU CRWD DDOG NET ABNB DASH SOFI HOOD GME AMC MSTR '
    'CSCO TXN AMGN GILD MRNA PFE BAC WFC GS MS BLK AXP T VZ CMCSA HD LOW TGT UPS FDX DE '
    'LMT RTX NOC GD MMM HON LIN PG PM MO MDLZ KHC GIS CL EL LULU EBAY ETSY SPOT RBLX U '
    'SNAP PINS TWLO OKTA ZS MDB TEAM WDAY NOW INTU SAP INFY BIDU JD PDD NIO XPEV LI BILI '
    'TME NTES MELI SE GRAB CPNG ARM SMCI DELL HPQ HPE WDC STX ON NXPI ADI KLAC LRCX SNPS '
    'CDNS MRVL QRVO SWKS ENPH FSLR'
).split()
US_QTYS = [0.25, 1.5, 3.75, 0.5, 0.75, 1.25, 2.25, 2.5, 4.5, 5.25, 6.5, 7.75, 10.5, 12.25, 3.2, 0.8]


def build_pools():
    kr, us = load_universe()
    kr_stock = [e for e in kr if e.get('kind') == 'stock']
    etf_by_code = {}
    for e in kr:
        if e.get('kind') in ('etf', 'etn'):
            etf_by_code[e['code']] = dict(
                name=e['name'], code=e['code'], ticker=None, market=e.get('market', 'ETF'),
                kind=e['kind'], us=False,
            )
    for code in ETF_CODES:
        if code not in etf_by_code:
            raise RuntimeError(f'ETF/ETN code missing in universe: {code}')
    by_ticker = {e['ticker']: e for e in us if e.get('ticker')}
    us_pool = []
    seen = set()
    for t in US_TICKERS:
        e = by_ticker.get(t)
        if not e:
            continue
        name = e['name']
        if len(name) > 26 or name in seen:
            continue
        seen.add(name)
        us_pool.append(dict(
            name=name, code=None, ticker=e['ticker'], market=e.get('market', 'US'),
            kind='stock', us=True,
        ))
    return kr_stock, etf_by_code, us_pool


# ── 텍스트 유틸 ────────────────────────────────────────────────────────────
def tw(d, s, f):
    return d.textlength(s, font=f)


def fit_font(d, s, kind, start, max_w, min_size=12):
    """폰트를 줄여 max_w 안에 들어가게 한다. min_size에서도 안 들어가면 None(잘라내지 않는다)."""
    size = max(int(start), int(min_size))
    while size > min_size and tw(d, s, font(kind, size)) > max_w:
        size -= 1
    f = font(kind, size)
    if tw(d, s, f) > max_w + 0.5:
        return None
    return size, f


def require_fit(d, s, kind, start, max_w, min_size, where):
    res = fit_font(d, s, kind, start, max_w, min_size)
    if not res:
        raise RuntimeError(f'text does not fit ({where}): {s!r} max_w={max_w:.1f}')
    return res


def layout_segments(d, segs, base_size, max_w, min_size=12):
    """세그먼트 줄을 폰트 크기를 줄여가며 폭에 맞춘다. segs: [(text, kind, color, size_delta)]"""
    for size in range(int(base_size), int(min_size) - 1, -1):
        fonts = [(font(kind, max(10, size + delta)), max(10, size + delta)) for _, kind, _, delta in segs]
        sep = font('regular', size)
        total = sum(tw(d, text, f) for (text, _, _, _), (f, _) in zip(segs, fonts))
        total += tw(d, ' · ', sep) * max(0, len(segs) - 1)
        if total <= max_w:
            return size, sep, fonts, total
    return None


def draw_segments(d, x, baseline, segs, fonts, sep_f, sep_color=MUTED):
    for idx, ((text, _kind, color, _delta), (f, _size)) in enumerate(zip(segs, fonts)):
        if idx > 0:
            d.text((x, baseline), ' · ', font=sep_f, fill=sep_color, anchor='ls')
            x += tw(d, ' · ', sep_f)
        d.text((x, baseline), text, font=f, fill=color, anchor='ls')
        x += tw(d, text, f)
    return x


# ── 수익률/수량/평단 표기 ───────────────────────────────────────────────────
def rate_draw(shown, fmt, decimals):
    """(표시 문자열, 색) — shown은 이미 라운딩된 값. 0이면 회색 0.00%."""
    if shown == 0:
        return f'{0:.{decimals}f}%', GRAY_RATE
    up = shown > 0
    color = RED if up else BLUE
    if fmt == 'tri':
        return (f'▲ {abs(shown):.{decimals}f}%' if up else f'▼ {abs(shown):.{decimals}f}%'), color
    if fmt == 'plus':
        return f'{shown:+.{decimals}f}', color
    if fmt == 'color':
        return f'{abs(shown):.{decimals}f}%', color
    if fmt == 'paren':
        return (f'{shown:.{decimals}f}%' if up else f'({abs(shown):.{decimals}f}%)'), color
    if fmt == 'spaced':
        return (f'+ {shown:.{decimals}f} %' if up else f'- {abs(shown):.{decimals}f} %'), color
    if fmt == 'grayzero':
        return (f'+{shown:.{decimals}f}%' if up else f'-{abs(shown):.{decimals}f}%'), color
    raise ValueError(fmt)


def qty_display(row, mode):
    if row['us']:
        q = float(row['quantity'])
        s = f'{q:g}'
        if mode == 'jup':
            return f'{s}주'
        if mode == 'space_jup':
            return f'{s} 주'
        return s
    q = int(row['quantity'])
    if mode == 'jup':
        return f'{q:,}주'
    if mode == 'space_jup':
        return f'{q:,} 주'
    if mode == 'mixed_space_us_plain':
        return f'{q:,} 주'
    return f'{q:,}'


def avg_display(row, mode):
    if row['us']:
        v = float(row['avg'])
        if mode in ('usd', 'mixed_won_usd'):
            return f'${v:,.2f}'
        if mode in ('usd_space', 'mixed_won_usd_space', 'mixed_won_suffix_usd_space'):
            return f'$ {v:,.2f}'
        return f'{v:,.2f}'
    v = int(row['avg'])
    if mode in ('won', 'mixed_won_usd', 'mixed_won_usd_space'):
        return f'₩{v:,}'
    if mode == 'won_space':
        return f'₩ {v:,}'
    if mode in ('won_suffix', 'mixed_won_suffix_usd_space'):
        return f'{v:,}원'
    return f'{v:,}'


# ── 화면 크기별 프로파일 ────────────────────────────────────────────────────
def make_profile(w):
    if w >= 1100:
        return dict(
            pad=48, status=27, status_y=22, app=26, app_y=86, title=40, title_y=122, sub=25,
            nav=27, nav_h=126, summary_h=114, colhdr_h=64, cell_pad=12,
            table_name=35, table_name_min=22, table_sub=21, table_cell=30, table_hdr=25,
            table_min_row_h=96, table_max_row_h=190,
            inline_name=40, inline_name_min=22, inline_distractor=22, inline_meta=28,
            inline_min_row_h=140, inline_max_row_h=272,
            card_gap=18, card_min_h=140, card_max_h=230, card_radius=22, card_pad=26,
            card_name=36, card_name_min=22, card_rate=34, card_rate_label=23,
            card_meta=26, card_meta_min=17, card_dist=21,
            vol_name=36, vol_name_min=22, vol_rate=34, vol_num=42, vol_meta=24, vol_meta_min=15,
            vol_row_min=150, vol_row_max=240,
        )
    if w >= 1000:
        return dict(
            pad=44, status=26, status_y=22, app=25, app_y=84, title=38, title_y=118, sub=24,
            nav=26, nav_h=118, summary_h=106, colhdr_h=60, cell_pad=11,
            table_name=33, table_name_min=20, table_sub=20, table_cell=29, table_hdr=24,
            table_min_row_h=92, table_max_row_h=184,
            inline_name=38, inline_name_min=20, inline_distractor=21, inline_meta=27,
            inline_min_row_h=135, inline_max_row_h=270,
            card_gap=16, card_min_h=130, card_max_h=190, card_radius=20, card_pad=24,
            card_name=34, card_name_min=20, card_rate=32, card_rate_label=22,
            card_meta=25, card_meta_min=16, card_dist=20,
            vol_name=35, vol_name_min=20, vol_rate=33, vol_num=40, vol_meta=23, vol_meta_min=15,
            vol_row_min=140, vol_row_max=230,
        )
    if w >= 850:
        return dict(
            pad=34, status=23, status_y=18, app=22, app_y=72, title=34, title_y=102, sub=21,
            nav=23, nav_h=104, summary_h=92, colhdr_h=52, cell_pad=9,
            table_name=31, table_name_min=19, table_sub=18, table_cell=26, table_hdr=21,
            table_min_row_h=84, table_max_row_h=170,
            inline_name=34, inline_name_min=19, inline_distractor=19, inline_meta=24,
            inline_min_row_h=120, inline_max_row_h=240,
            card_gap=14, card_min_h=120, card_max_h=230, card_radius=18, card_pad=22,
            card_name=32, card_name_min=19, card_rate=30, card_rate_label=21,
            card_meta=24, card_meta_min=15, card_dist=19,
            vol_name=32, vol_name_min=19, vol_rate=30, vol_num=37, vol_meta=22, vol_meta_min=15,
            vol_row_min=130, vol_row_max=215,
        )
    return dict(
        pad=24, status=20, status_y=14, app=20, app_y=58, title=29, title_y=82, sub=19,
        nav=19, nav_h=88, summary_h=78, colhdr_h=44, cell_pad=7,
        table_name=27, table_name_min=17, table_sub=16, table_cell=23, table_hdr=19,
        table_min_row_h=70, table_max_row_h=140,
        inline_name=30, inline_name_min=18, inline_distractor=16, inline_meta=21,
        inline_min_row_h=100, inline_max_row_h=230,
        card_gap=12, card_min_h=100, card_max_h=180, card_radius=16, card_pad=18,
        card_name=28, card_name_min=17, card_rate=26, card_rate_label=18,
        card_meta=21, card_meta_min=14, card_dist=17,
        vol_name=28, vol_name_min=17, vol_rate=27, vol_num=32, vol_meta=19, vol_meta_min=13,
        vol_row_min=110, vol_row_max=200,
    )


# ── 공통 크롬/요약/하단 내비 ────────────────────────────────────────────────
def draw_chrome(d, w, h, rng, prof, cfg):
    pad = prof['pad']
    sy = prof['status_y']
    d.text((pad, sy), rng.choice(TIMES), font=font('medium', prof['status']), fill=INK)
    # 신호 + 배터리
    bx1 = w - pad
    bw = int(prof['status'] * 2.1)
    bh = int(prof['status'] * 0.95)
    by0 = sy + int(prof['status'] * 0.22)
    sig_f = font('medium', max(13, prof['status'] - 2))
    d.text((bx1 - bw - 14, sy + 1), '5G', font=sig_f, fill=INK, anchor='ra')
    d.rounded_rectangle([bx1 - bw, by0, bx1, by0 + bh], radius=max(4, bh // 4), outline=INK, width=2)
    fillw = int((bw - 6) * rng.choice([0.55, 0.72, 0.88, 0.96]))
    d.rectangle([bx1 - bw + 3, by0 + 3, bx1 - bw + 3 + fillw, by0 + bh - 3], fill=INK)
    d.rectangle([bx1 + 1, by0 + bh // 3, bx1 + 4, by0 + 2 * bh // 3], fill=INK)
    # 앱명/타이틀
    app_label = BROKER_APP_SHORT.get(cfg['broker'], cfg['broker'])
    app_s, app_f = require_fit(d, app_label, 'medium', prof['app'], w - 2 * pad, 14, f"{cfg['id']} app")
    d.text((pad, prof['app_y']), app_label, font=app_f, fill=ACCENT)
    ty = prof['title_y']
    title_s, title_f = require_fit(d, cfg['title'], 'bold', prof['title'], w - 2 * pad - (140 if cfg.get('tag') else 0), 16, f"{cfg['id']} title")
    d.text((pad, ty), cfg['title'], font=title_f, fill=INK)
    if cfg.get('tag'):
        tag_f = font('regular', prof['sub'])
        if tw(d, cfg['tag'], tag_f) <= (w - 2 * pad) * 0.34:
            d.text((w - pad, ty + int(prof['title'] * 0.62)), cfg['tag'], font=tag_f, fill=MUTED, anchor='rm')
    y = ty + int(prof['title'] * 1.42)
    tabs = cfg.get('tabs')
    if tabs:
        x = pad
        for i, tab in enumerate(tabs):
            active = i == cfg.get('active_tab', 0)
            f = font('medium' if active else 'regular', prof['sub'] + 1)
            wtab = tw(d, tab, f)
            if active:
                d.rounded_rectangle([x - 12, y - 2, x + wtab + 12, y + prof['sub'] + 22],
                                    radius=(prof['sub'] + 24) // 2, fill=ACCENT_SOFT)
                d.text((x, y + 10), tab, font=f, fill=ACCENT)
            else:
                d.text((x, y + 10), tab, font=f, fill=SUB)
            x += wtab + 30
        if x > w - pad:
            raise RuntimeError(f"{cfg['id']} tabs overflow")
        y += prof['sub'] + 34
    return y + 8


def draw_summary(d, w, y, rng, prof, usd=False):
    pad = prof['pad']
    x0, x1 = pad, w - pad
    hh = prof['summary_h']
    d.rounded_rectangle([x0, y, x1, y + hh], radius=18, fill=SOFT)
    lbl_size = max(14, prof['sub'] - 5)
    val_size = max(24, prof['title'] - 8)
    r1_size = max(14, prof['sub'] - 4)
    r2_size = max(13, prof['sub'] - 6)
    pct = round(rng.uniform(-4.5, 12.0), 2)
    color1 = RED if pct >= 0 else BLUE
    if usd:
        total = rng.randint(3_000_000, 80_000_000) / 1000.0
        tstr = f'$ {total:,.2f}'
        lbl = '총 평가금액 (USD)'
        pl_amt = total * pct / 100
        r1 = f'평가손익 {pl_amt:+,.2f} ({pct:+.2f}%)'
        r2 = f"예수금 $ {rng.uniform(100, 9000):,.2f}"
    else:
        total = rng.randint(3_000_000, 80_000_000)
        tstr = f'{total:,}원'
        lbl = '총 평가금액'
        pl_amt = int(total * pct / 100)
        r1 = f'평가손익 {pl_amt:+,}원 ({pct:+.2f}%)'
        r2 = f'예수금 {rng.randint(50_000, 9_000_000):,}원'
    inner_w = x1 - x0 - 40
    d.text((x0 + 20, y + 12), lbl, font=font('regular', lbl_size), fill=SUB)
    _, vf = require_fit(d, tstr, 'bold', val_size, int(inner_w * 0.48), 18, 'summary value')
    d.text((x0 + 20, y + 12 + lbl_size + 10), tstr, font=vf, fill=INK)
    _, r1f = require_fit(d, r1, 'medium', r1_size, int(inner_w * 0.48), 12, 'summary pl')
    _, r2f = require_fit(d, r2, 'regular', r2_size, int(inner_w * 0.44), 12, 'summary cash')
    block_h = r1_size * 1.25 + 6 + r2_size * 1.25
    ry = y + max(8, int((hh - block_h) / 2))
    d.text((x1 - 20, ry), r1, font=r1f, fill=color1, anchor='ra')
    d.text((x1 - 20, ry + r1_size * 1.25 + 6), r2, font=r2f, fill=SUB, anchor='ra')
    left_right = x0 + 20 + tw(d, tstr, vf)
    right_left = x1 - 20 - max(tw(d, r1, r1f), tw(d, r2, r2f))
    if left_right > right_left - 8:
        raise RuntimeError(f'summary overlap: {tstr} / {r1}')
    return y + hh + 14


def draw_bottom_nav(d, w, h, prof, active=2):
    y = h - prof['nav_h']
    d.line([(0, y), (w, y)], fill=LINE, width=2)
    labels = ['홈', '종목', '잔고', '주문', '전체']
    for i, label in enumerate(labels):
        cx = int(w * (i + 0.5) / len(labels))
        color = ACCENT if i == active else MUTED
        iw = max(18, int(prof['nav'] * 1.0))
        ih = max(14, int(prof['nav'] * 0.72))
        d.rounded_rectangle([cx - iw // 2, y + 14, cx + iw // 2, y + 14 + ih], radius=5, fill=color)
        d.text((cx, y + 22 + ih), label, font=font('medium' if i == active else 'regular', prof['nav']), fill=color, anchor='ma')


# ── 행 데이터 생성 ──────────────────────────────────────────────────────────
def gen_rate(rng, decimals):
    floor = 0.1 if decimals == 1 else 0.05
    while True:
        r = round(rng.uniform(-35, 85), decimals)
        if abs(r) >= floor:
            return r


def sample_unique(rng, pool, n):
    pool = list(pool)
    rng.shuffle(pool)
    out, seen = [], set()
    for e in pool:
        if e['name'] in seen:
            continue
        seen.add(e['name'])
        out.append(e)
        if len(out) == n:
            return out
    raise RuntimeError(f'need {n} unique entries, got {len(out)}')


def build_rows(rng, cfg, pools):
    kr_stock, etf_by_code, us_pool = pools
    n = cfg['rows']
    market = cfg['market']
    entries = []  # (entry, us)
    if market == 'KR':
        entries = [(e, False) for e in sample_unique(rng, kr_stock, n)]
    elif market == 'US':
        pool = [e for e in us_pool if len(e['name']) <= cfg.get('us_name_max', 26)]
        entries = [(e, True) for e in sample_unique(rng, pool, n)]
    elif market == 'ETF':
        entries = [(etf_by_code[c], False) for c in cfg['codes']]
        rng.shuffle(entries)
    elif market == 'KR_ETF':
        picks = sample_unique(rng, kr_stock, n - len(cfg['codes']))
        entries = [(e, False) for e in picks] + [(etf_by_code[c], False) for c in cfg['codes']]
        rng.shuffle(entries)
    elif market == 'MIXED':
        n_us = cfg['n_us']
        kr_picks = sample_unique(rng, kr_stock, n - n_us)
        pool = [e for e in us_pool if len(e['name']) <= cfg.get('us_name_max', 22)]
        us_picks = sample_unique(rng, pool, n_us)
        entries = [(e, False) for e in kr_picks] + [(e, True) for e in us_picks]
        rng.shuffle(entries)
    else:
        raise ValueError(market)
    assert len(entries) == n, f"{cfg['id']} entries {len(entries)} != {n}"

    us_q = [0.25, 1.5, 3.75] + [rng.choice(US_QTYS[3:]) for _ in range(n)]
    us_qi = 0
    rows = []
    for e, is_us in entries:
        kind = e.get('kind', 'stock')
        if is_us:
            q = us_q[us_qi]
            us_qi += 1
            avg = round(rng.uniform(18, 880), 2)
        elif kind in ('etf', 'etn'):
            q = rng.choice([rng.randint(1, 30), rng.randint(1, 200), rng.randint(1, 12)])
            avg = rng.choice([rng.randint(2_500, 25_000), rng.randint(8_000, 60_000), rng.randint(3_000, 15_000)])
        else:
            q = rng.choice([rng.randint(1, 30), rng.randint(1, 300), rng.randint(1, 5)])
            avg = rng.choice([rng.randint(3_000, 120_000), rng.randint(2_000, 8_000), rng.randint(10_000, 60_000)])
        rows.append(dict(
            name=e['name'], code=e.get('code'), ticker=e.get('ticker'), market=e.get('market', ''),
            kind=kind, quantity=q, rate=gen_rate(rng, cfg['decimals']), avg=avg,
            volume=rng.randint(50_000, 9_000_000), us=is_us,
        ))
    if cfg.get('kr_big_qty'):
        cnt = 0
        for r in rows:
            if not r['us']:
                if cnt == 0:
                    r['quantity'] = 1000
                elif cnt == 1:
                    r['quantity'] = 1250
                cnt += 1
    for pos, val in cfg.get('force_qty', {}).items():
        rows[pos]['quantity'] = val
    for pos, val in cfg.get('force_rates', {}).items():
        rows[pos]['rate'] = val
    if len({r['name'] for r in rows}) != len(rows):
        dup = [r['name'] for r in rows if [x['name'] for x in rows].count(r['name']) > 1]
        raise RuntimeError(f"{cfg['id']} duplicate names: {set(dup)}")
    return rows


def make_distractors(rng, row, kind, eval_ccy='KRW'):
    """(화면에 그릴 텍스트, 정답 distractor 숫자 문자열) 목록."""
    vol = row['volume']
    out = []
    if kind == 'volume':
        out.append((f'거래량 {vol:,}', f'{vol:,}'))
    elif kind == 'change':
        chg = rng.randint(-3500, 3500)
        tok = f'{chg:+,}'
        out.append((f'전일대비 {tok}', tok))
    elif kind == 'volume_change':
        if rng.random() < 0.5:
            out.append((f'거래량 {vol:,}', f'{vol:,}'))
        else:
            chg = rng.randint(-3500, 3500)
            tok = f'{chg:+,}'
            out.append((f'전일대비 {tok}', tok))
    elif kind == 'eval':
        val = rng.randint(1_200_000, 9_800_000)
        out.append((f'평가금액 ₩{val:,}', f'₩{val:,}'))
    elif kind == 'eval_volume':
        val = rng.randint(1_200_000, 9_800_000)
        out.append((f'평가금액 ₩{val:,}', f'₩{val:,}'))
        out.append((f'거래량 {vol:,}', f'{vol:,}'))
    elif kind == 'volume_eval_us':
        out.append((f'거래량 {vol:,}', f'{vol:,}'))
        if rng.random() < 0.35:
            usd = round(rng.uniform(800, 9800), 2)
            out.append((f'평가금액 ${usd:,.2f}', f'${usd:,.2f}'))
    else:
        raise ValueError(kind)
    return out


def shown_rate(row, decimals):
    v = round(row['rate'], decimals)
    return 0.0 if v == 0 else v


def truth_from(row, cfg, *, code_drawn, dtokens):
    return truth_row(
        row, avg_drawn=True, code_drawn=code_drawn, decimals=cfg['decimals'],
        distractors={'quantity': dtokens} if dtokens else None,
    )


# ── 스타일 1: 표 ────────────────────────────────────────────────────────────
def render_table(img, d, w, h, rng, prof, cfg, rows):
    pad = prof['pad']
    top = draw_chrome(d, w, h, rng, prof, cfg)
    if cfg.get('summary'):
        top = draw_summary(d, w, top, rng, prof, cfg.get('summary_usd', False))
    bottom = h - prof['nav_h'] - 14
    n = len(rows)
    cols = cfg['cols']
    total_w = w - 2 * pad
    frac_sum = sum(f for _, f in cols)
    xs = [pad]
    for _key, frac in cols:
        xs.append(xs[-1] + int(round(total_w * frac / frac_sum)))
    xs[-1] = w - pad
    colhdr_h = prof['colhdr_h']
    row_h = min(prof['table_max_row_h'], (bottom - top - colhdr_h) // n)
    if row_h < prof['table_min_row_h']:
        raise RuntimeError(f"{cfg['id']}: table lacks height (row_h={row_h})")
    cell_pad = prof['cell_pad']

    d.rounded_rectangle([pad, top, w - pad, top + colhdr_h], radius=12, fill=SOFT)
    hy = top + colhdr_h // 2
    for i, ((key, _frac), label) in enumerate(zip(cols, cfg['headers'])):
        x0, x1 = xs[i], xs[i + 1]
        maxw = x1 - x0 - 2 * cell_pad
        _hs, hf = require_fit(d, label, 'medium', prof['table_hdr'], maxw, 13, f"{cfg['id']} header {label}")
        if key == 'name':
            d.text((x0 + cell_pad, hy), label, font=hf, fill=SUB, anchor='lm')
        else:
            d.text((x1 - cell_pad, hy), label, font=hf, fill=SUB, anchor='rm')

    truth_rows = []
    for ri, row in enumerate(rows):
        y0 = top + colhdr_h + ri * row_h
        yc = y0 + row_h // 2
        if ri % 2 == 1:
            d.rectangle([pad, y0, w - pad, y0 + row_h], fill=ALT)
        shown = shown_rate(row, cfg['decimals'])
        rtext, rcolor = rate_draw(shown, cfg['fmt'], cfg['decimals'])

        if cfg.get('vol_col'):
            dtokens = [f"{row['volume']:,}"]
            dtexts = []
        else:
            ds = make_distractors(rng, row, cfg.get('sub_distractor', 'volume'), cfg.get('eval_ccy', 'KRW'))
            dtokens = [tok for _, tok in ds]
            dtexts = [txt for txt, _ in ds]

        if row['us']:
            id_shown = cfg.get('show_ticker', True)
            id_text = row['ticker']
        else:
            id_shown = cfg.get('show_code', False) and bool(row['code'])
            id_text = row['code']
        code_drawn = bool(id_shown and (not row['us']) and row['code'])
        sub_parts = ([id_text] if (id_shown and id_text) else []) + dtexts
        subline = ' · '.join(sub_parts)

        for i, (key, _frac) in enumerate(cols):
            x0, x1 = xs[i], xs[i + 1]
            maxw = x1 - x0 - 2 * cell_pad
            if key == 'name':
                ns, nf = require_fit(d, row['name'], 'bold', prof['table_name'], maxw,
                                     prof['table_name_min'], f"{cfg['id']} name")
                if subline:
                    ss, sf = require_fit(d, subline, 'regular', prof['table_sub'], maxw, 12, f"{cfg['id']} subline")
                    name_h = ns * 1.22
                    sub_h = ss * 1.25
                    block = name_h + 4 + sub_h
                    yn = y0 + max(6, (row_h - block) // 2)
                    if yn + block > y0 + row_h - 4:
                        raise RuntimeError(f"{cfg['id']} name block overflow row {ri}")
                    d.text((x0 + cell_pad, yn), row['name'], font=nf, fill=INK)
                    d.text((x0 + cell_pad, yn + name_h + 4), subline, font=sf, fill=MUTED)
                else:
                    d.text((x0 + cell_pad, yc), row['name'], font=nf, fill=INK, anchor='lm')
            elif key == 'qty':
                txt = qty_display(row, cfg['qty_mode'])
                _s, f = require_fit(d, txt, 'regular', prof['table_cell'], maxw, 14, f"{cfg['id']} qty")
                d.text((x1 - cell_pad, yc), txt, font=f, fill=INK, anchor='rm')
            elif key == 'avg':
                txt = avg_display(row, cfg['avg_mode'])
                _s, f = require_fit(d, txt, 'regular', prof['table_cell'], maxw, 14, f"{cfg['id']} avg")
                d.text((x1 - cell_pad, yc), txt, font=f, fill=INK, anchor='rm')
            elif key == 'rate':
                _s, f = require_fit(d, rtext, 'bold', prof['table_cell'] + 1, maxw, 14, f"{cfg['id']} rate")
                d.text((x1 - cell_pad, yc), rtext, font=f, fill=rcolor, anchor='rm')
            elif key == 'vol':
                txt = f"{row['volume']:,}"
                _s, f = require_fit(d, txt, 'regular', prof['table_cell'] - 2, maxw, 14, f"{cfg['id']} vol")
                d.text((x1 - cell_pad, yc), txt, font=f, fill=SUB, anchor='rm')
            else:
                raise ValueError(key)
        d.line([(pad, y0 + row_h - 1), (w - pad, y0 + row_h - 1)], fill=LINE, width=1)
        truth_rows.append(truth_from(row, cfg, code_drawn=code_drawn, dtokens=dtokens))
    draw_bottom_nav(d, w, h, prof)
    return truth_rows


# ── 스타일 2: 인라인 라벨(헤더 없음) ────────────────────────────────────────
def inline_segments(cfg, row):
    segs = []
    id_shown = False
    if cfg.get('show_id'):
        idt = row['ticker'] if row['us'] else row['code']
        if idt:
            segs.append((idt, 'regular', MUTED, 0))
            id_shown = True
    qlabel = cfg.get('qty_label_us', cfg.get('qty_label')) if row['us'] else cfg.get('qty_label')
    qmode = cfg.get('qty_mode_us', cfg.get('qty_mode', 'jup')) if row['us'] else cfg.get('qty_mode', 'jup')
    qtxt = qty_display(row, qmode)
    segs.append((f'{qlabel} {qtxt}' if qlabel else qtxt, 'medium', INK, 0))
    alabel = cfg.get('avg_label_us', cfg.get('avg_label')) if row['us'] else cfg.get('avg_label')
    atxt = avg_display(row, cfg['avg_mode'])
    segs.append((f'{alabel} {atxt}' if alabel else atxt, 'regular', INK, 0))
    rtext, rcolor = rate_draw(shown_rate(row, cfg['decimals']), cfg['fmt'], cfg['decimals'])
    segs.append((rtext, 'bold', rcolor, 1))
    return segs, id_shown


def render_inline(img, d, w, h, rng, prof, cfg, rows):
    pad = prof['pad']
    top = draw_chrome(d, w, h, rng, prof, cfg)
    if cfg.get('summary'):
        top = draw_summary(d, w, top, rng, prof, cfg.get('summary_usd', False))
    bottom = h - prof['nav_h'] - 14
    n = len(rows)
    row_h = min(prof['inline_max_row_h'], (bottom - top) // n)
    if row_h < prof['inline_min_row_h']:
        raise RuntimeError(f"{cfg['id']}: inline lacks height (row_h={row_h})")
    content_w = w - 2 * pad
    truth_rows = []
    for ri, row in enumerate(rows):
        y0 = top + ri * row_h
        y1 = y0 + row_h
        ds = make_distractors(rng, row, cfg.get('distractor', 'volume'), cfg.get('eval_ccy', 'KRW'))
        dtxt = ' · '.join(t for t, _ in ds)
        dtokens = [tok for _, tok in ds]
        # 우측 상단 distractor (폭 상한 42%)
        _ds, df = require_fit(d, dtxt, 'regular', prof['inline_distractor'], int(content_w * 0.42), 12,
                              f"{cfg['id']} inline distractor")
        dtw = tw(d, dtxt, df)
        max_name_w = content_w - dtw - 18
        ns, nf = require_fit(d, row['name'], 'bold', prof['inline_name'], max_name_w,
                             prof['inline_name_min'], f"{cfg['id']} inline name")
        segs, id_shown = inline_segments(cfg, row)
        layout = layout_segments(d, segs, prof['inline_meta'], content_w, min_size=12)
        if not layout:
            raise RuntimeError(f"{cfg['id']} inline meta does not fit row {ri}")
        msize, sep_f, mfonts, _mtotal = layout
        gap = max(8, int(row_h * 0.055))
        block_h = ns * 1.22 + gap + msize * 1.35
        yn = y0 + max(8, (row_h - block_h) // 2)
        d.text((pad, yn), row['name'], font=nf, fill=INK)
        d.text((w - pad, yn + ns * 0.60), dtxt, font=df, fill=MUTED, anchor='rm')
        baseline = yn + ns * 1.22 + gap + msize * 1.04
        draw_segments(d, pad, baseline, segs, mfonts, sep_f)
        if baseline + msize * 0.30 > y1 - 2:
            raise RuntimeError(f"{cfg['id']} inline meta vertical overflow row {ri}")
        d.line([(pad, y1 - 1), (w - pad, y1 - 1)], fill=LINE, width=1)
        code_drawn = bool(id_shown and row['code'])
        truth_rows.append(truth_from(row, cfg, code_drawn=code_drawn, dtokens=dtokens))
    draw_bottom_nav(d, w, h, prof)
    return truth_rows


# ── 스타일 3: 카드(라벨 인라인, 헤더 없음) ─────────────────────────────────
def render_cards(img, d, w, h, rng, prof, cfg, rows):
    pad = prof['pad']
    top = draw_chrome(d, w, h, rng, prof, cfg)
    if cfg.get('summary'):
        top = draw_summary(d, w, top, rng, prof, cfg.get('summary_usd', False))
    bottom = h - prof['nav_h'] - 14
    n = len(rows)
    gap = prof['card_gap']
    card_h = min(prof['card_max_h'], (bottom - top - gap * (n - 1)) // n)
    if card_h < prof['card_min_h']:
        raise RuntimeError(f"{cfg['id']}: card lacks height (card_h={card_h})")
    pad_in = prof['card_pad']
    truth_rows = []
    for ri, row in enumerate(rows):
        y0 = top + ri * (card_h + gap)
        y1 = y0 + card_h
        d.rounded_rectangle([pad, y0, w - pad, y1], radius=prof['card_radius'], fill=CARD, outline=LINE, width=2)
        x0, x1 = pad + pad_in, w - pad - pad_in
        inner_w = x1 - x0
        shown = shown_rate(row, cfg['decimals'])
        rtext, rcolor = rate_draw(shown, cfg['fmt'], cfg['decimals'])
        rs, rf = require_fit(d, rtext, 'bold', prof['card_rate'], int(inner_w * 0.45), 15, f"{cfg['id']} card rate")
        rw = tw(d, rtext, rf)
        rlabel = cfg.get('rate_label', '')
        lw = 0
        lf = None
        if rlabel:
            _ls, lf = require_fit(d, rlabel, 'regular', prof['card_rate_label'], int(inner_w * 0.3), 12,
                                  f"{cfg['id']} card rate label")
            lw = tw(d, rlabel, lf) + 10
        max_name_w = inner_w - rw - lw - 16
        ns, nf = require_fit(d, row['name'], 'bold', prof['card_name'], max_name_w,
                             prof['card_name_min'], f"{cfg['id']} card name")

        ds = make_distractors(rng, row, cfg.get('distractor', 'volume'), cfg.get('eval_ccy', 'KRW'))
        dtokens = [tok for _, tok in ds]
        dline = ' · '.join(t for t, _ in ds)
        dss, dsf = require_fit(d, dline, 'regular', prof['card_dist'], inner_w, 12, f"{cfg['id']} card distractor")

        segs = []
        id_text = row['ticker'] if row['us'] else row['code']
        id_shown = bool(cfg.get('show_id', False) and id_text)
        if id_shown:
            segs.append((id_text, 'regular', MUTED, 0))
        qlabel = cfg.get('qty_label')
        qtxt = qty_display(row, cfg.get('qty_mode', 'plain'))
        segs.append((f'{qlabel} {qtxt}' if qlabel else qtxt, 'medium', INK, 0))
        alabel = cfg.get('avg_label')
        atxt = avg_display(row, cfg['avg_mode'])
        segs.append((f'{alabel} {atxt}' if alabel else atxt, 'regular', INK, 0))
        layout = layout_segments(d, segs, prof['card_meta'], inner_w, min_size=prof['card_meta_min'])
        if not layout:
            raise RuntimeError(f"{cfg['id']} card meta does not fit row {ri}")
        msize, sep_f, mfonts, _mtotal = layout

        top_h = ns * 1.22
        meta_h = msize * 1.32
        dist_h = dss * 1.32
        gap1 = max(8, int(card_h * 0.055))
        gap2 = max(6, int(card_h * 0.035))
        block_h = top_h + gap1 + meta_h + gap2 + dist_h
        ytop = y0 + max(8, (card_h - block_h) // 2)
        if ytop + block_h > y1 - 6:
            raise RuntimeError(f"{cfg['id']} card block overflow row {ri}")
        d.text((x0, ytop), row['name'], font=nf, fill=INK)
        ry = ytop + ns * 0.62
        d.text((x1, ry), rtext, font=rf, fill=rcolor, anchor='rm')
        if rlabel:
            d.text((x1 - rw - 10, ry), rlabel, font=lf, fill=SUB, anchor='rm')
        baseline = ytop + top_h + gap1 + msize * 1.02
        draw_segments(d, x0, baseline, segs, mfonts, sep_f)
        d.text((x0, ytop + top_h + gap1 + meta_h + gap2), dline, font=dsf, fill=MUTED)
        code_drawn = bool(id_shown and row['code'])
        truth_rows.append(truth_from(row, cfg, code_drawn=code_drawn, dtokens=dtokens))
    draw_bottom_nav(d, w, h, prof)
    return truth_rows


# ── 스타일 4: 거래량 강조 ────────────────────────────────────────────────────
def render_volume(img, d, w, h, rng, prof, cfg, rows):
    pad = prof['pad']
    top = draw_chrome(d, w, h, rng, prof, cfg)
    if cfg.get('summary'):
        top = draw_summary(d, w, top, rng, prof, cfg.get('summary_usd', False))
    bottom = h - prof['nav_h'] - 14
    n = len(rows)
    row_h = min(prof['vol_row_max'], (bottom - top) // n)
    if row_h < prof['vol_row_min']:
        raise RuntimeError(f"{cfg['id']}: volume lacks height (row_h={row_h})")
    content_w = w - 2 * pad
    truth_rows = []
    for ri, row in enumerate(rows):
        y0 = top + ri * row_h
        y1 = y0 + row_h
        ds = make_distractors(rng, row, cfg.get('distractor', 'volume'), cfg.get('eval_ccy', 'KRW'))
        vol_text, _vol_tok = ds[0]
        dtokens = [tok for _, tok in ds]
        shown = shown_rate(row, cfg['decimals'])
        rtext, rcolor = rate_draw(shown, cfg['fmt'], cfg['decimals'])
        rs, rf = require_fit(d, rtext, 'bold', prof['vol_rate'], int(content_w * 0.35), 14, f"{cfg['id']} vol rate")
        rw = tw(d, rtext, rf)
        ns, nf = require_fit(d, row['name'], 'bold', prof['vol_name'], content_w - rw - 18,
                             prof['vol_name_min'], f"{cfg['id']} vol name")
        vs, vf = require_fit(d, vol_text, 'bold', prof['vol_num'], int(content_w * 0.52), 16, f"{cfg['id']} vol num")
        vw = tw(d, vol_text, vf)

        segs = []
        id_text = row['ticker'] if row['us'] else row['code']
        id_shown = bool(cfg.get('show_id', False) and id_text)
        if id_shown:
            segs.append((id_text, 'regular', MUTED, 0))
        qlabel = cfg.get('qty_label')
        qtxt = qty_display(row, cfg.get('qty_mode', 'jup'))
        segs.append((f'{qlabel} {qtxt}' if qlabel else qtxt, 'medium', INK, 0))
        alabel = cfg.get('avg_label')
        atxt = avg_display(row, cfg['avg_mode'])
        segs.append((f'{alabel} {atxt}' if alabel else atxt, 'regular', INK, 0))
        max_meta_w = content_w - vw - 24
        layout = layout_segments(d, segs, prof['vol_meta'], max_meta_w, min_size=prof['vol_meta_min'])
        if not layout:
            raise RuntimeError(f"{cfg['id']} vol meta does not fit row {ri}")
        msize, sep_f, mfonts, mtotal = layout

        gap = max(12, int(row_h * 0.075))
        block_h = ns * 1.22 + gap + max(vs * 1.08, msize * 1.28)
        ytop = y0 + max(10, (row_h - block_h) // 2)
        d.text((pad, ytop), row['name'], font=nf, fill=INK)
        d.text((w - pad, ytop + ns * 0.62), rtext, font=rf, fill=rcolor, anchor='rm')
        baseline = ytop + ns * 1.22 + gap + vs * 0.86
        d.text((pad, baseline), vol_text, font=vf, fill=ACCENT, anchor='ls')
        draw_segments(d, w - pad - mtotal, baseline, segs, mfonts, sep_f)
        if baseline + vs * 0.22 > y1 - 2:
            raise RuntimeError(f"{cfg['id']} volume vertical overflow row {ri}")
        d.line([(pad, y1 - 1), (w - pad, y1 - 1)], fill=LINE, width=1)
        code_drawn = bool(id_shown and row['code'])
        truth_rows.append(truth_from(row, cfg, code_drawn=code_drawn, dtokens=dtokens))
    draw_bottom_nav(d, w, h, prof)
    return truth_rows


RENDERERS = {
    'table': render_table,
    'inline': render_inline,
    'cards': render_cards,
    'volume': render_volume,
}


# ── 20개 화면 정의 ──────────────────────────────────────────────────────────
SCREENS = [
    dict(id='adv-d-001', broker='kiwoom', size=(1080, 2340), style='table', rows=12, market='KR',
         fmt='tri', decimals=1, title='보유종목', tag='전체 12', tabs=['전체', '국내', '해외'], active_tab=0,
         summary=True, summary_usd=False,
         headers=['종목명', '평균단가', '보유수량', '수익률', '거래량'],
         cols=[('name', 0.34), ('avg', 0.18), ('qty', 0.14), ('rate', 0.18), ('vol', 0.16)],
         vol_col=True, show_code=True, qty_mode='jup', avg_mode='won'),
    dict(id='adv-d-002', broker='samsung', size=(1170, 2532), style='inline', rows=9, market='KR_ETF',
         codes=['252670', '381180'], fmt='paren', decimals=2, title='보유종목', tag='전체 9',
         tabs=['국내', 'ETF'], active_tab=0, summary=False,
         show_id=True, qty_label=None, qty_mode='jup', avg_label='평단', avg_mode='won_suffix',
         distractor='volume'),
    dict(id='adv-d-003', broker='miraeasset', size=(1080, 2400), style='table', rows=8, market='US',
         fmt='plus', decimals=2, title='미국 주식 보유종목', tag='USD', tabs=['해외', '미국'], active_tab=0,
         summary=True, summary_usd=True,
         headers=['Name', 'Shares', 'Avg Price', 'Return'],
         cols=[('name', 0.42), ('qty', 0.14), ('avg', 0.20), ('rate', 0.24)],
         show_ticker=True, sub_distractor='volume', qty_mode='plain', avg_mode='usd_space', us_name_max=22),
    dict(id='adv-d-004', broker='nh', size=(900, 2000), style='cards', rows=7, market='KR',
         fmt='color', decimals=1, title='내 주식', tag='7종목', tabs=['전체', '국내'], active_tab=0,
         summary=False, qty_label='보유량', qty_mode='jup', avg_label='매입가', avg_mode='won',
         rate_label='손익률', show_id=False, distractor='eval_volume'),
    dict(id='adv-d-005', broker='toss', size=(1080, 2340), style='inline', rows=6, market='ETF',
         codes=['252670', '482730', '486290', '381180', '219480', '520088'],
         fmt='tri', decimals=1, title='ETF·ETN 보유', tag='6종목', tabs=['ETF', 'ETN'], active_tab=0,
         summary=False, show_id=True, qty_label='보유주식수', qty_mode='jup',
         avg_label='매입평균가격', avg_mode='won_suffix', distractor='volume'),
    dict(id='adv-d-006', broker='shinhan', size=(720, 1600), style='table', rows=7, market='KR',
         fmt='color', decimals=1, title='보유종목', tag='7종목', tabs=['전체', '국내'], active_tab=0,
         summary=True, summary_usd=False,
         headers=['종목', '평균가격', '수량(주)', '수익율'],
         cols=[('name', 0.36), ('avg', 0.22), ('qty', 0.20), ('rate', 0.22)],
         show_code=False, sub_distractor='volume', kr_big_qty=True, qty_mode='space_jup', avg_mode='won'),
    dict(id='adv-d-007', broker='kb', size=(1080, 2400), style='table', rows=15, market='MIXED', n_us=5,
         fmt='grayzero', decimals=2, title='보유종목', tag='15종목', tabs=['전체', '국내', '해외'], active_tab=0,
         summary=False,
         headers=['Name', 'Avg Price', 'Qty', '수익률(%)'],
         cols=[('name', 0.40), ('avg', 0.22), ('qty', 0.14), ('rate', 0.24)],
         show_code=True, show_ticker=True, sub_distractor='volume', qty_mode='jup',
         avg_mode='mixed_won_usd_space', us_name_max=22),
    dict(id='adv-d-008', broker='hantu', size=(1080, 2340), style='table', rows=10, market='US',
         fmt='paren', decimals=2, title='해외 보유종목', tag='10종목', tabs=['해외', '미국'], active_tab=0,
         summary=False,
         headers=['Name', 'Qty', 'P&L', 'Avg Price'],
         cols=[('name', 0.38), ('qty', 0.14), ('rate', 0.22), ('avg', 0.26)],
         show_ticker=True, sub_distractor='volume', qty_mode='plain', avg_mode='usd', us_name_max=22),
    dict(id='adv-d-009', broker='hanwha', size=(900, 2000), style='inline', rows=8, market='ETF',
         codes=['371460', '472160', '494310', '233740', '438080', '580084', '500098', '122630'],
         fmt='spaced', decimals=2, title='ETF·ETN 잔고', tag='8종목', tabs=['ETF', 'ETN'], active_tab=0,
         summary=False, show_id=False, qty_label='보유량', qty_mode='jup',
         avg_label='매입평균가격', avg_mode='won_suffix', distractor='volume'),
    dict(id='adv-d-010', broker='db', size=(1080, 2400), style='volume', rows=11, market='KR',
         fmt='tri', decimals=1, title='투자현황', tag='11종목', tabs=['전체', '국내'], active_tab=0,
         summary=False, show_id=False, qty_label='보유', qty_mode='jup', avg_label='평균단가',
         avg_mode='won_suffix', distractor='volume'),
    dict(id='adv-d-011', broker='kakaopay', size=(720, 1600), style='inline', rows=6, market='US',
         fmt='color', decimals=1, title='미국 주식', tag='USD', tabs=['해외', '미국'], active_tab=0,
         summary=False, show_id=True, qty_label='Shares', qty_mode='plain', avg_label='단가',
         avg_mode='usd_space', distractor='volume_change', us_name_max=26),
    dict(id='adv-d-012', broker='ebest', size=(1080, 2340), style='table', rows=9, market='MIXED', n_us=3,
         fmt='plus', decimals=2, title='보유종목', tag='9종목', tabs=['전체', '국내', '해외'], active_tab=0,
         summary=True, summary_usd=False,
         headers=['Name', '수량', 'Avg Price', 'Return'],
         cols=[('name', 0.38), ('qty', 0.16), ('avg', 0.22), ('rate', 0.24)],
         show_code=True, show_ticker=True, sub_distractor='volume', kr_big_qty=True,
         qty_mode='mixed_space_us_plain', avg_mode='mixed_won_usd_space', us_name_max=22),
    dict(id='adv-d-013', broker='other', size=(1170, 2532), style='table', rows=10, market='ETF',
         codes=['276970', '394670', '458760', '474220', '304660', '0086B0', '381170', '520086', '530140', '580044'],
         fmt='paren', decimals=2, title='ETF·ETN 보유종목', tag='10종목', tabs=['ETF', 'ETN'], active_tab=1,
         summary=True, summary_usd=False,
         headers=['상품명', '보유수량', '매입단가', '평가손익률'],
         cols=[('name', 0.46), ('qty', 0.14), ('avg', 0.18), ('rate', 0.22)],
         show_code=True, sub_distractor='volume', qty_mode='jup', avg_mode='won_suffix'),
    dict(id='adv-d-014', broker='kiwoom', size=(900, 2000), style='volume', rows=8, market='US',
         fmt='grayzero', decimals=2, title='미국 주식', tag='USD', tabs=['해외', '미국'], active_tab=0,
         summary=False, show_id=True, qty_label='Shares', qty_mode='plain', avg_label='Avg',
         avg_mode='usd_space', distractor='volume', us_name_max=26),
    dict(id='adv-d-015', broker='samsung', size=(1080, 2340), style='table', rows=12, market='KR',
         fmt='spaced', decimals=2, title='보유종목', tag='12종목', tabs=['전체', '국내'], active_tab=0,
         summary=False,
         headers=['종목명', '잔고수량', '수익률(%)', '매입가'],
         cols=[('name', 0.38), ('qty', 0.16), ('rate', 0.24), ('avg', 0.22)],
         show_code=True, sub_distractor='volume', qty_mode='jup', avg_mode='won'),
    dict(id='adv-d-016', broker='miraeasset', size=(1080, 2400), style='inline', rows=7, market='US',
         fmt='tri', decimals=1, title='미국 주식 보유종목', tag='7종목', tabs=['해외', '미국'], active_tab=0,
         summary=False, show_id=True, qty_label='Shares', qty_mode='plain', avg_label='Avg',
         avg_mode='usd_space', distractor='volume', us_name_max=26),
    dict(id='adv-d-017', broker='nh', size=(1170, 2532), style='table', rows=13, market='KR',
         fmt='grayzero', decimals=2, title='보유종목', tag='13종목', tabs=['전체', '국내'], active_tab=0,
         summary=True, summary_usd=False,
         headers=['Name', 'Avg Price', 'Qty', 'Return'],
         cols=[('name', 0.37), ('avg', 0.22), ('qty', 0.15), ('rate', 0.26)],
         show_code=True, sub_distractor='volume', qty_mode='plain', avg_mode='won'),
    dict(id='adv-d-018', broker='toss', size=(900, 2000), style='inline', rows=8, market='MIXED', n_us=3,
         fmt='spaced', decimals=2, title='보유종목', tag='8종목', tabs=['전체', '국내', '해외'], active_tab=0,
         summary=False, show_id=True, qty_label=None, qty_label_us='Shares', qty_mode='jup',
         qty_mode_us='plain', avg_label='평단', avg_label_us='Avg', avg_mode='mixed_won_suffix_usd_space',
         distractor='volume', us_name_max=26),
    dict(id='adv-d-019', broker='shinhan', size=(720, 1600), style='inline', rows=5, market='ETF',
         codes=['482730', '486290', '381180', '371460', '520086'],
         fmt='tri', decimals=1, title='ETF·ETN', tag='5종목', tabs=['ETF', 'ETN'], active_tab=0,
         summary=False, show_id=False, qty_label='보유수량', qty_mode='jup',
         avg_label='매입단가', avg_mode='won_suffix', distractor='volume'),
    dict(id='adv-d-020', broker='kb', size=(1080, 2340), style='cards', rows=10, market='US',
         fmt='grayzero', decimals=2, title='미국 주식', tag='10종목', tabs=['해외', '미국'], active_tab=0,
         summary=False, show_id=True, qty_label='Shares', qty_mode='plain', avg_label='평균매입가',
         avg_mode='usd_space', rate_label='P&L', distractor='volume_eval_us', us_name_max=26),
]

# 화면별 강제 수익률(모든 표기 변형을 화면에 확실히 등장시킨다)
FORCED = {
    'tri': {0: 12.4, 1: -3.2},
    'color': {0: 12.4, 1: -3.2},
    'plus': {0: 12.40, 1: -3.18},
    'paren': {0: -3.18, 1: 12.40},
    'spaced': {0: -3.18, 1: 12.40},
    'grayzero': {0: 0.0, 1: 12.4, 2: -3.18},
}
FMT_DECIMALS = {'tri': 1, 'color': 1, 'plus': 2, 'paren': 2, 'spaced': 2, 'grayzero': 2}


def labels_used_in(cfg):
    used = []
    if cfg['style'] == 'table':
        used += cfg['headers']
    for key in ('name_label', 'qty_label', 'qty_label_us', 'avg_label', 'avg_label_us', 'rate_label'):
        if cfg.get(key):
            used.append(cfg[key])
    return used


def validate_configs():
    assert len(SCREENS) == 20
    ids = [c['id'] for c in SCREENS]
    assert ids == [f'adv-d-{i:03d}' for i in range(1, 21)], ids
    assert all(5 <= c['rows'] <= 15 for c in SCREENS)
    assert len({tuple(c['size']) for c in SCREENS}) >= 5
    for c in SCREENS:
        assert c['decimals'] == FMT_DECIMALS[c['fmt']], (c['id'], c['fmt'], c['decimals'])
        for pos, val in FORCED[c['fmt']].items():
            assert pos < c['rows']
    # 모든 라벨 동의어가 최소 1회 등장
    used = set()
    for c in SCREENS:
        used |= set(labels_used_in(c))
    for label in AVG_LABELS:
        assert label in used, f'avg label unused: {label}'
    for label in QTY_LABELS:
        assert label in used, f'qty label unused: {label}'
    for label in RATE_LABELS:
        assert label in used, f'rate label unused: {label}'
    for label in NAME_LABELS:
        assert label in used, f'name label unused: {label}'
    # 브로커 13개 전부
    assert len({c['broker'] for c in SCREENS}) == 13


def make_tags(cfg):
    tags = ['adversarial-v1', 'agent-d', 'label-matrix', f"rate-{cfg['fmt']}", cfg['style'],
            f"rows-{cfg['rows']}", f"{cfg['size'][0]}x{cfg['size'][1]}"]
    if cfg['market'] == 'US':
        tags += ['us-stock', 'usd']
    elif cfg['market'] == 'MIXED':
        tags += ['us-stock', 'mixed-currency']
    elif cfg['market'] in ('ETF', 'KR_ETF'):
        tags += ['etf-etn']
    if cfg['style'] in ('inline', 'cards', 'volume'):
        tags.append('inline-label')
    if cfg['style'] == 'table' and any(any(ch.isascii() and ch.isalpha() for ch in h) for h in cfg['headers']):
        tags.append('en-or-mixed-header')
    return tags


def make_notes(cfg):
    bits = [
        f"스타일 {cfg['style']}", f"{cfg['size'][0]}x{cfg['size'][1]}", f"{cfg['rows']}행",
        f"수익률 형식 {cfg['fmt']}({cfg['decimals']}자리)",
    ]
    if cfg['market'] == 'US':
        bits.append('미국주식 단독($ 가격·영문명+티커·소수점 수량)')
    elif cfg['market'] == 'MIXED':
        bits.append('한국+미국 혼합(₩/$ 혼용)')
    elif cfg['market'] == 'ETF':
        bits.append('ETF/ETN 전용(긴 이름 폰트 축소)')
    elif cfg['market'] == 'KR_ETF':
        bits.append('한국주식+ETF 혼합')
    labs = labels_used_in(cfg)
    bits.append('라벨: ' + ', '.join(labs))
    return ' / '.join(bits)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', default=OUT_DIR)
    ap.add_argument('--seed', type=int, default=SEED)
    args = ap.parse_args()
    validate_configs()
    pools = build_pools()
    rng = random.Random(args.seed)
    out_dir = args.out
    os.makedirs(out_dir, exist_ok=True)
    produced = []
    for base_cfg in SCREENS:
        cfg = dict(base_cfg)
        cfg['force_rates'] = FORCED[cfg['fmt']]
        w, h = cfg['size']
        rows = build_rows(rng, cfg, pools)
        prof = make_profile(w)
        img = Image.new('RGB', (w, h), '#FFFFFF')
        d = ImageDraw.Draw(img)
        truth_rows = RENDERERS[cfg['style']](img, d, w, h, rng, prof, cfg, rows)
        truth = {
            'id': cfg['id'], 'broker': cfg['broker'], 'app': BROKER_APPS[cfg['broker']],
            'screen': cfg['title'], 'image': f"{cfg['id']}.png", 'synthetic': True,
            'source': 'adversarial-v1 agent-d 라벨·형식 다양성 + 미국주식',
            'notes': make_notes(cfg), 'tags': make_tags(cfg), 'rows': truth_rows,
        }
        write_sample(out_dir, cfg['id'], img, truth)
        produced.append((cfg['id'], len(truth_rows), cfg['style'], cfg['market'], cfg['fmt']))
    for p in produced:
        print(p[0], p[1], p[2], p[3], p[4])
    print(f'생성 {len(produced)}샘플 → {out_dir}')


if __name__ == '__main__':
    sys.exit(main())
