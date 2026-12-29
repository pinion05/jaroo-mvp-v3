#!/usr/bin/env python3
"""주간 브리핑용 연구 차트 렌더러 — version-metrics.json + 분석 산출물에서 수치를 읽어 6패널 대시보드 생성."""
import json, matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib import font_manager as fm
from pathlib import Path
HERE = Path(__file__).resolve().parent
names = sorted({f.name for f in fm.fontManager.ttflist if "CJK" in f.name})
ko = next((n for n in names if "KR" in n), names[0]) if names else "sans-serif"
plt.rcParams.update({"font.family": ko, "axes.unicode_minus": False, "font.size": 10, "text.parse_math": False})
rows = {r["v"]: r for r in json.load(open(HERE / "version-metrics.json"))}
BLUE, ORANGE, GREEN, RED, GREY, PURPLE = "#3182f6", "#f59e0b", "#16a34a", "#e5484d", "#9aa3af", "#8b5cf6"
# 3인 판사 쌍비교 평균 (docs/prompt-eval/analysis/paired-{1,2,3}.json에서 집계)
CRIT = ["근거성", "구체성", "노이즈 처리", "유용성", "키워드", "강세/약세"]
V5M = [2.89, 3.56, 1.39, 2.45, 2.28, 2.83]
V6M = [2.95, 3.75, 3.42, 2.92, 3.05, 2.97]
V5_OVERALL, V6_OVERALL = 2.5647, 3.1758
REF = [4.42, 4.63, 4.52, 4.38, 4.09, 4.46]
SMALL = [3.75, 4.31, 3.08, 3.81, 3.08, 3.79]
def panel(ax, kind):
    ax.set_facecolor("white")
    if kind == 1:
        labels = {"v5": "v5 (이전 최선)", "v6d": "v6d (최고 품질)", "v8": "v8 (최종)", "v7": "v7 (압축 붕괴)", "v4": "v4 (예시 반향)", "v1": "v1 (원본)"}
        for v, r in rows.items():
            hl = v in labels
            ax.scatter(r["tok"], r["judge"], s=140 if hl else 55, color=(BLUE if v == "v8" else GREEN if v == "v6d" else RED if v == "v7" else ORANGE if hl else GREY), zorder=3, edgecolor="white", linewidth=1.5)
            ax.annotate(labels.get(v, v), (r["tok"], r["judge"]), textcoords="offset points", xytext=(6, -13) if hl else (5, 4), fontsize=9 if hl else 7.5, fontweight="bold" if hl else "normal")
        ax.axvline(1100, ls="--", color=RED, lw=1); ax.text(1115, 2.42, "압축 하한선 ≈1,100 tok\n(975에서 기작 붕괴)", color=RED, fontsize=8.5, va="bottom")
        ax.set_xlabel("프롬프트 길이 (o200k 토큰)"); ax.set_ylabel("품질 점수 (gemini 판사, 1~5)"); ax.set_title("① 품질 vs 길이 — 길이는 '기작'에서 나온다 (비용 영향 월 +$0.05)", loc="left", fontweight="bold")
        ax.set_xlim(0, 1850); ax.set_ylim(2.2, 3.0); ax.grid(alpha=.25)
    elif kind == 2:
        vs = ["v5", "v6d", "v7", "v7b", "v8", "v9"]; x = range(len(vs)); w = .2
        m = {"noise_ratio (낮을수록 좋음)": ("noise", GREY), "key_event 채움": ("ke_fill", BLUE), "키워드 정확히 3개": ("kw3", GREEN), "인용구 커버리지": ("quote", ORANGE)}
        for i, (lab, (k, c)) in enumerate(m.items()):
            ax.bar([xi + (i - 1.5) * w for xi in x], [rows[v][k] if rows[v][k] is not None else 0 for v in vs], w, label=lab, color=c)
        ax.axhline(0.06, ls=":", color="#444"); ax.text(-0.45, 0.09, "노이즈 실제값 ≈0.06", fontsize=8, color="#444")
        ax.set_xticks(list(x)); ax.set_xticklabels(vs); ax.set_ylim(0, 1.25); ax.set_yticks([0, .25, .5, .75, 1.0])
        ax.legend(fontsize=8, loc="upper center", ncol=4, frameon=False, bbox_to_anchor=(0.5, 1.0))
        ax.set_title("② 버전별 핵심 기계 지표 — v8이 균형 (노이즈 0.12 · KE 93% · 키워드 93%)", loc="left", fontweight="bold", pad=22); ax.grid(axis="y", alpha=.25)
    elif kind == 3:
        x = range(6)
        ax.bar([i - .2 for i in x], V5M, .4, label="v5 (이전)", color=GREY); ax.bar([i + .2 for i in x], V6M, .4, label="v6d (3인 평균)", color=BLUE)
        for i, (a, b) in enumerate(zip(V5M, V6M)): ax.text(i + .2, b + .05, f"+{b-a:.2f}", ha="center", fontsize=8, color=GREEN, fontweight="bold")
        ax.set_xticks(list(x)); ax.set_xticklabels(CRIT); ax.set_ylim(0, 4.3); ax.legend(fontsize=8.5, loc="upper left", ncol=2, frameon=False)
        ax.set_title(f"③ 독립 판사 3인 쌍비교 — 종합 {V5_OVERALL:.2f} → {V6_OVERALL:.2f} (+{V6_OVERALL-V5_OVERALL:.2f}, 33승 3패)\n(판사별 +0.61 / +0.72 / +0.50)", loc="left", fontweight="bold"); ax.grid(axis="y", alpha=.25)
    elif kind == 4:
        x = range(6)
        ax.bar([i - .2 for i in x], REF, .4, label="강한 모델 참조 (santa)", color=PURPLE); ax.bar([i + .2 for i in x], SMALL, .4, label="소형 모델 (v6d 계통)", color=BLUE)
        for i, (a, b) in enumerate(zip(REF, SMALL)): ax.text(i, max(a, b) + .08, f"−{a-b:.2f}", ha="center", fontsize=8, color=RED)
        ax.set_xticks(list(x)); ax.set_xticklabels(CRIT); ax.set_ylim(0, 5.3); ax.legend(fontsize=8.5, loc="lower left", frameon=False)
        ax.set_title("④ 상한선(동일 글 26종목) — 4.42 vs 3.63, 격차의 68~77%는 모델 크기\n(반어·인버스 방향·사건 확정은 프롬프트로 안 닫힘)", loc="left", fontweight="bold"); ax.grid(axis="y", alpha=.25)
    elif kind == 5:
        fields = ["감정 비율 (긍정 비율 편차)", "JSON 유효", "summary 문구 (토큰 유사도)", "키워드 (Jaccard)", "key_event (동일 여부)"]; vals = [0.96, 1.0, 0.28, 0.66, 0.5]; cols = [GREEN, GREEN, RED, ORANGE, ORANGE]
        ax.barh(fields, vals, color=cols); [ax.text(v + .01, i, f"{v:.0%}", va="center", fontsize=9) for i, v in enumerate(vals)]
        ax.set_xlim(0, 1.1); ax.invert_yaxis(); ax.set_title("⑤ 안정성 (v5, 6종목 × 3회, temp 0.2) — 개수는 안정, 문구·key_event는 흔들림\n→ tone·개수·분기는 코드 계산 권장", loc="left", fontweight="bold"); ax.grid(axis="x", alpha=.25)
    elif kind == 6:
        ax.axis("off")
        kpis = [("연구 총 소모", "≈ $0.35", "13버전 × 39종목 생성 + 판사 + santa 서브에이전트 20여 개"), ("라운드당", "≈ $0.025", "생성 0.003 + 판사(gemini-flash-lite) 0.013 + 안정성·적대적"),
                ("운영 1일", "≈ $0.003", "31종목 × 100건 요약 (solar-mini, 입력 7.4만 tok)"), ("운영 1개월", "≈ $0.09", "매일 아침 브리핑 포함"), ("OpenRouter 잔액", "≈ $1.80", "/ $111 (다른 용도 사용 중)")]
        for i, (k, v, d) in enumerate(kpis):
            y = 0.93 - i * 0.19; ax.text(0.02, y, k, fontsize=10, color="#6b7684", transform=ax.transAxes); ax.text(0.02, y - 0.075, v, fontsize=20, fontweight="bold", color=BLUE if i < 4 else ORANGE, transform=ax.transAxes)
            ax.text(0.36, y - 0.06, d, fontsize=8.3, color="#6b7684", transform=ax.transAxes)
        ax.set_title("⑥ 비용 — 가격은 제약이 아님, 결정 변수는 품질·지연·준수율", loc="left", fontweight="bold")
def main():
    fig, axs = plt.subplots(2, 3, figsize=(19, 11.5), dpi=110); fig.patch.set_facecolor("#f6f7f9")
    fig.suptitle("tossjongto 감정 요약 프롬프트 튜닝 — 10회 반복 연구 (2026-12-24)  ·  대상 모델 upstage/solar-mini-4-5 · 평가 종목 39~42개 × 최신 글 100건", fontsize=16, fontweight="bold", y=0.985)
    for ax, k in zip(axs.flat, range(1, 7)): panel(ax, k)
    fig.tight_layout(rect=(0, 0, 1, 0.965)); fig.savefig(HERE / "charts" / "research-prompt-tuning-2026-12-24.png", facecolor=fig.get_facecolor()); plt.close(fig)
    for k in range(1, 7):
        f, a = plt.subplots(figsize=(8.5, 5.5), dpi=120); f.patch.set_facecolor("white"); panel(a, k); f.tight_layout(); f.savefig(HERE / "charts" / f"research-panel-{k}.png", facecolor="white"); plt.close(f)
    print("rendered 6-panel dashboard + panels:", HERE / "charts")
if __name__ == "__main__": main()
