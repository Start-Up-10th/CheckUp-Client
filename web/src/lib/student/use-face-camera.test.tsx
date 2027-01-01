import { act, renderHook } from "@testing-library/react";
import { useFaceCamera } from "./use-face-camera";

function fakeStream() {
  const track = Object.assign(new EventTarget(), { stop: vi.fn() });
  return { track, stream: { getTracks: () => [track] } };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useFaceCamera", () => {
  it.each(["ended", "mute"])(
    "%s가 오면 lost가 되고 restart로 카메라를 새로 연다",
    async (type) => {
      const first = fakeStream();
      const second = fakeStream();
      const getUserMedia = vi
        .fn()
        .mockResolvedValueOnce(first.stream)
        .mockResolvedValueOnce(second.stream);
      vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
      const { result } = renderHook(() => useFaceCamera({ enabled: true }));
      await act(async () => {});

      act(() => {
        first.track.dispatchEvent(new Event(type));
      });
      expect(result.current.status).toBe("lost");

      await act(async () => result.current.restart());

      expect(first.track.stop).toHaveBeenCalled();
      expect(result.current.status).toBe("ready");
      expect(result.current.stream).toBe(second.stream);
    },
  );
});
