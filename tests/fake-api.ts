// A pretend Anthropic API on this Mac for the real Claude Code: no login, no network, no quota. What "the model" does stands in the message
// itself, a line for each step: "CALL <tool> <arguments as JSON>". After the last one it says what the last tool has answered. A message without
// such lines is answered with "Read: <its first line>", without the line in which Baton says from whom it comes.
export interface Seen {
  model: string;
  /** Every text of the conversation that was sent along, without what Claude Code itself adds. */ texts: string[];
  tools: string[];
}
const own = (s: string) => s.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, "").trim();
const blocks = (m: any): any[] => (typeof m.content === "string" ? [{ type: "text", text: m.content }] : m.content);
const textOf = (m: any) =>
  blocks(m)
    .filter((b) => b.type === "text")
    .map((b) => own(b.text))
    .filter(Boolean)
    .join("\n");
const result = (m: any) =>
  blocks(m)
    .filter((b) => b.type === "tool_result")
    .map((b) => (typeof b.content === "string" ? b.content : (b.content || []).map((x: any) => x.text || "").join("\n")))
    .join("\n");
/** The answer in the pieces in which it would come. */
function stream(model: string, piece: any, size: number): Response {
  const call = piece.type === "tool_use",
    ev = [
      {
        type: "message_start",
        message: {
          id: `msg_${crypto.randomUUID().slice(0, 12)}`,
          type: "message",
          role: "assistant",
          model,
          content: [],
          stop_reason: null,
          stop_sequence: null,
          usage: { input_tokens: 5, cache_creation_input_tokens: 0, cache_read_input_tokens: size, output_tokens: 20 },
        },
      },
      { type: "content_block_start", index: 0, content_block: call ? { ...piece, input: {} } : { type: "text", text: "" } },
      {
        type: "content_block_delta",
        index: 0,
        delta: call ? { type: "input_json_delta", partial_json: JSON.stringify(piece.input) } : { type: "text_delta", text: piece.text },
      },
      { type: "content_block_stop", index: 0 },
      {
        type: "message_delta",
        delta: { stop_reason: call ? "tool_use" : "end_turn", stop_sequence: null },
        usage: { output_tokens: 20 },
      },
      { type: "message_stop" },
    ];
  return new Response(ev.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(""), {
    headers: { "content-type": "text/event-stream", "request-id": `req_${crypto.randomUUID().slice(0, 8)}` },
  });
}
export function startApi() {
  const seen: Seen[] = [];
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    idleTimeout: 60,
    async fetch(q) {
      const path = new URL(q.url).pathname;
      if (q.method !== "POST" || !path.startsWith("/v1/messages")) return Response.json({}, { status: 404 });
      const b: any = await q.json();
      if (path.endsWith("count_tokens")) return Response.json({ input_tokens: 1000 });
      const say = (text: string) => stream(b.model, { type: "text", text }, JSON.stringify(b.messages).length >> 2);
      if (/Respond with TEXT ONLY/.test(textOf(b.messages.at(-1))))
        return say("<analysis>x</analysis><summary>SUMMARY: the grid is open.</summary>");
      if (!b.tools?.length) return say("ok"); // a title, or a look at the quota
      seen.push({ model: b.model, texts: b.messages.map(textOf).filter(Boolean), tools: b.tools.map((t: any) => t.name) });
      // The last message with words of its own; everything after it are the steps that it has led to.
      const at = b.messages.findLastIndex((m: any) => m.role === "user" && textOf(m) && !result(m)),
        ask = textOf(b.messages[at] || { content: "" }),
        calls = [...ask.matchAll(/^CALL (\S+) (\{.*\})$/gm)],
        done = b.messages.slice(at + 1).filter((m: any) => m.role === "assistant" && blocks(m).some((x) => x.type === "tool_use")).length,
        next = calls[done];
      if (next)
        return stream(
          b.model,
          { type: "tool_use", id: `toolu_${crypto.randomUUID().slice(0, 12)}`, name: next[1], input: JSON.parse(next[2]) },
          5000,
        );
      const last = b.messages.findLast((m: any) => result(m));
      return say(
        calls.length
          ? `Done: ${last ? result(last).slice(0, 6000) : ""}`
          : `Read: ${ask.split("\n").find((l) => l && !l.startsWith("[Baton:"))}`,
      );
    },
  });
  return { url: `http://127.0.0.1:${server.port}`, seen, stop: () => server.stop(true) };
}
