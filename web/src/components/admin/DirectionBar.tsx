import { DirectionTabs } from "@/components/admin/DirectionTabs";
import type { Direction } from "@/lib/admin/direction";

const HINT: Record<Direction, string> = {
  entry: "외출했다 돌아온 학생도 여기서 찍어요",
  exit: "잠깐 나가는 학생이 찍어요",
};

type DirectionBarProps = {
  direction: Direction;
  onChange: (direction: Direction) => void;
};

/** #413: QR·얼굴 화면 제목 아래의 `입소 / 외출` 전환과 지금 방향이 하는 일 안내. */
export function DirectionBar({ direction, onChange }: DirectionBarProps) {
  return (
    <div className="flex w-full flex-wrap items-center gap-x-3 gap-y-1.5">
      <DirectionTabs selected={direction} onSelect={onChange} />
      <p
        aria-live="polite"
        className={`text-xs leading-4 md:text-[13px] ${direction === "exit" ? "text-admin-outing-text" : "text-admin-textMuted"}`}
      >
        {HINT[direction]}
      </p>
    </div>
  );
}
