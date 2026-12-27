import { cloudflare } from "@cloudflare/vite-plugin";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), cloudflare()],
  // Fixed, because Google only accepts registered addresses (Regalo uses 5173).
  server: { port: 5174, strictPort: true },
});
