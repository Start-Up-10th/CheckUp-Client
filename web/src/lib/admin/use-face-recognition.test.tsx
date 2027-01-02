import { act, renderHook } from "@testing-library/react";
import type { Mocked } from "vitest";
import type { ReactNode } from "react";
import {
  FaceApiError,
  type FaceFrameResult,
  type FaceResult,
} from "./face-api";
import { FaceGatewayProvider, type FaceGateway } from "./face-gateway";
import {
  ERROR_BACKOFF_MS,
  FRAME_INTERVAL_MS,
  MAX_DIAGNOSTIC_LOGS,
  SLOW_RESPONSE_MS,
  MAX_CONSECUTIVE_FAILURES,
  useFaceRecognition,
} from "./use-face-recognition";
import { AdminUnauthorizedError } from "./qr-api";
import { RateLimitedError } from "@/lib/rate-limit";
import type { Floor } from "./floor-types";
import type { Purpose } from "./purpose";

const redirectToAdminLogin = vi.hoisted(() => vi.fn());
vi.mock("@/lib/admin/admin-session", () => ({ redirectToAdminLogin }));

const FRAME = new Blob([new Uint8Array([1])], { type: "image/jpeg" });
const capture = async () => FRAME;
const captureNothing = async () => null;
const video = { current: {} as HTMLVideoElement };

function known(): FaceResult {
  return {
    trackId: "k2405",
    status: "KNOWN",
    studentName: "김도현",
    studentNumber: 2405,
    attendance: "RECORDED",
    attempts: 1,
    qrRecommended: false,
  };
}

function frameOf(faces: FaceResult[]): FaceFrameResult {
  return { frameId: "f", faces };
}

function makeGateway(overrides: Partial<FaceGateway> = {}) {
  let sessions = 0;
  const gateway = {
    createSession: vi.fn(async () => `session-${(sessions += 1)}`),
    closeSession: vi.fn(),
    sendFrame: vi.fn<FaceGateway["sendFrame"]>(async () => frameOf([])),
    ...overrides,
  } as Mocked<FaceGateway>;
  return gateway;
}

type HookProps = {
  cameraReady: boolean;
  purpose: Purpose;
  floor: Floor;
  direction?: "entry" | "exit";
};

function setup(
  gateway: Mocked<FaceGateway>,
  initial: { cameraReady?: boolean; purpose?: Purpose; floor?: Floor } = {},
) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <FaceGatewayProvider value={gateway}>{children}</FaceGatewayProvider>
  );
  return renderHook<ReturnType<typeof useFaceRecognition>, HookProps>(
    (props) => useFaceRecognition({ videoRef: video, capture, ...props }),
    {
      wrapper,
      initialProps: {
        cameraReady: initial.cameraReady ?? true,
        purpose: initial.purpose ?? "dorm",
        floor: initial.floor ?? 3,
      },
    },
  );
}

async function tick(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  redirectToAdminLogin.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

const labels = (result: { current: { recent: { label?: string }[] } }) =>
  result.current.recent.map((entry) => entry.label);

describe("useFaceRecognition 세션", () => {
  it("카메라 허용 전에는 세션을 만들지 않고 허용되면 만든다", async () => {
    const gateway = makeGateway();
    const { rerender } = setup(gateway, { cameraReady: false });
    await tick();

    expect(gateway.createSession).not.toHaveBeenCalled();

    rerender({ cameraReady: true, purpose: "dorm", floor: 3 });
    await tick();

    expect(gateway.createSession).toHaveBeenCalledWith("dorm", 3, "entry");
  });

  it("층을 바꾸면 이전 세션을 끝내고 새 층으로 세션을 만든다", async () => {
    const gateway = makeGateway();
    const { rerender } = setup(gateway, { floor: 4 });
    await tick();
    expect(gateway.createSession).toHaveBeenLastCalledWith("dorm", 4, "entry");

    rerender({ cameraReady: true, purpose: "dorm", floor: 5 });
    await tick();

    expect(gateway.closeSession).toHaveBeenCalledWith("session-1");
    expect(gateway.createSession).toHaveBeenLastCalledWith("dorm", 5, "entry");
    expect(gateway.sendFrame).toHaveBeenLastCalledWith(
      "session-2",
      FRAME,
      expect.any(String),
    );
  });

  it("세션을 만든 뒤 running이 되고 프레임을 보낸다", async () => {
    const gateway = makeGateway();
    const { result } = setup(gateway);
    expect(result.current.status).toBe("starting");

    await tick();

    expect(result.current.status).toBe("running");
    expect(gateway.sendFrame).toHaveBeenCalledWith(
      "session-1",
      FRAME,
      expect.any(String),
    );
  });

  it("화면을 떠나면 그 세션을 종료한다", async () => {
    const gateway = makeGateway();
    const { unmount } = setup(gateway);
    await tick();

    unmount();

    expect(gateway.closeSession).toHaveBeenCalledWith("session-1");
  });

  it("탭을 닫거나 새로고침해도(pagehide) 세션을 종료하고 그 뒤 화면을 내려도 다시 종료하지 않는다", async () => {
    const gateway = makeGateway();
    const { unmount } = setup(gateway);
    await tick();

    act(() => {
      window.dispatchEvent(new Event("pagehide"));
    });

    expect(gateway.closeSession).toHaveBeenCalledTimes(1);
    expect(gateway.closeSession).toHaveBeenCalledWith("session-1");

    unmount();

    expect(gateway.closeSession).toHaveBeenCalledTimes(1);
  });

  it("세션이 없을 때의 pagehide는 아무것도 종료하지 않는다", async () => {
    const gateway = makeGateway();
    setup(gateway, { cameraReady: false });
    await tick();

    act(() => {
      window.dispatchEvent(new Event("pagehide"));
    });

    expect(gateway.closeSession).not.toHaveBeenCalled();
  });

  it("세션을 만드는 중에 떠나도 그 세션을 종료한다", async () => {
    let resolveSession: (id: string) => void = () => {};
    const gateway = makeGateway({
      createSession: vi.fn(
        () => new Promise<string>((resolve) => (resolveSession = resolve)),
      ),
    });
    const { unmount } = setup(gateway);
    await tick();

    unmount();
    await act(async () => resolveSession("late"));

    expect(gateway.closeSession).toHaveBeenCalledWith("late");
    expect(gateway.sendFrame).not.toHaveBeenCalled();
  });

  it("나감으로 바꾸면 이전 세션을 끝내고 나감 세션을 만들며 목록을 비운다(#413)", async () => {
    const gateway = makeGateway({
      sendFrame: vi.fn(async () => frameOf([known()])),
    });
    const { result, rerender } = setup(gateway);
    await tick();
    expect(labels(result)).toEqual(["2405 김도현"]);

    gateway.sendFrame.mockImplementation(async () =>
      frameOf([{ ...known(), trackId: "x", attendance: "OUT" }]),
    );
    rerender({
      cameraReady: true,
      purpose: "dorm",
      floor: 3,
      direction: "exit",
    });
    await tick();

    expect(gateway.closeSession).toHaveBeenCalledWith("session-1");
    expect(gateway.createSession).toHaveBeenLastCalledWith("dorm", 3, "exit");
    expect(result.current.recent.map((entry) => entry.kind)).toEqual(["out"]);
  });

  it("용도를 바꾸면 이전 세션만 종료하고 새 용도로 새 세션을 만든다", async () => {
    const gateway = makeGateway({
      sendFrame: vi.fn(async () => frameOf([known()])),
    });
    const { result, rerender } = setup(gateway);
    await tick();
    expect(labels(result)).toEqual(["2405 김도현"]);

    rerender({ cameraReady: true, purpose: "study", floor: 3 });
    await tick();

    expect(gateway.closeSession).toHaveBeenCalledWith("session-1");
    expect(gateway.createSession).toHaveBeenLastCalledWith("study", 3, "entry");
    // 목록은 세션이 바뀌면 비우고 새로 쌓는다.
    expect(labels(result)).toEqual(["2405 김도현"]);
    expect(gateway.sendFrame).toHaveBeenLastCalledWith(
      "session-2",
      FRAME,
      expect.any(String),
    );
  });

  it("세션 생성이 실패하면(422 등) error이고 retry로 다시 만든다", async () => {
    const gateway = makeGateway({
      createSession: vi
        .fn()
        .mockRejectedValueOnce(new FaceApiError(422, "FACE_NO_CANDIDATES"))
        .mockResolvedValue("session-ok"),
    });
    const { result } = setup(gateway);
    await tick(ERROR_BACKOFF_MS * 3);
    expect(result.current.status).toBe("error");
    expect(gateway.createSession).toHaveBeenCalledTimes(1);

    act(() => result.current.retry());
    await tick();

    expect(result.current.status).toBe("running");
    expect(gateway.createSession).toHaveBeenCalledTimes(2);
  });

  it("서버가 끊겼다 돌아오면 세션을 다시 만들어 저절로 이어 간다(#431)", async () => {
    const down = new FaceApiError(503, "FACE_AI_UNAVAILABLE");
    const createSession = vi
      .fn()
      .mockResolvedValueOnce("session-1")
      .mockRejectedValueOnce(down)
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValue("session-2");
    const sendFrame = vi
      .fn()
      .mockRejectedValueOnce(down)
      .mockRejectedValueOnce(new FaceApiError(404, "FACE_SESSION_NOT_FOUND"))
      .mockResolvedValue(frameOf([]));
    const { result } = setup(makeGateway({ createSession, sendFrame }));

    await tick(ERROR_BACKOFF_MS);
    expect(result.current.status).toBe("error");

    await tick(ERROR_BACKOFF_MS * 2 + FRAME_INTERVAL_MS);

    expect(result.current.status).toBe("running");
    expect(createSession).toHaveBeenCalledTimes(4);
    expect(sendFrame).toHaveBeenLastCalledWith(
      "session-2",
      FRAME,
      expect.any(String),
    );
  });

  it("처음 세션 생성이 429면 안내하고 Retry-After 뒤에 다시 만든다", async () => {
    const createSession = vi
      .fn()
      .mockRejectedValueOnce(new RateLimitedError(3000))
      .mockResolvedValue("session-ok");
    const { result } = setup(makeGateway({ createSession }));

    await tick(2999);
    expect(result.current.rateLimited).toBe(true);
    expect(result.current.status).toBe("starting");
    expect(createSession).toHaveBeenCalledTimes(1);

    await tick(1);
    expect(result.current.rateLimited).toBe(false);
    expect(result.current.status).toBe("running");
  });

  it("다시 시도하는 중에 화면을 떠나면 더 만들지 않는다", async () => {
    const createSession = vi
      .fn()
      .mockRejectedValue(new FaceApiError(503, null));
    const { unmount } = setup(makeGateway({ createSession }));
    await tick();

    unmount();
    await tick(ERROR_BACKOFF_MS * 3);

    expect(createSession).toHaveBeenCalledTimes(1);
  });

  it("401이면 관리자 로그인으로 보낸다", async () => {
    const gateway = makeGateway({
      createSession: vi.fn().mockRejectedValue(new AdminUnauthorizedError()),
    });

    setup(gateway);
    await tick();

    expect(redirectToAdminLogin).toHaveBeenCalledTimes(1);
  });
});

describe("useFaceRecognition 프레임 전송", () => {
  it("응답이 오기 전에는 다음 프레임을 보내지 않는다", async () => {
    const gateway = makeGateway({
      sendFrame: vi.fn(() => new Promise<FaceFrameResult>(() => {})),
    });
    setup(gateway);

    await tick(FRAME_INTERVAL_MS * 5);

    expect(gateway.sendFrame).toHaveBeenCalledTimes(1);
  });

  it("응답이 오면 간격을 두고 다음 프레임을 보낸다", async () => {
    const gateway = makeGateway();
    setup(gateway);
    await tick();
    expect(gateway.sendFrame).toHaveBeenCalledTimes(1);

    await tick(FRAME_INTERVAL_MS - 1);
    expect(gateway.sendFrame).toHaveBeenCalledTimes(1);
    await tick(1);
    expect(gateway.sendFrame).toHaveBeenCalledTimes(2);
  });

  it("간격은 전송을 시작한 시각부터 센다: 응답이 늦은 만큼 덜 쉰다", async () => {
    const gateway = makeGateway({
      sendFrame: vi.fn(
        () =>
          new Promise<FaceFrameResult>((resolve) =>
            setTimeout(() => resolve(frameOf([])), 100),
          ),
      ),
    });
    setup(gateway);
    await tick();
    expect(gateway.sendFrame).toHaveBeenCalledTimes(1);

    await tick(FRAME_INTERVAL_MS - 1);
    expect(gateway.sendFrame).toHaveBeenCalledTimes(1);
    await tick(1);
    expect(gateway.sendFrame).toHaveBeenCalledTimes(2);
  });

  it("영상이 아직 준비되지 않아 프레임이 없으면 보내지 않고 기다린다", async () => {
    const gateway = makeGateway();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <FaceGatewayProvider value={gateway}>{children}</FaceGatewayProvider>
    );
    renderHook(
      () =>
        useFaceRecognition({
          videoRef: video,
          cameraReady: true,
          purpose: "dorm",
          floor: 3,
          capture: captureNothing,
        }),
      { wrapper },
    );

    await tick(FRAME_INTERVAL_MS * 3);

    expect(gateway.sendFrame).not.toHaveBeenCalled();
  });

  it("429면 Retry-After만큼 기다렸다 이어 간다", async () => {
    const gateway = makeGateway({
      sendFrame: vi
        .fn()
        .mockRejectedValueOnce(new RateLimitedError(3000))
        .mockResolvedValue(frameOf([])),
    });
    setup(gateway);
    await tick();
    expect(gateway.sendFrame).toHaveBeenCalledTimes(1);

    await tick(3000 - 1);
    expect(gateway.sendFrame).toHaveBeenCalledTimes(1);
    await tick(1);
    expect(gateway.sendFrame).toHaveBeenCalledTimes(2);
  });

  it("429를 받는 동안 rateLimited이고 다음 프레임 응답이 오면 풀린다", async () => {
    const gateway = makeGateway({
      sendFrame: vi
        .fn()
        .mockRejectedValueOnce(new RateLimitedError(1000))
        .mockResolvedValue(frameOf([])),
    });
    const { result } = setup(gateway);

    await tick();
    expect(result.current.rateLimited).toBe(true);

    await tick(1000);
    expect(result.current.rateLimited).toBe(false);
  });

  it("429는 연속 실패로 세지 않아 오류 상태가 되지 않는다", async () => {
    const gateway = makeGateway({
      sendFrame: vi.fn().mockRejectedValue(new RateLimitedError(100)),
    });
    const { result } = setup(gateway);

    await tick(100 * (MAX_CONSECUTIVE_FAILURES + 3));

    expect(
      (gateway.sendFrame as ReturnType<typeof vi.fn>).mock.calls.length,
    ).toBeGreaterThan(MAX_CONSECUTIVE_FAILURES);
    expect(result.current.status).toBe("running");
  });

  it("404면 새 세션을 만들어 이어 간다", async () => {
    const gateway = makeGateway({
      sendFrame: vi
        .fn()
        .mockRejectedValueOnce(new FaceApiError(404, "FACE_SESSION_NOT_FOUND"))
        .mockResolvedValue(frameOf([])),
    });
    const { result } = setup(gateway);
    await tick(FRAME_INTERVAL_MS);

    expect(gateway.createSession).toHaveBeenCalledTimes(2);
    expect(gateway.sendFrame).toHaveBeenLastCalledWith(
      "session-2",
      FRAME,
      expect.any(String),
    );
    expect(result.current.status).toBe("running");
  });

  it("세션이 계속 사라진다고 해도 무한히 만들지 않고 연속 실패 한도에서 error가 된다", async () => {
    const gateway = makeGateway({
      sendFrame: vi
        .fn()
        .mockRejectedValue(new FaceApiError(404, "FACE_SESSION_NOT_FOUND")),
    });
    const { result } = setup(gateway);

    await tick(FRAME_INTERVAL_MS * MAX_CONSECUTIVE_FAILURES * 2);

    expect(result.current.status).toBe("error");
    expect(gateway.createSession).toHaveBeenCalledTimes(
      MAX_CONSECUTIVE_FAILURES,
    );
  });

  it("세션 없음이 아닌 404(라우트 없음 등)는 세션을 다시 만들지 않고 일반 실패로 센다", async () => {
    const gateway = makeGateway({
      sendFrame: vi.fn().mockRejectedValue(new FaceApiError(404, null)),
    });
    const { result } = setup(gateway);

    await tick(ERROR_BACKOFF_MS * MAX_CONSECUTIVE_FAILURES);

    expect(gateway.createSession).toHaveBeenCalledTimes(1);
    expect(result.current.status).toBe("error");
  });

  it("세션을 새로 만들면 이전 세션의 트랙 기록을 버려 새 성공이 가려지지 않는다", async () => {
    const gateway = makeGateway({
      sendFrame: vi
        .fn()
        .mockResolvedValueOnce(frameOf([known()]))
        .mockRejectedValueOnce(new FaceApiError(404, "FACE_SESSION_NOT_FOUND"))
        .mockResolvedValueOnce(frameOf([known()]))
        .mockResolvedValue(frameOf([])),
    });
    const { result } = setup(gateway);

    // 새 세션의 같은 트랙 id도 새 얼굴로 보고 성공을 다시 남긴다.
    await tick(FRAME_INTERVAL_MS * 3);
    expect(result.current.recent).toHaveLength(2);
  });

  it("서버 오류는 코드와 함께 진단 로그에 최근 것이 위로 남는다", async () => {
    const gateway = makeGateway({
      sendFrame: vi
        .fn()
        .mockRejectedValueOnce(new FaceApiError(503, "FACE_AI_UNAVAILABLE"))
        .mockRejectedValueOnce(new RateLimitedError(1000))
        .mockResolvedValue(frameOf([])),
    });
    const { result } = setup(gateway);

    await tick(ERROR_BACKOFF_MS + 1000);

    expect(result.current.logs.map((entry) => entry.message)).toEqual([
      "429 요청이 너무 많음, 1000ms 뒤 다시 보냄",
      "프레임 실패: 503 FACE_AI_UNAVAILABLE (0ms, 연속 1회)",
    ]);
  });

  it(`진단 로그는 최근 ${MAX_DIAGNOSTIC_LOGS}개만 남긴다`, async () => {
    const gateway = makeGateway({
      sendFrame: vi.fn().mockRejectedValue(new RateLimitedError(100)),
    });
    const { result } = setup(gateway);

    await tick(100 * (MAX_DIAGNOSTIC_LOGS + 5));

    expect(result.current.logs).toHaveLength(MAX_DIAGNOSTIC_LOGS);
  });

  it("느린 응답이 이어지면 처음 한 번만 남겨 앞선 오류를 밀어내지 않는다", async () => {
    const slowFrame = () =>
      new Promise<FaceFrameResult>((resolve) =>
        setTimeout(() => resolve(frameOf([])), SLOW_RESPONSE_MS),
      );
    const gateway = makeGateway({
      sendFrame: vi
        .fn()
        .mockRejectedValueOnce(new FaceApiError(503, "FACE_AI_UNAVAILABLE"))
        .mockImplementation(slowFrame),
    });
    const { result } = setup(gateway);

    await tick(ERROR_BACKOFF_MS + SLOW_RESPONSE_MS * 5);

    expect(result.current.logs.map((entry) => entry.message)).toEqual([
      `느린 응답: ${SLOW_RESPONSE_MS}ms`,
      "프레임 실패: 503 FACE_AI_UNAVAILABLE (0ms, 연속 1회)",
    ]);
  });

  it.each([new FaceApiError(503, null), new TypeError("Failed to fetch")])(
    "%s가 이어지면 error를 보이면서 계속 보내고 서버가 돌아오면 이어 간다(#431)",
    async (down) => {
      const send = vi.fn<FaceGateway["sendFrame"]>().mockRejectedValue(down);
      const { result } = setup(makeGateway({ sendFrame: send }));

      await tick(ERROR_BACKOFF_MS * MAX_CONSECUTIVE_FAILURES * 2);

      expect(result.current.status).toBe("error");
      expect(send.mock.calls.length).toBeGreaterThan(MAX_CONSECUTIVE_FAILURES);
      expect(result.current.logs).toHaveLength(MAX_CONSECUTIVE_FAILURES);

      send.mockResolvedValue(frameOf([]));
      await tick(ERROR_BACKOFF_MS);

      expect(result.current.status).toBe("running");
    },
  );

  it("4xx가 연속 실패 한도까지 쌓이면 error가 되고 더 보내지 않는다", async () => {
    const send = vi
      .fn()
      .mockRejectedValue(new FaceApiError(422, "FACE_NO_CANDIDATES"));
    const { result } = setup(makeGateway({ sendFrame: send }));

    await tick(ERROR_BACKOFF_MS * MAX_CONSECUTIVE_FAILURES * 2);

    expect(send).toHaveBeenCalledTimes(MAX_CONSECUTIVE_FAILURES);
    expect(result.current.status).toBe("error");
  });

  it("프레임 503과 세션 사라짐이 번갈아 와도 멈추지 않는다", async () => {
    const send = vi.fn();
    for (let i = 0; i < MAX_CONSECUTIVE_FAILURES * 2; i += 1) {
      send
        .mockRejectedValueOnce(new FaceApiError(503, null))
        .mockRejectedValueOnce(new FaceApiError(404, "FACE_SESSION_NOT_FOUND"));
    }
    send.mockResolvedValue(frameOf([]));
    const { result } = setup(makeGateway({ sendFrame: send }));

    await tick(
      (ERROR_BACKOFF_MS + FRAME_INTERVAL_MS) * MAX_CONSECUTIVE_FAILURES * 2 +
        FRAME_INTERVAL_MS,
    );

    expect(send.mock.calls.length).toBeGreaterThan(
      MAX_CONSECUTIVE_FAILURES * 4,
    );
    expect(result.current.status).toBe("running");
  });

  it("중간에 성공이 있으면 실패 횟수를 처음부터 센다", async () => {
    const send = vi.fn();
    for (let i = 0; i < MAX_CONSECUTIVE_FAILURES - 1; i += 1) {
      send.mockRejectedValueOnce(new FaceApiError(503, null));
    }
    send.mockResolvedValueOnce(frameOf([]));
    for (let i = 0; i < MAX_CONSECUTIVE_FAILURES - 1; i += 1) {
      send.mockRejectedValueOnce(new FaceApiError(503, null));
    }
    send.mockResolvedValue(frameOf([]));
    const gateway = makeGateway({ sendFrame: send });
    const { result } = setup(gateway);

    const batch = ERROR_BACKOFF_MS * (MAX_CONSECUTIVE_FAILURES - 1);
    await tick(batch * 2 + FRAME_INTERVAL_MS - ERROR_BACKOFF_MS);

    expect(send).toHaveBeenCalledTimes(MAX_CONSECUTIVE_FAILURES * 2 - 1);
    expect(result.current.status).toBe("running");
  });

  it("프레임 전송이 401이면 관리자 로그인으로 보낸다", async () => {
    const gateway = makeGateway({
      sendFrame: vi.fn().mockRejectedValue(new AdminUnauthorizedError()),
    });

    setup(gateway);
    await tick();

    expect(redirectToAdminLogin).toHaveBeenCalledTimes(1);
  });
});

describe("useFaceRecognition 결과", () => {
  it("성공은 `학번 이름`을 붙여 목록 맨 위에 남기고 시간이 지나도 지우지 않는다", async () => {
    const gateway = makeGateway({
      sendFrame: vi
        .fn<FaceGateway["sendFrame"]>()
        .mockResolvedValueOnce(frameOf([known()]))
        .mockResolvedValue(frameOf([])),
    });
    const { result } = setup(gateway);
    await tick();

    expect(result.current.recent[0]).toMatchObject({
      kind: "success",
      label: "2405 김도현",
    });

    await tick(10_000);
    expect(result.current.recent).toHaveLength(1);
  });

  it("같은 학생이 계속 비치면 성공은 한 번만 남기고 이미 처리됨을 더하지 않는다", async () => {
    const gateway = makeGateway({
      sendFrame: vi
        .fn<FaceGateway["sendFrame"]>()
        .mockResolvedValueOnce(frameOf([known()]))
        .mockResolvedValue(
          frameOf([{ ...known(), attendance: "DUPLICATE" as const }]),
        ),
    });
    const { result } = setup(gateway);
    await tick(FRAME_INTERVAL_MS * 3);

    expect(result.current.recent.map((entry) => entry.kind)).toEqual([
      "success",
    ]);
  });

  it("이미 출석 처리된 학생을 인식하면 alreadyDone으로 남긴다", async () => {
    const gateway = makeGateway({
      sendFrame: vi
        .fn<FaceGateway["sendFrame"]>()
        .mockResolvedValueOnce(
          frameOf([
            { ...known(), trackId: "back", attendance: "DUPLICATE" as const },
          ]),
        )
        .mockResolvedValue(frameOf([])),
    });
    const { result } = setup(gateway);
    await tick();

    expect(result.current.recent[0]).toMatchObject({
      kind: "alreadyDone",
      label: "2405 김도현",
    });
  });

  it("카메라가 끊겼다 돌아와 세션을 새로 만들어도 목록을 남긴다", async () => {
    const gateway = makeGateway({
      sendFrame: vi
        .fn<FaceGateway["sendFrame"]>()
        .mockResolvedValueOnce(frameOf([known()]))
        .mockResolvedValue(frameOf([])),
    });
    const { result, rerender } = setup(gateway);
    await tick();
    expect(labels(result)).toEqual(["2405 김도현"]);

    rerender({ cameraReady: false, purpose: "dorm", floor: 3 });
    await tick();
    rerender({ cameraReady: true, purpose: "dorm", floor: 3 });
    await tick();

    expect(gateway.createSession).toHaveBeenCalledTimes(2);
    expect(labels(result)).toEqual(["2405 김도현"]);
  });

  it("재시도로 세션을 새로 만들어도 목록을 남긴다", async () => {
    const gateway = makeGateway({
      sendFrame: vi
        .fn<FaceGateway["sendFrame"]>()
        .mockResolvedValueOnce(frameOf([known()]))
        .mockResolvedValue(frameOf([])),
    });
    const { result } = setup(gateway);
    await tick();

    act(() => result.current.retry());
    await tick();

    expect(gateway.createSession).toHaveBeenCalledTimes(2);
    expect(labels(result)).toEqual(["2405 김도현"]);
  });

  it("층을 바꾸면 목록을 비운다", async () => {
    const gateway = makeGateway({
      sendFrame: vi
        .fn<FaceGateway["sendFrame"]>()
        .mockResolvedValueOnce(frameOf([known()]))
        .mockResolvedValue(frameOf([])),
    });
    const { result, rerender } = setup(gateway);
    await tick();
    expect(labels(result)).toEqual(["2405 김도현"]);

    rerender({ cameraReady: true, purpose: "dorm", floor: 4 });
    await tick();

    expect(result.current.recent).toEqual([]);
  });

  it("매일 08:00이 되면 새 결과가 없어도 목록을 비운다", async () => {
    vi.setSystemTime(new Date(2026, 9, 28, 7, 59, 0));
    const gateway = makeGateway({
      sendFrame: vi
        .fn<FaceGateway["sendFrame"]>()
        .mockResolvedValueOnce(frameOf([known()]))
        .mockResolvedValue(frameOf([])),
    });
    const { result } = setup(gateway);
    await tick();
    expect(result.current.recent).toHaveLength(1);

    await tick(60_000);

    expect(result.current.recent).toHaveLength(0);
  });

  it("인식 실패는 목록에 남기지 않는다(DEC-110)", async () => {
    const gateway = makeGateway({
      sendFrame: vi
        .fn<FaceGateway["sendFrame"]>()
        .mockResolvedValueOnce(
          frameOf([
            {
              trackId: "a",
              status: "UNKNOWN",
              attempts: 1,
              qrRecommended: false,
            },
          ]),
        )
        .mockResolvedValue(frameOf([])),
    });
    const { result } = setup(gateway);
    await tick();

    expect(gateway.sendFrame).toHaveBeenCalled();
    expect(result.current.recent).toEqual([]);
  });
});
