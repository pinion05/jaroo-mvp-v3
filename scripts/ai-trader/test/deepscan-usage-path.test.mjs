import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// run-turn-live.mjs 는 최상위 await 로 바로 실행되는 스크립트다. 최상위 흐름이 어떤 const 를
// "선언 줄보다 먼저" 읽으면 TDZ ReferenceError 로 턴 전체가 죽는다(2026-12-24 돋보기·뚝심이:
// appendDeepscanUsage → DEEPSCAN_USAGE_PATH). readDeepscanUsage 안의 try/catch 가 이를 삼켜
// "월 상한 0/8"처럼 보이게까지 했다. 선언이 모든 사용보다 앞에 있는지 소스 순서로 고정한다.
const src = readFileSync(new URL("../run-turn-live.mjs", import.meta.url), "utf8");

test("DEEPSCAN_USAGE_PATH 선언은 첫 사용보다 앞에 온다 (TDZ 방지)", () => {
  const decl = src.indexOf("const DEEPSCAN_USAGE_PATH =");
  assert.ok(decl > 0, "선언문이 있어야 한다");
  assert.equal(src.slice(0, decl).includes("DEEPSCAN_USAGE_PATH"), false, "선언 전에 사용하면 안 된다");
  const readFn = src.indexOf("async function readDeepscanUsage()");
  assert.ok(readFn > decl, "readDeepscanUsage 는 선언 뒤에 정의돼 있어도 호출 시점엔 초기화돼 있어야 한다(선언이 파일 상단 상수 블록)");
});
