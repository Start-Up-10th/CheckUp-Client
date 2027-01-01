export type Floor = 3 | 4 | 5;

export type Student = {
  /** 서버 학생 ID(DataGSM 학생 id)를 문자열로 둔 값. 화면 키와 수동 출석 저장 요청에 쓴다. */
  studentId: string;
  name: string;
  present: boolean;
  /** 출석한 뒤 지금 외출 중인지(#413). 출석이 아니면 의미가 없어 false로 둔다. 없으면 외출 중이 아니다. */
  outing?: boolean;
};

/** 전개도 호실 카드 한 칸. 서버 층 현황이 주는 호실별 배정·출석 인원과, 카드에 보일 학생 명단(DEC-115). */
export type Room = {
  number: string;
  assigned: number;
  present: number;
  /** 출석한 학생 중 지금 외출 중인 학생 수. 출석 인원(`present`)에 포함된다(#413). 없으면 0이다. */
  outing?: number;
  /** 층 단위로 받은 학생 이름·출석. 없으면 카드에 이름을 보이지 않는다. 상세 다이얼로그는 호실 명단을 따로 받는다. */
  students?: Student[];
};

/** 호실 상세·수정 다이얼로그가 보는 호실: 번호와 서버에서 받은 학생 명단. */
export type RoomDetail = {
  number: string;
  students: Student[];
  /** 배정돼 있지만 명단에 없는 학생(DataGSM id 없음)의 인원(#425). 명단이 다 있으면 없다. */
  unlisted?: { assigned: number; present: number; outing: number };
};

/** 카드 인원에서 명단 인원을 뺀, 명단에 없는 학생 수. 명단이 카드보다 짧지 않으면 없다. */
export function unlistedIn(
  room: Room,
  students: Student[],
): RoomDetail["unlisted"] {
  const listed = studentsAttendance(students);
  if (listed.assigned >= room.assigned) return undefined;
  const assigned = room.assigned - listed.assigned;
  // 카드와 명단을 받은 시점이 달라도 명단에 없는 학생 수를 넘지 않게 한다.
  const clamp = (count: number) => Math.min(Math.max(count, 0), assigned);
  return {
    assigned,
    present: clamp(room.present - listed.present),
    outing: clamp((room.outing ?? 0) - countOuting(students)),
  };
}

export function roomAttendance(room: Room) {
  return { assigned: room.assigned, present: room.present };
}

/** 호실 학생 명단의 배정·출석 인원. 수정 다이얼로그가 저장 전 선택을 바로 세는 데 쓴다. */
export function studentsAttendance(students: Student[]) {
  return {
    assigned: students.length,
    present: students.filter((student) => student.present).length,
  };
}

/** 층 전체의 출석·미출석·외출 인원. 외출 인원은 출석 인원 안에 포함된다(#413). */
export function summarizeAttendance(rooms: Room[]) {
  return rooms.reduce(
    (totals, room) => ({
      present: totals.present + room.present,
      absent: totals.absent + (room.assigned - room.present),
      outing: totals.outing + (room.outing ?? 0),
    }),
    { present: 0, absent: 0, outing: 0 },
  );
}

/** 학생이 출석했고 지금 외출 중인지(#413). */
export function isOuting(student: Student): boolean {
  return student.present && student.outing === true;
}

/** 학생 명단의 외출 인원. */
export function countOuting(students: Student[]): number {
  return students.filter(isOuting).length;
}

/** REQ-UI-002: 이름순, 동명이인은 학생 ID로 안정 정렬한다. */
export function sortedRoomStudents(students: Student[]): Student[] {
  return [...students].sort(
    (a, b) =>
      a.name.localeCompare(b.name, "ko") ||
      a.studentId.localeCompare(b.studentId, undefined, { numeric: true }),
  );
}
