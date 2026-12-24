import * as NodeChildProcess from "node:child_process";
import * as NodeEvents from "node:events";
import * as NodeReadline from "node:readline";

// Reads what Windows sends to its default speaker, so a check hears the same as a person would.
// COM finds a method by its position, and `EnumAudioEndpoints` only holds a place.
const METER = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumerator {}
[ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator {
  [PreserveSig] int EnumAudioEndpoints(int flow, int mask, out IntPtr devices);
  [PreserveSig] int GetDefaultAudioEndpoint(int flow, int role, out IMMDevice device);
}
[ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice {
  [PreserveSig] int Activate(ref Guid id, int context, IntPtr options, [MarshalAs(UnmanagedType.IUnknown)] out object result);
}
[ComImport, Guid("C02216F6-8C67-4B5B-9D00-D008E73E0064"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioMeterInformation { [PreserveSig] int GetPeakValue(out float peak); }
public static class Speaker {
  public static void Watch() {
    var all = (IMMDeviceEnumerator)new MMDeviceEnumerator();
    var id = typeof(IAudioMeterInformation).GUID;
    while (true) {
      IMMDevice device; object meter; float peak = -1;
      if (all.GetDefaultAudioEndpoint(0, 0, out device) == 0 && device.Activate(ref id, 23, IntPtr.Zero, out meter) == 0) {
        if (((IAudioMeterInformation)meter).GetPeakValue(out peak) != 0) peak = -1;
        Marshal.ReleaseComObject(meter);
      }
      if (device != null) Marshal.ReleaseComObject(device);
      Console.WriteLine(DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() + " " + (int)(peak * 10000));
      System.Threading.Thread.Sleep(15);
    }
  }
}
'@
[Speaker]::Watch()
`;

type Reading = {
  readonly at: number;
  /** From 0 to 10000, or below 0 when there is no speaker. */
  readonly peak: number;
};

export const startSpeakerMeter = async () => {
  const { PSModulePath: _psModulePath, ...env } = process.env;
  const command = Buffer.from(METER, "utf16le").toString("base64");
  const child = NodeChildProcess.spawn(
    "powershell.exe",
    ["-NoProfile", "-EncodedCommand", command],
    { env, stdio: ["ignore", "pipe", "inherit"] },
  );
  const readings: Array<Reading> = [];
  const lines = NodeReadline.createInterface({ input: child.stdout });
  lines.on("line", (line) => {
    const [at, peak] = line.split(" ").map(Number);
    if (at !== undefined && peak !== undefined) readings.push({ at, peak });
  });
  await NodeEvents.EventEmitter.once(lines, "line", { signal: AbortSignal.timeout(30_000) });
  return {
    hasSpeaker: () => (readings.at(-1)?.peak ?? -1) >= 0,
    firstSoundAfter: (time: number) =>
      readings.find((reading) => reading.at >= time && reading.peak > 10)?.at,
    lastSound: () => readings.findLast((reading) => reading.peak > 10)?.at,
    stop: () => child.kill(),
  };
};
