import { createRuaClient, type RobotState } from "hebbian-rua";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Pilot } from "../motion/pilot.js";
import { SERVER_URL } from "./server-url.js";

const client = createRuaClient(SERVER_URL);
export const pilot = new Pilot(client);

/** The server sends state continuously, so silence means it is out of date. */
const STALE_MILLISECONDS = 2_000;
/** The server can send a hundred states a second. A screen needs far fewer. */
const RENDER_MILLISECONDS = 66;

/** Live state, or null while there is nothing current to show. */
export function useRobot(): RobotState | null {
  const [state, setState] = useState<RobotState | null>(null);
  useEffect(() => {
    let receivedAt = -Infinity;
    const stopState = client.onState(() => {
      receivedAt = performance.now();
    });
    const stopConnection = client.onConnectionChange((connected) => {
      if (!connected) setState(null);
    });
    const timer = setInterval(() => {
      const current = performance.now() - receivedAt < STALE_MILLISECONDS;
      setState(current ? client.getState() : null);
    }, RENDER_MILLISECONDS);
    client.start();
    return () => {
      clearInterval(timer);
      stopState();
      stopConnection();
    };
  }, []);
  return state;
}

export function usePilot() {
  return useSyncExternalStore(pilot.subscribe, pilot.getSnapshot);
}
