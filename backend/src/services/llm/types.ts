// LLM 网关类型与协议抽象(策略模式:接口定义层)
import { z } from 'zod';
import type { StreamEvent } from '../../streaming.js';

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
  toolName?: string; // 工具调用名(默认取 trace.action,再缺省 emit_json);模型侧看到的契约名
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


// ============ 动作级模型策略 ============

/** 每个动作的模型覆盖:model 缺省 → DEFAULT_MODEL → provider 默认;temperature/maxTokens 缺省 → 调用点显式值 → 网关默认 */
export interface ActionModelPolicy {
  model?: string;
  temperature?: number;
  maxTokens?: number;
}

// ============ 顶层网关接口(业务代码唯一依赖) ============

/**
 * LLM 网关顶层接口:业务代码只 import 这个接口,不感知具体实现与 provider 协议。
 * 实现由 createLLMGateway() 按配置动态组装;新增实现/协议不影响调用方。
 * 结构化调用(jsonCall/streamJson)通过原生 tool calling 完成:zod schema → 工具参数契约,
 * 强制 tool_choice,模型以工具调用返回参数 JSON,网关校验后回灌重试。
 */
export interface LLMGateway {
  readonly providerCount: number;
  jsonCall<S extends z.ZodType>(opts: JsonCallOptions<S>): Promise<JsonResult<z.infer<S>>>;
  streamJson<S extends z.ZodType>(opts: StreamJsonOptions<S>): AsyncGenerator<StreamEvent>;
  streamText(
    opts: Omit<JsonCallOptions<z.ZodType>, 'schema'> & { system: string },
    onReasoning?: (text: string) => void,
  ): AsyncGenerator<string>;
}


export interface AdapterCommonInput {
  system: string; // 已含 zod 回灌错误(协议无关);不再内嵌 JSON Schema
  messages: ChatMessage[]; // 不含 system 角色
  sampling: { temperature: number; maxTokens?: number };
  tool?: { name: string; description: string; parameters: unknown }; // 原生工具调用契约(zod schema → JSON Schema)
}

export interface ApiAdapter {
  url(provider: ProviderConfig): string;
  headers(provider: ProviderConfig): Record<string, string>;
  buildBody(provider: ProviderConfig, model: string, common: AdapterCommonInput, stream: boolean): Record<string, unknown>;
  /** 非流式响应 → 工具调用参数 JSON 文本(null = 缺调用,由公共层报错) */
  extractToolCall(data: unknown): { name: string; arguments: string } | null;
  /** 流式 SSE 单行 → 增量(正文/思考/工具参数);无法识别返回 undefined */
  parseStreamLine(line: string): { content?: string; reasoning?: string; toolName?: string; toolArguments?: string } | undefined;
}
