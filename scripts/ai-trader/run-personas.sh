#!/bin/bash
# 인격 에이전트(11인) 일일 턴 — 맥미니 일일 스크립트의 레거시 소스 루프 뒤에 한 줄로 붙인다:
#   bash "$SVC_DIR/scripts/ai-trader/run-personas.sh" >>"$LOG_DIR/personas-$(date +%Y%m%d).log" 2>&1
# 오늘 이미 산출물이 있는 캐릭터는 건너뛴다. 한 캐릭터의 타임아웃·실패는 다음 캐릭터로 격리된다.
# 환경: AITRADER_URL · PAPERTRADE_URL · DEEPSCAN_API · 소스 BASE_URL · OPENROUTER_API_KEY(llm.mjs 이 .env.local 도 찾는다)
set -uo pipefail
SVC_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$SVC_DIR" || exit 1
export TZ="${TZ:-Asia/Seoul}"
TIMEOUT="${TURN_TIMEOUT:-900}"
FAIL=()
for slug in $(node scripts/ai-trader/personas.mjs --slugs); do
  if [ -n "$(find scripts/ai-trader/output -maxdepth 1 -name "turn-live-$slug-*.json" -newermt "$(date +%F) 00:00:00" 2>/dev/null | head -1)" ]; then
    echo "✅ $slug: 오늘 이미 실행됨"; continue
  fi
  started=$(date +%s)
  timeout --signal=TERM --kill-after=60 "$TIMEOUT" node scripts/ai-trader/run-turn-live.mjs --character "$slug" "$@" 2>&1 | tail -n 12
  rc=${PIPESTATUS[0]}
  if [ "$rc" -eq 0 ]; then
    echo "✅ $slug: 완료 ($(( $(date +%s) - started ))초)"
  else
    echo "❌ $slug: 실패(rc=$rc, $(( $(date +%s) - started ))초)"; FAIL+=("$slug")
  fi
done
[ "${#FAIL[@]}" -eq 0 ] || { echo "실패: ${FAIL[*]}"; exit 1; }
