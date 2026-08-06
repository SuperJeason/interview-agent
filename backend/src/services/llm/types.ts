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

/** 工具契约:名称 + 描述 + zod 参数 schema(deltaPaths 为需要增量推送的顶层字符串字段) */
export interface ToolContract<S extends z.ZodType = z.ZodType> {
  name: string;
  description: string;
  schema: S;
  deltaPaths?: string[];
}

/** 多工具流式调用:模型在 tools 中自选一个调用(tool_choice auto),参数增量流式推送 */
export interface StreamToolsOptions {
  system: string;
  user?: string;
  messages?: ChatMessage[];
  tools: ToolContract[];
  model?: string;
  temperature?: number;
  maxTokens?: number;
  trace?: CallTrace;
  signal?: AbortSignal;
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
  /** 结构化输出的强制机制:缺省 = 原生 tool calling;
   *  'json_object' / 'json_schema' = response_format 协议(仅 openai 兼容协议支持,
   *  anthropic 配置会直接报错)。仅作用于单 JSON 输出(jsonCall/streamJson);
   *  streamTools 多工具 agent 形态与 response_format 互斥。 */
  responseFormat?: 'json_object' | 'json_schema';
}

export type ProviderApi = 'openai' | 'anthropic';

/** response_format 请求体(OpenAI 兼容协议):json_object = 纯 JSON 约束;
 *  json_schema = 强 JSON Schema(OpenAI 系 strict 结构化输出)。 */
export type ResponseFormat =
  | { type: 'json_object' }
  | { type: 'json_schema'; name: string; schema: unknown }; // schema: JSON Schema(draft-07 全内联)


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
 * 结构化调用(jsonCall/streamJson/streamTools)通过原生 tool calling 完成:zod schema → 工具参数契约,
 * jsonCall/streamJson 为单工具强制,streamTools 为多工具自选(auto);网关校验后回灌重试。
 */
export interface LLMGateway {
  readonly providerCount: number;
  jsonCall<S extends z.ZodType>(opts: JsonCallOptions<S>): Promise<JsonResult<z.infer<S>>>;
  streamJson<S extends z.ZodType>(opts: StreamJsonOptions<S>): AsyncGenerator<StreamEvent>;
  /** 多工具流式:模型自选工具;complete 事件携带 tool 名 + provider/model */
  streamTools(opts: StreamToolsOptions): AsyncGenerator<StreamEvent>;
  /** streamJson 便捷封装:收集 complete 返回最终数据;onDelta 可选转发增量(工具名/path/值) */
  streamJsonOnce<S extends z.ZodType>(
    opts: StreamJsonOptions<S>,
    onDelta?: (tool: string | undefined, path: string, value: string) => void,
  ): Promise<JsonResult<z.infer<S>>>;
  streamText(
    opts: Omit<JsonCallOptions<z.ZodType>, 'schema'> & { system: string },
    onReasoning?: (text: string) => void,
  ): AsyncGenerator<string>;
}


export interface AdapterToolDef {
  name: string;
  description: string;
  parameters: unknown; // JSON Schema(zod → draft-07,全内联)
}

export interface AdapterCommonInput {
  system: string; // 已含 zod 回灌错误(协议无关);不再内嵌 JSON Schema
  messages: ChatMessage[]; // 不含 system 角色
  sampling: { temperature: number; maxTokens?: number };
  tools?: AdapterToolDef[]; // 原生工具调用契约(zod schema → JSON Schema);缺省 = 纯文本
  toolChoice?: string | 'auto'; // 强制调用的工具名;'auto' = 模型自选;undefined = 纯文本
  responseFormat?: ResponseFormat; // response_format 协议;与 tools 互斥(设置了就走 JSON 输出,不建工具)
}

export interface ApiAdapter {
  url(provider: ProviderConfig): string;
  headers(provider: ProviderConfig): Record<string, string>;
  buildBody(provider: ProviderConfig, model: string, common: AdapterCommonInput, stream: boolean): Record<string, unknown>;
  /** 非流式响应 → 工具调用参数 JSON 文本(null = 缺调用,由公共层报错) */
  extractToolCall(data: unknown): { name: string; arguments: string } | null;
  /** 非流式响应 → 消息正文文本(response_format 模式的结构化结果在 content 里;null = 缺内容) */
  extractContent(data: unknown): string | null;
  /**
   * 流式 SSE 单行 → 增量。多工具:toolDeltas 携带每个工具调用的 index(openai tool_calls[].index /
   * anthropic content_block index);name 只在调用开始的分片出现。无法识别返回 undefined。
   */
  parseStreamLine(line: string):
    | { content?: string; reasoning?: string; toolDeltas?: Array<{ index: number; name?: string; args?: string }> }
    | undefined;
}
