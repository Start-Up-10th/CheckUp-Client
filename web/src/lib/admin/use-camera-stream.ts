"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export type CameraStatus = "requesting" | "granted" | "error";

/**
 * REQ-FACE-004: 관리자 카메라 세션 — 시작 버튼 없이 페이지 진입 시 자동 실행하고,
 * 페이지를 벗어나면(언마운트) 카메라 트랙을 정리한다. 허용 전에는 LIVE를 표시하지 않는다.
 * `mirrored`는 화면 표시만 좌우 반전할지다(DEC-070). 서버로 보내는 프레임은 영상 원본을 캔버스로 떠서 보내므로 영향이 없다.
 * 허용은 됐지만 영상이 나오지 않는 경우(다른 앱이 카메라를 쓰는 중, 장치가 빠짐)에는 영상 트랙이 끊기거나(`ended`)
 * 멈추므로(`mute`) 실행 실패로 보고 LIVE를 내린다. 영상이 다시 나오면(`unmute`) 되돌린다.
 * 끊긴 트랙은 되살아나지 않으므로 `retry`로 카메라를 새로 연다.
 */
export function useCameraStream() {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [status, setStatus] = useState<CameraStatus>("requesting");
  // 화면에 거울처럼(좌우 반전) 보일지. 후면 카메라(`environment`)만 그대로 보이고 전면·노트북 웹캠은 거울처럼 보인다.
  const [mirrored, setMirrored] = useState(true);

  // 권한 거부는 다시 시도해도 바로 거절되므로 따로 알려 설정을 안내한다.
  const [denied, setDenied] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => {
    setStatus("requesting");
    setDenied(false);
    setAttempt((count) => count + 1);
  }, []);

  useEffect(() => {
    if (!navigator.mediaDevices?.getUserMedia) {
      // 브라우저가 카메라 API 자체를 지원하지 않는 드문 환경을 위한 즉시 실패 처리(파생 상태 아님).
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setStatus("error");
      return;
    }

    let cancelled = false;
    let activeStream: MediaStream | null = null;
    const detach: Array<() => void> = [];

    navigator.mediaDevices
      .getUserMedia({ video: true, audio: false })
      .then((stream) => {
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        activeStream = stream;
        const facingMode = stream
          .getVideoTracks()[0]
          ?.getSettings?.().facingMode;
        setMirrored(facingMode !== "environment");
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
        }
        for (const track of stream.getVideoTracks()) {
          const fail = () => {
            if (!cancelled) setStatus("error");
          };
          const recover = () => {
            if (!cancelled && !track.muted && track.readyState === "live") {
              setStatus("granted");
            }
          };
          track.addEventListener("ended", fail);
          track.addEventListener("mute", fail);
          track.addEventListener("unmute", recover);
          detach.push(() => {
            track.removeEventListener("ended", fail);
            track.removeEventListener("mute", fail);
            track.removeEventListener("unmute", recover);
          });
        }
        const hasLiveVideo = stream
          .getVideoTracks()
          .some((track) => track.readyState === "live" && !track.muted);
        setStatus(hasLiveVideo ? "granted" : "error");
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setDenied(
          error instanceof DOMException && error.name === "NotAllowedError",
        );
        setStatus("error");
      });

    return () => {
      cancelled = true;
      detach.forEach((off) => off());
      activeStream?.getTracks().forEach((track) => track.stop());
    };
  }, [attempt]);

  return { videoRef, status, mirrored, denied, retry };
}
