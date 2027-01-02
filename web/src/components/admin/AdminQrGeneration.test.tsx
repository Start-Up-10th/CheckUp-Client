import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { AdminQrGeneration } from "./AdminQrGeneration";

const redirectToAdminLogin = vi.fn();
vi.mock("@/lib/admin/admin-session", () => ({
  redirectToAdminLogin: () => redirectToAdminLogin(),
}));

// 화면의 heartbeat 주기(`HEARTBEAT_INTERVAL_MS`)보다 약간 긴 시간. 한 주기를 지나가게 한다.
const HEARTBEAT_FIRST_TICK_MS = 20_000;

const SESSION = {
  sessionId: "session-1",
  purpose: "DORMITORY",
  qrUrl: "http://localhost:3000/qr#t=" + "a".repeat(43),
  tokenExpiresAt: "2099-01-01T00:15:00Z",
  leaseExpiresAt: "2099-01-01T00:01:00Z",
  serverTime: "2099-01-01T00:00:00Z",
};

function json(status: number, body?: unknown) {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

beforeEach(() => {
  vi.stubGlobal("navigator", { ...navigator, sendBeacon: vi.fn() });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  redirectToAdminLogin.mockReset();
  vi.unstubAllGlobals();
});

describe("AdminQrGeneration 화면 꺼짐 방지 (#439)", () => {
  it("화면을 열면 화면 잠금을 요청한다", async () => {
    const request = vi.fn().mockResolvedValue({ release: vi.fn() });
    vi.stubGlobal("navigator", { wakeLock: { request }, sendBeacon: vi.fn() });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json(500)));

    render(<AdminQrGeneration />);
    await screen.findByText(/QR을 만들지 못했어요/);

    expect(request).toHaveBeenCalledWith("screen");
  });
});

describe("AdminQrGeneration 세션 만료", () => {
  it("QR 발급이 401이면 오류 문구 없이 관리자 로그인으로 보낸다", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json(401)));

    render(<AdminQrGeneration />);

    await vi.waitFor(() =>
      expect(redirectToAdminLogin).toHaveBeenCalledTimes(1),
    );
    expect(screen.queryByText(/QR을 만들지 못했어요/)).not.toBeInTheDocument();
  });

  it("QR 발급이 서버 오류면 오류 문구를 보이고 로그인으로 보내지 않는다", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json(500)));

    render(<AdminQrGeneration />);

    const message = await screen.findByText(/QR을 만들지 못했어요/);
    expect(message).toBeInTheDocument();
    // 다른 화면의 상태 메시지와 같은 토스트(react-toastify)로 보인다.
    expect(message.closest(".Toastify__toast")).not.toBeNull();
    expect(redirectToAdminLogin).not.toHaveBeenCalled();
    // 오류 상태는 로딩 스켈레톤(깜빡임)으로 보이지 않는다.
    expect(document.querySelector(".animate-pulse")).toBeNull();
  });

  it("QR 발급 실패 후 다시 시도를 누르면 새 세션을 다시 발급한다", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json(500))
      .mockResolvedValue(json(201, SESSION));
    vi.stubGlobal("fetch", fetchMock);

    render(<AdminQrGeneration />);
    fireEvent.click(await screen.findByRole("button", { name: "다시 시도" }));

    expect(await screen.findByText("남은 유효 시간")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(JSON.parse(fetchMock.mock.calls[1][1].body as string)).toEqual({
      purpose: "DORMITORY",
      direction: "ENTRY",
    });
  });

  it("heartbeat가 401이면 관리자 로그인으로 보내고 갱신 실패 문구는 보이지 않는다", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json(201, SESSION))
      .mockResolvedValue(json(401));
    vi.stubGlobal("fetch", fetchMock);

    render(<AdminQrGeneration />);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });

    await vi.waitFor(() =>
      expect(redirectToAdminLogin).toHaveBeenCalledTimes(1),
    );
    expect(screen.queryByText(/QR 갱신에 실패/)).not.toBeInTheDocument();
  });
});

describe("AdminQrGeneration 갱신 실패·만료", () => {
  const SHORT_SESSION = {
    ...SESSION,
    tokenExpiresAt: "2099-01-01T00:00:30Z",
  };

  it("갱신이 일시적으로 실패하면 기존 QR과 남은 시간을 유지한다", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json(201, SESSION))
      .mockResolvedValue(json(500));
    vi.stubGlobal("fetch", fetchMock);

    render(<AdminQrGeneration />);
    await screen.findByText("남은 유효 시간");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });

    expect(fetchMock.mock.calls.length).toBeGreaterThan(1);
    expect(screen.getByText("남은 유효 시간")).toBeInTheDocument();
    expect(screen.queryByText(/QR 갱신에 실패/)).not.toBeInTheDocument();
    expect(redirectToAdminLogin).not.toHaveBeenCalled();
  });

  it("QR 발급이 429면 잠시 후 다시 시도 안내를 보이고 Retry-After 뒤에 다시 발급한다", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(null, { status: 429, headers: { "Retry-After": "2" } }),
      )
      .mockResolvedValue(json(201, SESSION));
    vi.stubGlobal("fetch", fetchMock);

    render(<AdminQrGeneration />);

    expect(
      await screen.findByText("잠시 후 다시 시도해 주세요."),
    ).toBeInTheDocument();
    expect(screen.queryByText(/QR을 만들지 못했어요/)).not.toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000);
    });

    expect(await screen.findByText("남은 유효 시간")).toBeInTheDocument();
    // 토스트는 사라지는 애니메이션(200ms) 동안 마지막 메시지를 그린다.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    expect(
      screen.queryByText("잠시 후 다시 시도해 주세요."),
    ).not.toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("heartbeat가 429면 기존 QR을 유지하고 안내를 보이며 성공하면 안내가 사라진다", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json(201, SESSION))
      .mockResolvedValueOnce(new Response(null, { status: 429 }))
      .mockResolvedValue(
        json(200, { ...SESSION, qrUrl: SESSION.qrUrl.replace("a", "b") }),
      );
    vi.stubGlobal("fetch", fetchMock);

    render(<AdminQrGeneration />);
    await screen.findByText("남은 유효 시간");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(HEARTBEAT_FIRST_TICK_MS);
    });
    expect(screen.getByText("잠시 후 다시 시도해 주세요.")).toBeInTheDocument();
    expect(screen.getByText("남은 유효 시간")).toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(HEARTBEAT_FIRST_TICK_MS);
    });
    // 토스트는 사라지는 애니메이션(200ms) 동안 마지막 메시지를 그린다.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    expect(
      screen.queryByText("잠시 후 다시 시도해 주세요."),
    ).not.toBeInTheDocument();
  });

  it("카운트다운이 0이 되면 만료 안내를 보이고 만료된 QR은 내린다", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json(201, SHORT_SESSION))
      .mockResolvedValue(json(500));
    vi.stubGlobal("fetch", fetchMock);

    render(<AdminQrGeneration />);
    await screen.findByText("남은 유효 시간");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(31_000);
    });

    expect(screen.getByText("유효 시간이 만료되었습니다.")).toBeInTheDocument();
    expect(screen.queryByText("남은 유효 시간")).not.toBeInTheDocument();
    expect(document.querySelector(".animate-pulse")).toBeNull();
  });

  it("만료된 뒤 갱신이 성공하면 새 QR로 돌아온다", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json(201, SHORT_SESSION))
      .mockResolvedValueOnce(json(500))
      .mockResolvedValue(
        json(200, {
          qrUrl: SESSION.qrUrl,
          tokenExpiresAt: "2099-01-01T00:15:00Z",
          leaseExpiresAt: SESSION.leaseExpiresAt,
          serverTime: "2099-01-01T00:00:40Z",
        }),
      );
    vi.stubGlobal("fetch", fetchMock);

    render(<AdminQrGeneration />);
    await screen.findByText("남은 유효 시간");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(31_000);
    });
    expect(screen.getByText("유효 시간이 만료되었습니다.")).toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });

    expect(await screen.findByText("남은 유효 시간")).toBeInTheDocument();
    // 토스트는 사라지는 애니메이션(200ms) 동안 마지막 메시지를 그린다.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    expect(
      screen.queryByText("유효 시간이 만료되었습니다."),
    ).not.toBeInTheDocument();
  });
});

describe("AdminQrGeneration 용도", () => {
  it("용도 탭 없이 기숙사 용도로 QR을 발급한다", async () => {
    const fetchMock = vi.fn().mockResolvedValue(json(201, SESSION));
    vi.stubGlobal("fetch", fetchMock);

    render(<AdminQrGeneration />);
    await screen.findByText("남은 유효 시간");

    expect(screen.queryByRole("button", { name: "자습실" })).toBeNull();
    expect(screen.queryByRole("button", { name: "기숙사" })).toBeNull();
    const [, init] = fetchMock.mock.calls[0];
    expect(JSON.parse(init.body as string)).toEqual({
      purpose: "DORMITORY",
      direction: "ENTRY",
    });
  });
});

describe("AdminQrGeneration 들어옴·나감 (#413)", () => {
  it("처음에는 들어옴 QR이고 나감을 누르면 이 세션을 닫고 나감 QR을 새로 발급한다", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json(201, SESSION))
      .mockResolvedValueOnce(json(201, { ...SESSION, sessionId: "exit-1" }));
    vi.stubGlobal("fetch", fetchMock);

    render(<AdminQrGeneration />);
    await screen.findByText("남은 유효 시간");
    expect(screen.getByRole("button", { name: "들어옴" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    fireEvent.click(screen.getByRole("button", { name: "나감" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(JSON.parse(fetchMock.mock.calls[1][1].body as string)).toEqual({
      purpose: "DORMITORY",
      direction: "EXIT",
    });
    expect(navigator.sendBeacon).toHaveBeenCalledWith(
      `/api/v1/qr/${SESSION.sessionId}/close`,
    );
    expect(
      screen.getByText(/출석한 학생을 외출 중으로 바꿔요/),
    ).toBeInTheDocument();
  });
});

describe("AdminQrGeneration 늦게 온 응답 (#417)", () => {
  it("나감으로 바꾼 뒤 온 들어옴 세션은 화면에 쓰지 않고 종료한다", async () => {
    let resolveEntry!: (response: Response) => void;
    const fetchMock = vi
      .fn()
      .mockReturnValueOnce(
        new Promise<Response>((resolve) => {
          resolveEntry = resolve;
        }),
      )
      .mockResolvedValueOnce(json(201, { ...SESSION, sessionId: "exit-1" }));
    vi.stubGlobal("fetch", fetchMock);

    const { unmount } = render(<AdminQrGeneration />);
    fireEvent.click(screen.getByRole("button", { name: "나감" }));
    await screen.findByText("남은 유효 시간");

    await act(async () => {
      resolveEntry(json(201, SESSION));
    });

    expect(navigator.sendBeacon).toHaveBeenCalledTimes(1);
    expect(navigator.sendBeacon).toHaveBeenCalledWith(
      `/api/v1/qr/${SESSION.sessionId}/close`,
    );

    // 늦은 응답이 화면의 세션을 덮었다면 여기서 exit-1이 종료되지 않는다.
    unmount();
    expect(navigator.sendBeacon).toHaveBeenLastCalledWith(
      "/api/v1/qr/exit-1/close",
    );
  });
});

describe("AdminQrGeneration 방향 전환과 429 안내 (#417)", () => {
  it("429 안내가 떠 있을 때 방향을 바꾸면 안내를 내린다", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json(201, SESSION))
      .mockResolvedValueOnce(new Response(null, { status: 429 }))
      .mockResolvedValue(json(201, { ...SESSION, sessionId: "exit-1" }));
    vi.stubGlobal("fetch", fetchMock);

    render(<AdminQrGeneration />);
    await screen.findByText("남은 유효 시간");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(HEARTBEAT_FIRST_TICK_MS);
    });
    expect(screen.getByText("잠시 후 다시 시도해 주세요.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "나감" }));
    // 토스트는 사라지는 애니메이션(200ms) 동안 마지막 메시지를 그린다.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });

    expect(
      screen.queryByText("잠시 후 다시 시도해 주세요."),
    ).not.toBeInTheDocument();
  });
});

describe("AdminQrGeneration 페이지 이탈 (#426)", () => {
  it("pagehide에서 세션을 한 번만 종료하고 뒤로 가기로 되살아나면 새 QR을 발급한다", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json(201, SESSION))
      .mockResolvedValueOnce(
        json(201, { ...SESSION, sessionId: "restored-1" }),
      );
    vi.stubGlobal("fetch", fetchMock);

    const { unmount } = render(<AdminQrGeneration />);
    await screen.findByText("남은 유효 시간");

    act(() => {
      window.dispatchEvent(new Event("pagehide"));
    });
    expect(navigator.sendBeacon).toHaveBeenCalledExactlyOnceWith(
      `/api/v1/qr/${SESSION.sessionId}/close`,
    );
    expect(screen.queryByText("남은 유효 시간")).not.toBeInTheDocument();

    act(() => {
      window.dispatchEvent(
        new PageTransitionEvent("pageshow", { persisted: true }),
      );
    });
    await screen.findByText("남은 유효 시간");

    unmount();
    expect(navigator.sendBeacon).toHaveBeenCalledTimes(2);
    expect(navigator.sendBeacon).toHaveBeenLastCalledWith(
      "/api/v1/qr/restored-1/close",
    );
  });
});

describe("AdminQrGeneration 뒤로 가기 복원 (#426)", () => {
  it("발급에 실패한 화면이 되살아나면 실패 안내를 내리고 새 QR을 보인다", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(json(500))
        .mockResolvedValueOnce(json(201, SESSION)),
    );

    render(<AdminQrGeneration />);
    await screen.findByText(/QR을 만들지 못했어요/);

    act(() => {
      window.dispatchEvent(
        new PageTransitionEvent("pageshow", { persisted: true }),
      );
    });

    await screen.findByText("남은 유효 시간");
    expect(screen.queryByText(/QR을 만들지 못했어요/)).not.toBeInTheDocument();
  });
});
