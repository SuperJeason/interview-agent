// LLMService 主类(策略模式:上下文层——持有策略,按 provider.api 选择适配器,按 trace.action 选择模型策略)
import { z } from 'zod';
import { zodToJsonSchema } from 'zod-to-json-schema';
import { JsonIncrementalParser, MultiToolStreamParser, type StreamEvent } from '../../streaming.js';
import type { AppConfig } from '../../config.js';
import { ADAPTERS } from './adapters/index.js';
import { DEFAULT_MODEL_POLICY, parseModelPolicy, parseProvidersJson } from './policy.js';
import type { LLMServiceDeps } from './policy.js';
import type {
  ActionModelPolicy,
  AdapterToolDef,
  CallRecord,
  CallTrace,
  ChatMessage,
  JsonCallOptions,
  JsonResult,
  LLMGateway,
  ProviderConfig,
  StreamJsonOptions,
  StreamToolsOptions,
  ToolContract,
} from './types.js';
import { LLMError, LLMTimeoutError } from './types.js';

export class LLMService implements LLMGateway {
  private providers: ProviderConfig[];
  private fetchImpl: typeof fetch;
  private onCall?: (record: CallRecord) => void;
  private modelPolicy: Record<string, ActionModelPolicy>;

  constructor(deps: LLMServiceDeps) {
    if (deps.providers.length === 0) {
      throw new LLMError('未配置任何 LLM provider(请在 .env 设置 DEEPSEEK_API_KEY / QWEN_API_KEY / OPENAI_API_KEY 或 PROVIDERS_JSON)', undefined, false);
    }
    this.providers = deps.providers;
    this.fetchImpl = deps.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.onCall = deps.onCall;
    this.modelPolicy = deps.modelPolicy ?? {};
  }

  static fromConfig(cfg: AppConfig, redis?: { hincrby: (k: string, f: string, by?: number) => Promise<void> }): LLMService {
    const providers: ProviderConfig[] = [];
    // DEFAULT_MODEL 全局覆盖;未设置则用各 provider 默认模型
    const modelFor = (fallback: string): string => cfg.DEFAULT_MODEL || fallback;
    // 新:PROVIDERS_JSON 显式注册(优先,可完全自定义端点/key/默认模型/协议)
    for (const p of parseProvidersJson(cfg.PROVIDERS_JSON)) {
      providers.push({ id: p.id, api: p.api, apiKey: p.apiKey, baseUrl: p.baseUrl, defaultModel: modelFor(p.defaultModel) });
    }
    // 兼容:传统 provider env(未用 PROVIDERS_JSON 时的配置方式,固定 openai 协议)
    if (cfg.DEEPSEEK_API_KEY) {
      providers.push({ id: 'deepseek', api: 'openai', apiKey: cfg.DEEPSEEK_API_KEY, baseUrl: cfg.DEEPSEEK_BASE_URL, defaultModel: modelFor('deepseek-chat') });
    }
    if (cfg.QWEN_API_KEY) {
      providers.push({ id: 'qwen', api: 'openai', apiKey: cfg.QWEN_API_KEY, baseUrl: cfg.QWEN_BASE_URL, defaultModel: modelFor('qwen-plus') });
    }
    if (cfg.OPENAI_API_KEY) {
      providers.push({ id: 'openai', api: 'openai', apiKey: cfg.OPENAI_API_KEY, baseUrl: cfg.OPENAI_BASE_URL, defaultModel: modelFor('gpt-4o-mini') });
    }
    const onCall = (r: CallRecord) => {
      // 结构化日志(4.9):stdout JSON,错误带 traceId(路由层生成)
      const entry: Record<string, unknown> = {
        ts: new Date().toISOString(),
        level: r.ok ? 'info' : 'error',
        event: 'llm_call',
        provider: r.provider,
        model: r.model,
        kind: r.kind,
        ok: r.ok,
        latencyMs: r.latencyMs,
        tokensIn: r.tokensIn,
        tokensOut: r.tokensOut,
        ctx: r.trace ?? {},
      };
      if (r.error) entry.error = r.error.slice(0, 500);
      if (r.ok) console.log(JSON.stringify(entry));
      else console.error(JSON.stringify(entry));
      // 用量计数(4.9):usage:{userId}:{YYYY-MM},失败静默
      if (r.trace?.userId && redis) {
        const key = `usage:${r.trace.userId}:${new Date().toISOString().slice(0, 7)}`;
        redis.hincrby(key, 'calls', 1).catch(() => {});
        if (r.tokensIn > 0) redis.hincrby(key, 'tokens_in', r.tokensIn).catch(() => {});
        if (r.tokensOut > 0) redis.hincrby(key, 'tokens_out', r.tokensOut).catch(() => {});
        redis.hincrby(key, `provider:${r.provider}`, 1).catch(() => {});
      }
    };
    return new LLMService({ providers, onCall, modelPolicy: { ...DEFAULT_MODEL_POLICY, ...parseModelPolicy(cfg.MODEL_POLICY_JSON) } });
  }

  get providerCount(): number {
    return this.providers.length;
  }

  // ============ 非流式 JSON 调用(原生 tool calling;校验失败带错误重试 1 次 + 网络重试退避 + provider 容灾) ============

  async jsonCall<S extends z.ZodType>(opts: JsonCallOptions<S>): Promise<JsonResult<z.infer<S>>> {
    const started = Date.now();
    let lastError: Error | null = null;
    let zodError: string | null = null;

    for (const provider of this.providers) {
      const model = this.resolveModel(opts, provider);
      // 每次 provider:zod 失败可重试 1 次;网络类失败重试最多 3 次(退避)
      for (let attempt = 0; attempt < 3; attempt++) {
        const t0 = Date.now();
        try {
          const body = this.buildBody(provider, model, opts, zodError);
          const raw = await this.requestJson(provider, body, opts.signal);
          const parsed = opts.schema.safeParse(raw);
          if (parsed.success) {
            const usage = extractUsage(raw);
            this.emit({ provider: provider.id, model, kind: 'json', ok: true, latencyMs: Date.now() - t0, tokensIn: usage.in, tokensOut: usage.out, trace: opts.trace });
            return { data: parsed.data, provider: provider.id, model };
          }
          zodError = `schema 校验失败: ${formatZodError(parsed.error)}`;
          this.emit({ provider: provider.id, model, kind: 'json', ok: false, latencyMs: Date.now() - t0, tokensIn: 0, tokensOut: 0, error: zodError, trace: opts.trace });
          continue; // 带错误信息同 provider 重试
        } catch (e) {
          const err = e instanceof Error ? e : new Error(String(e));
          lastError = err;
          this.emit({ provider: provider.id, model, kind: 'json', ok: false, latencyMs: Date.now() - t0, tokensIn: 0, tokensOut: 0, error: err.message, trace: opts.trace });
          if (err instanceof LLMTimeoutError) break; // 超时直接换 provider
          if (attempt < 2) await sleep(backoffMs(attempt));
        }
      }
    }
    const detail = zodError ? `${zodError} | ${lastError?.message ?? ''}` : (lastError?.message ?? '未知错误');
    throw new LLMError(`所有 provider 均失败: ${detail}`, undefined, false);
  }

  // ============ 流式 JSON(原生 tool calling:工具参数增量解析 + 校验失败带错误重试) ============
  // tool_choice 用 auto(思考模式上游不支持强制 tool_choice,见日志 fix);
  // 正确性靠系统提示强约束 + 校验失败带错误回灌重试兜底。

  async *streamJson<S extends z.ZodType>(opts: StreamJsonOptions<S>): AsyncGenerator<StreamEvent> {
    const started = Date.now();
    let zodError: string | null = null;
    let lastError: Error | null = null;

    for (const provider of this.providers) {
      const model = this.resolveModel(opts, provider);
      for (let attempt = 0; attempt < 3; attempt++) {
        const t0 = Date.now();
        const parser = new JsonIncrementalParser(opts.deltaPaths ?? []);
        try {
          const body = this.buildBody(provider, model, opts, zodError);
          const res = await this.requestStream(provider, body, opts.signal);
          const decoder = new TextDecoder();
          const adapter = ADAPTERS[provider.api];
          // SSE 流:行缓冲(网络 chunk 可能拆行)→ delta.content 增量 → 增量 JSON 解析器
          const lines = new SseLineBuffer();
          // 返回事件列表;complete 事件在此做 schema 校验 + 计量(失败抛错走重试)
          const handleLine = (line: string): StreamEvent[] => {
            const delta = adapter.parseStreamLine(line);
            if (delta === undefined) return [];
            const events: StreamEvent[] = [];
            // 思考过程增量(reasoning_content)独立透传,不参与 JSON 解析
            if (delta.reasoning) events.push({ type: 'reasoning', text: delta.reasoning });
            // 工具参数增量(arguments JSON 文本片段)喂增量解析器;单工具模式忽略 index
            for (const td of delta.toolDeltas ?? []) {
              for (const ev of parser.feed(td.args ?? '')) {
                if (ev.type === 'complete') {
                  const parsed = opts.schema.safeParse(ev.data);
                  if (!parsed.success) {
                    zodError = `schema 校验失败: ${formatZodError(parsed.error)}`;
                    throw new LLMError(zodError, provider.id);
                  }
                  this.emit({ provider: provider.id, model, kind: 'stream', ok: true, latencyMs: Date.now() - t0, tokensIn: 0, tokensOut: 0, trace: opts.trace });
                  events.push({ ...ev, provider: provider.id, model });
                } else {
                  events.push(ev);
                }
              }
            }
            return events;
          };
          for await (const chunk of res) {
            for (const line of lines.feed(decoder.decode(chunk, { stream: true }))) {
              for (const ev of handleLine(line)) {
                yield ev;
                if (ev.type === 'complete') return;
              }
            }
          }
          for (const line of lines.flush()) {
            for (const ev of handleLine(line)) {
              yield ev;
              if (ev.type === 'complete') return;
            }
          }
          throw new LLMError('流式响应未产生完整 JSON', provider.id);
        } catch (e) {
          const err = e instanceof Error ? e : new Error(String(e));
          lastError = err;
          this.emit({ provider: provider.id, model, kind: 'stream', ok: false, latencyMs: Date.now() - t0, tokensIn: 0, tokensOut: 0, error: err.message, trace: opts.trace });
          if (err instanceof LLMTimeoutError || (opts.signal?.aborted)) throw err;
          if (attempt < 2) await sleep(backoffMs(attempt));
          // 换 provider 或重试:丢弃已收到的 delta(4.1.8 前端已处理)
        }
      }
    }
    throw new LLMError(`所有 provider 流式调用均失败: ${zodError ?? lastError?.message ?? '未知错误'}`, undefined, false);
  }

  // ============ 多工具流式(agent 形态:模型自选工具,参数增量解析 + 分工具校验重试) ============

  async *streamTools(opts: StreamToolsOptions): AsyncGenerator<StreamEvent> {
    const started = Date.now();
    let zodError: string | null = null;
    let lastError: Error | null = null;
    const schemaByTool = new Map(opts.tools.map((t) => [t.name, t.schema] as const));
    const pathsByTool: Record<string, string[]> = {};
    for (const t of opts.tools) if (t.deltaPaths?.length) pathsByTool[t.name] = t.deltaPaths;

    for (const provider of this.providers) {
      const model = this.resolveModel(opts, provider);
      for (let attempt = 0; attempt < 3; attempt++) {
        const t0 = Date.now();
        const parser = new MultiToolStreamParser(pathsByTool);
        try {
          const body = this.buildToolsBody(provider, model, opts, zodError);
          const res = await this.requestStream(provider, body, opts.signal);
          const decoder = new TextDecoder();
          const adapter = ADAPTERS[provider.api];
          const lines = new SseLineBuffer();
          // 每个工具调用独立增量解析;complete 时按工具名取 schema 校验(失败抛错走重试)
          const handleLine = (line: string): StreamEvent[] => {
            const delta = adapter.parseStreamLine(line);
            if (delta === undefined) return [];
            const events: StreamEvent[] = [];
            if (delta.reasoning) events.push({ type: 'reasoning', text: delta.reasoning });
            for (const td of delta.toolDeltas ?? []) {
              for (const ev of parser.feed(td.index, td.name, td.args ?? '')) {
                if (ev.type === 'complete') {
                  const schema = schemaByTool.get(ev.tool ?? '');
                  if (!schema) {
                    zodError = `未知工具调用: ${ev.tool ?? '?'}`;
                    throw new LLMError(zodError, provider.id);
                  }
                  const parsed = schema.safeParse(ev.data);
                  if (!parsed.success) {
                    zodError = `工具 ${ev.tool} 参数校验失败: ${formatZodError(parsed.error)}`;
                    throw new LLMError(zodError, provider.id);
                  }
                  this.emit({ provider: provider.id, model, kind: 'stream', ok: true, latencyMs: Date.now() - t0, tokensIn: 0, tokensOut: 0, trace: opts.trace });
                  events.push({ type: 'complete', tool: ev.tool, data: parsed.data, provider: provider.id, model });
                } else {
                  events.push(ev);
                }
              }
            }
            return events;
          };
          for await (const chunk of res) {
            for (const line of lines.feed(decoder.decode(chunk, { stream: true }))) {
              for (const ev of handleLine(line)) {
                yield ev;
                if (ev.type === 'complete') return;
              }
            }
          }
          for (const line of lines.flush()) {
            for (const ev of handleLine(line)) {
              yield ev;
              if (ev.type === 'complete') return;
            }
          }
          throw new LLMError('流式响应未产生工具调用', provider.id);
        } catch (e) {
          const err = e instanceof Error ? e : new Error(String(e));
          lastError = err;
          this.emit({ provider: provider.id, model, kind: 'stream', ok: false, latencyMs: Date.now() - t0, tokensIn: 0, tokensOut: 0, error: err.message, trace: opts.trace });
          if (err instanceof LLMTimeoutError || opts.signal?.aborted) throw err;
          if (attempt < 2) await sleep(backoffMs(attempt));
        }
      }
    }
    throw new LLMError(`所有 provider 流式调用均失败: ${zodError ?? lastError?.message ?? '未知错误'}`, undefined, false);
  }

  // ============ streamJson 便捷封装:收集 complete 返回最终数据(增量可选转发) ============

  async streamJsonOnce<S extends z.ZodType>(
    opts: StreamJsonOptions<S>,
    onDelta?: (tool: string | undefined, path: string, value: string) => void,
  ): Promise<JsonResult<z.infer<S>>> {
    let result: JsonResult<z.infer<S>> | null = null;
    for await (const ev of this.streamJson(opts)) {
      if (ev.type === 'delta') onDelta?.(ev.tool, ev.path, ev.value);
      else if (ev.type === 'complete') result = { data: ev.data as z.infer<S>, provider: ev.provider ?? '', model: ev.model ?? '' };
    }
    if (!result) throw new LLMError('流式响应未产生完整结果', undefined, false);
    return result;
  }

  // ============ 纯文本流式 ============

  async *streamText(
    opts: Omit<JsonCallOptions<z.ZodType>, 'schema'> & { system: string },
    onReasoning?: (text: string) => void, // 思考过程增量回调(reasoning_content),不改变 yield 语义
  ): AsyncGenerator<string> {
    const started = Date.now();
    for (const provider of this.providers) {
      const model = this.resolveModel(opts, provider);
      for (let attempt = 0; attempt < 3; attempt++) {
        const t0 = Date.now();
        try {
          const body = this.buildBody(provider, model, opts);
          const res = await this.requestStream(provider, body, opts.signal);
          const decoder = new TextDecoder();
          const adapter = ADAPTERS[provider.api];
          const lines = new SseLineBuffer();
          const handleLine = (line: string): string | undefined => {
            const delta = adapter.parseStreamLine(line);
            if (delta === undefined) return undefined;
            if (delta.reasoning) onReasoning?.(delta.reasoning);
            return delta.content ?? undefined;
          };
          for await (const chunk of res) {
            for (const line of lines.feed(decoder.decode(chunk, { stream: true }))) {
              const delta = handleLine(line);
              if (delta !== undefined) yield delta;
            }
          }
          for (const line of lines.flush()) {
            const delta = handleLine(line);
            if (delta !== undefined) yield delta;
          }
          this.emit({ provider: provider.id, model, kind: 'stream', ok: true, latencyMs: Date.now() - t0, tokensIn: 0, tokensOut: 0, trace: opts.trace });
          return;
        } catch (e) {
          const err = e instanceof Error ? e : new Error(String(e));
          this.emit({ provider: provider.id, model, kind: 'stream', ok: false, latencyMs: Date.now() - t0, tokensIn: 0, tokensOut: 0, error: err.message, trace: opts.trace });
          if (err instanceof LLMTimeoutError || opts.signal?.aborted) throw err;
          if (attempt < 2) await sleep(backoffMs(attempt));
        }
      }
    }
    throw new LLMError('所有 provider 文本流式调用均失败', undefined, false);
  }

  // 动作级模型策略:调用点显式 model > 策略表[trace.action].model > provider 默认(DEFAULT_MODEL 已在 fromConfig 包入)
  private resolveModel(opts: { model?: string; trace?: CallTrace }, provider: ProviderConfig): string {
    if (opts.model) return opts.model;
    const policy = this.policyFor(opts.trace?.action);
    if (policy?.model) return policy.model;
    return provider.defaultModel;
  }

  // 温度/最大输出:调用点显式 > 策略表 > 网关默认
  private resolveSampling(opts: { temperature?: number; maxTokens?: number; trace?: CallTrace }): { temperature: number; maxTokens?: number } {
    const policy = this.policyFor(opts.trace?.action);
    return {
      temperature: opts.temperature ?? policy?.temperature ?? 0.2,
      maxTokens: opts.maxTokens ?? policy?.maxTokens,
    };
  }

  private policyFor(action?: string): ActionModelPolicy | undefined {
    return action ? this.modelPolicy[action] : undefined;
  }

  // ============ 内部 ============

  private buildBody<S extends z.ZodType>(
    provider: ProviderConfig,
    model: string,
    opts: Omit<JsonCallOptions<S>, 'schema'> & { schema?: z.ZodType },
    zodError: string | null = null,
  ): Record<string, unknown> {
    const tools = opts.schema
      ? [this.toAdapterTool(opts.toolName ?? opts.trace?.action ?? 'emit_json', '输出调用方要求的结构化结果。必须通过本工具调用返回,参数必须完整且严格符合参数契约(不要输出任何其他内容,不要用 markdown 包裹)。', opts.schema)]
      : undefined;
    return this.buildRawBody(provider, model, opts, tools, tools ? 'auto' : undefined, zodError);
  }

  private buildToolsBody(provider: ProviderConfig, model: string, opts: StreamToolsOptions, zodError: string | null): Record<string, unknown> {
    const tools = opts.tools.map((t) => this.toAdapterTool(t.name, t.description, t.schema));
    return this.buildRawBody(provider, model, opts, tools, 'auto', zodError);
  }

  // zod schema → 标准 JSON Schema(draft-07,全内联无 $ref——Anthropic input_schema 不接受 $ref)
  // 工具参数契约顶层必须是 object(provider 要求);数组等非 object 契约直接抛错,避免 400 潜伏
  private toAdapterTool<S extends z.ZodType>(name: string, description: string, schema: S): AdapterToolDef {
    const parameters = zodToJsonSchema(schema, { target: 'jsonSchema7', $refStrategy: 'none' });
    const type = (parameters as { type?: string }).type;
    if (type !== 'object') {
      throw new LLMError(
        `工具 ${name} 的参数契约顶层必须是 object(zod object schema),当前是 "${type ?? 'undefined'}"——请用 z.object 包一层`,
        undefined,
        false,
      );
    }
    return { name, description, parameters };
  }

  // 协议无关层:拼 system(zod 回灌错误)与 messages;工具契约与 tool_choice 交给适配器
  private buildRawBody(
    provider: ProviderConfig,
    model: string,
    opts: { system: string; messages?: ChatMessage[]; user?: string; temperature?: number; maxTokens?: number },
    tools: AdapterToolDef[] | undefined,
    toolChoice: string | 'auto' | undefined,
    zodError: string | null,
  ): Record<string, unknown> {
    let system = opts.system;
    if (zodError) {
      system += `\n\n注意:你上一次的输出未通过校验——${zodError}\n请修正后重新输出。`;
    }
    const messages: ChatMessage[] = [...(opts.messages ?? []).filter((m) => m.role !== 'system')];
    if (opts.user) messages.push({ role: 'user', content: opts.user });
    const sampling = this.resolveSampling(opts);
    const adapter = ADAPTERS[provider.api];
    // tool_choice 一律 auto(思考模式上游不支持强制 tool_choice——强制会 HTTP 400);
    // 正确性由系统提示强约束 + 校验失败回灌重试兜底。
    return adapter.buildBody(provider, model, { system, messages, sampling, tools, toolChoice }, false);
  }

  private async requestJson(provider: ProviderConfig, body: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> {
    const adapter = ADAPTERS[provider.api];
    const res = await this.fetchImpl(adapter.url(provider), {
      method: 'POST',
      headers: adapter.headers(provider),
      body: JSON.stringify({ ...body, stream: false }),
      signal: this.combineSignal(signal, 60_000),
    });
    if (!res.ok) {
      const text = (await res.text()).slice(0, 300);
      throw new LLMError(`provider ${provider.id} HTTP ${res.status}: ${text}`, provider.id);
    }
    const data = (await res.json()) as Record<string, unknown>;
    // 结构化结果来自强制工具调用:取工具参数(JSON 文本),解析为对象
    const toolCall = adapter.extractToolCall(data);
    if (!toolCall) {
      throw new LLMError(`provider ${provider.id} 响应缺少工具调用`, provider.id);
    }
    try {
      return JSON.parse(toolCall.arguments) as unknown;
    } catch {
      throw new LLMError(`provider ${provider.id} 工具参数不是合法 JSON`, provider.id);
    }
  }

  private async requestStream(provider: ProviderConfig, body: Record<string, unknown>, signal?: AbortSignal): Promise<ReadableStream<Uint8Array>> {
    const adapter = ADAPTERS[provider.api];
    let res: Response;
    try {
      res = await this.fetchImpl(adapter.url(provider), {
        method: 'POST',
        headers: adapter.headers(provider),
        body: JSON.stringify({ ...body, stream: true }),
        signal: this.combineSignal(signal, 120_000),
      });
    } catch (e) {
      const err = e instanceof Error ? e : new Error(String(e));
      if (err.name === 'TimeoutError' || err.name === 'AbortError') throw new LLMTimeoutError(provider.id);
      throw new LLMError(`provider ${provider.id} 网络错误: ${err.message}`, provider.id);
    }
    if (!res.ok || !res.body) {
      const text = (await res.text().catch(() => '')).slice(0, 300);
      throw new LLMError(`provider ${provider.id} HTTP ${res.status}: ${text}`, provider.id);
    }
    return res.body;
  }

  // 调用方 signal 优先;无 signal 时用内部超时
  private combineSignal(signal: AbortSignal | undefined, timeoutMs: number): AbortSignal {
    if (signal) return signal;
    return AbortSignal.timeout(timeoutMs);
  }

  private emit(record: CallRecord): void {
    try {
      this.onCall?.(record);
    } catch {
      /* 钩子失败不影响主流程 */
    }
  }
}

// ============ 工具函数 ============

function backoffMs(attempt: number): number {
  return Math.min(100 * 2 ** attempt, 2000);
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function formatZodError(err: z.ZodError): string {
  return err.issues
    .slice(0, 5)
    .map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`)
    .join('; ');
}

function extractUsage(raw: unknown): { in: number; out: number } {
  const u = (raw as any)?.usage;
  return { in: u?.prompt_tokens ?? 0, out: u?.completion_tokens ?? 0 };
}

// OpenAI 兼容 SSE 解析:行缓冲(网络 chunk 可能把一行拆成多段,必须按完整行解析)
class SseLineBuffer {
  private buf = '';

  // 返回本次 feed 产出的完整行(不含 \n)
  feed(text: string): string[] {
    this.buf += text;
    const out: string[] = [];
    let idx: number;
    while ((idx = this.buf.indexOf('\n')) >= 0) {
      out.push(this.buf.slice(0, idx));
      this.buf = this.buf.slice(idx + 1);
    }
    return out;
  }

  // 流结束:把残留(无结尾换行的最后一行)取出
  flush(): string[] {
    const rest = this.buf;
    this.buf = '';
    return rest.trim() ? [rest] : [];
  }
}

