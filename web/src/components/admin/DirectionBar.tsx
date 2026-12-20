import { DirectionTabs } from "@/components/admin/DirectionTabs";
import type { Direction } from "@/lib/admin/direction";

const HINT: Record<Direction, string> = {
  entry: "출석하고, 외출 중인 학생은 복귀로 바꿔요",
  exit: "출석한 학생을 외출 중으로 바꿔요. 나가는 문 쪽 기기에 켜 두세요",
};

type DirectionBarProps = {
  direction: Direction;
  onChange: (direction: Direction) => void;
};

/** #413: QR·얼굴 화면 제목 아래의 `들어옴 / 나감` 전환과 지금 방향이 하는 일 안내. */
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
