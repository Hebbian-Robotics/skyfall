import { createRuaHttpClient } from "hebbian-rua";

/** The relay, on this page's own origin. */
export const SERVER_URL = new URL("/rua", location.origin).href;

/** Cameras and invites. Arms go through the pilot. */
export const ruaHttp = createRuaHttpClient({ serverUrl: SERVER_URL });
