import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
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
      Console.WriteLine("[" + DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() + "," + (int)(peak * 10000) + "]");
      System.Threading.Thread.Sleep(15);
    }
  }
}
'@
[Speaker]::Watch()
`;

const decodeLine = Schema.decodeOption(
  Schema.fromJsonString(Schema.Tuple([Schema.Finite, Schema.Finite])),
);

/** The reading in a line of the meter. PowerShell can print a line of its own, which has none. */
export const readingsOf = (line: string) =>
  Option.match(decodeLine(line), {
    onNone: () => [],
    // From 0 to 10000, or below 0 when there is no speaker.
    onSome: ([at, peak]) => [{ at, peak }],
  });

export const startSpeakerMeter = async () => {
  const { PSModulePath: _psModulePath, ...env } = process.env;
  const command = Buffer.from(METER, "utf16le").toString("base64");
  const child = NodeChildProcess.spawn(
    "powershell.exe",
    ["-NoProfile", "-EncodedCommand", command],
    { env, stdio: ["ignore", "pipe", "inherit"] },
  );
  const readings: Array<ReturnType<typeof readingsOf>[number]> = [];
  const lines = NodeReadline.createInterface({ input: child.stdout });
  lines.on("line", (line) => readings.push(...readingsOf(line)));
  await NodeEvents.EventEmitter.once(lines, "line", { signal: AbortSignal.timeout(30_000) });
  return {
    hasSpeaker: () => (readings.at(-1)?.peak ?? -1) >= 0,
    firstSoundAfter: (time: number) =>
      readings.find((reading) => reading.at >= time && reading.peak > 10)?.at,
    lastSound: () => readings.findLast((reading) => reading.peak > 10)?.at,
    stop: () => child.kill(),
  };
};

export type SpeakerMeter = Awaited<ReturnType<typeof startSpeakerMeter>>;

/**
 * Does what **Disable** in Windows' sound settings does, to every speaker. Windows refuses to
 * disable a sound device itself while it plays. The interface is undocumented, so a new Windows
 * can break it. `Skipped` only holds the places of the methods before the one in use.
 */
export const switchSpeakers = (on: boolean) => `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
[ComImport, Guid("870AF99C-171D-4F9E-AF0D-E63DF40C2BC9")] class PolicyConfigClient {}
[ComImport, Guid("F8679F50-850A-41CF-9C72-430F290290C8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IPolicyConfig {
  void Skipped1(); void Skipped2(); void Skipped3(); void Skipped4(); void Skipped5(); void Skipped6();
  void Skipped7(); void Skipped8(); void Skipped9(); void Skipped10(); void Skipped11();
  void SetEndpointVisibility([MarshalAs(UnmanagedType.LPWStr)] string id, int visible);
}
public static class Speakers {
  public static void Switch(string id, int on) { ((IPolicyConfig)new PolicyConfigClient()).SetEndpointVisibility(id, on); }
}
'@
$speakers = Get-PnpDevice -Class AudioEndpoint | Where-Object InstanceId -like 'SWD\\MMDEVAPI\\{0.0.0*'
if (-not $speakers) { throw 'Windows lists no speaker.' }
$speakers | ForEach-Object { [Speakers]::Switch(($_.InstanceId -split '\\\\')[-1], ${on ? 1 : 0}) }
`;
