import { DIRECTION_LABEL, type Direction } from "@/lib/admin/direction";

const DIRECTIONS: Direction[] = ["entry", "exit"];

type DirectionTabsProps = {
  selected: Direction;
  onSelect: (direction: Direction) => void;
  className?: string;
};

/**
 * #413: QR·얼굴 화면 상단의 `들어옴 / 나감` 전환. 층 탭(FloorTabs)과 같은 회색 트랙 세그먼트 모양이다.
 * Figma에 없는 요소라 기존 층 탭 모양을 따랐다(DEC-118). 나감은 외출 체크라 선택 색을 출석(연두)과 다르게 둔다.
 */
export function DirectionTabs({
  selected,
  onSelect,
  className,
}: DirectionTabsProps) {
  return (
    <div
      role="group"
      aria-label="출입 방향"
      className={`flex items-start gap-1 rounded-[11px] bg-[#e6e6e8] p-1 dark:bg-admin-divider md:gap-1.5 md:rounded-[14px] md:p-[5px] xl:gap-2 xl:rounded-[16px] xl:p-1.5 ${className ?? ""}`}
    >
      {DIRECTIONS.map((direction) => {
        const active = direction === selected;
        const activeColor =
          direction === "exit"
            ? "bg-admin-outing-bg text-admin-outing-text md:border-admin-outing-border"
            : "bg-admin-attendance-bg text-admin-attendance-text md:border-admin-attendance-border";
        return (
          <button
            key={direction}
            type="button"
            aria-pressed={active}
            onClick={() => onSelect(direction)}
            className={`whitespace-nowrap rounded-lg px-3 py-[7px] text-xs leading-[14px] md:rounded-[10px] md:border md:px-[15px] md:py-2 md:text-sm md:font-medium md:leading-[17px] xl:rounded-control xl:border-0 xl:px-[22px] xl:py-2.5 ${
              active
                ? `${activeColor} font-bold xl:font-bold`
                : "bg-admin-surface font-normal text-admin-ghost-text transition hover:brightness-95 md:border-transparent xl:font-normal xl:text-admin-ghost-text"
            }`}
          >
            {DIRECTION_LABEL[direction]}
          </button>
        );
      })}
    </div>
  );
}
