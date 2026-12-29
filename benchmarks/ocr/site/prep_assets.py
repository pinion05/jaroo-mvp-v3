#!/usr/bin/env python3
"""벤치마크 사이트용 이미지 자산: 원본 복사 + 풀(JPEG) + 썸네일.
   usage: python3 prep_assets.py <datasetDir> <siteOutDir>"""
import glob, json, os, shutil, sys
from PIL import Image

def main():
    ds, out = sys.argv[1], sys.argv[2]
    for sub in ('assets/orig', 'assets/full', 'assets/thumb'):
        os.makedirs(os.path.join(out, sub), exist_ok=True)
    n = 0
    for jf in sorted(glob.glob(os.path.join(ds, '*', '*.json'))):
        d = json.load(open(jf, encoding='utf-8'))
        sid = d['id']
        img = os.path.join(os.path.dirname(jf), d.get('image') or f'{sid}.png')
        if not os.path.exists(img):
            continue
        ext = os.path.splitext(img)[1].lower()
        shutil.copyfile(img, os.path.join(out, 'assets/orig', f'{sid}{ext}'))
        im = Image.open(img).convert('RGB')
        # full: 최대 높이 1400
        scale = min(1.0, 1400 / im.height)
        fw, fh = max(1, int(im.width * scale)), max(1, int(im.height * scale))
        im.resize((fw, fh), Image.LANCZOS).save(os.path.join(out, 'assets/full', f'{sid}.jpg'), quality=82)
        # thumb: 너비 280
        tw = 280
        th = max(1, int(im.height * tw / im.width))
        im.resize((tw, th), Image.LANCZOS).save(os.path.join(out, 'assets/thumb', f'{sid}.jpg'), quality=72)
        n += 1
    print(f'assets: {n} images')

if __name__ == '__main__':
    main()
