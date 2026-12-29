#!/usr/bin/env python3
"""adversarial-v1 agent-e — 실제 앱 모형 12증권사 + 극단 케이스 8장 (합성, 고정 seed).

출력: benchmarks/ocr/dataset/adversarial-v1/agent-e/adv-e-001.{png,json} ~ adv-e-020
실행: python3 benchmarks/ocr/tools/adversarial/agent-e.py [--only adv-e-001 adv-e-014]
"""
import argparse
import json
import os
import random
import sys

from PIL import Image, ImageDraw

import _common as C

SEED = 20261223
OUT_DIR = os.path.join(C.DATASET_DIR, 'agent-e')
SOURCE = 'adversarial-v1 agent e 실제 앱 모형 12증권사 + 극단 케이스'

INK = '#111827'
SUB = '#6B7280'
MUTED = '#9CA3AF'
LINE = '#E5E7EB'
UP = '#E8342A'
DOWN = '#1F6FEB'
FLAT = '#8B95A1'

KR_ALL, US_ALL = C.load_universe()
KR_STOCK = [e for e in KR_ALL if e.get('locale') == 'KR' and e.get('kind') == 'stock' and e.get('market') in ('KOSPI', 'KOSDAQ')]
KR_CLEAN = [e for e in KR_STOCK if '(' not in e['name'] and '보통주' not in e['name'] and '스팩' not in e['name'] and '리츠' not in e['name'] and len(e['name']) <= 9]
KR_MID = [e for e in KR_CLEAN if len(e['name']) <= 8]
KR_SHORT = [e for e in KR_CLEAN if len(e['name']) <= 6]
US_STOCK = [e for e in US_ALL if e.get('locale') == 'US' and e.get('ticker')]
BY_CODE = {e['code']: e for e in KR_ALL if e.get('code')}


def load_apps():
    data = json.load(open(os.path.join(C.BENCH, 'brokers.json'), encoding='utf-8'))
    return {b['id']: (b.get('app') or C.BROKER_APPS.get(b['id'], '증권앱')) for b in data['brokers']}


APPS = load_apps()


# ───────────────────────────── 공통 헬퍼 ─────────────────────────────

def money(n):
    return f"{int(round(n)):,}"


def usd(n):
    return f"${n:,.2f}"


def signed_int(n):
    n = int(round(n))
    return f"{n:+,}" if n != 0 else "0"


def rate_unsigned(rate, dec=2):
    return f"{abs(round(rate, dec)):.{dec}f}%"


def rate_signed(rate, dec=2):
    v = round(rate, dec)
    return f"{v:+.{dec}f}%"


def rate_color(rate):
    if rate > 0:
        return UP
    if rate < 0:
        return DOWN
    return FLAT


class Screen:
    def __init__(self, w, h, bg='#FFFFFF'):
        self.w, self.h = w, h
        self.img = Image.new('RGB', (w, h), bg)
        self.d = ImageDraw.Draw(self.img)

    def text(self, x, y, s, kind='regular', size=28, fill=INK, anchor='la'):
        self.d.text((x, y), s, font=C.font(kind, size), fill=fill, anchor=anchor)
        return self.width(s, kind, size)

    def width(self, s, kind='regular', size=28):
        return self.d.textlength(s, font=C.font(kind, size))

    def rect(self, box, fill=None, outline=None, width=1, radius=None):
        if radius:
            self.d.rounded_rectangle(box, radius=radius, fill=fill, outline=outline, width=width)
        else:
            self.d.rectangle(box, fill=fill, outline=outline, width=width)

    def line(self, x1, y1, x2, y2, fill=LINE, width=1):
        self.d.line([(x1, y1), (x2, y2)], fill=fill, width=width)


def draw_status_bar(sc, *, bg=None, fg=INK, time='오후 2:19', h=None):
    k = sc.w / 1080.0
    H = int(round(92 * k)) if h is None else h
    d = sc.d
    if bg:
        d.rectangle([0, 0, sc.w, H], fill=bg)
    sc.text(int(44 * k), int(20 * k), time, 'medium', int(30 * k), fg)
    bx2 = sc.w - int(44 * k)
    bw = int(46 * k)
    bx1 = bx2 - bw
    by1 = int(32 * k)
    by2 = by1 + int(24 * k)
    d.rounded_rectangle([bx1, by1, bx2, by2], radius=int(6 * k), outline=fg, width=max(2, int(round(2.5 * k))))
    d.rectangle([bx1 + int(4 * k), by1 + int(5 * k), bx1 + int(28 * k), by2 - int(5 * k)], fill=fg)
    sc.text(bx1 - int(12 * k), int(26 * k), '5G', 'medium', int(25 * k), fg, anchor='ra')
    sx = bx1 - int(12 * k) - int(52 * k) - int(58 * k)
    for i in range(4):
        bar_h = int((9 + i * 6) * k)
        x = sx + i * int(13 * k)
        d.rectangle([x, int(56 * k) - bar_h, x + int(7 * k), int(56 * k)], fill=fg)
    return H


def draw_nav_icon(d, kind, cx, cy, color, k=1.0, width=None):
    w = width or max(2, int(round(3 * k)))
    if kind == 'home':
        d.polygon([(cx - 16 * k, cy + 1 * k), (cx, cy - 15 * k), (cx + 16 * k, cy + 1 * k)], fill=color)
        d.rectangle([cx - 11 * k, cy + 1 * k, cx + 11 * k, cy + 14 * k], fill=color)
    elif kind == 'chart':
        for i, hh in enumerate((12, 22, 16)):
            x = cx - 16 * k + i * 12 * k
            d.rounded_rectangle([x, cy + 12 * k - hh * k, x + 8 * k, cy + 12 * k], radius=2 * k, fill=color)
    elif kind == 'wallet':
        d.rounded_rectangle([cx - 17 * k, cy - 12 * k, cx + 17 * k, cy + 12 * k], radius=5 * k, outline=color, width=w)
        d.rectangle([cx + 4 * k, cy - 3 * k, cx + 12 * k, cy + 3 * k], fill=color)
    elif kind == 'order':
        d.line([(cx - 15 * k, cy - 7 * k), (cx + 11 * k, cy - 7 * k)], fill=color, width=w)
        d.polygon([(cx + 15 * k, cy - 7 * k), (cx + 7 * k, cy - 13 * k), (cx + 7 * k, cy - 1 * k)], fill=color)
        d.line([(cx - 11 * k, cy + 8 * k), (cx + 15 * k, cy + 8 * k)], fill=color, width=w)
        d.polygon([(cx - 15 * k, cy + 8 * k), (cx - 7 * k, cy + 2 * k), (cx - 7 * k, cy + 14 * k)], fill=color)
    else:  # menu
        for i in range(3):
            yy = cy - 10 * k + i * 10 * k
            d.rounded_rectangle([cx - 16 * k, yy - 2 * k, cx + 16 * k, yy + 2 * k], radius=2 * k, fill=color)


def bottom_nav(sc, items, active, *, active_color, inactive='#98A2B3', bg='#FFFFFF', border=LINE, height=None, active_bg=None):
    k = sc.w / 1080.0
    H = int(round(132 * k)) if height is None else height
    y0 = sc.h - H
    d = sc.d
    d.rectangle([0, y0, sc.w, sc.h], fill=bg)
    d.line([(0, y0), (sc.w, y0)], fill=border, width=2)
    n = len(items)
    for i, (label, icon) in enumerate(items):
        cx = sc.w * (i + 0.5) / n
        color = active_color if i == active else inactive
        iy = y0 + H * 0.36
        if active_bg and i == active:
            d.rounded_rectangle([cx - 30 * k, iy - 21 * k, cx + 30 * k, iy + 21 * k], radius=21 * k, fill=active_bg)
        draw_nav_icon(d, icon, cx, iy, color, k)
        sc.text(cx, y0 + H * 0.58, label, 'medium', int(22 * k), color, anchor='ma')


def fit_size(sc, s, kind, size, max_w, min_size=14):
    while size > min_size and sc.width(s, kind, size) > max_w:
        size -= 1
    return size


def draw_segments(sc, x, y, segments):
    for s, kind, size, fill in segments:
        sc.text(x, y, s, kind, size, fill)
        x += sc.width(s, kind, size)
    return x


def mk_row(rng, entry, *, decimals=2, qty=None, rate=None, avg=None, volume=None):
    us = entry.get('locale') == 'US'
    if us:
        if qty is None:
            qty = rng.choice([rng.randint(1, 40), round(rng.uniform(0.25, 4.5), 2)])
        if not isinstance(qty, int):
            qty = round(float(qty), 2)
        if avg is None:
            avg = round(rng.uniform(15, 900), 2)
        avg = round(float(avg), 2)
    else:
        if qty is None:
            qty = rng.choice([rng.randint(1, 30), rng.randint(1, 300), rng.randint(1, 2)])
        qty = int(qty)
        if avg is None:
            avg = rng.choice([rng.randint(3_000, 150_000), rng.randint(2_000, 8_000), rng.randint(10_000, 60_000)])
        avg = int(avg)
    if rate is None:
        rate = rng.uniform(-28, 62)
    rate = round(float(rate), decimals)
    if rate == 0:
        rate = 0.0
    if volume is None:
        volume = rng.randint(30_000, 9_000_000)
    return dict(
        name=entry['name'], code=None if us else entry.get('code'), ticker=entry.get('ticker') if us else None,
        market=entry.get('market'), us=us, quantity=qty, rate=rate, decimals=decimals,
        avg=avg, volume=int(volume),
    )


def pick_rows(rng, pool, n, **kw):
    return [mk_row(rng, e, **kw) for e in rng.sample(pool, n)]


def qty_plain(row):
    q = row['quantity']
    if row['us'] and isinstance(q, float) and not float(q).is_integer():
        return f"{q:.2f}".rstrip('0').rstrip('.')
    return money(q)


def row_cost(r):
    return r['avg'] * r['quantity']


def row_eval(r):
    v = r['avg'] * r['quantity'] * (1.0 + r['rate'] / 100.0)
    return v if r['us'] else round(v)


def row_pnl(r):
    v = row_eval(r) - row_cost(r)
    return v if r['us'] else int(round(v))


def fmt_eval(r):
    return usd(row_eval(r)) if r['us'] else money(row_eval(r))


def fmt_avg(r):
    return usd(r['avg']) if r['us'] else money(r['avg'])


def row_truth(row, *, code_drawn=False, distractors=None):
    return C.truth_row(row, avg_drawn=True, code_drawn=code_drawn, decimals=row['decimals'], distractors=distractors or None)


def portfolio_totals(rows, fx=1400.0):
    cost = ev = 0.0
    for r in rows:
        c = row_cost(r)
        e = row_eval(r)
        if r['us']:
            c *= fx
            e *= fx
        cost += c
        ev += e
    pnl = ev - cost
    rate = (pnl / cost * 100.0) if cost else 0.0
    return dict(cost=cost, eval=ev, pnl=pnl, rate=rate)


def truth_base(broker, screen, notes, tags, rows):
    return dict(
        broker=broker, app=APPS[broker], screen=screen, synthetic=True, source=SOURCE,
        notes=notes, tags=tags, rows=rows,
    )


NAV5 = [('홈', 'home'), ('시세', 'chart'), ('잔고', 'wallet'), ('주문', 'order'), ('전체', 'menu')]


# ───────────────────────────── 001 키움 (볼륨 강조 + 색상 수익률) ─────────────────────────────

def build_001():
    rng = random.Random(SEED + 1)
    w, h = 1080, 2340
    sc = Screen(w, h)
    rows = pick_rows(rng, KR_MID, 8, decimals=2)
    tot = portfolio_totals(rows)
    sbh = draw_status_bar(sc, bg='#0B1F3A', fg='#FFFFFF')
    sc.rect([0, sbh, w, 320], fill='#0B2A5B')
    sc.text(48, 104, '키움증권', 'regular', 24, '#9FC3FF')
    sc.text(48, 136, '영웅문S#  보유종목', 'bold', 40, '#FFFFFF')
    lbl_w = sc.text(48, 230, '총평가금액', 'regular', 26, '#BBD0EE')
    sc.text(48 + lbl_w + 14, 220, money(tot['eval']) + '원', 'bold', 34, '#FFFFFF')
    sc.text(1032, 224, rate_signed(tot['rate'], 2), 'bold', 32, '#FF8A80' if tot['rate'] >= 0 else '#82B1FF', anchor='ra')
    sc.text(48, 340, '종목명', 'medium', 22, '#9AA7BC')
    sc.text(1032, 340, '수익률', 'medium', 22, '#9AA7BC', anchor='ra')

    list_y = 376
    row_h = 222
    truth_rows = []
    for i, r in enumerate(rows):
        y = list_y + i * row_h
        vol_s = money(r['volume'])
        rate_s = rate_unsigned(r['rate'], 2)
        code_w = sc.width(r['code'], 'regular', 24) + 12
        ns = fit_size(sc, r['name'], 'medium', 37, 800 - code_w, 26)
        nw = sc.text(48, y + 38, r['name'], 'medium', ns, INK)
        sc.text(48 + nw + 12, y + 48, r['code'], 'regular', 24, MUTED)
        sc.text(1032, y + 36, rate_s, 'bold', 38, rate_color(r['rate']), anchor='ra')
        lw = sc.text(48, y + 126, '거래량 ', 'regular', 28, '#4B5563')
        sc.text(48 + lw, y + 120, vol_s + '주', 'bold', 36, '#1E5BFF')
        meta = f"보유 {money(r['quantity'])}주 · 평단 {money(r['avg'])}원"
        ms = fit_size(sc, meta, 'regular', 26, 420, 20)
        sc.text(1032, y + 130, meta, 'regular', ms, '#6B7280', anchor='ra')
        sc.line(48, y + row_h - 1, 1032, y + row_h - 1, fill='#EEF1F5', width=2)
        truth_rows.append(row_truth(r, code_drawn=True, distractors={'quantity': [vol_s]}))
    bottom_nav(sc, NAV5, 2, active_color='#0B2A5B')
    return sc.img, truth_base(
        'kiwoom', '보유종목',
        '키움 영웅문풍 다크네이비 헤더. 거래량을 파란 큰 글씨(36px bold)로 강조하고 보유수량·평단은 작은 회색으로 배치. 수익률은 부호 없이 색상(빨강+/파랑-)만 사용. 거래량은 distractors.quantity에 기록.',
        ['app-mock', 'kiwoom', 'volume-trap', 'color-only-rate', 'two-line'], truth_rows)


# ───────────────────────────── 002 삼성 (괄호형 손익) ─────────────────────────────

def build_002():
    rng = random.Random(SEED + 2)
    w, h = 1080, 2340
    sc = Screen(w, h)
    rows = pick_rows(rng, KR_MID, 9, decimals=1)
    draw_status_bar(sc, fg=INK)
    sc.rect([0, 92, w, 168], fill='#1428A0')
    sc.text(44, 108, '삼성증권 mPOP', 'bold', 34, '#FFFFFF')
    sc.text(1036, 116, '검색  메뉴', 'regular', 24, '#C7D2FE', anchor='ra')
    sc.text(44, 190, '보유종목', 'bold', 42, INK)
    sc.text(1036, 206, '전체 9종목', 'regular', 26, SUB, anchor='ra')
    sc.rect([44, 252, 128, 257], fill='#1428A0')
    sc.rect([0, 278, w, 334], fill='#F4F6FA')
    for label, x, anchor in [('종목명', 44, 'la'), ('보유수량', 486, 'ra'), ('매입가', 680, 'ra'), ('평가손익 (수익률)', 1036, 'ra')]:
        sc.text(x, 291, label, 'medium', 24, '#5B6472', anchor=anchor)

    list_y = 334
    row_h = 196
    truth_rows = []
    for i, r in enumerate(rows):
        y = list_y + i * row_h
        pnl = row_pnl(r)
        pnl_s = signed_int(pnl)
        rate_s = rate_unsigned(r['rate'], 1)
        combined = f"{pnl_s} ({rate_s})"
        ns = fit_size(sc, r['name'], 'medium', 34, 282, 22)
        sc.text(44, y + 48, r['name'], 'medium', ns, INK)
        sc.text(44, y + 100, r['code'], 'regular', 24, MUTED)
        sc.text(486, y + 98, money(r['quantity']) + '주', 'medium', 30, INK, anchor='rm')
        sc.text(680, y + 98, money(r['avg']), 'regular', 30, INK, anchor='rm')
        cs = fit_size(sc, combined, 'bold', 28, 340, 20)
        sc.text(1036, y + 98, combined, 'bold', cs, rate_color(r['rate']), anchor='rm')
        sc.line(44, y + row_h - 1, 1036, y + row_h - 1, fill='#EEF1F5', width=2)
        truth_rows.append(row_truth(r, code_drawn=True, distractors={'quantity': [pnl_s]}))
    bottom_nav(sc, NAV5, 2, active_color='#1428A0')
    return sc.img, truth_base(
        'samsung', '보유종목',
        '삼성증권 mPOP풍 블루 앱바 + 열 머리글 표. 평가손익을 "금액 (무부호 수익률%)" 괄호형으로 표기하고 색상(빨강+/파랑-)으로만 수익률 부호를 전달. 평단 라벨은 동의어 "매입가" 사용. 평가손익 금액은 distractors.quantity에 기록.',
        ['app-mock', 'samsung', 'paren-pnl', 'color-only-in-paren', 'label-synonym', 'table'], truth_rows)


# ───────────────────────────── 003 미래에셋 (표 + 미국주식 $ + 평가금액 미끼) ─────────────────────────────

def build_003():
    rng = random.Random(SEED + 3)
    w, h = 1170, 2532
    sc = Screen(w, h)
    kr_rows = pick_rows(rng, KR_CLEAN, 7, decimals=2)
    us_rows = pick_rows(rng, US_STOCK, 3, decimals=2)
    rows = kr_rows + us_rows
    rng.shuffle(rows)
    tot = portfolio_totals(rows)
    sbh = draw_status_bar(sc, bg='#FF6A00', fg='#FFFFFF', h=100)
    sc.rect([0, sbh, w, 270], fill='#FF6A00')
    sc.text(48, 118, '미래에셋증권', 'regular', 24, '#FFE2CC')
    sc.text(48, 152, 'm.Stock  보유종목', 'bold', 40, '#FFFFFF')
    sc.text(1122, 162, '검색  메뉴', 'regular', 24, '#FFE9D8', anchor='ra')
    sc.rect([48, 230, 1122, 502], fill='#FFFFFF', outline='#F3E3D5', width=2, radius=28)
    sc.text(84, 260, '총 평가금액', 'regular', 26, SUB)
    sc.text(84, 294, money(tot['eval']) + '원', 'bold', 50, INK)
    sc.line(84, 382, 1086, 382, fill='#EEF1F5', width=2)
    sc.text(84, 404, '투자원금', 'regular', 24, SUB)
    sc.text(84, 438, money(tot['cost']) + '원', 'bold', 30, INK)
    sc.text(1086, 404, '평가손익', 'regular', 24, SUB, anchor='ra')
    sc.text(1086, 438, f"{signed_int(tot['pnl'])}원 ({rate_signed(tot['rate'], 2)})", 'bold', 30, rate_color(tot['rate']), anchor='ra')

    sc.text(48, 532, '종목명', 'medium', 25, '#7B8794')
    sc.text(720, 532, '보유수량', 'medium', 25, '#7B8794', anchor='ra')
    sc.text(900, 532, '매입가격', 'medium', 25, '#7B8794', anchor='ra')
    sc.text(1122, 532, '수익률', 'medium', 25, '#7B8794', anchor='ra')

    list_y = 578
    row_h = 172
    truth_rows = []
    for i, r in enumerate(rows):
        y = list_y + i * row_h
        ev_s = fmt_eval(r)
        ident = r['ticker'] if r['us'] else r['code']
        ns = fit_size(sc, r['name'], 'medium', 34, 470, 22)
        sc.text(48, y + 34, r['name'], 'medium', ns, INK)
        meta = f"{ident} · 평가금액 {ev_s}{'' if r['us'] else '원'}"
        ms = fit_size(sc, meta, 'regular', 25, 520, 18)
        sc.text(48, y + 92, meta, 'regular', ms, '#7B8794')
        sc.text(720, y + 86, qty_plain(r), 'medium', 32, INK, anchor='rm')
        sc.text(900, y + 86, fmt_avg(r), 'regular', 32, INK, anchor='rm')
        sc.text(1122, y + 86, rate_signed(r['rate'], 2), 'bold', 34, rate_color(r['rate']), anchor='rm')
        sc.line(48, y + row_h - 1, 1122, y + row_h - 1, fill='#EEF1F5', width=2)
        truth_rows.append(row_truth(r, code_drawn=not r['us'], distractors={'quantity': [ev_s]}))
    bottom_nav(sc, NAV5, 2, active_color='#FF6A00')
    return sc.img, truth_base(
        'miraeasset', '보유종목',
        '미래에셋 m.Stock풍 오렌지 헤더 + 흰 요약카드 + 4열 표. 국내 7 + 미국 3종목 혼합(미국주식은 $ 평단·평가금액, 티커 인쇄·codeVisible=false). 평단 라벨 동의어 "매입가격", 행마다 평가금액을 회색 메타로 넣어 distractors.quantity에 기록. 수익률은 부호 있는 색상 표기.',
        ['app-mock', 'miraeasset', 'us-stocks', 'label-synonym', 'eval-amount-decoy', 'table'], truth_rows)


# ───────────────────────────── 004 NH 나무 (색상 수익률 + 평가금액 미끼) ─────────────────────────────

def build_004():
    rng = random.Random(SEED + 4)
    w, h = 1170, 2532
    sc = Screen(w, h)
    rows = pick_rows(rng, KR_CLEAN, 10, decimals=2)
    tot = portfolio_totals(rows)
    sbh = draw_status_bar(sc, bg='#007A4D', fg='#FFFFFF', h=100)
    sc.rect([0, sbh, w, 258], fill='#007A4D')
    sc.text(48, 136, '나무', 'bold', 42, '#FFFFFF')
    sc.text(48, 196, 'NH투자증권', 'regular', 24, '#D5F2E6')
    sc.text(1122, 152, '보유종목', 'regular', 26, '#E3F7EE', anchor='ra')
    sc.rect([48, 282, 1122, 488], fill='#F1F8F4', outline='#DCEFE5', width=2, radius=24)
    sc.text(84, 304, '총 평가금액', 'regular', 25, '#4B6B5E')
    sc.text(84, 338, money(tot['eval']) + '원', 'bold', 46, INK)
    sc.text(1086, 308, '평가손익', 'regular', 24, '#4B6B5E', anchor='ra')
    sc.text(1086, 342, signed_int(tot['pnl']) + '원', 'bold', 30, rate_color(tot['rate']), anchor='ra')
    sc.text(1086, 394, rate_signed(tot['rate'], 2), 'bold', 30, rate_color(tot['rate']), anchor='ra')
    sc.text(48, 512, '보유종목', 'bold', 32, INK)
    sc.text(1122, 520, '10종목', 'regular', 24, SUB, anchor='ra')

    list_y = 570
    row_h = 176
    truth_rows = []
    for i, r in enumerate(rows):
        y = list_y + i * row_h
        ev_s = money(row_eval(r))
        ns = fit_size(sc, r['name'], 'medium', 36, 880, 24)
        sc.text(48, y + 26, r['name'], 'medium', ns, INK)
        sc.text(1122, y + 24, rate_unsigned(r['rate'], 2), 'bold', 38, rate_color(r['rate']), anchor='ra')
        meta = f"수량 {money(r['quantity'])}주 · 평단 {money(r['avg'])}원 · 평가금액 {ev_s}원"
        ms = fit_size(sc, meta, 'regular', 26, 1000, 18)
        sc.text(48, y + 90, meta, 'regular', ms, '#5B6B65')
        sc.line(48, y + row_h - 1, 1122, y + row_h - 1, fill='#E8F0EC', width=2)
        truth_rows.append(row_truth(r, code_drawn=False, distractors={'quantity': [ev_s]}))
    bottom_nav(sc, NAV5, 2, active_color='#007A4D')
    return sc.img, truth_base(
        'nh', '보유종목',
        'NH 나무풍 그린 헤더 + 민트 요약카드 + 2단 리스트. 수익률은 부호 없이 색상(빨강+/파랑-)만 사용. 메타에 "수량/평단" 동의어와 평가금액을 함께 넣어 평가금액을 distractors.quantity에 기록. 코드 미인쇄(codeVisible=false).',
        ['app-mock', 'nh', 'color-only-rate', 'eval-amount-decoy', 'label-synonym', 'two-line'], truth_rows)


# ───────────────────────────── 005 토스 (큰 볼드 종목명 + 한 줄 메타 + 거래대금 미끼) ─────────────────────────────

def build_005():
    rng = random.Random(SEED + 5)
    w, h = 1080, 2340
    sc = Screen(w, h)
    rows = pick_rows(rng, KR_MID, 8, decimals=2)
    tot = portfolio_totals(rows)
    draw_status_bar(sc, fg=INK)
    sc.text(48, 128, '보유 주식', 'bold', 50, INK)
    sc.text(48, 210, f"8종목 · 평가금액 {money(tot['eval'])}원", 'regular', 26, SUB)
    sc.rect([48, 284, 232, 344], fill='#3182F6', radius=30)
    sc.text(140, 300, '보유주식', 'bold', 26, '#FFFFFF', anchor='ma')
    sc.text(266, 300, '관심종목', 'medium', 26, '#8B95A1')

    list_y = 382
    row_h = 210
    truth_rows = []
    for i, r in enumerate(rows):
        y = list_y + i * row_h
        trade = rng.randint(500_000, 99_999_999)
        trade_s = money(trade)
        ns = fit_size(sc, r['name'], 'bold', 46, 770, 30)
        sc.text(48, y + 24, r['name'], 'bold', ns, INK)
        rs = rate_signed(r['rate'], 2)
        rsz = fit_size(sc, rs, 'bold', 44, 190, 30)
        sc.text(1032, y + 22, rs, 'bold', rsz, rate_color(r['rate']), anchor='ra')
        meta = f"{qty_plain(r)}주 · 평단 {money(r['avg'])}원 · 거래대금 {trade_s}원"
        ms = fit_size(sc, meta, 'regular', 28, 960, 20)
        sc.text(48, y + 106, meta, 'regular', ms, '#6B7280')
        sc.line(48, y + row_h - 1, 1032, y + row_h - 1, fill='#EEF0F4', width=2)
        truth_rows.append(row_truth(r, code_drawn=False, distractors={'quantity': [trade_s]}))
    bottom_nav(sc, NAV5, 2, active_color='#3182F6')
    return sc.img, truth_base(
        'toss', '보유 주식',
        '토스증권풍 화이트 + 블루 포인트. 종목명을 46px 볼드로 크게, 한 줄 메타에 "수량주 · 평단 · 거래대금"을 몰아넣음. 거래대금을 distractors.quantity에 기록. 수익률은 부호 있는 색상 표기, 코드 미인쇄(codeVisible=false).',
        ['app-mock', 'toss', 'big-bold-name', 'trade-value-decoy', 'label-synonym', 'one-line-meta'], truth_rows)


# ───────────────────────────── 006 신한 (빽빽한 2단 16행 + 거래량 강조 + 색상 수익률) ─────────────────────────────

def build_006():
    rng = random.Random(SEED + 6)
    w, h = 1080, 2340
    sc = Screen(w, h)
    rows = pick_rows(rng, KR_MID, 16, decimals=2)
    tot = portfolio_totals(rows)
    sbh = draw_status_bar(sc, bg='#0046FF', fg='#FFFFFF')
    sc.rect([0, sbh, w, 232], fill='#0046FF')
    sc.text(44, 104, '신한 SOL증권', 'regular', 24, '#CFE0FF')
    sc.text(44, 134, '보유종목', 'bold', 38, '#FFFFFF')
    sc.text(1036, 142, '전체 16종목', 'regular', 24, '#E3ECFF', anchor='ra')
    sc.rect([0, 232, w, 336], fill='#F0F5FF')
    sc.text(44, 250, '총평가금액', 'regular', 24, '#4B5B7A')
    sc.text(44, 278, money(tot['eval']) + '원', 'bold', 38, INK)
    sc.text(1036, 250, '평가손익', 'regular', 24, '#4B5B7A', anchor='ra')
    pnl_txt = f"{signed_int(tot['pnl'])}원 ({rate_signed(tot['rate'], 2)})"
    sc.text(1036, 282, pnl_txt, 'bold', 28, rate_color(tot['rate']), anchor='ra')
    sc.text(44, 352, '종목명', 'medium', 22, '#7B8794')
    sc.text(1036, 352, '수익률', 'medium', 22, '#7B8794', anchor='ra')

    list_y = 390
    row_h = 108
    truth_rows = []
    for i, r in enumerate(rows):
        y = list_y + i * row_h
        vol_s = money(r['volume'])
        ns = fit_size(sc, r['name'], 'medium', 31, 800, 22)
        sc.text(44, y + 8, r['name'], 'medium', ns, INK)
        sc.text(1036, y + 8, rate_unsigned(r['rate'], 2), 'bold', 31, rate_color(r['rate']), anchor='ra')
        segs = [
            (f"{r['code']} · ", 'regular', 22, '#8A94A6'),
            ('거래량 ' + vol_s + '주', 'bold', 24, '#1E5BFF'),
            (' · 보유 ' + money(r['quantity']) + '주', 'regular', 22, '#6B7280'),
            (' · 평단 ' + money(r['avg']) + '원', 'regular', 22, '#6B7280'),
        ]
        total_w = sum(sc.width(s, k, sz) for s, k, sz, f in segs)
        if total_w > 992:
            segs = [(s, k, 20 if sz > 20 else sz, f) for s, k, sz, f in segs]
        draw_segments(sc, 44, y + 48, segs)
        sc.line(44, y + row_h - 1, 1036, y + row_h - 1, fill='#E8EDF7', width=1)
        truth_rows.append(row_truth(r, code_drawn=True, distractors={'quantity': [vol_s]}))
    bottom_nav(sc, NAV5, 2, active_color='#0046FF')
    return sc.img, truth_base(
        'shinhan', '보유종목',
        '신한 SOL증권풍 블루 헤더 + 빽빽한 2단 16행(row_h 108). 각 행 메타에 코드·거래대금이 아닌 "거래량"을 파란 볼드로 강조하고 보유수량·평단을 회색으로 이어 붙임. 수익률은 무부호 색상 표기. 거래량은 distractors.quantity에 기록.',
        ['app-mock', 'shinhan', 'dense', 'volume-trap', 'color-only-rate', 'two-line'], truth_rows)


# ───────────────────────────── 007 KB (노란 헤더 + 열 순서 뒤섞인 표 + 매입금액 미끼) ─────────────────────────────

def build_007():
    rng = random.Random(SEED + 7)
    w, h = 1080, 2340
    sc = Screen(w, h)
    rows = pick_rows(rng, KR_MID, 9, decimals=2)
    tot = portfolio_totals(rows)
    sbh = draw_status_bar(sc, bg='#FFB800', fg='#1A1A1A')
    sc.rect([0, sbh, w, 232], fill='#FFB800')
    sc.text(44, 130, 'KB증권 M-able', 'bold', 38, '#1A1A1A')
    sc.text(1036, 140, '보유종목', 'medium', 26, '#1A1A1A', anchor='ra')
    sc.rect([0, 232, w, 352], fill='#FFF8E1')
    sc.text(44, 246, '총 평가금액', 'regular', 24, '#5C5340')
    sc.text(44, 274, money(tot['eval']) + '원', 'bold', 36, INK)
    sc.text(1036, 246, '평가손익', 'regular', 24, '#5C5340', anchor='ra')
    sc.text(1036, 280, f"{signed_int(tot['pnl'])}원 ({rate_signed(tot['rate'], 2)})", 'bold', 27, rate_color(tot['rate']), anchor='ra')
    sc.rect([0, 352, w, 412], fill='#F5F5F5')
    for label, x, anchor in [('종목명', 44, 'la'), ('평균단가', 640, 'ra'), ('손익률', 832, 'ra'), ('수량', 1036, 'ra')]:
        sc.text(x, 367, label, 'medium', 24, '#6B7280', anchor=anchor)

    list_y = 412
    row_h = 184
    truth_rows = []
    for i, r in enumerate(rows):
        y = list_y + i * row_h
        cost_s = money(row_cost(r))
        ns = fit_size(sc, r['name'], 'medium', 34, 430, 22)
        sc.text(44, y + 40, r['name'], 'medium', ns, INK)
        meta = f"{r['code']} · 매입금액 {cost_s}원"
        ms = fit_size(sc, meta, 'regular', 23, 440, 17)
        sc.text(44, y + 99, meta, 'regular', ms, '#8A94A6')
        sc.text(640, y + 92, money(r['avg']), 'regular', 32, INK, anchor='rm')
        sc.text(832, y + 92, rate_signed(r['rate'], 2), 'bold', 33, rate_color(r['rate']), anchor='rm')
        sc.text(1036, y + 92, money(r['quantity']) + '주', 'medium', 32, INK, anchor='rm')
        sc.line(44, y + row_h - 1, 1036, y + row_h - 1, fill='#EEEEEE', width=2)
        truth_rows.append(row_truth(r, code_drawn=True, distractors={'quantity': [cost_s]}))
    bottom_nav(sc, NAV5, 2, active_color='#B37A00', active_bg='#FFE9A8')
    return sc.img, truth_base(
        'kb', '보유종목',
        'KB M-able풍 옐로 헤더 + 표. 열 순서를 [종목명, 평균단가, 손익률, 수량]으로 뒤섞어 수량이 맨 오른쪽에 오게 함. 이름 아래 메타에 코드와 "매입금액"을 회색으로 넣어 매입금액을 distractors.quantity에 기록. 수익률은 부호 있는 색상 표기.',
        ['app-mock', 'kb', 'shuffled-columns', 'purchase-amount-decoy', 'label-synonym', 'table'], truth_rows)


# ───────────────────────────── 008 한국투자 (깔끔한 5열 표 + 평가금액 미끼 + 색상 수익률) ─────────────────────────────

def build_008():
    rng = random.Random(SEED + 8)
    w, h = 1170, 2532
    sc = Screen(w, h)
    rows = pick_rows(rng, KR_MID, 10, decimals=2)
    tot = portfolio_totals(rows)
    sbh = draw_status_bar(sc, bg='#0C2D57', fg='#FFFFFF', h=100)
    sc.rect([0, sbh, w, 260], fill='#0C2D57')
    sc.text(48, 138, '한국투자증권', 'bold', 36, '#FFFFFF')
    sc.text(1122, 146, '보유종목', 'regular', 28, '#D6E2F5', anchor='ra')
    sc.rect([0, 260, w, 420], fill='#F5F8FC')
    sc.text(48, 278, '총 평가금액', 'regular', 24, '#5B6B82')
    sc.text(48, 312, money(tot['eval']) + '원', 'bold', 40, INK)
    sc.text(450, 278, '평가손익', 'regular', 24, '#5B6B82')
    sc.text(450, 314, signed_int(tot['pnl']) + '원', 'bold', 34, rate_color(tot['rate']))
    sc.text(880, 278, '수익률', 'regular', 24, '#5B6B82')
    sc.text(880, 314, rate_signed(tot['rate'], 2), 'bold', 34, rate_color(tot['rate']))
    sc.rect([0, 420, w, 484], fill='#E9EFF6')
    for label, x in [('종목명', 48), ('보유수량', 500), ('평균단가', 684), ('평가금액', 894), ('수익률', 1130)]:
        anchor = 'la' if label == '종목명' else 'ra'
        sc.text(x, 437, label, 'medium', 25, '#4A5B72', anchor=anchor)

    list_y = 484
    row_h = 178
    truth_rows = []
    for i, r in enumerate(rows):
        y = list_y + i * row_h
        ev_s = money(row_eval(r))
        if i % 2 == 1:
            sc.rect([0, y, w, y + row_h], fill='#FAFBFD')
        ns = fit_size(sc, r['name'], 'medium', 34, 306, 22)
        sc.text(48, y + 42, r['name'], 'medium', ns, INK)
        sc.text(48, y + 98, r['code'], 'regular', 23, '#8A94A6')
        sc.text(500, y + 88, money(r['quantity']) + '주', 'medium', 31, INK, anchor='rm')
        sc.text(684, y + 88, money(r['avg']), 'regular', 31, INK, anchor='rm')
        sc.text(894, y + 88, ev_s, 'regular', 31, INK, anchor='rm')
        sc.text(1130, y + 88, rate_unsigned(r['rate'], 2), 'bold', 33, rate_color(r['rate']), anchor='rm')
        sc.line(48, y + row_h - 1, 1130, y + row_h - 1, fill='#E3E9F1', width=2)
        truth_rows.append(row_truth(r, code_drawn=True, distractors={'quantity': [ev_s]}))
    bottom_nav(sc, NAV5, 2, active_color='#0C2D57')
    return sc.img, truth_base(
        'hantu', '보유종목',
        '한국투자증권풍 네이비 헤더 + 5열 표(종목명/보유수량/평균단가/평가금액/수익률). 평가금액 열을 추가해 수량과 혼동을 유도하고 행별 평가금액을 distractors.quantity에 기록. 수익률은 무부호 색상 표기. 코드는 이름 아래 인쇄(codeVisible=true).',
        ['app-mock', 'hantu', 'table', 'eval-amount-decoy', 'color-only-rate', 'label-synonym'], truth_rows)


# ───────────────────────────── 009 한화 (오렌지 카드 리스트 + 평가금액/평가손익 미끼) ─────────────────────────────

def build_009():
    rng = random.Random(SEED + 9)
    w, h = 1080, 2340
    sc = Screen(w, h)
    rows = pick_rows(rng, KR_MID, 8, decimals=2)
    tot = portfolio_totals(rows)
    sbh = draw_status_bar(sc, bg='#F37321', fg='#FFFFFF')
    sc.rect([0, sbh, w, 232], fill='#F37321')
    sc.text(44, 130, '하이투자증권', 'bold', 36, '#FFFFFF')
    sc.text(1036, 140, '보유종목', 'regular', 26, '#FFE7D8', anchor='ra')
    sc.rect([36, 204, 1044, 396], fill='#FFFFFF', outline='#F6D9C8', width=2, radius=24)
    sc.text(72, 232, '총 평가금액', 'regular', 25, SUB)
    sc.text(72, 262, money(tot['eval']) + '원', 'bold', 44, INK)
    sc.text(1008, 234, '평가손익', 'regular', 24, SUB, anchor='ra')
    sc.text(1008, 268, signed_int(tot['pnl']) + '원', 'bold', 30, rate_color(tot['rate']), anchor='ra')
    sc.text(1008, 318, '수익률 ' + rate_signed(tot['rate'], 2), 'bold', 26, rate_color(tot['rate']), anchor='ra')

    list_y = 420
    card_h = 200
    gap = 14
    truth_rows = []
    for i, r in enumerate(rows):
        cy = list_y + i * (card_h + gap)
        ev_s = money(row_eval(r))
        pnl_s = signed_int(row_pnl(r))
        sc.rect([36, cy, 1044, cy + card_h], fill='#F7F8FA', radius=24)
        ns = fit_size(sc, r['name'], 'medium', 35, 750, 23)
        sc.text(68, cy + 28, r['name'], 'medium', ns, INK)
        sc.text(1008, cy + 26, rate_signed(r['rate'], 2), 'bold', 36, rate_color(r['rate']), anchor='ra')
        meta = f"보유 {money(r['quantity'])}주 · 평균단가 {money(r['avg'])}원 · 평가금액 {ev_s}원"
        ms = fit_size(sc, meta, 'regular', 24, 650, 17)
        sc.text(68, cy + 102, meta, 'regular', ms, '#5B6470')
        sc.text(1008, cy + 102, f"평가손익 {pnl_s}원", 'medium', 24, rate_color(r['rate']), anchor='ra')
        truth_rows.append(row_truth(r, code_drawn=False, distractors={'quantity': [ev_s, pnl_s]}))
    bottom_nav(sc, NAV5, 2, active_color='#F37321')
    return sc.img, truth_base(
        'hanwha', '보유종목',
        '한화(하이투자증권)풍 오렌지 헤더 + 흰 요약카드 + 라운드 카드 8개. 카드 메타에 "평균단가" 동의어, 평가금액, 평가손익을 함께 배치해 평가금액·평가손익을 distractors.quantity에 기록. 수익률은 부호 있는 색상 표기, 코드 미인쇄(codeVisible=false).',
        ['app-mock', 'hanwha', 'card-list', 'eval-amount-decoy', 'label-synonym'], truth_rows)


# ───────────────────────────── 010 DB (색상 수익률 + 현재가를 평단 미끼로) ─────────────────────────────

def build_010():
    rng = random.Random(SEED + 10)
    w, h = 1080, 2340
    sc = Screen(w, h)
    rows = pick_rows(rng, KR_MID, 9, decimals=2)
    tot = portfolio_totals(rows)
    sbh = draw_status_bar(sc, bg='#0E4B3B', fg='#FFFFFF')
    sc.rect([0, sbh, w, 232], fill='#0E4B3B')
    sc.text(44, 130, 'DB모바일증권', 'bold', 36, '#FFFFFF')
    sc.text(1036, 140, '보유종목', 'regular', 26, '#D7EDE6', anchor='ra')
    sc.rect([0, 232, w, 400], fill='#13604C')
    sc.text(44, 252, '총 평가금액', 'regular', 25, '#C9E8DE')
    sc.text(44, 286, money(tot['eval']) + '원', 'bold', 44, '#FFFFFF')
    sc.text(1036, 254, '당일 손익', 'regular', 24, '#C9E8DE', anchor='ra')
    sc.text(1036, 290, f"{signed_int(tot['pnl'])}원 ({rate_signed(tot['rate'], 2)})", 'bold', 30, '#FFB4A8' if tot['rate'] >= 0 else '#9CCBFF', anchor='ra')
    sc.text(44, 418, '종목명', 'medium', 22, '#7B8794')
    sc.text(1036, 418, '수익률', 'medium', 22, '#7B8794', anchor='ra')

    list_y = 456
    row_h = 184
    truth_rows = []
    for i, r in enumerate(rows):
        y = list_y + i * row_h
        current = max(1, int(round(r['avg'] * (1.0 + r['rate'] / 100.0))))
        cur_s = money(current)
        ns = fit_size(sc, r['name'], 'medium', 35, 810, 23)
        sc.text(44, y + 32, r['name'], 'medium', ns, INK)
        sc.text(1036, y + 30, rate_unsigned(r['rate'], 2), 'bold', 37, rate_color(r['rate']), anchor='ra')
        meta = f"수량 {money(r['quantity'])}주 · 평단 {money(r['avg'])}원 · 현재가 {cur_s}원"
        ms = fit_size(sc, meta, 'regular', 26, 990, 18)
        sc.text(44, y + 98, meta, 'regular', ms, '#64707D')
        sc.line(44, y + row_h - 1, 1036, y + row_h - 1, fill='#E6ECE9', width=2)
        truth_rows.append(row_truth(r, code_drawn=False, distractors={'quantity': [cur_s], 'averagePrice': [cur_s]}))
    bottom_nav(sc, NAV5, 2, active_color='#0E4B3B')
    return sc.img, truth_base(
        'db', '보유종목',
        'DB금융투자풍 딥그린 헤더 + 2단 리스트. 수익률은 무부호 색상 표기. 메타에 "수량/평단/현재가"를 넣어 현재가(평단×(1+수익률))를 평단 미끼(distractors.averagePrice)와 수량 미끼(distractors.quantity)로 기록. 코드 미인쇄(codeVisible=false).',
        ['app-mock', 'db', 'color-only-rate', 'current-price-decoy', 'label-synonym', 'two-line'], truth_rows)


# ───────────────────────────── 011 카카오페이 (노란 헤더 + 심플 리스트 + 평가금액 미끼) ─────────────────────────────

def build_011():
    rng = random.Random(SEED + 11)
    w, h = 1080, 2340
    sc = Screen(w, h)
    rows = pick_rows(rng, KR_MID, 7, decimals=2)
    tot = portfolio_totals(rows)
    draw_status_bar(sc, fg='#111111')
    sc.rect([0, 92, w, 292], fill='#FFEB00')
    sc.text(44, 124, '카카오페이증권', 'bold', 36, '#111111')
    sc.text(44, 190, '내 투자 한눈에 보기', 'regular', 24, '#5A5200')
    sc.text(1036, 134, '보유주식', 'medium', 26, '#111111', anchor='ra')
    sc.text(44, 314, '총 평가금액', 'regular', 25, SUB)
    sc.text(44, 346, money(tot['eval']) + '원', 'bold', 46, INK)
    sc.text(1036, 316, '수익률', 'regular', 24, SUB, anchor='ra')
    sc.text(1036, 350, rate_signed(tot['rate'], 2), 'bold', 34, rate_color(tot['rate']), anchor='ra')

    list_y = 446
    row_h = 228
    truth_rows = []
    for i, r in enumerate(rows):
        y = list_y + i * row_h
        ev_s = money(row_eval(r))
        ns = fit_size(sc, r['name'], 'bold', 42, 770, 26)
        sc.text(44, y + 34, r['name'], 'bold', ns, INK)
        rs = rate_signed(r['rate'], 2)
        rsz = fit_size(sc, rs, 'bold', 40, 180, 26)
        sc.text(1036, y + 32, rs, 'bold', rsz, rate_color(r['rate']), anchor='ra')
        meta = f"보유 {money(r['quantity'])}주 · 평단 {money(r['avg'])}원 · 평가금액 {ev_s}원"
        ms = fit_size(sc, meta, 'regular', 27, 980, 19)
        sc.text(44, y + 112, meta, 'regular', ms, '#6B7280')
        sc.line(44, y + row_h - 1, 1036, y + row_h - 1, fill='#F0F0F0', width=2)
        truth_rows.append(row_truth(r, code_drawn=False, distractors={'quantity': [ev_s]}))
    bottom_nav(sc, NAV5, 2, active_color='#111111', active_bg='#FFEB00')
    return sc.img, truth_base(
        'kakaopay', '보유주식',
        '카카오페이증권풍 옐로 헤더 + 심플 7행 리스트. 큰 볼드 종목명과 "보유/평단/평가금액" 한 줄 메타. 평가금액을 distractors.quantity에 기록. 수익률은 부호 있는 색상 표기, 코드 미인쇄(codeVisible=false).',
        ['app-mock', 'kakaopay', 'simple-list', 'eval-amount-decoy', 'label-synonym'], truth_rows)


# ───────────────────────────── 012 이베스트 (표 + 거래대금 미끼 + 색상 수익률) ─────────────────────────────

def build_012():
    rng = random.Random(SEED + 12)
    w, h = 1080, 2340
    sc = Screen(w, h)
    rows = pick_rows(rng, KR_MID, 9, decimals=2)
    tot = portfolio_totals(rows)
    sbh = draw_status_bar(sc, bg='#E8481C', fg='#FFFFFF')
    sc.rect([0, sbh, w, 232], fill='#E8481C')
    sc.text(44, 128, 'eBEST MTS', 'bold', 38, '#FFFFFF')
    sc.text(1036, 138, '보유종목', 'regular', 26, '#FFE5DC', anchor='ra')
    sc.rect([36, 206, 1044, 392], fill='#FFFFFF', outline='#F5D3C8', width=2, radius=22)
    sc.text(72, 234, '총 평가금액', 'regular', 24, SUB)
    sc.text(72, 266, money(tot['eval']) + '원', 'bold', 42, INK)
    sc.text(1008, 236, '평가손익', 'regular', 24, SUB, anchor='ra')
    sc.text(1008, 272, f"{signed_int(tot['pnl'])}원 ({rate_signed(tot['rate'], 2)})", 'bold', 28, rate_color(tot['rate']), anchor='ra')
    sc.rect([0, 416, w, 472], fill='#F7F4F2')
    for label, x, anchor in [('종목명', 44, 'la'), ('수량', 576, 'ra'), ('평균단가', 760, 'ra'), ('수익률', 1036, 'ra')]:
        sc.text(x, 431, label, 'medium', 24, '#6B7280', anchor=anchor)

    list_y = 472
    row_h = 178
    truth_rows = []
    for i, r in enumerate(rows):
        y = list_y + i * row_h
        trade_s = money(rng.randint(1_000_000, 99_999_999))
        ns = fit_size(sc, r['name'], 'medium', 33, 396, 22)
        sc.text(44, y + 36, r['name'], 'medium', ns, INK)
        meta = f"{r['code']} · 거래대금 {trade_s}원"
        ms = fit_size(sc, meta, 'regular', 22, 400, 16)
        sc.text(44, y + 94, meta, 'regular', ms, '#8A94A6')
        sc.text(576, y + 88, money(r['quantity']) + '주', 'medium', 30, INK, anchor='rm')
        sc.text(760, y + 88, money(r['avg']), 'regular', 30, INK, anchor='rm')
        sc.text(1036, y + 88, rate_unsigned(r['rate'], 2), 'bold', 32, rate_color(r['rate']), anchor='rm')
        sc.line(44, y + row_h - 1, 1036, y + row_h - 1, fill='#F0E8E4', width=2)
        truth_rows.append(row_truth(r, code_drawn=True, distractors={'quantity': [trade_s]}))
    bottom_nav(sc, NAV5, 2, active_color='#E8481C')
    return sc.img, truth_base(
        'ebest', '보유종목',
        'eBEST MTS풍 오렌지레드 헤더 + 표. 이름 아래 메타에 코드와 "거래대금"을 넣어 거래대금을 distractors.quantity에 기록. 평단 라벨 동의어 "평균단가", 수익률은 무부호 색상 표기. 코드 인쇄(codeVisible=true).',
        ['app-mock', 'ebest', 'table', 'trade-value-decoy', 'color-only-rate', 'label-synonym'], truth_rows)


# ───────────────────────────── 013 극단1: 2종목 + 화면 중간 거대 프로모션 배너 ─────────────────────────────

def build_013():
    rng = random.Random(SEED + 13)
    w, h = 1080, 2340
    sc = Screen(w, h)
    rows = pick_rows(rng, KR_MID, 2, decimals=2)
    tot = portfolio_totals(rows)
    draw_status_bar(sc, fg='#111111')
    sc.rect([0, 92, w, 242], fill='#FFEB00')
    sc.text(44, 122, '카카오페이증권', 'bold', 36, '#111111')
    sc.text(1036, 132, '보유주식', 'medium', 26, '#111111', anchor='ra')
    sc.text(44, 258, '총 평가금액', 'regular', 24, SUB)
    sc.text(44, 288, money(tot['eval']) + '원', 'bold', 40, INK)
    sc.text(1036, 262, '수익률', 'regular', 24, SUB, anchor='ra')
    sc.text(1036, 294, rate_signed(tot['rate'], 2), 'bold', 32, rate_color(tot['rate']), anchor='ra')
    sc.text(44, 404, '보유주식 2', 'bold', 28, INK)

    list_y = 452
    row_h = 190
    truth_rows = []
    for i, r in enumerate(rows):
        y = list_y + i * row_h
        ev_s = money(row_eval(r))
        ns = fit_size(sc, r['name'], 'bold', 38, 780, 24)
        sc.text(44, y + 22, r['name'], 'bold', ns, INK)
        sc.text(1036, y + 20, rate_unsigned(r['rate'], 2), 'bold', 38, rate_color(r['rate']), anchor='ra')
        meta = f"보유 {money(r['quantity'])}주 · 평단 {money(r['avg'])}원 · 평가금액 {ev_s}원"
        ms = fit_size(sc, meta, 'regular', 26, 980, 18)
        sc.text(44, y + 94, meta, 'regular', ms, '#6B7280')
        sc.line(44, y + row_h - 1, 1036, y + row_h - 1, fill='#F0F0F0', width=2)
        truth_rows.append(row_truth(r, code_drawn=False, distractors={'quantity': [ev_s]}))

    # 거대한 프로모션 배너 (중간)
    sc.rect([32, 872, 1048, 1780], fill='#FFEB00', outline='#F0D900', width=4, radius=36)
    sc.rect([72, 916, 322, 964], fill='#111111', radius=24)
    sc.text(197, 940, '신규 고객 한정', 'bold', 24, '#FFFFFF', anchor='mm')
    sc.text(72, 1000, '최대 500만원', 'black', 104, '#111111')
    sc.text(72, 1166, '수수료 0원', 'black', 80, '#111111')
    sc.text(72, 1304, '국내·해외 주식 거래 수수료 평생 무료', 'medium', 28, '#3A3400')
    sc.line(72, 1372, 1008, 1372, fill='#E6D400', width=2)
    sc.text(72, 1396, '• 이벤트 기간: 2026.12.01 ~ 2027.01.31', 'regular', 26, '#3A3400')
    sc.text(72, 1444, '• 자세한 내용은 이벤트 페이지에서 확인하세요', 'regular', 26, '#3A3400')
    sc.rect([72, 1556, 1008, 1680], fill='#111111', radius=32)
    sc.text(540, 1618, '혜택 받기', 'bold', 38, '#FFFFFF', anchor='mm')

    sc.text(44, 1816, '투자 유의사항', 'bold', 24, INK)
    sc.text(44, 1854, '수익률은 매입가 대비 현재가 기준이며 실제 수익과 다를 수 있습니다.', 'regular', 22, '#7B8794')
    sc.text(44, 1890, '이벤트 혜택은 조건 충족 시 지급됩니다.', 'regular', 22, '#7B8794')
    bottom_nav(sc, NAV5, 2, active_color='#111111', active_bg='#FFEB00')
    return sc.img, truth_base(
        'kakaopay', '보유주식',
        '극단1: 종목 2개뿐인 화면에 화면 중간(872~1780px)을 차지하는 거대한 옐로 프로모션 배너("최대 500만원", "수수료 0원")를 배치. 배너 숫자는 정답 rows에 넣지 않음. 종목 행은 색상 수익률 + 평가금액 미끼.',
        ['extreme', 'promo-banner', 'only-2-rows', 'color-only-rate', 'eval-amount-decoy'], truth_rows)


# ───────────────────────────── 014 극단2: 29행 극밀집 (폰트 15~18px, 행높이 66) ─────────────────────────────

def build_014():
    rng = random.Random(SEED + 14)
    w, h = 1080, 2340
    sc = Screen(w, h)
    rows = pick_rows(rng, KR_SHORT, 29, decimals=2)
    tot = portfolio_totals(rows)
    sbh = draw_status_bar(sc, bg='#0046FF', fg='#FFFFFF', h=80)
    sc.rect([0, sbh, w, 176], fill='#0046FF')
    sc.text(32, 86, '신한 SOL증권', 'regular', 22, '#CFE0FF')
    sc.text(32, 114, '보유종목', 'bold', 30, '#FFFFFF')
    sc.text(1048, 122, '전체 29종목', 'regular', 22, '#E3ECFF', anchor='ra')
    sc.rect([0, 176, w, 252], fill='#EEF4FF')
    sc.text(32, 184, '총평가금액', 'regular', 20, '#4B5B7A')
    sc.text(32, 208, money(tot['eval']) + '원', 'bold', 28, INK)
    sc.text(1048, 212, '평가손익 ' + signed_int(tot['pnl']) + '원 (' + rate_signed(tot['rate'], 2) + ')', 'bold', 22, rate_color(tot['rate']), anchor='ra')

    list_y = 252
    row_h = 66
    truth_rows = []
    for i, r in enumerate(rows):
        y = list_y + i * row_h
        vol_s = money(r['volume'])
        ns = fit_size(sc, r['name'], 'medium', 18, 880, 15)
        sc.text(32, y + 3, r['name'], 'medium', ns, INK)
        sc.text(1048, y + 3, rate_unsigned(r['rate'], 2), 'bold', 18, rate_color(r['rate']), anchor='ra')
        segs = [
            (f"{r['code']} · 보유 {money(r['quantity'])}주 · 평단 {money(r['avg'])}원 · ", 'regular', 15, '#6B7280'),
            ('거래량 ' + vol_s + '주', 'bold', 15, '#1E5BFF'),
        ]
        draw_segments(sc, 32, y + 31, segs)
        sc.line(32, y + row_h - 1, 1048, y + row_h - 1, fill='#E8EDF7', width=1)
        truth_rows.append(row_truth(r, code_drawn=True, distractors={'quantity': [vol_s]}))
    bottom_nav(sc, NAV5, 2, active_color='#0046FF', height=124)
    return sc.img, truth_base(
        'shinhan', '보유종목',
        '극단2: 29행 극밀집 목록. 종목명·수익률 18px, 메타(코드·보유·평단·거래량) 15px, 행높이 66px. 거래량을 파란 볼드로 강조(distractors.quantity)하고 수익률은 무부호 색상 표기. 코드 인쇄(codeVisible=true).',
        ['extreme', 'ultra-dense', '29-rows', 'volume-trap', 'color-only-rate'], truth_rows)


# ───────────────────────────── 015 극단3: 1·2주 + 0.00% 회색 + 큰 예수금/주문가능금액/총평가금액 ─────────────────────────────

def build_015():
    rng = random.Random(SEED + 15)
    w, h = 1170, 2532
    sc = Screen(w, h)
    entries = rng.sample(KR_CLEAN, 8)
    specs = [
        (1, 0.0, 71500), (2, 0.0, 12340), (1, 0.0, 98500), (30, 12.48, 45600),
        (2, 4.15, 24800), (7, -3.21, 87200), (120, 0.0, 15300), (45, -8.76, 32100),
    ]
    rows = [mk_row(rng, e, decimals=2, qty=q, rate=rt, avg=av) for e, (q, rt, av) in zip(entries, specs)]
    tot = portfolio_totals(rows)
    sbh = draw_status_bar(sc, bg='#007A4D', fg='#FFFFFF', h=100)
    sc.rect([0, sbh, w, 250], fill='#007A4D')
    nw = sc.text(48, 136, '나무', 'bold', 42, '#FFFFFF')
    sc.text(48 + nw + 16, 156, 'NH투자증권', 'regular', 24, '#D5F2E6')
    sc.text(1122, 152, '보유종목', 'regular', 26, '#E3F7EE', anchor='ra')

    sc.rect([36, 274, 1134, 544], fill='#F2F8F5', outline='#DCEDE4', width=2, radius=28)
    for x, label, value in [(68, '예수금', '12,450,300원'), (430, '주문가능금액', '8,230,100원'), (796, '총평가금액', money(tot['eval']) + '원')]:
        sc.text(x, 298, label, 'medium', 25, '#4F6B60')
        sc.text(x, 338, value, 'bold', 40, INK)
    sc.line(402, 300, 402, 418, fill='#CFE3DA', width=2)
    sc.line(768, 300, 768, 418, fill='#CFE3DA', width=2)
    sc.line(68, 438, 1102, 438, fill='#CFE3DA', width=2)
    sc.text(68, 462, '출금가능금액 4,100,000원', 'regular', 24, '#4F6B60')
    sc.text(1102, 462, '신용미수 0원', 'regular', 24, '#4F6B60', anchor='ra')
    sc.text(48, 584, '보유종목 8', 'bold', 30, INK)

    list_y = 648
    row_h = 200
    truth_rows = []
    for i, r in enumerate(rows):
        y = list_y + i * row_h
        current = int(round(r['avg'])) if r['rate'] == 0 else max(1, int(round(r['avg'] * (1.0 + r['rate'] / 100.0))))
        cur_s = money(current)
        ns = fit_size(sc, r['name'], 'medium', 36, 870, 24)
        sc.text(48, y + 28, r['name'], 'medium', ns, INK)
        sc.text(1122, y + 26, rate_unsigned(r['rate'], 2), 'bold', 38, rate_color(r['rate']), anchor='ra')
        meta = f"보유 {money(r['quantity'])}주 · 평단 {money(r['avg'])}원 · 현재가 {cur_s}원"
        ms = fit_size(sc, meta, 'regular', 26, 1040, 18)
        sc.text(48, y + 96, meta, 'regular', ms, '#5B6B65')
        sc.line(48, y + row_h - 1, 1122, y + row_h - 1, fill='#E6EEE9', width=2)
        truth_rows.append(row_truth(r, code_drawn=False, distractors={'quantity': [cur_s], 'averagePrice': [cur_s]}))
    bottom_nav(sc, NAV5, 2, active_color='#007A4D')
    return sc.img, truth_base(
        'nh', '보유종목',
        '극단3: 8행 중 4행이 수익률 0.00%(회색, 무부호)이고 그중 3행이 보유 1~2주. 상단에 예수금/주문가능금액/총평가금액을 40px 볼드 3열 카드로 크게 배치(정답 rows 아님). 메타의 현재가를 평단·수량 미끼로 기록.',
        ['extreme', 'zero-rate-gray', 'qty-1-or-2', 'big-summary', 'color-only-rate', 'current-price-decoy'], truth_rows)


# ───────────────────────────── 016 극단4: 큰 숫자 (123,456 / 12,345 / 1,234,567) + 괄호형 손익 ─────────────────────────────

def build_016():
    rng = random.Random(SEED + 16)
    w, h = 1170, 2532
    sc = Screen(w, h)
    entries = rng.sample(KR_MID, 7)
    specs = [
        (123456, 123456, 125123), (12345, 1050000, 1234567), (12345, 123456, 120987),
        (23456, 234567, 245678), (5678, 45678, 48900), (9876, 987654, 1012345), (3456, 12345, 13579),
    ]
    rows = []
    for e, (q, av, cur) in zip(entries, specs):
        rt = round((cur - av) / av * 100.0, 1)
        rows.append(mk_row(rng, e, decimals=1, qty=q, rate=rt, avg=av))
        rows[-1]['current'] = cur
    draw_status_bar(sc, fg=INK)
    sc.rect([0, 100, w, 256], fill='#1428A0')
    sc.text(44, 140, '삼성증권 mPOP', 'bold', 38, '#FFFFFF')
    sc.text(1126, 150, '보유종목', 'regular', 26, '#C7D2FE', anchor='ra')
    sc.text(44, 278, '보유종목', 'bold', 42, INK)
    sc.text(1126, 292, '평가손익 기준', 'regular', 24, SUB, anchor='ra')
    sc.rect([0, 362, w, 422], fill='#F4F6FA')
    for label, x, anchor in [('종목명', 44, 'la'), ('보유수량', 430, 'ra'), ('매입가', 610, 'ra'), ('현재가', 790, 'ra'), ('평가손익 (수익률)', 1126, 'ra')]:
        sc.text(x, 378, label, 'medium', 24, '#5B6472', anchor=anchor)

    list_y = 422
    row_h = 268
    truth_rows = []
    for i, r in enumerate(rows):
        y = list_y + i * row_h
        cur = r['current']
        pnl = (cur - r['avg']) * r['quantity']
        pnl_s = signed_int(pnl)
        combined = f"{pnl_s} ({rate_unsigned(r['rate'], 1)})"
        ns = fit_size(sc, r['name'], 'medium', 32, 250, 20)
        sc.text(44, y + 84, r['name'], 'medium', ns, INK)
        sc.text(44, y + 142, r['code'], 'regular', 22, MUTED)
        sc.text(430, y + 134, money(r['quantity']), 'medium', 30, INK, anchor='rm')
        sc.text(610, y + 134, money(r['avg']), 'regular', 30, INK, anchor='rm')
        sc.text(790, y + 134, money(cur), 'regular', 30, INK, anchor='rm')
        cs = fit_size(sc, combined, 'bold', 26, 324, 18)
        sc.text(1126, y + 134, combined, 'bold', cs, rate_color(r['rate']), anchor='rm')
        sc.line(44, y + row_h - 1, 1126, y + row_h - 1, fill='#EEF1F5', width=2)
        truth_rows.append(row_truth(r, code_drawn=True, distractors={'quantity': [money(cur), pnl_s], 'averagePrice': [money(cur)]}))
    bottom_nav(sc, NAV5, 2, active_color='#1428A0')
    return sc.img, truth_base(
        'samsung', '보유종목',
        '극단4: 큰 숫자 화면(1170x2532). 보유수량 123,456·12,345, 평단 123,456·1,050,000, 현재가 1,234,567. 삼성식 괄호형 평가손익("금액 (무부호 수익률%)")을 색상으로 부호 표시. 현재가·평가손익은 distractors.quantity, 현재가는 distractors.averagePrice에도 기록.',
        ['extreme', 'big-numbers', 'paren-pnl', 'current-price-decoy', 'table'], truth_rows)


# ───────────────────────────── 017 극단5: 괄호/우선주/스팩/리츠/인버스 ETF/ETN 혼합 ─────────────────────────────

def build_017():
    rng = random.Random(SEED + 17)
    w, h = 1080, 2340
    sc = Screen(w, h)
    codes = ['012150', '010000', '261140', '270520', '267320', '293940', '451800', '123310', '252410', '580021', '550098']
    rows = []
    for code in codes:
        e = BY_CODE[code]
        if e.get('kind') in ('etf', 'etn'):
            avg = rng.randint(4000, 28000)
        else:
            avg = rng.randint(5000, 120000)
        qty = rng.choice([1, 2, 3, 5, 12, 30, 120, 240])
        rt = round(rng.uniform(-24, 48), 2)
        rows.append(mk_row(rng, e, decimals=2, qty=qty, rate=rt, avg=avg))
    tot = portfolio_totals(rows)
    sbh = draw_status_bar(sc, bg='#E8481C', fg='#FFFFFF')
    sc.rect([0, sbh, w, 232], fill='#E8481C')
    sc.text(44, 128, 'eBEST MTS', 'bold', 36, '#FFFFFF')
    sc.text(1036, 138, 'ETF·ETN 보유', 'regular', 24, '#FFE5DC', anchor='ra')
    sc.rect([0, 232, w, 336], fill='#FFF4EF')
    sc.text(44, 248, '총 평가금액', 'regular', 24, '#7A5A50')
    sc.text(44, 276, money(tot['eval']) + '원', 'bold', 36, INK)
    sc.text(1036, 282, '11종목', 'bold', 26, '#E8481C', anchor='ra')
    sc.text(44, 354, '보유종목', 'bold', 28, INK)
    sc.text(1036, 360, '이름 긴 종목 포함', 'regular', 22, '#8A94A6', anchor='ra')

    list_y = 402
    row_h = 156
    truth_rows = []
    for i, r in enumerate(rows):
        y = list_y + i * row_h
        ev_s = money(row_eval(r))
        ns = fit_size(sc, r['name'], 'medium', 30, 820, 20)
        sc.text(44, y + 22, r['name'], 'medium', ns, INK)
        sc.text(1036, y + 20, rate_unsigned(r['rate'], 2), 'bold', 32, rate_color(r['rate']), anchor='ra')
        meta = f"{r['code']} · 보유 {money(r['quantity'])}주 · 평단 {money(r['avg'])}원 · 평가금액 {ev_s}원"
        ms = fit_size(sc, meta, 'regular', 23, 990, 16)
        sc.text(44, y + 82, meta, 'regular', ms, '#6B7280')
        sc.line(44, y + row_h - 1, 1036, y + row_h - 1, fill='#F0E8E4', width=2)
        truth_rows.append(row_truth(r, code_drawn=True, distractors={'quantity': [ev_s]}))
    bottom_nav(sc, NAV5, 2, active_color='#E8481C')
    return sc.img, truth_base(
        'ebest', '보유종목',
        "극단5: 유니버스에서 고른 특수 이름 11종목 — 괄호형 '(주)동방개발'·'금성계전(주)', 우선주 관련 'TIGER 우선주'(개별 우선주 티커가 유니버스에 없어 대체), 스팩 '하나금융10호스팩'·'교보7호스팩', 리츠 '신한알파리츠'·'한화리츠', 인버스 ETF 'TIGER 인버스'·'RISE 200선물인버스', ETN 'KB 인버스 천연가스 선물 ETN'·'N2 인버스 2X 코스닥150 선물 ETN'. 색상 수익률 + 평가금액 미끼.",
        ['extreme', 'special-names', 'spac', 'reit', 'inverse-etf', 'etn', 'color-only-rate', 'eval-amount-decoy'], truth_rows)


# ───────────────────────────── 018 극단6: 스크롤로 첫 행 윗부분이 상태바에 걸친 화면 ─────────────────────────────

def build_018():
    rng = random.Random(SEED + 18)
    w, h = 1080, 2340
    sc = Screen(w, h)
    rows = pick_rows(rng, KR_MID, 8, decimals=2)
    card_x1, card_x2 = 28, 1052
    start_y = 40  # 첫 행 카드 상단이 상태바 영역(0~92)에 걸침
    card_h = 246
    pitch = 260
    truth_rows = []
    for i, r in enumerate(rows):
        cy = start_y + i * pitch
        vol_s = money(r['volume'])
        sc.rect([card_x1, cy, card_x2, cy + card_h], fill='#F5F7FB', radius=26)
        ns = fit_size(sc, r['name'], 'bold', 38, 760, 26)
        sc.text(64, cy + 64, r['name'], 'bold', ns, INK)
        sc.text(1012, cy + 62, rate_unsigned(r['rate'], 2), 'bold', 38, rate_color(r['rate']), anchor='ra')
        segs = [
            (r['code'] + ' · ', 'regular', 26, '#7B8794'),
            (f"보유 {money(r['quantity'])}주 · 평단 {money(r['avg'])}원 · ", 'regular', 26, '#5B6675'),
            ('거래량 ' + vol_s + '주', 'bold', 26, '#1E5BFF'),
        ]
        total_w = sum(sc.width(s, k, sz) for s, k, sz, f in segs)
        if total_w > 948:
            segs = [(s, k, 23, f) for s, k, sz, f in segs]
        draw_segments(sc, 64, cy + 140, segs)
        truth_rows.append(row_truth(r, code_drawn=True, distractors={'quantity': [vol_s]}))
    # 스크롤바
    sc.rect([1062, 470, 1068, 1180], fill='#E5E7EB', radius=3)
    sc.rect([1062, 500, 1068, 860], fill='#9CA3AF', radius=3)
    # 상태바(배경 없음): 첫 행 카드 상단 뒤에 상태바 아이콘이 겹침. 첫 행 텍스트는 y>=117에서 시작.
    draw_status_bar(sc, fg=INK)
    bottom_nav(sc, NAV5, 2, active_color='#0B2A5B')
    return sc.img, truth_base(
        'kiwoom', '보유종목(스크롤 중)',
        '극단6: 스크롤 중간 상태. 앱바가 화면 위로 사라지고 첫 행 카드 상단이 y=40에서 시작해 상태바 영역(0~92px)에 약 52px 걸침. 첫 행 텍스트(종목명·메타)는 y>=117에서 시작해 상태바 아이콘과 겹치지 않고 완전히 판독 가능. 거래량 강조 + 색상 수익률.',
        ['extreme', 'scrolled', 'first-row-under-status-bar', 'volume-trap', 'color-only-rate'], truth_rows)


# ───────────────────────────── 019 극단7: 좌우 여백 0 + 오른쪽 끝 숫자 + 세로 스크롤바 (900x2000) ─────────────────────────────

def build_019():
    rng = random.Random(SEED + 19)
    w, h = 900, 2000
    sc = Screen(w, h)
    rows = pick_rows(rng, KR_MID, 10, decimals=2)
    tot = portfolio_totals(rows)
    sbh = draw_status_bar(sc, bg='#0E4B3B', fg='#FFFFFF', h=72)
    sc.rect([0, sbh, w, 176], fill='#0E4B3B')
    sc.text(10, 102, 'DB모바일증권', 'bold', 30, '#FFFFFF')
    sc.text(890, 108, '보유종목', 'regular', 22, '#D7EDE6', anchor='ra')
    sc.rect([0, 176, w, 282], fill='#13604C')
    sc.text(10, 188, '총 평가금액', 'regular', 21, '#C9E8DE')
    sc.text(10, 214, money(tot['eval']) + '원', 'bold', 34, '#FFFFFF')
    sc.text(890, 196, signed_int(tot['pnl']) + '원', 'bold', 22, '#FFB4A8' if tot['rate'] >= 0 else '#9CCBFF', anchor='ra')
    sc.text(890, 234, rate_signed(tot['rate'], 2), 'bold', 25, '#FFB4A8' if tot['rate'] >= 0 else '#9CCBFF', anchor='ra')
    sc.rect([0, 282, w, 336], fill='#E9F0EE')
    for label, x, anchor in [('종목명', 8, 'la'), ('수량', 516, 'ra'), ('평단', 678, 'ra'), ('수익률', 876, 'ra')]:
        sc.text(x, 296, label, 'medium', 21, '#3E5A52', anchor=anchor)

    list_y = 336
    row_h = 146
    truth_rows = []
    for i, r in enumerate(rows):
        y = list_y + i * row_h
        trade_s = money(rng.randint(1_000_000, 99_999_999))
        ns = fit_size(sc, r['name'], 'medium', 29, 390, 18)
        sc.text(8, y + 18, r['name'], 'medium', ns, INK)
        meta = f"{r['code']} · 거래대금 {trade_s}원"
        ms = fit_size(sc, meta, 'regular', 19, 395, 14)
        sc.text(8, y + 66, meta, 'regular', ms, '#7B8794')
        sc.text(516, y + 73, money(r['quantity']) + '주', 'medium', 28, INK, anchor='rm')
        sc.text(678, y + 73, money(r['avg']), 'regular', 28, INK, anchor='rm')
        sc.text(876, y + 73, rate_unsigned(r['rate'], 2), 'bold', 29, rate_color(r['rate']), anchor='rm')
        sc.line(0, y + row_h - 1, w, y + row_h - 1, fill='#E8ECEB', width=1)
        truth_rows.append(row_truth(r, code_drawn=True, distractors={'quantity': [trade_s]}))
    # 세로 스크롤바 (오른쪽 끝)
    sc.rect([886, 336, 894, 1796], fill='#E3E7E6', radius=4)
    sc.rect([884, 540, 896, 1000], fill='#7B8A86', radius=6)
    # 하단 풀블리드 푸터
    sc.rect([0, 1796, w, 1896], fill='#F7F8FA')
    sc.line(0, 1796, w, 1796, fill='#E3E7E6', width=1)
    sc.text(8, 1828, '총 10종목 · 실시간 시세 기준', 'regular', 20, '#8A94A6')
    sc.text(876, 1830, '수익률 소수점 2자리', 'regular', 18, '#A0AAB4', anchor='ra')
    bottom_nav(sc, [('홈', 'home'), ('시세', 'chart'), ('잔고', 'wallet'), ('메뉴', 'menu')], 2, active_color='#13604C', height=104)
    return sc.img, truth_base(
        'db', '보유종목',
        '극단7: 900x2000 세로 화면. 표가 화면 좌우 끝까지 풀블리드(좌 여백 8px), 숫자(수량·평단·수익률)를 오른쪽 끝 24px 안에 바짝 붙여 우측 정렬. 오른쪽 끝에 세로 스크롤바(트랙+썸) 표시. 거래대금 미끼 + 색상 수익률 + 코드 인쇄.',
        ['extreme', 'zero-margin', 'right-edge-numbers', 'scrollbar', 'trade-value-decoy', 'color-only-rate', 'narrow-900'], truth_rows)


# ───────────────────────────── 020 극단8: 국내주식/해외주식 두 섹션 + 각 섹션 합계행 ─────────────────────────────

def build_020():
    rng = random.Random(SEED + 20)
    w, h = 1080, 2340
    sc = Screen(w, h)
    dom_rows = pick_rows(rng, KR_MID, 4, decimals=2)
    us_rows = pick_rows(rng, US_STOCK, 4, decimals=2)
    sbh = draw_status_bar(sc, bg='#0C2D57', fg='#FFFFFF')
    sc.rect([0, sbh, w, 232], fill='#0C2D57')
    sc.text(44, 130, '한국투자증권', 'bold', 36, '#FFFFFF')
    sc.text(1036, 140, '보유종목', 'regular', 26, '#D6E2F5', anchor='ra')

    row_h = 194
    truth_rows = []

    def draw_section_band(y, title):
        sc.rect([0, y, w, y + 64], fill='#EAF1FB')
        sc.text(44, y + 16, title, 'bold', 30, '#0C2D57')
        sc.text(1036, y + 21, '4종목', 'regular', 24, '#5B6B82', anchor='ra')

    def draw_stock_row(y, r):
        if r['us']:
            ev_s = usd(row_eval(r))
            meta = f"{r['ticker']} · 보유 {qty_plain(r)}주 · 평단 {usd(r['avg'])} · 평가금액 {ev_s}"
        else:
            ev_s = money(row_eval(r))
            meta = f"{r['code']} · 보유 {money(r['quantity'])}주 · 평단 {money(r['avg'])}원 · 평가금액 {ev_s}원"
        ns = fit_size(sc, r['name'], 'medium', 34, 800, 22)
        sc.text(44, y + 26, r['name'], 'medium', ns, INK)
        sc.text(1036, y + 24, rate_unsigned(r['rate'], 2), 'bold', 36, rate_color(r['rate']), anchor='ra')
        ms = fit_size(sc, meta, 'regular', 25, 990, 18)
        sc.text(44, y + 92, meta, 'regular', ms, '#5B6470')
        sc.line(44, y + row_h - 1, 1036, y + row_h - 1, fill='#E3E9F1', width=2)
        truth_rows.append(row_truth(r, code_drawn=not r['us'], distractors={'quantity': [ev_s]}))

    def draw_total_row(y, label, eval_str, rate):
        sc.rect([0, y, w, y + 72], fill='#F1F4F8')
        sc.line(0, y, w, y, fill='#DCE4EE', width=2)
        sc.text(44, y + 19, label, 'bold', 27, INK)
        rs = rate_signed(rate, 2)
        rw = sc.width(rs, 'bold', 28)
        sc.text(1036, y + 17, rs, 'bold', 28, rate_color(rate), anchor='ra')
        prefix = f"평가금액 {eval_str}  ·  "
        sc.text(1036 - rw - 10, y + 20, prefix, 'bold', 25, INK, anchor='ra')

    y = 232
    draw_section_band(y, '국내주식')
    y += 64
    for r in dom_rows:
        draw_stock_row(y, r)
        y += row_h
    dom_cost = sum(row_cost(r) for r in dom_rows)
    dom_eval = sum(row_eval(r) for r in dom_rows)
    dom_rate = (dom_eval - dom_cost) / dom_cost * 100.0
    draw_total_row(y, '국내주식 합계', money(dom_eval) + '원', dom_rate)
    y += 72
    draw_section_band(y, '해외주식')
    y += 64
    for r in us_rows:
        draw_stock_row(y, r)
        y += row_h
    us_cost = sum(row_cost(r) for r in us_rows)
    us_eval = sum(row_eval(r) for r in us_rows)
    us_rate = (us_eval - us_cost) / us_cost * 100.0
    draw_total_row(y, '해외주식 합계', usd(us_eval), us_rate)
    y += 72
    sc.text(540, 2100, '시세는 지연될 수 있으며 투자 손익의 기준이 되지 않습니다.', 'regular', 22, '#8A94A6', anchor='ma')
    bottom_nav(sc, NAV5, 2, active_color='#0C2D57')
    return sc.img, truth_base(
        'hantu', '국내/해외 보유종목',
        '극단8: 한 화면에 "국내주식" 4종목과 "해외주식" 4종목 두 섹션, 각 섹션 끝에 합계행(국내주식 합계/해외주식 합계: 평가금액+가중 수익률)을 배치. 합계행은 굵은 글씨·회색 배경으로 종목 행과 구분되며 정답 rows에 넣지 않음(허위 행 유도). 해외주식은 $ 평단·평가금액과 티커 인쇄(codeVisible=false), 국내주식은 코드 인쇄(codeVisible=true). 수익률은 무부호 색상 표기 + 평가금액 미끼.',
        ['extreme', 'sections', 'domestic-overseas', 'section-totals', 'color-only-rate', 'eval-amount-decoy', 'us-stocks'], truth_rows)


BUILDERS = [build_001, build_002, build_003, build_004, build_005, build_006, build_007, build_008, build_009, build_010,
            build_011, build_012, build_013, build_014, build_015, build_016, build_017, build_018, build_019, build_020]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', default=OUT_DIR)
    ap.add_argument('--only', nargs='*', default=None)
    args = ap.parse_args()
    os.makedirs(args.out, exist_ok=True)
    produced = []
    for idx, fn in enumerate(BUILDERS, start=1):
        sid = f'adv-e-{idx:03d}'
        if args.only and sid not in args.only:
            continue
        img, truth = fn()
        truth['id'] = sid
        truth['image'] = f'{sid}.png'
        rows = truth['rows']
        # 정렬: 공통 필드 순서를 맞춰 저장
        ordered = {k: truth[k] for k in ('id', 'broker', 'app', 'screen', 'image', 'synthetic', 'source', 'notes', 'tags', 'rows') if k in truth}
        C.write_sample(args.out, sid, img, ordered)
        produced.append((sid, len(rows), ordered['broker']))
    print(f"생성 {len(produced)}샘플 → {args.out}")
    for sid, n, broker in produced:
        print(f"  {sid}: {n}행  broker={broker}")


if __name__ == '__main__':
    sys.exit(main())
