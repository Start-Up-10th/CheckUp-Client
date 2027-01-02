"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AdminContentState } from "@/components/admin/AdminContentState";
import {
  AdminFloorPlanSkeleton,
  RoomGridSkeleton,
} from "@/components/admin/AdminFloorPlanSkeleton";
import { FloorTabs } from "@/components/admin/FloorTabs";
import { AttendanceStatCards } from "@/components/admin/AttendanceStatCards";
import { RoomGrid } from "@/components/admin/RoomGrid";
import { DutyCalendar } from "@/components/admin/DutyCalendar";
import { RoomDetailDialog } from "@/components/admin/RoomDetailDialog";
import { ToastLayer, useToast } from "@/components/admin/Toast";
import { RoomAttendanceEditDialog } from "@/components/admin/RoomAttendanceEditDialog";
import { operatingDayKey, serverNow } from "@/lib/admin/operating-day";
import { redirectToAdminLogin } from "@/lib/admin/admin-session";
import {
  countOuting,
  isOuting,
  summarizeAttendance,
  unlistedIn,
  type Floor,
  type Room,
  type RoomDetail,
  type Student,
} from "@/lib/admin/floor-types";
import { AdminUnauthorizedError } from "@/lib/admin/qr-api";
import { RateLimitedError, failureNotice } from "@/lib/rate-limit";
import { RoomApiError } from "@/lib/admin/room-api";
import { useRoomGateway } from "@/lib/admin/room-gateway";
import { SAVING_MESSAGE } from "@/lib/admin/volunteer-action";

const DEFAULT_FLOOR: Floor = 3;

/** 새 층 현황이 이 시간 안에 오면 이전 화면을 그대로 두고, 더 걸릴 때만 격자를 스켈레톤으로 바꿔 깜빡임을 없앤다. */
const SKELETON_DELAY_MS = 300;

/** 홈이 열려 있는 동안 현재 층 현황을 다시 받는 주기(DEC-103). 탭이 숨겨진 동안은 받지 않는다. */
const FLOOR_REFRESH_MS = 30_000;

const LOAD_FAILED_MESSAGE = "전개도를 불러오지 못했습니다.";
const ROOM_LOAD_FAILED_MESSAGE = "호실 명단을 불러오지 못했습니다.";
const SAVE_FAILED_MESSAGE = "전개도 변경에 실패했습니다. 다시 시도해 주세요.";
const DAY_CHANGED_MESSAGE = "운영일이 바뀌어 호실 창을 닫았습니다.";
const DAY_CHANGED_OUTING_MESSAGE =
  "운영일이 바뀌어 외출 상태는 저장하지 않았습니다.";

/** 호실 카드를 누르면 상세(읽기 전용) -> 수정(토글 편집) 2단계로 연다. */
type DialogStage = "view" | "edit";

/** 어떤 층·요청 차례(`attempt`)의 실패인지 함께 두어, 층을 바꾸거나 다시 시도했을 때 이전 실패를 쓰지 않는다. */
/** 조회 실패. `rateLimited`는 429(요청이 너무 많음) 때문인지다. */
type FloorFailure = {
  floor: Floor;
  date: string;
  attempt: number;
  rateLimited: boolean;
};

/** 층 현황 캐시의 키. 날짜마다 따로 둔다. */
const cacheKey = (date: string, floor: Floor) => `${date}:${floor}`;

/** 새 현황을 넣으면서 지금 보는 날과 오늘 것만 남겨, 본 날짜가 계속 쌓이지 않게 한다. */
function putRooms(
  prev: Partial<Record<string, Room[]>>,
  date: string,
  today: string,
  floor: Floor,
  rooms: Room[],
) {
  const next: Partial<Record<string, Room[]>> = {};
  for (const [key, value] of Object.entries(prev)) {
    if (key.startsWith(`${date}:`) || key.startsWith(`${today}:`))
      next[key] = value;
  }
  next[cacheKey(date, floor)] = rooms;
  return next;
}

/** 저장 응답을 기다리는 호실. 화면을 떠났다 돌아와도 막도록 컴포넌트 밖에 둔다. */
const savingRooms = new Set<string>();

/** 떠난 화면에서 보낸 저장이 끝난 것을 지금 화면에 알린다. 성공이면 현황에 넣을 함수를 함께 준다. */
type RoomsUpdate = (
  prev: Partial<Record<string, Room[]>>,
) => Partial<Record<string, Room[]>>;
const savedListeners = new Set<(update?: RoomsUpdate) => void>();

/**
 * REQ-UI-001·002: 관리자 홈(전개도). 층 현황과 호실 명단은 서버(`RoomGateway`)에서 받는다. 호실 카드를 누르면 그 호실
 * 명단을 받아 상세 다이얼로그를 연다.
 */
export function AdminHomeFloorPlan() {
  const gateway = useRoomGateway();
  const [selectedFloor, setSelectedFloor] = useState<Floor>(DEFAULT_FLOOR);
  // 서버에서 받은 층 현황과 다시 시도 차례. 호실 저장 결과는 받아 둔 현황에 바로 반영한다.
  const [attempt, setAttempt] = useState(0);
  // 층마다 마지막으로 받은 현황. 이미 본 층은 바로 보여 주고 뒤에서 다시 받아 갱신한다. 호실 저장 결과는 여기에 바로 반영한다.
  const [byFloor, setByFloor] = useState<Partial<Record<string, Room[]>>>({});
  // 보는 날 `YYYY-MM-DD`. 처음에는 오늘 운영일이고, 지난 날짜는 조회만 한다(수정은 오늘만).
  const todayKey = operatingDayKey(serverNow());
  // 고른 지난 날짜. 없으면 오늘 운영일을 따라가, 화면을 연 채 08:00을 넘기면 새 운영일로 바뀐다.
  const [picked, setPicked] = useState<string | null>(null);
  const date = picked ?? todayKey;
  const viewingPast = date !== todayKey;
  // 오늘은 날짜 없이 요청해 기존 동작을 그대로 둔다. 층 현황 캐시는 날짜별로 나눈다.
  const queryDate = viewingPast ? date : undefined;
  // 지금 화면에 그려진 층·날짜. 새 현황이 오기 전에는 이전 것을 그대로 두고, 오면 제목·합계·격자를 한 번에 바꾼다.
  const [shown, setShown] = useState<{ floor: Floor; date: string } | null>(
    null,
  );
  // 새 현황이 `SKELETON_DELAY_MS`를 넘겨도 오지 않아 격자를 스켈레톤으로 바꿔야 하는 날짜·층의 캐시 키.
  const [slowKey, setSlowKey] = useState<string | null>(null);
  const [failed, setFailed] = useState<FloorFailure | null>(null);
  const [dialogRoom, setDialogRoom] = useState<
    // `date`는 창에 보이는 명단의 운영일이다.
    (RoomDetail & { date: string }) | null
  >(null);
  const [dialogStage, setDialogStage] = useState<DialogStage>("view");
  // 호실 명단 요청이 겹칠 때 가장 최근 요청만 받아들이기 위한 번호.
  const roomRequest = useRef(0);
  const mounted = useRef(true);
  // 끝난 호실 저장의 수. 갱신 응답을 기다리는 사이 늘었으면 그 응답은 낡은 값일 수 있다.
  const saveCount = useRef(0);
  const { showToast } = useToast();
  // 지금 열린 창. 늦게 온 실패 안내에 어느 호실 것인지 붙일 때 본다.
  const openDialog = useRef(dialogRoom);
  useEffect(() => {
    openDialog.current = dialogRoom;
  }, [dialogRoom]);

  useEffect(() => {
    let cancelled = false;
    const slowTimer = setTimeout(() => {
      if (!cancelled) setSlowKey(cacheKey(date, selectedFloor));
    }, SKELETON_DELAY_MS);
    const savesBefore = saveCount.current;
    gateway
      .floor(selectedFloor, queryDate)
      .then((rooms) => {
        if (cancelled) return;
        // 받는 사이 저장이 끝났으면 버리고 다시 받는다. 버리기만 하면 처음 여는 층이 빈다.
        if (savesBefore !== saveCount.current) {
          setAttempt((count) => count + 1);
          return;
        }
        setByFloor((prev) =>
          putRooms(prev, date, todayKey, selectedFloor, rooms),
        );
        setShown({ floor: selectedFloor, date });
      })
      .catch((error) => {
        if (cancelled) return;
        if (error instanceof AdminUnauthorizedError) {
          redirectToAdminLogin();
          return;
        }
        setFailed({
          floor: selectedFloor,
          date,
          attempt,
          rateLimited: error instanceof RateLimitedError,
        });
      })
      .finally(() => clearTimeout(slowTimer));
    return () => {
      cancelled = true;
      clearTimeout(slowTimer);
    };
  }, [gateway, selectedFloor, attempt, date, todayKey, queryDate]);

  // 점호 중 다른 곳(얼굴 인식 등)에서 바뀐 출석을 반영한다. 화면은 그대로 두고 값만 바꾸며, 실패는 조용히 넘겨 다음 주기에 다시 받는다.
  // 호실 다이얼로그는 따로 받은 `dialogRoom`을 보이므로 뒤 화면이 바뀌어도 내용이 바뀌지 않는다.
  useEffect(() => {
    // 지난 날짜는 더 바뀌지 않으므로 다시 받지 않는다.
    if (viewingPast) return;
    let cancelled = false;
    function refresh() {
      if (document.visibilityState !== "visible") return;
      const savesBefore = saveCount.current;
      gateway
        .floor(selectedFloor)
        .then((rooms) => {
          if (!cancelled && savesBefore === saveCount.current)
            setByFloor((prev) => ({
              ...prev,
              [cacheKey(date, selectedFloor)]: rooms,
            }));
        })
        .catch((error) => {
          if (!cancelled && error instanceof AdminUnauthorizedError)
            redirectToAdminLogin();
        });
    }
    const timer = setInterval(refresh, FLOOR_REFRESH_MS);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      cancelled = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [gateway, selectedFloor, viewingPast, date]);

  const selectedRooms = byFloor[cacheKey(date, selectedFloor)];
  const loadFailed =
    failed?.floor === selectedFloor &&
    failed.date === date &&
    failed.attempt === attempt;
  // 받은 적 있는 층은 다시 받는 동안 이전 값을 그대로 보인다. 실패해도 이전 값을 두고 안내만 띄운다.
  const displayFloor: Floor | null = selectedRooms
    ? selectedFloor
    : (shown?.floor ?? null);
  const displayDate = selectedRooms ? date : (shown?.date ?? date);
  const rooms = useMemo(
    () =>
      displayFloor ? (byFloor[cacheKey(displayDate, displayFloor)] ?? []) : [],
    [byFloor, displayFloor, displayDate],
  );
  // 이미 받은 층이 하나도 없을 때만 전체 스켈레톤이다. 그 뒤에 오래 걸리는 층은 격자만 스켈레톤으로 바꾼다.
  const showError = loadFailed && !selectedRooms;
  const gridLoading =
    !selectedRooms && !loadFailed && slowKey === cacheKey(date, selectedFloor);
  const { present, absent, outing } = useMemo(
    () => summarizeAttendance(rooms),
    [rooms],
  );

  useEffect(() => {
    if (loadFailed) {
      showToast(
        failureNotice(
          failed?.rateLimited ? new RateLimitedError() : null,
          LOAD_FAILED_MESSAGE,
        ),
      );
    }
  }, [loadFailed, failed, showToast]);

  const closeDialog = useCallback(() => {
    roomRequest.current += 1;
    setDialogRoom(null);
    setDialogStage("view");
  }, []);

  const retryLoad = useCallback(() => {
    setFailed(null);
    setAttempt((count) => count + 1);
  }, []);

  // REQ-ATT-007: 08:00을 넘긴 호실 창은 전날 명단이라 닫고 새 운영일 현황을 받는다.
  const expireDialog = useCallback(() => {
    closeDialog();
    retryLoad();
    showToast({ variant: "neutral", message: DAY_CHANGED_MESSAGE });
  }, [closeDialog, retryLoad, showToast]);

  useEffect(() => {
    // 저장 전에 받기 시작한 현황이 늦게 와 덮지 않게 다시 받는다.
    function onSaved(update?: RoomsUpdate) {
      saveCount.current += 1;
      if (update) setByFloor(update);
      retryLoad();
    }
    mounted.current = true;
    savedListeners.add(onSaved);
    return () => {
      mounted.current = false;
      savedListeners.delete(onSaved);
    };
  }, [retryLoad]);

  const dialogDate = dialogRoom?.date;
  const dialogNumber = dialogRoom?.number;
  useEffect(() => {
    // 지난 날짜를 골라 연 창은 조회 전용이라 그대로 둔다.
    if (!dialogNumber || !dialogDate || picked) return;
    const number = dialogNumber;
    const openedOn = dialogDate;
    function check() {
      // 저장 중에는 저장 쪽에서 처리하게 둔다. 안내가 겹치지 않는다.
      if (!savingRooms.has(number) && operatingDayKey(serverNow()) !== openedOn)
        expireDialog();
    }
    const timer = setInterval(check, 1_000);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [dialogNumber, dialogDate, picked, expireDialog]);

  if (displayFloor === null && !loadFailed) return <AdminFloorPlanSkeleton />;

  function handleSelectFloor(floor: Floor) {
    setSelectedFloor(floor);
    closeDialog();
  }

  function handleSelectDate(next: string) {
    setPicked(next === todayKey ? null : next);
    closeDialog();
  }

  async function openRoomDetail(room: Room) {
    if (savingRooms.has(room.number)) {
      showToast({ variant: "neutral", message: SAVING_MESSAGE });
      return;
    }
    const request = (roomRequest.current += 1);
    // 층 명단으로 받은 학생이 있으면 다시 요청하지 않고, 누른 카드와 같은 날짜·내용으로 바로 연다.
    if (room.students) {
      setDialogRoom({
        number: room.number,
        students: room.students,
        unlisted: unlistedIn(room, room.students),
        date: displayDate,
      });
      setDialogStage("view");
      return;
    }
    try {
      const students = await gateway.students(room.number, queryDate);
      if (request !== roomRequest.current) return;
      setDialogRoom({
        number: room.number,
        students,
        unlisted: unlistedIn(room, students),
        date: displayDate,
      });
      setDialogStage("view");
    } catch (error) {
      if (request !== roomRequest.current) return;
      if (error instanceof AdminUnauthorizedError) {
        redirectToAdminLogin();
        return;
      }
      showToast(failureNotice(error, ROOM_LOAD_FAILED_MESSAGE));
    }
  }

  async function handleSaveRoom(roomNumber: string, students: Student[]) {
    if (!dialogRoom || savingRooms.has(roomNumber)) return;
    // 서버에는 출석 상태가 바뀐 학생만 보낸다.
    const before = (studentId: string) =>
      dialogRoom.students.find((item) => item.studentId === studentId);
    // 외출 상태가 바뀐 출석 학생(#413). 출석 저장 뒤에 보내, 미출석→외출도 출석이 먼저 기록되게 한다.
    // 미출석으로 바꾼 학생은 서버가 외출 표시도 끄므로 보내지 않는다.
    const outingChanges = students
      .filter((student) => {
        const prev = before(student.studentId);
        return (
          prev !== undefined &&
          student.present &&
          isOuting(prev) !== isOuting(student)
        );
      })
      .map((student) => ({
        studentId: student.studentId,
        outing: isOuting(student),
      }));
    const changes = students
      .filter((student) => {
        const before = dialogRoom.students.find(
          (item) => item.studentId === student.studentId,
        );
        return before !== undefined && before.present !== student.present;
      })
      .map((student) => ({
        studentId: student.studentId,
        present: student.present,
      }));
    if (changes.length === 0 && outingChanges.length === 0) {
      closeDialog();
      showToast({ variant: "neutral", message: "변경된 내용이 없습니다." });
      return;
    }
    // 저장하는 사이 날짜가 바뀌어도 저장을 시작한 날·층의 캐시에만 반영한다.
    const savedKey = displayFloor && cacheKey(displayDate, displayFloor);
    const openedDate = dialogRoom.date;
    const dayChanged = () => operatingDayKey(serverNow()) !== openedDate;
    if (dayChanged()) {
      expireDialog();
      return;
    }
    // 응답을 기다리는 사이 다른 창을 열었으면 그 창은 닫지 않는다(#424).
    const closeSavedDialog = () =>
      setDialogRoom((current) => (current === dialogRoom ? null : current));
    const label = () =>
      openDialog.current === dialogRoom ? "" : `${roomNumber}호: `;
    savingRooms.add(roomNumber);
    const notifyIfLeft = (update?: RoomsUpdate) => {
      if (!mounted.current) savedListeners.forEach((listen) => listen(update));
    };
    try {
      if (changes.length > 0)
        await gateway.save(roomNumber, changes, openedDate);
      if (outingChanges.length > 0) {
        // 서버가 아직 외출 저장의 `date`를 확인하지 않아(CheckUp-server#280) 보내기 직전에 한 번 더 확인한다.
        if (dayChanged()) {
          const closed = openDialog.current !== dialogRoom;
          closeSavedDialog();
          retryLoad();
          showToast({
            variant: "neutral",
            message: closed
              ? `${roomNumber}호: ${DAY_CHANGED_OUTING_MESSAGE}`
              : DAY_CHANGED_MESSAGE,
          });
          notifyIfLeft();
          return;
        }
        await gateway.saveOuting(roomNumber, outingChanges, openedDate);
      }
    } catch (error) {
      if (error instanceof AdminUnauthorizedError) {
        redirectToAdminLogin();
        return;
      }
      const failure = failureNotice(error, SAVE_FAILED_MESSAGE);
      showToast({ ...failure, message: label() + failure.message });
      // 서버의 호실 명단과 어긋났으면(호실 학생이 아님) 이 다이얼로그의 명단은 낡았으므로 닫고 현황을 다시 받는다.
      if (
        error instanceof RoomApiError &&
        error.code === "STUDENT_NOT_IN_ROOM"
      ) {
        closeSavedDialog();
        retryLoad();
      }
      notifyIfLeft();
      return;
    } finally {
      savingRooms.delete(roomNumber);
      saveCount.current += 1;
    }
    // 명단에 없는 학생이 있는 호실은 명단으로 셀 수 없어 인원을 두고 층 현황을 다시 받는다(#425).
    const counted = !dialogRoom.unlisted;
    const saved = (studentId: string) =>
      students.find((item) => item.studentId === studentId);
    const applySaved: RoomsUpdate = (prev) => {
      if (!savedKey) return prev;
      const floorRooms = prev[savedKey];
      if (!floorRooms) return prev;
      return {
        ...prev,
        [savedKey]: floorRooms.map((room) =>
          room.number === roomNumber
            ? {
                ...room,
                ...(counted && {
                  present: students.filter((student) => student.present).length,
                  outing: countOuting(students),
                }),
                // 카드 이름의 출석·외출 표시도 저장한 상태로 바꾼다.
                students: room.students?.map((student) => {
                  const next = saved(student.studentId);
                  return next
                    ? {
                        ...student,
                        present: next.present,
                        outing: isOuting(next),
                      }
                    : student;
                }),
              }
            : room,
        ),
      };
    };
    setByFloor(applySaved);
    notifyIfLeft(applySaved);
    closeSavedDialog();
    if (!counted) retryLoad();
    showToast({ variant: "success", message: "출석 상태를 저장했습니다." });
  }

  const calendar = (
    <DutyCalendar
      todayKey={todayKey}
      selectedKey={date}
      onSelect={handleSelectDate}
      closeOnSelect
    />
  );

  return (
    <div className="flex min-h-full w-full flex-col gap-3.5 md:h-full md:min-h-0 px-4 py-3.5 md:gap-4 md:px-[22px] md:py-6 xl:gap-5 xl:px-8 xl:py-7">
      <ToastLayer />

      {/* 헤더: 제목 좌측 + 층 탭 우측 */}
      <div className="flex w-full items-center justify-between md:h-[57px] xl:h-auto xl:items-end">
        <div className="flex flex-col gap-0.5 md:gap-[3px] xl:gap-1">
          <h1 className="text-[22px] font-bold leading-[26px] tracking-[-0.44px] text-admin-text md:text-[26px] md:leading-[31px] md:tracking-[-0.78px] xl:text-[30px] xl:leading-[36px] xl:tracking-[-0.9px]">
            {showError ? selectedFloor : (displayFloor ?? selectedFloor)}층
            전개도
          </h1>
        </div>
        <FloorTabs selected={selectedFloor} onSelect={handleSelectFloor} />
      </div>

      <AttendanceStatCards
        present={gridLoading || showError ? "–" : present}
        absent={gridLoading || showError ? "–" : absent}
        outing={gridLoading || showError ? "–" : outing}
      />

      {gridLoading ? (
        <RoomGridSkeleton />
      ) : showError || rooms.length === 0 ? (
        // 조회 실패는 다시 시도, 배정된 호실이 하나도 없는 층은 빈 상태(REQ-UI-006)를 본문 자리에 보인다.
        // 날짜 선택은 남긴다. 없으면 지난 날짜에서 실패·빈 상태가 됐을 때 오늘로 돌아올 수 없다(#404).
        <div className="flex w-full flex-1 flex-col rounded-[16px] bg-admin-surface px-3.5 py-4 md:rounded-[18px] md:p-[20px] xl:rounded-panel">
          <div className="flex w-full justify-end">{calendar}</div>
          <div className="flex flex-1 items-center justify-center">
            {showError ? (
              <AdminContentState variant="error" onRetry={retryLoad} />
            ) : (
              <AdminContentState variant="empty" />
            )}
          </div>
        </div>
      ) : (
        <RoomGrid
          rooms={rooms}
          // 고른 날짜·층이 아직 오지 않아(받는 중·실패) 이전 화면이 남아 있으면 누를 수 없다. 이전 날짜 명단에 오늘의 `수정`이
          // 붙거나 저장 결과가 다른 날짜 화면에 들어가는 것을 막는다.
          onRoomClick={selectedRooms ? openRoomDetail : undefined}
          busy={!selectedRooms && !loadFailed}
          action={calendar}
        />
      )}

      {dialogRoom && dialogStage === "view" && (
        <RoomDetailDialog
          key={dialogRoom.number}
          room={dialogRoom}
          onClose={closeDialog}
          onEdit={viewingPast ? undefined : () => setDialogStage("edit")}
        />
      )}

      {dialogRoom && dialogStage === "edit" && (
        <RoomAttendanceEditDialog
          key={dialogRoom.number}
          room={dialogRoom}
          onClose={closeDialog}
          onSave={handleSaveRoom}
        />
      )}
    </div>
  );
}
