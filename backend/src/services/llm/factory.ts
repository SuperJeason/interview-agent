// 网关工厂(策略模式:按配置动态组装实现)。
// 业务代码只依赖 LLMGateway 接口;具体实现(当前 LLMService,未来可换/可包装)由这里按配置决定。
import type { AppConfig } from '../../config.js';
import { LLMService } from './service.js';
import type { LLMGateway } from './types.js';
export type { LLMGateway };

export function createLLMGateway(
  cfg: AppConfig,
  redis?: { hincrby: (k: string, f: string, by?: number) => Promise<void> },
): LLMGateway {
  // 当前只有一种实现;配置(providers/模型策略)已在 LLMService 内部按 .env 解析。
  // 未来如需多实现(如按租户路由/带缓存包装),在此按 cfg 分支返回。
  return LLMService.fromConfig(cfg, redis);
}
