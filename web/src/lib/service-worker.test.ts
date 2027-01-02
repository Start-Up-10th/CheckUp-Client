import { readFileSync } from "node:fs";

type FetchListener = (event: {
  request: { method: string; url: string };
  respondWith: (response: Promise<Response>) => void;
}) => void;

describe("public/sw.js 캐시 저장 실패(#432)", () => {
  it.each(["/_next/static/a.js", "/icons/a.svg"])(
    "%s: 저장에 실패해도 응답은 돌려주고 처리되지 않은 오류를 남기지 않는다",
    async (path) => {
      const listeners: Record<string, FetchListener> = {};
      // vi.fn은 돌려준 Promise에 처리기를 붙여 처리되지 않은 거부가 가려지므로 일반 함수를 쓴다.
      let puts = 0;
      const put = () => {
        puts += 1;
        return Promise.reject(new Error("quota"));
      };
      const response = new Response("ok");
      new Function(
        "self",
        "caches",
        "fetch",
        readFileSync("public/sw.js", "utf8"),
      )(
        {
          location: { origin: "https://app.test" },
          addEventListener: (type: string, listener: FetchListener) => {
            listeners[type] = listener;
          },
        },
        { open: async () => ({ match: async () => undefined, put }) },
        async () => response,
      );

      let result: Promise<Response> | undefined;
      listeners.fetch({
        request: { method: "GET", url: `https://app.test${path}` },
        respondWith: (value) => (result = value),
      });

      await expect(result).resolves.toBe(response);
      // 처리되지 않은 거부는 다음 태스크에서 보고된다.
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(puts).toBe(1);
    },
  );
});
