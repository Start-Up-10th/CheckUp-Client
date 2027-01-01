import { act, renderHook, waitFor } from "@testing-library/react";
import { useAdminLogout } from "./use-admin-logout";

const replace = vi.fn();
let pathname = "/admin";
vi.mock("next/navigation", () => ({
  usePathname: () => pathname,
  useRouter: () => ({ replace }),
}));

afterEach(() => {
  replace.mockReset();
  vi.unstubAllGlobals();
});

describe("useAdminLogout", () => {
  it("서버 세션을 끊고 관리자 로그인으로 간다", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() => useAdminLogout());

    act(() => result.current.logout());

    await waitFor(() => expect(replace).toHaveBeenCalledWith("/admin/login"));
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/v1/auth/logout");
    expect(init.method).toBe("POST");
  });

  it("화면을 옮기면 지난 실패 안내를 지운다", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("network")));
    const { result, rerender } = renderHook(() => useAdminLogout());
    act(() => result.current.logout());
    await waitFor(() => expect(result.current.failed).toBe(true));

    pathname = "/admin/qr";
    rerender();

    expect(result.current.failed).toBe(false);
  });

  it("실패하면 화면에 머물고 다시 시도할 수 있다", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 500 }))
      .mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() => useAdminLogout());

    act(() => {
      result.current.logout();
      result.current.logout();
    });
    expect(result.current.pending).toBe(true);

    await waitFor(() => expect(result.current.failed).toBe(true));
    expect(result.current.pending).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(replace).not.toHaveBeenCalled();

    act(() => result.current.logout());

    await waitFor(() => expect(replace).toHaveBeenCalledWith("/admin/login"));
  });
});
