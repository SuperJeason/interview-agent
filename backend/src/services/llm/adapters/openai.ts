// OpenAI 兼容协议适配器(/chat/completions):策略实现之一
// 结构化输出走原生 tool calling:tools 单函数 + 强制 tool_choice,参数契约 = zod schema → JSON Schema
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
    if (common.tool) {
      // 单工具 + 强制调用:模型必须用该工具返回结果,参数受 JSON Schema 约束
      body.tools = [
        {
          type: 'function',
          function: {
            name: common.tool.name,
            description: common.tool.description,
            parameters: common.tool.parameters,
          },
        },
      ];
      body.tool_choice = { type: 'function', function: { name: common.tool.name } };
    }
    return body;
  },
  extractToolCall: (data) => {
    const tc = (data as any)?.choices?.[0]?.message?.tool_calls?.[0];
    const fn = tc?.function;
    if (!fn || typeof fn.arguments !== 'string') return null;
    return { name: fn.name ?? '', arguments: fn.arguments };
  },
  parseStreamLine: (line) => {
    if (!line.startsWith('data:')) return undefined;
    const payload = line.slice(5).trim();
    if (!payload || payload === '[DONE]') return undefined;
    try {
      const obj = JSON.parse(payload) as any;
      const delta = obj?.choices?.[0]?.delta;
      if (!delta) return undefined;
      const out: { content?: string; reasoning?: string; toolName?: string; toolArguments?: string } = {};
      if (typeof delta.content === 'string') out.content = delta.content;
      const rc = delta.reasoning_content ?? delta.reasoning;
      if (typeof rc === 'string' && rc.length > 0) out.reasoning = rc;
      // 工具调用增量:delta.tool_calls[i].function.arguments 为参数 JSON 文本片段
      // (强制单工具,取 index 0;name 只在首个分片出现,透传给公共层做校验)
      const tcs = delta.tool_calls;
      if (Array.isArray(tcs) && tcs.length > 0) {
        const first = tcs[0];
        const fn = first?.function;
        if (fn && typeof fn.name === 'string' && fn.name) out.toolName = fn.name;
        if (fn && typeof fn.arguments === 'string' && fn.arguments.length > 0) out.toolArguments = fn.arguments;
      }
      return out.content !== undefined || out.reasoning !== undefined || out.toolName !== undefined || out.toolArguments !== undefined
        ? out
        : undefined;
    } catch {
      return undefined;
    }
  },
};
