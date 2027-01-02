import { AdminUnauthorizedError } from "@/lib/admin/qr-api";
import { throwIfRateLimited } from "@/lib/rate-limit";
import { syncServerClock } from "@/lib/admin/operating-day";
import { withAllRooms } from "@/lib/admin/floor-rooms";
import {
  countOuting,
  type Floor,
  type Room,
  type Student,
} from "@/lib/admin/floor-types";

/** 서버가 준 오류. `code`는 서버 ErrorCode 이름(예: `STUDENT_NOT_IN_ROOM`)이고 본문이 없으면 null이다. */
export class RoomApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | null,
  ) {
    super(`room api: ${status} ${code ?? ""}`.trim());
  }
}

/** 한 번에 저장할 수 있는 학생 수(서버 `RoomAttendanceRequest.students`는 최대 50명). */
const MAX_STUDENTS_PER_SAVE = 50;

type FloorApiBody = {
  rooms?: Array<{
    dormitoryRoom?: unknown;
    attended?: unknown;
    assigned?: unknown;
    outing?: unknown;
  }>;
};

type RoomStudentApiBody = {
  student_id?: unknown;
  student_name?: unknown;
  attended?: unknown;
  outing?: unknown;
};

type FloorStudentsApiBody = {
  rooms?: Array<{ dormitoryRoom?: unknown; students?: unknown }>;
};

function parseStudent(student: RoomStudentApiBody): Student {
  if (
    typeof student?.student_id !== "number" ||
    typeof student.student_name !== "string" ||
    typeof student.attended !== "boolean"
  ) {
    throw new Error("room students: unexpected student");
  }
  return {
    studentId: String(student.student_id),
    name: student.student_name,
    present: student.attended,
    // 외출 중일 때만 붙인다. 필드가 없는 서버(배포 전)는 외출 중이 아닌 것으로 본다(#413).
    ...(student.attended && student.outing === true && { outing: true }),
  };
}

async function request(path: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(`/api/v1/room${path}`, {
    ...init,
    credentials: "include",
  });
  syncServerClock(res.headers.get("date"));
  if (res.status === 401) throw new AdminUnauthorizedError();
  throwIfRateLimited(res);
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as {
      code?: unknown;
    } | null;
    throw new RoomApiError(
      res.status,
      typeof body?.code === "string" ? body.code : null,
    );
  }
  return res;
}

const isCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 0;

/**
 * `GET /api/v1/room/floor`: 한 층의 호실별 배정·출석 인원(기숙사, 호실 번호 오름차순).
 * 배정된 학생이 없는 호실은 서버가 주지 않으므로 이 층의 모든 호실을 합쳐 돌려준다(등록하지 않은 호실은 0/0, DEC-059).
 * 응답이 계약과 다르면 오류를 던진다.
 */
export async function fetchFloorRooms(
  floor: Floor,
  date?: string,
): Promise<Room[]> {
  const res = await request(
    `/floor?floor=${floor}&purpose=DORMITORY${date ? `&date=${date}` : ""}`,
  );
  const body = (await res.json()) as FloorApiBody;
  if (!Array.isArray(body.rooms)) throw new Error("room floor: unexpected");
  const rooms = body.rooms.map((room) => {
    if (
      !isCount(room.dormitoryRoom) ||
      !isCount(room.attended) ||
      !isCount(room.assigned)
    ) {
      throw new Error("room floor: unexpected room");
    }
    const present = Math.min(room.attended, room.assigned);
    const outing = isCount(room.outing) ? Math.min(room.outing, present) : 0;
    return {
      number: String(room.dormitoryRoom),
      assigned: room.assigned,
      present,
      // 외출 인원이 있을 때만 붙인다(#413).
      ...(outing > 0 && { outing }),
    };
  });
  return withAllRooms(floor, rooms);
}

/** `GET /api/v1/room/attendance`: 호실 학생 명단과 오늘 기숙사 출석 여부. */
export async function fetchRoomStudents(
  roomNumber: string,
  date?: string,
): Promise<Student[]> {
  const res = await request(
    `/attendance?dormitoryRoom=${encodeURIComponent(roomNumber)}${date ? `&date=${date}` : ""}`,
  );
  const body = (await res.json()) as RoomStudentApiBody[];
  if (!Array.isArray(body)) throw new Error("room students: unexpected");
  return body.map(parseStudent);
}

/**
 * `GET /api/v1/room/floor/students`(CheckUp-server#271): 한 층의 호실별 학생 명단과 출석 여부를 한 번에 받는다.
 * 학생 필드는 `/room/attendance`와 같다. 호실 번호 문자열을 키로 돌려준다.
 */
export async function fetchFloorStudents(
  floor: Floor,
  date?: string,
): Promise<Map<string, Student[]>> {
  const res = await request(
    `/floor/students?floor=${floor}&purpose=DORMITORY${date ? `&date=${date}` : ""}`,
  );
  const body = (await res.json()) as FloorStudentsApiBody;
  if (!Array.isArray(body.rooms))
    throw new Error("room floor students: unexpected");
  return new Map(
    body.rooms.map((room) => {
      if (!isCount(room.dormitoryRoom) || !Array.isArray(room.students)) {
        throw new Error("room floor students: unexpected room");
      }
      return [String(room.dormitoryRoom), room.students.map(parseStudent)];
    }),
  );
}

/**
 * 전개도 한 층: 호실별 인원(`/room/floor`)에 학생 명단(`/room/floor/students`)을 붙인다. 명단이 없는 호실은 빈 배열이다.
 * 명단은 덧붙이는 정보라 명단 요청만 실패하면 이름 없이 인원만 돌려준다(새 API가 배포 전이어도 전개도는 보인다).
 * 명단이 배정 인원과 같은 호실은 인원도 명단에서 세어, 두 요청 사이에 출석이 바뀌어도 카드 색·인원과 이름 점이 어긋나지 않는다.
 * 명단에서 학생이 빠진 호실(DataGSM id 없음)은 층 현황 인원을 그대로 쓴다(#425).
 */
export async function fetchFloorPlan(
  floor: Floor,
  date?: string,
): Promise<Room[]> {
  const [rooms, students] = await Promise.all([
    fetchFloorRooms(floor, date),
    fetchFloorStudents(floor, date).catch(() => null),
  ]);
  if (!students) return rooms;
  return rooms.map((room) => {
    const list = students.get(room.number) ?? [];
    if (list.length !== room.assigned) return { ...room, students: list };
    return {
      number: room.number,
      assigned: list.length,
      present: list.filter((student) => student.present).length,
      ...(countOuting(list) > 0 && { outing: countOuting(list) }),
      students: list,
    };
  });
}

/**
 * `PUT /api/v1/room/{호실}/outing`(#413): 출석 학생의 외출·복귀를 저장한다(성공 204). 출석 상태가 아닌 학생은 서버가 바꾸지
 * 않는다. 호실 학생이 아니면 400 STUDENT_NOT_IN_ROOM으로 아무것도 저장하지 않는다. 50명을 넘으면 나눠 보낸다.
 * `date` 확인은 CheckUp-server#280 반영 뒤부터다. 그 전 서버는 값을 무시한다.
 */
export async function saveRoomOuting(
  roomNumber: string,
  changes: Array<{ studentId: string; outing: boolean }>,
  date: string,
): Promise<void> {
  for (let start = 0; start < changes.length; start += MAX_STUDENTS_PER_SAVE) {
    const chunk = changes.slice(start, start + MAX_STUDENTS_PER_SAVE);
    await request(
      `/${encodeURIComponent(roomNumber)}/outing?purpose=DORMITORY&date=${date}`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          students: chunk.map((change) => ({
            studentId: Number(change.studentId),
            outing: change.outing,
          })),
        }),
      },
    );
  }
}

/**
 * `PUT /api/v1/room/{호실}/attendance`: 바뀐 학생의 출석 상태를 저장한다(성공 204). 서버는 호실 학생이 아닌 학생이
 * 하나라도 있으면 400 STUDENT_NOT_IN_ROOM으로 아무것도 저장하지 않는다. `date`가 오늘 운영일이 아니면
 * 400으로 거절한다. 50명을 넘으면 나눠 보낸다.
 */
export async function saveRoomAttendance(
  roomNumber: string,
  changes: Array<{ studentId: string; present: boolean }>,
  date: string,
): Promise<void> {
  for (let start = 0; start < changes.length; start += MAX_STUDENTS_PER_SAVE) {
    const chunk = changes.slice(start, start + MAX_STUDENTS_PER_SAVE);
    await request(
      `/${encodeURIComponent(roomNumber)}/attendance?purpose=DORMITORY&date=${date}`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          students: chunk.map((change) => ({
            studentId: Number(change.studentId),
            attended: change.present,
          })),
        }),
      },
    );
  }
}
