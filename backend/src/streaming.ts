// SSE 工具 + 增量 JSON 解析器(设计 4.1.9,参考 pi-ai partial parsing 思路自研)
// 用途:decide() 流式输出 AgentDecision 时,实时提取 next_question 等顶层字符串字段,
//       以 question_delta 事件推送,前端零 JSON 解析成本。

export type StreamEvent =
  | { type: 'delta'; path: string; value: string }
  | { type: 'reasoning'; text: string } // 思考过程增量(reasoning_content,open-webui 式折叠块展示)
  | { type: 'complete'; data: unknown };

export class JsonIncrementalParser {
  private buf = '';
  private emitted = new Set<string>(); // 已发过 delta 的字段(去重)
  private done = false;

  constructor(private paths: string[] = []) {}

  // 只处理顶层字符串字段;值必须是完整闭合的字符串才 emit。
  // 非注册字段 / 嵌套对象 / 数组跳过(complete 事件兜底)。
  feed(chunk: string): StreamEvent[] {
    if (this.done) return [];
    this.buf += chunk;
    const events: StreamEvent[] = [];
    let pos = 0;
    const n = this.buf.length;

    while (pos < n) {
      const qi = this.buf.indexOf('"', pos);
      if (qi === -1) break;

      // 读 key
      let j = qi + 1;
      let key = '';
      while (j < n) {
        const c = this.buf[j];
        if (c === '\\') {
          j += 2;
          continue;
        }
        if (c === '"') break;
        key += c;
        j++;
      }
      if (j >= n) break; // key 未闭合,等更多数据

      // 跳过空白找 ':'
      let k = j + 1;
      while (k < n && isSpace(this.buf[k]!)) k++;
      if (k >= n) break;
      if (this.buf[k] !== ':') {
        pos = j + 1;
        continue;
      }

      // 找值:仅处理字符串值
      let m = k + 1;
      while (m < n && isSpace(this.buf[m]!)) m++;
      if (m >= n) break;
      if (this.buf[m] !== '"') {
        pos = m + 1;
        continue;
      }

      // 读字符串值(处理转义)
      let value = '';
      let p = m + 1;
      let closed = false;
      while (p < n) {
        const c = this.buf[p]!;
        if (c === '\\') {
          const next = this.buf[p + 1];
          if (next === undefined) break; // 转义不完整,等更多数据
          value += next;
          p += 2;
          continue;
        }
        if (c === '"') {
          closed = true;
          p++;
          break;
        }
        value += c;
        p++;
      }
      if (!closed) break;

      if (this.paths.includes(key) && !this.emitted.has(key)) {
        this.emitted.add(key);
        events.push({ type: 'delta', path: key, value });
      }
      pos = p;
    }

    // 尝试完整解析
    if (!this.done) {
      try {
        const data = JSON.parse(this.buf) as unknown;
        this.done = true;
        events.push({ type: 'complete', data });
      } catch {
        /* 不完整,继续等 */
      }
    }
    return events;
  }
}

function isSpace(c: string): boolean {
  return c === ' ' || c === '\t' || c === '\n' || c === '\r';
}

// SSE 事件协议(设计 8 节,answer 接口)
export const SSE_EVENTS = {
  QUESTION_DELTA: 'question_delta',
  GUIDANCE: 'guidance',
  DECISION: 'decision',
  ERROR: 'error',
  PROGRESS: 'progress', // 诊断/复盘 pipeline 阶段进度
  DONE: 'done',
} as const;

// 简单 token 估算(中文 ~1 token/字,混合文本按 1.8 字符/token),用于 context 预算截断
export function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.ceil(text.length / 1.8);
}
