// Plays ComfyUI 0.50 as far as Baton talks to it: the same addresses, the same states, the same messages. Pictures are single colours, with the
// request written into the file as the real one does it. What goes wrong is switched on from outside.
import { deflateSync } from "node:zlib";

const crc = (b: Uint8Array) => {
  let c = ~0;
  for (const x of b) {
    c ^= x;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return ~c >>> 0;
};
const chunk = (kind: string, data: Uint8Array) => {
  const b = Buffer.alloc(12 + data.length);
  b.writeUInt32BE(data.length, 0);
  b.write(kind, 4, "latin1");
  b.set(data, 8);
  b.writeUInt32BE(crc(b.subarray(4, 8 + data.length)), 8 + data.length);
  return b;
};
/** A real PNG of one colour. `texts`: what is written into it besides. */
export function png(w: number, h: number, colour: [number, number, number] = [90, 140, 60], texts: Record<string, string> = {}): Buffer {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head.set([8, 2, 0, 0, 0], 8);
  const line = Buffer.alloc(1 + w * 3);
  for (let i = 0; i < w; i++) line.set(colour, 1 + i * 3);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", head),
    ...Object.entries(texts).map(([k, v]) => chunk("tEXt", Buffer.from(`${k}\0${v}`, "latin1"))),
    chunk("eXIf", Buffer.from("MM\0*GPS 31.77 35.21")),
    chunk("IDAT", deflateSync(Buffer.concat(Array.from({ length: h }, () => line)))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
export const sizeOf = (b: Uint8Array) => {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  return { w: v.getUint32(16), h: v.getUint32(20) };
};
interface Job {
  id: string;
  client: string;
  flow: any;
  state: "pending" | "in_progress" | "completed" | "failed" | "cancelled";
  at: number;
  end?: number;
  error?: { exception_type: string; exception_message: string };
}
export function startComfy() {
  const jobs = new Map<string, Job>(),
    disk = new Map<string, Buffer>(),
    socks = new Map<string, any>(),
    asked: { path: string; body?: any }[] = [],
    k = {
      /** Milliseconds per step. */ pace: 12,
      /** The next job ends like this. */ fail: "" as "" | "oom" | "error",
      /** The next request is refused. */ refuse: "" as "" | "file" | "node",
      /** Writes the request into the files, as without --disable-metadata. */ metadata: false,
      out: "D:\\AI\\output",
      in: "D:\\AI\\input",
      /** The next /prompt never arrives: this cuts the line instead. */ lose: null as null | (() => void),
    };
  let busy = false;
  const tell = (j: Job, type: string, data: any) => socks.get(j.client)?.send(JSON.stringify({ type, data: { ...data, prompt_id: j.id } })),
    text = (j: Job) => JSON.stringify(j.flow);
  async function work() {
    if (busy) return;
    busy = true;
    for (;;) {
      const j = [...jobs.values()].find((x) => x.state === "pending");
      if (!j) break;
      j.state = "in_progress";
      j.at = Date.now();
      const paints = Object.keys(j.flow).find((n) => j.flow[n].class_type === "KSampler")!,
        steps = j.flow[paints].inputs.steps,
        gone = () => j.state !== "in_progress";
      for (const n of Object.keys(j.flow).filter((x) => /Loader$/.test(j.flow[x].class_type))) {
        tell(j, "executing", { node: n, display_node: n });
        await Bun.sleep(k.pace);
      }
      for (let s = 1; s <= steps && !gone(); s++) {
        tell(j, "progress_state", { nodes: { [paints]: { value: s, max: steps, state: "running", node_id: paints } } });
        await Bun.sleep(k.pace);
      }
      if (gone()) continue;
      j.end = Date.now();
      if (k.fail) {
        j.state = "failed";
        j.error =
          k.fail === "oom"
            ? { exception_type: "torch.OutOfMemoryError", exception_message: "Allocation on device 0 would exceed allowed memory.\nmore" }
            : { exception_type: "RuntimeError", exception_message: "shapes do not match\nmore" };
        k.fail = "";
        continue;
      }
      const f = j.flow,
        empty = Object.values<any>(f).find((n) => /^Empty.*LatentImage$/.test(n.class_type))?.inputs,
        src = Object.values<any>(f).find((n) => n.class_type === "LoadImage")?.inputs.image,
        given = src && disk.get(`input/${src}`),
        { w, h } = empty ? { w: empty.width, h: empty.height } : sizeOf(given!),
        name = Object.values<any>(f).find((n) => n.class_type === "SaveImage")!.inputs.filename_prefix,
        seed = f[paints].inputs.seed;
      disk.set(
        `output/${name}_00001_.png`,
        png(w, h, [seed % 200, given ? 180 : 60, 90], k.metadata ? { prompt: text(j), workflow: "{}" } : {}),
      );
      j.state = "completed";
      tell(j, "execution_success", {});
    }
    busy = false;
  }
  const json = (v: any, status = 200) => Response.json(v, { status }),
    srv = Bun.serve<{ id: string }>({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(req, s) {
        const u = new URL(req.url),
          at = u.pathname;
        if (req.headers.get("origin")) return new Response(null, { status: 403 });
        if (at === "/ws") return s.upgrade(req, { data: { id: u.searchParams.get("clientId") || "" } }) ? undefined : json({}, 400);
        if (at === "/upload/image") {
          const f = await req.formData(),
            i = f.get("image") as unknown as File,
            sub = String(f.get("subfolder") || "");
          asked.push({ path: at, body: { name: i.name, sub, type: f.get("type") } });
          disk.set(`input/${sub}/${i.name}`, Buffer.from(await i.arrayBuffer()));
          return json({ name: i.name, subfolder: sub, type: "input" });
        }
        const body = req.method === "POST" ? await req.json().catch(() => null) : undefined;
        if (at !== "/system_stats") asked.push({ path: at + u.search, body });
        if (at === "/system_stats")
          return json({
            system: { comfyui_version: "0.50.0", argv: ["main.py", "--output-directory", k.out, "--input-directory", k.in] },
            devices: [{ name: "cuda:0", vram_total: 12e9, vram_free: 2e9 }],
          });
        if (at === "/prompt") {
          if (k.lose) {
            const cut = k.lose;
            k.lose = null;
            asked.pop();
            cut();
            await Bun.sleep(400);
            return json({}, 500);
          }
          const id = body.prompt_id;
          if (!/^[0-9a-f-]{36}$/.test(id))
            return json({ error: { type: "invalid_prompt_id", message: "prompt_id must be a valid UUID" } }, 400);
          if (k.refuse) {
            const type = k.refuse === "file" ? "value_not_in_list" : "missing_node_type";
            k.refuse = "";
            return json(
              {
                error: { type: "prompt_outputs_failed_validation", message: "Prompt outputs failed validation" },
                node_errors: { 1: { errors: [{ type }] } },
              },
              400,
            );
          }
          const wants = Object.values<any>(body.prompt).find((n) => n.class_type === "LoadImage")?.inputs.image;
          if (wants && !disk.has(`input/${wants}`))
            return json({ error: { type: "x", message: "Invalid image file" }, node_errors: {} }, 400);
          jobs.set(id, { id, client: body.client_id, flow: body.prompt, state: "pending", at: Date.now() });
          work();
          return json({ prompt_id: id, number: 1, node_errors: {} });
        }
        const one = /^\/api\/jobs\/([^/]+)(\/cancel)?$/.exec(at);
        if (one) {
          const j = jobs.get(one[1]);
          if (one[2]) {
            const does = !!j && (j.state === "pending" || j.state === "in_progress");
            if (does) j.state = "cancelled";
            return json({ cancelled: does });
          }
          if (!j) return json({ error: "Job not found" }, 404);
          const name = Object.values<any>(j.flow)
            .find((n) => n.class_type === "SaveImage")!
            .inputs.filename_prefix.split("/");
          return json({
            ...{ id: j.id, status: j.state, execution_start_time: j.at, execution_end_time: j.end, execution_error: j.error },
            outputs:
              j.state === "completed" ? { 9: { images: [{ filename: `${name[1]}_00001_.png`, subfolder: name[0], type: "output" }] } } : {},
          });
        }
        if (at === "/history" && body?.delete) {
          for (const x of body.delete) jobs.delete(x);
          return new Response(null);
        }
        if (at === "/view") {
          const q = u.searchParams,
            b = disk.get(`${q.get("type")}/${q.get("subfolder")}/${q.get("filename")}`);
          return b ? new Response(new Uint8Array(b), { headers: { "content-type": "image/png" } }) : new Response(null, { status: 404 });
        }
        return new Response(null, { status: 404 });
      },
      websocket: {
        open: (w) => void socks.set(w.data.id, w),
        close: (w) => void (socks.get(w.data.id) === w && socks.delete(w.data.id)),
        message() {},
      },
    });
  return {
    ...{ port: srv.port!, jobs, disk, asked, knobs: k },
    /** Its memory is empty, as after a new start. What it has written lies on the disk. */ forget: () => jobs.clear(),
    /** The last workflow that came in. */ flow: () => asked.findLast((x) => x.path === "/prompt")?.body.prompt,
    stop: () => srv.stop(true),
  };
}
export type FakeComfy = ReturnType<typeof startComfy>;
