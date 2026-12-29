import { mountSkyfall } from "./launch.js";

const root = document.getElementById("root");
if (!root) throw new Error("The page has no root element.");
void mountSkyfall(root, { serverUrl: new URL("/rua", location.origin).href });
