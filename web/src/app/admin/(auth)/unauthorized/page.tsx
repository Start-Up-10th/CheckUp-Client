"use client";

import Image from "next/image";
import { LogoutFailedMessage } from "@/components/LogoutFailedMessage";
import { useAdminLogout } from "@/lib/admin/use-admin-logout";

// REQ-AUTH-001·003: 관리자 권한 없는 계정 로그인 시 예외 화면. 문구는 명세(REQ-UI-006 표)와 같다.
export default function AdminUnauthorizedPage() {
  const { logout, pending, failed } = useAdminLogout();

  return (
    <div className="absolute left-1/2 top-1/2 w-[300px] -translate-x-1/2 -translate-y-1/2 text-center">
      <Image
        src="/icons/login/checkup-logo.png"
        alt="CHECKUP"
        width={201}
        height={53}
        className="mx-auto mb-8 h-[45px] w-auto md:h-[53px]"
        priority
      />
      <p className="mb-1 text-[17px] font-bold text-[#1c1c1e] dark:text-admin-text">
        관리자 권한이 없는 계정입니다.
      </p>
      <p className="mb-8 text-[14px] text-[#8e8e93] dark:text-admin-textMuted">
        관리자 계정으로 다시 로그인해 주세요.
      </p>
      <button
        type="button"
        onClick={logout}
        disabled={pending}
        className="disabled:opacity-60 w-full rounded-[6px] border border-[#e2e8f0] bg-[#f8fafc] transition-colors hover:bg-[#f1f5f9] dark:border-admin-border dark:bg-admin-surface dark:text-admin-text dark:hover:bg-admin-rowSurface py-3 text-[14px] font-medium text-[#0f172a]"
      >
        로그인 페이지로 돌아가기
      </button>
      {failed && <LogoutFailedMessage />}
    </div>
  );
}
