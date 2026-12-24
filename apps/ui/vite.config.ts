import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite-plus";

export default defineConfig({
  plugins: [tailwindcss()],
  // Electron loads the page from a file, where an absolute path starts at the disk's root.
  base: "./",
  server: { host: "127.0.0.1", port: 5743, strictPort: true },
});
