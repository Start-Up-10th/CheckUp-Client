"use client";

import { useState } from "react";
import {
  AttendanceSegmentedToggle,
  type AttendanceChoice,
} from "@/components/admin/AttendanceSegmentedToggle";
import {
  countOuting,
  isOuting,
  sortedRoomStudents,
  studentsAttendance,
  type RoomDetail,
  type Student,
} from "@/lib/admin/floor-types";
import { useModalDialog } from "@/lib/admin/use-modal-dialog";

type RoomAttendanceEditDialogProps = {
  room: RoomDetail;
  onClose: () => void;
  onSave: (roomNumber: string, students: Student[]) => void;
};

function choiceOf(student: Student): AttendanceChoice {
  if (!student.present) return "absent";
  return isOuting(student) ? "outing" : "present";
}

/**
 * REQ-ATT-006: 출석/미출석을 선택하고 저장해야만 반영된다. 저장 전 닫기는 변경하지 않는다.
 * #413: 출석한 학생을 `외출`로 바꾸거나 외출 중인 학생을 `출석`(복귀)으로 되돌릴 수 있다. 최초 출석 시각은 바뀌지 않는다.
 * Figma node 572:150 "호실 출석 변경 다이얼로그".
 * 호실 상세에서 `수정`을 눌러야만 열리므로 딤·패널 등장 애니메이션을 두지 않는다(두면 상세가 사라졌다 다시 나타나 깜빡인다, #332).
 */
export function RoomAttendanceEditDialog({
  room,
  onClose,
  onSave,
}: RoomAttendanceEditDialogProps) {
  const [pendingStudents, setPendingStudents] = useState<Student[]>(
    room.students,
  );
  const listed = studentsAttendance(pendingStudents);
  const assigned = listed.assigned + (room.unlisted?.assigned ?? 0);
  const present = listed.present + (room.unlisted?.present ?? 0);
  const outing = countOuting(pendingStudents) + (room.unlisted?.outing ?? 0);

  function setStudentChoice(studentId: string, choice: AttendanceChoice) {
    setPendingStudents((students) =>
      students.map((student) =>
        student.studentId === studentId
          ? {
              ...student,
              present: choice !== "absent",
              outing: choice === "outing",
            }
          : student,
      ),
    );
  }

  const panelRef = useModalDialog<HTMLDivElement>(onClose);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#1c1c1e]/45 dark:bg-black/60"
      role="presentation"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        ref={panelRef}
        tabIndex={-1}
        aria-labelledby={`room-edit-dialog-title-${room.number}`}
        className="z-50 flex max-h-[calc(100dvh-32px)] w-[310px] max-w-[calc(100vw-32px)] flex-col gap-1 rounded-[16px] bg-admin-surface p-4 md:w-[400px] md:p-5 xl:w-[460px] xl:p-[22px] outline-none"
        onClick={(event) => event.stopPropagation()}
      >
        <h2
          id={`room-edit-dialog-title-${room.number}`}
          className="text-[17px] font-bold leading-5 text-admin-text md:text-[18px] md:leading-[22px] xl:text-xl xl:leading-[24px]"
        >
          {room.number}호
        </h2>
        <p className="text-[13px] leading-4 text-admin-textMuted xl:text-sm xl:leading-[17px]">
          배정 {assigned}명 · 출석 {present}명
          {outing > 0 && ` · 외출 ${outing}명`}
        </p>
        {room.unlisted && (
          <p className="text-[12px] leading-4 text-admin-textFaint xl:text-[13px]">
            명단에 없는 학생 {room.unlisted.assigned}명은 여기서 보거나 바꿀 수
            없습니다.
          </p>
        )}

        <div className="flex min-h-0 w-full flex-col gap-1.5 overflow-y-auto pt-3">
          {sortedRoomStudents(pendingStudents).map((student, index) => (
            <div
              key={student.studentId}
              className="flex w-full items-center justify-between rounded-xl bg-admin-rowSurface py-2.5 pl-3.5 pr-2.5"
            >
              <div className="flex items-center gap-2">
                <span className="font-mono text-[12px] text-admin-textFaint xl:text-[13px]">
                  {index + 1}번
                </span>
                <span className="text-[13px] font-bold leading-4 text-admin-text xl:text-sm xl:leading-5">
                  {student.name}
                </span>
              </div>
              <AttendanceSegmentedToggle
                value={choiceOf(student)}
                onChange={(choice) =>
                  setStudentChoice(student.studentId, choice)
                }
              />
            </div>
          ))}
        </div>

        <div className="flex h-[100px] w-full items-start justify-end gap-2 pt-3.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-[13px] bg-admin-ghost-bg transition-colors hover:bg-admin-border px-[18px] py-[11px] text-[13px] font-bold leading-4 text-admin-ghost-text md:px-5 md:py-3 xl:px-[22px] xl:py-[13px] xl:text-sm xl:leading-[17px]"
          >
            닫기
          </button>
          <button
            type="button"
            onClick={() => onSave(room.number, pendingStudents)}
            className="rounded-[13px] bg-admin-accent-bg transition hover:brightness-95 px-[18px] py-[11px] text-[13px] font-bold leading-4 text-admin-accent-text md:px-5 md:py-3 xl:px-[22px] xl:py-[13px] xl:text-sm xl:leading-[17px]"
          >
            저장
          </button>
        </div>
      </div>
    </div>
  );
}
