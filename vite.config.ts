import { defineConfig } from "vitest/config";

export default defineConfig({
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    watch: { ignored: ["**/src-tauri/**"] },
  },
  build: {
    target: "chrome105",
    cssMinify: true,
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});
