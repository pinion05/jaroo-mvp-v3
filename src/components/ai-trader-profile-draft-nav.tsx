'use client'

// 프로필 시안 공용 내비 — 시안 5개 탭 + 캐릭터 11인 칩. 어느 시안에서든 다른 시안·캐릭터로 한 번에 이동한다.
import Link from 'next/link'
import { DRAFT_SLUGS, PERSONA_BY_SLUG, PROFILE_DRAFTS, draftPath } from '@/lib/ai-trader/profile-draft-data'

export function ProfileDraftNav({ slug, draftId }: { slug: string; draftId: number }) {
  const me = PERSONA_BY_SLUG[slug]
  return (
    <div className="mb-4 space-y-2">
      <nav aria-label="프로필 시안" className="-mx-4 flex gap-1.5 overflow-x-auto px-4 pb-1 [scrollbar-width:none]">
        {PROFILE_DRAFTS.map((d) => (
          <Link
            key={d.id}
            href={draftPath(d.id, slug)}
            aria-current={d.id === draftId ? 'page' : undefined}
            className={`shrink-0 rounded-full border px-3 py-1.5 text-[12px] font-semibold transition-colors ${
              d.id === draftId ? 'border-[#185FA5] bg-[#185FA5] text-white' : 'border-[#D5D8DD] bg-white text-[#5A6473]'
            }`}
          >
            {d.id} {d.name}
          </Link>
        ))}
      </nav>
      <nav aria-label="캐릭터" className="-mx-4 flex gap-1.5 overflow-x-auto px-4 [scrollbar-width:none]">
        {DRAFT_SLUGS.map((s) => (
          <Link
            key={s}
            href={draftPath(draftId, s)}
            aria-current={s === slug ? 'true' : undefined}
            className={`flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-[12px] font-semibold ${
              s === slug ? 'border-[#0F1419] bg-[#0F1419] text-white' : 'border-[#E8EAEE] bg-[#F7F9FC] text-[#5A6473]'
            }`}
          >
            <span aria-hidden>{PERSONA_BY_SLUG[s]?.emoji}</span>
            {PERSONA_BY_SLUG[s]?.name ?? s}
          </Link>
        ))}
      </nav>
      {me ? (
        <p className="pt-1 text-[12px] leading-5 text-[#6E7D91]">
          샘플 데이터 · {me.name}({me.type}) ·{' '}
          <Link href="/ai-trader/profile-drafts" className="underline underline-offset-2">
            시안 모아 보기
          </Link>
        </p>
      ) : null}
    </div>
  )
}
