'use client'

// 시안 갤러리 — 캐릭터를 고르면 5개 시안을 같은 캐릭터로 나란히(세로 스택) 본다.
import { useEffect, useState } from 'react'
import { DRAFT_SLUGS, PROFILE_DRAFTS, draftPath } from '@/lib/ai-trader/profile-draft-data'

export function ProfileDraftGallery() {
  const [slug, setSlug] = useState(DRAFT_SLUGS[0])
  // ?slug= 링크 지원 — 마운트 뒤 URL 을 읽어 맞춘다(하이드레이션 불일치 방지)
  useEffect(() => {
    const s = new URLSearchParams(window.location.search).get('slug')
    if (s && DRAFT_SLUGS.includes(s)) setSlug(s)
  }, [])
  return (
    <div className="space-y-5">
      <div>
        <p className="mb-2 text-[12px] font-bold tracking-wide text-[#6E7D91]">캐릭터</p>
        <div className="flex flex-wrap gap-1.5">
          {DRAFT_SLUGS.map((s) => (
            <a
              key={s}
              href={`?slug=${s}`}
              onClick={(e) => {
                e.preventDefault()
                setSlug(s)
                window.history.replaceState(null, '', `?slug=${s}`)
              }}
              className={`rounded-full border px-3 py-1.5 text-[13px] font-semibold transition-colors ${
                s === slug ? 'border-[#185FA5] bg-[#185FA5] text-white' : 'border-[#D5D8DD] bg-white text-[#0F1419]'
              }`}
            >
              {s.replace(/^p-/, '')}
            </a>
          ))}
        </div>
      </div>
      <p className="rounded-[12px] border border-[#E8EAEE] bg-[#F7F9FC] px-3 py-2.5 text-[12.5px] leading-5 text-[#5A6473]">
        샘플 데이터(목업 원장)입니다. 캐릭터 이름 대신 슬러그가 보이는 칩은 임시입니다.
      </p>
      {PROFILE_DRAFTS.map((d) => (
        <section key={d.id} className="overflow-hidden rounded-[16px] border border-[#E8EAEE] bg-white">
          <div className="flex items-start justify-between gap-3 px-4 py-3">
            <div className="min-w-0">
              <h2 className="text-[15px] font-bold text-[#0F1419]">
                시안 {d.id} · {d.name}
              </h2>
              <p className="mt-0.5 text-[12.5px] leading-5 text-[#6E7D91]">{d.concept}</p>
            </div>
            <a
              href={draftPath(d.id, slug)}
              className="shrink-0 rounded-full border border-[#D5D8DD] px-3 py-1.5 text-[12px] font-semibold text-[#0F1419]"
            >
              새로 열기
            </a>
          </div>
          <iframe
            title={`시안 ${d.id} ${d.name}`}
            src={draftPath(d.id, slug)}
            className="block h-[760px] w-full border-t border-[#E8EAEE]"
          />
        </section>
      ))}
    </div>
  )
}
