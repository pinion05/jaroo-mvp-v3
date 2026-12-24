#!/usr/bin/env python3
"""합성 증권사 잔고 스크린샷 + 정답 JSON 생성기 (OCR 종목 벤치마크 하네스 검증·회귀용).

실제 앱 캡처를 대체하지 않는다. 목적은 ① 하네스가 끝까지 도는지 점검 ② 프롬프트·리졸버 변경의 회귀
③ 회의(2026-12-22)에서 나온 "이상한 구조 수백 개를 만들어 돌려보자" 방식의 랜덤 레이아웃 생성.

  python3 benchmarks/ocr/tools/render_synthetic.py                 # 고정 세트(증권사별 1~2장) → dataset/synthetic/
  python3 benchmarks/ocr/tools/render_synthetic.py --random 100 --seed 7   # 랜덤 레이아웃 100장 → dataset/synthetic/random/
  python3 benchmarks/ocr/tools/render_synthetic.py --degrade       # 축소·JPEG·미세 블러로 실제 캡처 잡음 흉내
"""
import argparse
import json
import os
import random
import sys

from PIL import Image, ImageDraw, ImageFont, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
BENCH = os.path.dirname(HERE)
UNIVERSE = os.path.normpath(os.path.join(BENCH, '..', '..', 'src', 'lib', 'data', 'instrument-universe.json'))
FONTS = {
    'regular': '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc',
    'medium': '/usr/share/fonts/opentype/noto/NotoSansCJK-Medium.ttc',
    'bold': '/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc',
}
KR_INDEX = 1  # NotoSansCJK-*.ttc 안의 KR 면

RED = ['#E53935', '#F2453D', '#D32F2F', '#E53E3E', '#FF3B30']
BLUE = ['#1E88E5', '#2F6Fed', '#3B82F6', '#1A73E8', '#007AFF']
DARK = ['#1A1A1A', '#111111', '#222222', '#0F172A']
GRAY = ['#8C8C8C', '#9CA3AF', '#6B7280', '#8E8E93']
BG = ['#FFFFFF', '#F7F8FA', '#FFFFFF']

_font_cache = {}
RNG = random.Random(1)  # base_canvas 등 모듈 수준 난수 — main()에서 시드로 교체해 렌더를 재현 가능하게 한다


def font(kind, size):
    key = (kind, size)
    if key not in _font_cache:
        _font_cache[key] = ImageFont.truetype(FONTS[kind], size, index=KR_INDEX)
    return _font_cache[key]


def text(draw, xy, s, f, fill, anchor='la'):
    draw.text(xy, s, font=f, fill=fill, anchor=anchor)


def width(draw, s, f):
    return draw.textbbox((0, 0), s, font=f)[2]


def money(n):
    return f"{n:,}"


def usd(n):
    return f"${n:,.2f}"


def rate_text(rate, signed, decimals=2):
    if signed:
        return f"{rate:+.{decimals}f}%"
    return f"{abs(rate):.{decimals}f}%"


def rate_color(rate):
    return (RNG.choice(RED) if rate >= 0 else RNG.choice(BLUE)) if rate != 0 else RNG.choice(GRAY)


def load_universe():
    data = json.load(open(UNIVERSE, encoding='utf-8'))
    kr = [e for e in data if e.get('locale') == 'KR' and e.get('kind') == 'stock' and e.get('code') and e.get('market') in ('KOSPI', 'KOSDAQ')]
    us = [e for e in data if e.get('locale') == 'US' and e.get('kind') == 'stock' and e.get('ticker')]
    kr.sort(key=lambda e: e['name'])
    us.sort(key=lambda e: e['name'])
    return kr, us


def make_rows(rng, kr, us, count, us_ratio=0.0):
    rows = []
    n_us = int(round(count * us_ratio))
    pool = rng.sample(kr, min(count - n_us, len(kr)))
    for e in pool:
        avg = rng.choice([rng.randint(5_000, 120_000), rng.randint(1_000, 5_000), rng.randint(2_000, 40_000)])
        rows.append({
            'name': e['name'], 'code': e['code'], 'ticker': None, 'market': e['market'],
            'quantity': rng.choice([rng.randint(1, 30), rng.randint(1, 500), rng.randint(1, 3)]),
            'rate': round(rng.uniform(-35, 80), 2), 'avg': avg, 'volume': rng.randint(50_000, 8_000_000), 'us': False,
        })
    for e in rng.sample(us, n_us):
        avg = round(rng.uniform(15, 900), 2)
        rows.append({
            'name': e['name'] if rng.random() < 0.5 else e['ticker'], 'code': None, 'ticker': e['ticker'], 'market': 'NASDAQ',
            'quantity': rng.randint(1, 40), 'rate': round(rng.uniform(-25, 120), 2), 'avg': avg, 'volume': rng.randint(50_000, 8_000_000), 'us': True,
        })
    return rows


def truth_row(row, *, signed, avg_drawn, code_drawn, qty_text, volume_drawn, decimals=2):
    """정답 수익률은 화면에 그린 자릿수와 같은 정밀도로 저장한다(27.0% 로 그렸는데 26.96 을 정답으로 두면 채점이 어긋난다)."""
    shown_rate = round(row['rate'], decimals)
    out = {
        'name': row['name'],
        'quantity': str(row['quantity']),
        'profitRate': f"{shown_rate:+.{decimals}f}" if shown_rate >= 0 else f"{shown_rate:.{decimals}f}",
    }
    if row['code']:
        out['code'] = row['code']
    if row['ticker']:
        out['ticker'] = row['ticker']
    if avg_drawn:
        out['averagePrice'] = f"{row['avg']:.2f}" if row['us'] else str(row['avg'])
    out['codeVisible'] = bool(code_drawn)
    if volume_drawn:
        out['distractors'] = {'quantity': [money(row['volume'])]}
    return out


# ───────────────────────────── 스타일 ─────────────────────────────

def base_canvas(w, h):
    bg = RNG.choice(BG)
    img = Image.new('RGB', (w, h), bg)
    d = ImageDraw.Draw(img)
    # 상태바
    text(d, (48, 28), RNG.choice(['오후 2:19', '오전 11:05', '오후 4:48', '오후 9:12']), font('medium', 30), RNG.choice(DARK))
    text(d, (w - 48, 28), RNG.choice(['LTE', '5G', 'Wi-Fi']), font('regular', 26), RNG.choice(DARK), anchor='ra')
    for i in range(4):
        d.rectangle([w - 48 - 150 + i * 14, 52 - i * 5, w - 48 - 150 + i * 14 + 8, 52], fill=RNG.choice(DARK))
    return img, d


def fit_text(d, s, kind, size, max_w, min_size=22):
    """열 폭에 맞게 폰트를 줄이고, 그래도 안 맞으면 글자 단위로 자른다(실제 앱의 말줄임과 동일한 정보량)."""
    while size > min_size and width(d, s, font(kind, size)) > max_w:
        size -= 2
    f = font(kind, size)
    while s and width(d, s, f) > max_w:
        s = s[:-1]
    return s, f


def header(d, w, title, y=110, sub=None):
    text(d, (48, y), title, font('bold', 42), RNG.choice(DARK))
    if sub:
        text(d, (48, y + 58), sub, font('regular', 26), RNG.choice(GRAY))
    return y + (110 if sub else 80)


def summary_block(d, w, y, rng):
    total = rng.randint(3_000_000, 80_000_000)
    pl = rng.randint(-2_000_000, 8_000_000)
    text(d, (48, y), '총 평가금액', font('regular', 26), RNG.choice(GRAY))
    text(d, (48, y + 32), f"{money(total)}원", font('bold', 44), RNG.choice(DARK))
    text(d, (48, y + 92), f"당일손익  {pl:+,}원 ({pl / total * 100:+.2f}%)   예수금 {money(rng.randint(0, 5_000_000))}원", font('regular', 26), RNG.choice(GRAY))
    return y + 150


def bottom_nav(d, w, h):
    d.line([(0, h - 140), (w, h - 140)], fill='#E5E7EB', width=2)
    labels = ['홈', '종목', '잔고', '주문', '전체']
    for i, label in enumerate(labels):
        text(d, (w * (i + 0.5) / len(labels), h - 100), label, font('medium', 28), (RNG.choice(BLUE) if i == 2 else RNG.choice(GRAY)), anchor='ma')


def style_list_two_line(img, d, w, rows, rng, p):
    """한 줄 = 종목명(좌) + 수익률(우, 색상) / 둘째 줄 = 작은 회색 메타(코드·수량·평단)."""
    y = header(d, w, p['title'], sub=p.get('sub'))
    y = summary_block(d, w, y, rng) if p.get('summary') else y + 20
    d.line([(48, y), (w - 48, y)], fill='#E5E7EB', width=2)
    y += 24
    drawn = []
    for row in rows:
        if y + p['row_h'] > img.height - 150:
            break
        text(d, (48, y), row['name'], font('bold', p['name_size']), RNG.choice(DARK))
        text(d, (w - 48, y + (p['name_size'] - p['rate_size']) // 2), rate_text(row['rate'], p['signed'], p['decimals']), font('bold', p['rate_size']), rate_color(row['rate']), anchor='ra')
        meta = []
        qty_label = rng.choice(p['qty_labels']) if p['random_labels'] else p['qty_labels'][0]
        avg_label = rng.choice(p['avg_labels']) if p['random_labels'] else p['avg_labels'][0]
        code_drawn = p['show_code'] and bool(row['code'])
        if code_drawn:
            meta.append(row['code'])
        qty_text = qty_label.format(q=money(row['quantity']))
        meta.append(qty_text)
        avg_drawn = p['show_avg']
        if avg_drawn:
            meta.append(avg_label.format(a=usd(row['avg']) if row['us'] else money(row['avg'])))
        text(d, (48, y + p['name_size'] + 12), ' · '.join(meta), font('regular', p['meta_size']), RNG.choice(GRAY))
        d.line([(48, y + p['row_h'] - 1), (w - 48, y + p['row_h'] - 1)], fill='#F1F5F9', width=1)
        y += p['row_h']
        drawn.append(truth_row(row, signed=p['signed'], avg_drawn=avg_drawn, code_drawn=code_drawn, qty_text=qty_text, volume_drawn=False, decimals=p['decimals']))
    bottom_nav(d, w, img.height)
    return drawn


def style_table(img, d, w, rows, rng, p):
    """열 머리글(종목명/보유수량/평균단가/수익률) + 행마다 셀."""
    y = header(d, w, p['title'], sub=p.get('sub'))
    y = summary_block(d, w, y, rng) if p.get('summary') else y + 20
    cols = [('name', 0.42, '종목명'), ('qty', 0.2, p['qty_labels'][0]), ('avg', 0.22, p['avg_labels'][0]), ('rate', 0.16, p['rate_label'])]
    if p['shuffle_cols']:
        tail = cols[1:]
        rng.shuffle(tail)
        cols = [cols[0]] + tail
    xs = [48]
    for _, frac, _l in cols[:-1]:
        xs.append(xs[-1] + int((w - 96) * frac))
    d.rectangle([48, y, w - 48, y + 56], fill='#F1F5F9')
    for (_, frac, label), x in zip(cols, xs):
        text(d, (x + 8, y + 12), label, font('medium', 26), RNG.choice(GRAY))
    y += 56
    drawn = []
    for row in rows:
        if y + p['row_h'] > img.height - 150:
            break
        code_drawn = False
        for (key, _frac, _l), x in zip(cols, xs):
            if key == 'name':
                col_w = (xs[1] - xs[0]) if len(xs) > 1 else (w - 96)
                shown, f = fit_text(d, row['name'], 'medium', p['name_size'], col_w - 16)
                row = dict(row, name=shown)
                text(d, (x + 8, y + 14), shown, f, RNG.choice(DARK))
                if p['show_code'] and row['code']:
                    text(d, (x + 8, y + 14 + p['name_size'] + 4), row['code'], font('regular', p['meta_size']), RNG.choice(GRAY))
                    code_drawn = True
            elif key == 'qty':
                text(d, (x + 8, y + 16), money(row['quantity']), font('regular', p['cell_size']), RNG.choice(DARK))
            elif key == 'avg':
                text(d, (x + 8, y + 16), usd(row['avg']) if row['us'] else money(row['avg']), font('regular', p['cell_size']), RNG.choice(DARK))
            else:
                text(d, (x + 8, y + 14), rate_text(row['rate'], p['signed'], p['decimals']), font('bold', p['cell_size']), rate_color(row['rate']))
        d.line([(48, y + p['row_h'] - 1), (w - 48, y + p['row_h'] - 1)], fill='#F1F5F9', width=1)
        y += p['row_h']
        drawn.append(truth_row(row, signed=p['signed'], avg_drawn=True, code_drawn=code_drawn, qty_text=money(row['quantity']), volume_drawn=False, decimals=p['decimals']))
    bottom_nav(d, w, img.height)
    return drawn


def style_volume(img, d, w, rows, rng, p):
    """거래량을 크고 파랗게, 보유수량은 얇고 작게(키움 패턴 — 회의에서 지적된 혼동 포인트)."""
    y = header(d, w, p['title'], sub=p.get('sub'))
    y += 10
    drawn = []
    for row in rows:
        if y + p['row_h'] > img.height - 150:
            break
        text(d, (48, y), row['name'], font('regular', p['name_size']), RNG.choice(DARK))
        text(d, (w - 48, y + 4), rate_text(row['rate'], p['signed'], p['decimals']), font('regular', p['rate_size']), rate_color(row['rate']), anchor='ra')
        text(d, (48, y + p['name_size'] + 8), rng.choice(['거래량', '거래량(주)']) + '  ' + money(row['volume']), font('bold', p['volume_size']), RNG.choice(BLUE))
        text(d, (w - 48, y + p['name_size'] + 22), f"보유 {money(row['quantity'])}주", font('regular', p['meta_size']), RNG.choice(GRAY), anchor='ra')
        avg_drawn = p['show_avg']
        if avg_drawn:
            text(d, (w - 48, y + p['name_size'] + 22 + p['meta_size'] + 6), f"평단 {money(row['avg'])}", font('regular', p['meta_size']), RNG.choice(GRAY), anchor='ra')
        d.line([(48, y + p['row_h'] - 1), (w - 48, y + p['row_h'] - 1)], fill='#F1F5F9', width=1)
        y += p['row_h']
        drawn.append(truth_row(row, signed=p['signed'], avg_drawn=avg_drawn, code_drawn=False, qty_text=f"{money(row['quantity'])}주", volume_drawn=True, decimals=p['decimals']))
    bottom_nav(d, w, img.height)
    return drawn


def style_paren(img, d, w, rows, rng, p):
    """손익금액 (수익률%) 괄호 표기 — 프로덕션 프롬프트에 명시된 패턴."""
    y = header(d, w, p['title'], sub=p.get('sub'))
    y += 10
    for label, x, anchor in [('종목명', 48, 'la'), ('보유수량', int(w * 0.36), 'la'), ('매입가', int(w * 0.52), 'la'), ('평가손익', w - 48, 'ra')]:
        text(d, (x, y), label, font('medium', 26), RNG.choice(GRAY), anchor=anchor)
    y += 50
    drawn = []
    for row in rows:
        if y + p['row_h'] > img.height - 150:
            break
        pl = int(row['avg'] * row['quantity'] * row['rate'] / 100)
        shown, f = fit_text(d, row['name'], 'regular', p['name_size'], int(w * 0.36) - 48 - 16)
        row = dict(row, name=shown)
        text(d, (48, y + 8), shown, f, RNG.choice(DARK))
        text(d, (int(w * 0.36), y + 10), f"{money(row['quantity'])}주", font('regular', p['cell_size']), RNG.choice(DARK))
        text(d, (int(w * 0.52), y + 10), money(row['avg']), font('regular', p['cell_size']), RNG.choice(DARK))
        text(d, (w - 48, y + 6), f"{pl:+,} ({abs(row['rate']):.{p['decimals']}f}%)", font('bold', p['cell_size'] + 2), rate_color(row['rate']), anchor='ra')
        y += p['row_h']
        drawn.append(truth_row(row, signed=p['signed'], avg_drawn=True, code_drawn=False, qty_text=f"{money(row['quantity'])}주", volume_drawn=False, decimals=p['decimals']))
    bottom_nav(d, w, img.height)
    return drawn


STYLES = {
    'two_line': style_list_two_line,
    'table': style_table,
    'volume': style_volume,
    'paren': style_paren,
}

# 증권사별 고정 레이아웃(실제 앱의 '경향'만 흉내 — 픽셀 충실도는 목표가 아니다).
FIXED = [
    ('kiwoom', 'volume', dict(title='보유종목', sub='투자현황', row_h=190, name_size=38, rate_size=34, volume_size=44, meta_size=28, show_avg=True, signed=False, decimals=2), 7),
    ('samsung', 'paren', dict(title='보유종목', row_h=84, name_size=32, cell_size=30, signed=False, decimals=1), 9),
    ('miraeasset', 'table', dict(title='보유종목', sub='계좌 1234-5678', summary=True, row_h=84, name_size=32, cell_size=30, meta_size=24, qty_labels=['보유수량'], avg_labels=['매입가격'], rate_label='수익률', shuffle_cols=False, show_code=False, signed=True, decimals=2), 10),
    ('nh', 'two_line', dict(title='투자현황', summary=True, row_h=128, name_size=36, rate_size=34, meta_size=26, qty_labels=['보유수량 {q}주'], avg_labels=['평균단가 {a}원'], random_labels=False, show_code=False, show_avg=True, signed=False, decimals=2), 9),
    ('toss', 'two_line', dict(title='보유 종목', row_h=150, name_size=40, rate_size=40, meta_size=27, qty_labels=['{q}주'], avg_labels=['평단 {a}원'], random_labels=False, show_code=False, show_avg=True, signed=False, decimals=1), 8),
    ('shinhan', 'two_line', dict(title='보유종목', sub='전체 20', row_h=100, name_size=30, rate_size=30, meta_size=22, qty_labels=['{q}주'], avg_labels=['평단 {a}'], random_labels=False, show_code=True, show_avg=True, signed=False, decimals=2), 20),
    ('shinhan', 'two_line', dict(title='보유종목', sub='전체 23', row_h=96, name_size=28, rate_size=28, meta_size=21, qty_labels=['보유 {q}'], avg_labels=['매입 {a}'], random_labels=False, show_code=True, show_avg=True, signed=False, decimals=2), 23),
    ('kiwoom', 'volume', dict(title='투자현황', sub='보유종목', row_h=200, name_size=36, rate_size=32, volume_size=50, meta_size=26, show_avg=False, signed=True, decimals=2), 8),
    ('kb', 'table', dict(title='보유종목', summary=True, row_h=88, name_size=32, cell_size=30, meta_size=24, qty_labels=['수량'], avg_labels=['평균단가'], rate_label='손익률', shuffle_cols=False, show_code=False, signed=True, decimals=2), 9),
    ('hantu', 'table', dict(title='보유종목', sub='1532-0000000', summary=True, row_h=92, name_size=34, cell_size=32, meta_size=24, qty_labels=['보유수량'], avg_labels=['평균단가'], rate_label='수익률', shuffle_cols=False, show_code=True, signed=True, decimals=2), 10),
    ('hanwha', 'two_line', dict(title='보유종목', summary=True, row_h=124, name_size=34, rate_size=32, meta_size=25, qty_labels=['보유 {q}주'], avg_labels=['평균 {a}원'], random_labels=False, show_code=False, show_avg=True, signed=True, decimals=2), 8),
    ('db', 'two_line', dict(title='투자현황', row_h=118, name_size=34, rate_size=34, meta_size=25, qty_labels=['{q}주'], avg_labels=['평단 {a}원'], random_labels=False, show_code=False, show_avg=True, signed=False, decimals=2), 8),
    ('kakaopay', 'two_line', dict(title='보유종목', row_h=140, name_size=38, rate_size=38, meta_size=26, qty_labels=['{q}주'], avg_labels=['평단 {a}원'], random_labels=False, show_code=False, show_avg=True, signed=True, decimals=1), 7),
    ('ebest', 'table', dict(title='보유종목', sub='위탁계좌', summary=True, row_h=84, name_size=32, cell_size=30, meta_size=24, qty_labels=['보유수량'], avg_labels=['평균단가'], rate_label='수익률', shuffle_cols=False, show_code=False, signed=True, decimals=2), 9),
    ('miraeasset', 'table', dict(title='미국 주식 보유종목', sub='위탁계좌', summary=True, row_h=84, name_size=32, cell_size=30, meta_size=24, qty_labels=['보유수량'], avg_labels=['매입가격'], rate_label='수익률', shuffle_cols=False, show_code=False, signed=True, decimals=2), 8),
]


def render(style_name, params, rows, w, h, rng, us_ratio=0.0):
    img, d = base_canvas(w, h)
    p = dict(qty_labels=['보유수량 {q}주'], avg_labels=['평단 {a}원'], rate_label='수익률', shuffle_cols=False, show_code=False, random_labels=False, summary=False, decimals=2, sub=None)
    p.update(params)
    drawn = STYLES[style_name](img, d, w, rows, rng, p)
    return img, drawn


def degrade(img, rng, jpeg):
    scale = rng.uniform(0.6, 0.85)
    img = img.resize((int(img.width * scale), int(img.height * scale)), Image.LANCZOS)
    if rng.random() < 0.5:
        img = img.filter(ImageFilter.GaussianBlur(rng.uniform(0.3, 0.7)))
    if jpeg:
        img = img.convert('RGB')
    return img, (75 if jpeg else None)


def random_params(rng, kr, us):
    style = rng.choice(list(STYLES))
    us_ratio = rng.choice([0, 0, 0, 0.3, 0.6])
    p = dict(
        title=rng.choice(['보유종목', '투자현황', '잔고', '보유 종목', '내 주식']),
        sub=rng.choice([None, '위탁계좌', '전체 12', '계좌 110-123456', '2026-12-22 14:19 기준']),
        summary=rng.random() < 0.5,
        signed=rng.random() < 0.5,
        decimals=rng.choice([1, 2]),
        show_avg=rng.random() < 0.85,
        show_code=rng.random() < 0.35,
        random_labels=True,
        shuffle_cols=rng.random() < 0.5,
        qty_labels=[rng.choice(['보유수량 {q}주', '수량 {q}', '보유 {q}주', '{q}주', 'Qty {q}'])],
        avg_labels=[rng.choice(['평단 {a}원', '평균단가 {a}', '매입가 {a}원', '매입평균가격 {a}원', '평균가격 {a}원', 'Avg {a}'])],
        rate_label=rng.choice(['수익률', '손익률', '수익율', 'Return']),
    )
    if style == 'two_line':
        p.update(row_h=rng.randint(96, 160), name_size=rng.randint(28, 44), rate_size=rng.randint(28, 44), meta_size=rng.randint(20, 28))
    elif style == 'table':
        p.update(row_h=rng.randint(80, 100), name_size=rng.randint(28, 36), cell_size=rng.randint(26, 34), meta_size=rng.randint(20, 26))
    elif style == 'volume':
        p.update(row_h=rng.randint(170, 210), name_size=rng.randint(30, 40), rate_size=rng.randint(28, 38), volume_size=rng.randint(40, 56), meta_size=rng.randint(22, 30))
    else:
        p.update(row_h=rng.randint(78, 94), name_size=rng.randint(28, 36), cell_size=rng.randint(26, 32))
    return style, p, us_ratio


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', default=os.path.join(BENCH, 'dataset', 'synthetic'))
    ap.add_argument('--random', type=int, default=0, help='랜덤 레이아웃 샘플 수')
    ap.add_argument('--seed', type=int, default=1)
    ap.add_argument('--degrade', action='store_true')
    ap.add_argument('--manifest', action='store_true', help='끝나고 manifest.json 갱신')
    args = ap.parse_args()
    kr, us = load_universe()
    os.makedirs(args.out, exist_ok=True)
    global RNG
    rng = RNG = random.Random(args.seed)
    brokers = {b['id']: b for b in json.load(open(os.path.join(BENCH, 'brokers.json'), encoding='utf-8'))['brokers']}
    produced = []

    if args.random == 0:
        counters = {}
        for broker, style, params, n in FIXED:
            counters[broker] = counters.get(broker, 0) + 1
            sid = f"{broker}-{counters[broker]:03d}"
            us_ratio = 1.0 if sid == 'miraeasset-002' else 0.0
            rows = make_rows(rng, kr, us, n, us_ratio)
            img, drawn = render(style, params, rows, 1080, 2340, rng, us_ratio)
            if args.degrade:
                img, _q = degrade(img, rng, jpeg=False)
            img.save(os.path.join(args.out, f'{sid}.png'))
            truth = {
                'id': sid, 'broker': broker, 'app': brokers[broker]['app'], 'screen': params['title'],
                'image': f'{sid}.png', 'synthetic': True,
                'source': 'render_synthetic.py 고정 레이아웃(합성) — 실제 캡처 아님',
                'notes': f"스타일 {style}: " + json.dumps({k: v for k, v in params.items() if k not in ('title', 'sub')}, ensure_ascii=False),
                'tags': ['synthetic', 'fixed', style],
                'rows': drawn,
            }
            json.dump(truth, open(os.path.join(args.out, f'{sid}.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
            produced.append(sid)
    else:
        out = os.path.join(args.out, 'random')
        os.makedirs(out, exist_ok=True)
        ids = list(brokers)
        ids.remove('other')
        for i in range(args.random):
            style, p, us_ratio = random_params(rng, kr, us)
            broker = rng.choice(ids)
            sid = f"rand-{args.seed:02d}-{i + 1:03d}"
            rows = make_rows(rng, kr, us, rng.randint(4, 20), us_ratio)
            w, h = rng.choice([(1080, 2340), (1170, 2532), (1080, 2400)])
            img, drawn = render(style, p, rows, w, h, rng, us_ratio)
            jpeg = rng.random() < 0.5
            if args.degrade:
                img, quality = degrade(img, rng, jpeg)
            else:
                quality = 80 if jpeg else None
            ext = 'jpg' if jpeg else 'png'
            img.save(os.path.join(out, f'{sid}.{ext}'), quality=quality)
            truth = {
                'id': sid, 'broker': broker, 'app': brokers[broker]['app'], 'screen': p['title'],
                'image': f'{sid}.{ext}', 'synthetic': True,
                'source': f'render_synthetic.py --random {args.random} --seed {args.seed} (합성 랜덤 레이아웃) — 실제 캡처 아님',
                'notes': f"스타일 {style}: " + json.dumps({k: v for k, v in p.items() if k not in ('title', 'sub')}, ensure_ascii=False),
                'tags': ['synthetic', 'random', style],
                'rows': drawn,
            }
            json.dump(truth, open(os.path.join(out, f'{sid}.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
            produced.append(sid)

    print(f"생성 {len(produced)}샘플 → {args.out}")
    if args.manifest:
        os.system(f'tsx {os.path.join(BENCH, "cli.ts")} dataset --sync')


if __name__ == '__main__':
    sys.exit(main())
