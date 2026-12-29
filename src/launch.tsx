import "@fontsource-variable/geist";
import "./theme.css";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { configureRobot, type RobotEndpoint } from "./robot/server.js";
export async function mountSkyfall(
  root: HTMLElement,
  {
    label,
    backHref,
    ...robot
  }: RobotEndpoint & { label?: string; backHref?: string },
) {
  configureRobot(robot);
  const [{ CameraProvider }, { App }] = await Promise.all([
    import("./cameras/camera-provider.js"),
    import("./ui/app.js"),
  ]);
  const queryClient = new QueryClient({
    defaultOptions: {
      // WHY: The relay is on this computer, so it works without internet access.
      queries: { networkMode: "always", refetchOnWindowFocus: false },
      mutations: { networkMode: "always" },
    },
  });

  createRoot(root).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <CameraProvider>
          <App label={label} backHref={backHref} />
        </CameraProvider>
      </QueryClientProvider>
    </StrictMode>,
  );
}
