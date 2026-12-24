import { defineConfig } from "vite-plus";

export default defineConfig({
  pack: {
    entry: ["src/main.ts"],
    platform: "node",
    format: "cjs",
    outDir: "dist-electron",
    outExtensions: () => ({ js: ".cjs" }),
    clean: true,
    // Effect's Config looks for Vite's variables there, and a CommonJS file has no `import.meta`.
    define: { "import.meta": "{}" },
    // The installer ships no node_modules, so everything but Electron itself goes in the bundle.
    deps: {
      alwaysBundle: (id) => !id.startsWith("node:") && id !== "electron",
      neverBundle: ["electron"],
      onlyBundle: false,
    },
  },
});
