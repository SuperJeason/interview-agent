// LLM 网关(设计 5 节 / 8 节):所有 LLM 调用唯一入口。
// 自研 OpenAI 兼容薄网关(DeepSeek/Qwen/OpenAI 均兼容),内置:
//   - JSON mode + zod 校验(校验失败带错误重试)
//   - 网络失败重试(指数退避)+ 多 provider 容灾
//   - 流式 + 增量 JSON 解析(streamJson)/ 纯文本流(streamText)
//   - abort 贯穿(调用方 AbortSignal)
//   - 结构化日志 + Redis 用量计数(4.9)
import { z } from 'zod';
import { zodToJsonSchema } from 'zod-to-json-schema';
import { JsonIncrementalParser, type StreamEvent } from '../streaming.js';
import type { AppConfig } from '../config.js';

// ============ 错误与类型 ============

export class LLMError extends Error {
  constructor(
    message: string,
    public readonly provider?: string,
    public readonly retriable = true,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'LLMError';
  }
}

export class LLMTimeoutError extends LLMError {
  constructor(provider?: string) {
    super(`provider ${provider ?? '?'} 请求超时`, provider);
    this.name = 'LLMTimeoutError';
  }
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface CallTrace {
  userId?: string;
  interviewId?: string;
  resumeId?: string;
  action?: string; // interview_step / resume_review / debrief / ...
  section?: string; // 逐节诊断的节标记
}

export interface JsonCallOptions<S extends z.ZodType> {
  system: string;
  user?: string;
  messages?: ChatMessage[]; // 与 user 二选一;user 会追加在最后
  schema: S;
  model?: string;
  temperature?: number;
  maxTokens?: number;
  trace?: CallTrace;
  signal?: AbortSignal;
}

export interface StreamJsonOptions<S extends z.ZodType> extends JsonCallOptions<S> {
  deltaPaths?: string[]; // 需要增量推送的顶层字符串字段
}

export interface JsonResult<T> {
  data: T;
  provider: string;
  model: string;
}

export interface CallRecord {
  provider: string;
  model: string;
  kind: 'json' | 'stream';
  ok: boolean;
  latencyMs: number;
  tokensIn: number;
  tokensOut: number;
  error?: string;
  trace?: CallTrace;
}

export interface ProviderConfig {
  id: string; // 内置 deepseek/qwen/openai;PROVIDERS_JSON 可注册任意 id
  api: ProviderApi; // 协议类型:openai 兼容 / anthropic messages
  apiKey: string;
  baseUrl: string; // 不含版本路径(适配器自行拼接 /chat/completions、/v1/messages)
  defaultModel: string;
}

export type ProviderApi = 'openai' | 'anthropic';

const JSON_MODE_BODY = { type: 'json_object' as const };

// ============ 协议适配器(Pi api 适配器思路:provider 声明协议,网关按协议构造请求/解析响应) ============

export interface AdapterCommonInput {
  system: string; // 已含 schema 约束与 zod 回灌错误(协议无关)
  messages: ChatMessage[]; // 不含 system 角色
  sampling: { temperature: number; maxTokens?: number };
  jsonMode: boolean; // 需要结构化 JSON 输出
}

export interface ApiAdapter {
  url(provider: ProviderConfig): string;
  headers(provider: ProviderConfig): Record<string, string>;
  buildBody(provider: ProviderConfig, model: string, common: AdapterCommonInput, stream: boolean): Record<string, unknown>;
  /** 非流式响应 → 文本内容(空串 = 缺内容,由公共层报错) */
  extractText(data: unknown): string;
  /** 流式 SSE 单行 → 增量(正文/思考);无法识别返回 undefined */
  parseStreamLine(line: string): { content?: string; reasoning?: string } | undefined;
}

// OpenAI 兼容(/chat/completions):现有行为原样迁移
const openAICompatAdapter: ApiAdapter = {
  url: (p) => `${p.baseUrl}/chat/completions`,
  headers: (p) => ({ 'Content-Type': 'application/json', Authorization: `Bearer ${p.apiKey}` }),
  buildBody: (_p, model, common, stream) => {
    const body: Record<string, unknown> = {
      model,
      messages: [{ role: 'system', content: common.system }, ...common.messages],
      temperature: common.sampling.temperature,
      stream,
    };
    if (common.sampling.maxTokens) body.max_tokens = common.sampling.maxTokens;
    if (common.jsonMode) body.response_format = JSON_MODE_BODY;
    return body;
  },
  extractText: (data) => {
    const content = (data as any)?.choices?.[0]?.message?.content;
    return typeof content === 'string' ? content : '';
  },
  parseStreamLine: (line) => {
    if (!line.startsWith('data:')) return undefined;
    const payload = line.slice(5).trim();
    if (!payload || payload === '[DONE]') return undefined;
    try {
      const obj = JSON.parse(payload) as any;
      const delta = obj?.choices?.[0]?.delta;
      if (!delta) return undefined;
      const out: { content?: string; reasoning?: string } = {};
      if (typeof delta.content === 'string') out.content = delta.content;
      const rc = delta.reasoning_content ?? delta.reasoning;
      if (typeof rc === 'string' && rc.length > 0) out.reasoning = rc;
      return out.content !== undefined || out.reasoning !== undefined ? out : undefined;
    } catch {
      return undefined;
    }
  },
};

// Anthropic Messages(/v1/messages):JSON mode 靠 system 内嵌 schema(协议无 response_format);
// max_tokens 必填;思考走 thinking_delta → 映射为 reasoning 增量
const anthropicMessagesAdapter: ApiAdapter = {
  url: (p) => `${p.baseUrl}/v1/messages`,
  headers: (p) => ({
    'Content-Type': 'application/json',
    'x-api-key': p.apiKey,
    'anthropic-version': '2023-06-01',
  }),
  buildBody: (_p, model, common, stream) => {
    const body: Record<string, unknown> = {
      model,
      max_tokens: common.sampling.maxTokens ?? 4096, // Anthropic 必填
      system: common.system, // system 是顶层字段,不是消息角色
      messages: common.messages,
      temperature: common.sampling.temperature,
      stream,
    };
    // jsonMode 无需额外字段:约束已内嵌在 system(公共层拼好),解析失败由公共层回灌重试
    return body;
  },
  extractText: (data) => {
    const blocks = (data as any)?.content;
    if (!Array.isArray(blocks)) return '';
    return blocks
      .filter((b: any) => b?.type === 'text' && typeof b.text === 'string')
      .map((b: any) => b.text)
      .join('');
  },
  parseStreamLine: (line) => {
    if (!line.startsWith('data:')) return undefined;
    const payload = line.slice(5).trim();
    if (!payload || payload === '[DONE]') return undefined;
    try {
      const obj = JSON.parse(payload) as any;
      if (obj?.type !== 'content_block_delta') return undefined;
      const d = obj?.delta;
      if (!d) return undefined;
      if (d.type === 'text_delta' && typeof d.text === 'string') return { content: d.text };
      if (d.type === 'thinking_delta' && typeof d.thinking === 'string') return { reasoning: d.thinking };
      return undefined;
    } catch {
      return undefined;
    }
  },
};

const ADAPTERS: Record<ProviderApi, ApiAdapter> = {
  openai: openAICompatAdapter,
  anthropic: anthropicMessagesAdapter,
};

export interface LLMServiceDeps {
  providers: ProviderConfig[];
  fetchImpl?: typeof fetch;
  onCall?: (record: CallRecord) => void; // 日志/用量钩子(生产:console + redis)
  modelPolicy?: Record<string, ActionModelPolicy>; // 动作级模型策略(按 trace.action 覆盖)
}

// ============ 动作级模型策略(Pi Model 策略思路:配置驱动,重启生效) ============

// 每个动作的模型覆盖:model 缺省 → DEFAULT_MODEL → provider 默认;
// temperature/maxTokens 缺省 → 调用点显式值 → 网关默认。
export interface ActionModelPolicy {
  model?: string;
  temperature?: number;
  maxTokens?: number;
}

// 内置默认策略:温度与各调用点现状对齐;model 留空 = 跟随全局默认模型
const DEFAULT_MODEL_POLICY: Record<string, ActionModelPolicy> = {
  resume_parse: { temperature: 0.1 },
  resume_review: { temperature: 0.1 },
  rubric_generate: { temperature: 0.3 },
  evaluate: { temperature: 0.2 },
  decide: { temperature: 0.4 },
  debrief: { temperature: 0.3 },
  report_chat: {},
  memory_compact: { temperature: 0.2 },
};

// MODEL_POLICY_JSON 覆盖内置策略(未知动作原样透传)
function parseModelPolicy(json?: string): Record<string, ActionModelPolicy> {
  if (!json) return {};
  try {
    const parsed = JSON.parse(json) as Record<string, ActionModelPolicy>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (e) {
    console.warn(`[llm] MODEL_POLICY_JSON 解析失败,使用内置策略: ${e instanceof Error ? e.message : e}`);
    return {};
  }
}

// PROVIDERS_JSON:显式注册任意 OpenAI 兼容 / Anthropic provider
function parseProvidersJson(json?: string): ProviderConfig[] {
  if (!json) return [];
  try {
    const list = JSON.parse(json) as Array<{
      id?: string;
      baseUrl?: string;
      apiKey?: string;
      defaultModel?: string;
      api?: ProviderApi;
    }>;
    return list
      .filter((p) => p.id && p.baseUrl && p.apiKey)
      .map((p) => ({
        id: p.id!,
        api: p.api === 'anthropic' ? 'anthropic' : 'openai',
        apiKey: p.apiKey!,
        baseUrl: p.baseUrl!,
        defaultModel: p.defaultModel ?? '',
      }));
  } catch (e) {
    console.warn(`[llm] PROVIDERS_JSON 解析失败,忽略: ${e instanceof Error ? e.message : e}`);
    return [];
  }
}


// ============ 服务 ============

export class LLMService {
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

  // ============ 非流式 JSON 调用(校验失败带错误重试 1 次 + 网络重试退避 + provider 容灾) ============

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

  // ============ 流式 JSON(增量解析 + 校验失败带错误重试) ============

  async *streamJson<S extends z.ZodType>(opts: StreamJsonOptions<S>): AsyncGenerator<StreamEvent> {
    const started = Date.now();
    let zodError: string | null = null;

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
            for (const ev of parser.feed(delta.content ?? '')) {
              if (ev.type === 'complete') {
                const parsed = opts.schema.safeParse(ev.data);
                if (!parsed.success) {
                  zodError = `schema 校验失败: ${formatZodError(parsed.error)}`;
                  throw new LLMError(zodError, provider.id);
                }
                this.emit({ provider: provider.id, model, kind: 'stream', ok: true, latencyMs: Date.now() - t0, tokensIn: 0, tokensOut: 0, trace: opts.trace });
              }
              events.push(ev);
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
          this.emit({ provider: provider.id, model, kind: 'stream', ok: false, latencyMs: Date.now() - t0, tokensIn: 0, tokensOut: 0, error: err.message, trace: opts.trace });
          if (err instanceof LLMTimeoutError || (opts.signal?.aborted)) throw err;
          if (attempt < 2) await sleep(backoffMs(attempt));
          // 换 provider 或重试:丢弃已收到的 delta(4.1.8 前端已处理)
        }
      }
    }
    throw new LLMError(`所有 provider 流式调用均失败: ${zodError ?? '未知错误'}`, undefined, false);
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
    // 协议无关层:拼 system(内嵌 schema 约束 + zod 回灌错误)与 messages(system 角色剥离,交给适配器处理)
    let system = opts.system;
    if (opts.schema) {
      const schemaText = JSON.stringify(zodToJsonSchema(opts.schema, { target: 'openApi3' }));
      system += `\n\n你必须只输出一个严格符合以下 JSON Schema 的 JSON 对象(不要输出任何其他内容,不要用 markdown 包裹):\n${schemaText}`;
    }
    if (zodError) {
      system += `\n\n注意:你上一次的输出未通过校验——${zodError}\n请修正后重新输出。`;
    }
    const messages: ChatMessage[] = [...(opts.messages ?? []).filter((m) => m.role !== 'system')];
    if (opts.user) messages.push({ role: 'user', content: opts.user });
    const sampling = this.resolveSampling(opts);
    const adapter = ADAPTERS[provider.api];
    return adapter.buildBody(provider, model, { system, messages, sampling, jsonMode: !!opts.schema }, false);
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
    const content = adapter.extractText(data);
    if (!content.trim()) {
      throw new LLMError(`provider ${provider.id} 响应缺少内容`, provider.id);
    }
    try {
      return JSON.parse(content) as unknown;
    } catch {
      throw new LLMError(`provider ${provider.id} 响应不是合法 JSON`, provider.id);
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

