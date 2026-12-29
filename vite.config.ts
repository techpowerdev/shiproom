import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const API_URL = "http://localhost:3001";

export default defineConfig({
  root: "src/web",
  plugins: [react()],
  build: { outDir: "../../dist/web", emptyOutDir: true },
  server: {
    port: 3000,
    strictPort: true,
    proxy: { "^/api/": API_URL, "/healthz": API_URL, "/mcp": API_URL, "/.well-known": API_URL },
  },
});
