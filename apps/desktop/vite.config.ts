import { defineConfig } from "vite-plus";

export default defineConfig({
  pack: {
    entry: ["src/main.ts", "src/screen/preload.ts", "src/sound/preload.ts"],
    platform: "node",
    format: "cjs",
    outDir: "dist-electron",
    outExtensions: () => ({ js: ".cjs" }),
    clean: true,
    // Effect's Config looks for Vite's variables there, and a CommonJS file has no `import.meta`.
    define: { "import.meta": "{}" },
    deps: {
      alwaysBundle: (id) => !id.startsWith("node:") && id !== "electron",
      neverBundle: ["electron"],
      onlyBundle: false,
    },
  },
});
