import { afterEach, describe, expect, it, vi } from "vitest";
import { operatingDayKey, serverNow } from "@/lib/admin/operating-day";
import { RateLimitedError } from "@/lib/rate-limit";
import { AdminUnauthorizedError } from "@/lib/admin/qr-api";
import {
  fetchFloorPlan,
  fetchFloorRooms,
  fetchFloorStudents,
  fetchRoomStudents,
  RoomApiError,
  saveRoomAttendance,
  saveRoomOuting,
} from "./room-api";

function respond(status: number, body?: unknown) {
  const fetchMock = vi.fn().mockResolvedValue({
    ok: status >= 200 && status < 300,
    headers: new Headers(),
    status,
    json: async () => body,
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => vi.unstubAllGlobals());

describe("fetchFloorStudents", () => {
  it("층 명단을 호실 번호별 학생으로 바꾸고 날짜를 붙인다", async () => {
    const fetchMock = respond(200, {
      floor: 3,
      purpose: "DORMITORY",
      rooms: [
        {
          dormitoryRoom: 301,
          students: [
            { student_id: 7, student_name: "김도현", attended: true },
            { student_id: 8, student_name: "박서연", attended: false },
          ],
        },
      ],
    });

    const rooms = await fetchFloorStudents(3, "2026-10-29");

    expect(rooms.get("301")).toEqual([
      { studentId: "7", name: "김도현", present: true },
      { studentId: "8", name: "박서연", present: false },
    ]);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/v1/room/floor/students?floor=3&purpose=DORMITORY&date=2026-10-29",
      expect.objectContaining({ credentials: "include" }),
    );
  });

  it("응답이 계약과 다르면 오류를 던진다", async () => {
    respond(200, { rooms: [{ dormitoryRoom: 301, students: [{}] }] });

    await expect(fetchFloorStudents(3)).rejects.toThrow("unexpected");
  });
});

describe("fetchFloorPlan", () => {
  it("층 현황에 명단을 붙이고 명단이 없는 호실은 빈 배열이다", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => ({
        ok: true,
        headers: new Headers(),
        status: 200,
        json: async () =>
          url.includes("/floor/students")
            ? {
                rooms: [
                  {
                    dormitoryRoom: 301,
                    students: [
                      { student_id: 7, student_name: "김도현", attended: true },
                    ],
                  },
                ],
              }
            : { rooms: [{ dormitoryRoom: 301, attended: 1, assigned: 1 }] },
      })),
    );

    const rooms = await fetchFloorPlan(3);

    expect(rooms[0]).toEqual({
      number: "301",
      assigned: 1,
      present: 1,
      students: [{ studentId: "7", name: "김도현", present: true }],
    });
    expect(rooms[1]).toMatchObject({ number: "302", students: [] });
  });

  it("명단 요청만 실패하면 이름 없이 층 현황을 돌려준다", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url.includes("/floor/students")
          ? {
              ok: false,
              status: 404,
              headers: new Headers(),
              json: async () => null,
            }
          : {
              ok: true,
              headers: new Headers(),
              status: 200,
              json: async () => ({
                rooms: [{ dormitoryRoom: 301, attended: 1, assigned: 2 }],
              }),
            },
      ),
    );

    const rooms = await fetchFloorPlan(3);

    expect(rooms[0]).toEqual({ number: "301", assigned: 2, present: 1 });
  });

  it("명단이 있는 호실은 인원도 명단에서 세어 이름 점과 맞춘다", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => ({
        ok: true,
        headers: new Headers(),
        status: 200,
        json: async () =>
          url.includes("/floor/students")
            ? {
                rooms: [
                  {
                    dormitoryRoom: 301,
                    students: [
                      { student_id: 7, student_name: "김도현", attended: true },
                      { student_id: 8, student_name: "박서연", attended: true },
                    ],
                  },
                ],
              }
            : { rooms: [{ dormitoryRoom: 301, attended: 1, assigned: 2 }] },
      })),
    );

    const rooms = await fetchFloorPlan(3);

    expect(rooms[0]).toMatchObject({ assigned: 2, present: 2 });
  });

  it("명단에서 빠진 학생이 있는 호실은 층 현황 인원을 쓴다", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => ({
        ok: true,
        headers: new Headers(),
        status: 200,
        json: async () =>
          url.includes("/floor/students")
            ? {
                rooms: [
                  {
                    dormitoryRoom: 301,
                    students: [
                      { student_id: 7, student_name: "김도현", attended: true },
                    ],
                  },
                ],
              }
            : { rooms: [{ dormitoryRoom: 301, attended: 1, assigned: 2 }] },
      })),
    );

    const rooms = await fetchFloorPlan(3);

    expect(rooms[0]).toMatchObject({ assigned: 2, present: 1 });
  });
});

describe("fetchFloorRooms", () => {
  it("층 현황을 호실 카드 값으로 바꾼다", async () => {
    const fetchMock = respond(200, {
      floor: 4,
      attended: 5,
      absent: 3,
      rooms: [
        { dormitoryRoom: 401, attended: 3, assigned: 4 },
        { dormitoryRoom: 402, attended: 2, assigned: 4 },
      ],
    });

    const rooms = await fetchFloorRooms(4);

    expect(rooms.slice(0, 3)).toEqual([
      { number: "401", assigned: 4, present: 3 },
      { number: "402", assigned: 4, present: 2 },
      { number: "403", assigned: 0, present: 0 },
    ]);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/v1/room/floor?floor=4&purpose=DORMITORY",
      expect.objectContaining({ credentials: "include" }),
    );
  });

  it("출석이 배정보다 많게 와도 배정을 넘기지 않는다", async () => {
    respond(200, { rooms: [{ dormitoryRoom: 301, attended: 9, assigned: 4 }] });

    const rooms = await fetchFloorRooms(3);

    expect(rooms[0]).toEqual({ number: "301", assigned: 4, present: 4 });
  });

  it("등록한 학생이 없어 서버가 호실을 주지 않아도 이 층의 모든 호실을 0/0으로 돌려준다", async () => {
    respond(200, { rooms: [] });

    const rooms = await fetchFloorRooms(5);

    expect(rooms).toHaveLength(18);
    expect(rooms[0]).toEqual({ number: "501", assigned: 0, present: 0 });
    expect(rooms.at(-1)).toEqual({ number: "518", assigned: 0, present: 0 });
  });

  it("응답이 계약과 다르면 오류를 던진다", async () => {
    respond(200, { rooms: [{ dormitoryRoom: "x" }] });

    await expect(fetchFloorRooms(4)).rejects.toThrow("unexpected");
  });

  it("401이면 관리자 로그인이 필요하다는 오류다", async () => {
    respond(401);

    await expect(fetchFloorRooms(4)).rejects.toBeInstanceOf(
      AdminUnauthorizedError,
    );
  });
});

describe("fetchRoomStudents", () => {
  it("명단을 학생 ID·이름·출석 여부로 바꾼다", async () => {
    const fetchMock = respond(200, [
      {
        student_id: 11,
        student_name: "김도현",
        student_class: 4,
        student_number: 2405,
        attended: true,
      },
      { student_id: 12, student_name: "박서연", attended: false },
    ]);

    await expect(fetchRoomStudents("401")).resolves.toEqual([
      { studentId: "11", name: "김도현", present: true },
      { studentId: "12", name: "박서연", present: false },
    ]);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/v1/room/attendance?dormitoryRoom=401",
      expect.anything(),
    );
  });

  it("학생 ID가 없는 항목이 있으면 오류를 던진다", async () => {
    respond(200, [{ student_name: "김도현", attended: true }]);

    await expect(fetchRoomStudents("401")).rejects.toThrow("unexpected");
  });
});

describe("saveRoomAttendance", () => {
  it("바뀐 학생만 숫자 ID로 PUT한다", async () => {
    const fetchMock = respond(204);

    await saveRoomAttendance(
      "401",
      [
        { studentId: "11", present: false },
        { studentId: "12", present: true },
      ],
      "2026-10-29",
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(
      "/api/v1/room/401/attendance?purpose=DORMITORY&date=2026-10-29",
    );
    expect(init.method).toBe("PUT");
    expect(JSON.parse(init.body)).toEqual({
      students: [
        { studentId: 11, attended: false },
        { studentId: 12, attended: true },
      ],
    });
  });

  it("50명을 넘으면 나눠 보낸다", async () => {
    const fetchMock = respond(204);
    const changes = Array.from({ length: 51 }, (_, i) => ({
      studentId: String(i + 1),
      present: true,
    }));

    await saveRoomAttendance("401", changes, "2026-10-29");

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).students).toHaveLength(
      50,
    );
  });

  it("서버가 막으면 오류 코드를 담아 던진다", async () => {
    respond(400, { code: "STUDENT_NOT_IN_ROOM" });

    await expect(
      saveRoomAttendance(
        "401",
        [{ studentId: "99", present: true }],
        "2026-10-29",
      ),
    ).rejects.toMatchObject({
      status: 400,
      code: "STUDENT_NOT_IN_ROOM",
    } satisfies Partial<RoomApiError>);
  });
});

describe("429 응답", () => {
  it("호실 API가 429면 Retry-After를 담은 RateLimitedError다", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 429,
        headers: new Headers({ "Retry-After": "2" }),
        json: async () => ({}),
      }),
    );

    const error = await fetchFloorRooms(4).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(RateLimitedError);
    expect((error as RateLimitedError).retryAfterMs).toBe(2000);
  });
});

describe("외출 (#413)", () => {
  it("층 현황의 외출 인원과 명단의 외출 여부를 읽고, 출석이 아닌 학생은 외출로 보지 않는다", async () => {
    respond(200, [
      { student_id: 1, student_name: "가", attended: true, outing: true },
      { student_id: 2, student_name: "나", attended: false, outing: true },
      { student_id: 3, student_name: "다", attended: true },
    ]);

    expect(await fetchRoomStudents("401")).toEqual([
      { studentId: "1", name: "가", present: true, outing: true },
      { studentId: "2", name: "나", present: false },
      { studentId: "3", name: "다", present: true },
    ]);

    respond(200, {
      rooms: [{ dormitoryRoom: 401, attended: 2, assigned: 4, outing: 5 }],
    });
    const rooms = await fetchFloorRooms(4);
    // 외출 인원은 출석 인원을 넘지 않는다.
    expect(rooms.find((room) => room.number === "401")?.outing).toBe(2);
  });

  it("외출·복귀를 숫자 ID로 PUT한다", async () => {
    const fetchMock = respond(204);

    await saveRoomOuting(
      "401",
      [
        { studentId: "11", outing: true },
        { studentId: "12", outing: false },
      ],
      "2026-10-29",
    );

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(
      "/api/v1/room/401/outing?purpose=DORMITORY&date=2026-10-29",
    );
    expect(init.method).toBe("PUT");
    expect(JSON.parse(init.body)).toEqual({
      students: [
        { studentId: 11, outing: true },
        { studentId: 12, outing: false },
      ],
    });
  });
});

describe("서버 시각 (#442)", () => {
  it("응답의 Date 헤더를 지금 시각의 기준으로 삼는다", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        status: 200,
        headers: new Headers({ Date: "Thu, 29 Oct 2026 22:59:00 GMT" }),
        json: async () => [],
      })),
    );

    await fetchRoomStudents("401");

    expect(operatingDayKey(serverNow())).toBe("2026-10-29");
  });
});
