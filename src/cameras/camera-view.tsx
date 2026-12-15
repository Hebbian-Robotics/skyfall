import { type TrackReference, VideoTrack } from "@livekit/components-react";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { SERVER_URL } from "../robot/server-url.js";
import { cameraTitle, type Feed } from "./feed.js";

/** RUA answers four camera requests at a time, shared by every camera. */
const SNAPSHOT_MILLISECONDS = 250;
const STALE_MILLISECONDS = 1_500;

/** A live picture that says so when it stops being live. */
export function CameraView({ feed }: { feed: Feed }) {
  const lastFrame = useRef<number | null>(null);
  const [condition, setCondition] = useState<"waiting" | "live" | "frozen">(
    "waiting",
  );
  const onFrame = useCallback(() => {
    lastFrame.current = performance.now();
    setCondition("live");
  }, []);
  useEffect(() => {
    const timer = setInterval(() => {
      if (
        lastFrame.current !== null &&
        performance.now() - lastFrame.current > STALE_MILLISECONDS
      )
        setCondition("frozen");
    }, 500);
    return () => clearInterval(timer);
  }, []);
  return (
    <div className="relative size-full bg-picture *:size-full *:object-contain">
      {feed.kind === "video" ? (
        <Video track={feed.track} onFrame={onFrame} />
      ) : feed.kind === "snapshots" ? (
        <Snapshots name={feed.name} onFrame={onFrame} />
      ) : (
        <p className="grid! place-items-center font-medium text-picture-foreground">
          No signal
        </p>
      )}
      {feed.kind !== "lost" && condition !== "live" && (
        <p className="absolute inset-0 grid place-items-center bg-picture/75 font-medium text-picture-foreground">
          {condition === "waiting" ? "Waiting for picture" : "Picture frozen"}
        </p>
      )}
    </div>
  );
}

function Video({
  track,
  onFrame,
}: {
  track: TrackReference;
  onFrame: () => void;
}) {
  const element = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const video = element.current;
    if (!video) return;
    const frame = () => {
      onFrame();
      callback = video.requestVideoFrameCallback(frame);
    };
    let callback = video.requestVideoFrameCallback(frame);
    return () => video.cancelVideoFrameCallback(callback);
  }, [onFrame]);
  return <VideoTrack ref={element} trackRef={track} />;
}

/**
 * WHY: The server repeats its last picture for a few seconds after a camera
 * stops. A picture with the same capture time is not a new one.
 *
 * The query is shared, so showing a camera twice does not fetch it twice.
 */
function Snapshots({ name, onFrame }: { name: string; onFrame: () => void }) {
  const image = useRef<HTMLImageElement>(null);
  const lastCapture = useRef<string | null>(null);
  const { data: picture } = useQuery({
    queryKey: ["snapshot", name],
    queryFn: async ({ signal }) => {
      const response = await fetch(
        `${SERVER_URL}/cameras/${encodeURIComponent(name)}`,
        { cache: "no-store", signal },
      );
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return {
        blob: await response.blob(),
        capturedAt: response.headers.get("x-captured-at-unix-ns"),
      };
    },
    retry: false,
    structuralSharing: false,
    refetchInterval: SNAPSHOT_MILLISECONDS,
    refetchIntervalInBackground: true,
    gcTime: 0,
  });
  useEffect(() => {
    if (!picture || !image.current) return;
    const url = URL.createObjectURL(picture.blob);
    image.current.src = url;
    const { capturedAt } = picture;
    if (capturedAt === null || capturedAt !== lastCapture.current) onFrame();
    lastCapture.current = capturedAt;
    return () => URL.revokeObjectURL(url);
  }, [picture, onFrame]);
  return <img ref={image} alt={`${cameraTitle(name)} camera`} />;
}
