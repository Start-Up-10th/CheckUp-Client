type AttendanceStatCardsProps = {
  /** 층을 바꾸는 동안이나 조회에 실패해 보여 줄 현황이 없으면 `–`를 넘긴다. */
  present: number | string;
  absent: number | string;
  /** 출석 인원 중 지금 외출 중인 인원(#413). 0이거나 `–`가 아니면 출석 카드에 `외출 N명`을 더한다. */
  outing?: number | string;
};

/**
 * REQ-UI-001: 출석/미출석 2개 카드만 표시한다. 총원 통계 카드는 추가하지 않는다.
 *
 * Figma 실제 디자인 토큰 대조(2026-10):
 * - 핸드폰(280:26): 세로 스택 · p-3(테두리 1px 포함이라 padding은 11) · rounded-[12px] · 라벨 회색 10px · 출석 숫자 진한 올리브 18px · 미출석 숫자 검정 18px · 미출석 테두리 없음.
 * - 패드(52:53): 가로(items-baseline justify-between) · px-4 py-[14px] · rounded-[14px] · 라벨 12px · 숫자 22px. 출석은 라임 배경·초록 테두리(#dcefad)·라벨 올리브(#6b8f22)·숫자 진한 올리브, 미출석은 흰 배경·테두리 없음·라벨 회색(#8e8e93)·숫자 검정(#1c1c1e). 카드 간격 29px.
 * - 데스크톱(16:445): 세로 스택 · px-[18px] py-[16px](테두리 1px 포함이라 padding은 17·15) · rounded-2xl(16) · 라벨 회색 12px · 숫자 검정 24px · 미출석 테두리 없음.
 *
 * xl(≥1280)에서는 md 값(pad Figma)에서 xl 값(관리자-컴퓨터 Figma)으로 clamp로 부드럽게 보간.
 * 관리자는 데스크톱이 메인이라 과한 스케일 대신 md→xl 사이만 부드럽게 잇는다.
 */
export function AttendanceStatCards({
  present,
  absent,
  outing = 0,
}: AttendanceStatCardsProps) {
  const showOuting = typeof outing === "number" && outing > 0;
  return (
    <div className="flex w-full items-start gap-2 md:gap-[29px] xl:gap-[14px]">
      <div className="flex flex-1 flex-col gap-1 rounded-xl border border-admin-attendance-border bg-admin-attendance-bg p-[11px] md:flex-row md:items-baseline md:justify-between md:rounded-[14px] md:px-[15px] md:py-[13px] xl:flex-col xl:items-start xl:justify-normal xl:rounded-[clamp(14px,calc(14px+(100vw-1280px)/320),16px)] xl:px-[clamp(15px,calc(15px+(100vw-1280px)/320),17px)] xl:py-[clamp(13px,calc(13px+(100vw-1280px)/320),15px)]">
        <p className="text-[10px] leading-[12px] text-admin-textMuted md:text-xs md:leading-[14px] md:text-admin-attendance-textMuted xl:text-admin-textMuted">
          출석
        </p>
        <p className="text-lg font-bold leading-[22px] text-admin-attendance-text md:text-[22px] md:leading-[26px] xl:text-[clamp(22px,calc(22px+(100vw-1280px)/320),24px)] xl:leading-[29px] xl:text-admin-text">
          {present}
          {showOuting && (
            // 출석 숫자 옆에 작게 붙여 카드 수(출석·미출석 2개, REQ-UI-001)는 그대로 둔다.
            <span className="ml-1.5 whitespace-nowrap text-xs font-bold text-admin-outing-text md:text-[13px] xl:text-sm">
              외출 {outing}명
            </span>
          )}
        </p>
      </div>
      <div className="flex flex-1 flex-col gap-1 rounded-xl border border-transparent bg-admin-surface p-[11px] md:flex-row md:items-baseline md:justify-between md:rounded-[14px] md:px-[15px] md:py-[13px] xl:flex-col xl:items-start xl:justify-normal xl:rounded-[clamp(14px,calc(14px+(100vw-1280px)/320),16px)] xl:px-[clamp(15px,calc(15px+(100vw-1280px)/320),17px)] xl:py-[clamp(13px,calc(13px+(100vw-1280px)/320),15px)]">
        <p className="text-[10px] leading-[12px] text-admin-textMuted md:text-xs md:leading-[14px] xl:text-admin-textMuted">
          미출석
        </p>
        <p className="text-lg font-bold leading-[22px] text-admin-text md:text-[22px] md:leading-[26px] xl:text-[clamp(22px,calc(22px+(100vw-1280px)/320),24px)] xl:leading-[29px] xl:text-admin-text">
          {absent}
        </p>
      </div>
    </div>
  );
}
