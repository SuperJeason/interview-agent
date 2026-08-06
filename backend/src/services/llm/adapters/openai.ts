// OpenAI 兼容协议适配器(/chat/completions):策略实现之一
// 结构化输出走原生 tool calling:tools 数组 + tool_choice auto(思考模式上游不支持强制 tool_choice,强制会 400)
import type { ApiAdapter, ChatMessage, ProviderConfig } from '../types.js';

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
    // response_format 协议:与 tools 互斥(OpenAI 系 json_schema 模式带 tools 会 400),优先于工具调用
    if (common.responseFormat) {
      if (common.responseFormat.type === 'json_object') {
        body.response_format = { type: 'json_object' };
      } else {
        body.response_format = { type: 'json_schema', json_schema: { name: common.responseFormat.name, schema: common.responseFormat.schema } };
      }
    } else if (common.tools?.length) {
      body.tools = common.tools.map((t) => ({
        type: 'function',
        function: { name: t.name, description: t.description, parameters: t.parameters },
      }));
      // 'auto' 模型自选;具名 = 强制调用该工具(思考模式上游不支持,网关统一传 auto)
      body.tool_choice =
        common.toolChoice === 'auto' ? 'auto' : { type: 'function', function: { name: common.toolChoice } };
    }
    return body;
  },
  extractToolCall: (data) => {
    const tc = (data as any)?.choices?.[0]?.message?.tool_calls?.[0];
    const fn = tc?.function;
    if (!fn || typeof fn.arguments !== 'string') return null;
    return { name: fn.name ?? '', arguments: fn.arguments };
  },
  extractContent: (data) => {
    const c = (data as any)?.choices?.[0]?.message?.content;
    return typeof c === 'string' && c.length > 0 ? c : null;
  },
  parseStreamLine: (line) => {
    if (!line.startsWith('data:')) return undefined;
    const payload = line.slice(5).trim();
    if (!payload || payload === '[DONE]') return undefined;
    try {
      const obj = JSON.parse(payload) as any;
      const delta = obj?.choices?.[0]?.delta;
      if (!delta) return undefined;
      const out: { content?: string; reasoning?: string; toolDeltas?: Array<{ index: number; name?: string; args?: string }> } = {};
      if (typeof delta.content === 'string') out.content = delta.content;
      const rc = delta.reasoning_content ?? delta.reasoning;
      if (typeof rc === 'string' && rc.length > 0) out.reasoning = rc;
      // 工具调用增量:delta.tool_calls[i] 可能多个;name 只在调用开始的分片出现,
      // arguments 为参数 JSON 文本片段,index 对应响应里的第几个工具调用(多工具路由用)
      const tcs = delta.tool_calls;
      if (Array.isArray(tcs) && tcs.length > 0) {
        const toolDeltas: Array<{ index: number; name?: string; args?: string }> = [];
        for (const tc of tcs) {
          const fn = tc?.function;
          if (!fn) continue;
          const entry: { index: number; name?: string; args?: string } = { index: tc?.index ?? 0 };
          if (typeof fn.name === 'string' && fn.name) entry.name = fn.name;
          if (typeof fn.arguments === 'string' && fn.arguments.length > 0) entry.args = fn.arguments;
          if (entry.name !== undefined || entry.args !== undefined) toolDeltas.push(entry);
        }
        if (toolDeltas.length > 0) out.toolDeltas = toolDeltas;
      }
      return out.content !== undefined || out.reasoning !== undefined || out.toolDeltas !== undefined ? out : undefined;
    } catch {
      return undefined;
    }
  },
};
