#!/usr/bin/env python3
"""adversarial-v1 agent-b — "밀집·저가독성 테이블" 20장 (adv-b-001 ~ adv-b-020).

고정 seed. 실행:
  python3 benchmarks/ocr/tools/adversarial/agent-b.py
  python3 benchmarks/ocr/tools/adversarial/agent-b.py --only 1,4,16
출력: benchmarks/ocr/dataset/adversarial-v1/agent-b/<id>.{png,json}
"""
import argparse
import json
import math
import os
import random
import re
import sys

from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from _common import (  # noqa: E402
    BENCH, BROKER_APPS, DATASET_DIR, UNIVERSE,
    font as load_font, write_sample,
)

OUT_DIR = os.path.join(DATASET_DIR, 'agent-b')
SEED = 20261223
MIN_CONTRAST = 2.8
MIN_NAME_DESIGN = 16.0       # 1080폭 기준 종목명 최소 폰트(px)
BASE_WIDTH = 1080.0

# ───────────────────────────── 팔레트(저대비 회색 계열, 정답 숫자 ≥ 2.8:1) ─────────────────────────────
PALETTES = {
    'paper': {
        'bg': '#ffffff', 'zebra': '#f8fafc', 'line': '#eef2f6',
        'header_bg': '#f8fafc', 'header_fg': '#9ca3af',
        'name': '#6b7280', 'num': '#7b8494', 'label': '#7b8494', 'code': '#7b8494',
        'rate_pos': '#ef4444', 'rate_neg': '#3b82f6',
        'section': '#6b7280', 'total': '#7b8494', 'total_bg': '#f8fafc',
        'chrome': '#6b7280', 'chrome_muted': '#9ca3af',
    },
    'zebra': {
        'bg': '#ffffff', 'zebra': '#f1f5f9', 'line': '#e5e7eb',
        'header_bg': '#f1f5f9', 'header_fg': '#8a93a2',
        'name': '#6b7280', 'num': '#7c8799', 'label': '#7b8494', 'code': '#7b8494',
        'rate_pos': '#ef4444', 'rate_neg': '#3b82f6',
        'section': '#6b7280', 'total': '#7c8799', 'total_bg': '#f1f5f9',
        'chrome': '#6b7280', 'chrome_muted': '#9ca3af',
    },
    'slate': {
        'bg': '#f8fafc', 'zebra': '#eef2f6', 'line': '#e2e8f0',
        'header_bg': '#eef2f6', 'header_fg': '#7b8494',
        'name': '#64748b', 'num': '#7b8494', 'label': '#7b8494', 'code': '#7b8494',
        'rate_pos': '#ef4444', 'rate_neg': '#3b82f6',
        'section': '#64748b', 'total': '#7b8494', 'total_bg': '#eef2f6',
        'chrome': '#64748b', 'chrome_muted': '#8a93a2',
    },
    'fog': {
        'bg': '#fafafa', 'zebra': '#f4f4f5', 'line': '#e4e4e7',
        'header_bg': '#f4f4f5', 'header_fg': '#8a93a2',
        'name': '#6b7280', 'num': '#7b8494', 'label': '#7b8494', 'code': '#7b8494',
        'rate_pos': '#ef4444', 'rate_neg': '#3b82f6',
        'section': '#6b7280', 'total': '#7b8494', 'total_bg': '#f4f4f5',
        'chrome': '#6b7280', 'chrome_muted': '#9ca3af',
    },
    'dark': {
        'bg': '#111827', 'zebra': '#182233', 'line': '#263244',
        'header_bg': '#182233', 'header_fg': '#94a3b8',
        'name': '#cbd5e1', 'num': '#7b8494', 'label': '#94a3b8', 'code': '#94a3b8',
        'rate_pos': '#f87171', 'rate_neg': '#60a5fa',
        'section': '#cbd5e1', 'total': '#94a3b8', 'total_bg': '#151f30',
        'chrome': '#cbd5e1', 'chrome_muted': '#94a3b8',
    },
}

# ───────────────────────────── 테마·스타일 상수 ─────────────────────────────
TABLE_BLOCK_H = {'header': 36, 'section': 32, 'subtotal': 30, 'total': 32}
TWOLINE_BLOCK_H = {'header': 36, 'section': 34, 'subtotal': 32, 'total': 34}
CHROME_H = 124          # 상태바 52 + 앱바 72
TABS_H = 36
SUMMARY_H = 64
TOP_HEADER_H = 36
FOOTER_H = 56
BOTTOM_GAP = 4

NAME_FRAC = {4: 0.40, 5: 0.35, 6: 0.31, 7: 0.27}
HEADER_LABELS = {
    'qty': ['보유수량', '수량', '보유(주)', '잔고'],
    'avg': ['평단', '평균단가', '매입가', '평단가'],
    'rate': ['수익률', '손익률', '수익율', '평가손익률'],
    'cur': ['현재가', '현재가(원)', '종가'],
    'vol': ['거래량', '거래량(주)', 'Volume'],
    'eval': ['평가금액', '평가금', '매입금액'],
}
INLINE_LABEL = {
    'qty': '보유', 'avg': '평단', 'rate': '수익률',
    'cur': '현재가', 'vol': '거래량', 'eval': '평가금',
}

# 미국 종목: 유니버스에서 확인되는 익숙한 단축 이름 위주(길이 ≤ 18, '/' 없음)
US_TICKERS = [
    'AAPL', 'NVDA', 'MSFT', 'GOOGL', 'AMZN', 'TSLA', 'NFLX', 'INTC', 'ORCL', 'ADBE',
    'V', 'BA', 'NKE', 'PFE', 'PEP', 'TGT', 'CVX', 'CMCSA', 'WMT', 'SHOP',
    'AVGO', 'C', 'F', 'COP', 'LLY', 'MS', 'SBUX', 'DIS', 'CAT', 'XOM',
    'HD', 'GM', 'JNJ', 'MRK', 'TMUS', 'DOW', 'RTX', 'T', 'DE', 'FDX',
    'NUE', 'ABBV', 'ACN', 'MA', 'SNOW', 'BLK', 'CRM', 'NOW', 'ABNB', 'FTNT',
    'HAL', 'MCD',
]

# ───────────────────────────── 20장 명세 ─────────────────────────────
# columns: 화면에 그릴 컬럼 순서(첫 컬럼은 name 고정, 나머지는 샘플별 rng로 섞는다)
SPECS = [
    # 001 — 6열 표 + 국내/해외/ETF 섹션·소계·합계, 밝은 종이 테마
    dict(broker='miraeasset', size=(1080, 2340), style='table', theme='paper',
         n_rows=18, sections=[7, 5, 6], columns=['name', 'qty', 'avg', 'rate', 'cur', 'vol'],
         row_h=78, name_size=21, cell_size=18, header_size=13, code_policy=('some', 0.5),
         rate_style='mixed', decimals=2, qty_unit=True, avg_unit=True,
         summary=True, tabs=True, title='보유종목'),
    # 002 — 5열 표, 중간 컬럼 헤더 2회 반복
    dict(broker='shinhan', size=(1080, 2340), style='table', theme='zebra',
         n_rows=20, sections=None, columns=['name', 'qty', 'avg', 'rate', 'vol'],
         row_h=80, name_size=21, cell_size=18, header_size=13, code_policy=('some', 0.4),
         rate_style='signed', decimals=2, qty_unit=False, avg_unit=False,
         summary=False, tabs=True, title='보유종목', repeat_after=[7, 14]),
    # 003 — 헤더 스크롤 아웃(상단 컬럼 헤더 없음, 인라인 라벨), 거래량 강조, 22행
    dict(broker='kiwoom', size=(1080, 2340), style='table', theme='slate',
         n_rows=22, sections=None, columns=['name', 'qty', 'avg', 'rate', 'vol', 'cur'],
         row_h=80, name_size=20, cell_size=18, header_size=12, code_policy='all',
         rate_style='arrow', decimals=1, qty_unit=False, avg_unit=False,
         summary=False, tabs=False, title='투자현황', headerless=True, emph_vol=True),
    # 004 — 2줄 행 28행(최다 행), 다크 모드, 오른쪽 현재가, 색상만 수익률
    dict(broker='toss', size=(1080, 2400), style='two_line', theme='dark',
         n_rows=28, sections=None, columns=[],
         row_h=70, name_size=22, cell_size=14, code_policy='none',
         rate_style='color', decimals=2, qty_unit=True, avg_unit=True, right_info=True,
         summary=False, tabs=False, title='보유 종목'),
    # 005 — 헤더 없음(인라인 라벨) + 6열 + ▲▼ 수익률, 17행
    dict(broker='kb', size=(1080, 2340), style='table', theme='fog',
         n_rows=17, sections=None, columns=['name', 'qty', 'avg', 'cur', 'rate', 'vol'],
         row_h=86, name_size=22, cell_size=19, header_size=13, code_policy=('some', 0.5),
         rate_style='arrow', decimals=2, qty_unit=True, avg_unit=True,
         summary=True, tabs=True, title='잔고', headerless=True),
    # 006 — 6열 표, 괄호형 수익률, 중간 헤더 2회 반복, 21행
    dict(broker='samsung', size=(1080, 2340), style='table', theme='paper',
         n_rows=21, sections=None, columns=['name', 'rate', 'avg', 'qty', 'cur', 'vol'],
         row_h=74, name_size=20, cell_size=18, header_size=13, code_policy=('some', 0.45),
         rate_style='paren', decimals=1, qty_unit=False, avg_unit=True,
         summary=True, tabs=True, title='보유종목', repeat_after=[7, 14]),
    # 007 — 720×1600 저해상도, 2줄 행 24행
    dict(broker='shinhan', size=(720, 1600), style='two_line', theme='zebra',
         n_rows=24, sections=None, columns=[],
         row_h=72, name_size=23, cell_size=14, code_policy='none',
         rate_style='mixed', decimals=2, qty_unit=True, avg_unit=True, right_info=False,
         summary=False, tabs=False, title='보유종목'),
    # 008 — 6열 표 + 섹션/소계/합계, 부호형 수익률, 16행
    dict(broker='hantu', size=(1080, 2340), style='table', theme='zebra',
         n_rows=16, sections=[6, 5, 5], columns=['name', 'qty', 'avg', 'rate', 'cur', 'vol'],
         row_h=76, name_size=21, cell_size=18, header_size=13, code_policy=('some', 0.5),
         rate_style='signed', decimals=2, qty_unit=True, avg_unit=False,
         summary=True, tabs=True, title='보유종목'),
    # 009 — 30행 최밀집 5열 표, 다크 모드, 코드 전부 표시, 색상만 수익률
    dict(broker='nh', size=(1080, 2400), style='table', theme='dark',
         n_rows=30, sections=None, columns=['name', 'qty', 'avg', 'rate', 'vol'],
         row_h=68, name_size=20, cell_size=18, header_size=12, code_policy='all',
         rate_style='color', decimals=2, qty_unit=False, avg_unit=False,
         summary=False, tabs=False, title='보유종목'),
    # 010 — 2줄 행 24행, 밝은 slate 테마, 오른쪽 현재가, ▲▼ 수익률, 요약 있음
    dict(broker='miraeasset', size=(1080, 2400), style='two_line', theme='slate',
         n_rows=24, sections=None, columns=[],
         row_h=74, name_size=22, cell_size=14, code_policy='none',
         rate_style='arrow', decimals=2, qty_unit=False, avg_unit=True, right_info=True,
         summary=True, tabs=False, title='투자현황'),
    # 011 — 7열 표(현재가·거래량·평가금액), 헤더 1회 반복, 18행
    dict(broker='kakaopay', size=(1080, 2340), style='table', theme='paper',
         n_rows=18, sections=None, columns=['name', 'qty', 'avg', 'rate', 'cur', 'vol', 'eval'],
         row_h=82, name_size=20, cell_size=17, header_size=12, code_policy=('some', 0.4),
         rate_style='mixed', decimals=2, qty_unit=True, avg_unit=False,
         summary=True, tabs=True, title='보유종목', repeat_after=[9], emph_vol=True),
    # 012 — 헤더 없음(인라인 라벨) 5열 표, 괄호형 수익률, 19행
    dict(broker='db', size=(1080, 2340), style='table', theme='fog',
         n_rows=19, sections=None, columns=['name', 'qty', 'avg', 'rate', 'vol'],
         row_h=84, name_size=22, cell_size=19, header_size=12, code_policy=('some', 0.5),
         rate_style='paren', decimals=2, qty_unit=False, avg_unit=True,
         summary=True, tabs=True, title='잔고', headerless=True),
    # 013 — 900×2000, 6열 표 + 섹션/소계/합계, 20행, 코드 전부 표시
    dict(broker='hanwha', size=(900, 2000), style='table', theme='zebra',
         n_rows=20, sections=[8, 6, 6], columns=['name', 'qty', 'avg', 'rate', 'cur', 'vol'],
         row_h=70, name_size=21, cell_size=18, header_size=12, code_policy='all',
         rate_style='signed', decimals=2, qty_unit=True, avg_unit=True,
         summary=True, tabs=True, title='보유종목'),
    # 014 — 720×1600 저해상도, 2줄 행 22행, 색상만 수익률
    dict(broker='kiwoom', size=(720, 1600), style='two_line', theme='fog',
         n_rows=22, sections=None, columns=[],
         row_h=76, name_size=24, cell_size=14, code_policy='none',
         rate_style='color', decimals=1, qty_unit=False, avg_unit=True, right_info=False,
         summary=True, tabs=False, title='투자현황'),
    # 015 — 900×2000, 2줄 행 21행, 오른쪽 현재가, 혼합 수익률, 일부 코드
    dict(broker='samsung', size=(900, 2000), style='two_line', theme='paper',
         n_rows=21, sections=None, columns=[],
         row_h=78, name_size=23, cell_size=15, code_policy=('some', 0.35),
         rate_style='mixed', decimals=2, qty_unit=True, avg_unit=True, right_info=True,
         summary=True, tabs=True, title='보유종목'),
    # 016 — 7열 표 다크 모드, 24행, 헤더 2회 반복, ▲▼ 수익률
    dict(broker='kb', size=(1080, 2400), style='table', theme='dark',
         n_rows=24, sections=None, columns=['name', 'qty', 'avg', 'rate', 'cur', 'vol', 'eval'],
         row_h=76, name_size=20, cell_size=17, header_size=12, code_policy=('some', 0.4),
         rate_style='arrow', decimals=2, qty_unit=True, avg_unit=True,
         summary=False, tabs=True, title='보유종목', repeat_after=[8, 16]),
    # 017 — 4열 표 + 섹션/소계/합계, 26행(최다 행 2), 괄호형 수익률
    dict(broker='ebest', size=(1080, 2400), style='table', theme='paper',
         n_rows=26, sections=[10, 8, 8], columns=['name', 'qty', 'avg', 'rate'],
         row_h=70, name_size=20, cell_size=17, header_size=12, code_policy=('some', 0.5),
         rate_style='paren', decimals=2, qty_unit=False, avg_unit=False,
         summary=False, tabs=False, title='보유종목'),
    # 018 — 2줄 행 20행, 일부 코드 메타줄, 색상만 수익률
    dict(broker='nh', size=(1080, 2400), style='two_line', theme='zebra',
         n_rows=20, sections=None, columns=[],
         row_h=78, name_size=22, cell_size=15, code_policy=('some', 0.4),
         rate_style='color', decimals=2, qty_unit=True, avg_unit=True, right_info=False,
         summary=True, tabs=True, title='투자현황'),
    # 019 — 720×1600 다크 모드 2줄 행 22행, 오른쪽 현재가, 부호형 수익률
    dict(broker='other', size=(720, 1600), style='two_line', theme='dark',
         n_rows=22, sections=None, columns=[],
         row_h=78, name_size=24, cell_size=14, code_policy='none',
         rate_style='signed', decimals=2, qty_unit=False, avg_unit=False, right_info=True,
         summary=True, tabs=False, title='내 주식'),
    # 020 — 900×2000, 2줄 행 + 섹션/소계/합계, 22행, 코드 전부 메타줄
    dict(broker='other', size=(900, 2000), style='two_line', theme='slate',
         n_rows=22, sections=[8, 7, 7], columns=[],
         row_h=76, name_size=22, cell_size=14, code_policy='all',
         rate_style='mixed', decimals=2, qty_unit=True, avg_unit=True, right_info=False,
         summary=False, tabs=False, title='보유종목'),
]

FX_USD_KRW = 1380.0


# ───────────────────────────── 색 대비 ─────────────────────────────
def _rel_luminance(hex_color):
    h = hex_color.lstrip('#')
    r, g, b = (int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4))

    def lin(c):
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

    return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)


def contrast_ratio(fg, bg):
    a, b = _rel_luminance(fg), _rel_luminance(bg)
    hi, lo = max(a, b), min(a, b)
    return (hi + 0.05) / (lo + 0.05)


def rate_color(pal, rate):
    return pal['rate_pos'] if rate > 0 else pal['rate_neg']


def fmt_int(n):
    return f"{int(round(n)):,}"


def fmt_num(n):
    if abs(n - round(n)) < 1e-6:
        return fmt_int(n)
    return f"{n:,.2f}"


def fmt_signed(n):
    return f"{'+' if n >= 0 else '-'}{fmt_int(abs(n))}"


# ───────────────────────────── 유니버스 ─────────────────────────────
def load_pools():
    data = json.load(open(UNIVERSE, encoding='utf-8'))

    def clean_name(name):
        return (
            2 <= len(name) <= 10 and '(' not in name and ')' not in name and '1신' not in name
            and re.fullmatch(r'[가-힣A-Za-z0-9&.\- ]+', name) is not None
        )

    by_name = {}
    for e in sorted(data, key=lambda x: (x.get('name', ''), x.get('code', x.get('ticker', '')))):
        if e.get('locale') == 'KR' and e.get('code') and e.get('kind') == 'stock' and e.get('market') in ('KOSPI', 'KOSDAQ'):
            if clean_name(e['name']) and e['name'] not in by_name:
                by_name[e['name']] = {'name': e['name'], 'code': e['code'], 'ticker': None, 'us': False, 'etf': False}
    kr = sorted(by_name.values(), key=lambda x: (x['name'], x['code']))

    by_name = {}
    for e in sorted(data, key=lambda x: (x.get('name', ''), x.get('code', ''))):
        if e.get('locale') == 'KR' and e.get('code') and e.get('kind') == 'etf':
            if 4 <= len(e['name']) <= 12 and '(' not in e['name'] and ')' not in e['name'] \
                    and re.fullmatch(r'[가-힣A-Za-z0-9&.\- ]+', e['name']) and e['name'] not in by_name:
                by_name[e['name']] = {'name': e['name'], 'code': e['code'], 'ticker': None, 'us': False, 'etf': True}
    etf = sorted(by_name.values(), key=lambda x: (x['name'], x['code']))

    ticker_map = {}
    for e in data:
        if e.get('locale') == 'US' and e.get('ticker') and e.get('kind') == 'stock':
            if e['ticker'] not in ticker_map and len(e.get('name', '')) <= 18 and '/' not in e.get('name', ''):
                ticker_map[e['ticker']] = e
    us = []
    for t in US_TICKERS:
        e = ticker_map.get(t)
        if e:
            us.append({'name': e['name'], 'code': None, 'ticker': e['ticker'], 'us': True, 'etf': False})
    us.sort(key=lambda x: (x['name'], x['ticker']))
    if len(us) < 8:
        raise RuntimeError(f'US pool too small: {len(us)}')
    return {'kr': kr, 'etf': etf, 'us': us}


# ───────────────────────────── 행 데이터 ─────────────────────────────
def make_row(entry, rng, spec, shown_keys, right_info):
    us = entry['us']
    if us:
        if rng.random() < 0.35:
            qty_num = round(rng.uniform(0.5, 35.0), 2)
        else:
            qty_num = float(rng.randint(1, 30))
        avg_num = round(rng.uniform(10.0, 780.0), 2)
    else:
        r = rng.random()
        if r < 0.62:
            qty_num = float(rng.randint(1, 30))
        elif r < 0.92:
            qty_num = float(rng.randint(31, 400))
        else:
            qty_num = float(rng.randint(500, 2400))
        if entry['etf']:
            avg_num = float(rng.randint(4_000, 95_000))
        else:
            avg_num = float(rng.choice([rng.randint(3_500, 150_000), rng.randint(1_500, 9_000), rng.randint(10_000, 80_000)]))

    dec = spec['decimals']
    sign = rng.choice([-1, 1])
    if sign < 0:
        mag = rng.uniform(0.5, 32) if rng.random() > 0.1 else rng.uniform(30, 45)
    else:
        mag = rng.uniform(0.5, 42) if rng.random() > 0.12 else rng.uniform(40, 68)
    rate = round(sign * mag, dec)
    if rate == 0 or abs(rate) < 10 ** (-dec):
        rate = round(sign * (10 ** (-dec) + 0.1), dec)

    if us:
        cur_num = round(avg_num * (1 + rate / 100.0), 2)
    else:
        cur_num = float(max(100, int(round(avg_num * (1 + rate / 100.0)))))
    volume = rng.randint(30_000, 9_500_000) if rng.random() > 0.15 else rng.randint(1_000_000, 12_000_000)
    eval_num = avg_num * qty_num if us else float(round(avg_num * qty_num))

    if us and abs(qty_num - round(qty_num)) > 1e-9:
        qty_core = f"{qty_num:,.2f}"
    else:
        qty_core = fmt_int(qty_num)
    qty_text = qty_core + ('주' if spec['qty_unit'] else '')
    avg_core = f"${avg_num:,.2f}" if us else fmt_int(avg_num)
    avg_text = avg_core + ('원' if (not us and spec['avg_unit']) else '')
    cur_text = f"${cur_num:,.2f}" if us else fmt_int(cur_num)
    vol_text = fmt_int(volume)
    eval_text = f"${eval_num:,.2f}" if us else fmt_int(eval_num)

    style = spec['rate_style']
    if style == 'mixed':
        style = rng.choice(['signed', 'color', 'paren', 'arrow'])
    if style == 'signed':
        rate_disp = f"{rate:+.{dec}f}%"
    elif style == 'color':
        rate_disp = f"{abs(rate):.{dec}f}%"
    elif style == 'paren':
        rate_disp = f"({rate:+.{dec}f}%)"
    elif style == 'arrow':
        rate_disp = ('▲' if rate > 0 else '▼') + f"{abs(rate):.{dec}f}%"
    else:
        raise ValueError(style)

    policy = spec['code_policy']
    if policy == 'all':
        code_printed = True
    elif policy == 'none':
        code_printed = False
    else:
        code_printed = rng.random() < policy[1]
    code_value = entry.get('code') or entry.get('ticker')
    code_text = code_value if code_printed else None
    code_visible = bool(code_printed and entry.get('code'))

    # 화면에 함께 그린 다른 큰 숫자(거래량·현재가·평가금액) → 오답 유도용
    dist_q = []
    for key in ('cur', 'vol', 'eval'):
        if key in shown_keys:
            dist_q.append({'cur': cur_text, 'vol': vol_text, 'eval': eval_text}[key])
    if right_info:
        dist_q.append(cur_text)
    dist_avg = [cur_text] if ('cur' in shown_keys or right_info) else []

    cost_krw = avg_num * qty_num * (FX_USD_KRW if us else 1.0)
    return {
        'name': entry['name'],
        'code': entry.get('code'),
        'ticker': entry.get('ticker'),
        'us': us,
        'etf': entry['etf'],
        'qty_num': qty_num,
        'avg_num': avg_num,
        'rate': rate,
        'cur_num': cur_num,
        'volume': volume,
        'eval_num': eval_num,
        'cost_krw': cost_krw,
        'eval_krw': cost_krw * (1 + rate / 100.0),
        'disp': {'qty': qty_text, 'avg': avg_text, 'rate': rate_disp, 'cur': cur_text, 'vol': vol_text, 'eval': eval_text},
        'truth_rate': f"{rate:+.{dec}f}",
        'code_printed': code_printed,
        'code_text': code_text,
        'code_visible': code_visible,
        'dist_q': dist_q,
        'dist_avg': dist_avg,
    }


def compute_stats(rows):
    cost = sum(r['cost_krw'] for r in rows)
    ev = sum(r['eval_krw'] for r in rows)
    pl = ev - cost
    rate = (pl / cost * 100.0) if cost else 0.0
    return {
        'cost': cost, 'eval': ev, 'pl': pl, 'rate': rate,
        'qty': sum(r['qty_num'] for r in rows),
        'vol': sum(r['volume'] for r in rows),
    }


def truth_for(row, spec):
    out = {'name': row['name']}
    if row['code']:
        out['code'] = row['code']
    if row['ticker']:
        out['ticker'] = row['ticker']
    out['quantity'] = row['disp']['qty']
    out['profitRate'] = row['truth_rate']
    out['averagePrice'] = row['disp']['avg']
    out['codeVisible'] = row['code_visible']
    dist = {}
    if row['dist_q']:
        dist['quantity'] = list(row['dist_q'])
    if row['dist_avg']:
        dist['averagePrice'] = list(row['dist_avg'])
    if dist:
        out['distractors'] = dist
    return out


# ───────────────────────────── 렌더러 ─────────────────────────────
def render_sample(idx, spec, pools):
    sid = f'adv-b-{idx:03d}'
    rng = random.Random(SEED + idx * 1009)
    w, h = spec['size']
    s = w / BASE_WIDTH
    vh = int(round(h / s))
    pal = PALETTES[spec['theme']]

    def P(v):
        return int(round(v * s))

    def FS(v):
        return max(6, int(round(v * s)))

    def F(kind, px):
        return load_font(kind, max(6, int(px)))

    img = Image.new('RGB', (w, h), pal['bg'])
    d = ImageDraw.Draw(img)
    M = P(42)
    W = w - 2 * M
    is_table = spec['style'] == 'table'
    checks = []
    truth_rows = []
    min_name_reached = {'size': 10 ** 9}

    def reg(fg, bg, label):
        r = contrast_ratio(fg, bg)
        checks.append((r, label, fg, bg))
        if r + 1e-9 < MIN_CONTRAST:
            raise AssertionError(f'{sid}: contrast {r:.2f} < {MIN_CONTRAST} for {label} ({fg} on {bg})')

    def fit_font(text, kind, size_px, min_px, max_w):
        size = max(int(min_px), int(round(size_px)))
        f = F(kind, size)
        while size > int(min_px) and d.textlength(text, font=f) > max_w:
            size -= 1
            f = F(kind, size)
        tw = d.textlength(text, font=f)
        if tw > max_w + 0.5:
            raise AssertionError(f'{sid}: text does not fit: "{text}" ({tw:.1f} > {max_w:.1f})')
        return f, size, tw

    # ── 컬럼/폰트 계획 ──
    cols = []
    labels = {}
    w_name = 0
    if is_table:
        num_cols = list(spec['columns'][1:])
        rng.shuffle(num_cols)
        cols = ['name'] + num_cols
        w_name = int(round(W * NAME_FRAC[len(cols)]))
        name_avail = w_name - P(12)
        if not spec.get('headerless'):
            for key in num_cols:
                labels[key] = rng.choice(HEADER_LABELS[key])
    else:
        name_avail = W - (P(190) if spec.get('right_info') else 0) - P(16)
    min_name_px = FS(MIN_NAME_DESIGN)

    seen_names = set()

    def select_entries(pool, count):
        cands = [
            e for e in pool
            if e['name'] not in seen_names
            and d.textlength(e['name'], font=F('medium', min_name_px)) <= name_avail
        ]
        if len(cands) < count:
            raise RuntimeError(f'{sid}: not enough name candidates ({len(cands)} < {count})')
        chosen = rng.sample(cands, count)
        for e in chosen:
            seen_names.add(e['name'])
        return chosen

    group_rows = None
    if spec.get('sections'):
        sec_labels = ['국내주식', '해외주식', 'ETF']
        sec_pools = [pools['kr'], pools['us'], pools['etf']]
        group_rows = []
        all_rows = []
        for label, pool, cnt in zip(sec_labels, sec_pools, spec['sections']):
            entries = select_entries(pool, cnt)
            rs = [make_row(e, rng, spec, set(cols[1:]) if is_table else set(), spec.get('right_info', False)) for e in entries]
            group_rows.append((label, rs))
            all_rows.extend(rs)
    else:
        entries = select_entries(pools['kr'], spec['n_rows'])
        all_rows = [make_row(e, rng, spec, set(cols[1:]) if is_table else set(), spec.get('right_info', False)) for e in entries]

    # ── 숫자 컬럼 폭 배분(내용 폭을 보장하고 남는 폭은 비례 배분) ──
    col_rect = {}
    cell_design = spec['cell_size']
    header_design = spec.get('header_size', 12)
    if is_table:
        num_cols = cols[1:]
        while True:
            needs = []
            for key in num_cols:
                vkind = 'medium' if (key == 'rate' or (key == 'vol' and spec.get('emph_vol'))) else 'regular'
                vf = F(vkind, FS(cell_design))
                val_w = max((d.textlength(r['disp'][key], font=vf) for r in all_rows), default=0)
                hf = F('regular', FS(header_design))
                htext = labels.get(key, INLINE_LABEL[key]) if spec.get('headerless') else labels[key]
                hw = d.textlength(htext, font=hf)
                needs.append(int(math.ceil(max(val_w, hw))) + P(16))
            remaining = W - w_name
            if sum(needs) <= remaining:
                break
            if cell_design > 14:
                cell_design -= 1
            elif header_design > 10:
                header_design -= 1
            else:
                raise RuntimeError(f'{sid}: cannot fit columns (needs={sum(needs)} > {remaining})')
        slack = remaining - sum(needs)
        base_sum = sum(needs)
        widths = [needs[i] + int(slack * needs[i] / base_sum) for i in range(len(needs))]
        widths[-1] += remaining - sum(widths)
        x = M
        col_rect['name'] = (x, x + w_name)
        x += w_name
        for key, cw in zip(num_cols, widths):
            col_rect[key] = (x, x + cw)
            x += cw
        assert x == w - M, (x, w - M)

    # ── 블록 목록과 높이 맞춤 ──
    blocks = []
    if group_rows is not None:
        for label, rs in group_rows:
            blocks.append(('section', label, rs))
            for r in rs:
                blocks.append(('stock', r))
            blocks.append(('subtotal', label, rs))
        blocks.append(('total', '합계', all_rows))
    else:
        repeats = set(spec.get('repeat_after') or [])
        for i, r in enumerate(all_rows):
            if i in repeats and i > 0:
                blocks.append(('header',))
            blocks.append(('stock', r))
    block_design_h = TABLE_BLOCK_H if is_table else TWOLINE_BLOCK_H

    def block_px(block, rh_px):
        if block[0] == 'stock':
            return rh_px
        return P(block_design_h[block[0]])

    fixed_px = (
        P(CHROME_H)
        + (P(TABS_H) if spec.get('tabs') else 0)
        + (P(SUMMARY_H) if spec.get('summary') else 0)
        + (P(TOP_HEADER_H) if (is_table and not spec.get('headerless')) else 0)
        + P(FOOTER_H + BOTTOM_GAP)
    )
    avail_px = h - fixed_px
    rh_design = spec['row_h']
    min_rh = 60 if is_table else 66
    while True:
        rh_px = P(rh_design)
        used_px = sum(block_px(b, rh_px) for b in blocks)
        if used_px <= avail_px:
            break
        rh_design -= 1
        if rh_design < min_rh:
            raise RuntimeError(f'{sid}: rows overflow even at min row_h (used={used_px}, avail={avail_px})')
    if not (60 <= rh_design <= 88):
        raise AssertionError(f'{sid}: row_h {rh_design} out of 60..88')

    # ── 그리기 헬퍼 ──
    def draw_status(top):
        time_str = rng.choice(['오후 2:19', '오전 11:05', '오후 4:48', '오후 9:12', '오전 8:37'])
        d.text((M, top + P(12)), time_str, font=F('regular', FS(23)), fill=pal['chrome'], anchor='la')
        d.text((w - M, top + P(14)), '5G', font=F('medium', FS(19)), fill=pal['chrome'], anchor='ra')
        bx = w - M - P(40)
        for i in range(4):
            bh = P(6) + i * P(4)
            d.rectangle([bx - i * P(8), top + P(37) - bh, bx - i * P(8) + P(5), top + P(37)], fill=pal['chrome'])
        # 배터리
        batt_x = w - M - P(16)
        d.rectangle([batt_x, top + P(20), batt_x + P(14), top + P(34)], outline=pal['chrome'], width=max(1, P(1)))
        d.rectangle([batt_x + P(2), top + P(22), batt_x + P(11), top + P(32)], fill=pal['chrome'])

    def draw_appbar(top):
        d.text((M, top + P(4)), BROKER_APPS[spec['broker']], font=F('regular', FS(16)), fill=pal['chrome_muted'], anchor='la')
        d.text((M, top + P(22)), spec['title'], font=F('medium', FS(31)), fill=pal['name'], anchor='la')
        d.text((w - M, top + P(37)), '검색', font=F('regular', FS(17)), fill=pal['chrome_muted'], anchor='rm')

    def draw_tabs(top):
        names = ['보유종목', '투자손익', '거래내역']
        xs = [M, M + P(132), M + P(264)]
        for i, (nm, xx) in enumerate(zip(names, xs)):
            active = i == 0
            d.text((xx, top + P(18)), nm, font=F('medium' if active else 'regular', FS(18)),
                   fill=pal['total'] if active else pal['chrome_muted'], anchor='lm')
        d.line([(0, top + P(35)), (w, top + P(35))], fill=pal['line'], width=1)
        d.line([(M, top + P(34)), (M + P(76), top + P(34))], fill=pal['total'], width=max(2, P(2)))

    def draw_summary(top, st):
        d.rectangle([0, top, w, top + P(SUMMARY_H)], fill=pal['header_bg'])
        left_val = f"{fmt_int(st['eval'])}원"
        pl = st['pl']
        right_val = f"{fmt_signed(pl)}원 ({st['rate']:+.2f}%)"
        left_size = 24
        right_size = 19
        while True:
            lf = F('medium', FS(left_size))
            rf = F('medium', FS(right_size))
            if d.textlength(left_val, font=lf) + d.textlength(right_val, font=rf) + P(48) <= W:
                break
            if right_size > 12:
                right_size -= 1
            elif left_size > 16:
                left_size -= 1
            else:
                raise RuntimeError(f'{sid}: summary text overflow')
        d.text((M, top + P(7)), '총 평가금액', font=F('regular', FS(13)), fill=pal['label'], anchor='la')
        d.text((M, top + P(23)), left_val, font=F('medium', FS(left_size)), fill=pal['num'], anchor='la')
        d.text((w - M, top + P(7)), '평가손익', font=F('regular', FS(13)), fill=pal['label'], anchor='ra')
        d.text((w - M, top + P(27)), right_val, font=F('medium', FS(right_size)), fill=rate_color(pal, st['rate']), anchor='ra')
        d.line([(0, top + P(SUMMARY_H) - 1), (w, top + P(SUMMARY_H) - 1)], fill=pal['line'], width=1)

    def draw_header(top):
        d.rectangle([0, top, w, top + P(TOP_HEADER_H)], fill=pal['header_bg'])
        cy = top + P(TOP_HEADER_H) // 2
        hf = F('regular', FS(header_design))
        x0, _x1 = col_rect['name']
        d.text((x0 + P(6), cy), '종목명', font=hf, fill=pal['header_fg'], anchor='lm')
        for key in cols[1:]:
            x0c, x1c = col_rect[key]
            d.text((x1c - P(2), cy), labels[key], font=hf, fill=pal['header_fg'], anchor='rm')
        d.line([(0, top + P(TOP_HEADER_H) - 1), (w, top + P(TOP_HEADER_H) - 1)], fill=pal['line'], width=1)

    def draw_section(top, height_design, label, rs):
        hh = P(height_design)
        d.rectangle([0, top, w, top + hh], fill=pal['header_bg'])
        d.line([(0, top), (w, top)], fill=pal['line'], width=1)
        d.line([(0, top + hh - 1), (w, top + hh - 1)], fill=pal['line'], width=1)
        cy = top + hh // 2
        d.rectangle([M, top + int(hh * 0.26), M + max(2, P(3)), top + int(hh * 0.74)], fill=pal['total'])
        d.text((M + P(12), cy), label, font=F('medium', FS(19)), fill=pal['section'], anchor='lm')
        st = compute_stats(rs)
        d.text((w - M, cy), f"{len(rs)}종목 · 평가금액 {fmt_int(st['eval'])}원", font=F('regular', FS(14)),
               fill=pal['label'], anchor='rm')

    def draw_total_row(top, height_design, label, rs):
        hh = P(height_design)
        d.rectangle([0, top, w, top + hh], fill=pal['total_bg'])
        d.line([(0, top + hh - 1), (w, top + hh - 1)], fill=pal['line'], width=1)
        st = compute_stats(rs)
        cy = top + hh // 2
        if is_table:
            x0, _ = col_rect['name']
            d.text((x0 + P(6), cy), label, font=F('medium', FS(16)), fill=pal['total'], anchor='lm')
            for key in cols[1:]:
                _x0c, x1c = col_rect[key]
                rx = x1c - P(2)
                if key == 'qty':
                    txt = fmt_num(st['qty']) + ('주' if spec['qty_unit'] else '')
                    fill = pal['total']
                elif key == 'rate':
                    rt = round(st['rate'], spec['decimals'])
                    if abs(rt) < 10 ** (-spec['decimals']):
                        rt = 10 ** (-spec['decimals'])
                    txt = f"{rt:+.{spec['decimals']}f}%"
                    fill = rate_color(pal, rt)
                elif key == 'vol':
                    txt, fill = fmt_int(st['vol']), pal['total']
                elif key == 'eval':
                    txt, fill = fmt_int(st['eval']), pal['total']
                else:
                    txt, fill = '—', pal['label']
                d.text((rx, cy), txt, font=F('medium' if key == 'rate' else 'regular', FS(spec['cell_size'])),
                       fill=fill, anchor='rm')
        else:
            lf = F('medium', FS(17))
            d.text((M + P(6), cy), label, font=lf, fill=pal['total'], anchor='lm')
            left_end = M + P(6) + d.textlength(label, font=lf)
            rf_size = spec['cell_size'] + 1
            while True:
                rf = F('regular', FS(rf_size))
                rmed = F('medium', FS(rf_size))
                sign_rate = round(st['rate'], 2)
                if abs(sign_rate) < 0.005:
                    sign_rate = 0.01
                rate_txt = f"{sign_rate:+.2f}%"
                prefix = f"평가금액 {fmt_int(st['eval'])}원 · 수익률 "
                total_w = d.textlength(prefix, font=rf) + d.textlength(rate_txt, font=rmed)
                start_x = w - M - total_w
                if start_x >= left_end + P(16) or rf_size <= 9:
                    break
                rf_size -= 1
            if start_x < left_end + P(8):
                raise RuntimeError(f'{sid}: total row text overlap')
            d.text((start_x, cy), prefix, font=rf, fill=pal['total'], anchor='lm')
            d.text((w - M, cy), rate_txt, font=rmed, fill=rate_color(pal, sign_rate), anchor='rm')

    def draw_table_stock(top, row_h_px, row, stripe):
        bg = pal['zebra'] if stripe else pal['bg']
        d.rectangle([0, top, w, top + row_h_px], fill=bg)
        d.line([(0, top + row_h_px - 1), (w, top + row_h_px - 1)], fill=pal['line'], width=1)
        x0, x1 = col_rect['name']
        avail = (x1 - x0) - P(12)
        name_cy = top + int(round(row_h_px * (0.40 if row['code_printed'] else 0.50)))
        nf, nsz, _tw = fit_font(row['name'], 'medium', FS(spec['name_size']), min_name_px, avail)
        min_name_reached['size'] = min(min_name_reached['size'], nsz / s)
        d.text((x0 + P(6), name_cy), row['name'], font=nf, fill=pal['name'], anchor='lm')
        reg(pal['name'], bg, 'name')
        if row['code_printed']:
            code_cy = top + int(round(row_h_px * 0.72))
            cf = F('regular', FS(spec.get('code_size', 12)))
            if d.textlength(row['code_text'], font=cf) > avail:
                raise AssertionError(f'{sid}: code does not fit: {row["code_text"]}')
            d.text((x0 + P(6), code_cy), row['code_text'], font=cf, fill=pal['code'], anchor='lm')
            reg(pal['code'], bg, 'code')
        for key in cols[1:]:
            _x0c, x1c = col_rect[key]
            rx = x1c - P(2)
            text = row['disp'][key]
            if key == 'rate':
                fill = rate_color(pal, row['rate'])
            else:
                fill = pal['num']
            kind = 'medium' if (key == 'rate' or (key == 'vol' and spec.get('emph_vol'))) else 'regular'
            vf = F(kind, FS(cell_design))
            if spec.get('headerless'):
                lcy = top + int(round(row_h_px * 0.28))
                vcy = top + int(round(row_h_px * 0.68))
                lf = F('regular', FS(header_design))
                d.text((rx, lcy), INLINE_LABEL[key], font=lf, fill=pal['label'], anchor='rm')
                d.text((rx, vcy), text, font=vf, fill=fill, anchor='rm')
            else:
                vcy = top + row_h_px // 2
                d.text((rx, vcy), text, font=vf, fill=fill, anchor='rm')
            if d.textlength(text, font=vf) > (x1c - _x0c) - P(2):
                raise AssertionError(f'{sid}: cell overflow {key}={text}')
            reg(fill, bg, f'val:{key}')

    def draw_twoline_stock(top, row_h_px, row, stripe):
        bg = pal['zebra'] if stripe else pal['bg']
        d.rectangle([0, top, w, top + row_h_px], fill=bg)
        d.line([(0, top + row_h_px - 1), (w, top + row_h_px - 1)], fill=pal['line'], width=1)
        line1_cy = top + int(round(row_h_px * 0.37))
        meta_cy = top + int(round(row_h_px * 0.72))
        name_limit = w - M - P(6)
        if spec.get('right_info'):
            cur_txt = row['disp']['cur']
            vf = F('medium', FS(spec['cell_size'] + 1))
            lf = F('regular', FS(spec['cell_size']))
            vw = d.textlength(cur_txt, font=vf)
            lw = d.textlength('현재가', font=lf)
            right_x = w - M
            d.text((right_x, line1_cy), cur_txt, font=vf, fill=pal['num'], anchor='rm')
            d.text((right_x - vw - P(5), line1_cy), '현재가', font=lf, fill=pal['label'], anchor='rm')
            reg(pal['num'], bg, 'cur')
            name_limit = right_x - vw - P(5) - lw - P(12)
        name_avail = name_limit - (M + P(6))
        nf, nsz, _tw = fit_font(row['name'], 'medium', FS(spec['name_size']), min_name_px, name_avail)
        min_name_reached['size'] = min(min_name_reached['size'], nsz / s)
        d.text((M + P(6), line1_cy), row['name'], font=nf, fill=pal['name'], anchor='lm')
        reg(pal['name'], bg, 'name')

        segments = []
        if row['code_printed']:
            segments.append((row['code_text'], 'regular', pal['code']))
            segments.append((' · ', 'regular', pal['label']))
        segments += [
            ('수량 ', 'regular', pal['label']),
            (row['disp']['qty'], 'regular', pal['num']),
            (' · ', 'regular', pal['label']),
            ('평단 ', 'regular', pal['label']),
            (row['disp']['avg'], 'regular', pal['num']),
            (' · ', 'regular', pal['label']),
            ('수익률 ', 'regular', pal['label']),
            (row['disp']['rate'], 'medium', rate_color(pal, row['rate'])),
        ]
        size_design = spec['cell_size']
        x_start = M + P(6)
        max_x = w - M - P(2)
        while True:
            fonts = [F(kind, FS(size_design)) for _t, kind, _c in segments]
            widths = [d.textlength(t, font=f) for (t, _k, _c), f in zip(segments, fonts)]
            if sum(widths) <= max_x - x_start:
                break
            size_design -= 1
            if size_design < 11:
                raise AssertionError(f'{sid}: meta line too wide for {row["name"]}')
        cx = x_start
        for (t, _k, color), f, tw in zip(segments, fonts, widths):
            d.text((cx, meta_cy), t, font=f, fill=color, anchor='lm')
            if t.strip() and t not in ('·',):
                reg(color, bg, 'meta')
            cx += tw

    # ── 실제 그리기 ──
    y = 0
    draw_status(y)
    y += P(52)
    draw_appbar(y)
    y += P(72)
    if spec.get('tabs'):
        draw_tabs(y)
        y += P(TABS_H)
    if spec.get('summary'):
        draw_summary(y, compute_stats(all_rows))
        y += P(SUMMARY_H)
    if is_table and not spec.get('headerless'):
        draw_header(y)
        y += P(TOP_HEADER_H)

    stock_i = 0
    for block in blocks:
        kind = block[0]
        if kind == 'stock':
            rh_px = P(rh_design)
            stripe = (stock_i % 2 == 1)
            if is_table:
                draw_table_stock(y, rh_px, block[1], stripe)
            else:
                draw_twoline_stock(y, rh_px, block[1], stripe)
            truth_rows.append(truth_for(block[1], spec))
            y += rh_px
            stock_i += 1
        elif kind == 'header':
            draw_header(y)
            y += P(TOP_HEADER_H)
        elif kind == 'section':
            hh = P(block_design_h['section'])
            draw_section(y, block_design_h['section'], block[1], block[2])
            y += hh
        elif kind == 'subtotal':
            hh = P(block_design_h['subtotal'])
            draw_total_row(y, block_design_h['subtotal'], '소계', block[2])
            y += hh
        elif kind == 'total':
            hh = P(block_design_h['total'])
            draw_total_row(y, block_design_h['total'], '합계', block[2])
            y += hh
        else:
            raise ValueError(kind)
    footer_y = h - P(FOOTER_H)
    if y > footer_y - P(BOTTOM_GAP) + 1:
        raise AssertionError(f'{sid}: content overlaps footer ({y} > {footer_y - P(BOTTOM_GAP)})')

    # 푸터(하단 내비)
    d.rectangle([0, footer_y, w, h], fill=pal['bg'])
    d.line([(0, footer_y), (w, footer_y)], fill=pal['line'], width=1)
    nav = ['홈', '관심', '잔고', '주문', '전체']
    for i, label in enumerate(nav):
        cx = int(round(w * (i + 0.5) / len(nav)))
        active = i == 2
        d.text((cx, footer_y + P(27)), label, font=F('medium' if active else 'regular', FS(16)),
               fill=pal['total'] if active else pal['chrome_muted'], anchor='mm')
        if active:
            d.rectangle([cx - P(3), footer_y + P(43), cx + P(3), footer_y + P(46)], fill=pal['total'])

    # ── 대비 검증 ──
    bad = [c for c in checks if c[0] + 1e-9 < MIN_CONTRAST]
    if bad:
        raise AssertionError(f'{sid}: low contrast cells: {bad[:3]}')
    min_ratio = min(c[0] for c in checks)
    if not (15 <= len(truth_rows) <= 30):
        raise AssertionError(f'{sid}: unexpected row count {len(truth_rows)}')
    if len(truth_rows) >= 26 and not (26 <= len(truth_rows) <= 30):
        raise AssertionError(f'{sid}: invalid dense row count')

    # ── truth ──
    tags = ['dense', 'low-contrast', 'table' if is_table else 'two-line', 'zebra']
    if spec['theme'] == 'dark':
        tags.append('dark')
    if w == 720:
        tags.append('low-res-720')
    elif w == 900:
        tags.append('low-res-900')
    if spec.get('repeat_after'):
        tags.append('repeat-header')
    if spec.get('headerless'):
        tags.append('header-offscreen')
    if spec.get('sections'):
        tags += ['sections', 'subtotals']
    if any(r.get('codeVisible') for r in truth_rows):
        tags.append('code-visible')
    if any(r.get('distractors', {}).get('quantity') for r in truth_rows):
        tags.append('distractor-numbers')
    if any(k in cols for k in ('vol', 'cur', 'eval')) or spec.get('right_info'):
        tags.append('volume-trap')
    if spec['rate_style'] == 'mixed':
        tags.append('rate-mixed')
    else:
        tags.append(f'rate-{spec["rate_style"]}')
    tags.append(f'rows-{len(truth_rows)}')

    desc = [
        f"테마 {spec['theme']}" + (' 다크' if spec['theme'] == 'dark' else ''),
        '2줄 행' if not is_table else f"표 {len(cols)}열",
        f"{len(truth_rows)}행",
        f"행높이 {rh_design}px(1080 기준)" if w != 1080 else f"행높이 {rh_design}px",
        f"종목명 {spec['name_size']}px(1080 기준)",
    ]
    if spec.get('sections'):
        desc.append('섹션 ' + '/'.join(['국내주식', '해외주식', 'ETF']) + f" + 소계/합계(정답 행 제외 {len(spec['sections']) * 2 + 1}행)")
    if spec.get('repeat_after'):
        desc.append(f"컬럼 헤더 반복 {len(spec['repeat_after'])}회")
    if spec.get('headerless'):
        desc.append('상단 컬럼 헤더 스크롤 아웃(인라인 라벨)')
    if is_table:
        desc.append('컬럼순서 ' + '/'.join(cols))
    if spec.get('right_info'):
        desc.append('행 우측 현재가 표시(수량 아님)')
    if w != 1080:
        desc.append(f"{w}×{h} 저해상도 렌더")
    desc.append(f"rate={spec['rate_style']}({spec['decimals']}자리)")
    desc.append(f"최소 대비 {min_ratio:.2f}:1")
    notes = '; '.join(desc)

    truth = {
        'id': sid,
        'broker': spec['broker'],
        'app': BROKER_APPS[spec['broker']],
        'screen': spec['title'],
        'image': f'{sid}.png',
        'synthetic': True,
        'source': 'adversarial-v1 agent-b 밀집·저가독성 테이블',
        'notes': notes,
        'tags': tags,
        'rows': truth_rows,
    }
    stats = {
        'id': sid, 'rows': len(truth_rows), 'min_contrast': round(min_ratio, 2),
        'min_name_design': round(min_name_reached['size'], 1),
        'row_h': rh_design, 'style': spec['style'], 'size': spec['size'], 'theme': spec['theme'],
        'cell_design': cell_design, 'header_design': header_design,
        'tags': tags,
        'truth': truth,
    }
    return img, stats


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', default=OUT_DIR)
    ap.add_argument('--only', default='', help='예: 1,4,16 (디버그용; 생략 시 20장 전체)')
    args = ap.parse_args()
    only = {int(x) for x in args.only.split(',') if x.strip()} if args.only else None
    pools = load_pools()
    os.makedirs(args.out, exist_ok=True)
    summary = []
    for i, spec in enumerate(SPECS, start=1):
        if only is not None and i not in only:
            continue
        img, st = render_sample(i, spec, pools)
        truth = st.pop('truth')
        write_sample(args.out, truth['id'], img, truth)
        summary.append(st)
        print(f"{st['id']} {st['size'][0]}x{st['size'][1]} {st['style']:9s} {st['theme']:5s} "
              f"rows={st['rows']:2d} row_h={st['row_h']} min_contrast={st['min_contrast']} "
              f"min_name={st['min_name_design']}px cell={st['cell_design']} hdr={st['header_design']} "
              f"tags={','.join(t for t in st['tags'] if t not in ('dense', 'low-contrast', 'zebra'))}")
    total_rows = sum(s['rows'] for s in summary)
    print(f"생성 {len(summary)}장 / 총 {total_rows}행 → {args.out}")


if __name__ == '__main__':
    main()
