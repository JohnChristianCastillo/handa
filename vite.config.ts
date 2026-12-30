import { cloudflare } from "@cloudflare/vite-plugin";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

/** The front page's files go in a folder of their own, which the service worker never stores. */
function folder(isFrontPage: boolean): string {
  return isFrontPage ? "assets/front" : "assets";
}

export default defineConfig({
  plugins: [react(), cloudflare()],
  environments: {
    client: {
      build: {
        rolldownOptions: {
          output: {
            chunkFileNames: ({ name }) => `${folder(name === "FrontPage")}/[name]-[hash].js`,
            assetFileNames: ({ names, originalFileNames }) =>
              `${folder(names.includes("FrontPage.css") || originalFileNames.some((file) => file.includes("client/front/")))}/[name]-[hash][extname]`,
          },
        },
      },
    },
  },
  // Fixed, because Google only accepts registered addresses (Regalo uses 5173).
  server: { port: 5174, strictPort: true },
});
