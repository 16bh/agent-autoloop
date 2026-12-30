// One isolated exec is the correlation boundary. A queue item id cannot prove which turn ran or with what access.
import codex from "../codex/agent.ts";
import type { Adapter } from "../../worker/agents.ts";

const threadId = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;

export default {
  ...codex,
  strictResume: true,
  command(turn) {
    // The CLI also accepts names and switches. Only ever resume by the original id.
    if (turn.resume !== null && !threadId.test(turn.resume)) throw new Error("原会话编号无效");
    return codex.command(turn);
  },
  read(stdout, code, stderr) {
    const seen = codex.read(stdout, code, stderr);
    if (code === null) return seen;
    if (
      !seen.started &&
      !seen.finished &&
      /thread\/resume failed: thread \S+ already has an active writer/.test(stderr)
    )
      return { error: "原会话被占用，请先让占用它的客户端释放写入锁" };
    // Never combine one turn's answer with another's completion, including output from a wrapper.
    const boundaries = [];
    for (const line of stdout.split("\n")) {
      if (/^\[\d+ bytes omitted\]$/.test(line)) return { error: "输出被截断，无法确认执行轮次" };
      try {
        const event = JSON.parse(line);
        const type = event?.type;
        if (type === "item.completed" && event.item?.type === "agent_message" && boundaries.length !== 2)
          return { error: "无法确认消息属于本轮" };
        if (["thread.started", "turn.started", "turn.completed", "turn.failed"].includes(type)) boundaries.push(type);
      } catch {
        // Login shell output.
      }
    }
    if (
      !seen.session ||
      !threadId.test(seen.session) ||
      boundaries.join() !== "thread.started,turn.started,turn.completed"
    )
      return { error: "无法确认原会话及本轮结果" };
    if (seen.error) return { error: "原会话没有留下可确认的结果" };
    return seen;
  },
} satisfies Adapter;
