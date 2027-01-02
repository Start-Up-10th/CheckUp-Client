import { fireEvent, render, screen } from "@testing-library/react";
import { CameraPanel } from "./CameraPanel";

function renderPanel(props: { status?: "requesting" | "granted" | "error" }) {
  return render(
    <CameraPanel
      videoRef={{ current: null }}
      onRetry={() => {}}
      {...{ status: "granted", ...props }}
    />,
  );
}

describe("CameraPanel", () => {
  it("카메라 화면 라벨과 LIVE를 보이고 전체화면 버튼은 없다", () => {
    renderPanel({});

    expect(screen.getByText("카메라 화면")).toBeInTheDocument();
    expect(screen.getByText("LIVE")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "전체화면으로 보기" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("인식 대기 중")).not.toBeInTheDocument();
  });

  it("카메라 허용 전에는 LIVE를 보이지 않는다", () => {
    renderPanel({ status: "requesting" });

    expect(screen.queryByText("LIVE")).not.toBeInTheDocument();
  });

  it("거울처럼 보이게 하면 화면 표시만 좌우 반전한다", () => {
    const { container } = render(
      <CameraPanel
        videoRef={{ current: null }}
        status="granted"
        mirrored
        onRetry={() => {}}
      />,
    );

    expect(container.querySelector("video")).toHaveClass("-scale-x-100");
  });

  it("거울 표시가 아니면 반전하지 않는다", () => {
    const { container } = render(
      <CameraPanel
        videoRef={{ current: null }}
        status="granted"
        onRetry={() => {}}
      />,
    );

    expect(container.querySelector("video")).not.toHaveClass("-scale-x-100");
  });

  it("카메라를 실행하지 못했으면 LIVE 없이 실행 실패 문구를 보인다", () => {
    renderPanel({ status: "error" });

    expect(screen.queryByText("LIVE")).not.toBeInTheDocument();
    expect(
      screen.getByText("카메라를 자동으로 실행하지 못했습니다."),
    ).toBeInTheDocument();
  });

  it("실행 실패 화면의 다시 시도를 누르면 알린다", () => {
    const onRetry = vi.fn();
    render(
      <CameraPanel
        videoRef={{ current: null }}
        status="error"
        onRetry={onRetry}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "다시 시도" }));

    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("권한이 거부된 경우에만 브라우저 설정을 안내한다", () => {
    const guide = "브라우저 설정에서 카메라를 허용해 주세요.";
    const panel = (denied: boolean) => (
      <CameraPanel
        videoRef={{ current: null }}
        status="error"
        denied={denied}
        onRetry={() => {}}
      />
    );
    const { rerender } = render(panel(false));
    expect(screen.queryByText(guide)).not.toBeInTheDocument();

    rerender(panel(true));

    expect(screen.getByText(guide)).toBeInTheDocument();
  });

  it("인식 결과 메시지는 이 패널이 아니라 토스트로 보인다(패널에 배너가 없다)", () => {
    renderPanel({});

    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
