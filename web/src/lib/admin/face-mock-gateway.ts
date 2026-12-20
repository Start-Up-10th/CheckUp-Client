import type { FaceResult } from "@/lib/admin/face-api";
import type { FaceGateway } from "@/lib/admin/face-gateway";

function known(studentNumber: number, studentName: string): FaceResult {
  return {
    trackId: `k${studentNumber}`,
    status: "KNOWN",
    studentName,
    studentNumber,
    attendance: "RECORDED",
    attempts: 1,
    qrRecommended: false,
  };
}

function unknown(trackId: string, attempts: number): FaceResult {
  return {
    trackId,
    status: "UNKNOWN",
    attempts,
    qrRecommended: attempts > 3,
  };
}

/** 확인용 페이지가 돌려주는 프레임 순서. 성공 → 실패 → 한 프레임에 성공·실패 → 같은 얼굴의 실패 누적이다. */
const DEMO_FRAMES: FaceResult[][] = [
  [],
  [known(2405, "김도현")],
  [unknown("a", 1)],
  [known(2412, "박서연"), unknown("b", 1)],
  [unknown("a", 2)],
  [unknown("a", 3)],
  [unknown("a", 4)],
  [known(2401, "정민수")],
];

/**
 * 서버 대신 정해진 프레임 순서를 돌려주는 얼굴 게이트웨이다. 로그인·카메라 서버 없이 화면을 보는 확인용 페이지와
 * 화면 테스트가 쓴다. 호출한 프레임 수를 돌며 반복한다.
 */
export function createMockFaceGateway(
  frames: FaceResult[][] = DEMO_FRAMES,
): FaceGateway {
  let sessions = 0;
  let sent = 0;
  // 나감 세션은 서버처럼 출석 대신 외출로 답한다(#413).
  const exitSessions = new Set<string>();
  return {
    createSession: async (_purpose, _floor, direction) => {
      const id = `mock-session-${(sessions += 1)}`;
      if (direction === "exit") exitSessions.add(id);
      return id;
    },
    closeSession: () => {},
    sendFrame: async (sessionId, _frame, frameId) => {
      const faces = frames[sent % frames.length];
      sent += 1;
      if (!exitSessions.has(sessionId)) return { frameId, faces };
      return {
        frameId,
        faces: faces.map((face) =>
          face.attendance === "RECORDED"
            ? { ...face, attendance: "OUT" }
            : face,
        ),
      };
    },
  };
}
