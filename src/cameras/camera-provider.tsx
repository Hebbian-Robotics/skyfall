import {
  LiveKitRoom,
  useConnectionState,
  useTracks,
} from "@livekit/components-react";
import { useQuery } from "@tanstack/react-query";
import { RuaHttpError, roomAccessSchema, ruaRequest } from "hebbian-rua";
import { ConnectionState, DisconnectReason, Track } from "livekit-client";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { cameraClient, endpoint, robotHeaders } from "../robot/server.js";
import { addPlaces, arrangeFeeds, type Feed, fillPlaces } from "./feed.js";

const RETRY_MILLISECONDS = 2_000;
const LIST_MILLISECONDS = 5_000;
/** How often to ask whether a server without LiveKit has gained it. */
const RECHECK_MILLISECONDS = 15_000;
const ROOM_OPTIONS = { adaptiveStream: true };
/** RUA publishes webcams, and other publishers may not label their source. */
const SOURCES = [Track.Source.Camera, Track.Source.Unknown];

interface Cameras {
  /** In a fixed order. A camera that stops sending keeps its place. */
  feeds: readonly Feed[];
  /** False when the RUA server runs without LiveKit. Null until it answers. */
  serverHasLiveKit: boolean | null;
}

const CamerasContext = createContext<Cameras | null>(null);

export function useCameras(): Cameras {
  const cameras = useContext(CamerasContext);
  if (!cameras) throw new Error("useCameras needs a CameraProvider.");
  return cameras;
}

const viewerId = crypto.randomUUID();
async function robotRooms() {
  try {
    return roomAccessSchema.parse(
      await ruaRequest(
        `${endpoint.serverUrl}/media/access-token?viewer_id=${viewerId}`,
        { headers: await robotHeaders(), redirect: "error" },
      ),
    );
  } catch (error: unknown) {
    // The server answers 409 when it runs without LiveKit.
    if (error instanceof RuaHttpError && error.status === 409) return null;
    throw error;
  }
}

export function CameraProvider({ children }: { children: ReactNode }) {
  const [groups, setGroups] = useState<Record<string, readonly Feed[]>>({});
  const [places, setPlaces] = useState<readonly string[]>([]);
  const access = useQuery({
    queryKey: ["robot rooms"],
    queryFn: robotRooms,
    retry: true,
    retryDelay: RETRY_MILLISECONDS,
    staleTime: Number.POSITIVE_INFINITY,
    refetchOnReconnect: false,
    refetchInterval: ({ state }) =>
      state.data === null ? RECHECK_MILLISECONDS : false,
    refetchIntervalInBackground: true,
  });
  const listing = useQuery({
    queryKey: ["cameras"],
    queryFn: async () => (await cameraClient()).cameraNames(),
    refetchInterval: LIST_MILLISECONDS,
    refetchIntervalInBackground: true,
  });

  const publish = useCallback((group: string, feeds: readonly Feed[]) => {
    setGroups((previous) => ({ ...previous, [group]: feeds }));
  }, []);

  // A dropped room needs a new token, so ask for access again.
  const refetchAccess = access.refetch;
  const retry = useRef<ReturnType<typeof setTimeout>>(undefined);
  const onRoomLost = useCallback(() => {
    clearTimeout(retry.current);
    retry.current = setTimeout(() => void refetchAccess(), RETRY_MILLISECONDS);
  }, [refetchAccess]);
  useEffect(() => () => clearTimeout(retry.current), []);

  const shared = access.data?.shared_cameras ?? [];
  const sharedNames = new Set(shared.map(({ name }) => name));

  const sending = useMemo(() => {
    // Some cameras never reach the room, such as a simulator's. Video comes
    // first, so a snapshot feed gives way once its camera is in the room.
    const snapshots: Feed[] = (listing.data ?? []).map((name) => ({
      kind: "snapshots",
      name,
    }));
    return arrangeFeeds([...Object.values(groups), snapshots]);
  }, [groups, listing.data]);
  const placed = addPlaces(places, sending);
  if (placed !== places) setPlaces(placed);

  const cameras = useMemo(
    () => ({
      feeds: fillPlaces(placed, sending),
      serverHasLiveKit: access.data === undefined ? null : access.data !== null,
    }),
    [placed, sending, access.data],
  );

  return (
    <CamerasContext value={cameras}>
      {children}
      {access.data && (
        <WatchedRoom
          key={`robot ${access.dataUpdatedAt}`}
          group="robot"
          grant={access.data}
          accepts={(name) => !sharedNames.has(name)}
          onFeeds={publish}
          onLost={onRoomLost}
        />
      )}
      {shared.map((camera) => (
        <WatchedRoom
          key={`${camera.name} ${access.dataUpdatedAt}`}
          group={`shared ${camera.name}`}
          grant={camera}
          accepts={(name) => name === camera.name}
          onFeeds={publish}
          onLost={onRoomLost}
        />
      ))}
    </CamerasContext>
  );
}

/** Joins a room to watch it. LiveKit itself rides out short interruptions. */
function WatchedRoom({
  group,
  grant,
  accepts,
  onFeeds,
  onLost,
}: {
  group: string;
  grant: { server_url: string; token: string };
  accepts: (name: string) => boolean;
  onFeeds: (group: string, feeds: readonly Feed[]) => void;
  onLost: () => void;
}) {
  return (
    <LiveKitRoom
      className="hidden"
      serverUrl={grant.server_url}
      token={grant.token}
      options={ROOM_OPTIONS}
      onError={onLost}
      onDisconnected={(reason) => {
        if (reason !== DisconnectReason.CLIENT_INITIATED) onLost();
      }}
    >
      <RoomFeeds group={group} accepts={accepts} onFeeds={onFeeds} />
    </LiveKitRoom>
  );
}

/** Each participant is one camera, named by its identity, as RUA does it. */
function RoomFeeds({
  group,
  accepts,
  onFeeds,
}: {
  group: string;
  accepts: (name: string) => boolean;
  onFeeds: (group: string, feeds: readonly Feed[]) => void;
}) {
  const tracks = useTracks(SOURCES, { onlySubscribed: true });
  // WHY: LiveKit keeps its tracks, with a frozen picture, after it loses the
  // server. Without them the page shows snapshots until it is back.
  const connected = useConnectionState() === ConnectionState.Connected;
  const acceptsName = useRef(accepts);
  acceptsName.current = accepts;
  useEffect(() => {
    onFeeds(
      group,
      (connected ? tracks : [])
        .filter(({ publication }) => publication.kind === Track.Kind.Video)
        .map((track) => ({
          kind: "video" as const,
          name: track.participant.identity,
          track,
        }))
        .filter(({ name }) => acceptsName.current(name)),
    );
  }, [tracks, connected, group, onFeeds]);
  useEffect(() => () => onFeeds(group, []), [group, onFeeds]);
  return null;
}
