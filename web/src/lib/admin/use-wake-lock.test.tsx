import { act, renderHook } from "@testing-library/react";
import { useWakeLock } from "./use-wake-lock";

afterEach(() => {
  vi.unstubAllGlobals();
});

function stubWakeLock() {
  const release = vi.fn().mockResolvedValue(undefined);
  const request = vi.fn().mockResolvedValue({ release });
  vi.stubGlobal("navigator", { wakeLock: { request } });
  return { request, release };
}

describe("useWakeLock", () => {
  it("화면을 잠그고, 돌아오면 다시 요청하고, 떠나면 푼다", async () => {
    const { request, release } = stubWakeLock();
    const { unmount } = renderHook(() => useWakeLock());
    await act(async () => {});
    expect(request).toHaveBeenCalledWith("screen");

    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(request).toHaveBeenCalledTimes(2);

    unmount();
    expect(release).toHaveBeenCalledTimes(2);
  });

  it("요청이 끝나기 전에 떠나도 잠금을 푼다", async () => {
    const { release } = stubWakeLock();
    const { unmount } = renderHook(() => useWakeLock());
    unmount();
    await act(async () => {});
    expect(release).toHaveBeenCalledTimes(1);
  });

  it("요청이 겹쳐도 잠금을 남기지 않는다", async () => {
    const { release } = stubWakeLock();
    const { unmount } = renderHook(() => useWakeLock());
    document.dispatchEvent(new Event("visibilitychange"));
    await act(async () => {});
    unmount();
    expect(release).toHaveBeenCalledTimes(2);
  });

  it("브라우저가 거절해도 화면은 그대로 동작한다", async () => {
    const { request } = stubWakeLock();
    request.mockRejectedValue(new DOMException("denied", "NotAllowedError"));
    const { unmount } = renderHook(() => useWakeLock());
    await act(async () => {});
    expect(() => unmount()).not.toThrow();
  });

  it("지원하지 않는 브라우저에서는 아무것도 하지 않는다", () => {
    vi.stubGlobal("navigator", {});
    expect(() => renderHook(() => useWakeLock())).not.toThrow();
  });
});
