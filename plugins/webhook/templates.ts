// Vendor message formats: links are listed in protocol.md so the fields can be checked against their owning APIs.
// Sentence punctuation after a bare address belongs to the sentence, not the address: "see https://example.com/a."
// links to /a and keeps the full stop outside. A closing bracket only leaves when it is unbalanced inside the
// address, so a URL that really ends in balanced parentheses stays whole.
function splitTrailing(url: string): [string, string] {
  let end = url.length;
  while (end > 0) {
    const last = url[end - 1];
    if (".,;:!?'\"".includes(last)) {
      end--;
      continue;
    }
    const opener = { ")": "(", "]": "[", "}": "{" }[last];
    if (!opener) break;
    const inside = url.slice(0, end);
    if (inside.split(opener).length >= inside.split(last).length) break;
    end--;
  }
  return [url.slice(0, end), url.slice(end)];
}

function wecomMarkdown(text: string) {
  return text.replace(/https?:\/\/[^\s；，。]+/g, (url, offset, source) => {
    if (source.slice(Math.max(0, offset - 2), offset) === "](") return url;
    const [address, trailing] = splitTrailing(url);
    return `[打开链接](${address})${trailing}`;
  });
}

export function payload(platform: string, text: string): object {
  if (platform === "discord" && [...text].length > 2000) throw new Error("Discord 消息超过 2000 个字，请缩短卡片");
  const markdown = platform === "wecom" ? wecomMarkdown(text) : "";
  if (platform === "wecom" && Buffer.byteLength(markdown) > 2048) throw new Error("企微消息超过 2048 字节，请缩短卡片");
  switch (platform) {
    case "dingtalk":
      return { msgtype: "text", text: { content: text }, at: { isAtAll: false } };
    case "wecom":
      return { msgtype: "markdown", markdown: { content: markdown } };
    case "slack":
      return { text, mrkdwn: false, unfurl_links: false, unfurl_media: false };
    case "discord":
      return { content: text, allowed_mentions: { parse: [] } };
    default:
      throw new Error(`没有这个 Webhook 模板：${platform}`);
  }
}

export async function accepted(platform: string, response: Response) {
  if (!response.ok) throw new Error(`返回 ${response.status}`);
  if (platform === "dingtalk" || platform === "wecom") {
    const result = await response.json();
    if (result.errcode !== 0) throw new Error(`发送失败：${result.errmsg ?? result.errcode}`);
  } else if (platform === "slack" && (await response.text()).trim() !== "ok") throw new Error("Slack 没有确认收到消息");
}
