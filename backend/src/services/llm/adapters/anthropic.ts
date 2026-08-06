// Anthropic Messages 协议适配器(/v1/messages):策略实现之二
// 结构化输出走原生 tool calling:tools 单函数 + 强制 tool_choice;流式参数增量走 input_json_delta
import type { ApiAdapter, ChatMessage, ProviderConfig } from '../types.js';

export const anthropicMessagesAdapter: ApiAdapter = {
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
    if (common.tool) {
      body.tools = [
        {
          name: common.tool.name,
          description: common.tool.description,
          input_schema: common.tool.parameters, // 参数契约 = JSON Schema
        },
      ];
      body.tool_choice = { type: 'tool', name: common.tool.name };
    }
    return body;
  },
  extractToolCall: (data) => {
    const blocks = (data as any)?.content;
    if (!Array.isArray(blocks)) return null;
    const tu = blocks.find((b: any) => b?.type === 'tool_use' && b?.input !== undefined);
    if (!tu) return null;
    return { name: tu.name ?? '', arguments: JSON.stringify(tu.input ?? {}) };
  },
  parseStreamLine: (line) => {
    if (!line.startsWith('data:')) return undefined;
    const payload = line.slice(5).trim();
    if (!payload || payload === '[DONE]') return undefined;
    try {
      const obj = JSON.parse(payload) as any;
      // 工具调用开始:content_block 携带 name(input 初始为 {}),透传工具名
      if (obj?.type === 'content_block_start') {
        const cb = obj?.content_block;
        if (cb?.type === 'tool_use' && typeof cb.name === 'string' && cb.name) return { toolName: cb.name };
        return undefined;
      }
      if (obj?.type !== 'content_block_delta') return undefined;
      const d = obj?.delta;
      if (!d) return undefined;
      if (d.type === 'text_delta' && typeof d.text === 'string') return { content: d.text };
      if (d.type === 'thinking_delta' && typeof d.thinking === 'string') return { reasoning: d.thinking };
      // 工具参数增量:partial_json 为参数 JSON 文本片段(公共层喂增量解析器)
      if (d.type === 'input_json_delta' && typeof d.partial_json === 'string' && d.partial_json.length > 0) {
        return { toolArguments: d.partial_json };
      }
      return undefined;
    } catch {
      return undefined;
    }
  },
};
