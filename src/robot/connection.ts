import { createRuaClient, type RobotState } from "hebbian-rua";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Pilot } from "../motion/pilot.js";
import { createFeedback } from "./feedback.js";
import { SERVER_URL } from "./server.js";

const client = createRuaClient(SERVER_URL);
const feedback = createFeedback();
export const pilot = new Pilot(client, feedback.isCurrent);

/** The server sends state ten times a second, so silence means it is gone. */
const STALE_MILLISECONDS = 2_000;
const RENDER_MILLISECONDS = 66;

export interface Robot {
  /** The newest state, kept when contact is lost. Null before the first one. */
  state: RobotState | null;
  /** Whether the server is still sending state. */
  connected: boolean;
  connectionError: string | null;
  /** Arms whose reading is old, so the arm may not be where the page shows it. */
  quiet: readonly string[];
}

/**
 * ROBOT-SAFETY: The last known arms stay after contact is lost. The server may
 * still be moving them, so Stop must keep knowing which arms to stop.
 */
export function useRobot(): Robot {
  const [robot, setRobot] = useState<Robot>({
    state: null,
    connected: false,
    connectionError: null,
    quiet: [],
  });
  useEffect(() => {
    let state: RobotState | null = null;
    let receivedAt = -Infinity;
    let linked = false;
    let connectionError: string | null = null;
    const show = () => {
      const connected =
        linked &&
        client.isConnectedToRobot() &&
        performance.now() - receivedAt < STALE_MILLISECONDS;
      const quiet = (state?.arms ?? [])
        .map(({ arm }) => arm)
        .filter((arm) => !connected || !feedback.isCurrent(arm));
      setRobot((previous) =>
        previous.state === state &&
        previous.connected === connected &&
        previous.connectionError === connectionError &&
        previous.quiet.join() === quiet.join()
          ? previous
          : { state, connected, quiet, connectionError },
      );
    };
    const stopState = client.onState((next) => {
      state = next;
      linked = true;
      receivedAt = performance.now();
      feedback.observe(next.arms);
    });
    const stopConnection = client.onConnectionChange((connected) => {
      linked = connected;
      if (connected)
        void client.connectToRobot({ client: "Skyfall", record: false }).then(
          () => {
            connectionError = null;
          },
          (error) => {
            connectionError = String(error);
          },
        );
    });
    const timer = setInterval(show, RENDER_MILLISECONDS);
    client.start();
    return () => {
      clearInterval(timer);
      stopState();
      stopConnection();
    };
  }, []);
  return robot;
}

export function usePilot() {
  return useSyncExternalStore(pilot.subscribe, pilot.getSnapshot);
}
