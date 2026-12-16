import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vitest/config";

const relay = `http://127.0.0.1:${process.env.SKYFALL_PORT || 8795}`;

export default defineConfig({
  plugins: [tailwindcss()],
  resolve: { tsconfigPaths: true },
  build: {
    target: "es2023",
    // The page is served from this computer, so one large file is fine.
    chunkSizeWarningLimit: 3000,
    rolldownOptions: {
      onwarn(warning, warn) {
        // WHY: "use client" is for React server components, which Skyfall has none of.
        if (
          warning.code === "MODULE_LEVEL_DIRECTIVE" &&
          warning.message.includes('"use client"')
        )
          return;
        warn(warning);
      },
    },
  },
  server: {
    proxy: {
      "/rua": {
        target: relay,
        changeOrigin: true,
        // WHY: The relay only accepts its own origin. Cross-site requests still
        // carry Sec-Fetch-Site, which the relay rejects.
        configure: (proxy) =>
          proxy.on("proxyReq", (request) => request.removeHeader("origin")),
      },
    },
  },
  test: { include: ["tests/**/*.test.{ts,tsx}"] },
});
