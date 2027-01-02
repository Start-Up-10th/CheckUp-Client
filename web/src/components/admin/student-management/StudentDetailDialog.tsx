"use client";

import { useId, useState, type ReactNode } from "react";
import { CountStepper } from "@/components/admin/student-management/CountStepper";
import { MAX_REASON_LENGTH } from "@/lib/admin/volunteer-api";
import { roomLabel } from "@/lib/admin/volunteer-roster";
import type { RosterStudent } from "@/lib/admin/volunteer-types";
import { useModalDialog } from "@/lib/admin/use-modal-dialog";

/** 다이얼로그가 저장할 때 넘기는 값. 연속 봉사 횟수는 `withConsecutive`일 때만 있다. */
export type StudentDialogValue = {
  count: number;
  reason: string;
  consecutiveCount?: number;
};

type StudentDetailDialogProps = {
  student: RosterStudent;
  onClose: () => void;
  onSave: (value: StudentDialogValue) => void;
  /** 열 때 스테퍼에 놓을 횟수. 없으면 학생의 현재 횟수다(미이행 처리는 현재 횟수 + 1로 연다, #334). */
  initialCount?: number;
  /** 열 때 사유 칸에 채울 문구. 없으면 비어 있다. */
  initialReason?: string;
  /** 연속 봉사 스테퍼를 보일지. 봉사자 명단(07)에서만 켠다(DEC-114). */
  withConsecutive?: boolean;
  /** 사유 아래·버튼 위에 둘 내용(07은 봉사 이력, DEC-116). */
  children?: ReactNode;
};

/**
 * 봉사 횟수 조정 다이얼로그(Figma 08 `학생 상세 다이얼로그`에서 옴). 학생 이름·`학번 · 호실`, 봉사 횟수 스테퍼, 사유
 * 입력, 닫기/저장이다. 봉사자 명단(07)의 학생 상세와 봉사자 관리(06)의 미이행·조정이 쓴다(DEC-116). 횟수는 저장해야만 반영되고 닫기는 바꾸지 않는다. 너비는 핸드폰 310·패드 400·컴퓨터 460이다.
 */
export function StudentDetailDialog({
  student,
  onClose,
  onSave,
  initialCount,
  initialReason = "",
  withConsecutive = false,
  children,
}: StudentDetailDialogProps) {
  const [count, setCount] = useState(initialCount ?? student.count);
  const [consecutiveCount, setConsecutiveCount] = useState(
    student.consecutiveCount ?? 0,
  );
  const [reason, setReason] = useState(initialReason);
  const titleId = useId();
  const reasonId = useId();

  const panelRef = useModalDialog<HTMLDivElement>(onClose);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#1c1c1e]/45 dark:bg-black/60 animate-dim-in motion-reduce:animate-none"
      role="presentation"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        ref={panelRef}
        tabIndex={-1}
        aria-labelledby={titleId}
        className="flex max-h-[calc(100dvh-32px)] w-[310px] max-w-[calc(100vw-32px)] flex-col gap-1 overflow-y-auto rounded-2xl bg-admin-surface p-[18px] md:w-[400px] md:p-5 xl:w-[460px] xl:p-[22px] outline-none animate-dialog-in motion-reduce:animate-none"
        onClick={(event) => event.stopPropagation()}
      >
        <h2
          id={titleId}
          className="text-lg font-bold leading-[22px] text-admin-text md:text-[19px] md:leading-[23px] xl:text-xl xl:leading-6"
        >
          {student.name}
        </h2>
        <p className="text-[13px] leading-4 text-admin-textMuted xl:text-sm xl:leading-[17px]">
          {student.studentId} · {roomLabel(student.roomNumber)}
        </p>

        <div className="flex w-full items-center justify-between rounded-card border border-admin-attendance-border bg-admin-attendance-bg py-3 pl-4 pr-3">
          <p className="text-[13px] font-medium leading-4 text-admin-attendance-text xl:text-sm xl:leading-[17px]">
            봉사 횟수
          </p>
          <CountStepper
            count={count}
            onDecrease={() => setCount((value) => Math.max(0, value - 1))}
            onIncrease={() => setCount((value) => value + 1)}
          />
        </div>

        {withConsecutive ? (
          <div className="mt-1.5 flex w-full items-center justify-between rounded-card border border-admin-border bg-admin-rowSurface py-3 pl-4 pr-3">
            <p className="text-[13px] font-medium leading-4 text-admin-text xl:text-sm xl:leading-[17px]">
              연속 봉사
            </p>
            <CountStepper
              label="연속 봉사 횟수"
              count={consecutiveCount}
              onDecrease={() =>
                setConsecutiveCount((value) => Math.max(0, value - 1))
              }
              onIncrease={() => setConsecutiveCount((value) => value + 1)}
            />
          </div>
        ) : null}

        <div className="flex w-full flex-col gap-1.5 pt-3.5">
          <label
            htmlFor={reasonId}
            className="text-xs font-medium leading-[14px] text-admin-textMuted xl:text-[13px] xl:leading-4"
          >
            사유
          </label>
          <textarea
            id={reasonId}
            value={reason}
            maxLength={MAX_REASON_LENGTH}
            onChange={(event) => setReason(event.target.value)}
            placeholder="사유를 입력해 주세요"
            className="h-[72px] w-full resize-none rounded-xl border border-admin-border bg-admin-rowSurface px-3.5 py-3 text-[13px] leading-4 text-admin-text placeholder:text-admin-textMuted [@media(pointer:coarse)]:text-base [@media(pointer:coarse)]:leading-5 transition-colors focus:border-admin-textMuted focus:bg-admin-surface focus:outline-none motion-reduce:transition-none md:h-[76px] xl:h-20 xl:text-sm xl:leading-[17px]"
          />
        </div>

        {children}

        <div className="flex w-full items-start justify-end gap-2 pt-3.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-[13px] bg-admin-ghost-bg transition-colors hover:bg-admin-border px-5 py-3 text-[13px] font-bold leading-4 text-admin-ghost-text xl:text-sm xl:leading-[17px]"
          >
            닫기
          </button>
          <button
            type="button"
            onClick={() =>
              onSave(
                withConsecutive
                  ? { count, consecutiveCount, reason: reason.trim() }
                  : { count, reason: reason.trim() },
              )
            }
            className="rounded-[13px] bg-admin-accent-bg transition hover:brightness-95 px-5 py-3 text-[13px] font-bold leading-4 text-admin-accent-text xl:text-sm xl:leading-[17px]"
          >
            저장
          </button>
        </div>
      </div>
    </div>
  );
}
