const OPERATING_DAY_START_HOUR = 8;

const MONTH_DAY = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul",
  month: "2-digit",
  day: "2-digit",
});

/**
 * 운영일은 Asia/Seoul 08:00부터 다음 날 07:59:59까지다(DEC-006). 08:00 전이면 아직 전날 운영일이다.
 * 서버와 브라우저의 시간대가 달라도 같은 값이 나오도록 시간대를 직접 정한다.
 * 예: 2026-10-02 07:59 KST → `10/01`, 08:00 KST → `10/02`.
 */
export function operatingDayLabel(now: Date): string {
  const shifted = new Date(
    now.getTime() - OPERATING_DAY_START_HOUR * 60 * 60 * 1000,
  );
  const parts = MONTH_DAY.formatToParts(shifted);
  const month = parts.find((part) => part.type === "month")?.value ?? "";
  const day = parts.find((part) => part.type === "day")?.value ?? "";
  return `${month}/${day}`;
}

const YEAR_MONTH_DAY = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Seoul",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** 운영일을 `YYYY-MM-DD`로 돌려준다(달력과 날짜별 기록 조회의 키). 기준은 `operatingDayLabel`과 같다. */
export function operatingDayKey(now: Date): string {
  const shifted = new Date(
    now.getTime() - OPERATING_DAY_START_HOUR * 60 * 60 * 1000,
  );
  return YEAR_MONTH_DAY.format(shifted);
}

let serverOffset = 0;

/** 서버 응답의 `Date` 헤더로 기기 시계와의 차이를 기억한다. 헤더를 읽을 수 없으면 이전 값을 둔다. */
export function syncServerClock(dateHeader: string | null): void {
  const serverTime = Date.parse(dateHeader ?? "");
  if (!Number.isNaN(serverTime)) serverOffset = serverTime - Date.now();
}

/**
 * 서버 기준의 지금. 기기 시계가 빨라 전날 명단에 새 운영일이 붙지 않게 한다(REQ-ATT-007).
 * 헤더는 초 아래를 버린 값이라 실제 서버보다 앞서지 않는다.
 */
export function serverNow(): Date {
  return new Date(Date.now() + serverOffset);
}
