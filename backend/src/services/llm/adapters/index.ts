// 协议适配器注册表:新增协议 = 新增一个 ApiAdapter 实现并在此登记
import type { ProviderApi, ApiAdapter } from '../types.js';
import { openAICompatAdapter } from './openai.js';
import { anthropicMessagesAdapter } from './anthropic.js';

export const ADAPTERS: Record<ProviderApi, ApiAdapter> = {
  openai: openAICompatAdapter,
  anthropic: anthropicMessagesAdapter,
};
export { openAICompatAdapter, anthropicMessagesAdapter };
