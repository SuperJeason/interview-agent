// prompt 资产加载器(设计 4.3:资产即功能,markdown 文件)
// 每次调用实时读文件——改 prompt 立即生效,无需重启(dev 关键体验)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const PROMPTS_DIR = join(import.meta.dirname, '..', 'prompts');

// 模板变量 {name} 替换;未提供的变量保留原样(便于排查遗漏)
export function loadPrompt(assetPath: string, vars: Record<string, string> = {}): string {
  const full = join(PROMPTS_DIR, assetPath);
  const raw = readFileSync(full, 'utf8');
  return raw.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? vars[k]! : m));
}

export function promptExists(assetPath: string): boolean {
  try {
    readFileSync(join(PROMPTS_DIR, assetPath));
    return true;
  } catch {
    return false;
  }
}

// 面试官人设资产:按岗位加载(切换岗位 = 换资产)
export function loadInterviewerPersona(role: string): string {
  const safe = role.replace(/[^a-zA-Z0-9_-]/g, '');
  const path = `interviewer/${safe}.md`;
  if (promptExists(path)) return loadPrompt(path);
  return `你是{company}的${role}面试官,职级{level},风格{persona}。用中文提问。`;
}
