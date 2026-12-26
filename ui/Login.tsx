// The login to a machine that wants a one-time password. On the Mac, ssh itself asks in a small terminal; on the phone, a dedicated
// login-only prompt sends each masked answer straight to ssh without opening a shell. When the connection stands, ssh goes into the
// background, the prompt ends, and this sheet closes by itself.
import { useEffect, useRef, useState } from "preact/hooks";
import { Btn } from "./bits.tsx";
import { Sheet } from "./Dialogs.tsx";
import { end, type Ended, Term } from "./Terminal.tsx";
import { isPhone, machines, modal, online, rpc, toast, watchLoginTerm } from "./store.ts";

const stripAnsi = (s: string) =>
  s
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "")
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "")
    .replace(/\r/g, "");

function PhoneLogin({ id, name, done }: { id: string; name: string; done: (e: Ended) => void }) {
  const [termId, setTermId] = useState<string | null>(null),
    [out, setOut] = useState(""),
    [val, setVal] = useState(""),
    [sending, setSending] = useState(false),
    outRef = useRef(""),
    boxRef = useRef<HTMLPreElement>(null),
    inputRef = useRef<HTMLInputElement>(null),
    termRef = useRef<string | null>(null),
    unwatchRef = useRef<(() => void) | null>(null),
    doneRef = useRef(false);

  useEffect(() => {
    let alive = true;
    const finish = (said: string, code?: number) => {
      if (!alive || doneRef.current) return;
      doneRef.current = true;
      termRef.current = null;
      unwatchRef.current?.();
      unwatchRef.current = null;
      if (inputRef.current) inputRef.current.value = "";
      setVal("");
      done({
        said: said
          .split("\n")
          .map((l) => l.trimEnd())
          .filter(Boolean)
          .slice(-6)
          .join("\n"),
        code,
      });
    };
    rpc<{ id: string }>("machineLoginStart", { id })
      .then((r) => {
        if (!alive) return void rpc("machineLoginCancel", { id: r.id }).catch(() => {});
        termRef.current = r.id;
        setTermId(r.id);
        unwatchRef.current = watchLoginTerm(r.id, (d, code) => {
          if (d === null) return finish(outRef.current, code);
          outRef.current = (outRef.current + stripAnsi(d)).slice(-4000);
          setOut(outRef.current);
          requestAnimationFrame(() => {
            if (boxRef.current) boxRef.current.scrollTop = boxRef.current.scrollHeight;
            inputRef.current?.focus();
          });
        });
      })
      .catch((e: any) => finish(e?.message || "Could not start login", 1));
    return () => {
      alive = false;
      doneRef.current = true;
      const tid = termRef.current;
      termRef.current = null;
      unwatchRef.current?.();
      unwatchRef.current = null;
      if (tid) rpc("machineLoginCancel", { id: tid }).catch(() => {});
    };
  }, [id]);

  // If the connection to the Mac drops mid-login, the Mac closes the login prompt automatically.
  useEffect(() => {
    if (!online.value && termRef.current && !doneRef.current) {
      doneRef.current = true;
      termRef.current = null;
      unwatchRef.current?.();
      unwatchRef.current = null;
      if (inputRef.current) inputRef.current.value = "";
      setVal("");
      done({ said: outRef.current || "Connection to your Mac was lost.", code: 1 });
    }
  }, [online.value]);

  const lines = out
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean),
    lastLine = lines.at(-1) || "",
    isOtp = /\b(code|otp|token|totp|2fa|verification|authenticator|pin)\b/i.test(lastLine);

  const send = async (e: Event) => {
    e.preventDefault();
    const tid = termRef.current;
    if (!tid || sending) return;
    const answer = inputRef.current?.value ?? val;
    if (inputRef.current) {
      inputRef.current.value = "";
      inputRef.current.focus();
    }
    setVal("");
    setSending(true);
    try {
      await rpc("machineLoginSend", { id: tid, text: answer });
    } catch (err: any) {
      if (!doneRef.current) {
        doneRef.current = true;
        termRef.current = null;
        unwatchRef.current?.();
        unwatchRef.current = null;
        done({ said: err?.message || outRef.current, code: 1 });
      }
    } finally {
      if (!doneRef.current) setSending(false);
    }
  };

  return (
    <div class="login-p">
      <pre class="login-out" ref={boxRef}>
        {out.trim() || (
          <>
            <span class="spin" /> Connecting to {name}…
          </>
        )}
      </pre>
      <form class="login-f" onSubmit={send}>
        <input
          ref={inputRef}
          class="field"
          type="password"
          value={val}
          disabled={!termId}
          readOnly={sending}
          autoCapitalize="none"
          autoCorrect="off"
          spellcheck={false}
          inputMode={isOtp ? "numeric" : "text"}
          autoComplete={isOtp ? "one-time-code" : "current-password"}
          placeholder={isOtp ? "One-time code" : "Password or response"}
          onInput={(e) => setVal((e.target as HTMLInputElement).value)}
        />
        <Btn kind="solid" type="submit" disabled={!termId || sending} busy={sending}>
          Send
        </Btn>
      </form>
    </div>
  );
}

export function Login({ id }: { id: string }) {
  const name = machines.value.find((m) => m.id === id)?.name || "the machine",
    key = `login-${id}`,
    [state, set] = useState<"type" | "look" | Ended>("type"),
    no = typeof state === "object" && state;
  useEffect(() => () => !isPhone && end(key), []);
  /** The terminal has ended: with a connection, or because it was refused. When ssh itself says so, one look is enough. */
  const over = async (e?: Ended) => {
    set("look");
    for (let i = 0; i < (e?.code ? 1 : 5); i++) {
      if (i) await new Promise((r) => setTimeout(r, 600));
      if (await rpc<boolean>("machineConnected", { id }).catch(() => false)) {
        toast(`${name} is connected`);
        if (modal.value?.m === "login") modal.value = null;
        return;
      }
    }
    set(e || { said: "" });
  };
  return (
    <Sheet
      title={no ? "There is no connection yet" : `Log in to ${name}`}
      sub={
        no
          ? undefined
          : "Answer what ssh asks, such as the one-time code and your password. Nothing is shown while you type. It goes straight to ssh on your Mac, and this window closes when the connection stands."
      }
      foot={
        no ? (
          <>
            <span class="sp" />
            <Btn onClick={() => (modal.value = null)}>Close</Btn>
            <Btn kind="solid" onClick={() => set("type")}>
              Try again
            </Btn>
          </>
        ) : isPhone && state === "type" ? (
          <>
            <span class="sp" />
            <Btn onClick={() => (modal.value = null)}>Cancel</Btn>
          </>
        ) : undefined
      }
    >
      {state === "type" ? (
        isPhone ? (
          <PhoneLogin id={id} name={name} done={over} />
        ) : (
          <Term id={key} spec={{ login: id }} full title={name} hide={over} />
        )
      ) : no ? (
        <>
          {/* 0 comes only after everything was accepted. Of a refusal, ssh does not tell what the gateway in front of the machine says. */}
          <p>
            {no.code === 0
              ? "Your code and password were accepted, but the connection ended right afterwards."
              : "If ssh asked you, the code or the password was not accepted. If it did not ask, the gateway did not answer. Take a new code for the next try, because most work only once."}
          </p>
          {no.said && (
            <div>
              <h3>What ssh said last</h3>
              <pre class="out">{no.said}</pre>
            </div>
          )}
        </>
      ) : (
        <p class="quiet">
          <span class="spin" /> Looking whether the connection stands
        </p>
      )}
    </Sheet>
  );
}
