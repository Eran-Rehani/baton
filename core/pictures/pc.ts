// What Baton does on the PC around ComfyUI and the text models there, over SSH: look who uses the graphics card, start a server with the owner's
// own script, and end it again. It ends only what it has started itself, and knows that by the number of the process and the moment at which it
// began. The owner's stop scripts are not used: they end every server from their folder, also one that the owner has started.
import { ask, b64 } from "../machines/ssh.ts";
import type { Place } from "../machines/types.ts";
import { log } from "../util.ts";

/** The PC could not be asked. In words for the owner. */
export class Off extends Error {}
/** A process on the PC. The number alone could be another one by now. */
export interface Proc {
  pid: number;
  /** When it began, as Windows counts. */ start: string;
}
export interface Seen {
  /** Memory of the graphics card in MB. */ used: number;
  total: number;
  /** Who listens on the ports that were asked about. */ listen: (Proc & { port: number; path: string })[];
  /** Who holds how much of it, the largest first. */ top: { pid: number; mb: number; name: string }[];
}
/** The first line says what it is for; the tests know the scripts by it. */
const head = (what: string) =>
  `# baton: ${what}\n$ErrorActionPreference='SilentlyContinue'; $ProgressPreference='SilentlyContinue'; [Console]::OutputEncoding=[Text.Encoding]::UTF8\nfunction V($b){[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($b))}\n`;
/** Values come in as Base64, as everywhere. */
const value = (s: string) => `(V '${b64(s)}')`;
const LISTENS =
  'function Who($port){ $c=Get-NetTCPConnection -State Listen -LocalPort $port | Select-Object -First 1; if($c){ $q=Get-Process -Id $c.OwningProcess; if($q){ @{port=$port;pid=$q.Id;start="$($q.StartTime.ToFileTimeUtc())";path="$($q.Path)"} } } }\n';
async function say(p: Place, what: string, script: string, timeout: number): Promise<any> {
  const r = await ask(p, head(what) + script, { timeout });
  // An answer counts, whatever PowerShell thinks of its last line.
  if (!r.ok && !r.out.trim())
    throw new Off(r.why === "locked" ? `${p.name} has to be opened first` : `${p.name} does not answer. It may be off or asleep`);
  try {
    return JSON.parse(r.out.replace(/^\uFEFF/, "").trim() || "null");
  } catch {
    log("pictures", `${what}: ${r.out.slice(0, 300)}`);
    throw new Off(`${p.name} has answered with something that Baton does not understand`);
  }
}
const list = <T>(v: T | T[] | null | undefined): T[] => (Array.isArray(v) ? v : v ? [v] : []); // PowerShell makes one out of a list with one

export async function look(p: Place, ports: number[]): Promise<Seen> {
  const v = await say(
    p,
    "look",
    `${LISTENS}$g="$(nvidia-smi --query-gpu=memory.used,memory.total --format=csv,noheader,nounits | Select-Object -First 1)" -split ','
$m=@{}; $a=@{}; (Get-Counter '\\GPU Process Memory(*)\\Dedicated Usage','\\GPU Process Memory(*)\\Total Committed').CounterSamples | %{ if($_.InstanceName -match 'pid_(\\d+)'){ $k=[int]$matches[1]; if($_.Path -like '*committed'){ $a[$k]+=[double]$_.CookedValue } else { $m[$k]+=[double]$_.CookedValue } } }
$t=@($m.GetEnumerator() | Sort-Object Value -Descending | Select-Object -First 8 | %{ @{pid=$_.Key;mb=[long]($_.Value/1MB);all=[long]($a[$_.Key]/1MB);name="$((Get-Process -Id $_.Key).ProcessName)"} })
$l=@(${ports.join(",")} | %{ Who $_ } | ?{ $_ })
@{used=[int]"$($g[0])".Trim();total=[int]"$($g[1])".Trim();listen=$l;top=$t} | ConvertTo-Json -Depth 4 -Compress`,
    25_000,
  );
  const total = +v?.total || 0;
  return {
    used: +v?.used || 0,
    total,
    listen: list<any>(v?.listen).map((x) => ({ port: +x.port, pid: +x.pid, start: String(x.start), path: String(x.path || "") })),
    // What Windows writes down as used is wrong for some programs, up to terabytes. What they have reserved is not, but it is missing for others.
    top: list<any>(v?.top)
      .map((x) => ({ pid: +x.pid, mb: Math.min(+x.mb || 0, +x.all || Infinity), name: String(x.name || "") }))
      .filter((x) => !total || x.mb <= total)
      .sort((a, b) => b.mb - a.mb),
  };
}
/** Until when a server is still in use, written down on the PC beside the logs. A temporary folder could be another one for each program. */
const flag = (p: Place, port: number) => `${(p.ai || "").replace(/\\[^\\]+$/, "")}\\logs\\baton-${port}.txt`,
  until = (p: Place, port: number, min: number) =>
    `Set-Content ${value(flag(p, port))} ([DateTime]::UtcNow.AddMinutes(${min}).ToFileTimeUtc())\n`;
/**
 * Starts a server with a script of the owner and says which process listens then. Beside it runs a small watch: should this Mac fall asleep or
 * disappear, the server ends by itself some time after its last use instead of holding the graphics card. Both are gone when it has ended.
 * Without the note the watch goes and ends nothing.
 */
export async function start(
  p: Place,
  port: number,
  script: string,
  args: string[] | Record<string, string>,
  min: number,
): Promise<Proc | null> {
  const watch = `$f='${flag(p, port)}'; while($true){ Start-Sleep 30; $q=Get-Process -Id PID -ErrorAction SilentlyContinue
if(-not $q -or "$($q.StartTime.ToFileTimeUtc())" -ne 'START'){ break }
$t=Get-Content $f -ErrorAction SilentlyContinue; if(-not $t){ break }; if([DateTime]::UtcNow.ToFileTimeUtc() -gt [long]$t){ Stop-Process -Id PID -Force; break } }
Remove-Item $f -ErrorAction SilentlyContinue`,
    v = await say(
      p,
      `start ${port}`,
      `${LISTENS}Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass -Force
$s=${value(script)}; if(-not (Test-Path $s)){ @{missing=$true} | ConvertTo-Json -Compress; exit }
${until(p, port, min)}${
        Array.isArray(args)
          ? ""
          : `$h=@{${Object.entries(args)
              .map(([k, v]) => `${k.replace(/\W/g, "")}=(${value(v)})`)
              .join(";")}}\n`
      }$o=& $s ${Array.isArray(args) ? args.map((a) => `(${value(a)})`).join(" ") : "@h"} | Out-String
$w=$null; for($i=0;$i -lt 90 -and -not $w;$i++){ $w=Who ${port}; if(-not $w){ Start-Sleep 1 } }
if(-not $w){ @{said=$o} | ConvertTo-Json -Compress; exit }
$c='${watch.replace(/'/g, "''")}'.Replace('PID',"$($w.pid)").Replace('START',$w.start)
$e=[Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($c))
Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{CommandLine="powershell -NoProfile -NonInteractive -WindowStyle Hidden -EncodedCommand $e"} | Out-Null
@{pid=$w.pid;start=$w.start} | ConvertTo-Json -Compress`,
      180_000,
    );
  if (v?.missing) throw new Off(`${script} is not on ${p.name}`);
  if (v?.said) log("pictures", `start ${port}: ${String(v.said).slice(0, 300)}`);
  return v?.pid ? { pid: +v.pid, start: String(v.start) } : null;
}
/** Ends exactly this process, if it is still the same one. */
export const end = (p: Place, port: number, x: Proc) =>
  say(
    p,
    `end ${port}`,
    `$q=Get-Process -Id ${x.pid}; if($q -and "$($q.StartTime.ToFileTimeUtc())" -eq '${x.start.replace(/\D/g, "")}'){ Stop-Process -Id ${x.pid} -Force; $q.WaitForExit(8000) | Out-Null }
Remove-Item ${value(flag(p, port))}
@{done=$true} | ConvertTo-Json -Compress`,
    20_000,
  );
/** The server is in use: its watch waits longer. And Baton's own copies of finished pictures go. */
export const after = (p: Place, port: number, min: number, files: string[]) =>
  say(
    p,
    `after ${port}`,
    `if(Test-Path ${value(flag(p, port))}){ ${until(p, port, min).trim()} }
${files.length ? `foreach($f in @(${files.map(value).join(",")})){ Remove-Item $f -Force }` : ""}
@{done=$true} | ConvertTo-Json -Compress`,
    20_000,
  );
/** What nobody has fetched for a day lies there because something went wrong. Only in Baton's own folders. */
export const sweep = (p: Place, folders: string[]) =>
  say(
    p,
    "sweep",
    `foreach($d in @(${folders.map(value).join(",")})){ if((Split-Path $d -Leaf) -eq 'baton'){ Get-ChildItem $d -File | ?{ $_.LastWriteTime -lt (Get-Date).AddDays(-1) } | Remove-Item -Force } }
@{done=$true} | ConvertTo-Json -Compress`,
    20_000,
  );
/** Which of these files are there. */
export async function present(p: Place, files: string[]): Promise<string[]> {
  const v = await say(
    p,
    "present",
    `$l=@(foreach($f in @(${files.map(value).join(",")})){ if(Test-Path $f){ $f } })\n@{files=$l} | ConvertTo-Json -Compress`,
    20_000,
  );
  return list<string>(v?.files).map(String);
}
