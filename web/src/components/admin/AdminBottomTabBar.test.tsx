import { fireEvent, render, screen } from "@testing-library/react";
import { AdminBottomTabBar } from "./AdminBottomTabBar";

const replace = vi.fn();
vi.mock("next/navigation", () => ({
  usePathname: () => "/admin",
  useRouter: () => ({ replace }),
}));

afterEach(() => vi.unstubAllGlobals());

describe("AdminBottomTabBar 로그아웃 실패(#420)", () => {
  it("요청 중에 시트를 닫아도 실패하면 다시 열어 알리고, 닫으면 안내를 지운다", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(null, { status: 500 })),
    );
    render(<AdminBottomTabBar />);
    const menu = screen.getByRole("button", { name: "메뉴" });

    fireEvent.click(menu);
    fireEvent.click(screen.getByRole("button", { name: "로그아웃" }));
    expect(screen.getByRole("button", { name: "로그아웃" })).toBeDisabled();
    fireEvent.click(menu);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "로그아웃하지 못했어요",
    );
    expect(replace).not.toHaveBeenCalled();

    fireEvent.click(menu);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    fireEvent.click(menu);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
