// Anthropic Messages 协议适配器(/v1/messages):策略实现之二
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

