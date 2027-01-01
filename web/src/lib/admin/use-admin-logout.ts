"use client";

import { useLogoutTo } from "@/lib/auth/use-logout-to";

/** REQ-AUTH-005: 관리자 로그아웃. 확인 창 없이 버튼을 누르면 바로 부른다. */
export function useAdminLogout() {
  return useLogoutTo("/admin/login");
}
