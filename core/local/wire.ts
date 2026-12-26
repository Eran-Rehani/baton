// How model servers are talked to: Ollama in its own way, because only there the size of the window can be chosen; LM Studio and every
// other server (llama.cpp, vLLM, MLX) in the way of OpenAI. Both ways lead to the same few pieces.
import { json, lines, piece, request, text, words, Lost, type Ask } from "./net.ts";
import type { Kind, LocalModel } from "./types.ts";

export interface Call {
  id: string;
  name: string;
  /** An object, or the text itself when the model wrote something that is none. */ args: any;
}
export type Msg =
  | { role: "system"; text: string }
  /** `own`: a word of this harness, not of the owner. */
  | { role: "user"; text: string; images?: string[]; own?: boolean }
  | { role: "assistant"; text: string; think?: string; calls?: Call[] }
  | { role: "tool"; id: string; name: string; text: string };
export interface ToolSpec {
  name: string;
  description: string;
  parameters: any;
}
export type Piece =
  | { k: "text"; s: string }
  | { k: "think"; s: string }
  /** The model has begun to write a call; only its name is known. */
  | { k: "calling"; name: string }
  | { k: "call"; call: Omit<Call, "id"> }
  | { k: "end"; long?: boolean; in?: number; out?: number; cached?: number };
export interface Chat {
  model: string;
  msgs: Msg[];
  tools?: ToolSpec[];
  /** The whole window, and the part of it that is kept for the answer. */ ctx: number;
  max: number;
  /** none, low, medium, high; undefined: as the model likes. */ effort?: string;
  think?: LocalModel["think"];
}
export interface Way extends Ask {
  url: string;
}

// ---------------------------------------------------------------- which models there are
const EMBEDS = /(^|[-_/])(embed|embedding|embeddings|bge|gte|e5|minilm|nomic-embed|rerank|reranker)([-_.:\d]|$)/i;
const nice = (s: string) => s.replace(/:latest$/, "").replace(/^.*\//, "");
/** Finds out what answers at an address. Null: something else, or nothing that Baton knows. */
export async function kindOf(w: Way): Promise<Kind | null> {
  if (typeof (await json(`${w.url}/api/version`, w))?.version === "string") return "ollama";
  if (Array.isArray((await json(`${w.url}/api/v0/models`, w))?.data)) return "lmstudio";
  return Array.isArray((await json(`${w.url}/v1/models`, w))?.data) ? "openai" : null;
}
export async function models(kind: Kind, w: Way): Promise<LocalModel[]> {
  if (kind === "ollama") return ollamaModels(w);
  if (kind === "lmstudio") return studioModels(w);
  const l = (await json(`${w.url}/v1/models`, w))?.data;
  if (!Array.isArray(l)) throw new Lost("No list of models came back");
  // llama.cpp tells the window it was started with here, and nowhere else.
  const p = l.length === 1 ? await json(`${w.url}/props`, w).catch(() => null) : null,
    now = +p?.default_generation_settings?.n_ctx || undefined;
  return l
    .filter((m: any) => typeof m?.id === "string" && !EMBEDS.test(m.id))
    .map((m: any) => ({
      id: m.id,
      name: nice(m.id),
      max: +m.max_model_len || +m.meta?.n_ctx_train || undefined,
      now: now ?? (+m.max_model_len || undefined),
      vision: p?.modalities?.vision === true || undefined,
    }));
}
/** Ollama also offers models that run at its maker. What is said to those leaves the owner's machines, so they do not exist for Baton. */
const away = (m: any) => !!(m.remote_host || m.remote_model) || /[:-]cloud$/i.test(m.name || m.model || "");
async function ollamaModels(w: Way): Promise<LocalModel[]> {
  const l = (await json(`${w.url}/api/tags`, w))?.models;
  if (!Array.isArray(l)) throw new Lost("No list of models came back");
  const out: LocalModel[] = [];
  for (const m of l.filter((x: any) => typeof x?.name === "string" && !away(x)).slice(0, 200)) {
    // Older versions tell this only when they are asked for each model.
    const d = m.capabilities ? m : await json(`${w.url}/api/show`, { ...w, body: { model: m.name } }).catch(() => null);
    if (d && d !== m && away({ ...d, name: m.name })) continue;
    const can: string[] | undefined = d?.capabilities,
      max = m.details?.context_length ?? Object.entries(d?.model_info || {}).find(([k]) => k.endsWith(".context_length"))?.[1];
    if (can ? !can.includes("completion") : EMBEDS.test(m.name) || /bert/.test(m.details?.family || "")) continue;
    out.push({
      id: m.name,
      name: nice(m.name),
      size: m.details?.parameter_size || undefined,
      max: +max || undefined,
      tools: can?.includes("tools"),
      vision: can?.includes("vision") || undefined,
      think: !can?.includes("thinking") ? undefined : /gpt-?oss/i.test(m.details?.family || m.name) ? "levels" : "switch",
    });
  }
  return out;
}
async function studioModels(w: Way): Promise<LocalModel[]> {
  const l = (await json(`${w.url}/api/v0/models`, w))?.data;
  if (!Array.isArray(l)) throw new Lost("No list of models came back");
  // Newer versions know more, under another address.
  const more = new Map(((await json(`${w.url}/api/v1/models`, w).catch(() => null))?.models || []).map((m: any) => [m.key, m]));
  return l
    .filter((m: any) => typeof m?.id === "string" && m.type !== "embeddings")
    .map((m: any): LocalModel => {
      const x: any = more.get(m.id),
        r: string[] | undefined = x?.capabilities?.reasoning?.allowed_options;
      return {
        id: m.id,
        name: x?.display_name || nice(m.id),
        size: x?.params_string || undefined,
        max: +m.max_context_length || undefined,
        now: m.state === "loaded" ? +m.loaded_context_length || undefined : undefined,
        tools: x?.capabilities?.trained_for_tool_use ?? !!m.capabilities?.includes("tool_use"),
        vision: m.type === "vlm" || x?.capabilities?.vision || undefined,
        think: !r?.length ? undefined : r.includes("low") ? "levels" : "switch",
      };
    });
}
/** Is it in memory? Loading takes from seconds to minutes, and the owner should know what the time is needed for. */
export async function loaded(kind: Kind, w: Way, model: string): Promise<boolean | undefined> {
  if (kind === "ollama") {
    const l = (await json(`${w.url}/api/ps`, w))?.models;
    return Array.isArray(l) ? l.some((m: any) => m.name === model || m.model === model) : undefined;
  }
  if (kind !== "lmstudio") return undefined;
  const l = (await json(`${w.url}/api/v0/models`, w))?.data;
  return Array.isArray(l) ? l.some((m: any) => m.id === model && m.state === "loaded") : undefined;
}
/**
 * Loads a model in LM Studio with a window that is large enough for work; by itself it would take a small one. Gives back the name under
 * which it can be unloaded. Null: this version cannot do it, and loads by itself with the first request.
 */
export async function load(w: Way, model: string, ctx: number): Promise<string | null> {
  try {
    const r = await request(`${w.url}/api/v1/models/load`, { ...w, body: { model, context_length: ctx } }),
      v = JSON.parse(await text(r, 100_000));
    return typeof v?.instance_id === "string" ? v.instance_id : null;
  } catch (e) {
    if (e instanceof SyntaxError) return null;
    if (e instanceof Lost && !e.gone && /unexpected endpoint|not found|unrecognized/i.test(e.message)) return null;
    throw e;
  }
}
export const unload = (w: Way, instance: string) =>
  request(`${w.url}/api/v1/models/unload`, { ...w, timeout: 8000, body: { instance_id: instance } }).then(
    (r) => void r.body?.cancel(),
    () => {},
  );

/** llama.cpp: the server stands, and its model is loaded. */
export const healthy = (w: Way) =>
  request(`${w.url}/health`, { ...w, timeout: 4000 }).then(
    (r) => (void r.body?.cancel(), true),
    () => false,
  );
/** Ollama takes a model out of the memory at once instead of after some minutes. */
export const putAway = (w: Way, model: string) =>
  request(`${w.url}/api/generate`, { ...w, timeout: 15_000, body: { model, keep_alive: 0 } }).then((r) => void r.body?.cancel());

// ---------------------------------------------------------------- talking
export const chat = (kind: Kind, w: Way, c: Chat): AsyncGenerator<Piece> => (kind === "ollama" ? ollama(w, c) : openai(kind, w, c));
const spec = (t: ToolSpec) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.parameters } });
/** What the model wrote as the values of a call. Nothing at all means none. */
export function args(v: unknown): any {
  if (v && typeof v === "object") return v;
  const s = String(v ?? "").trim();
  if (!s) return {};
  try {
    const x = JSON.parse(s);
    return x && typeof x === "object" ? x : s;
  } catch {
    return s;
  }
}
const object = (a: any) => (a && typeof a === "object" && !Array.isArray(a) ? a : { input: String(a ?? "") });

async function* ollama(w: Way, c: Chat): AsyncGenerator<Piece> {
  const think =
      !c.think || c.effort === undefined || c.effort === "default"
        ? undefined
        : c.effort === "none"
          ? false
          : c.think === "levels"
            ? c.effort
            : true,
    r = await request(`${w.url}/api/chat`, {
      ...w,
      body: {
        model: c.model,
        stream: true,
        ...(think === undefined ? {} : { think }),
        options: { num_ctx: c.ctx, num_predict: c.max },
        ...(c.tools?.length ? { tools: c.tools.map(spec) } : {}),
        messages: c.msgs.map((m) =>
          m.role === "tool"
            ? { role: "tool", tool_name: m.name, tool_call_id: m.id, content: m.text }
            : m.role === "assistant"
              ? {
                  role: "assistant",
                  content: m.text,
                  ...(m.think ? { thinking: m.think } : {}),
                  ...(m.calls
                    ? { tool_calls: m.calls.map((x) => ({ id: x.id, function: { name: x.name, arguments: object(x.args) } })) }
                    : {}),
                }
              : { role: m.role, content: m.text, ...(m.role === "user" && m.images?.length ? { images: m.images } : {}) },
        ),
      },
    });
  for await (const l of lines(r, w.signal)) {
    if (!l.trim()) continue;
    const v = piece(l),
      m = v.message || {};
    if (v.error) throw new Lost(words(l) || "The model stopped with an error");
    if (m.thinking) yield { k: "think", s: String(m.thinking) };
    if (m.content) yield { k: "text", s: String(m.content) };
    for (const t of m.tool_calls || [])
      if (t?.function?.name) yield { k: "call", call: { name: String(t.function.name), args: args(t.function.arguments) } };
    if (v.done)
      return void (yield {
        k: "end",
        long: v.done_reason === "length",
        in: v.prompt_eval_count,
        out: v.eval_count,
        cached: v.prompt_eval_cached_count,
      });
  }
  throw Object.assign(new Lost("The connection to the model broke off"), { gone: true });
}

async function* openai(kind: Kind, w: Way, c: Chat): AsyncGenerator<Piece> {
  const r = await request(`${w.url}/v1/chat/completions`, {
    ...w,
    body: {
      model: c.model,
      stream: true,
      stream_options: { include_usage: true },
      max_tokens: c.max,
      // Only counts when LM Studio loads the model for this request; then it goes again after a quarter of an hour without work.
      ...(kind === "lmstudio" ? { ttl: 900 } : {}),
      ...(c.think && c.effort && c.effort !== "default" ? { reasoning_effort: c.effort } : {}),
      ...(c.tools?.length ? { tools: c.tools.map(spec) } : {}),
      messages: c.msgs.map((m) =>
        m.role === "tool"
          ? { role: "tool", tool_call_id: m.id, content: m.text }
          : m.role === "assistant"
            ? {
                role: "assistant",
                content: m.text,
                ...(m.think && kind === "lmstudio" ? { reasoning_content: m.think } : {}),
                ...(m.calls
                  ? {
                      tool_calls: m.calls.map((x) => ({
                        id: x.id,
                        type: "function",
                        function: { name: x.name, arguments: JSON.stringify(object(x.args)) },
                      })),
                    }
                  : {}),
              }
            : m.role === "user" && m.images?.length
              ? {
                  role: "user",
                  content: [
                    { type: "text", text: m.text },
                    ...m.images.map((b) => ({ type: "image_url", image_url: { url: `data:image/${format(b)};base64,${b}` } })),
                  ],
                }
              : { role: m.role, content: m.text },
      ),
    },
  });
  const calls = new Map<number, { name: string; args: string }>();
  let long = false,
    over = false,
    use: any;
  try {
    for await (const l of lines(r, w.signal)) {
      if (!l.startsWith("data:")) continue;
      const s = l.slice(5).trim();
      if (s === "[DONE]") {
        over = true;
        break;
      }
      if (!s) continue;
      const v = piece(s),
        x = v.choices?.[0],
        d = x?.delta || {};
      if (v.error) throw new Lost(words(s) || "The model stopped with an error");
      if (v.usage) use = v.usage;
      const t = d.reasoning_content ?? d.reasoning;
      if (typeof t === "string" && t) yield { k: "think", s: t };
      if (typeof d.content === "string" && d.content) yield { k: "text", s: d.content };
      for (const [n, q] of (d.tool_calls || []).entries()) {
        const i = q.index ?? n,
          had = calls.get(i) || calls.set(i, { name: "", args: "" }).get(i)!;
        if (q.function?.name && !had.name) {
          had.name = String(q.function.name);
          yield { k: "calling", name: had.name };
        }
        const a = q.function?.arguments;
        if (a != null) had.args += typeof a === "string" ? a : JSON.stringify(a);
      }
      if (x?.finish_reason) {
        over = true;
        long = x.finish_reason === "length";
      }
    }
  } catch (e) {
    if (!over || w.signal?.aborted) throw e; // the answer was complete; only its last words are missing
  }
  if (!over) throw Object.assign(new Lost("The connection to the model broke off"), { gone: true });
  for (const q of calls.values()) if (q.name) yield { k: "call", call: { name: q.name, args: args(q.args) } };
  yield { k: "end", long, in: use?.prompt_tokens, out: use?.completion_tokens, cached: use?.prompt_tokens_details?.cached_tokens };
}
const format = (b64: string) =>
  b64.startsWith("/9j/") ? "jpeg" : b64.startsWith("R0lG") ? "gif" : b64.startsWith("UklG") ? "webp" : "png";
