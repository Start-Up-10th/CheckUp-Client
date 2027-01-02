import type { Direction } from "@/lib/admin/direction";
import type { RecentEntry } from "@/lib/admin/face-results";

const RESULT: Record<
  RecentEntry["kind"],
  { text: string; dot: string; pill: string }
> = {
  success: {
    text: "성공",
    dot: "bg-admin-attendance-text",
    pill: "border-admin-attendance-border bg-admin-attendance-bg text-admin-attendance-text",
  },
  returned: {
    text: "복귀",
    dot: "bg-admin-attendance-text",
    pill: "border-admin-attendance-border bg-admin-attendance-bg text-admin-attendance-text",
  },
  out: {
    text: "외출",
    dot: "bg-admin-outing-text",
    pill: "border-admin-outing-border bg-admin-outing-bg text-admin-outing-text",
  },
  notAttended: {
    text: "출석 전",
    dot: "bg-admin-textMuted",
    pill: "border-admin-absence-border bg-admin-absence-bg text-admin-textSecondary",
  },
  alreadyDone: {
    text: "이미 처리",
    dot: "bg-admin-textMuted",
    pill: "border-admin-absence-border bg-admin-absence-bg text-admin-textSecondary",
  },
};

/** 상태가 바뀌지 않은 학생에게 어디서 찍어야 하는지 알리는 둘째 줄(DEC-122). */
const GUIDE: Record<Direction, Partial<Record<RecentEntry["kind"], string>>> = {
  entry: {
    alreadyDone: "이미 입소했어요. 나가는 길이면 외출에서 찍어 주세요",
  },
  exit: {
    alreadyDone: "이미 외출 중이에요. 돌아온 길이면 입소에서 찍어 주세요",
    notAttended: "아직 입소 전이에요. 입소에서 찍어 주세요",
  },
};

/**
 * REQ-FACE-007: 최근 인식 목록(성공·이미 처리됨, DEC-110). 외출 카메라는 외출·출석 전, 입소 카메라는 복귀도 남긴다(#413). 최근 것이 위에 오고, 넘치면 안에서 스크롤한다(최대 30개, DEC-108).
 * 컴퓨터(xl)는 카메라 오른쪽, 패드·휴대폰은 카메라 아래에 둔다.
 */
export function RecentRecognitions({
  entries,
  direction,
}: {
  entries: RecentEntry[];
  direction: Direction;
}) {
  return (
    <section
      aria-label="최근 인식"
      className="flex h-[260px] w-full shrink-0 flex-col gap-3 rounded-[18px] bg-admin-surface p-4 md:h-[360px] md:p-5 xl:h-auto xl:w-[420px] xl:rounded-[20px] xl:p-6"
    >
      <h2 className="text-sm font-bold text-admin-text md:text-base">
        최근 인식
      </h2>
      <ul
        aria-live="polite"
        className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto [scrollbar-color:rgb(var(--admin-border))_transparent] [scrollbar-width:thin]"
      >
        {entries.map(({ id, kind, label, time }) => (
          <li
            key={id}
            className="flex min-h-[54px] shrink-0 items-center justify-between gap-2 rounded-xl border border-admin-divider bg-admin-ghost-bg px-4 py-2 text-sm"
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <span
                aria-hidden
                className={`size-2 shrink-0 rounded-full ${RESULT[kind].dot}`}
              />
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="truncate font-medium text-admin-text">
                  {label}
                </span>
                {GUIDE[direction][kind] && (
                  <span className="break-keep text-xs text-admin-textSecondary">
                    {GUIDE[direction][kind]}
                  </span>
                )}
              </span>
            </span>
            <span
              className={`shrink-0 rounded-full border px-2.5 py-1 text-xs font-medium ${RESULT[kind].pill}`}
            >
              {time} · {RESULT[kind].text}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
