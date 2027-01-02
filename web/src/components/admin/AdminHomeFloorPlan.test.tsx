import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { syncServerClock } from "@/lib/admin/operating-day";
import type { Room } from "@/lib/admin/floor-types";
import { RoomApiError } from "@/lib/admin/room-api";
import { AdminUnauthorizedError } from "@/lib/admin/qr-api";
import { RateLimitedError } from "@/lib/rate-limit";
import {
  type RoomGateway,
  RoomGatewayProvider,
} from "@/lib/admin/room-gateway";
import { createMockRoomGateway } from "@/lib/admin/room-mock-gateway";
import { AdminHomeFloorPlan } from "./AdminHomeFloorPlan";

const redirectToAdminLogin = vi.hoisted(() => vi.fn());
vi.mock("@/lib/admin/admin-session", () => ({ redirectToAdminLogin }));

afterEach(() => {
  cleanup();
  redirectToAdminLogin.mockClear();
});

/** 층 명단 없이 인원만 주는 게이트웨이(명단 API 실패·이전 서버). 호실을 누르면 호실 명단을 따로 받는다. */
function withoutRoster(gateway: RoomGateway): RoomGateway {
  const floor = gateway.floor;
  gateway.floor = async (floorNumber, date) =>
    (await floor(floorNumber, date)).map((room) => ({
      number: room.number,
      assigned: room.assigned,
      present: room.present,
    }));
  return gateway;
}

function renderWith(gateway: RoomGateway = createMockRoomGateway()) {
  return render(
    <RoomGatewayProvider value={gateway}>
      <AdminHomeFloorPlan />
    </RoomGatewayProvider>,
  );
}

/** 기본 층이 3층이라, 401·402호가 있는 4층 탭을 눌러 4층 전개도가 보일 때까지 기다린다. */
async function renderOnFloorFour(
  gateway: RoomGateway = createMockRoomGateway(),
) {
  renderWith(gateway);
  fireEvent.click(await screen.findByRole("button", { name: "4층" }));
  await screen.findByText("4층 전개도");
}

describe("AdminHomeFloorPlan 이전 화면", () => {
  it("새 층을 받는 동안 남아 있는 이전 층 호실은 누를 수 없다", async () => {
    const gateway = createMockRoomGateway();
    const floor = gateway.floor;
    gateway.floor = (floorNumber, date) =>
      floorNumber === 5 ? new Promise(() => {}) : floor(floorNumber, date);
    await renderOnFloorFour(gateway);

    fireEvent.click(screen.getByRole("button", { name: "5층" }));
    const staleRoom = screen.getByRole("button", { name: /^402/ });
    fireEvent.click(staleRoom);

    expect(staleRoom).toBeDisabled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

/** 전원 출석인 402호를 열어 수동 수정에서 첫 학생을 미출석으로 바꾼 뒤 저장한다. */
async function changeFirstRoomAndSave() {
  fireEvent.click(await screen.findByRole("button", { name: /^402/ }));
  fireEvent.click(await screen.findByRole("button", { name: "수정" }));
  fireEvent.click(screen.getAllByRole("button", { name: "미출석" })[0]);
  fireEvent.click(screen.getByRole("button", { name: "저장" }));
}

describe("AdminHomeFloorPlan 층 현황", () => {
  it("서버가 준 층 현황을 호실 카드와 출석 합계로 보인다", async () => {
    const gateway = createMockRoomGateway();
    gateway.floor = vi.fn().mockResolvedValue([
      { number: "401", assigned: 4, present: 3 },
      { number: "402", assigned: 3, present: 3 },
    ]);
    await renderOnFloorFour(gateway);

    expect(await screen.findByText("3/4명")).toBeInTheDocument();
    expect(screen.getByText("3/3명")).toBeInTheDocument();
    expect(gateway.floor).toHaveBeenCalledWith(4, undefined);
    expect(screen.getByText("4층 전개도")).toBeInTheDocument();
  });

  it("호실이 하나도 없는 층은 빈 상태를 보이고 헤더와 층 탭은 유지한다", async () => {
    const gateway = createMockRoomGateway();
    gateway.floor = vi.fn().mockResolvedValue([]);
    renderWith(gateway);

    expect(await screen.findByText("아직 데이터가 없어요")).toBeInTheDocument();
    expect(screen.getByText("3층 전개도")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "5층" })).toBeInTheDocument();
    expect(
      screen.queryByText("전개도를 불러오지 못했습니다."),
    ).not.toBeInTheDocument();
  });

  it("불러오는 동안은 스켈레톤을 보인다", () => {
    const gateway = createMockRoomGateway();
    gateway.floor = vi.fn(() => new Promise<Room[]>(() => {}));
    renderWith(gateway);

    expect(screen.queryByText("3층 전개도")).not.toBeInTheDocument();
  });

  it("처음에는 3층 전개도를 보인다", async () => {
    const gateway = createMockRoomGateway();
    const floor = vi.spyOn(gateway, "floor");
    renderWith(gateway);

    expect(await screen.findByText("3층 전개도")).toBeInTheDocument();
    expect(floor).toHaveBeenCalledWith(3, undefined);
    expect(screen.getByRole("button", { name: "3층" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("층을 바꾸면 그 층 현황을 다시 받는다", async () => {
    const gateway = createMockRoomGateway();
    const floor = vi.spyOn(gateway, "floor");
    renderWith(gateway);
    await screen.findByText("3층 전개도");

    fireEvent.click(screen.getByRole("button", { name: "5층" }));

    expect(await screen.findByText("5층 전개도")).toBeInTheDocument();
    expect(floor).toHaveBeenLastCalledWith(5, undefined);
  });

  describe("층을 바꿀 때 깜빡이지 않는다", () => {
    afterEach(() => vi.useRealTimers());

    /** 5층 응답을 직접 풀어 줄 수 있는 게이트웨이. 3·4층은 바로 답한다. */
    function gatewayWithSlowFive() {
      const gateway = createMockRoomGateway();
      const ok = gateway.floor;
      const slow: { release: (rooms: Room[]) => void } = {
        release: () => {},
      };
      gateway.floor = vi.fn((floor) =>
        floor === 5
          ? new Promise<Room[]>((resolve) => {
              slow.release = resolve;
            })
          : ok(floor),
      );
      return { gateway, slow };
    }

    it("새 층이 빨리 오면 스켈레톤을 한 번도 보이지 않고 이전 격자가 한 번에 바뀐다", async () => {
      const { gateway } = gatewayWithSlowFive();
      renderWith(gateway);
      await screen.findByText("3층 전개도");

      // 4층은 바로 온다. 누른 직후에도 격자가 비거나 스켈레톤이 되지 않는다.
      fireEvent.click(screen.getByRole("button", { name: "4층" }));
      expect(document.querySelector("[aria-busy='true']")).toBeNull();
      expect(screen.getByRole("button", { name: /^301/ })).toBeInTheDocument();

      expect(await screen.findByText("4층 전개도")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /^401/ })).toBeInTheDocument();
      expect(document.querySelector("[aria-busy='true']")).toBeNull();
    });

    it("새 층이 오기 전에는 이전 층의 제목·합계·격자를 그대로 두고, 오래 걸릴 때만 격자를 스켈레톤으로 바꾼다", async () => {
      const { gateway, slow } = gatewayWithSlowFive();
      renderWith(gateway);
      await screen.findByText("3층 전개도");
      vi.useFakeTimers();

      fireEvent.click(screen.getByRole("button", { name: "5층" }));

      // 누른 직후: 탭만 5층으로 바뀌고 화면은 3층 그대로다.
      expect(screen.getByRole("button", { name: "5층" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      expect(screen.getByText("3층 전개도")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /^301/ })).toBeInTheDocument();
      expect(document.querySelector("[aria-busy='true']")).toBeNull();

      // 오래 걸리면 그제서야 격자만 스켈레톤이고 합계는 `–`다.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(400);
      });
      expect(document.querySelector("[aria-busy='true']")).not.toBeNull();
      expect(screen.getAllByText("–")).toHaveLength(2);
      expect(screen.getByRole("button", { name: "4층" })).toBeInTheDocument();

      await act(async () => {
        slow.release([{ number: "501", assigned: 2, present: 2 }]);
      });
      vi.useRealTimers();

      expect(await screen.findByText("5층 전개도")).toBeInTheDocument();
      expect(screen.getByText("2/2명")).toBeInTheDocument();
      expect(document.querySelector("[aria-busy='true']")).toBeNull();
    });

    it("이미 본 층으로 돌아가면 받는 동안에도 그 층을 바로 보인다", async () => {
      const { gateway } = gatewayWithSlowFive();
      renderWith(gateway);
      await screen.findByText("3층 전개도");
      fireEvent.click(screen.getByRole("button", { name: "4층" }));
      await screen.findByText("4층 전개도");

      // 다시 3층을 누르면 받아 둔 3층 격자가 바로 보인다.
      fireEvent.click(screen.getByRole("button", { name: "3층" }));

      expect(screen.getByText("3층 전개도")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /^301/ })).toBeInTheDocument();
      expect(document.querySelector("[aria-busy='true']")).toBeNull();
    });

    it("느린 이전 층 응답이 늦게 와도 지금 고른 층 현황을 덮어쓰지 않는다", async () => {
      const { gateway, slow } = gatewayWithSlowFive();
      renderWith(gateway);
      await screen.findByText("3층 전개도");

      // 5층을 누른 뒤 응답이 오기 전에 4층으로 바꾼다.
      fireEvent.click(screen.getByRole("button", { name: "5층" }));
      fireEvent.click(screen.getByRole("button", { name: "4층" }));
      expect(await screen.findByText("4층 전개도")).toBeInTheDocument();

      await act(async () => {
        slow.release([{ number: "501", assigned: 9, present: 9 }]);
      });

      expect(screen.getByText("4층 전개도")).toBeInTheDocument();
      expect(screen.queryByText("9/9명")).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: /^401/ })).toBeInTheDocument();
    });
  });

  it("조회에 실패하면 명세 문구를 보여 주고 다시 시도하면 받아 온다", async () => {
    const gateway = createMockRoomGateway();
    const ok = gateway.floor;
    gateway.floor = vi
      .fn()
      .mockRejectedValueOnce(new Error("fail"))
      .mockImplementation(ok);
    renderWith(gateway);

    expect(
      await screen.findByText("전개도를 불러오지 못했습니다."),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "다시 시도" }));

    expect(
      await screen.findByRole("button", { name: /^301/ }),
    ).toBeInTheDocument();
    expect(gateway.floor).toHaveBeenCalledTimes(2);
  });

  it("다른 층 조회에 실패하면 이전 층 합계 대신 `–`를 보인다", async () => {
    const gateway = createMockRoomGateway();
    gateway.floor = async (floor) => {
      if (floor === 4) throw new Error("fail");
      return [{ number: "301", assigned: 4, present: 3, outing: 2 }];
    };
    renderWith(gateway);
    expect(await screen.findByText("외출 2명")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "4층" }));

    expect(
      await screen.findByRole("button", { name: "다시 시도" }),
    ).toBeInTheDocument();
    expect(screen.getAllByText("–")).toHaveLength(2);
    expect(screen.queryByText("외출 2명")).not.toBeInTheDocument();
    expect(screen.getByText("4층 전개도")).toBeInTheDocument();
  });

  it("조회가 429로 막히면 잠시 후 다시 시도 안내를 보이고 다시 시도하면 받아 온다", async () => {
    const gateway = createMockRoomGateway();
    const ok = gateway.floor;
    gateway.floor = vi
      .fn()
      .mockRejectedValueOnce(new RateLimitedError(2000))
      .mockImplementation(ok);
    renderWith(gateway);

    expect(
      await screen.findByText("잠시 후 다시 시도해 주세요."),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("전개도를 불러오지 못했습니다."),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "다시 시도" }));

    expect(
      await screen.findByRole("button", { name: /^301/ }),
    ).toBeInTheDocument();
  });

  it("로그인이 끊겼으면(401) 관리자 로그인으로 보낸다", async () => {
    const gateway = createMockRoomGateway();
    gateway.floor = vi.fn().mockRejectedValue(new AdminUnauthorizedError());
    renderWith(gateway);

    await waitFor(() => expect(redirectToAdminLogin).toHaveBeenCalledTimes(1));
  });
});

describe("AdminHomeFloorPlan 호실 상세", () => {
  it("층 명단이 있으면 다시 요청하지 않고 카드의 명단으로 상세를 연다", async () => {
    const gateway = createMockRoomGateway();
    const students = vi.spyOn(gateway, "students");
    await renderOnFloorFour(gateway);

    fireEvent.click(await screen.findByRole("button", { name: /^402/ }));

    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(students).not.toHaveBeenCalled();
    expect(screen.getByText("402호")).toBeInTheDocument();
  });

  it("호실을 누르면 서버 명단을 받아 상세를 연다", async () => {
    const gateway = withoutRoster(createMockRoomGateway());
    const students = vi.spyOn(gateway, "students");
    await renderOnFloorFour(gateway);

    fireEvent.click(await screen.findByRole("button", { name: /^402/ }));

    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(students).toHaveBeenCalledWith("402", undefined);
    expect(screen.getByText("402호")).toBeInTheDocument();
  });

  it("상세·수정 다이얼로그는 N인실 대신 배정·출석 인원으로 표기한다", async () => {
    const gateway = withoutRoster(createMockRoomGateway());
    // 카드 배정 인원을 아래 3명 명단에 맞춘다.
    gateway.floor = vi
      .fn()
      .mockResolvedValue([{ number: "402", assigned: 3, present: 2 }]);
    gateway.students = vi.fn().mockResolvedValue([
      { studentId: "1", name: "김도현", present: true },
      { studentId: "2", name: "박서연", present: false },
      { studentId: "3", name: "이지후", present: true },
    ]);
    await renderOnFloorFour(gateway);

    fireEvent.click(await screen.findByRole("button", { name: /^402/ }));

    expect(await screen.findByText("배정 3명 · 출석 2명")).toBeInTheDocument();
    expect(screen.queryByText(/인실/)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "수정" }));
    fireEvent.click(screen.getAllByRole("button", { name: "출석" })[1]);

    expect(screen.getByText("배정 3명 · 출석 3명")).toBeInTheDocument();
  });

  it("명단 조회가 429로 막히면 잠시 후 다시 시도 안내를 보이고 상세는 열지 않는다", async () => {
    const gateway = withoutRoster(createMockRoomGateway());
    gateway.students = vi.fn().mockRejectedValue(new RateLimitedError(2000));
    await renderOnFloorFour(gateway);

    fireEvent.click(await screen.findByRole("button", { name: /^402/ }));

    expect(
      await screen.findByText("잠시 후 다시 시도해 주세요."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("명단을 못 받으면 실패 문구를 보이고 상세는 열지 않는다", async () => {
    const gateway = withoutRoster(createMockRoomGateway());
    gateway.students = vi.fn().mockRejectedValue(new Error("fail"));
    await renderOnFloorFour(gateway);

    fireEvent.click(await screen.findByRole("button", { name: /^402/ }));

    expect(
      await screen.findByText("호실 명단을 불러오지 못했습니다."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("AdminHomeFloorPlan 호실 수정", () => {
  it("저장하면 바뀐 학생만 서버에 보내고 안내와 카드 인원을 갱신한다", async () => {
    const gateway = createMockRoomGateway();
    const save = vi.spyOn(gateway, "save");
    await renderOnFloorFour(gateway);

    await changeFirstRoomAndSave();

    expect(
      await screen.findByText("출석 상태를 저장했습니다."),
    ).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0][0]).toBe("402");
    expect(save.mock.calls[0][1]).toHaveLength(1);
    expect(save.mock.calls[0][1][0].present).toBe(false);
    expect(screen.getByRole("button", { name: /^402/ })).toHaveTextContent(
      "3/4명",
    );
  });

  it("명단에서 빠진 학생은 호실 창 인원에 넣고 저장 뒤 층 현황을 다시 받는다", async () => {
    const gateway = createMockRoomGateway();
    const floor = gateway.floor;
    // 402호에 명단에는 없는 외출 중인 출석 학생 1명을 더한다(#425).
    gateway.floor = vi.fn(async (floorNumber, date) =>
      (await floor(floorNumber, date)).map((room) =>
        room.number === "402"
          ? {
              ...room,
              assigned: room.assigned + 1,
              present: room.present + 1,
              outing: (room.outing ?? 0) + 1,
            }
          : room,
      ),
    );
    await renderOnFloorFour(gateway);

    fireEvent.click(await screen.findByRole("button", { name: /^402/ }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("배정 5명 · 출석 5명 · 외출 1명");
    expect(dialog).toHaveTextContent("명단에 없는 학생 1명");
    fireEvent.click(screen.getByRole("button", { name: "수정" }));
    fireEvent.click(screen.getAllByRole("button", { name: "미출석" })[0]);
    const calls = vi.mocked(gateway.floor).mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "저장" }));

    await screen.findByText("출석 상태를 저장했습니다.");
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /^402/ })).toHaveTextContent(
        "4/5명",
      ),
    );
    expect(gateway.floor).toHaveBeenCalledTimes(calls + 1);
    fireEvent.click(screen.getByRole("button", { name: /^402/ }));
    expect(await screen.findByRole("dialog")).toHaveTextContent(
      "배정 5명 · 출석 4명 · 외출 1명",
    );
  });

  it("바꾼 게 없으면 서버에 보내지 않고 안내만 한다", async () => {
    const gateway = createMockRoomGateway();
    const save = vi.spyOn(gateway, "save");
    await renderOnFloorFour(gateway);

    fireEvent.click(await screen.findByRole("button", { name: /^402/ }));
    fireEvent.click(await screen.findByRole("button", { name: "수정" }));
    fireEvent.click(screen.getByRole("button", { name: "저장" }));

    expect(
      await screen.findByText("변경된 내용이 없습니다."),
    ).toBeInTheDocument();
    expect(save).not.toHaveBeenCalled();
  });

  it("저장이 실패하면 실패 문구를 보이고 다이얼로그를 유지한다", async () => {
    const gateway = createMockRoomGateway();
    gateway.save = vi.fn().mockRejectedValue(new Error("fail"));
    await renderOnFloorFour(gateway);

    await changeFirstRoomAndSave();

    expect(
      await screen.findByText(
        "전개도 변경에 실패했습니다. 다시 시도해 주세요.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.queryByText("출석 상태를 저장했습니다.")).toBeNull();
  });

  it("서버가 호실 학생이 아니라고 하면 다이얼로그를 닫고 현황을 다시 받는다", async () => {
    const gateway = createMockRoomGateway();
    gateway.save = vi
      .fn()
      .mockRejectedValue(new RoomApiError(400, "STUDENT_NOT_IN_ROOM"));
    const floor = vi.spyOn(gateway, "floor");
    await renderOnFloorFour(gateway);

    await changeFirstRoomAndSave();

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // 처음 3층, 4층 탭, 그리고 호실 학생이 아니라는 응답 뒤 4층을 다시 받는다.
    await waitFor(() => expect(floor).toHaveBeenCalledTimes(3));
    expect(floor).toHaveBeenLastCalledWith(4, undefined);
  });

  it("저장이 429로 막히면 잠시 후 다시 시도 안내를 보이고 다이얼로그를 유지한다", async () => {
    const gateway = createMockRoomGateway();
    gateway.save = vi.fn().mockRejectedValue(new RateLimitedError(2000));
    await renderOnFloorFour(gateway);

    await changeFirstRoomAndSave();

    expect(
      await screen.findByText("잠시 후 다시 시도해 주세요."),
    ).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("저장 중 로그인이 끊겼으면(401) 관리자 로그인으로 보낸다", async () => {
    const gateway = createMockRoomGateway();
    gateway.save = vi.fn().mockRejectedValue(new AdminUnauthorizedError());
    await renderOnFloorFour(gateway);

    await changeFirstRoomAndSave();

    await waitFor(() => expect(redirectToAdminLogin).toHaveBeenCalledTimes(1));
  });
});

describe("AdminHomeFloorPlan 현황 자동 갱신", () => {
  let visibility: DocumentVisibilityState = "visible";
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => visibility,
  });

  afterEach(() => {
    vi.useRealTimers();
    visibility = "visible";
  });

  /** 3층 301호 출석 인원을 바꿀 수 있는 게이트웨이. */
  function gatewayWithCount() {
    const gateway = createMockRoomGateway();
    const state = { present: 1, fail: false };
    gateway.floor = vi.fn(async () => {
      if (state.fail) throw new Error("network");
      return [{ number: "301", assigned: 4, present: state.present }];
    });
    return { gateway, state };
  }

  async function advance(ms: number) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  }

  it("30초마다 현재 층을 다시 받아 깜빡임 없이 숫자를 바꾼다", async () => {
    const { gateway, state } = gatewayWithCount();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderWith(gateway);
    expect(await screen.findByText("1/4명")).toBeInTheDocument();

    state.present = 3;
    await advance(29_000);
    expect(screen.getByText("1/4명")).toBeInTheDocument();
    await advance(1_000);

    expect(screen.getByText("3/4명")).toBeInTheDocument();
    expect(screen.getByText("3층 전개도")).toBeInTheDocument();
    expect(document.querySelector("[aria-busy='true']")).toBeNull();
  });

  it("탭이 숨겨진 동안은 받지 않고, 돌아오면 바로 받는다", async () => {
    const { gateway, state } = gatewayWithCount();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderWith(gateway);
    await screen.findByText("1/4명");
    const calls = vi.mocked(gateway.floor).mock.calls.length;

    visibility = "hidden";
    document.dispatchEvent(new Event("visibilitychange"));
    await advance(90_000);
    expect(gateway.floor).toHaveBeenCalledTimes(calls);

    state.present = 2;
    visibility = "visible";
    document.dispatchEvent(new Event("visibilitychange"));
    await advance(0);
    expect(gateway.floor).toHaveBeenCalledTimes(calls + 1);
    expect(screen.getByText("2/4명")).toBeInTheDocument();
  });

  it("저장 전에 출발한 갱신 응답이 늦게 와도 저장한 값을 되돌리지 않는다(#432)", async () => {
    const gateway = createMockRoomGateway();
    const floor = gateway.floor;
    const stale = await floor(3);
    let hold = false;
    let respond = () => {};
    gateway.floor = (floorNumber, date) =>
      hold
        ? new Promise((resolve) => (respond = () => resolve(stale)))
        : floor(floorNumber, date);
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderWith(gateway);
    const room = await screen.findByRole("button", { name: /^302/ });
    const before = room.textContent;

    hold = true;
    await advance(30_000);
    fireEvent.click(room);
    fireEvent.click(await screen.findByRole("button", { name: "수정" }));
    fireEvent.click(screen.getAllByRole("button", { name: "미출석" })[0]);
    fireEvent.click(screen.getByRole("button", { name: "저장" }));
    await screen.findByText("출석 상태를 저장했습니다.");
    const saved = screen.getByRole("button", { name: /^302/ }).textContent;
    expect(saved).not.toBe(before);

    await act(async () => respond());

    expect(screen.getByRole("button", { name: /^302/ }).textContent).toBe(
      saved,
    );
  });

  it("층을 다시 눌러 출발한 조회가 저장보다 늦게 와도 저장한 값을 되돌리지 않는다(#432)", async () => {
    const gateway = createMockRoomGateway();
    const floor = gateway.floor;
    const stale = await floor(3);
    let hold = false;
    let respond = () => {};
    gateway.floor = (floorNumber, date) => {
      if (!hold) return floor(floorNumber, date);
      hold = false;
      return new Promise((resolve) => (respond = () => resolve(stale)));
    };
    renderWith(gateway);
    await screen.findByRole("button", { name: /^302/ });
    fireEvent.click(screen.getByRole("button", { name: "4층" }));
    await screen.findByText("4층 전개도");

    hold = true;
    fireEvent.click(screen.getByRole("button", { name: "3층" }));
    fireEvent.click(screen.getByRole("button", { name: /^302/ }));
    fireEvent.click(await screen.findByRole("button", { name: "수정" }));
    fireEvent.click(screen.getAllByRole("button", { name: "미출석" })[0]);
    fireEvent.click(screen.getByRole("button", { name: "저장" }));
    await screen.findByText("출석 상태를 저장했습니다.");
    const saved = screen.getByRole("button", { name: /^302/ }).textContent;

    await act(async () => respond());

    expect(screen.getByRole("button", { name: /^302/ }).textContent).toBe(
      saved,
    );
  });

  it("갱신이 실패하면 이전 값을 두고 안내 없이 다음 주기에 다시 받는다", async () => {
    const { gateway, state } = gatewayWithCount();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderWith(gateway);
    await screen.findByText("1/4명");

    state.fail = true;
    await advance(30_000);
    expect(screen.getByText("1/4명")).toBeInTheDocument();
    expect(
      screen.queryByText("전개도를 불러오지 못했습니다."),
    ).not.toBeInTheDocument();

    state.fail = false;
    state.present = 4;
    await advance(30_000);
    expect(screen.getByText("4/4명")).toBeInTheDocument();
  });

  it("호실 상세가 열려 있는 동안 뒤 현황이 바뀌어도 다이얼로그 내용은 그대로다", async () => {
    const { gateway, state } = gatewayWithCount();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderWith(gateway);
    fireEvent.click(await screen.findByRole("button", { name: /^301/ }));
    const dialog = await screen.findByRole("dialog");
    const before = dialog.textContent;

    state.present = 3;
    await advance(30_000);

    expect(screen.getByText("3/4명")).toBeInTheDocument();
    expect(screen.getByRole("dialog").textContent).toBe(before);
  });
});

describe("AdminHomeFloorPlan 날짜 선택", () => {
  it("지난 날짜를 고르면 그날 현황을 날짜와 함께 받고 수정 버튼 없이 조회만 한다", async () => {
    const gateway = createMockRoomGateway();
    const floor = vi.spyOn(gateway, "floor");
    renderWith(gateway);
    fireEvent.click(await screen.findByRole("button", { name: /^날짜 선택/ }));
    fireEvent.click(screen.getByRole("button", { name: "이전 달" }));
    fireEvent.click(screen.getByRole("button", { name: /^\d+년 \d+월 1일$/ }));

    await waitFor(() =>
      expect(floor).toHaveBeenLastCalledWith(
        3,
        expect.stringMatching(/^\d{4}-\d{2}-01$/),
      ),
    );
    fireEvent.click(await screen.findByRole("button", { name: /^301/ }));
    expect(await screen.findByText(/^배정/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "수정" })).toBeNull();
  });

  it("오늘을 보는 채로 08:00을 넘기면 새 운영일로 따라가고, 고른 지난 날짜는 그대로 둔다", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      // 2026-10-30 07:50 KST = 10-29 운영일
      vi.setSystemTime(new Date("2026-10-29T22:50:00Z"));
      const gateway = createMockRoomGateway();
      const floor = vi.spyOn(gateway, "floor");
      renderWith(gateway);
      await screen.findByRole("button", {
        name: /^날짜 선택, 지금 2026.10.29/,
      });
      vi.setSystemTime(new Date("2026-10-29T23:10:00Z"));
      fireEvent.click(screen.getByRole("button", { name: "4층" }));
      await screen.findByRole("button", {
        name: /^날짜 선택, 지금 2026.10.30/,
      });
      expect(floor).toHaveBeenLastCalledWith(4, undefined);
    } finally {
      vi.useRealTimers();
    }
  });

  it("지난 날짜 조회가 실패해도 날짜 선택이 남아 오늘로 돌아올 수 있다", async () => {
    const gateway = createMockRoomGateway();
    const base = gateway.floor;
    gateway.floor = vi.fn((floor, date) =>
      date ? Promise.reject(new Error("boom")) : base(floor, date),
    );
    renderWith(gateway);
    fireEvent.click(await screen.findByRole("button", { name: /^날짜 선택/ }));
    fireEvent.click(screen.getByRole("button", { name: "이전 달" }));
    fireEvent.click(screen.getByRole("button", { name: /^\d+년 \d+월 1일$/ }));
    expect(
      await screen.findByText("전개도를 불러오지 못했습니다."),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^날짜 선택/ }));
    fireEvent.click(screen.getByRole("button", { name: "다음 달" }));
    // 고를 수 있는 마지막 날이 오늘 운영일이다.
    const today = screen
      .getAllByRole("button", { name: /^\d+년 \d+월 \d+일$/ })
      .filter((button) => !(button as HTMLButtonElement).disabled)
      .at(-1)!;
    fireEvent.click(today);
    expect(
      await screen.findByRole("button", { name: /^302/ }),
    ).toBeInTheDocument();
    expect(gateway.floor).toHaveBeenLastCalledWith(3, undefined);
  });

  it("날짜를 바꾸면 새 현황이 올 때까지 이전 격자를 그대로 두고 스켈레톤·빈 상태로 깜빡이지 않는다", async () => {
    const gateway = createMockRoomGateway();
    const base = gateway.floor;
    let release: () => void = () => {};
    gateway.floor = vi.fn((floor, date) =>
      date
        ? new Promise<Room[]>((resolve) => {
            release = () =>
              resolve([{ number: "301", assigned: 4, present: 1 }]);
          })
        : base(floor, date),
    );
    renderWith(gateway);
    fireEvent.click(await screen.findByRole("button", { name: /^날짜 선택/ }));
    fireEvent.click(screen.getByRole("button", { name: "이전 달" }));
    fireEvent.click(screen.getByRole("button", { name: /^\d+년 \d+월 1일$/ }));

    // 새 날짜가 오기 전: 이전(오늘) 격자와 제목이 남아 있다.
    expect(screen.getByRole("button", { name: /^302/ })).toBeInTheDocument();
    expect(screen.getByText("3층 전개도")).toBeInTheDocument();
    await act(async () => release());
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: /^302/ })).toBeNull(),
    );
    expect(screen.getByRole("button", { name: /^301/ })).toBeInTheDocument();
  });
});

describe("AdminHomeFloorPlan 외출 (#413)", () => {
  it("층 합계에 외출 인원을 더하고 외출 중인 학생 이름을 외출로 보인다", async () => {
    await renderOnFloorFour();

    // 목업 4층은 403·409·415·421호에 외출 중인 학생이 한 명씩 있다.
    expect(await screen.findByText("외출 4명")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^403/ })).toHaveTextContent(
      "외출",
    );
  });

  it("수정에서 출석 학생을 외출로 바꾸면 출석 저장 없이 외출만 저장하고 카드에 반영한다", async () => {
    const gateway = createMockRoomGateway();
    const save = vi.spyOn(gateway, "save");
    const saveOuting = vi.spyOn(gateway, "saveOuting");
    await renderOnFloorFour(gateway);

    fireEvent.click(await screen.findByRole("button", { name: /^402/ }));
    fireEvent.click(await screen.findByRole("button", { name: "수정" }));
    fireEvent.click(screen.getAllByRole("button", { name: "외출" })[0]);
    expect(screen.getByText(/외출 1명/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "저장" }));

    expect(
      await screen.findByText("출석 상태를 저장했습니다."),
    ).toBeInTheDocument();
    expect(save).not.toHaveBeenCalled();
    expect(saveOuting).toHaveBeenCalledTimes(1);
    expect(saveOuting.mock.calls[0][0]).toBe("402");
    expect(saveOuting.mock.calls[0][1]).toEqual([
      { studentId: expect.any(String), outing: true },
    ]);
    expect(screen.getByRole("button", { name: /^402/ })).toHaveTextContent(
      "4/4명",
    );
    expect(screen.getByRole("button", { name: /^402/ })).toHaveTextContent(
      "외출",
    );
  });

  it("외출 중인 학생을 미출석으로 바꾸면 출석만 저장한다(서버가 외출도 끈다)", async () => {
    const gateway = createMockRoomGateway();
    const save = vi.spyOn(gateway, "save");
    const saveOuting = vi.spyOn(gateway, "saveOuting");
    await renderOnFloorFour(gateway);

    fireEvent.click(await screen.findByRole("button", { name: /^403/ }));
    expect(await screen.findByText(/외출 1명/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "수정" }));
    const outingButton = screen
      .getAllByRole("button", { name: "외출" })
      .find((button) => button.getAttribute("aria-pressed") === "true");
    const row = outingButton!.closest("div.flex.w-full") as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: "미출석" }));
    fireEvent.click(screen.getByRole("button", { name: "저장" }));

    expect(
      await screen.findByText("출석 상태를 저장했습니다."),
    ).toBeInTheDocument();
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0][1][0].present).toBe(false);
    expect(saveOuting).not.toHaveBeenCalled();
  });
});

describe("AdminHomeFloorPlan 08:00 경계 (#418)", () => {
  afterEach(() => {
    vi.useRealTimers();
    syncServerClock(new Date().toUTCString());
  });

  // 2026-10-30 07:59 KST(10-29 운영일)와 08:01 KST
  const BEFORE = new Date("2026-10-29T22:59:00Z");
  const AFTER = new Date("2026-10-29T23:01:00Z");

  async function openEdit(gateway: RoomGateway) {
    await renderOnFloorFour(gateway);
    fireEvent.click(await screen.findByRole("button", { name: /^402/ }));
    fireEvent.click(await screen.findByRole("button", { name: "수정" }));
    fireEvent.click(screen.getAllByRole("button", { name: "미출석" })[0]);
  }

  it("닫은 창의 외출을 08:00이 지나 못 보내면 호실을 붙여 알린다", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(BEFORE);
    const gateway = createMockRoomGateway();
    let finish = () => {};
    gateway.save = vi.fn(
      () => new Promise<void>((resolve) => (finish = resolve)),
    );
    const saveOuting = vi.spyOn(gateway, "saveOuting");
    await openEdit(gateway);
    fireEvent.click(screen.getAllByRole("button", { name: "외출" })[1]);
    fireEvent.click(screen.getByRole("button", { name: "저장" }));
    fireEvent.click(screen.getByRole("button", { name: "닫기" }));

    vi.setSystemTime(AFTER);
    await act(async () => finish());

    expect(
      await screen.findByText(
        "402호: 운영일이 바뀌어 외출 상태는 저장하지 않았습니다.",
      ),
    ).toBeInTheDocument();
    expect(saveOuting).not.toHaveBeenCalled();
  });

  it("저장 요청에 창을 연 운영일을 보낸다", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(BEFORE);
    const gateway = createMockRoomGateway();
    const save = vi.spyOn(gateway, "save");
    const saveOuting = vi.spyOn(gateway, "saveOuting");
    await openEdit(gateway);
    fireEvent.click(screen.getAllByRole("button", { name: "외출" })[1]);

    fireEvent.click(screen.getByRole("button", { name: "저장" }));

    await screen.findByText("출석 상태를 저장했습니다.");
    expect(save.mock.calls[0][2]).toBe("2026-10-29");
    expect(saveOuting.mock.calls[0][2]).toBe("2026-10-29");
  });

  it("기기 시계가 빨라도 서버의 운영일로 저장한다", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(AFTER);
    syncServerClock(BEFORE.toUTCString());
    const gateway = createMockRoomGateway();
    const save = vi.spyOn(gateway, "save");
    await openEdit(gateway);

    fireEvent.click(screen.getByRole("button", { name: "저장" }));

    await screen.findByText("출석 상태를 저장했습니다.");
    expect(save.mock.calls[0][2]).toBe("2026-10-29");
  });

  it("08:00이 지난 뒤 저장하면 보내지 않고 창을 닫는다", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(BEFORE);
    const gateway = createMockRoomGateway();
    const save = vi.spyOn(gateway, "save");
    await openEdit(gateway);

    vi.setSystemTime(AFTER);
    fireEvent.click(screen.getByRole("button", { name: "저장" }));

    expect(
      await screen.findByText("운영일이 바뀌어 호실 창을 닫았습니다."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(save).not.toHaveBeenCalled();
  });

  it("출석 저장 중 08:00이 지나면 외출은 보내지 않는다", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(BEFORE);
    const gateway = createMockRoomGateway();
    gateway.save = vi.fn(async () => {
      vi.setSystemTime(AFTER);
    });
    const saveOuting = vi.spyOn(gateway, "saveOuting");
    await openEdit(gateway);
    fireEvent.click(screen.getAllByRole("button", { name: "외출" })[1]);

    fireEvent.click(screen.getByRole("button", { name: "저장" }));

    expect(
      await screen.findByText("운영일이 바뀌어 호실 창을 닫았습니다."),
    ).toBeInTheDocument();
    expect(gateway.save).toHaveBeenCalledTimes(1);
    expect(saveOuting).not.toHaveBeenCalled();
  });

  it("창을 연 채 08:00이 지나면 저절로 닫고 새 운영일 현황을 받는다", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(BEFORE);
    const gateway = createMockRoomGateway();
    const floor = vi.spyOn(gateway, "floor");
    await openEdit(gateway);
    const calls = floor.mock.calls.length;

    vi.setSystemTime(AFTER);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(floor.mock.calls.length).toBeGreaterThan(calls);
    expect(
      screen.getByRole("button", { name: /^날짜 선택, 지금 2026.10.30/ }),
    ).toBeInTheDocument();
  });
});

describe("AdminHomeFloorPlan 늦게 온 저장 응답 (#424)", () => {
  async function saveThenEditAnotherRoom() {
    const gateway = createMockRoomGateway();
    const finishers: Array<() => void> = [];
    const save = vi.fn(
      () => new Promise<void>((resolve) => finishers.push(resolve)),
    );
    gateway.save = save;
    await renderOnFloorFour(gateway);
    await changeFirstRoomAndSave();
    fireEvent.click(screen.getByRole("button", { name: "닫기" }));
    fireEvent.click(screen.getByRole("button", { name: /^401/ }));
    fireEvent.click(await screen.findByRole("button", { name: "수정" }));
    const finishAll = () =>
      act(async () => finishers.forEach((finish) => finish()));
    return { save, finishAll };
  }

  it("다른 호실 창을 닫지 않는다", async () => {
    const { finishAll } = await saveThenEditAnotherRoom();

    await finishAll();

    expect(screen.getByRole("dialog")).toHaveTextContent("401");
  });

  it("다른 호실을 저장하는 중에도 저장을 무시하지 않는다", async () => {
    const { save, finishAll } = await saveThenEditAnotherRoom();

    for (const button of screen.getAllByRole("button", { name: "미출석" }))
      fireEvent.click(button);
    fireEvent.click(screen.getByRole("button", { name: "저장" }));

    expect(save).toHaveBeenCalledTimes(2);
    await finishAll();
  });
});

describe("AdminHomeFloorPlan 저장 중 (#424)", () => {
  function delayedSave() {
    const gateway = createMockRoomGateway();
    let fail: (error: Error) => void = () => {};
    const save = vi.fn(
      () => new Promise<void>((_resolve, reject) => (fail = reject)),
    );
    gateway.save = save;
    return {
      gateway,
      save,
      fail: (error: Error) => act(async () => fail(error)),
    };
  }

  it("저장 중인 호실은 다시 열지 않는다", async () => {
    const { gateway, fail } = delayedSave();
    await renderOnFloorFour(gateway);
    await changeFirstRoomAndSave();
    fireEvent.click(screen.getByRole("button", { name: "닫기" }));

    fireEvent.click(screen.getByRole("button", { name: /^402/ }));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(
      await screen.findByText("저장 중입니다. 잠시 후 다시 눌러 주세요."),
    ).toBeInTheDocument();
    await fail(new Error("network"));
  });

  it("늦게 온 실패는 호실을 붙여 알리고 다른 호실 창은 둔다", async () => {
    const { gateway, fail } = delayedSave();
    await renderOnFloorFour(gateway);
    await changeFirstRoomAndSave();
    fireEvent.click(screen.getByRole("button", { name: "닫기" }));
    fireEvent.click(screen.getByRole("button", { name: /^401/ }));
    await screen.findByRole("dialog");

    await fail(new RoomApiError(409, "STUDENT_NOT_IN_ROOM"));

    expect(
      await screen.findByText(
        "402호: 전개도 변경에 실패했습니다. 다시 시도해 주세요.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toHaveTextContent("401");
  });
});

describe("AdminHomeFloorPlan 저장 중 화면 이동 (#424)", () => {
  it("다녀와도 막고, 저장이 끝나면 저장한 상태로 연다", async () => {
    const gateway = createMockRoomGateway();
    const realSave = gateway.save;
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    gateway.save = async (...args) => {
      await gate;
      return realSave(...args);
    };
    await renderOnFloorFour(gateway);
    await changeFirstRoomAndSave();
    cleanup();
    await renderOnFloorFour(gateway);

    fireEvent.click(screen.getByRole("button", { name: /^402/ }));
    expect(screen.queryByRole("dialog")).toBeNull();

    await act(async () => release());
    fireEvent.click(screen.getByRole("button", { name: /^402/ }));
    fireEvent.click(await screen.findByRole("button", { name: "수정" }));
    // 첫 학생이 미출석으로 보이면 같은 값을 다시 눌러도 바뀐 것이 없다.
    fireEvent.click(screen.getAllByRole("button", { name: "미출석" })[0]);
    fireEvent.click(screen.getByRole("button", { name: "저장" }));

    expect(
      await screen.findByText("변경된 내용이 없습니다."),
    ).toBeInTheDocument();
  });
});
