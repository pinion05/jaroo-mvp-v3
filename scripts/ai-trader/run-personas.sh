#!/bin/bash
# 인격 에이전트(11인) 일일 턴 — 맥미니 일일 스크립트의 레거시 소스 루프 뒤에 한 줄로 붙인다:
#   bash "$SVC_DIR/scripts/ai-trader/run-personas.sh" >>"$LOG_DIR/personas-$(date +%Y%m%d).log" 2>&1
# 오늘 이미 산출물이 있는 캐릭터는 건너뛴다. 한 캐릭터의 타임아웃·실패는 다음 캐릭터로 격리된다.
# 턴 출력 전체는 output/logs/turn-persona-<slug>-<시각>.log 에 남고, 여기서는 끝 12줄만 돌려준다.
# 환경: AITRADER_URL · PAPERTRADE_URL · DEEPSCAN_API · 소스 BASE_URL · LLM 키는 llm.mjs 이 .env.local 도 찾는다
set -uo pipefail
SVC_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$SVC_DIR" || exit 1
export TZ="${TZ:-Asia/Seoul}"
TIMEOUT="${TURN_TIMEOUT:-900}"
OUT_DIR="scripts/ai-trader/output"
LOG_DIR="$OUT_DIR/logs"
mkdir -p "$LOG_DIR" || { echo "❌ 로그 디렉터리 생성 실패: $LOG_DIR"; exit 1; }

command -v timeout >/dev/null 2>&1 || { echo "❌ timeout 명령 없음 — coreutils(gnubin) 필요"; exit 1; }
SLUGS="$(node scripts/ai-trader/personas.mjs --slugs 2>&1)" || { echo "❌ 인격 에이전트 목록 조회 실패: $SLUGS"; exit 1; }
[ -n "$SLUGS" ] || { echo "❌ 인격 에이전트 목록이 비어 있다(personas.mjs)"; exit 1; }

FAIL=()
for slug in $SLUGS; do
  if [ -n "$(find "$OUT_DIR" -maxdepth 1 -name "turn-live-$slug-*.json" -newermt "$(date +%F) 00:00:00" 2>/dev/null | head -1)" ]; then
    echo "✅ $slug: 오늘 이미 실행됨"; continue
  fi
  started=$(date +%s)
  log="$LOG_DIR/turn-persona-$slug-$(date +%Y%m%d-%H%M%S).log"
  timeout --signal=TERM --kill-after=60 "$TIMEOUT" node scripts/ai-trader/run-turn-live.mjs --character "$slug" "$@" >"$log" 2>&1
  rc=$?
  tail -n 12 "$log"
  if [ "$rc" -eq 0 ]; then
    echo "✅ $slug: 완료 ($(( $(date +%s) - started ))초)"
  else
    echo "❌ $slug: 실패(rc=$rc, $(( $(date +%s) - started ))초) — $log"; FAIL+=("$slug")
  fi
done
ls -1t "$LOG_DIR"/turn-persona-*.log 2>/dev/null | tail -n +91 | xargs -r rm -f
[ "${#FAIL[@]}" -eq 0 ] || { echo "실패: ${FAIL[*]}"; exit 1; }
