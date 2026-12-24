import * as NodeModule from "node:module";

/** The path of the Electron binary. Outside Electron, its package exports that path, and downloads the binary when it is missing. */
export const electronExecutable = () => {
  const path: unknown = NodeModule.createRequire(import.meta.url)("electron");
  if (typeof path !== "string") throw new TypeError("The electron package exported no path.");
  return path;
};
