import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vitest/config";

const relay = `http://127.0.0.1:${process.env.SKYFALL_PORT || 8795}`;

export default defineConfig({
  plugins: [tailwindcss()],
  resolve: { tsconfigPaths: true },
  build: { target: "es2023", chunkSizeWarningLimit: 1200 },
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
