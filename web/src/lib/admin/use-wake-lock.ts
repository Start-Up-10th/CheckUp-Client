"use client";

import { useEffect } from "react";

/**
 * 출입구에 켜 두는 화면이 자동 잠금으로 꺼지지 않게 한다(#439). 화면을 떠나면 푼다.
 * 브라우저는 화면이 가려지면 잠금을 스스로 풀므로 돌아올 때 다시 요청한다.
 */
export function useWakeLock() {
  useEffect(() => {
    if (!("wakeLock" in navigator)) return;

    let cancelled = false;
    let sentinel: WakeLockSentinel | null = null;

    async function acquire() {
      if (document.visibilityState !== "visible") return;
      try {
        const next = await navigator.wakeLock.request("screen");
        if (cancelled) await next.release();
        else {
          // 요청이 겹쳐 둘 다 성공하면 앞의 잠금이 화면을 떠난 뒤에도 남는다.
          sentinel?.release();
          sentinel = next;
        }
      } catch (err) {
        // 절전 모드 등으로 브라우저가 거절하면 지원하지 않는 환경처럼 둔다. 돌아올 때 다시 요청한다.
        if (!(err instanceof DOMException && err.name === "NotAllowedError")) {
          throw err;
        }
      }
    }

    acquire();
    document.addEventListener("visibilitychange", acquire);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", acquire);
      sentinel?.release();
    };
  }, []);
}
