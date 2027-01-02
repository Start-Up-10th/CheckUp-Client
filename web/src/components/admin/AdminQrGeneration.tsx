"use client";

import { useEffect, useRef, useState } from "react";
import { DirectionBar } from "@/components/admin/DirectionBar";
import { QrCodeGenerationPanel } from "@/components/admin/QrCodeGenerationPanel";
import { QrCodeGenerationSkeleton } from "@/components/admin/QrCodeGenerationSkeleton";
import { ToastLayer } from "@/components/admin/Toast";
import { formatCountdown } from "@/lib/admin/qr-countdown";
import { RATE_LIMIT_MESSAGE, RateLimitedError } from "@/lib/rate-limit";
import type { Direction } from "@/lib/admin/direction";
import type { Purpose } from "@/lib/admin/purpose";
import { redirectToAdminLogin } from "@/lib/admin/admin-session";
import {
  createQrSession,
  heartbeatQrSession,
  closeQrSession,
  AdminUnauthorizedError,
  QrSessionNotFoundError,
} from "@/lib/admin/qr-api";
import { useWakeLock } from "@/lib/admin/use-wake-lock";

/** 용도 탭이 없어서(Figma 2026-10-06, DEC-036) QR은 기숙사 용도로 고정한다. */
const PURPOSE: Purpose = "dorm";
const HEARTBEAT_INTERVAL_MS = 20_000;
const EXPIRED_MESSAGE = "유효 시간이 만료되었습니다.";
/** 처음 발급 실패. 토스트의 `다시 시도`로 새 세션을 다시 발급한다(#352). */
const CREATE_FAILED_MESSAGE = "QR을 만들지 못했어요";

type ActiveSession = {
  sessionId: string;
  qrUrl: string;
  tokenExpiresAt: number;
  serverTimeOffset: number; // serverTime - clientTime at issuance
};

/**
 * REQ-ATT-003: 페이지 진입마다 새 QR 세션을 즉시 발급한다. 생성/종료 버튼과 용도 탭은 없다(DEC-036).
 * REQ-ATT-004: heartbeat(~20s)로 qrUrl을 교체하고 "남은 유효 시간" mm:ss를 보여준다.
 *
 * serverTimeOffset으로 브라우저 시계 오차를 보정해 tokenExpiresAt 기준 카운트다운을 계산한다.
 * 페이지 이탈 시 sendBeacon으로 해당 세션만 종료한다(다른 탭·관리자 세션 영향 없음).
 * #413: 제목 아래 `들어옴 / 나감` 전환을 바꾸면 이 페이지의 세션을 닫고 그 방향의 새 QR을 발급한다.
 * 나감 QR은 학생을 출석시키지 않고 외출 중으로만 바꾼다.
 */
export function AdminQrGeneration({
  initialDirection = "entry",
}: { initialDirection?: Direction } = {}) {
  useWakeLock();
  const [direction, setDirection] = useState<Direction>(initialDirection);
  const [session, setSession] = useState<ActiveSession | null>(null);
  const [now, setNow] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  // 서버가 요청이 너무 많다고(429) 한 동안 보이는 `잠시 후 다시 시도` 안내.
  const [rateLimited, setRateLimited] = useState(false);
  // sessionKey를 올려 heartbeat 404 시 세션 재생성을 트리거한다.
  const [sessionKey, setSessionKey] = useState(0);

  const sessionIdRef = useRef<string | null>(null);
  const heartbeatRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const retryRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    // effect 지역 변수여야 방향을 바꾼 뒤 늦게 온 이전 요청이 취소된 채로 남는다(#417).
    let cancelled = false;

    function clearHeartbeat() {
      if (heartbeatRef.current) {
        clearInterval(heartbeatRef.current);
        heartbeatRef.current = null;
      }
    }

    async function startSession() {
      clearHeartbeat();
      try {
        const data = await createQrSession(PURPOSE, direction);
        if (cancelled) {
          closeQrSession(data.sessionId);
          return;
        }
        sessionIdRef.current = data.sessionId;
        const offset = data.serverTime - Date.now();
        setSession({
          sessionId: data.sessionId,
          qrUrl: data.qrUrl,
          tokenExpiresAt: data.tokenExpiresAt,
          serverTimeOffset: offset,
        });
        setNow(Date.now());

        heartbeatRef.current = setInterval(async () => {
          const id = sessionIdRef.current;
          if (!id || cancelled) return;
          try {
            const hb = await heartbeatQrSession(id);
            if (cancelled) return;
            setRateLimited(false);
            setSession((prev) =>
              prev
                ? {
                    ...prev,
                    qrUrl: hb.qrUrl,
                    tokenExpiresAt: hb.tokenExpiresAt,
                    serverTimeOffset: hb.serverTime - Date.now(),
                  }
                : null,
            );
          } catch (err) {
            if (cancelled) return;
            if (err instanceof AdminUnauthorizedError) {
              // 관리자 세션이 끊기면 만료된 QR을 남기지 않고 로그인으로 보낸다.
              clearHeartbeat();
              sessionIdRef.current = null;
              setSession(null);
              redirectToAdminLogin();
            } else if (err instanceof RateLimitedError) {
              // 요청이 너무 많다는 안내: 기존 QR을 유지하고 안내만 보인 뒤 다음 주기에 다시 갱신한다.
              setRateLimited(true);
            } else if (err instanceof QrSessionNotFoundError) {
              // 서버 세션이 사라진 경우 새 세션을 생성한다.
              sessionIdRef.current = null;
              setSession(null);
              setSessionKey((k) => k + 1);
            }
            // 그 밖의 일시적 오류: 기존 QR을 유지하고 다음 주기에 다시 갱신한다.
            // 만료 시각은 연장하지 않으므로 만료되면 아래에서 QR을 내리고 안내한다(REQ-ATT-004).
          }
        }, HEARTBEAT_INTERVAL_MS);
      } catch (err) {
        if (cancelled) return;
        if (err instanceof AdminUnauthorizedError) {
          redirectToAdminLogin();
        } else if (err instanceof RateLimitedError) {
          // 요청이 너무 많다는 안내: Retry-After(없으면 1초) 뒤에 같은 세션 발급을 다시 시도한다.
          setRateLimited(true);
          retryRef.current = setTimeout(() => {
            setRateLimited(false);
            setSessionKey((k) => k + 1);
          }, err.retryAfterMs);
        } else {
          setError(CREATE_FAILED_MESSAGE);
        }
      }
    }

    startSession();

    function closeCurrentSession() {
      if (sessionIdRef.current) {
        closeQrSession(sessionIdRef.current);
        sessionIdRef.current = null;
      }
    }
    // 탭 닫기·새로고침·주소 이동은 정리 함수가 실행되지 않는다(REQ-ATT-003).
    function handlePageHide() {
      closeCurrentSession();
      setSession(null);
    }
    // 뒤로 가기 캐시에서 되살아난 화면은 종료된 세션 대신 새 QR을 발급한다.
    function handlePageShow(event: PageTransitionEvent) {
      if (!event.persisted) return;
      setError(null);
      setRateLimited(false);
      setSessionKey((k) => k + 1);
    }
    window.addEventListener("pagehide", handlePageHide);
    window.addEventListener("pageshow", handlePageShow);

    const tickTimer = setInterval(() => {
      if (!cancelled) setNow(Date.now());
    }, 1000);

    return () => {
      cancelled = true;
      window.removeEventListener("pagehide", handlePageHide);
      window.removeEventListener("pageshow", handlePageShow);
      clearInterval(tickTimer);
      clearHeartbeat();
      if (retryRef.current) {
        clearTimeout(retryRef.current);
        retryRef.current = null;
      }
      closeCurrentSession();
    };
  }, [sessionKey, direction]);

  const remaining =
    session && now !== null
      ? session.tokenExpiresAt - (now + session.serverTimeOffset)
      : null;
  // 만료된 QR은 화면에 남기지 않고 안내만 보여 준다. 갱신이 성공하면 새 QR로 돌아온다.
  const expired = !error && remaining !== null && remaining <= 0;
  const countdownLabel =
    !error && remaining !== null && remaining > 0
      ? formatCountdown(remaining)
      : undefined;
  // 오류·만료는 오류 배너, 429 안내만 있을 때는 안내(neutral) 배너다.
  const bannerMessage =
    error ??
    (expired ? EXPIRED_MESSAGE : rateLimited ? RATE_LIMIT_MESSAGE : null);
  const bannerVariant = !error && !expired && rateLimited ? "neutral" : "error";

  return (
    <div className="flex h-full w-full flex-col gap-3.5 px-4 pb-[7px] pt-3.5 md:gap-[22px] md:px-[22px] md:pb-[22px] md:pt-6 xl:gap-5 xl:px-8 xl:pb-7 xl:pt-7">
      <div className="flex w-full items-center justify-between md:items-end">
        <div className="flex flex-col gap-1 md:gap-[3px] xl:gap-1">
          <p className="hidden font-mono text-[10px] tracking-[1.8px] text-admin-textFaint md:block md:leading-[13px] xl:text-[11px] xl:leading-[15px] xl:tracking-[1.98px]">
            QR ISSUE
          </p>
          <h1 className="text-[22px] font-bold leading-[26px] tracking-[-0.44px] text-admin-text md:text-[26px] md:leading-[31px] md:tracking-[-0.78px] xl:text-[30px] xl:leading-[36px] xl:tracking-[-0.9px]">
            QR 코드 생성
          </h1>
        </div>
      </div>

      <DirectionBar
        direction={direction}
        onChange={(next) => {
          if (next === direction) return;
          // 다른 방향의 QR이 잠깐이라도 남지 않게 바로 내리고 새 세션을 기다린다.
          setSession(null);
          setError(null);
          setRateLimited(false);
          setDirection(next);
        }}
      />

      {/* 오류·만료·429 안내는 다른 화면의 상태 메시지와 같은 위쪽 가운데 토스트로 보인다. 상태가 풀릴 때까지 유지된다. */}
      <ToastLayer
        toast={
          bannerMessage
            ? {
                variant: bannerVariant,
                message: bannerMessage,
                ...(error && {
                  action: {
                    label: "다시 시도",
                    onClick: () => {
                      setError(null);
                      setSessionKey((k) => k + 1);
                    },
                  },
                }),
              }
            : null
        }
      />

      {session && countdownLabel ? (
        <QrCodeGenerationPanel
          qrValue={session.qrUrl}
          countdownLabel={countdownLabel}
        />
      ) : error || expired ? (
        // 오류·만료는 로딩 중으로 보이지 않게 움직이지 않는 빈 자리로 둔다. 안내는 토스트가 한다.
        <div className="flex w-full flex-1 rounded-[18px] bg-admin-surface xl:rounded-panel" />
      ) : (
        <QrCodeGenerationSkeleton />
      )}
    </div>
  );
}
