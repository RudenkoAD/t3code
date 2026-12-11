import {
  AuthOrchestrationOperateScope,
  EnvironmentId,
  ThreadId,
  type AuthSessionState,
} from "@t3tools/contracts";
import { useAtomInitialValues, useAtomValue } from "@effect/atom-react";
import * as Effect from "effect/Effect";
import { AsyncResult, AtomRegistry } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { AppAtomRegistryProvider } from "~/rpc/atomRegistry";
import { environmentSession } from "~/state/session";
import { codexRealtimeEnvironment } from "~/state/codexRealtime";
import { render } from "../../../test/render";
import { CodexRealtimeButton } from "./CodexRealtimeButton";

class TestPeerConnection {
  static latest: TestPeerConnection;
  connectionState: RTCPeerConnectionState = "new";
  iceGatheringState: RTCIceGatheringState = "complete";
  signalingState: RTCSignalingState = "stable";
  localDescription: RTCSessionDescription | null = {
    type: "offer",
    sdp: "offer-sdp",
    toJSON: () => ({ type: "offer", sdp: "offer-sdp" }),
  };
  onconnectionstatechange: (() => void) | null = null;
  ontrack: ((event: RTCTrackEvent) => void) | null = null;
  addEventListener = vi.fn();
  removeEventListener = vi.fn();
  addTrack = vi.fn();
  createDataChannel = vi.fn();
  createOffer = vi.fn(async () => ({ type: "offer" as const, sdp: "offer-sdp" }));
  setLocalDescription = vi.fn(async () => undefined);
  setRemoteDescription = vi.fn(async () => undefined);
  close = vi.fn();

  constructor() {
    TestPeerConnection.latest = this;
  }
}

const environmentId = EnvironmentId.make("environment-1");
const threadId = ThreadId.make("thread-1");
const replacementThreadId = ThreadId.make("thread-2");

const session: AuthSessionState = {
  authenticated: true,
  auth: {
    policy: "loopback-browser",
    bootstrapMethods: [],
    sessionMethods: [],
    sessionCookieName: "session",
  },
  scopes: [AuthOrchestrationOperateScope],
};

function Fixture({
  registry,
  currentEnvironmentId = environmentId,
  currentThreadId = threadId,
}: {
  readonly registry: ReturnType<typeof AtomRegistry.make>;
  readonly currentEnvironmentId?: EnvironmentId;
  readonly currentThreadId?: ThreadId;
}) {
  return (
    <AppAtomRegistryProvider registry={registry}>
      <SeededButton currentEnvironmentId={currentEnvironmentId} currentThreadId={currentThreadId} />
    </AppAtomRegistryProvider>
  );
}

function SeededButton({
  currentEnvironmentId,
  currentThreadId,
}: {
  readonly currentEnvironmentId: EnvironmentId;
  readonly currentThreadId: ThreadId;
}) {
  const sessionAtom = environmentSession.sessionStateAtom(environmentId);
  useAtomInitialValues([[sessionAtom, AsyncResult.success(session)]]);
  useAtomValue(sessionAtom);
  return (
    <CodexRealtimeButton
      environmentId={currentEnvironmentId}
      threadId={currentThreadId}
      disabled={false}
    />
  );
}

function stubWebRtc(): Disposable {
  vi.stubGlobal("RTCPeerConnection", TestPeerConnection);
  return {
    [Symbol.dispose]: () => vi.unstubAllGlobals(),
  };
}

it("negotiates audio and stops the server session using its original identity", async () => {
  const track = { enabled: true, stop: vi.fn() };
  const stream = {
    getTracks: () => [track],
    getAudioTracks: () => [track],
  } as unknown as MediaStream;
  const getUserMedia = vi.spyOn(navigator.mediaDevices, "getUserMedia").mockResolvedValue(stream);
  using _webRtc = stubWebRtc();
  using start = vi
    .spyOn(codexRealtimeEnvironment.start, "run")
    .mockReturnValue(Effect.succeed({ answer: "answer-sdp" }));
  using stop = vi.spyOn(codexRealtimeEnvironment.stop, "run").mockReturnValue(Effect.void);

  const registry = AtomRegistry.make();
  await using screen = await render(<Fixture registry={registry} />);
  await page.getByRole("button", { name: "Start live voice" }).click();
  await expect.element(page.getByRole("button", { name: "Mute live voice" })).toBeVisible();

  expect(getUserMedia).toHaveBeenCalledWith({ audio: true });
  expect(TestPeerConnection.latest.setRemoteDescription).toHaveBeenCalledWith({
    type: "answer",
    sdp: "answer-sdp",
  });
  expect(start.mock.calls[0]?.[1]).toMatchObject({
    environmentId,
    input: { threadId, offer: "offer-sdp" },
  });

  await page.getByRole("button", { name: "Mute live voice" }).click();
  expect(track.enabled).toBe(false);
  await screen.rerender(<Fixture registry={registry} currentThreadId={replacementThreadId} />);
  await page.getByRole("button", { name: "Stop live voice" }).click();

  expect(track.stop).toHaveBeenCalledOnce();
  expect(TestPeerConnection.latest.close).toHaveBeenCalledOnce();
  expect(stop.mock.calls[0]?.[1]).toMatchObject({
    environmentId,
    input: { threadId, callId: expect.any(String) },
  });
});

it("stops a stream granted after the user cancels microphone permission", async () => {
  const track = { enabled: true, stop: vi.fn() };
  const stream = {
    getTracks: () => [track],
    getAudioTracks: () => [track],
  } as unknown as MediaStream;
  let resolvePermission: ((value: MediaStream) => void) | undefined;
  const permission = new Promise<MediaStream>((resolve) => {
    resolvePermission = resolve;
  });
  vi.spyOn(navigator.mediaDevices, "getUserMedia").mockReturnValue(permission);
  using _webRtc = stubWebRtc();
  using start = vi.spyOn(codexRealtimeEnvironment.start, "run");

  await using _screen = await render(<Fixture registry={AtomRegistry.make()} />);
  await page.getByRole("button", { name: "Start live voice" }).click();
  await page.getByRole("button", { name: "Cancel live voice startup" }).click();
  resolvePermission?.(stream);

  await expect.element(page.getByRole("button", { name: "Start live voice" })).toBeVisible();
  expect(track.stop).toHaveBeenCalledOnce();
  expect(start).not.toHaveBeenCalled();
});
