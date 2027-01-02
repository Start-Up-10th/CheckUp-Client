import type { RefObject } from "react";
import type { CameraStatus } from "@/lib/admin/use-camera-stream";

type CameraPanelProps = {
  videoRef: RefObject<HTMLVideoElement | null>;
  status: CameraStatus;
  /** 화면 표시를 좌우 반전해 거울처럼 보일지(DEC-070). 서버로 보내는 프레임은 반전하지 않는다. */
  mirrored?: boolean;
  /** 브라우저가 카메라 권한을 거부했는지. */
  denied?: boolean;
  onRetry: () => void;
};

/**
 * REQ-FACE-004/007: 카메라는 자동 실행되고 시작 버튼은 없다. LIVE는 허용된 뒤에만 표시한다.
 * 인식 성공·실패·서버 오류 메시지는 이 패널이 아니라 토스트로 보인다(DEC-048).
 * 전체화면 모드·전체화면 버튼은 없다(Figma 2026-10-06 사용자 수정, DEC-036).
 */
export function CameraPanel({
  videoRef,
  status,
  mirrored = false,
  denied = false,
  onRetry,
}: CameraPanelProps) {
  const live = status === "granted";

  return (
    <div className="flex h-full w-full flex-col gap-3 rounded-[18px] bg-[#1c1c1e] p-4 md:gap-[14px] md:p-5 xl:gap-[18px] xl:rounded-[20px] xl:p-6">
      <div className="flex w-full items-center justify-between">
        <p className="text-xs leading-[14px] text-white md:text-sm md:leading-[17px] md:text-white/70">
          카메라 화면
        </p>
        {live && (
          <div className="flex items-center gap-1.5 md:gap-2">
            <span className="size-1.5 rounded-full bg-admin-accent-bg md:size-[7px]" />
            <span className="text-[10px] leading-3 text-admin-accent-bg md:text-xs md:text-white xl:text-admin-accent-bg">
              LIVE
            </span>
          </div>
        )}
      </div>

      <div className="relative min-h-0 flex-1 overflow-hidden rounded-[14px] bg-[#2c2c2f] md:rounded-[16px]">
        <video
          ref={videoRef}
          autoPlay
          muted
          playsInline
          className={`size-full object-cover ${mirrored ? "-scale-x-100" : ""}`}
        />

        {status === "error" && (
          <div className="pointer-events-none absolute inset-x-0 bottom-[10%] flex flex-col items-center gap-2 text-center text-white">
            <p className="text-sm font-medium">
              카메라를 자동으로 실행하지 못했습니다.
            </p>
            {denied && (
              <p className="text-sm text-white/70">
                브라우저 설정에서 카메라를 허용해 주세요.
              </p>
            )}
            <button
              type="button"
              onClick={onRetry}
              className="pointer-events-auto rounded-full bg-white px-4 py-2 text-sm font-semibold text-[#1c1c1e]"
            >
              다시 시도
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
