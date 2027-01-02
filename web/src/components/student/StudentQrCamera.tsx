"use client";

import { useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  QrConsentRequiredError,
  QrLoginRequiredError,
  QrNotStudentError,
  QrRoomNotAssignedError,
  submitQrAttendance,
} from "@/lib/student/qr-attendance-api";
import { parseQrToken } from "@/lib/student/parse-qr-token";
import {
  QR_DONE_RESULTS,
  type QrAttendanceResult,
} from "@/lib/student/qr-attendance-result";
import { RateLimitedError } from "@/lib/rate-limit";
import { saveQrReturnUrl } from "@/lib/student/qr-return-url";
import { useQrScanner } from "@/lib/student/use-qr-scanner";
import { ToastLayer, type ToastMessage } from "@/components/admin/Toast";
import { QrCameraHeader } from "./QrCameraHeader";
import { QrCameraSwitchButton } from "./QrCameraSwitchButton";
import { QrScanFrame } from "./QrScanFrame";
import { StudentErrorState } from "./StudentErrorState";
import { StudentShell } from "./StudentShell";

/**
 * 화면에 보여 줄 결과. 서버 판정 5종에 더해, 판정을 받지 못한 경우를 따로 둔다.
 * - notStudent: 학생 정보가 없는 계정(403, 교사 등)
 * - roomNotAssigned: 학생이지만 호실이 배정되지 않음(403)
 * - retry: 네트워크 오류·서버 오류. 판정이 아니므로 "유효하지 않은 QR"로 뭉개지 않는다.
 */
type QrOutcome =
  QrAttendanceResult | "notStudent" | "roomNotAssigned" | "retry";

/** 결과별 문구·색. 문구는 REQ-ATT-004/005와 Figma state messages(4:71, 345:43)를 따른다. */
const RESULT_MESSAGES: Record<QrOutcome, ToastMessage> = {
  approved: { variant: "success", message: "승인되었습니다" },
  // #413 외출·복귀. Figma에 없는 상태라 승인과 같은 성공 토스트로 안내한다(DEC-118).
  returned: { variant: "success", message: "복귀 처리되었습니다." },
  out: { variant: "success", message: "외출 처리되었습니다." },
  notAttended: {
    variant: "neutral",
    message: "출석한 뒤에 외출을 체크할 수 있어요.",
  },
  expired: {
    variant: "error",
    message: "만료된 QR입니다. 다시 스캔해 주세요.",
  },
  duplicate: { variant: "neutral", message: "이미 출석 처리된 QR입니다." },
  // Figma 04·메인 state messages(205:263)에서 이 문구가 빨간 메시지라 그대로 따른다.
  closed: {
    variant: "error",
    message: "지금은 출석 인증을 받고 있지 않습니다.",
  },
  invalid: { variant: "error", message: "유효하지 않은 QR입니다." },
  // Figma에 없는 상태라 기존 오류 토스트 스타일로 안내한다.
  notStudent: { variant: "error", message: "학생 계정만 출석할 수 있어요." },
  // 얼굴 등록의 `기숙사 호실이 배정된 학생만 등록할 수 있어요.`와 같은 말투로 정한 문구다(#262).
  roomNotAssigned: {
    variant: "error",
    message: "기숙사 호실이 배정된 학생만 출석할 수 있어요.",
  },
  retry: { variant: "error", message: "잠시 후 다시 시도해 주세요." },
};

/**
 * 페이지에 들어온 방법. 주소의 hash는 브라우저에서만 읽을 수 있어서, 확인하기 전(checking)에는
 * 카메라를 켜지 않는다. 링크(`/qr#t=<토큰>`)로 들어오면 link, 아니면 camera.
 */
type QrEntry = "checking" | "link" | "camera";

/** 노트북 폭(Tailwind xl). 이 폭부터는 카메라를 켜지 않고 핸드폰으로 출석하게 안내한다. 패드는 뒤 카메라가 있어 쓴다. */
const LAPTOP_QUERY = "(min-width: 1280px)";

function subscribeLaptop(onChange: () => void) {
  const query = window.matchMedia(LAPTOP_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

/** 서버·첫 렌더는 알 수 없어 null이다(노트북에서 카메라가 잠깐 켜지지 않게). */
function useIsLaptop(): boolean | null {
  return useSyncExternalStore(
    subscribeLaptop,
    () => window.matchMedia(LAPTOP_QUERY).matches,
    () => null,
  );
}

/** 승인 뒤 메인으로 가기까지(Figma에 없음 — 문구를 읽을 시간). */
const APPROVED_REDIRECT_MS = 1500;
/** 승인 외 결과 메시지를 보여 주고 다시 스캔을 시작하기까지. */
const RESULT_TOAST_MS = 2500;

/**
 * 학생 웹 QR 카메라(REQ-ATT-005). 핸드폰(Figma 4:43)은 어두운 화면에 `‹ QR 카메라`, 스캔 영역,
 * 안내 문구. 패드는 핸드폰과 같이 카메라를 쓰고, 노트북(xl, 228:2)은 카메라 없이 가운데 `핸드폰으로 QR 출석을 해주세요` 안내만 보인다(DEC-092).
 * QR을 읽으면 스캔을 멈추고 `/qr#t=<토큰>` 형식에서 토큰만 꺼내 서버 스캔 API에 보낸다. 승인이면 1.5초 뒤 메인으로 가고,
 * 그 밖의 결과는 2.5초 동안 메시지를 보여 준 뒤 다시 스캔한다.
 * 카메라를 쓸 수 없으면(권한 거부·카메라 없음, Figma에 없음) 공통 오류 화면에 카메라 문구를 넣는다.
 * 카메라가 둘 이상이면 오른쪽 위에 카메라 전환 버튼이 보인다(Figma에 없음, DEC-081).
 * 휴대폰 일반 카메라로 찍어 `/qr#t=<토큰>`으로 들어오면 카메라 없이 바로 제출한다(하네스 DEC-018).
 * 그 결과가 승인이 아니면 메시지를 보여 준 뒤 카메라를 켜서 다시 찍을 수 있게 한다.
 */
export function StudentQrCamera() {
  const router = useRouter();
  const [processing, setProcessing] = useState(false);
  const [result, setResult] = useState<QrOutcome | null>(null);
  const [entry, setEntry] = useState<QrEntry>("checking");
  // React 개발 모드(Strict Mode)에서 effect가 두 번 돌아도 진입 처리는 한 번만 한다.
  const entryHandled = useRef(false);
  // 결과 메시지를 보여 준 뒤 다시 스캔하기까지의 시간. 서버가 429로 Retry-After를 알려 주면 그만큼 기다린다.
  const holdMsRef = useRef(RESULT_TOAST_MS);

  // 토큰을 제출한다. 우리 QR 형식이 아니어서 토큰이 없으면(null) 서버를 부르지 않고 바로
  // "유효하지 않은 QR"로 보여 준다(하네스 DEC-018). 토큰은 로그에 남기지 않는다.
  // 로그인이 안 돼 있으면(401) 같은 QR로 돌아올 주소를 남기고 로그인으로 보낸다.
  // 필수 동의를 하지 않은 학생은 얼굴 등록 화면과 같이 동의 화면으로 보낸다(REQ-ATT-005, #262).
  const submitToken = useCallback(
    (token: string | null) => {
      setProcessing(true);
      holdMsRef.current = RESULT_TOAST_MS;
      if (!token) {
        setResult("invalid");
        return;
      }
      submitQrAttendance(token)
        .then(setResult)
        .catch((error: unknown) => {
          if (error instanceof QrLoginRequiredError) {
            saveQrReturnUrl(token);
            router.push("/login");
            return;
          }
          if (error instanceof QrConsentRequiredError) {
            router.replace("/consent");
            return;
          }
          if (error instanceof RateLimitedError) {
            // 요청이 너무 많다는 안내(429): `잠시 후 다시 시도해 주세요.`를 보이고 Retry-After 뒤에 다시 스캔한다.
            holdMsRef.current = Math.max(RESULT_TOAST_MS, error.retryAfterMs);
          }
          setResult(
            error instanceof QrNotStudentError
              ? "notStudent"
              : error instanceof QrRoomNotAssignedError
                ? "roomNotAssigned"
                : "retry",
          );
        });
    },
    [router],
  );

  // 웹 내부 카메라로 읽은 QR 값에서 `#t=` 토큰만 꺼내 제출한다.
  const handleDetect = useCallback(
    (qrText: string) => submitToken(parseQrToken(qrText)),
    [submitToken],
  );

  // 휴대폰 일반 카메라로 QR을 찍으면 `/qr#t=<토큰>`으로 들어온다(하네스 DEC-018). 이때는 카메라를
  // 켜지 않고 바로 제출한다. 제출한 뒤 주소에서 `#t=…`를 지워 새로고침·뒤로가기로 같은 토큰을 다시
  // 제출하지 않게 한다. `#t=`로 시작하지만 형식이 다르면 서버를 부르지 않고 "유효하지 않은 QR"이다.
  useEffect(() => {
    if (entryHandled.current) return;
    entryHandled.current = true;
    const { hash, href, pathname, search } = window.location;
    const fromLink = hash.startsWith("#t=");
    // 브라우저 주소를 읽은 뒤에야 정할 수 있는 값이라 effect에서 한 번 정한다(파생 상태 아님).
    setEntry(fromLink ? "link" : "camera");
    if (!fromLink) return;
    // 진입할 때 한 번만 서버에 제출을 시작한다(entryHandled로 중복 방지). 제출 시작과 함께
    // "처리 중" 상태를 켜는 것이라 렌더가 연쇄로 반복되지 않는다.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    submitToken(parseQrToken(href));
    window.history.replaceState(window.history.state, "", pathname + search);
  }, [submitToken]);

  const isLaptop = useIsLaptop();
  const { videoRef, status, canSwitch, mirrored, switchCamera } = useQrScanner({
    onDetect: handleDetect,
    paused: processing,
    enabled: entry === "camera" && isLaptop === false,
  });

  useEffect(() => {
    if (!result) return;
    const timer =
      typeof result === "string" &&
      QR_DONE_RESULTS.includes(result as QrAttendanceResult)
        ? setTimeout(() => router.push("/main"), APPROVED_REDIRECT_MS)
        : setTimeout(() => {
            setResult(null);
            setProcessing(false);
            // 링크로 들어와 승인되지 않았으면(만료·중복·종료·형식 오류) 카메라를 켜 다시 찍게 한다
            // (Figma·계약에 없어 정한 흐름). 이미 카메라로 들어왔으면 그대로다.
            setEntry("camera");
          }, holdMsRef.current);
    return () => clearTimeout(timer);
  }, [result, router]);

  return (
    <StudentShell showTabBar={false} sidebarTone="camera">
      <main className="relative flex flex-1 flex-col bg-admin-ink xl:bg-admin-bg">
        <QrCameraHeader />
        {canSwitch && status === "scanning" && isLaptop === false ? (
          <QrCameraSwitchButton onClick={switchCamera} />
        ) : null}
        <div className="flex flex-1 flex-col items-center justify-center gap-[30px] px-[18px] pb-10 md:gap-6">
          <h1 className="hidden text-[22px] font-bold leading-normal tracking-[-0.44px] text-white xl:block xl:text-admin-text">
            핸드폰으로 QR 출석을 해주세요
          </h1>
          <p className="hidden text-sm leading-normal text-white/50 xl:block xl:text-admin-textMuted">
            노트북 카메라로는 QR을 인식하지 않아요
          </p>
          {status === "error" ? (
            <div className="w-full max-w-[354px] overflow-hidden rounded-control xl:hidden">
              <StudentErrorState
                title="카메라를 사용할 수 없어요"
                description="브라우저 설정에서 카메라 권한을 허용해 주세요."
                onRetry={() => window.location.reload()}
              />
            </div>
          ) : (
            <div className="xl:hidden">
              <QrScanFrame videoRef={videoRef} mirrored={mirrored} />
            </div>
          )}
          <p className="text-sm leading-normal text-white/55 xl:hidden">
            QR 코드를 사각형 안에 맞춰 주세요
          </p>
        </div>
      </main>
      {/* 결과는 다른 화면의 상태 메시지와 같은 토스트(위쪽 가운데)로 보이고 결과가 사라지면 닫힌다. */}
      <ToastLayer toast={result ? RESULT_MESSAGES[result] : null} />
    </StudentShell>
  );
}
