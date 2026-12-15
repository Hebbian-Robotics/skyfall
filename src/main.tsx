import "@fontsource-variable/geist";
import "./theme.css";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { CameraProvider } from "./cameras/camera-provider.js";
import { App } from "./ui/app.js";

const queryClient = new QueryClient({
  defaultOptions: {
    // WHY: The relay is on this computer, so it works without internet access.
    queries: { networkMode: "always", refetchOnWindowFocus: false },
    mutations: { networkMode: "always" },
  },
});

const root = document.getElementById("root");
if (!root) throw new Error("The page has no root element.");
createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <CameraProvider>
        <App />
      </CameraProvider>
    </QueryClientProvider>
  </StrictMode>,
);
