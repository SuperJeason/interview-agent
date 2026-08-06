// SSE 工具 + 增量 JSON 解析器(设计 4.1.9,参考 pi-ai partial parsing 思路自研)
// 用途:decide() 流式输出 AgentDecision 时,实时提取 next_question 等顶层字符串字段,
//       以 question_delta 事件推送,前端零 JSON 解析成本。
// 多工具形态(streamTools):每个工具调用按 index 独立缓冲/解析,事件带 tool 名。

export type StreamEvent =
  | { type: 'delta'; tool?: string; path: string; value: string } // 单工具模式 tool 缺省
  | { type: 'reasoning'; text: string } // 思考过程增量(reasoning_content,open-webui 式折叠块展示)
  | { type: 'complete'; tool?: string; data: unknown; provider?: string; model?: string };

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

// 多工具流式解析器(streamTools 用):同一响应里可能有多个工具调用(SSE 按 index 区分),
// 每个 index 一个独立 JsonIncrementalParser。工具名在首个分片到达(OpenAI tool_calls[].function.name
// / Anthropic content_block_start),参数分片在名称之后到达——名称未知前先暂存 pending。
// deltaPaths 按工具名注册(只对顶层字符串字段产生 delta);complete 事件携带工具名供调用方路由。
export class MultiToolStreamParser {
  private calls = new Map<number, { tool?: string; parser: JsonIncrementalParser | null; pending: string }>();
  private done = new Set<number>();

  constructor(private pathsByTool: Record<string, string[]> = {}) {}

  feed(index: number, name: string | undefined, fragment: string): StreamEvent[] {
    if (this.done.has(index)) return [];
    let call = this.calls.get(index);
    if (!call) {
      call = { parser: null, pending: '' };
      this.calls.set(index, call);
    }
    if (name) call.tool = name;
    if (fragment) call.pending += fragment;
    // 工具名未知或还没有参数分片:继续等(名称到齐后才能注册 deltaPaths 并开始解析)
    if (!call.tool || !call.pending) return [];
    if (!call.parser) call.parser = new JsonIncrementalParser(this.pathsByTool[call.tool] ?? []);
    const chunk = call.pending;
    call.pending = '';
    const out: StreamEvent[] = [];
    for (const ev of call.parser.feed(chunk)) {
      if (ev.type === 'complete') {
        this.done.add(index);
        out.push({ type: 'complete', tool: call.tool, data: ev.data });
      } else if (ev.type === 'delta') {
        out.push({ type: 'delta', tool: call.tool, path: ev.path, value: ev.value });
      }
    }
    return out;
  }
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
