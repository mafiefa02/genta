import type { Configuration } from "electron-builder";

const config: Configuration = {
  appId: "com.mafiefa.genta",
  productName: "Genta",
  // A one-click installer names its folder after the package, and "@genta/desktop" makes a poor one.
  extraMetadata: { name: "genta" },
  directories: { output: "release" },
  files: [
    "dist-electron",
    "build/tray/*.ico",
    "src/sound/assets",
    { from: "../ui/dist", to: "ui" },
  ],
  electronLanguages: ["id", "en-US"],
  electronFuses: {
    runAsNode: false,
    enableNodeOptionsEnvironmentVariable: false,
    enableNodeCliInspectArguments: false,
    onlyLoadAppFromAsar: true,
  },
  win: { target: { target: "nsis", arch: "x64" }, icon: "build/icon.ico" },
  nsis: {
    oneClick: true,
    // The person who installs Genta may have no administrator password.
    perMachine: false,
    artifactName: "Genta-Setup-${version}.${ext}",
  },
};

export default config;
