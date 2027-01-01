"use client";

import { useLogoutTo } from "@/lib/auth/use-logout-to";

/** REQ-AUTH-005: 학생 로그아웃. 확인 창(`LogoutConfirmDialog`, DEC-105)에서 `로그아웃`을 누르면 부른다. */
export function useLogout() {
  return useLogoutTo("/login");
}
