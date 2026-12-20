// 빈 배열·빈 데이터 자리 — 짧은 빈 상태 문구 카드
export function EmptyCard({ text }: { text: string }) {
  return (
    <div className="flex min-h-[96px] items-center justify-center rounded-[16px] border border-dashed border-[#D5D8DD] bg-[#F7F9FC] px-4 py-6">
      <p className="text-center text-[13px] leading-5 text-[#6E7D91]">{text}</p>
    </div>
  )
}
