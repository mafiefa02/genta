import * as Schema from "effect/Schema";

import { powershell } from "./smokeApp.ts";

const NAME = "com.mafiefa.genta";
const RUN = String.raw`HKCU:\Software\Microsoft\Windows\CurrentVersion\Run`;
// Task Manager's **Disable** writes here and leaves the entry itself alone.
const APPROVED = String.raw`HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run`;

const decodeEntry = Schema.decodeSync(
  Schema.fromJsonString(
    Schema.Struct({
      command: Schema.NullOr(Schema.String),
      /** The first byte is odd when the entry is off. The last eight are the time of the change. */
      approved: Schema.NullOr(Schema.String),
    }),
  ),
);

export const readLoginEntry = () =>
  decodeEntry(
    powershell(`
$run = Get-ItemProperty -Path '${RUN}' -Name '${NAME}' -ErrorAction SilentlyContinue
$approved = Get-ItemProperty -Path '${APPROVED}' -Name '${NAME}' -ErrorAction SilentlyContinue
[pscustomobject]@{
  command = $(if ($run) { $run.'${NAME}' } else { $null })
  approved = $(if ($approved) { [BitConverter]::ToString($approved.'${NAME}') } else { $null })
} | ConvertTo-Json -Compress`),
  );

export const forgetLoginEntry = () =>
  powershell(`
Remove-ItemProperty -Path '${RUN}', '${APPROVED}' -Name '${NAME}' -ErrorAction SilentlyContinue
exit 0`);

export const disableLoginEntry = () =>
  powershell(`
$ErrorActionPreference = 'Stop'
if (-not (Test-Path '${APPROVED}')) { New-Item -Path '${APPROVED}' -Force | Out-Null }
$bytes = [byte[]](3, 0, 0, 0) + [BitConverter]::GetBytes([DateTime]::UtcNow.ToFileTimeUtc())
Set-ItemProperty -Path '${APPROVED}' -Name '${NAME}' -Type Binary -Value ([byte[]]$bytes)`);
