import { defineConfig } from "vite";

export default defineConfig(({ command }) => ({
  base: process.env.VITE_BASE_PATH || (command === "build" ? "/infini/course/simulator/" : "/simulator/"),
  server: {
    port: 3206,
    proxy: {
      "/media/": {
        target: "http://127.0.0.1:3100",
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/media\//, "/api/media/")
      },
      "/simulator-media/oss-shanghai/": {
        target: "https://console-background.oss-cn-shanghai.aliyuncs.com",
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/simulator-media\/oss-shanghai\//, "/"),
        configure(proxy) {
          proxy.on("proxyReq", (request) => {
            for (const header of ["Authorization", "Cookie", "X-Infini-Client", "X-Infini-Session"]) {
              request.removeHeader(header);
            }
          });
        }
      },
      "/api": {
        target: "http://127.0.0.1:3100",
        changeOrigin: true
      }
    }
  },
  build: {
    outDir: "dist",
    sourcemap: true
  }
}));
