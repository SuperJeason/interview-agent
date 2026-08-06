// Anthropic Messages 协议适配器(/v1/messages):策略实现之二
// 结构化输出走原生 tool calling:tools 数组 + tool_choice auto(思考模式不支持强制,缺省即 auto);流式参数增量走 input_json_delta
import type { ApiAdapter, ChatMessage, ProviderConfig } from '../types.js';
import { LLMError } from '../types.js';

export const anthropicMessagesAdapter: ApiAdapter = {
  url: (p) => `${p.baseUrl}/v1/messages`,
  headers: (p) => ({
    'Content-Type': 'application/json',
    'x-api-key': p.apiKey,
    'anthropic-version': '2023-06-01',
  }),
  buildBody: (_p, model, common, stream) => {
    // response_format 是 OpenAI 系协议参数,Anthropic Messages 没有对应字段——配置了直接报错(不静默忽略)
    if (common.responseFormat) {
      throw new LLMError(
        'Anthropic Messages 协议不支持 response_format(json_object/json_schema)——结构化输出请改用原生 tool calling(去掉 PROVIDERS_JSON 里的 responseFormat 字段)',
        undefined,
        false,
      );
    }
    const body: Record<string, unknown> = {
      model,
      max_tokens: common.sampling.maxTokens ?? 4096, // Anthropic 必填
      system: common.system, // system 是顶层字段,不是消息角色
      messages: common.messages,
      temperature: common.sampling.temperature,
      stream,
    };
    if (common.tools?.length) {
      body.tools = common.tools.map((t) => ({
        name: t.name,
        description: t.description,
        input_schema: t.parameters, // 参数契约 = JSON Schema
      }));
      // 强制 tool_choice 与 extended thinking 互斥,统一省略(默认 auto);具名时仍可显式强制
      if (common.toolChoice && common.toolChoice !== 'auto') body.tool_choice = { type: 'tool', name: common.toolChoice };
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
  extractContent: (data) => {
    const blocks = (data as any)?.content;
    if (!Array.isArray(blocks)) return null;
    const t = blocks.find((b: any) => b?.type === 'text' && typeof b.text === 'string' && b.text.length > 0);
    return t ? t.text : null;
  },
  parseStreamLine: (line) => {
    if (!line.startsWith('data:')) return undefined;
    const payload = line.slice(5).trim();
    if (!payload || payload === '[DONE]') return undefined;
    try {
      const obj = JSON.parse(payload) as any;
      // 工具调用开始:content_block 携带 name(input 初始为 {}),index 对应内容块序号
      if (obj?.type === 'content_block_start') {
        const cb = obj?.content_block;
        if (cb?.type === 'tool_use' && typeof cb.name === 'string' && cb.name) {
          return { toolDeltas: [{ index: (obj?.index as number) ?? 0, name: cb.name }] };
        }
        return undefined;
      }
      if (obj?.type !== 'content_block_delta') return undefined;
      const d = obj?.delta;
      if (!d) return undefined;
      if (d.type === 'text_delta' && typeof d.text === 'string') return { content: d.text };
      if (d.type === 'thinking_delta' && typeof d.thinking === 'string') return { reasoning: d.thinking };
      // 工具参数增量:partial_json 为参数 JSON 文本片段(公共层按 index 喂增量解析器)
      if (d.type === 'input_json_delta' && typeof d.partial_json === 'string' && d.partial_json.length > 0) {
        return { toolDeltas: [{ index: (obj?.index as number) ?? 0, args: d.partial_json }] };
      }
      return undefined;
    } catch {
      return undefined;
    }
  },
};
