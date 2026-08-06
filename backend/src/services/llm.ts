// LLM 网关桶文件(兼容旧 import 路径):业务代码应只依赖 LLMGateway 接口(见 llm/index.ts)
export { createLLMGateway } from './llm/index.js';
export type { LLMGateway } from './llm/index.js';
export { LLMService } from './llm/index.js';
export { LLMError, LLMTimeoutError } from './llm/index.js';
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
} from './llm/index.js';
