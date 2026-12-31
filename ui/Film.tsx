// A conversation becomes a video in the style of 3Blue1Brown: the sheet that begins it, how far it is, and the video itself (core/film.ts).
import { useEffect, useRef, useState } from "preact/hooks";
import type { Ranked } from "../core/advice.ts";
import { FILM_STEPS, LENGTHS, VIEWERS, VOICES, filmed, natural } from "../core/filmed.ts";
import type { Access, Film, FilmTools, Session } from "../core/types.ts";
import { Btn, Seg, Steps, Toggle, useOnce } from "./bits.tsx";
import { ModelPick, modelIn } from "./Composer.tsx";
import { Agents, Sheet, defModel, defs } from "./Dialogs.tsx";
import { ACCESS } from "./format.ts";
import { Icon } from "./icons.tsx";
import { copy } from "./Transcript.tsx";
import {
  acc,
  act,
  caps,
  filmTools,
  go,
  guarded,
  isPhone,
  links,
  mayAct,
  modal,
  openFileOnMac,
  quotas,
  revealPathOnMac,
  rpc,
  sessions,
  toast,
} from "./store.ts";

const pairs = (l: [string, string, string][]) => l.map(([id, label]) => [id, label] as [string, string]);
const setUp = (voice: string) => act(rpc<FilmTools>("filmSetup", { voice })).then((t) => (t && (filmTools.value = t), !!t));

/** Has the chosen voice still to be fetched? */
const lacks = (t: FilmTools, voice: string) => natural(voice) && !t.natural;
/** What videos are made with. Nothing is shown when all of it is there. */
function Tools({ t, voice }: { t: FilmTools; voice: string }) {
  const more = lacks(t, voice);
  if (t.ready && !more) return null;
  if (t.busy)
    return (
      <div class="vid-t">
        <span class="spin" />
        <p>
          Setting up the tools{t.busy.step > 0 && `, step ${t.busy.step} of ${t.busy.of}: ${t.busy.text}`}. You can begin already, because
          the storyboard comes first.
        </p>
        {!isPhone && (
          <Btn sm kind="quiet" onClick={() => act(rpc("filmSetupStop"))}>
            Stop
          </Btn>
        )}
      </div>
    );
  if (isPhone)
    return (
      <div class="vid-t">
        <Icon n="info" s={15} />
        <p>The tools for videos are not set up yet. Do that on the Mac once, in this same sheet.</p>
      </div>
    );
  return (
    <div class="vid-t">
      <Icon n={t.error ? "warn" : "download"} s={15} />
      {t.missing.length ? (
        <div>
          <p>These programs are needed first. Install them in Terminal, then look again:</p>
          <ul>
            {t.missing.map((m) => (
              <li key={m.what}>
                <b>{m.what}</b>
                <code>{m.how}</code>
                <Btn sm kind="quiet" icon="copy" title="Copy the command" onClick={() => copy(m.how)} />
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p>
          {t.error && <b>{t.error} </b>}
          {t.ready
            ? "Charlotte sounds more like a person. The first time, Baton fetches her: about 3.5 GB more, in Baton's own folder. She"
            : `The first time, Baton fetches what videos are made with: Manim, a voice and a speech recognizer, about 3 GB in one folder${more ? ", and 3.5 GB more for Charlotte, who sounds more like a person" : ""}. The voice`}{" "}
          then runs on this Mac, and nothing is sent anywhere.
        </p>
      )}
      {t.missing.length > 0 && (
        <Btn sm icon="refresh" onClick={() => act(rpc<FilmTools>("filmTools")).then((x) => x && (filmTools.value = x))}>
          Look again
        </Btn>
      )}
    </div>
  );
}
/** "item": only this answer of the conversation. */
export function FilmSheet({ uid, item }: { uid: string; item?: string }) {
  const s = sessions.value.get(uid)!,
    [rank, setRank] = useState<Ranked[]>([]),
    [to, setTo] = useState(""),
    chosen = useRef(false),
    [cfg, setCfg] = useState<{ model?: string; effort?: string; access?: Access }>({}),
    [about, setAbout] = useState(""),
    [part, setPart] = useState<"all" | "one">(item ? "one" : "all"),
    [viewer, setViewer] = useState(""),
    [length, setLength] = useState(""),
    [voice, setVoice] = useState(VOICES[0][0]),
    [ask, setAsk] = useState(true),
    [busy, setBusy] = useState(false),
    t = filmTools.value,
    // Small models that run at home cannot make one.
    can = (id: string) => acc(id)?.provider !== "local",
    own = to === s.account,
    model = cfg.model || (own && modelIn(to, s.model)?.id) || defModel(to),
    effort = cfg.effort || (own && s.effort) || defs(to).effort || "",
    levels = caps.value[to]?.access || [],
    usual = (own && levels.includes(s.access as Access) ? s.access : defs(to).access) || "ask",
    // Who may only plan cannot make anything.
    access = (cfg.access || (usual === "plan" ? "ask" : usual)) as Access;
  useEffect(() => {
    rpc<FilmTools>("filmTools").then(
      (x) => (filmTools.value = x),
      (e) => toast(e.message, "error"),
    );
  }, []);
  useEffect(() => {
    let on = true;
    rpc<Ranked[]>("rank", { cwd: s.cwd || "~" }).then((x) => on && setRank(x));
    return () => void (on = false);
  }, [s.cwd, quotas.value]);
  useEffect(() => {
    if (chosen.current || to || !rank.length) return;
    const l = rank.filter((r) => r.verdict === "ok" && can(r.account)),
      free = l.filter((r) => r.state === "ok" || r.state === "unknown"),
      r = free.find((x) => x.account === s.account) || free[0] || l[0];
    if (r) setTo(r.account);
  }, [rank]);
  const make = async () => {
    if (busy || !t) return;
    setBusy(true);
    try {
      if (((t.ready || t.busy) && !lacks(t, voice)) || (await setUp(voice))) {
        const n = await guarded((confirm) =>
          rpc<string>("filmMake", {
            uid,
            account: to,
            model: model || undefined,
            effort: effort || undefined,
            access,
            about: about.trim() || undefined,
            item: part === "one" ? item : undefined,
            viewer,
            length,
            voice,
            ask,
            confirm,
          }),
        );
        if (n) {
          modal.value = null;
          go({ v: "session", uid: n });
        }
      }
    } catch (e: any) {
      toast(e.message, "error");
    }
    setBusy(false);
  };
  const first = !!t && !t.busy && (!t.ready || lacks(t, voice));
  return (
    <Sheet
      wide
      title="Make a 3b1b video"
      sub={
        <>
          <b dir="auto">{s.title}</b>
          <br />A short animated film in the style of 3Blue1Brown, with a narrator. A new session makes it, another agent checks its facts,
          and this session stays as it is.
        </>
      }
      foot={
        <>
          <small class="quiet">Long work: it can take most of a 5-hour window of a small plan.</small>
          <span class="sp" />
          <Btn onClick={() => (modal.value = null)}>Cancel</Btn>
          <Btn kind="solid" busy={busy} disabled={!to || !t || (first && (isPhone || (!t.ready && t.missing.length > 0)))} onClick={make}>
            {first && !isPhone ? "Set up and make" : "Make it"}
          </Btn>
        </>
      }
    >
      <textarea
        class="field"
        rows={2}
        dir="auto"
        autofocus={!isPhone}
        aria-label="What it should explain"
        placeholder={`What should it explain? Leave it empty, and the best question in this ${part === "one" ? "answer" : "conversation"} is proposed to you`}
        value={about}
        onInput={(e) => setAbout((e.target as HTMLTextAreaElement).value)}
      />
      <div class="vid-o">
        {item && (
          <>
            <span>About</span>
            <Seg
              value={part}
              options={[
                ["one", "This answer"],
                ["all", "The whole conversation"],
              ]}
              on={setPart}
            />
          </>
        )}
        <span>For</span>
        <Seg value={viewer} options={pairs(VIEWERS)} on={setViewer} />
        <span>Length</span>
        <Seg value={length} options={pairs(LENGTHS)} on={setLength} />
        <span>Voice</span>
        {/* The more natural one only where it can run. A phone cannot fetch it. */}
        <Seg
          value={voice}
          options={pairs(VOICES.filter(([id]) => !natural(id) || (isPhone ? t?.natural : t?.natural !== undefined)))}
          on={setVoice}
        />
      </div>
      <Toggle
        label="Show me the storyboard first"
        sub={ask ? "It waits for your OK before it animates anything" : "It decides everything alone, and says at the end what it assumed"}
        on={ask}
        set={setAsk}
      />
      <Agents
        rank={rank}
        value={[to]}
        filter={can}
        on={(id) => {
          chosen.current = true;
          setTo(id);
          setCfg({});
        }}
      />
      {to && (
        <div class="row wrap cfg">
          <ModelPick up={false} account={to} model={model} effort={effort} access={access} set={(p) => setCfg({ ...cfg, ...p })} />
        </div>
      )}
      {to && access === "ask" && levels.includes("auto") && (
        <p class="quiet">
          It runs many commands, and asks you before each of them.{" "}
          <button type="button" class="tl" onClick={() => setCfg({ ...cfg, access: "auto" })}>
            Use “{ACCESS.auto.label}” instead
          </button>
        </p>
      )}
      {t && <Tools t={t} voice={voice} />}
    </Sheet>
  );
}

const size = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(n / 1e6))} MB`);
/** Above the message field of a session that makes a video. */
export function FilmBar({ s }: { s: Session }) {
  const on = !!filmed(links.value, s.uid),
    works = s.status === "working",
    [tick, setTick] = useState(0),
    [f] = useOnce<Film | null>(() => (on ? rpc("film", { uid: s.uid }) : Promise.resolve(null)), [s.uid, on, s.status, tick]);
  useEffect(() => {
    // A film that has just been written is shown a few seconds later, because it may still be growing.
    if (!on || (!works && tick > 1)) return;
    const t = setTimeout(() => setTick(tick + 1), works ? 10_000 : 4000);
    return () => clearTimeout(t);
  }, [on, works, tick]);
  useEffect(() => setTick(0), [s.uid, works]);
  if (!f) return null;
  const done = f.step >= FILM_STEPS.length,
    t = filmTools.value;
  return (
    <div class="limit cpy vid-b">
      <Icon n="film" s={16} />
      <span>
        {done ? "The video is ready" : `Video: ${FILM_STEPS[f.step].toLowerCase()}`}
        {t?.busy && (
          <small>
            {" "}
            · setting up the tools, step {t.busy.step || 1} of {t.busy.of}
          </small>
        )}
      </span>
      {!done && <Steps todo={[f.step, FILM_STEPS.length]} what="step" />}
      {f.film && (
        <Btn sm kind={done ? "solid" : ""} icon="play" onClick={() => (modal.value = { m: "watch", uid: s.uid })}>
          {f.film.draft ? "Watch the draft" : "Watch"}
        </Btn>
      )}
    </div>
  );
}
/** The newest state of the video, played where one is. */
export function Watch({ uid }: { uid: string }) {
  const [f, e] = useOnce<Film | null>(() => rpc("film", { uid }), [uid]),
    v = f?.film,
    at = v && `/film/${encodeURIComponent(uid)}/${v.name.replace(/\.mp4$/, "")}`,
    path = v && `${f.dir}/out/${v.name}`,
    s = sessions.value.get(uid);
  return (
    <Sheet
      wide
      title={v?.draft ? "Draft" : "Video"}
      sub={
        <>
          <b dir="auto">{s?.title.replace(/^Video: /, "")}</b>
          {v?.draft && (
            <>
              <br />A small, quick version for checking. The finished one is in full HD.
            </>
          )}
        </>
      }
      foot={
        v && (
          <>
            <small class="quiet">
              {size(v.size)}
              {mayAct.value && ". To change something, say it in the session."}
            </small>
            <span class="sp" />
            {!isPhone && (
              <>
                <Btn icon="folder" onClick={() => revealPathOnMac(path!)}>
                  Show in Finder
                </Btn>
                <Btn icon="ext" title="In your usual player, also in full screen" onClick={() => openFileOnMac(path!)}>
                  Open
                </Btn>
              </>
            )}
          </>
        )
      }
    >
      {v ? (
        <video class="vid" controls autoplay playsInline src={`${at}.mp4?v=${Math.round(v.at)}`}>
          {v.captions && <track kind="captions" srclang="en" label="English" src={`${at}.vtt?v=${Math.round(v.at)}`} />}
        </video>
      ) : (
        <p class="quiet">{e || (f === null ? "There is nothing to watch yet." : "")}</p>
      )}
    </Sheet>
  );
}
