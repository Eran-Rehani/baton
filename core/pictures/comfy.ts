// Talking to ComfyUI, checked against the source of version 0.50. Baton chooses the name of a job itself, so that it can ask for it again
// whatever happens to the connection, and it stops only jobs of its own: the plain "interrupt" would end whatever runs there.
import { Lost, json, request, text, words } from "../local/net.ts";
import type { Workflow } from "./recipes.ts";

export interface Made {
  filename: string;
  subfolder: string;
  type: string;
}
export type Job =
  | { state: "waits" | "runs" }
  | { state: "done"; files: Made[]; ms?: number }
  | { state: "failed"; why: string; full?: boolean }
  | { state: "cancelled" };
export interface Stats {
  version: string;
  /** Where it puts and takes pictures, as it was started. */ out?: string;
  in?: string;
}
/** What happens while a picture is made. `step`: in the step that paints. */
export type Beat = { node: string; step?: [number, number] };

export class Comfy {
  constructor(
    private url: string,
    private signal?: AbortSignal,
  ) {}
  private o(x: { body?: unknown; timeout?: number } = {}) {
    return { timeout: 20_000, signal: this.signal, ...x };
  }
  /** Null: something else listens there. */
  async stats(): Promise<Stats | null> {
    const s = (await json(`${this.url}/system_stats`, this.o({ timeout: 6000 })))?.system;
    if (typeof s?.comfyui_version !== "string") return null;
    const l: string[] = Array.isArray(s.argv) ? s.argv.map(String) : [],
      after = (k: string) => {
        const i = l.indexOf(k);
        return i >= 0 && l[i + 1] && !l[i + 1].startsWith("--") ? l[i + 1] : undefined;
      };
    return { version: s.comfyui_version, out: after("--output-directory"), in: after("--input-directory") };
  }
  /** Lays a picture into Baton's own folder there. Gives back its name for a workflow. */
  async upload(name: string, folder: string, bytes: Uint8Array): Promise<string> {
    const f = new FormData();
    f.set("image", new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "image/png" }), name);
    f.set("subfolder", folder);
    f.set("type", "input");
    f.set("overwrite", "true");
    let r: Response;
    try {
      r = await fetch(`${this.url}/upload/image`, {
        method: "POST",
        body: f,
        redirect: "error",
        signal: this.signal ? AbortSignal.any([this.signal, AbortSignal.timeout(120_000)]) : AbortSignal.timeout(120_000),
      });
    } catch (e) {
      if (this.signal?.aborted) throw e;
      throw Object.assign(new Lost("Not running"), { gone: true });
    }
    if (!r.ok) throw new Lost("It did not take the picture", r.status);
    const v = JSON.parse(await text(r, 100_000));
    return `${v.subfolder ? `${v.subfolder}/` : ""}${v.name}`;
  }
  /** Hands the job over. */
  async submit(id: string, client: string, flow: Workflow): Promise<void> {
    let r: Response;
    try {
      r = await fetch(`${this.url}/prompt`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ prompt_id: id, client_id: client, prompt: flow }),
        redirect: "error",
        signal: this.signal ? AbortSignal.any([this.signal, AbortSignal.timeout(60_000)]) : AbortSignal.timeout(60_000),
      });
    } catch (e) {
      if (this.signal?.aborted) throw e;
      throw Object.assign(new Lost("Not running"), { gone: true });
    }
    const said = await text(r, 2_000_000).catch(() => "");
    if (r.status === 400) throw new Refused(refusal(said));
    if (!r.ok) throw new Lost(words(said) || `ComfyUI answered with an error (${r.status})`, r.status);
  }
  /** Null: it knows nothing of this job, or not any more. */
  async job(id: string): Promise<Job | null> {
    let r: Response;
    try {
      r = await request(`${this.url}/api/jobs/${id}`, this.o());
    } catch (e) {
      if (e instanceof Lost && e.status === 404) return null;
      throw e;
    }
    const j = JSON.parse(await text(r, 20_000_000));
    switch (j.status) {
      case "pending":
        return { state: "waits" };
      case "in_progress":
        return { state: "runs" };
      case "cancelled":
        return { state: "cancelled" };
      case "failed": {
        const x = j.execution_error || {},
          why = String(x.exception_message || "").trim();
        return {
          state: "failed",
          why: why.split("\n")[0].slice(0, 300),
          full: /OutOfMemory/i.test(x.exception_type || "") || /out of memory|allocat/i.test(why),
        };
      }
      default:
        return { state: "done", files: files(j.outputs), ms: j.execution_end_time - j.execution_start_time || undefined };
    }
  }
  /** Ends this job and no other one, whether it runs or still waits. */
  async cancel(id: string): Promise<void> {
    const r = await request(`${this.url}/api/jobs/${id}/cancel`, { timeout: 8000, body: {} });
    await r.body?.cancel();
  }
  /** ComfyUI keeps the requests of finished jobs in its memory. */
  async forget(id: string): Promise<void> {
    const r = await request(`${this.url}/history`, { timeout: 8000, body: { delete: [id] } });
    await r.body?.cancel();
  }
  async fetch(m: Made, max = 80_000_000): Promise<Uint8Array> {
    const q = new URLSearchParams({ filename: m.filename, subfolder: m.subfolder, type: m.type }),
      r = await request(`${this.url}/view?${q}`, this.o({ timeout: 120_000 })),
      l: Uint8Array[] = [];
    let n = 0;
    try {
      for await (const c of r.body as unknown as AsyncIterable<Uint8Array>) {
        if ((n += c.length) > max) throw new Lost("The picture is too large");
        l.push(c);
      }
    } catch (e) {
      if (this.signal?.aborted || e instanceof Lost) throw e;
      throw Object.assign(new Lost("The connection broke off"), { gone: true });
    }
    return Buffer.concat(l);
  }
  /** Listens to what ComfyUI says about the jobs of this client. Without it a picture is made all the same, only silently. */
  listen(client: string, id: string, on: (b: Beat) => void): () => void {
    let ws: WebSocket;
    try {
      ws = new WebSocket(`${this.url.replace(/^http/, "ws")}/ws?clientId=${encodeURIComponent(client)}`);
    } catch {
      return () => {};
    }
    ws.onmessage = (e) => {
      if (typeof e.data !== "string") return; // previews of the picture; nobody has asked for them
      let m: any;
      try {
        m = JSON.parse(e.data);
      } catch {
        return;
      }
      if (m?.data?.prompt_id !== id) return;
      if (m.type === "executing" && m.data.node) on({ node: String(m.data.node) });
      if (m.type !== "progress_state") return;
      for (const [k, v] of Object.entries<any>(m.data.nodes || {}))
        if (v?.state === "running") on({ node: k, step: v.max > 1 ? [Math.round(v.value), Math.round(v.max)] : undefined });
    };
    ws.onerror = () => {};
    return () => {
      ws.onmessage = null;
      ws.close();
    };
  }
}
/** It does not accept the workflow: a model file is missing, or a value is wrong. */
export class Refused extends Error {}
const files = (o: any): Made[] =>
  Object.values<any>(o || {}).flatMap((x) =>
    (Array.isArray(x?.images) ? x.images : [])
      .filter((i: any) => typeof i?.filename === "string" && i.type !== "temp")
      .map((i: any) => ({ filename: i.filename, subfolder: String(i.subfolder || ""), type: String(i.type || "output") })),
  );
/** What a refusal means for the owner. The whole of it names inner parts of the workflow. */
export const refusal = (s: string) =>
  /value_not_in_list/.test(s)
    ? "A file that this model needs is not on the PC"
    : /missing_node_type/.test(s)
      ? "ComfyUI on the PC lacks an extension that this model needs"
      : `ComfyUI refuses this: ${words(s) || "it gives no reason"}`;
