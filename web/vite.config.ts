import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const previewRewritePlugin = {
  name: "nao-preview-rewrite",
  configureServer(server: {
    middlewares: {
      use: (
        handler: (
          req: { url?: string },
          res: unknown,
          next: () => void,
        ) => void,
      ) => void;
    };
  }) {
    server.middlewares.use((req, _res, next) => {
      if (req.url) {
        const [pathname, query] = req.url.split("?", 2);
        if (pathname === "/preview" || pathname === "/preview/") {
          req.url = query ? `/preview.html?${query}` : "/preview.html";
        }
      }
      next();
    });
  },
};

export default defineConfig({
  plugins: [react(), previewRewritePlugin],
  server: {
    proxy: {
      "/api": "http://127.0.0.1:3000",
      "/auth": "http://127.0.0.1:3000",
    },
  },
});
