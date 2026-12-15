import { LiveKitRoom, useTracks } from "@livekit/components-react";
import { useQuery } from "@tanstack/react-query";
import {
  cameraListingSchema,
  RuaHttpError,
  roomAccessSchema,
  ruaRequest,
} from "hebbian-rua";
import { DisconnectReason, Track } from "livekit-client";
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
import { SERVER_URL } from "../robot/server-url.js";
import {
  addPlaces,
  arrangeFeeds,
  type Feed,
  fillPlaces,
  type RoomGrant,
} from "./feed.js";

const RETRY_MILLISECONDS = 2_000;
const LIST_MILLISECONDS = 5_000;
/** How often to ask whether a server without LiveKit has gained it. */
const RECHECK_MILLISECONDS = 15_000;
/** The group of cameras from a room added on this page. */
const ADDED = "added";
const ROOM_OPTIONS = { adaptiveStream: true };
/** RUA publishes webcams, and other publishers may not label their source. */
const SOURCES = [Track.Source.Camera, Track.Source.Unknown];

type AddedRoom =
  | { status: "none" }
  | { status: "joining" | "joined"; grant: RoomGrant }
  | { status: "failed"; reason: string };

interface Cameras {
  /** In a fixed order. A camera that stops sending keeps its place. */
  feeds: readonly Feed[];
  /** False when the RUA server runs without LiveKit. Null until it answers. */
  serverHasLiveKit: boolean | null;
  /** A LiveKit room added on this page, next to the robot's own. */
  addedRoom: AddedRoom;
  addRoom: (grant: RoomGrant) => void;
  removeRoom: () => void;
}

const CamerasContext = createContext<Cameras | null>(null);

export function useCameras(): Cameras {
  const cameras = useContext(CamerasContext);
  if (!cameras) throw new Error("useCameras needs a CameraProvider.");
  return cameras;
}

async function robotRooms() {
  try {
    return roomAccessSchema.parse(
      await ruaRequest(`${SERVER_URL}/media/access-token`),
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
  const [addedRoom, setAddedRoom] = useState<AddedRoom>({ status: "none" });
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
    queryFn: async () =>
      cameraListingSchema
        .array()
        .parse(await ruaRequest(`${SERVER_URL}/cameras`)),
    refetchInterval: LIST_MILLISECONDS,
    refetchIntervalInBackground: true,
  });

  const publish = useCallback((group: string, feeds: readonly Feed[]) => {
    setGroups((previous) => ({ ...previous, [group]: feeds }));
  }, []);
  const addRoom = useCallback(
    (grant: RoomGrant) => setAddedRoom({ status: "joining", grant }),
    [],
  );
  const removeRoom = useCallback(() => {
    setAddedRoom({ status: "none" });
    setGroups((previous) => ({ ...previous, [ADDED]: [] }));
    setPlaces([]);
  }, []);

  // A dropped room needs a new token, so ask for access again.
  const refetchAccess = access.refetch;
  const retry = useRef<ReturnType<typeof setTimeout>>(undefined);
  const onRobotRoomLost = useCallback(() => {
    clearTimeout(retry.current);
    retry.current = setTimeout(() => void refetchAccess(), RETRY_MILLISECONDS);
  }, [refetchAccess]);
  useEffect(() => () => clearTimeout(retry.current), []);

  const shared = access.data?.shared_cameras ?? [];
  const sharedNames = new Set(shared.map(({ name }) => name));

  const sending = useMemo(() => {
    // Some cameras never reach the room, such as a simulator's. Video comes
    // first, so a snapshot feed gives way once its camera is in the room.
    const snapshots: Feed[] = (listing.data ?? [])
      .filter(({ available }) => available)
      .map(({ name }) => ({ kind: "snapshots", name }));
    return arrangeFeeds([...Object.values(groups), snapshots]);
  }, [groups, listing.data]);
  const placed = addPlaces(places, sending);
  if (placed !== places) setPlaces(placed);

  const cameras = useMemo(
    () => ({
      feeds: fillPlaces(placed, sending),
      serverHasLiveKit: access.data === undefined ? null : access.data !== null,
      addedRoom,
      addRoom,
      removeRoom,
    }),
    [placed, sending, access.data, addedRoom, addRoom, removeRoom],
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
          onLost={onRobotRoomLost}
        />
      )}
      {shared.map((camera) => (
        <WatchedRoom
          key={`${camera.name} ${access.dataUpdatedAt}`}
          group={`shared ${camera.name}`}
          grant={camera}
          accepts={(name) => name === camera.name}
          onFeeds={publish}
          onLost={onRobotRoomLost}
        />
      ))}
      {(addedRoom.status === "joining" || addedRoom.status === "joined") && (
        <WatchedRoom
          key={addedRoom.grant.token}
          group={ADDED}
          grant={addedRoom.grant}
          onFeeds={publish}
          onJoined={() =>
            setAddedRoom({ status: "joined", grant: addedRoom.grant })
          }
          onLost={(reason) => setAddedRoom({ status: "failed", reason })}
        />
      )}
    </CamerasContext>
  );
}

/** Joins a room to watch it. LiveKit itself rides out short interruptions. */
function WatchedRoom({
  group,
  grant,
  accepts,
  onFeeds,
  onJoined,
  onLost,
}: {
  group: string;
  grant: RoomGrant;
  accepts?: (name: string) => boolean;
  onFeeds: (group: string, feeds: readonly Feed[]) => void;
  onJoined?: () => void;
  onLost: (reason: string) => void;
}) {
  return (
    <LiveKitRoom
      className="hidden"
      serverUrl={grant.server_url}
      token={grant.token}
      options={ROOM_OPTIONS}
      onConnected={onJoined}
      onError={({ message }) => onLost(message)}
      onDisconnected={(reason) => {
        if (reason !== DisconnectReason.CLIENT_INITIATED)
          onLost("The room disconnected.");
      }}
    >
      <RoomFeeds group={group} accepts={accepts} onFeeds={onFeeds} />
    </LiveKitRoom>
  );
}

/** Each participant is one camera, named by its identity, as RUA does it. */
function RoomFeeds({
  group,
  accepts = () => true,
  onFeeds,
}: {
  group: string;
  accepts?: (name: string) => boolean;
  onFeeds: (group: string, feeds: readonly Feed[]) => void;
}) {
  const tracks = useTracks(SOURCES, { onlySubscribed: true });
  const acceptsName = useRef(accepts);
  acceptsName.current = accepts;
  useEffect(() => {
    onFeeds(
      group,
      tracks
        .filter(({ publication }) => publication.kind === Track.Kind.Video)
        .map((track) => ({
          kind: "video" as const,
          name: track.participant.identity,
          track,
        }))
        .filter(({ name }) => acceptsName.current(name)),
    );
  }, [tracks, group, onFeeds]);
  useEffect(() => () => onFeeds(group, []), [group, onFeeds]);
  return null;
}
