"use client";

import { usePathname, useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { logout } from "@/lib/auth/auth-api";

/**
 * REQ-AUTH-005: 서버 세션을 끊은 뒤에만 `loginPath`로 간다. 실패하면 세션이 남아 있으므로(공용 기기에서
 * 다음 사람이 들어갈 수 있다) 화면에 머물고 `failed`로 알린다. `replace`라 뒤로가기로 직전 화면에 돌아오지 않는다.
 */
export function useLogoutTo(loginPath: string) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  // `pending`이 화면에 반영되기 전의 연속 누름도 막는다.
  const inFlight = useRef(false);
  // 사이드바·하단 바는 화면을 옮겨도 남으므로 지난 실패 안내를 여기서 지운다.
  const pathname = usePathname();
  const [seenPath, setSeenPath] = useState(pathname);
  if (seenPath !== pathname) {
    setSeenPath(pathname);
    setFailed(false);
  }

  function run() {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setFailed(false);
    logout().then(
      () => router.replace(loginPath),
      () => {
        inFlight.current = false;
        setPending(false);
        setFailed(true);
      },
    );
  }

  return { logout: run, pending, failed, reset: () => setFailed(false) };
}
