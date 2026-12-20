/** 호실 수정 다이얼로그 한 학생의 선택. 외출은 출석했고 지금 밖에 나가 있는 상태다(#413). */
export type AttendanceChoice = "present" | "outing" | "absent";

type AttendanceSegmentedToggleProps = {
  value: AttendanceChoice;
  onChange: (value: AttendanceChoice) => void;
};

const OPTIONS: Array<{
  value: AttendanceChoice;
  label: string;
  active: string;
}> = [
  {
    value: "present",
    label: "출석",
    active: "bg-admin-accent-bg font-bold text-admin-accent-text",
  },
  {
    value: "outing",
    label: "외출",
    active: "bg-admin-outing-bg font-bold text-admin-outing-text",
  },
  {
    value: "absent",
    label: "미출석",
    active: "bg-admin-surface font-bold text-admin-ghost-text",
  },
];

/**
 * Figma 572:158 "출석 토글": 회색 트랙 위에서 선택된 쪽만 필(pill)로 강조한다.
 * #413: 기기 없이 나간 학생을 관리자가 직접 바꿀 수 있도록 가운데에 `외출`을 더했다. Figma에 없는 칸이라 같은 모양을 따랐다(DEC-118).
 */
export function AttendanceSegmentedToggle({
  value,
  onChange,
}: AttendanceSegmentedToggleProps) {
  return (
    <div className="flex items-start gap-0.5 rounded-full bg-admin-absence-bg p-0.5">
      {OPTIONS.map((option) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            onClick={() => onChange(option.value)}
            aria-pressed={selected}
            className={`flex h-[22px] w-11 items-center justify-center rounded-full text-[11px] md:h-6 md:w-[50px] md:text-xs xl:h-[26px] xl:w-[54px] ${
              selected
                ? option.active
                : "font-normal text-admin-textFaint transition-colors hover:text-admin-textSecondary"
            }`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
