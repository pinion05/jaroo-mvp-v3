"""adversarial-v1 생성기 공용 헬퍼 — 폰트·유니버스·행 데이터·정답 변환."""
import json
import os
import random

from PIL import ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
BENCH = os.path.dirname(os.path.dirname(HERE))            # benchmarks/ocr
REPO = os.path.dirname(os.path.dirname(BENCH))             # repo root
UNIVERSE = os.path.join(REPO, 'src', 'lib', 'data', 'instrument-universe.json')
DATASET_DIR = os.path.join(BENCH, 'dataset', 'adversarial-v1')

FONT_DIR = '/usr/share/fonts/opentype/noto'
FONT_PATHS = {
    'regular': f'{FONT_DIR}/NotoSansCJK-Regular.ttc',
    'medium': f'{FONT_DIR}/NotoSansCJK-Medium.ttc',
    'bold': f'{FONT_DIR}/NotoSansCJK-Bold.ttc',
    'black': f'{FONT_DIR}/NotoSansCJK-Black.ttc',
    'light': f'{FONT_DIR}/NotoSansCJK-Light.ttc',
    'demi': f'{FONT_DIR}/NotoSansCJK-DemiLight.ttc',
    'thin': f'{FONT_DIR}/NotoSansCJK-Thin.ttc',
    'serif': f'{FONT_DIR}/NotoSerifCJK-Regular.ttc',
    'serifbold': f'{FONT_DIR}/NotoSerifCJK-Bold.ttc',
    'pixel7': '/home/pinion/.fonts/Galmuri7.ttf',
    'pixel9': '/home/pinion/.local/share/fonts/pixel/Galmuri9.ttf',
    'pixel11': '/home/pinion/.local/share/fonts/pixel/Galmuri11.ttf',
}
_cache = {}

def font(kind, size):
    key = (kind, int(size))
    if key not in _cache:
        path = FONT_PATHS[kind]
        if kind.startswith('pixel'):
            _cache[key] = ImageFont.truetype(path, int(size))
        else:
            _cache[key] = ImageFont.truetype(path, int(size), index=1)  # index 1 = KR face
    return _cache[key]

def load_universe():
    data = json.load(open(UNIVERSE, encoding='utf-8'))
    kr = [e for e in data if e.get('locale') == 'KR' and e.get('code')]
    us = [e for e in data if e.get('locale') == 'US' and e.get('ticker')]
    # 짧은 이름 위주로 섞이도록 정렬(같은 seed 면 같은 순서)
    kr.sort(key=lambda e: e['name'])
    us.sort(key=lambda e: e['name'])
    return kr, us

BROKER_IDS = ['kiwoom', 'samsung', 'miraeasset', 'nh', 'toss', 'shinhan', 'kb', 'hantu', 'hanwha', 'db', 'kakaopay', 'ebest', 'other']
BROKER_APPS = {
    'kiwoom': '키움증권', 'samsung': '삼성증권', 'miraeasset': '미래에셋증권', 'nh': 'NH투자증권 나무',
    'toss': '토스증권', 'shinhan': '신한 SOL증권', 'kb': 'KB증권', 'hantu': '한국투자증권',
    'hanwha': '한화투자증권', 'db': 'DB금융투자', 'kakaopay': '카카오페이증권', 'ebest': '이베스트투자증권', 'other': '증권앱',
}

def make_stock_rows(rng, kr, us, count, us_ratio=0.0):
    """정답이 될 종목 행 데이터. 각 행: name/code/ticker/market/quantity/rate/avg/volume/us"""
    rows = []
    n_us = int(round(count * us_ratio))
    for e in rng.sample(kr, min(count - n_us, len(kr))):
        avg = rng.choice([rng.randint(3_000, 150_000), rng.randint(2_000, 8_000), rng.randint(10_000, 60_000)])
        rows.append(dict(
            name=e['name'], code=e['code'], ticker=None, market=e.get('market', 'KOSPI'),
            quantity=rng.choice([rng.randint(1, 30), rng.randint(1, 300), rng.randint(1, 2)]),
            rate=round(rng.uniform(-35, 85), rng.choice([1, 2])),
            avg=avg, volume=rng.randint(30_000, 9_000_000), us=False,
        ))
    for e in rng.sample(us, n_us):
        rows.append(dict(
            name=e['name'], code=None, ticker=e['ticker'], market='NASDAQ',
            quantity=rng.choice([rng.randint(1, 40), round(rng.uniform(0.25, 4.5), 2)]),
            rate=round(rng.uniform(-25, 120), rng.choice([1, 2])),
            avg=round(rng.uniform(15, 900), 2), volume=rng.randint(30_000, 9_000_000), us=True,
        ))
    return rows

def truth_row(row, *, avg_drawn, code_drawn, decimals=2, distractors=None, avg_visible=None):
    """그린 값 그대로 정답을 만든다(수익률 자릿수 = 그린 자릿수)."""
    shown = round(row['rate'], decimals)
    out = {
        'name': row['name'],
        'quantity': str(row['quantity']),
        'profitRate': f"{shown:+.{decimals}f}" if shown >= 0 else f"{shown:.{decimals}f}",
    }
    if row.get('code'):
        out['code'] = row['code']
    if row.get('ticker'):
        out['ticker'] = row['ticker']
    if avg_drawn:
        out['averagePrice'] = f"{row['avg']:.2f}" if row['us'] else str(int(row['avg']))
    if avg_visible is not None:
        out['averagePriceVisible'] = avg_visible
    out['codeVisible'] = bool(code_drawn)
    if distractors:
        out['distractors'] = distractors
    return out

def write_sample(out_dir, sample_id, image, truth):
    """PNG(또는 PIL Image) 저장 + 같은 이름의 JSON 저장."""
    os.makedirs(out_dir, exist_ok=True)
    if isinstance(image, str):
        pass
    else:
        ext = truth.get('image', f'{sample_id}.png').rsplit('.', 1)[-1].lower()
        path = os.path.join(out_dir, f'{sample_id}.{ext}')
        if ext in ('jpg', 'jpeg'):
            image.convert('RGB').save(path, quality=truth.pop('_jpeg_quality', 80))
        else:
            image.save(path)
        truth.setdefault('image', f'{sample_id}.{ext}')
    truth = {k: v for k, v in truth.items() if not k.startswith('_')}
    json.dump(truth, open(os.path.join(out_dir, f'{sample_id}.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    return truth
