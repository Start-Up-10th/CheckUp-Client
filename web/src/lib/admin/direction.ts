/**
 * #413: 관리자 QR·얼굴 화면의 방향. 들어옴은 출석·복귀, 나감은 이미 출석한 학생을 외출 중으로 바꾼다.
 * 얼굴 인식은 1초에 여러 번 계속 인식하므로 같은 화면으로 들어옴과 나감을 번갈아 판정하지 않는다. 나가는 문 쪽 기기는
 * `나감`으로 켜 둔다(사용자 결정 2026-12-21).
 */
export type Direction = "entry" | "exit";

export type ApiDirection = "ENTRY" | "EXIT";

export const DIRECTION_TO_API: Record<Direction, ApiDirection> = {
  entry: "ENTRY",
  exit: "EXIT",
};

export const DIRECTION_LABEL: Record<Direction, string> = {
  entry: "들어옴",
  exit: "나감",
};
