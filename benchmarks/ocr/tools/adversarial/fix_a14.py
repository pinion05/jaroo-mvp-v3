#!/usr/bin/env python3
"""adv-a-014 는 생성 버그(다크 배경에 어두운 글자 → 전 모델 0행)로 판독 불가였다.
정답 JSON(rows)은 그대로 두고, 같은 값·같은 볼륨 강조 레이아웃을 라이트 테마로 다시 그린다."""
import os, sys, random, json
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _common as C
from PIL import Image, ImageDraw
import importlib.util

spec = importlib.util.spec_from_file_location('agent_a', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'agent-a.py'))
agent_a = importlib.util.module_from_spec(spec); spec.loader.exec_module(agent_a)

def main():
    path = os.path.join(C.DATASET_DIR, 'agent-a', 'adv-a-014.json')
    truth = json.load(open(path, encoding='utf-8'))
    rows = []
    for r in truth['rows']:
        qty_f = float(r['quantity'])
        qty = int(qty_f) if qty_f.is_integer() else qty_f
        rate = float(r['profitRate'])
        avg_amount = float(str(r['distractors']['averagePrice'][0]).replace(',', ''))
        avg = int(round(avg_amount / qty_f))
        vol = int(str(r['distractors']['quantity'][0]).replace(',', ''))
        rows.append(dict(name=r['name'], code=r.get('code'), ticker=r.get('ticker'), market='KOSPI', quantity=qty,
                         rate=rate, avg=avg, volume=vol, us=False))
    rng = random.Random(20261223 + 14)
    w, h = 1080, 2400
    img, d, fg = agent_a.base_canvas(rng, w, h, False)
    params = dict(title='투자현황', summary=True, decimals=2, rate_style='arrow', row_h=162, name_size=32, vol_size=44,
                  meta_size=22, show_avg=False, qty_labels=['보유 {q}주'], avg_labels=['평단 {a}'], vol_unit=False)
    out_rows = []
    agent_a.style_volume_mixed(img, d, w, rows, rng, params, out_rows)
    # 그린 값이 기존 정답과 일치하는지 검증
    assert len(out_rows) == len(truth['rows']), (len(out_rows), len(truth['rows']))
    for drawn, orig in zip(out_rows, truth['rows']):
        assert drawn['name'] == orig['name'] and drawn['quantity'] == orig['quantity'] and drawn['profitRate'] == orig['profitRate'], (drawn, orig)
    img.save(os.path.join(C.DATASET_DIR, 'agent-a', 'adv-a-014.png'))
    print('fixed adv-a-014', len(out_rows), 'rows')

if __name__ == '__main__':
    main()
