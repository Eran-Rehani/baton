// Plays a model server: Ollama, LM Studio, or a plain one that speaks like OpenAI. No model, no network. What the "model" does is in the
// message of the owner:
//   do [step, …]   one step per answer: {say}, {think, say}, {tool, args}, {calls: [{tool, args}, …]}, {raw}: text as it is, {junk}, {empty: true}
//   slow …         writes for ten seconds       load …   takes that long before the first word
//   break …        the connection breaks in the middle, once; "break always": every time
//   anything else  "You said …"
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

export interface FakeModel {
  id: string;
  tools?: boolean;
  thinking?: boolean;
  vision?: boolean;
  embeds?: boolean;
  /** Runs at the maker of Ollama, not here. */ cloud?: boolean;
  max?: number;
  size?: string;
}
interface Step {
  say?: string;
  think?: string;
  raw?: string;
  /** Written as a line of the answer, although it is none. */ junk?: string;
  empty?: boolean;
  tool?: string;
  args?: any;
  calls?: { tool: string; args: any }[];
}
/** Baton itself asks it to sort an idea: the whole text becomes one entry. */
function sorted(said: string): string {
  const { text } = JSON.parse(said.slice(said.indexOf("{")));
  return JSON.stringify({
    entries: [
      {
        as: "new",
        title: text.slice(0, 40),
        text,
        words: text,
        kind: "idea",
        category: "Local",
        setup: { class: "low-level", effort: "low", why: "a test" },
      },
    ],
  });
}
export async function startModels(
  kind: "ollama" | "lmstudio" | "openai",
  models: FakeModel[],
  o: { key?: string; window?: number; old?: boolean; port?: number } = {},
) {
  /** What was asked: the whole conversation, the tools and the size of the window. */
  const chats: { model: string; messages: any[]; tools: any[]; ctx?: number; max?: number; think?: any; body: any }[] = [],
    calls: string[] = [],
    loaded = new Map<string, number>(),
    broke = new Set<string>(),
    knobs = {
      /** Refuses what is longer, in characters. */ limit: 0,
      /** Milliseconds for loading a model. */ load: 0,
      /** Until then its model is not loaded yet. */ boots: 0,
    };
  let open = 0;
  const srv = createServer(async (req, res) => {
    const path = new URL(req.url!, "http://x").pathname,
      send = (v: unknown, status = 200) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(v));
      };
    let raw = "";
    for await (const c of req) raw += c;
    calls.push(`${req.method} ${path}`);
    if (o.key && req.headers.authorization !== `Bearer ${o.key}`) return send({ error: "unauthorized" }, 401);
    const body = raw ? JSON.parse(raw) : {},
      m = models.find((x) => x.id === body.model),
      is = (k: typeof kind, p: string) => kind === k && path === p;
    if (path === "/health") return Date.now() < knobs.boots ? send({ error: { message: "Loading model" } }, 503) : send({ status: "ok" });
    if (is("ollama", "/api/generate") && body.keep_alive === 0) {
      loaded.delete(body.model);
      return send({ done: true });
    }
    if (is("ollama", "/api/version")) return send({ version: "0.40.0" });
    if (is("ollama", "/api/tags"))
      return send({
        models: models.map((x) => ({
          name: x.id,
          model: x.id,
          details: {
            family: x.embeds ? "nomic-bert" : "fake",
            parameter_size: x.size || "1B",
            ...(o.old ? {} : { context_length: x.max || 131072 }),
          },
          ...(o.old ? {} : { capabilities: abilities(x) }),
          ...(x.cloud ? { remote_host: "https://ollama.com:443", remote_model: x.id } : {}),
        })),
      });
    if (is("ollama", "/api/show"))
      return m
        ? send({ capabilities: abilities(m), model_info: { "fake.context_length": m.max || 131072 } })
        : send({ error: "not found" }, 404);
    if (is("ollama", "/api/ps")) return send({ models: [...loaded.keys()].map((name) => ({ name })) });
    if (is("lmstudio", "/api/v0/models"))
      return send({
        data: models.map((x) => ({
          id: x.id,
          object: "model",
          type: x.embeds ? "embeddings" : x.vision ? "vlm" : "llm",
          state: loaded.has(x.id) ? "loaded" : "not-loaded",
          max_context_length: x.max || 131072,
          ...(loaded.has(x.id) ? { loaded_context_length: loaded.get(x.id) } : {}),
          ...(x.tools === false ? {} : { capabilities: ["tool_use"] }),
        })),
      });
    if (is("lmstudio", "/api/v1/models/load")) {
      await Bun.sleep(knobs.load);
      loaded.set(body.model, body.context_length);
      return send({ type: "llm", instance_id: body.model, status: "loaded" });
    }
    if (is("lmstudio", "/api/v1/models/unload")) {
      loaded.delete(body.instance_id);
      return send({ instance_id: body.instance_id });
    }
    if (kind !== "ollama" && path === "/v1/models")
      return send({
        object: "list",
        data: models.map((x) => ({ id: x.id, object: "model", ...(o.window ? { max_model_len: o.window } : {}) })),
      });
    if (is("ollama", "/api/chat") || (kind !== "ollama" && path === "/v1/chat/completions")) {
      open++;
      res.on("close", () => open--);
      return chat(req, res, body, m);
    }
    // LM Studio is friendly about what it does not know.
    return kind === "lmstudio"
      ? send({ error: `Unexpected endpoint or method. (${req.method} ${path})` })
      : send({ error: "not found" }, 404);
  });
  const abilities = (x: FakeModel) =>
    x.embeds
      ? ["embedding"]
      : ["completion", ...(x.tools === false ? [] : ["tools"]), ...(x.thinking ? ["thinking"] : []), ...(x.vision ? ["vision"] : [])];
  async function chat(_req: IncomingMessage, res: ServerResponse, body: any, m: FakeModel | undefined) {
    const fail = (error: string, status = 400) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(kind === "ollama" ? { error } : { error: { message: error } }));
    };
    if (!m) return fail(`model '${body.model}' not found`, 404);
    chats.push({
      model: body.model,
      messages: body.messages,
      tools: body.tools || [],
      ctx: body.options?.num_ctx,
      max: body.options?.num_predict ?? body.max_tokens,
      think: body.think ?? body.reasoning_effort,
      body,
    });
    if (body.tools?.length && m.tools === false) return fail(`"${m.id}" does not support tools`);
    if (body.think !== undefined && !m.thinking) return fail(`"${m.id}" does not support thinking`);
    const size = JSON.stringify(body.messages).length;
    if (knobs.limit && size > knobs.limit) return fail(`the request exceeds the available context size (${size} tokens)`);
    if (!loaded.has(m.id)) {
      if (kind === "ollama") await Bun.sleep(knobs.load);
      loaded.set(m.id, body.options?.num_ctx ?? 4096);
    }
    const text = (x: any): string => (typeof x.content === "string" ? x.content : (x.content || []).map((c: any) => c.text || "").join("")),
      at = body.messages.findLastIndex((x: any) => x.role === "user" && !text(x).startsWith("Go on: use a tool")),
      said = text(body.messages[at]),
      n = body.messages.slice(at + 1).filter((x: any) => x.role !== "tool").length; // answers, and a reminder after an empty one
    const event = kind === "ollama" ? (v: any) => JSON.stringify(v) + "\n" : (v: any) => `data: ${JSON.stringify(v)}\n\n`,
      delta = (d: any) =>
        kind === "ollama"
          ? { model: m.id, message: { role: "assistant", content: "", ...d }, done: false }
          : { choices: [{ index: 0, delta: d }] },
      write = (d: any) => res.write(event(delta(d)));
    const head = () => {
        if (!res.headersSent) res.writeHead(200, { "content-type": kind === "ollama" ? "application/x-ndjson" : "text/event-stream" });
      },
      words = async (k: string, s: string) => {
        for (const w of s.split(/(?<= )/)) write({ [k]: w });
      };
    let step: Step = { say: said.startsWith("Sort this:") ? sorted(said) : `You said ${said}` };
    if (/^do \[/.test(said)) step = (JSON.parse(said.slice(3)) as Step[])[n] ?? { say: "Nothing left to do." };
    if (/^load /.test(said)) await Bun.sleep(10_000);
    if (res.destroyed) return;
    head();
    if (/^slow /.test(said))
      for (let i = 0; i < 400 && !res.destroyed; i++) {
        write({ content: `word${i} ` });
        await Bun.sleep(25);
      }
    if (/^break /.test(said) && (!broke.has(said) || said.startsWith("break always"))) {
      broke.add(said);
      await words("content", "Half of an ans");
      await Bun.sleep(80);
      return void res.destroy();
    }
    if (step.think) await words(kind === "ollama" ? "thinking" : "reasoning_content", step.think);
    if (step.say) await words("content", step.say);
    if (step.raw) write({ content: step.raw });
    if (step.junk) return void res.end(kind === "ollama" ? `${step.junk}\n` : `data: ${step.junk}\n\n`);
    const list = step.calls ?? (step.tool ? [{ tool: step.tool, args: step.args }] : []);
    list.forEach((c, i) => {
      if (kind === "ollama") return write({ tool_calls: [{ function: { index: i, name: c.tool, arguments: c.args ?? {} } }] });
      // The arguments come in pieces, and the same id is used again and again, as some servers do.
      const a = JSON.stringify(c.args ?? {}),
        cut = Math.ceil(a.length / 2);
      write({ tool_calls: [{ index: i, id: "call_0", type: "function", function: { name: c.tool, arguments: "" } }] });
      write({ tool_calls: [{ index: i, function: { arguments: a.slice(0, cut) } }] });
      write({ tool_calls: [{ index: i, function: { arguments: a.slice(cut) } }] });
    });
    const used = Math.ceil((size + JSON.stringify(body.tools || []).length) / 4);
    if (kind === "ollama")
      res.write(
        event({
          model: m.id,
          message: { role: "assistant", content: "" },
          done: true,
          done_reason: "stop",
          prompt_eval_count: used,
          eval_count: 12,
        }),
      );
    else {
      res.write(event({ choices: [{ index: 0, delta: {}, finish_reason: list.length ? "tool_calls" : "stop" }] }));
      res.write(event({ choices: [], usage: { prompt_tokens: used, completion_tokens: 12 } }));
      res.write("data: [DONE]\n\n");
    }
    res.end();
  }
  await new Promise<void>((ok) => srv.listen(o.port ?? 0, "127.0.0.1", ok));
  const port = (srv.address() as AddressInfo).port;
  return {
    port,
    url: `http://127.0.0.1:${port}`,
    chats,
    calls,
    loaded,
    knobs,
    /** Answers that are being written right now. */ open: () => open,
    stop: () => {
      srv.closeAllConnections();
      srv.close();
    },
  };
}
export type Models = Awaited<ReturnType<typeof startModels>>;
