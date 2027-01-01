"use client";

import { LogoutFailedMessage } from "@/components/LogoutFailedMessage";
import { useLogout } from "@/lib/student/use-logout";
import { StudentConfirmDialog } from "./StudentConfirmDialog";

/**
 * 학생 로그아웃 확인 창(#356, DEC-105). 잘못 누르면 DataGSM 로그인을 다시 해야 해서 한 번 묻는다.
 * `로그아웃`만 서버 세션을 끊고(useLogout) 로그인 화면으로 가며, `취소`는 창만 닫는다.
 * 실패하면 창에 머물러 다시 누를 수 있다.
 */
export function LogoutConfirmDialog({ onCancel }: { onCancel: () => void }) {
  const { logout, pending, failed } = useLogout();

  return (
    <StudentConfirmDialog
      title="로그아웃할까요?"
      description="다시 들어오려면 DataGSM으로 로그인해야 해요."
      confirmLabel="로그아웃"
      tone="danger"
      onCancel={onCancel}
      onConfirm={logout}
      pending={pending}
      error={failed && <LogoutFailedMessage />}
    />
  );
}
