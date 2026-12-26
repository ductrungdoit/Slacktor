import path from "node:path"

import react from "@vitejs/plugin-react"
import { defineConfig } from "vitest/config"

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@/components/ui": path.resolve(__dirname, "packages/ui/src/components/ui"),
      "@": path.resolve(__dirname, "apps/extension/src/popup"),
      "@slacktor/ui": path.resolve(__dirname, "packages/ui/src"),
      "@test": path.resolve(__dirname, "test"),
    },
  },
  define: {
    __SLACKTOR_LOCAL_SITE__: false,
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./test/setup.ts"],
    include: ["apps/*/tests/**/*.test.{ts,tsx}", "packages/*/tests/**/*.test.{ts,tsx}"],
    coverage: {
      provider: "v8",
      reporter: ["text", "html", "lcov", "json-summary"],
      include: [
        "apps/extension/src/**/*.{ts,tsx}",
        "apps/site/src/**/*.{ts,tsx}",
        "packages/ui/src/**/*.{ts,tsx}",
      ],
      exclude: [
        "**/*.test.{ts,tsx}",
        "**/*.d.ts",
        "**/main.tsx",
        "**/vite-env.d.ts",
        "apps/extension/src/shared/messages.ts",
      ],
    },
  },
})
