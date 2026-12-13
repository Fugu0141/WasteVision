import { defineConfig } from "vite";

export default defineConfig({
  base: "./",
  build: { rollupOptions: { input: { main: "index.html", benchmark: "benchmark.html", sequence: "sequence.html" } } },
  server: { host: "0.0.0.0" }
});
