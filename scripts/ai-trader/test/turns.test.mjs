// 결정 검증 테스트 — 위반 결정만 reject 로 표시되고 정상 결정은 보존된다(#398 부분 거부).
// 실행 계층(run-turn-live.mjs)은 d.reject 가 있는 결정의 주문을 내지 않고 판단 로그에 남긴다.
//
// 실행: node --test scripts/ai-trader/test/turns.test.mjs   (test:ai-trader 에서 같은 명령으로 돈다)

import test from "node:test";
import assert from "node:assert/strict";
import { validateDecision, buildInterestDirective } from "../turns.mjs";

const turn = (decisions) => ({ parsed: { decisions } });
const SCAN = ["005930", "000660"];

test("위반 결정만 reject — 스캔 외 종목·amountKrw 누락·보유 아닌 매도", () => {
  const good = { code: "005930", action: "buy", amountKrw: 100000 };
  const outside = { code: "123456", action: "buy", amountKrw: 100000 };
  const noAmount = { code: "000660", action: "buy" };
  const unheld = { code: "000660", action: "sell", sellRatio: 1 };
  const hold = { code: "000660", action: "관망" };

  const v = validateDecision(turn([good, outside, noAmount, unheld, hold]), SCAN, []);

  assert.equal(v.ok, false);
  assert.deepEqual(v.problems, ["스캔 외 종목: 123456", "000660: buy인데 amountKrw 없음", "000660: 보유 아닌 종목 매도"]);
  assert.equal(good.reject, undefined);
  assert.equal(hold.reject, undefined);
  assert.equal(outside.reject, "스캔 외 종목: 123456");
  assert.equal(noAmount.reject, "000660: buy인데 amountKrw 없음");
  assert.equal(unheld.reject, "000660: 보유 아닌 종목 매도");
});

test("정상 결정(보유 매도·신규 매수)과 물타기는 거부되지 않는다", () => {
  const buy = { code: "005930", action: "buy", amountKrw: 50000 };
  const sell = { code: "000660", action: "sell", sellRatio: 0.5 };
  const again = { code: "000660", action: "buy", amountKrw: 10000 }; // 보유 종목 추가 매수 — 고지만

  const v = validateDecision(turn([buy, sell, again]), SCAN, [{ code: "000660" }]);

  assert.equal(v.ok, true);
  assert.equal(v.problems.length, 1);
  assert.match(v.problems[0], /물타기/);
  for (const d of [buy, sell, again]) assert.equal(d.reject, undefined);
});

test("위반이 겹치면 problems 는 전부, reject 는 첫 사유", () => {
  const d = { code: "000660", action: "sell", sellRatio: 1.5 }; // 보유 아닌 매도 + 범위 오류

  const v = validateDecision(turn([d]), SCAN, []);

  assert.equal(v.problems.length, 2);
  assert.equal(d.reject, "000660: 보유 아닌 종목 매도");
});

test("흥미 지시문 — 단일 소스는 기존 문구, 다중 소스는 소스키:번호 인용", () => {
  const one = buildInterestDirective("news");
  assert.match(one, /소스 블록의 기사 번호를 근거로 인용하라/);
  assert.match(one, /"근거": \[1\]/);
  assert.doesNotMatch(one, /## 소스 —/);

  const two = buildInterestDirective(["chart", "news"]);
  assert.match(two, /자료는 2개 소스다\(차트 패턴 후보\[chart\] · 뉴스 기사\[news\]\)/);
  assert.match(two, /소스 블록은 "## 소스 —" 헤더로 구분된다/);
  assert.match(two, /"근거": \["chart:1","news:2"\]/);
});
