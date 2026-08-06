// 动作级模型策略与 provider 配置解析(策略模式:策略选择层)
import type { ActionModelPolicy, CallRecord, ProviderConfig, ProviderApi } from './types.js';

export interface LLMServiceDeps {
  providers: ProviderConfig[];
  fetchImpl?: typeof fetch;
  onCall?: (record: CallRecord) => void; // 日志/用量钩子(生产:console + redis)
  modelPolicy?: Record<string, ActionModelPolicy>; // 动作级模型策略(按 trace.action 覆盖)
}

// ============ 动作级模型策略(Pi Model 策略思路:配置驱动,重启生效) ============

// 每个动作的模型覆盖:model 缺省 → DEFAULT_MODEL → provider 默认;
// temperature/maxTokens 缺省 → 调用点显式值 → 网关默认。

// 内置默认策略:温度与各调用点现状对齐;model 留空 = 跟随全局默认模型
export const DEFAULT_MODEL_POLICY: Record<string, ActionModelPolicy> = {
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
export function parseModelPolicy(json?: string): Record<string, ActionModelPolicy> {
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
// responseFormat:结构化输出强制机制——'json_object' | 'json_schema'(response_format 协议,仅 openai 兼容),
// 缺省 = 原生 tool calling
const RESPONSE_FORMATS = new Set(['json_object', 'json_schema']);

export function parseProvidersJson(json?: string): ProviderConfig[] {
  if (!json) return [];
  try {
    const list = JSON.parse(json) as Array<{
      id?: string;
      baseUrl?: string;
      apiKey?: string;
      defaultModel?: string;
      api?: ProviderApi;
      responseFormat?: string;
    }>;
    return list
      .filter((p) => p.id && p.baseUrl && p.apiKey)
      .map((p) => {
        let responseFormat = RESPONSE_FORMATS.has(p.responseFormat ?? '') ? (p.responseFormat as 'json_object' | 'json_schema') : undefined;
        if (p.responseFormat !== undefined && responseFormat === undefined) {
          console.warn(`[llm] provider ${p.id} 的 responseFormat 无效(仅支持 json_object/json_schema),已忽略`);
        }
        if (responseFormat && (p.api ?? 'openai') === 'anthropic') {
          console.warn(`[llm] provider ${p.id} 配置了 responseFormat 但协议是 anthropic——不支持,已忽略`);
          responseFormat = undefined;
        }
        return {
          id: p.id!,
          api: p.api === 'anthropic' ? 'anthropic' : 'openai',
          apiKey: p.apiKey!,
          baseUrl: p.baseUrl!,
          defaultModel: p.defaultModel ?? '',
          responseFormat,
        };
      });
  } catch (e) {
    console.warn(`[llm] PROVIDERS_JSON 解析失败,忽略: ${e instanceof Error ? e.message : e}`);
    return [];
  }
}


// ============ 服务 ============

