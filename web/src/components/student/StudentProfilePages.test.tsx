import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { ROOM_ROSTER_REFRESH_MS, StudentMain } from "./StudentMain";
import { StudentMyPage } from "./StudentMyPage";

const { replace, push } = vi.hoisted(() => ({
  replace: vi.fn(),
  push: vi.fn(),
}));
vi.mock("next/navigation", () => {
  const router = { replace, push };
  return { useRouter: () => router, usePathname: () => "/main" };
});
vi.mock("next/font/google", () => ({
  Roboto_Mono: () => ({ className: "mono" }),
}));

const STUDENT = {
  studentId: 1234,
  grade: 2,
  classNumber: 4,
  number: 5,
  studentNumber: 2405,
  dormitoryRoom: 412,
  dormitoryFloor: 4,
};

const ROSTER = [
  {
    student_name: "홍길동",
    student_class: 4,
    student_number: 2405,
    attended: true,
  },
  {
    student_name: "고길동",
    student_class: 4,
    student_number: 2412,
    attended: false,
  },
];

type Reply = { status: number; body?: unknown };

const FACE_ENROLLED = {
  status: "REGISTERED",
  consented: true,
  eligible: true,
  enrolled: true,
};
const toResponse = ({ status, body }: Reply) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status });

const NOT_ACTIVE = { dormitory: false, studyRoom: false };

/** 본인 정보·호실 명단·출석 진행 여부 응답을 정한다. 읽지 않은 알림은 없음으로 답한다. 진행 여부는 부를 때마다 차례로 쓰고 마지막 값을 되풀이한다. */
function mockMe(
  status: number,
  body?: unknown,
  roster: Reply | Reply[] | "pending" = { status: 200, body: ROSTER },
  face: Reply = { status: 200, body: FACE_ENROLLED },
  active: Reply[] = [{ status: 200, body: NOT_ACTIVE }],
) {
  const activeQueue = [...active];
  const rosterQueue = roster === "pending" ? [] : [roster].flat();
  const fetchMock = vi.fn(async (...[url]: [string, RequestInit?]) => {
    if (url === "/api/v1/auth/me") return toResponse({ status, body });
    if (url === "/api/v1/face/me") return toResponse(face);
    if (url === "/api/v1/attendance/active") {
      return toResponse(
        activeQueue.length > 1 ? activeQueue.shift()! : activeQueue[0],
      );
    }
    if (url.startsWith("/api/v1/room/student")) {
      return roster === "pending"
        ? new Promise<Response>(() => {})
        : toResponse(
            rosterQueue.length > 1 ? rosterQueue.shift()! : rosterQueue[0],
          );
    }
    return new Response(JSON.stringify({ hasUnread: false }));
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const me = (student: unknown = STUDENT) => ({
  name: "홍길동",
  role: "STUDENT",
  consented: true,
  student,
});

/** 핸드폰 홈 머리(사이드바 프로필과 구분해서 찾는다) */
const homeHeader = () => screen.getByRole("banner");

afterEach(() => {
  replace.mockReset();
  push.mockReset();
  vi.unstubAllGlobals();
});

describe("StudentMain 본인 정보", () => {
  it("머리에 서버의 학번·이름·층을, 카드에 층·호실을 보여 준다", async () => {
    mockMe(200, me());
    render(<StudentMain />);

    expect(
      await within(homeHeader()).findByText("2405 · 홍길동"),
    ).toBeInTheDocument();
    expect(within(homeHeader()).getByText("기숙사 4층")).toBeInTheDocument();
    const card = screen.getByRole("region", { name: "내 호실" });
    expect(within(card).getByText("기숙사 4층")).toBeInTheDocument();
    expect(within(card).getByText("412")).toBeInTheDocument();
  });

  it("본인 호실 명단과 오늘 기숙사 입소 출석을 이름순으로 보여 준다", async () => {
    const fetchMock = mockMe(200, me());
    render(<StudentMain />);

    const card = screen.getByRole("region", { name: "내 호실" });
    expect(
      await within(card).findByText("2인실 · 1명 출석"),
    ).toBeInTheDocument();
    // 이름순 번호: 고길동 1번(미출석), 홍길동 2번(출석)
    expect(card).toHaveTextContent("고길동1번 · 미출석");
    expect(card).toHaveTextContent("홍길동2번 · 출석");
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/v1/room/student?dormitoryRoom=412&purpose=DORMITORY",
      { credentials: "include" },
    );
  });

  it("명단을 받기 전에는 인원 줄을 비워 둔다", async () => {
    mockMe(200, me(), "pending");
    render(<StudentMain />);

    const card = screen.getByRole("region", { name: "내 호실" });
    expect(await within(card).findByText("412")).toBeInTheDocument();
    expect(within(card).queryByText(/인실/)).not.toBeInTheDocument();
  });

  it("명단을 받지 못하면 서버 오류 문구를 보여 준다", async () => {
    mockMe(200, me(), { status: 500 });
    render(<StudentMain />);

    expect(
      await screen.findByText("서버와 연결이 원활하지 않습니다."),
    ).toBeInTheDocument();
  });

  it("받기 전에는 mock 값을 보여 주지 않는다", () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise(() => {})),
    );
    render(<StudentMain />);

    expect(screen.queryByText(/김도현/)).not.toBeInTheDocument();
    expect(within(homeHeader()).queryByText(/·/)).not.toBeInTheDocument();
    expect(within(homeHeader()).queryByText(/기숙사/)).not.toBeInTheDocument();
  });

  it("호실이 배정되지 않았으면 빈 상태를 보여 준다", async () => {
    mockMe(200, me({ ...STUDENT, dormitoryRoom: null, dormitoryFloor: null }));
    render(<StudentMain />);

    expect(await screen.findByText("배정된 호실이 없어요")).toBeInTheDocument();
    expect(within(homeHeader()).getByText("기숙사")).toBeInTheDocument();
    expect(
      screen.queryByRole("region", { name: "내 호실" }),
    ).not.toBeInTheDocument();
  });

  it("학생 정보가 없는 계정이면 학생 전용 안내", async () => {
    mockMe(200, me(null));
    render(<StudentMain />);

    expect(
      await screen.findByText("학생 계정만 이용할 수 있어요"),
    ).toBeInTheDocument();
  });

  it("로그인하지 않았으면 로그인 화면으로 간다", async () => {
    mockMe(401);
    render(<StudentMain />);

    await waitFor(() => expect(replace).toHaveBeenCalledWith("/login"));
  });

  it("받지 못하면 서버 오류 문구를 보여 준다", async () => {
    mockMe(500);
    render(<StudentMain />);

    expect(
      await screen.findByText("서버와 연결이 원활하지 않습니다."),
    ).toBeInTheDocument();
  });
});

describe("StudentMain 출석 진행 여부(#357)", () => {
  const activeStatus = () =>
    within(screen.getByRole("main")).findByRole("status");

  it("출석을 받는 중이면 받는 용도와 함께 알린다", async () => {
    mockMe(200, me(), undefined, undefined, [
      { status: 200, body: { dormitory: true, studyRoom: false } },
    ]);
    render(<StudentMain />);

    expect(await activeStatus()).toHaveTextContent(
      "지금 출석을 받고 있어요 · 기숙사",
    );
  });

  it("두 용도 모두 받는 중이면 둘 다 보인다", async () => {
    mockMe(200, me(), undefined, undefined, [
      { status: 200, body: { dormitory: true, studyRoom: true } },
    ]);
    render(<StudentMain />);

    expect(await activeStatus()).toHaveTextContent(
      "지금 출석을 받고 있어요 · 기숙사·자습실",
    );
  });

  it("받는 중이 아니면 받고 있지 않다고 알린다", async () => {
    mockMe(200, me());
    render(<StudentMain />);

    expect(await activeStatus()).toHaveTextContent(
      "지금은 출석을 받고 있지 않아요",
    );
  });

  it("받지 못하면 틀린 상태를 보이지 않도록 아무 것도 보이지 않는다", async () => {
    const fetchMock = mockMe(200, me(), undefined, undefined, [
      { status: 500 },
    ]);
    render(<StudentMain />);

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith("/api/v1/attendance/active", {
        credentials: "include",
      }),
    );
    expect(
      within(screen.getByRole("main")).queryByRole("status"),
    ).not.toBeInTheDocument();
  });

  it("화면으로 돌아오면 다시 받아 바뀐 상태를 보인다", async () => {
    mockMe(200, me(), undefined, undefined, [
      { status: 200, body: NOT_ACTIVE },
      { status: 200, body: { dormitory: true, studyRoom: false } },
    ]);
    render(<StudentMain />);
    expect(await activeStatus()).toHaveTextContent("받고 있지 않아요");

    document.dispatchEvent(new Event("visibilitychange"));

    await waitFor(() =>
      expect(screen.getByRole("main")).toHaveTextContent(
        "지금 출석을 받고 있어요 · 기숙사",
      ),
    );
  });

  it("학생이 아닌 계정은 조회하지 않는다", async () => {
    const fetchMock = mockMe(200, me(null));
    render(<StudentMain />);

    expect(
      await screen.findByText("학생 계정만 이용할 수 있어요"),
    ).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalledWith(
      "/api/v1/attendance/active",
      expect.anything(),
    );
  });
});

describe("StudentMain 호실 출석 다시 조회(#422)", () => {
  const ALL_PRESENT = ROSTER.map((mate) => ({ ...mate, attended: true }));

  afterEach(() => {
    vi.useRealTimers();
  });

  it("화면으로 돌아오면 다시 받아 바뀐 출석을 보인다", async () => {
    mockMe(200, me(), [
      { status: 200, body: ROSTER },
      { status: 200, body: ALL_PRESENT },
    ]);
    render(<StudentMain />);
    expect(await screen.findByText("2인실 · 1명 출석")).toBeInTheDocument();

    document.dispatchEvent(new Event("visibilitychange"));

    expect(await screen.findByText("2인실 · 2명 출석")).toBeInTheDocument();
  });

  it("화면을 켜 두면 30초 뒤 다시 받는다", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    mockMe(200, me(), [
      { status: 200, body: ROSTER },
      { status: 200, body: ALL_PRESENT },
    ]);
    render(<StudentMain />);
    expect(await screen.findByText("2인실 · 1명 출석")).toBeInTheDocument();

    await act(() => vi.advanceTimersByTimeAsync(ROOM_ROSTER_REFRESH_MS));

    expect(await screen.findByText("2인실 · 2명 출석")).toBeInTheDocument();
  });

  it("다시 조회에 실패하면 이전 출석 상태를 남기지 않는다", async () => {
    mockMe(200, me(), [{ status: 200, body: ROSTER }, { status: 500 }]);
    render(<StudentMain />);
    expect(await screen.findByText("2인실 · 1명 출석")).toBeInTheDocument();

    document.dispatchEvent(new Event("visibilitychange"));

    await waitFor(() =>
      expect(screen.queryByText("2인실 · 1명 출석")).not.toBeInTheDocument(),
    );
  });

  it("조회에 실패하면 다시 시도를 눌러 다시 받는다", async () => {
    mockMe(200, me(), [{ status: 500 }, { status: 200, body: ROSTER }]);
    render(<StudentMain />);

    fireEvent.click(await screen.findByRole("button", { name: "다시 시도" }));

    expect(await screen.findByText("2인실 · 1명 출석")).toBeInTheDocument();
  });
});

describe("StudentMain 얼굴 등록 확인", () => {
  const faceCalls = (fetchMock: ReturnType<typeof mockMe>) =>
    fetchMock.mock.calls.filter(([url]) => url === "/api/v1/face/me");

  it("얼굴을 등록하지 않은 학생은 얼굴 등록 화면으로 보낸다", async () => {
    mockMe(200, me(), undefined, {
      status: 200,
      body: { ...FACE_ENROLLED, status: "NOT_REGISTERED", enrolled: false },
    });
    render(<StudentMain />);

    await waitFor(() => expect(replace).toHaveBeenCalledWith("/face"));
  });

  it("이미 등록한 학생은 홈에 머문다", async () => {
    const fetchMock = mockMe(200, me());
    render(<StudentMain />);

    await waitFor(() => expect(faceCalls(fetchMock)).toHaveLength(1));
    await screen.findByText("2인실 · 1명 출석");

    expect(replace).not.toHaveBeenCalled();
  });

  it("등록 대상이 아니면(호실 미배정 등) 등록하지 않았어도 보내지 않는다", async () => {
    const fetchMock = mockMe(200, me(), undefined, {
      status: 200,
      body: { ...FACE_ENROLLED, eligible: false, enrolled: false },
    });
    render(<StudentMain />);

    await waitFor(() => expect(faceCalls(fetchMock)).toHaveLength(1));
    await screen.findByText("2인실 · 1명 출석");

    expect(replace).not.toHaveBeenCalled();
  });

  it("등록 상태 조회가 실패하면 홈을 막지 않는다", async () => {
    const fetchMock = mockMe(200, me(), undefined, { status: 500 });
    render(<StudentMain />);

    await waitFor(() => expect(faceCalls(fetchMock)).toHaveLength(1));
    await screen.findByText("2인실 · 1명 출석");

    expect(replace).not.toHaveBeenCalled();
  });

  it("학생 정보가 없는 계정은 얼굴 등록 상태를 묻지 않는다", async () => {
    const fetchMock = mockMe(200, me(null));
    render(<StudentMain />);

    await screen.findByText("학생 계정만 이용할 수 있어요");

    expect(faceCalls(fetchMock)).toHaveLength(0);
  });
});

describe("StudentMyPage 본인 정보", () => {
  it("서버의 이름과 학번·층·호실을 보여 준다", async () => {
    mockMe(200, me());
    render(<StudentMyPage />);

    const main = screen.getByRole("main");
    expect(await within(main).findByText("홍길동")).toBeInTheDocument();
    expect(
      within(main).getByText("2405 · 기숙사 4층 412호"),
    ).toBeInTheDocument();
  });

  it("봉사 활동 아래에 얼굴 재설정 메뉴가 있다", async () => {
    mockMe(200, me());
    render(<StudentMyPage />);

    const main = screen.getByRole("main");
    const volunteer = await within(main).findByRole("link", {
      name: /봉사 활동/,
    });
    const reset = within(main).getByRole("button", { name: /얼굴 재설정/ });

    // 메뉴 순서: 봉사 활동 다음이 얼굴 재설정이다(Figma 6:2·227:2).
    expect(
      volunteer.compareDocumentPosition(reset) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("얼굴 재설정은 확인 창을 먼저 띄우고, 취소하면 머물고 다시 등록하면 촬영 화면으로 간다(#356)", async () => {
    mockMe(200, me());
    render(<StudentMyPage />);

    const main = screen.getByRole("main");
    fireEvent.click(
      await within(main).findByRole("button", { name: /얼굴 재설정/ }),
    );
    expect(
      screen.getByRole("dialog", { name: "얼굴을 다시 등록할까요?" }),
    ).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "취소" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();

    fireEvent.click(within(main).getByRole("button", { name: /얼굴 재설정/ }));
    fireEvent.click(screen.getByRole("button", { name: "다시 등록" }));
    expect(push).toHaveBeenCalledWith("/face?reset=1");
  });

  it.each([
    ["핸드폰 마이페이지", () => screen.getByRole("main")],
    ["노트북 사이드바", () => screen.getByRole("complementary")],
  ])(
    "%s 로그아웃은 확인 창을 먼저 띄우고, 취소하면 그대로, 로그아웃을 누르면 로그아웃한다(#356)",
    async (_, area) => {
      const fetchMock = mockMe(200, me());
      const logoutCalls = () =>
        fetchMock.mock.calls.filter(([url]) => url === "/api/v1/auth/logout");
      render(<StudentMyPage />);
      await screen.findAllByText("홍길동");

      fireEvent.click(within(area()).getByRole("button", { name: "로그아웃" }));
      const dialog = screen.getByRole("dialog", { name: "로그아웃할까요?" });

      fireEvent.click(within(dialog).getByRole("button", { name: "취소" }));
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(logoutCalls()).toHaveLength(0);
      expect(replace).not.toHaveBeenCalledWith("/login");

      fireEvent.click(within(area()).getByRole("button", { name: "로그아웃" }));
      fireEvent.click(
        within(screen.getByRole("dialog")).getByRole("button", {
          name: "로그아웃",
        }),
      );
      await waitFor(() => expect(replace).toHaveBeenCalledWith("/login"));
      expect(logoutCalls()).toHaveLength(1);
    },
  );

  it("로그아웃에 실패하면 확인 창에 머물며 알리고, 요청 중에는 다시 누를 수 없다(#420)", async () => {
    const fetchMock = mockMe(200, me());
    render(<StudentMyPage />);
    await screen.findAllByText("홍길동");
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 500 }));

    fireEvent.click(
      within(screen.getByRole("main")).getByRole("button", {
        name: "로그아웃",
      }),
    );
    const dialog = screen.getByRole("dialog");
    const confirm = within(dialog).getByRole("button", { name: "로그아웃" });
    fireEvent.click(confirm);
    expect(confirm).toBeDisabled();
    expect(within(dialog).getByRole("button", { name: "취소" })).toBeDisabled();

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "로그아웃하지 못했어요",
    );
    expect(confirm).toBeEnabled();
    expect(replace).not.toHaveBeenCalledWith("/login");
  });

  it("호실이 배정되지 않았으면 호실 미배정", async () => {
    mockMe(200, me({ ...STUDENT, dormitoryRoom: null, dormitoryFloor: null }));
    render(<StudentMyPage />);

    expect(
      await within(screen.getByRole("main")).findByText("2405 · 호실 미배정"),
    ).toBeInTheDocument();
  });

  it("로그인하지 않았으면 로그인 화면으로 간다", async () => {
    mockMe(401);
    render(<StudentMyPage />);

    await waitFor(() => expect(replace).toHaveBeenCalledWith("/login"));
  });

  it("받지 못하면 정보를 불러오지 못했다고 알린다", async () => {
    mockMe(500);
    render(<StudentMyPage />);

    expect(
      await screen.findByText("정보를 불러오지 못했습니다."),
    ).toBeInTheDocument();
  });
});
