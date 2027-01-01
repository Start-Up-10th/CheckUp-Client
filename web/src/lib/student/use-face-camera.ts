"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export type FaceCameraStatus = "requesting" | "ready" | "lost" | "error";

/**
 * REQ-FACE-001 학생 휴대폰 얼굴 등록 카메라. 화면에 들어오면 셔터 없이 바로 앞 카메라를 켜고,
 * 화면을 벗어나면(언마운트) 트랙을 끈다. Strict Mode에서 effect가 두 번 실행돼도 늦게 도착한
 * 스트림은 바로 꺼진다.
 * 이 훅은 카메라를 켜고 영상을 화면에 보여 주기만 한다. 녹화는 화면이 `stream`을 받아
 * `촬영 중` 단계에만 하고(face-recorder.ts), 원본은 메모리에서만 쓰고 즉시 폐기한다(REQ-FACE-002).
 * 켜진 뒤 영상이 끊기면 `lost`가 되고, `restart`가 카메라를 새로 연다.
 */
export function useFaceCamera({ enabled }: { enabled: boolean }) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [status, setStatus] = useState<FaceCameraStatus>("requesting");
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      // 카메라 API가 없는 브라우저 — 즉시 실패로 표시한다(파생 상태 아님).
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setStatus("error");
      return;
    }

    let cancelled = false;
    let opened: MediaStream | null = null;

    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: "user" }, audio: false })
      .then((nextStream) => {
        if (cancelled) {
          nextStream.getTracks().forEach((track) => track.stop());
          return;
        }
        opened = nextStream;
        // `ended`는 장치가 빠지거나 권한이 회수될 때, `mute`는 전화·다른 앱 때문에 영상만 멈출 때 온다.
        // 직접 부른 `stop()`에는 둘 다 오지 않는다.
        const lose = () => {
          if (!cancelled) setStatus("lost");
        };
        nextStream.getTracks().forEach((track) => {
          track.addEventListener("ended", lose);
          track.addEventListener("mute", lose);
        });
        if (videoRef.current) videoRef.current.srcObject = nextStream;
        setStream(nextStream);
        setStatus("ready");
      })
      .catch(() => {
        if (!cancelled) setStatus("error");
      });

    return () => {
      cancelled = true;
      opened?.getTracks().forEach((track) => track.stop());
      setStream(null);
    };
  }, [enabled, attempt]);

  const markLost = useCallback(() => setStatus("lost"), []);
  const restart = useCallback(() => {
    setStatus("requesting");
    setAttempt((previous) => previous + 1);
  }, []);

  return { videoRef, status, stream, markLost, restart };
}
