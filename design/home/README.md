# Jaroo 홈 시안

## 시안 목록

| 파일 | 방향 | 화면 |
|---|---|---|
| `jaroo_holding_trader_badge.html` | AI 트레이더 보유 종목 표시 | 홈 보유 종목 목록의 카드에 강조 테두리 + 배지 (시안 A~D) |

`jaroo_holding_trader_badge.html`은 한 파일에 네 시안을 나란히 담는다. 상단 스와치에서 강조색을 골라 비교할 수 있다.

## 배경

- 브랜치 `feat/holdings-ai-trader-badge`.
- 합의된 범위: 홈 보유 종목 목록. 수량이 0보다 큰 트레이더 포지션만. 원장 원격 스냅샷을 재사용. 로그인 사용자의 실제 보유 종목에만.
- 강조색은 미정이다. 시안의 색은 임시값이다.

## 시안 요약

| 시안 | 테두리 | 배지 |
|---|---|---|
| A | 전체 2px | 좌상단, 윤곽형, 테두리 선에 걸침 |
| B | 왼쪽 4px | A와 같음 |
| C | 윗변 2px | 우상단, 채움형, 테두리 선에 걸침 |
| **D (채택)** | 전체 강조 + 옅은 배경 | 카드 안쪽 우상단 모서리, 채움형 탭 |

## 구현 (시안 D)

- 홈 보유 종목 카드: `src/components/home/jaroo-home-screen.tsx`의 `StockCard`. 로그인 사용자의 보유 종목 중 트레이더가 보유 중인(수량 > 0) 종목에만 붙는다.
  - 처음에는 배지를 테두리 선 위에 걸쳤으나 보유 카드의 높이가 3px 커져 리스트가 들쭉날쭉해졌다. 2026-12-08 검토 결과를 받아 배지를 카드 안쪽 우상단으로 옮기고, 테두리는 `box-shadow`로 그려 높이를 맞췄다.
- 배지를 탭하면 `/ai-trader/ledger?trader=<slug>`로 가서 그 트레이더 섹션을 펼치고 스크롤한다. 종목별 현황 머리에는 "AI 트레이더 전체 보기" 링크가 있다.
- 글자 세로 중앙은 픽셀 단위로 맞췄다. 배지를 기기 픽셀 격자에 놓고 글자의 행별 커버리지를 재 결과, 같은 CSS여도 1배 배율에서는 글리프가 고해상도보다 1px 낮게 그려진다. 위 6px·아래 2px가 1.75~3배에서 중앙이고(±0.25px), 1배에서만 위 패딩을 5px로 줄였다.
- 데이터는 `/api/ai-trader/ledger?view=positions`(포지션만, 약 3KB)를 쓴다. 원장 전체 응답은 거래 일지까지 실려 120KB가 넘는다.
- 로직: `src/lib/ai-trader/trader-holdings.ts`. 색 토큰: `--jaroo-trader`, `--jaroo-trader-soft`(`src/app/globals.css`).

## 기준이 된 실제 값

카드의 크기·글자·손익 배지는 `src/components/home/jaroo-home-screen.module.css`의 `.stock`·`.stockRow`·`.stockBadge`·`.stockDetail` 값을 그대로 썼다.

- `.stock`은 넘치는 부분을 잘라내므로(`overflow: hidden`), 테두리 밖으로 나오는 배지는 카드가 아니라 바로 바깥의 래퍼 `div`에 얹어야 한다.
- 손익 배지가 빨강(수익)·파랑(손실)·주황(관찰)을 이미 쓰고 있어 강조색은 셋과 겹치지 않아야 한다.
