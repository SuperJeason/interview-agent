// OpenAI 兼容协议适配器(/chat/completions):策略实现之一
import type { ApiAdapter, ChatMessage, ProviderConfig } from '../types.js';

const JSON_MODE_BODY = { type: 'json_object' as const };

// OpenAI 兼容(/chat/completions):现有行为原样迁移
export const openAICompatAdapter: ApiAdapter = {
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
