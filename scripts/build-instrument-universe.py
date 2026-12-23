#!/usr/bin/env python3
"""종목 유니버스(instrument-universe.json)를 최신 상장 목록으로 재생성한다.

데이터 소스 (2026-12-23 기준 전부 실시간 조회)
- KR 주식   : KRX KIND 기업목록 (kind.krx.co.kr) — 현재 상호·시장·코드. 기존 유니버스의 옛 상호·별칭은
               aliases 로 보존하고(개명 전 이름으로도 검색되게), KIND 에서 사라진 폐지·합병 종목도
               이력으로 남겨 예전 스크린샷·저장 포트폴리오가 계속 해석되게 한다.
- KR ETF/ETN: 네이버 금융 ETF/ETN 목록(이름이 잘리지 않는 전체 이름; 실패 시 WiseReport 폴백) — 상장 ETF/ETN 전체.
               기존 항목의 옛 이름·별칭, 폐지 상품 이력도 보존.
- US 주식   : SEC company_tickers.json (전 상장사) + 한국어 이름 별칭(저장소 내 kr-us 맵).
- US ETF/기타: Nasdaq Trader SymDir (nasdaqlisted.txt, otherlisted.txt) — 미국 ETF 전체(kind etf)와
               SEC 에 없는 일반주(class share 등) 보강. 기존 유니버스의 폐지 티커 이력도 보존.
- 수동 항목 : MANUAL_ENTRIES (KODEX 200, QQQ, SPY 등) + 별칭 시드.

출력
- src/lib/data/instrument-universe.json
- packages/instrument-core/data/kr/kr-stock-name-to-code.{json,txt} + manifest 크기 갱신

사용: python3 scripts/build-instrument-universe.py [--dry-run]
환경변수: KR_US_MAP_DIR (기본 packages/instrument-core/data/us) — 한글 US 이름 맵 디렉터리
"""
from __future__ import annotations

import html
import json
import os
import re
import sys
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUTPUT_PATH = ROOT / 'src/lib/data/instrument-universe.json'
KR_STOCK_JSON_PATH = ROOT / 'packages/instrument-core/data/kr/kr-stock-name-to-code.json'
KR_STOCK_TXT_PATH = ROOT / 'packages/instrument-core/data/kr/kr-stock-name-to-code.txt'
MANIFEST_PATH = ROOT / 'packages/instrument-core/manifest.json'
US_KO_MAP_DIR = Path(os.environ.get('KR_US_MAP_DIR') or (ROOT / 'packages/instrument-core/data/us'))

SEC_URL = 'https://www.sec.gov/files/company_tickers.json'
KRX_KIND_LIST_URL = 'https://kind.krx.co.kr/corpgeneral/corpList.do?method=download&searchType=13'
WISE_ETF_LOOKUP_URL = 'https://comp.wisereport.co.kr/ETF/lookup.aspx'
NASDAQ_LISTED_URL = 'https://www.nasdaqtrader.com/dynamic/SymDir/nasdaqlisted.txt'
OTHER_LISTED_URL = 'https://www.nasdaqtrader.com/dynamic/SymDir/otherlisted.txt'
USER_AGENT = 'JarooMVP/4.0 contact@jaroo.app'

US_ALIAS_SEEDS = {
    'NVDA': ['엔비디아', 'nvidia'],
    'AAPL': ['애플', 'apple'],
    'MSFT': ['마이크로소프트', 'microsoft'],
    'AMZN': ['아마존', 'amazon'],
    'GOOGL': ['알파벳', '구글', 'alphabet', 'google'],
    'GOOG': ['알파벳', '구글', 'alphabet', 'google'],
    'META': ['메타', '페이스북', 'meta', 'facebook'],
    'TSLA': ['테슬라', 'tesla'],
    'QQQ': ['인베스코 qqq', 'invesco qqq', '나스닥 100'],
    'SPY': ['spdr s&p 500', 'spy etf', 's&p500 etf'],
    'SOXL': ['디렉시온 반도체 3배', '디렉시온 반도체 3X', '디렉시온 반도체'],
    'TQQQ': ['프로셰어즈 qqq 3배', '프로셰어즈 울트라프로 qqq'],
    'SQQQ': ['프로셰어즈 qqq 3배 인버스'],
}

KR_ALIAS_SEEDS_BY_CODE = {
    '005930': ['삼전'],
    '005380': ['현대차'],
    '005490': ['포스코', '포스코홀딩스', '포스코 홀딩스', 'POSCO홀딩스', 'POSCO 홀딩스', 'posco holdings'],
    '035420': ['네이버', 'naver'],
    '003720': ['삼영'],
    '067160': ['아프리카TV', '아프리카티비', 'SOOP', '숲'],
    '148020': ['KBSTAR 200'],
    '100840': ['SNT에너지', 'SNT 에너지', 'LST에너지', 'LST 에너지', 'S&TC'],
    '152100': ['ARIRANG 200'],
    '323410': ['카뱅'],
    '373220': ['엘지에너지솔루션', 'lg에너지솔루션'],
}

# KIND 상호가 앱 표시용으로 어색하거나 기존 표기를 유지할 코드
KR_NAME_OVERRIDES_BY_CODE = {
    '067160': 'SOOP',
    '148020': 'KBSTAR 200',
    '100840': 'SNT에너지',
    '152100': 'ARIRANG 200',
}

KR_KIND_MARKET_MAP = {
    '유가': 'KOSPI',
    '코스피': 'KOSPI',
    '코스닥': 'KOSDAQ',
    '코넥스': 'KONEX',
}

KR_MANUAL_ENTRIES = [
    {'name': '카카오뱅크', 'code': '323410', 'market': 'KOSPI', 'marketTone': 'kospi', 'kind': 'stock', 'locale': 'KR', 'aliases': ['카뱅']},
    {'name': 'LG에너지솔루션', 'code': '373220', 'market': 'KOSPI', 'marketTone': 'kospi', 'kind': 'stock', 'locale': 'KR', 'aliases': ['엘지에너지솔루션', 'lg에너지솔루션']},
    # 2025-11 자진상장폐지(코스닥 335890) — KIND 현재 목록에는 없지만 과거 스크린샷 해석을 위해 보존.
    {'name': '비올', 'code': '335890', 'market': 'KOSDAQ', 'marketTone': 'kosdaq', 'kind': 'stock', 'locale': 'KR', 'aliases': []},
]

MANUAL_ENTRIES = [
    {'name': 'KODEX 200', 'code': '069500', 'market': 'ETF', 'marketTone': 'etf', 'kind': 'etf', 'locale': 'KR', 'aliases': ['kodex200', 'kodex 200']},
    {'name': 'QQQ', 'ticker': 'QQQ', 'market': 'US', 'marketTone': 'nasdaq', 'kind': 'etf', 'locale': 'US', 'aliases': ['invesco qqq', 'nasdaq 100 etf']},
    {'name': 'SPY', 'ticker': 'SPY', 'market': 'US', 'marketTone': 'nasdaq', 'kind': 'etf', 'locale': 'US', 'aliases': ['spdr s&p 500 etf', 's&p500 etf']},
    *KR_MANUAL_ENTRIES,
]


def fetch_bytes(url: str, headers: dict[str, str] | None = None) -> bytes:
    request_headers = {'User-Agent': USER_AGENT}
    if headers:
        request_headers.update(headers)
    request = urllib.request.Request(url, headers=request_headers)
    with urllib.request.urlopen(request, timeout=90) as response:
        return response.read()


def fetch_text(url: str) -> str:
    return fetch_bytes(url).decode('utf-8', 'ignore')


def post_form(url: str, form: dict[str, str], referer: str | None = None) -> str:
    body = urllib.parse.urlencode(form).encode('utf-8')
    headers = {'User-Agent': USER_AGENT, 'Content-Type': 'application/x-www-form-urlencoded'}
    if referer:
        headers['Referer'] = referer
    request = urllib.request.Request(url, data=body, headers=headers)
    with urllib.request.urlopen(request, timeout=90) as response:
        return response.read().decode('utf-8', 'ignore')


def normalize_code(raw_code: str) -> str:
    symbol = str(raw_code or '').strip().upper()
    return symbol.zfill(6) if symbol.isdigit() else symbol


def simplify_us_title(title: str) -> list[str]:
    cleaned = re.sub(r'\s+', ' ', title).strip()
    simplified = re.sub(
        r'\b(incorporated|inc|corporation|corp|co|company|holdings|holding|plc|limited|ltd|class\s+[a-z]|common\s+stock|ordinary\s+shares?)\b',
        '',
        cleaned,
        flags=re.IGNORECASE,
    )
    simplified = re.sub(r'\s+', ' ', simplified).strip(' .,-')
    variants = {cleaned}
    if simplified and simplified.lower() != cleaned.lower():
        variants.add(simplified)
    return [variant for variant in variants if variant]


def build_kr_aliases(name: str, code: str, extra: list[str] | None = None) -> list[str]:
    aliases = set(KR_ALIAS_SEEDS_BY_CODE.get(code, []))
    aliases.update(extra or [])
    if name.startswith('SK'):
        aliases.add(name.removeprefix('SK').strip())
    if name.startswith('LG'):
        aliases.add(f'엘지{name.removeprefix("LG")}')
        aliases.add(name.lower())
    if ' ' in name:
        aliases.add(name.replace(' ', ''))
    if name.endswith('자동차'):
        aliases.add(f'{name.removesuffix("자동차")}차')
    if name.endswith('홀딩스'):
        aliases.add(name.removesuffix('홀딩스').strip())
    stripped = re.sub(r'\s+', '', name)
    if stripped and stripped != name:
        aliases.add(stripped)
    return sorted(alias for alias in aliases if alias and alias != name)


def parse_wisereport_lookup_rows(html_text: str) -> list[tuple[str, str, str]]:
    rows: list[tuple[str, str, str]] = []
    for tr in re.findall(r'<tr[^>]*>(.*?)</tr>', html_text, re.S | re.I):
        cells = [html.unescape(re.sub(r'<[^>]+>', '', cell)).strip() for cell in re.findall(r'<td[^>]*>(.*?)</td>', tr, re.S | re.I)]
        if len(cells) < 3:
            continue
        product_type, code, name = cells[0].strip(), cells[1].strip().upper(), cells[2].strip()
        if product_type.upper() in {'ETF', 'ETN'} and code and name:
            rows.append((product_type.upper(), code, name))
    return rows


def parse_krx_kind_listing_rows(html_text: str) -> list[dict[str, str]]:
    rows: list[dict[str, str]] = []
    header: list[str] | None = None
    for tr in re.findall(r'<tr[^>]*>(.*?)</tr>', html_text, re.S | re.I):
        cells = [html.unescape(re.sub(r'<[^>]+>', '', cell)).strip() for cell in re.findall(r'<t[dh][^>]*>(.*?)</t[dh]>', tr, re.S | re.I)]
        if not cells:
            continue
        if header is None and ('회사명' in cells or '종목코드' in cells):
            header = cells
            continue
        if header is None:
            header = ['회사명', '시장구분', '종목코드']
        if len(cells) < 3:
            continue
        rows.append({header[i]: cells[i] for i in range(min(len(header), len(cells)))})
    return rows


def previous_kr_by_code(existing_universe: list[dict[str, object]]) -> dict[str, dict[str, object]]:
    out: dict[str, dict[str, object]] = {}
    for entry in existing_universe:
        if entry.get('locale') != 'KR':
            continue
        code = str(entry.get('code') or '').strip().upper()
        if code:
            out[code] = entry
    return out


def history_aliases(previous: dict[str, object] | None, name: str) -> list[str]:
    if not previous:
        return []
    names = [previous.get('name')]
    aliases = previous.get('aliases') or []
    return [str(value).strip() for value in [*names, *aliases] if value and str(value).strip() and str(value).strip() != name]


def build_kr_entries(existing_universe: list[dict[str, object]]) -> list[dict[str, object]]:
    text = fetch_bytes(KRX_KIND_LIST_URL).decode('euc-kr', 'ignore')
    listing_rows = parse_krx_kind_listing_rows(text)
    previous = previous_kr_by_code(existing_universe)
    entries: list[dict[str, object]] = []
    seen: set[str] = set()

    for row in listing_rows:
        raw_name = str(row.get('회사명') or '').strip()
        market = KR_KIND_MARKET_MAP.get(str(row.get('시장구분') or '').strip())
        code = normalize_code(str(row.get('종목코드') or ''))
        if not raw_name or not code or market not in {'KOSPI', 'KOSDAQ', 'KONEX'} or code in seen:
            continue
        seen.add(code)
        name = KR_NAME_OVERRIDES_BY_CODE.get(code, raw_name)
        entries.append({
            'name': name,
            'code': code,
            'market': market,
            'marketTone': 'kosdaq' if market == 'KOSDAQ' else 'kospi',
            'kind': 'stock',
            'locale': 'KR',
            'aliases': build_kr_aliases(name, code, history_aliases(previous.get(code), name)),
        })
    # 상장폐지·합병으로 KIND 에서 사라진 종목도 이력으로 보존한다 — 예전 스크린샷·저장 포트폴리오의 종목명이 계속 해석되도록.
    for old_code, old_entry in previous.items():
        if old_code in seen or old_entry.get('kind') != 'stock':
            continue
        entries.append({
            'name': str(old_entry.get('name') or ''),
            'code': old_code,
            'market': str(old_entry.get('market') or 'KOSPI'),
            'marketTone': str(old_entry.get('marketTone') or 'kospi'),
            'kind': 'stock',
            'locale': 'KR',
            'aliases': sorted(str(a) for a in (old_entry.get('aliases') or []) if a and str(a) != old_entry.get('name')),
        })
    return entries


def fetch_naver_exchange_products(kind: str) -> list[tuple[str, str]]:
    """네이버 금융 ETF/ETN 목록 (euc-kr). WiseReport 는 긴 이름을 '..' 로 잘라서 네이버를 1차 소스로 쓴다."""
    raw = fetch_bytes(f'https://finance.naver.com/api/sise/{kind}ItemList.nhn')
    payload = json.loads(raw.decode('euc-kr', 'ignore'))
    items = ((payload.get('result') or {}).get(f'{kind}ItemList')) or []
    rows: list[tuple[str, str]] = []
    for item in items:
        code = normalize_code(str(item.get('itemcode') or ''))
        name = str(item.get('itemname') or '').strip()
        if code and name:
            rows.append((code, name))
    return rows


def build_kr_exchange_product_entries(product_type: str, cmp_typ: str, existing_universe: list[dict[str, object]]) -> list[dict[str, object]]:
    kind_slug = 'etn' if product_type.upper() == 'ETN' else 'etf'
    rows: list[tuple[str, str]] = []
    try:
        rows = fetch_naver_exchange_products(kind_slug)
    except Exception as error:  # noqa: BLE001
        print(f'[warn] naver {kind_slug} list failed ({error}); falling back to WiseReport', file=sys.stderr)
    if not rows:
        rows = [(code, name) for row_kind, code, name in parse_wisereport_lookup_rows(fetch_wisereport_lookup(cmp_typ)) if row_kind == product_type.upper()]

    previous = previous_kr_by_code(existing_universe)
    kind = 'etn' if product_type.upper() == 'ETN' else 'etf'
    entries: list[dict[str, object]] = []
    seen: set[str] = set()

    for raw_code, raw_name in rows:
        code = normalize_code(raw_code)
        name = KR_NAME_OVERRIDES_BY_CODE.get(code, raw_name.strip())
        if not code or not name or code in seen:
            continue
        seen.add(code)
        entries.append({
            'name': name,
            'code': code,
            'market': product_type.upper(),
            'marketTone': 'etf',
            'kind': kind,
            'locale': 'KR',
            'aliases': build_kr_aliases(name, code, history_aliases(previous.get(code), name)),
        })
    for old_code, old_entry in previous.items():
        if old_code in seen or old_entry.get('kind') != kind:
            continue
        entries.append({
            'name': str(old_entry.get('name') or ''),
            'code': old_code,
            'market': product_type.upper(),
            'marketTone': 'etf',
            'kind': kind,
            'locale': 'KR',
            'aliases': sorted(str(a) for a in (old_entry.get('aliases') or []) if a and str(a) != old_entry.get('name')),
        })
    return entries


def fetch_wisereport_lookup(cmp_typ: str) -> str:
    lookup_html = fetch_text(WISE_ETF_LOOKUP_URL)
    view_state_match = re.search(r'id="__VIEWSTATE" value="([^"]+)"', lookup_html)
    view_state_generator_match = re.search(r'id="__VIEWSTATEGENERATOR" value="([^"]+)"', lookup_html)
    if not view_state_match or not view_state_generator_match:
        raise RuntimeError('Failed to locate WiseReport ETF lookup form state.')
    return post_form(
        WISE_ETF_LOOKUP_URL,
        {
            '__VIEWSTATE': view_state_match.group(1),
            '__VIEWSTATEGENERATOR': view_state_generator_match.group(1),
            'cmp_typ': cmp_typ,
            'ord_col': '',
            'ord_typ': '',
            'index': '0',
        },
        referer=WISE_ETF_LOOKUP_URL,
    )


def load_us_ko_aliases() -> dict[str, list[str]]:
    """kr-us 맵 저장소에서 티커→한국어 이름 별칭을 모은다(있으면)."""
    by_ticker: dict[str, set[str]] = {}
    coverage = US_KO_MAP_DIR / 'us-stock-ticker-to-ko-en-coverage100.json'
    if coverage.exists():
        try:
            data = json.loads(coverage.read_text(encoding='utf-8'))
            for ticker, info in data.items():
                ko = str((info or {}).get('name_ko') or '').strip()
                if ticker and ko:
                    by_ticker.setdefault(ticker.upper(), set()).add(ko)
        except Exception as error:  # noqa: BLE001
            print(f'[warn] {coverage}: {error}', file=sys.stderr)
    multimap = US_KO_MAP_DIR / 'us-stock-name-ko-to-tickers-exact-multimap.json'
    if multimap.exists():
        try:
            data = json.loads(multimap.read_text(encoding='utf-8'))
            for name, tickers in data.items():
                for ticker in tickers or []:
                    if name and ticker:
                        by_ticker.setdefault(str(ticker).upper(), set()).add(str(name).strip())
        except Exception as error:  # noqa: BLE001
            print(f'[warn] {multimap}: {error}', file=sys.stderr)
    return {ticker: sorted(names) for ticker, names in by_ticker.items()}


def previous_us_by_ticker(existing_universe: list[dict[str, object]]) -> dict[str, dict[str, object]]:
    out: dict[str, dict[str, object]] = {}
    for entry in existing_universe:
        if entry.get('locale') != 'US':
            continue
        ticker = str(entry.get('ticker') or '').strip().upper()
        if ticker:
            out[ticker] = entry
    return out


def parse_nasdaq_symbol_file(text: str, is_other: bool) -> dict[str, dict[str, object]]:
    lines = [line for line in text.splitlines() if line and not line.startswith('File Creation')]
    if not lines:
        return {}
    header = lines[0].split('|')
    out: dict[str, dict[str, object]] = {}
    for line in lines[1:]:
        parts = line.split('|')
        if len(parts) < len(header):
            continue
        row = dict(zip(header, parts))
        symbol = str(row.get('Symbol') or row.get('ACT Symbol') or '').strip().upper()
        if not symbol or row.get('Test Issue') == 'Y':
            continue
        out[symbol] = {
            'name': str(row.get('Security Name') or '').strip(),
            'etf': row.get('ETF') == 'Y',
            'exchange': str(row.get('Exchange') or row.get('Market Category') or '').strip(),
        }
    return out


def build_us_entries(existing_universe: list[dict[str, object]]) -> list[dict[str, object]]:
    raw = fetch_bytes(SEC_URL, headers={'Accept': 'application/json'})
    data = json.loads(raw.decode('utf-8'))
    ko_aliases = load_us_ko_aliases()
    previous = previous_us_by_ticker(existing_universe)
    entries: list[dict[str, object]] = []
    seen: set[str] = set()

    for item in data.values():
        ticker = str(item.get('ticker') or '').strip().upper()
        title = str(item.get('title') or '').strip()
        if not ticker or not title or ticker in seen:
            continue
        seen.add(ticker)
        old = previous.get(ticker)
        aliases = set(simplify_us_title(title))
        aliases.update(US_ALIAS_SEEDS.get(ticker, []))
        aliases.update(ko_aliases.get(ticker, []))
        if old:
            aliases.update(str(a).strip() for a in [old.get('name'), *(old.get('aliases') or [])] if a and str(a).strip())
        aliases.discard(title)
        entries.append({
            'name': title,
            'ticker': ticker,
            'market': 'US',
            'marketTone': 'nasdaq',
            'kind': 'stock',
            'locale': 'US',
            'aliases': sorted(alias for alias in aliases if alias),
        })

    # Nasdaq Trader: ETF 전체 + SEC 에 없는 일반주(클래스주 등) 보강
    listed = parse_nasdaq_symbol_file(fetch_bytes(NASDAQ_LISTED_URL).decode('latin-1', 'ignore'), False)
    other = parse_nasdaq_symbol_file(fetch_bytes(OTHER_LISTED_URL).decode('latin-1', 'ignore'), True)
    combined = {**listed, **other}
    by_ticker = {str(entry['ticker']): entry for entry in entries}
    def normalize_ticker(value: str) -> str:
        return re.sub(r'[.\s]', '-', value.strip().upper())

    normalized_sec = {normalize_ticker(ticker): ticker for ticker in by_ticker}

    added_etf = 0
    converted_etf = 0
    added_common = 0
    for ticker, info in sorted(combined.items()):
        name = str(info['name']).strip()
        if not name:
            continue
        if info['etf']:
            target = by_ticker.get(ticker) or by_ticker.get(normalized_sec.get(normalize_ticker(ticker), ''))
            if target is not None:
                if target.get('kind') != 'etf':
                    target['kind'] = 'etf'
                    converted_etf += 1
                extra = set(simplify_us_title(name)) | set(US_ALIAS_SEEDS.get(ticker, []))
                merged = set(str(a) for a in target.get('aliases') or []) | extra
                merged.discard(str(target.get('name')))
                target['aliases'] = sorted(a for a in merged if a)
                continue
            previous_entry = previous.get(ticker)
            aliases = set(simplify_us_title(name)) | set(US_ALIAS_SEEDS.get(ticker, [])) | set(ko_aliases.get(ticker, []))
            if previous_entry:
                aliases.update(str(a).strip() for a in [previous_entry.get('name'), *(previous_entry.get('aliases') or [])] if a and str(a).strip())
            aliases.discard(name)
            entry = {
                'name': name,
                'ticker': ticker,
                'market': 'US',
                'marketTone': 'nasdaq',
                'kind': 'etf',
                'locale': 'US',
                'aliases': sorted(alias for alias in aliases if alias),
            }
            entries.append(entry)
            by_ticker[ticker] = entry
            added_etf += 1
            continue

        lower = name.lower()
        if 'common stock' not in lower:
            continue
        if any(token in lower for token in ('warrant', 'right', 'preferred', 'depositary', 'note', 'unit', '%')):
            continue
        if ticker in by_ticker or normalize_ticker(ticker) in normalized_sec:
            continue
        clean_name = re.sub(r'\s*[-–]\s*(Common Stock|Class [A-Z].*)$', '', name, flags=re.I).strip() or name
        aliases = set(simplify_us_title(clean_name))
        aliases.discard(clean_name)
        entry = {
            'name': clean_name,
            'ticker': ticker,
            'market': 'US',
            'marketTone': 'nasdaq',
            'kind': 'stock',
            'locale': 'US',
            'aliases': sorted(alias for alias in aliases if alias),
        }
        entries.append(entry)
        by_ticker[ticker] = entry
        added_common += 1

    # 상장폐지·티커 소멸 종목도 이력으로 보존(예전 스크린샷 해석). 현재 상장 티커가 우선.
    live_normalized = {normalize_ticker(ticker) for ticker in by_ticker}
    historical_added = 0
    for old_ticker, old_entry in previous.items():
        if normalize_ticker(old_ticker) in live_normalized:
            continue
        entries.append({
            'name': str(old_entry.get('name') or ''),
            'ticker': old_ticker,
            'market': 'US',
            'marketTone': 'nasdaq',
            'kind': str(old_entry.get('kind') or 'stock'),
            'locale': 'US',
            'aliases': sorted(str(a) for a in (old_entry.get('aliases') or []) if a and str(a) != old_entry.get('name')),
        })
        historical_added += 1

    print(f'[us] sec={len(data)} etf_added={added_etf} etf_converted_from_stock={converted_etf} common_added={added_common} historical_kept={historical_added}')
    return entries


def dedupe_entries(entries: list[dict[str, object]]) -> list[dict[str, object]]:
    merged: dict[str, dict[str, object]] = {}
    order: list[str] = []
    for entry in entries:
        code = str(entry.get('code') or '').strip().upper()
        ticker = str(entry.get('ticker') or '').strip().upper()
        locale = str(entry.get('locale') or '')
        key = f'{locale}:{code or ticker or entry["name"]}'
        if key in merged:
            existing = merged[key]
            for field in ('aliases',):
                values = set(str(v) for v in (existing.get(field) or []))
                values.update(str(v) for v in (entry.get(field) or []))
                values.discard(str(existing.get('name')))
                existing[field] = sorted(v for v in values if v)
            continue
        entry = dict(entry)
        entry['aliases'] = sorted(a for a in set(str(v) for v in entry.get('aliases') or []) if a and a != entry.get('name'))
        merged[key] = entry
        order.append(key)
    return [merged[key] for key in order]


def write_kr_stock_map(kr_entries: list[dict[str, object]]) -> dict[str, str]:
    """instrument-core 의 이름→코드 맵. 기존 키(과거 상호 포함)는 보존하고 현재 KIND 상호를 추가한다."""
    existing: dict[str, str] = {}
    if KR_STOCK_JSON_PATH.exists():
        try:
            existing = json.loads(KR_STOCK_JSON_PATH.read_text(encoding='utf-8'))
        except Exception:  # noqa: BLE001
            existing = {}
    name_to_code: dict[str, str] = dict(existing)
    for entry in kr_entries:
        name_to_code[str(entry['name'])] = str(entry['code'])
    name_to_code = dict(sorted(name_to_code.items()))
    KR_STOCK_JSON_PATH.parent.mkdir(parents=True, exist_ok=True)
    KR_STOCK_JSON_PATH.write_text(json.dumps(name_to_code, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    KR_STOCK_TXT_PATH.write_text(''.join(f'{name} : {code}\n' for name, code in name_to_code.items()), encoding='utf-8')
    return name_to_code


def update_manifest() -> None:
    if not MANIFEST_PATH.exists():
        return
    manifest = json.loads(MANIFEST_PATH.read_text(encoding='utf-8'))
    files = manifest.setdefault('files', {})
    base = ROOT / 'packages/instrument-core'
    for file_path in sorted((base / 'data').glob('**/*')):
        if not file_path.is_file():
            continue
        files[file_path.relative_to(base).as_posix()] = file_path.stat().st_size
    MANIFEST_PATH.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')


def main() -> None:
    dry_run = '--dry-run' in sys.argv
    existing_universe: list[dict[str, object]] = []
    if OUTPUT_PATH.exists():
        existing_universe = json.loads(OUTPUT_PATH.read_text(encoding='utf-8'))

    kr_entries = build_kr_entries(existing_universe)
    kr_entries = dedupe_entries([*kr_entries, *KR_MANUAL_ENTRIES])
    kr_etf_entries = build_kr_exchange_product_entries('ETF', '5', existing_universe)
    kr_etn_entries = build_kr_exchange_product_entries('ETN', '25', existing_universe)
    us_entries = build_us_entries(existing_universe)
    universe = dedupe_entries([*kr_entries, *kr_etf_entries, *kr_etn_entries, *us_entries, *MANUAL_ENTRIES])

    old_kr_codes = {str(e['code']) for e in existing_universe if e.get('locale') == 'KR'}
    new_kr_codes = {str(e['code']) for e in universe if e.get('locale') == 'KR'}
    old_us = {str(e.get('ticker')) for e in existing_universe if e.get('locale') == 'US'}
    new_us = {str(e.get('ticker')) for e in universe if e.get('locale') == 'US'}
    summary = {
        'totalCount': len(universe),
        'krCount': sum(1 for e in universe if e.get('locale') == 'KR'),
        'krStockCount': len(kr_entries),
        'krEtfCount': len(kr_etf_entries),
        'krEtnCount': len(kr_etn_entries),
        'usCount': sum(1 for e in universe if e.get('locale') == 'US'),
        'usEtfCount': sum(1 for e in universe if e.get('locale') == 'US' and e.get('kind') == 'etf'),
        'krAdded': len(new_kr_codes - old_kr_codes),
        'krRemoved': len(old_kr_codes - new_kr_codes),
        'usAdded': len(new_us - old_us),
        'usRemoved': len(old_us - new_us),
        'aliasesTotal': sum(len(e.get('aliases') or []) for e in universe),
    }
    print(json.dumps(summary, ensure_ascii=False, indent=2))
    if dry_run:
        return

    OUTPUT_PATH.write_text(json.dumps(universe, ensure_ascii=False), encoding='utf-8')
    name_to_code = write_kr_stock_map(kr_entries)
    update_manifest()
    print(f'written {OUTPUT_PATH} ({OUTPUT_PATH.stat().st_size} bytes) | kr stock map entries: {len(name_to_code)}')


if __name__ == '__main__':
    main()
