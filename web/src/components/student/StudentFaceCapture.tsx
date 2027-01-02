"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ToastLayer } from "@/components/admin/Toast";
import {
  FaceLoginRequiredError,
  FaceNotStudentError,
  enrollFace,
  fetchFaceStatus,
} from "@/lib/student/face-enroll-api";
import {
  pickFaceVideoType,
  startFaceRecording,
} from "@/lib/student/face-recorder";
import { useFaceCamera } from "@/lib/student/use-face-camera";
import { FaceCaptureActions } from "./FaceCaptureActions";
import { FaceCaptureStatus } from "./FaceCaptureStatus";
import { FaceTurnGuide } from "./FaceTurnGuide";
import { StudentErrorState } from "./StudentErrorState";
import { RATE_LIMIT_MESSAGE, RateLimitedError } from "@/lib/rate-limit";
import {
  faceFlowDonePath,
  faceFlowQuery,
  type FaceFlow,
} from "@/lib/student/face-flow";

type Phase = "countdown" | "capturing" | "done";

/** 화면에 들어올 때 서버에서 확인한 결과. checking 동안에는 카메라를 켜지 않는다. */
type Entry = "checking" | "allowed" | "notStudent" | "notEligible";

/** 등록 실패 종류. rejected·lowLight·multipleFaces는 서버가 영상을 거절한 경우(422)다. */
type Failure =
  | "rejected"
  | "lowLight"
  | "multipleFaces"
  | "failed"
  | "cameraLost"
  | "notStudent"
  | "rateLimited"
  | "resetUnavailable";

// rejected·lowLight·failed 문구는 REQ-FACE-001. 여러 명 문구는 명세·Figma에 없어 같은 말투로 정했다.
const FAILURE_MESSAGES: Record<Failure, string> = {
  rejected: "얼굴 인식에 실패했습니다. 다시 촬영해 주세요.",
  lowLight: "조명이 어두워요. 밝은 곳에서 촬영해 주세요.",
  multipleFaces: "여러 명의 얼굴이 보여요. 본인만 나오게 다시 촬영해 주세요.",
  failed: "얼굴 등록에 실패했습니다. 다시 시도해 주세요.",
  cameraLost: "카메라 연결이 끊겼어요. 다시 촬영해 주세요.",
  notStudent: "학생 계정만 이용할 수 있어요.",
  rateLimited: RATE_LIMIT_MESSAGE,
  // 다시 등록이 409(동시 요청 경합 같은 예외)로 거절됐을 때. 서버는 재등록을 허용하므로 일시 오류로 안내한다(DEC-072).
  resetUnavailable:
    "얼굴을 다시 등록하지 못했어요. 잠시 후 다시 시도해 주세요.",
};

const COUNTDOWN_FROM = 3;
/** "촬영 중" 단계 길이(Figma에 없음 — 약 100프레임 ≈ 초당 30장 × 3초). */
const CAPTURE_MS = 3000;

/**
 * 학생 최초 얼굴 등록(REQ-FACE-001). 셔터 없이 카메라가 준비되면 3→2→1 후 자동 촬영,
 * 카운트다운(Figma 4:2) → 촬영 중(692:5) → 완료(692:24) 세 단계. 완료에서 `다시 찍기`는
 * 카운트다운부터, `완료`는 서버에 등록한 뒤 학생 홈으로 간다. 노트북에서도 같은 흐름으로 촬영한다(DEC-061).
 *
 * 들어오면 서버에서 본인 상태를 확인한다(`GET /api/v1/face/me`). 이미 등록했으면 학생 홈으로(`얼굴 재설정`으로
 * 들어온 다시 등록은 그대로 촬영한다, DEC-067·072), 필수 동의가 없으면 동의 화면으로, 로그인이 안 돼 있으면 로그인 화면으로 보낸다. 등록 대상이
 * 아니면(서버 기준: 기숙사 호실이 배정된 학생만) 카메라를 켜지 않고 안내만 보인다. 확인이 실패하면(서버 오류)
 * 촬영은 막지 않는다 — 등록 요청에서 같은 판정을 다시 받는다.
 *
 * 개인정보(REQ-FACE-002): `촬영 중` 단계에만 카메라 영상을 메모리에 녹화하고, `완료`를 누르면 그 영상
 * 하나를 서버로 보낸다(`POST /api/v1/face/enrollments`). 영상은 저장·기록하지 않고, 등록 성공·실패·
 * 다시 찍기·화면 이탈 때 바로 버린다. 그래서 등록이 실패하면 보낼 영상이 없어 `완료`는 막히고 `다시 찍기`로
 * 새로 촬영한다. 프레임 추출·품질 평가는 서버(AI)가 한다.
 *
 * 노트북 폭(md 이상)은 Figma가 없어 같은 화면을 키워 보여 준다: 카메라 화면은 가운데 최대 816px 4:3 둥근 상자, 카운트다운 숫자
 * 160px, 단계 안내·버튼도 크게(DEC-061). 화면은 Figma 그대로다(카운트다운 숫자와 아래 단계 안내, 코너 가이드·"얼굴을 화면 안에 맞춰 주세요"
 * 없음 — 사용자 결정 2026-09-25). 단, 카운트다운·촬영 중에는 단계 안내 위에 `고개를 상하좌우로 천천히 돌려 주세요`를 더한다(사용자 요청 2026-10-13, DEC-083). 영상은 셀카처럼 좌우 반전한다(보내는 영상은 반전하지 않은 원본). 위 56px
 * 흰 띠는 Figma의 가짜 상태바 자리라 사용자 결정(2026-10-08)으로 없애고 그 자리까지 카메라로 채운다. 실패 문구 위치·등록 중 안내·녹화를 지원하지 않는
 * 브라우저 안내는 Figma에 없어 기존 오류 배너·오류 화면을 썼다.
 */
export function StudentFaceCapture({
  mode = "enroll",
  fromAdmin = false,
}: {
  /** `reset`: 마이페이지 `얼굴 재설정`으로 들어온 다시 등록. 이미 등록돼 있어도 홈으로 돌려보내지 않는다. */
  mode?: "enroll" | "reset";
  /** 관리자 마이페이지에서 시작했다. 끝나면 학생 홈 대신 관리자 마이페이지로 돌아간다. */
  fromAdmin?: boolean;
}) {
  const flow: FaceFlow = { reset: mode === "reset", fromAdmin };
  const router = useRouter();
  const [entry, setEntry] = useState<Entry>("checking");
  const { videoRef, status, stream, markLost, restart } = useFaceCamera({
    enabled: entry === "allowed",
  });
  const [phase, setPhase] = useState<Phase>("countdown");
  const [count, setCount] = useState(COUNTDOWN_FROM);
  // 촬영본은 화면 상태(state)가 아니라 ref에만 둔다 — 화면에 그리지 않고, 버릴 때 참조만 끊으면 된다.
  const videoBlobRef = useRef<Blob | null>(null);
  const [hasVideo, setHasVideo] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchFaceStatus()
      .then(({ consented, eligible, enrolled }) => {
        if (cancelled) return;
        if (enrolled && mode !== "reset") {
          router.replace(faceFlowDonePath({ reset: false, fromAdmin }));
        } else if (!consented) {
          router.replace(
            `/consent${faceFlowQuery({ reset: mode === "reset", fromAdmin })}`,
          );
        } else setEntry(eligible ? "allowed" : "notEligible");
      })
      .catch((reason: unknown) => {
        if (cancelled) return;
        if (reason instanceof FaceLoginRequiredError) router.replace("/login");
        else if (reason instanceof FaceNotStudentError) setEntry("notStudent");
        else setEntry("allowed");
      });
    return () => {
      cancelled = true;
    };
  }, [router, mode, fromAdmin]);

  useEffect(() => {
    if (status !== "ready" || phase !== "countdown") return;
    const timer = setTimeout(() => {
      if (count > 1) setCount(count - 1);
      else setPhase("capturing");
    }, 1000);
    return () => clearTimeout(timer);
  }, [status, phase, count]);

  useEffect(() => {
    if (status !== "ready" || phase !== "capturing" || !stream) return;
    let recording: ReturnType<typeof startFaceRecording>;
    try {
      recording = startFaceRecording(stream);
    } catch {
      // 트랙이 이미 끝난 영상은 `MediaRecorder.start()`가 던진다.
      markLost();
      return;
    }
    if (!recording) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      recording
        .finish()
        .then((video) => {
          if (cancelled) return;
          videoBlobRef.current = video;
          setHasVideo(true);
        })
        .catch(() => {
          if (!cancelled) setFailure("failed");
        })
        .finally(() => {
          if (!cancelled) setPhase("done");
        });
    }, CAPTURE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      recording.discard();
    };
  }, [status, phase, stream, markLost]);

  // 화면을 벗어난 뒤 온 등록 응답으로는 화면을 옮기지 않는다.
  const mounted = useRef(true);
  // 화면을 벗어나면 보내지 않은 촬영본을 버린다.
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      videoBlobRef.current = null;
    };
  }, []);

  const discardVideo = () => {
    videoBlobRef.current = null;
    setHasVideo(false);
  };

  const retake = () => {
    discardVideo();
    setFailure(null);
    setCount(COUNTDOWN_FROM);
    setPhase("countdown");
    restart();
  };

  const complete = () => {
    const video = videoBlobRef.current;
    if (!video || submitting) return;
    setSubmitting(true);
    setFailure(null);
    enrollFace(video)
      .then((result) => {
        if (!mounted.current) return;
        if (result === "alreadyRegistered" && mode === "reset") {
          // 다시 등록이 409로 거절됐다(경합 등). 홈으로 보내지 않고 안내한다.
          setFailure("resetUnavailable");
        } else if (result === "registered" || result === "alreadyRegistered") {
          router.push(faceFlowDonePath(flow));
        } else if (result === "consentRequired") {
          router.replace(`/consent${faceFlowQuery(flow)}`);
        } else if (result === "notEligible") {
          setEntry("notEligible");
        } else {
          setFailure(result);
        }
      })
      .catch((reason: unknown) => {
        if (!mounted.current) return;
        if (reason instanceof FaceLoginRequiredError) {
          router.replace("/login");
          return;
        }
        setFailure(
          reason instanceof FaceNotStudentError
            ? "notStudent"
            : reason instanceof RateLimitedError
              ? "rateLimited"
              : "failed",
        );
      })
      .finally(() => {
        discardVideo();
        setSubmitting(false);
      });
  };

  // 이미 찍어 둔 영상이 있으면 카메라가 끊겨도 `완료`로 보낼 수 있어 안내하지 않는다.
  const cameraLost = status === "lost" && !hasVideo && !submitting;
  const done = phase === "done" || cameraLost;
  const shownFailure = failure ?? (cameraLost ? "cameraLost" : null);
  // 서버가 받는 형식으로 녹화할 수 없는 브라우저. 카메라가 켜진 뒤(브라우저에서만) 확인한다.
  const cannotRecord = status === "ready" && pickFaceVideoType() === null;
  const statusMessage = submitting
    ? "얼굴을 등록하고 있어요"
    : phase === "countdown"
      ? `${count}초 후 자동으로 촬영합니다`
      : phase === "capturing"
        ? "촬영 중이에요"
        : "촬영이 완료되었어요";

  return (
    <main className="flex min-h-dvh flex-col bg-admin-surface md:items-center md:justify-center md:bg-admin-bg md:py-10">
      {/* 등록 실패는 다른 화면의 상태 메시지와 같은 토스트로 보이고 다시 찍으면 닫힌다. */}
      <ToastLayer
        toast={
          shownFailure
            ? {
                variant: shownFailure === "rateLimited" ? "neutral" : "error",
                message: FAILURE_MESSAGES[shownFailure],
              }
            : null
        }
      />

      <div className="flex flex-1 flex-col md:w-full md:max-w-[880px] md:flex-none md:px-8">
        <h1 className="sr-only">얼굴 등록</h1>
        {entry === "notStudent" ? (
          <div className="flex flex-1 items-center justify-center px-[18px]">
            <StudentErrorState
              title="학생 계정만 이용할 수 있어요"
              description="학생 계정으로 로그인해 주세요."
              onRetry={() => window.location.reload()}
            />
          </div>
        ) : entry === "notEligible" ? (
          <div className="flex flex-1 items-center justify-center px-[18px]">
            <StudentErrorState
              title="얼굴 등록 대상이 아니에요"
              description="기숙사 호실이 배정된 학생만 등록할 수 있어요."
              onRetry={() => window.location.reload()}
            />
          </div>
        ) : status === "error" ? (
          <div className="flex flex-1 items-center justify-center px-[18px]">
            <StudentErrorState
              title="카메라를 사용할 수 없어요"
              description="카메라 연결과 권한을 확인해 주세요."
              onRetry={() => window.location.reload()}
            />
          </div>
        ) : cannotRecord ? (
          <div className="flex flex-1 items-center justify-center px-[18px]">
            <StudentErrorState
              title="이 브라우저에서는 얼굴을 등록할 수 없어요"
              description="크롬이나 사파리 최신 버전에서 다시 시도해 주세요."
              onRetry={() => window.location.reload()}
            />
          </div>
        ) : (
          <>
            <div className="relative flex flex-1 flex-col items-center justify-center overflow-hidden bg-[#f0f0f1] dark:bg-admin-rowSurface md:aspect-[4/3] md:flex-none md:rounded-3xl">
              <video
                ref={videoRef}
                autoPlay
                muted
                playsInline
                aria-label="얼굴 촬영 카메라 화면"
                className="absolute inset-0 size-full -scale-x-100 object-cover"
              />
              {phase === "countdown" && status === "ready" && (
                <span
                  aria-hidden="true"
                  className="relative font-mono text-8xl font-semibold leading-normal text-admin-text md:text-[160px]"
                >
                  {count}
                </span>
              )}
              <div
                className={`absolute inset-x-0 flex flex-col items-center gap-2 md:gap-3 ${
                  done
                    ? "bottom-[34px] md:bottom-8"
                    : "bottom-[116px] md:bottom-24"
                }`}
              >
                {!done && status === "ready" && <FaceTurnGuide />}
                {!cameraLost && (
                  <FaceCaptureStatus
                    message={statusMessage}
                    done={done && hasVideo && !submitting}
                  />
                )}
              </div>
            </div>
            {done && (
              <div className="pb-8 pt-[22px] md:pb-0 md:pt-6">
                <FaceCaptureActions
                  onRetake={retake}
                  onComplete={complete}
                  retakeDisabled={submitting}
                  completeDisabled={submitting || !hasVideo}
                />
              </div>
            )}
          </>
        )}
      </div>
    </main>
  );
}
