// LLM 网关包入口:顶层接口 LLMGateway + 工厂 createLLMGateway + 类型
export { createLLMGateway } from './factory.js';
export type { LLMGateway } from './factory.js';
export { LLMService } from './service.js';
export { LLMError, LLMTimeoutError } from './types.js';
export type {
  ActionModelPolicy,
  AdapterCommonInput,
  AdapterToolDef,
  ApiAdapter,
  CallRecord,
  CallTrace,
  ChatMessage,
  JsonCallOptions,
  JsonResult,
  ProviderApi,
  ProviderConfig,
  ResponseFormat,
  StreamJsonOptions,
  StreamToolsOptions,
  ToolContract,
} from './types.js';
