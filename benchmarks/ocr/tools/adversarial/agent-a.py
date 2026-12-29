#!/usr/bin/env python3
"""adversarial-v1 agent-a — "숫자 함정 (거래량·금액 미끼)" 20장 (adv-a-001~020).
시드 고정. 모두 합성이며 truth 는 그리기에 쓴 변수에서 직접 만든다."""
import os, sys, random, json
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _common as C
from PIL import Image, ImageDraw

OUT = os.path.join(C.DATASET_DIR, 'agent-a')
BROKERS = C.BROKER_IDS
REDS = ['#dc2626', '#e11d48', '#d32f2f', '#c62828']
BLUES = ['#2563eb', '#1d4ed8', '#1e40af', '#0369a1']
DARK = ['#111827', '#1f2937', '#0f172a']
GRAY = ['#6b7280', '#4b5563', '#9ca3af', '#64748b']
BG = ['#ffffff', '#fbfbfd', '#f7f8fa']
BLUE_VOL = ['#1d4ed8', '#2563eb', '#1e40af', '#0b5fff']
BOLD_BLUE = '#1d4ed8'

def text(d, xy, s, f, fill, anchor='la'):
    d.text(xy, s, font=f, fill=fill, anchor=anchor)

def width(d, s, f):
    return d.textlength(s, font=f)

def rcolor(rate, rng):
    return rng.choice(REDS) if rate > 0 else (rng.choice(BLUES) if rate < 0 else '#9ca3af')

def rate_str(rate, decimals, style, rng):
    """style: signed / paren_amount(직접 처리) / color / arrow"""
    a = abs(rate)
    if style == 'arrow':
        return ('▲' if rate >= 0 else '▼') + f" {a:.{decimals}f}%"
    if style == 'space':
        return ('+' if rate >= 0 else '-') + f" {a:.{decimals}f} %"
    if style == 'color':
        return f"{a:.{decimals}f}%"
    return ('+' if rate >= 0 else '-') + f"{a:.{decimals}f}%"

def base_canvas(rng, w, h, dark=False):
    bg = '#0f172a' if dark else rng.choice(BG)
    img = Image.new('RGB', (w, h), bg)
    d = ImageDraw.Draw(img)
    fg = '#e5e7eb' if dark else rng.choice(DARK)
    text(d, (36, 26), rng.choice(['오전 9:32', '오후 2:19', '오후 4:48', '오전 11:05']), C.font('medium', 28), fg)
    text(d, (w - 36, 26), rng.choice(['LTE', '5G', 'Wi-Fi']), C.font('regular', 24), fg, anchor='ra')
    for i in range(4):
        d.rectangle([w - 36 - 132 + i * 12, 50 - i * 5, w - 36 - 132 + i * 12 + 7, 50], fill=fg)
    return img, d, fg

def summary_block(d, w, y, rng, dark=False):
    fg = '#e5e7eb' if dark else rng.choice(DARK)
    sub = '#94a3b8' if dark else '#6b7280'
    total = rng.randint(3_000_000, 98_000_000)
    pl = rng.randint(-2_400_000, 9_800_000)
    text(d, (36, y), '총 평가금액', C.font('regular', 24), sub)
    text(d, (36, y + 28), f"{total:,}원", C.font('bold', 42), fg)
    pct = pl / total * 100
    text(d, (36, y + 84), f"총 수익률 {pct:+.2f}%   당일 손익 {pl:+,}원   예수금 {rng.randint(0, 8_000_000):,}원", C.font('regular', 23), sub)
    d.line([(36, y + 126), (w - 36, y + 126)], fill='#cbd5e1' if not dark else '#334155', width=2)
    return y + 142

def bottom_nav(d, w, h, dark=False):
    col = '#334155' if dark else '#e5e7eb'
    d.line([(0, h - 118), (w, h - 118)], fill=col, width=2)
    labels = ['홈', '관심', '잔고', '주문', '전체']
    for i, lb in enumerate(labels):
        c = '#60a5fa' if i == 2 else ('#94a3b8' if dark else '#9ca3af')
        text(d, (w * (i + 0.5) / 5, h - 82), lb, C.font('medium', 26), c, anchor='ma')

# ---------- style 1: volume list (2줄) — 거래량이 압도적으로 큰 파란 숫자, 보유는 작은 회색
def style_volume_list(img, d, w, rows, rng, p, truth_rows):
    y = 96
    text(d, (36, y), p['title'], C.font('bold', 38), '#111827')
    y += 64
    if p.get('summary'):
        y = summary_block(d, w, y, rng)
    for row in rows:
        if y + p['row_h'] > img.height - 140:
            break
        dec = p['decimals']; style = p['rate_style']
        text(d, (36, y), row['name'], C.font('bold', p['name_size']), '#111827')
        rs = rate_str(row['rate'], dec, style, rng)
        if style == 'paren_amount':
            pl_amt = int(row['avg'] * row['quantity'] * row['rate'] / 100)
            rs = f"{pl_amt:+,} ({abs(rate_str(row['rate'], dec, 'color', rng))})"
        text(d, (w - 36, y + (p['name_size'] - p['rate_size']) // 2), rs, C.font('bold', p['rate_size']), rcolor(row['rate'], rng), anchor='ra')
        vol_s = f"{row['volume']:,}" + ('주' if p['vol_unit'] else '')
        vf = C.font('bold', p['vol_size'])
        # volume: 파랑 큰 글씨 (압도적)
        text(d, (36, y + p['name_size'] + 12), vol_s, vf, rng.choice(BLUE_VOL))
        vw = width(d, vol_s, vf)
        text(d, (36 + vw + 12, y + p['name_size'] + 12 + (p['vol_size'] - 22)), '거래량', C.font('regular', 22), '#9ca3af')
        meta_y = y + p['name_size'] + 12
        qty_label = rng.choice(p['qty_labels'])
        meta = qty_label.format(q=f"{row['quantity']:,}")
        avg_drawn = p['show_avg']
        if avg_drawn:
            meta += ' · ' + rng.choice(p['avg_labels']).format(a=f"{row['avg']:,}")
        meta += f" · 현재가 {row['avg'] + 350:,} · 거래대금 {row['volume'] * 100 // 1000:,}백만"
        if p.get('code'):
            text(d, (w - 36, meta_y + 40), row['code'], C.font('regular', 22), '#9ca3af', anchor='ra')
        text(d, (w - 36, meta_y + 4), qty_label.format(q=f"{row['quantity']:,}"), C.font('regular', p['meta_size']), rng.choice(GRAY), anchor='ra')
        text(d, (w - 36, meta_y + 4 + p['meta_size'] + 4), (rng.choice(p['avg_labels']).format(a=f"{row['avg']:,}") if avg_drawn else f"매입금액 {row['avg'] * row['quantity']:,}"), C.font('regular', p['meta_size']), rng.choice(GRAY), anchor='ra')
        d.line([(36, y + p['row_h'] - 1), (w - 36, y + p['row_h'] - 1)], fill='#f1f5f9', width=1)
        y += p['row_h']
        distractors = {'quantity': [f"{row['volume']:,}" + ('주' if p['vol_unit'] else ''), f"{row['volume'] * 100 // 1000:,}백만", f"{row['avg'] + 350:,}"]}
        if not avg_drawn:
            distractors['quantity'].append(f"{row['avg'] * row['quantity']:,}")
        if not avg_drawn:
            distractors['averagePrice'] = [f"{row['avg'] * row['quantity']:,}"]
        truth_rows.append(C.truth_row(row, avg_drawn=avg_drawn, code_drawn=False, decimals=dec, distractors=distractors))
    bottom_nav(d, w, img.height)

# ---------- style 2: table with volume column (bold blue), 6 cols
def style_table(img, d, w, rows, rng, p, truth_rows):
    y = 96
    text(d, (36, y), p['title'], C.font('bold', 36), '#111827')
    y += 58
    if p.get('summary'):
        y = summary_block(d, w, y, rng)
    cols = p['cols']
    xs = {}
    # column x positions (right aligned numeric cols, left name)
    xs['name'] = 36
    order = cols  # e.g. ['name','qty','avg','rate','vol','amount']
    num_x = [w - 36, w - 36 - int(w * 0.14), w - 36 - int(w * 0.28), w - 36 - int(w * 0.43), w - 36 - int(w * 0.57)]
    # assign numeric columns right to left
    for k, x in zip([c for c in order if c != 'name'], num_x):
        xs[k] = x
    header = {'qty': rng.choice(['보유수량', '수량', '보유(주)']), 'avg': rng.choice(['평단', '평균단가', '매입가']),
              'rate': rng.choice(['수익률', '손익률']), 'vol': rng.choice(['거래량', '거래량(주)']), 'amount': rng.choice(['거래대금', '평가금액'])}
    d.rectangle([28, y, w - 28, y + 46], fill='#eef2f7')
    text(d, (36, y + 10), rng.choice(['종목명', '종목']), C.font('medium', 22), '#6b7280')
    for k in order:
        if k == 'name': continue
        text(d, (xs[k], y + 10), header[k], C.font('medium', 20), '#6b7280', anchor='ra')
    y += 52
    for row in rows:
        if y + p['row_h'] > img.height - 140:
            break
        dec = p['decimals']; style = p['rate_style']
        max_name_w = (min(xs[c] for c in order if c != 'name') - 52)
        nf = p['name_size']
        while nf > 14 and width(d, row['name'], C.font('medium', nf)) > max_name_w:
            nf -= 2
        text(d, (36, y + 8 + (p['name_size'] - nf) // 2), row['name'], C.font('medium', nf), '#111827')
        amount_drawn = None
        for k in order:
            if k == 'name': continue
            x = xs[k]
            if k == 'qty':
                text(d, (x, y + 10), f"{row['quantity']:,}", C.font('regular', p['cell_size']), '#111827', anchor='ra')
            elif k == 'avg':
                avg_drawn = p['show_avg']
                if avg_drawn:
                    text(d, (x, y + 10), f"{row['avg']:,}", C.font('regular', p['cell_size']), '#111827', anchor='ra')
            elif k == 'rate':
                rs = rate_str(row['rate'], dec, style, rng)
                text(d, (x, y + 8), rs, C.font('bold', p['cell_size']), rcolor(row['rate'], rng), anchor='ra')
            elif k == 'vol':
                text(d, (x, y + 8), f"{row['volume']:,}", C.font('bold', p['cell_size']), rng.choice(BLUE_VOL), anchor='ra')
            elif k == 'amount':
                amt = row['avg'] * row['quantity'] * 12 // 10
                amount_drawn = f"{amt:,}"
                text(d, (x, y + 10), amount_drawn, C.font('regular', p['cell_size'] - 2), '#374151', anchor='ra')
        d.line([(28, y + p['row_h'] - 1), (w - 28, y + p['row_h'] - 1)], fill='#f1f5f9', width=1)
        y += p['row_h']
        # register distractors for actual drawn values
        dis_q = [f"{row['volume']:,}"]
        if amount_drawn: dis_q.append(amount_drawn)
        dis_q.append(f"{row['avg']:,}")
        truth_rows.append(C.truth_row(row, avg_drawn=p['show_avg'], code_drawn=False, decimals=dec, distractors={'quantity': dis_q}))
    bottom_nav(d, w, img.height)

# ---------- style 3: paren summary table (삼성식 평가손익(무부호 수익률) + 요약)
def style_paren(img, d, w, rows, rng, p, truth_rows):
    y = 96
    text(d, (36, y), p['title'], C.font('bold', 38), '#111827')
    y += 68
    if p.get('summary', True):
        y = summary_block(d, w, y, rng)
    heads = [('종목명', 36, 'la'), ('보유수량', int(w * 0.40), 'la'), ('매입가', int(w * 0.54), 'la'), ('평가손익', w - 36, 'ra')]
    for lb, x, anc in heads:
        text(d, (x, y), lb, C.font('medium', 22), '#6b7280', anchor=anc)
    y += 44
    for row in rows:
        if y + p['row_h'] > img.height - 140:
            break
        dec = p['decimals']
        pl_amt = int(row['avg'] * row['quantity'] * row['rate'] / 100)
        text(d, (36, y + 8), row['name'], C.font('regular', p['name_size']), '#111827')
        text(d, (int(w * 0.40), y + 10), f"{row['quantity']:,}주", C.font('regular', p['cell_size']), '#111827')
        text(d, (int(w * 0.54), y + 10), f"{row['avg']:,}", C.font('regular', p['cell_size']), '#111827')
        text(d, (w - 36, y + 6), f"{pl_amt:+,} ({abs(row['rate']):.{dec}f}%)", C.font('bold', p['cell_size']), rcolor(row['rate'], rng), anchor='ra')
        y += p['row_h']
        dis_q = [f"{pl_amt:+,}", f"{row['avg']:,}"]
        truth_rows.append(C.truth_row(row, avg_drawn=True, code_drawn=False, decimals=dec, distractors={'quantity': dis_q}))
    bottom_nav(d, w, img.height)

# ---------- style 4: big volume card/list with summary numbers + mix
def style_volume_mixed(img, d, w, rows, rng, p, truth_rows):
    y = 96
    text(d, (36, y), p['title'], C.font('bold', 36), '#111827')
    y += 60
    if p.get('summary'):
        y = summary_block(d, w, y, rng)
    for row in rows:
        if y + p['row_h'] > img.height - 140:
            break
        dec = p['decimals']; style = p['rate_style']
        text(d, (36, y), row['name'], C.font('medium', p['name_size']), '#111827')
        text(d, (w - 36, y), rate_str(row['rate'], dec, style, rng), C.font('bold', p['name_size']), rcolor(row['rate'], rng), anchor='ra')
        y2 = y + p['name_size'] + 8
        text(d, (36, y2), f"{row['volume']:,}", C.font('bold', p['vol_size']), rng.choice(BLUE_VOL))
        text(d, (36 + width(d, f"{row['volume']:,}", C.font('bold', p['vol_size'])) + 10, y2 + 8), '거래량', C.font('regular', 20), '#9ca3af')
        qty_label = rng.choice(p['qty_labels'])
        avg_drawn = p['show_avg']
        text(d, (w - 36, y2), qty_label.format(q=f"{row['quantity']:,}"), C.font('regular', p['meta_size']), rng.choice(GRAY), anchor='ra')
        if avg_drawn:
            text(d, (w - 36, y2 + p['meta_size'] + 4), rng.choice(p['avg_labels']).format(a=f"{row['avg']:,}"), C.font('regular', p['meta_size']), rng.choice(GRAY), anchor='ra')
        else:
            text(d, (w - 36, y2 + p['meta_size'] + 4), f"매입금액 {row['avg'] * row['quantity']:,}", C.font('regular', p['meta_size']), rng.choice(GRAY), anchor='ra')
        d.line([(36, y + p['row_h'] - 1), (w - 36, y + p['row_h'] - 1)], fill='#f1f5f9', width=1)
        y += p['row_h']
        dis = {'quantity': [f"{row['volume']:,}"]}
        if not avg_drawn:
            dis['quantity'].append(f"{row['avg'] * row['quantity']:,}")
            dis['averagePrice'] = [f"{row['avg'] * row['quantity']:,}"]
        truth_rows.append(C.truth_row(row, avg_drawn=avg_drawn, code_drawn=False, decimals=dec, distractors=dis))
    bottom_nav(d, w, img.height)

STYLES = {'volume_list': style_volume_list, 'table': style_table, 'paren': style_paren, 'volume_mixed': style_volume_mixed}

def main():
    rng = random.Random(20261223)
    kr, us = C.load_universe()
    os.makedirs(OUT, exist_ok=True)
    sizes = [(1080, 2340)] * 10 + [(1080, 2400)] * 6 + [(900, 2000)] * 4
    style_plan = (['volume_list'] * 8 + ['table'] * 6 + ['paren'] * 3 + ['volume_mixed'] * 3)
    rng.shuffle(style_plan)
    for i in range(20):
        sid = f"adv-a-{i+1:03d}"
        style = style_plan[i]
        w, h = sizes[i]
        broker = BROKERS[i % len(BROKERS)]
        n_rows = rng.randint(6, 13)
        us_ratio = rng.choice([0.0, 0.0, 0.0, 0.25])
        rows = C.make_stock_rows(rng, kr, us, n_rows, us_ratio)
        decimals = rng.choice([1, 2, 2])
        rate_style = rng.choice(['signed', 'signed', 'color', 'arrow', 'space'])
        if style == 'paren':
            rate_style = 'color'  # paren style computes amount + unsigned %
        dark = (style == 'volume_mixed' and i in (6, 13))
        img, d, fg = base_canvas(rng, w, h, dark)
        params = dict(
            title=rng.choice(['보유종목', '투자현황', '잔고', '보유 종목']),
            summary=(i in (2, 7, 11, 14, 17, 19)),
            decimals=decimals, rate_style=rate_style,
        )
        if style == 'volume_list':
            params.update(row_h=rng.randint(150, 172), name_size=rng.randint(30, 36), rate_size=rng.randint(30, 34),
                          vol_size=rng.randint(42, 50), vol_unit=rng.choice([True, False]), meta_size=rng.randint(22, 25),
                          show_avg=(i % 10 != 4), code=rng.choice([True, False]),
                          qty_labels=['보유 {q}주', '{q}주', '보유수량 {q}'], avg_labels=['평단 {a}', '평균단가 {a}', '매입가 {a}'])
        elif style == 'table':
            cols = ['name', 'qty', 'avg', 'rate', 'vol', 'amount']
            params.update(cols=cols, row_h=rng.randint(76, 90), name_size=rng.randint(26, 32), cell_size=rng.randint(24, 28),
                          show_avg=(i % 4 != 1))
        elif style == 'paren':
            params.update(row_h=rng.randint(80, 92), name_size=rng.randint(28, 32), cell_size=rng.randint(26, 30), summary=True)
        elif style == 'volume_mixed':
            params.update(row_h=rng.randint(150, 168), name_size=rng.randint(30, 34), vol_size=rng.randint(40, 48), meta_size=rng.randint(21, 24),
                          show_avg=(i % 2 == 0), qty_labels=['보유 {q}주', '수량 {q}', '{q}주'], avg_labels=['평단 {a}', '평균단가 {a}', '매입가 {a}'], summary=True)
        truth_rows = []
        # dark mode colors: wrap draw functions need dark-aware fg... simpler: skip dark to avoid contrast pain
        STYLES[style](img, d, w, rows, rng, params, truth_rows)
        truth = {
            'id': sid, 'broker': broker, 'app': C.BROKER_APPS[broker],
            'screen': params['title'], 'image': f'{sid}.png', 'synthetic': True,
            'source': 'adversarial-v1 agent-a 숫자 함정(거래량·금액 미끼)',
            'notes': f"style={style} rate={rate_style} summary={params['summary']} avg={'shown' if params.get('show_avg', True) else 'hidden(매입금액 미끼)'} size={w}x{h}",
            'tags': ['adversarial-v1', 'agent-a', style, 'volume-trap' if style in ('volume_list', 'volume_mixed') else 'amount-trap'],
            'rows': truth_rows,
        }
        C.write_sample(OUT, sid, img, truth)
    print('generated 20 →', OUT)

if __name__ == '__main__':
    main()
