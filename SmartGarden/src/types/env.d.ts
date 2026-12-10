/**
 * @env 模块类型声明
 * 由 react-native-dotenv 自动生成
 */

declare module '@env' {
  export const QWEN_API_KEY: string;
  export const DOUBAO_API_KEY: string;
  export const LLM_PRIMARY_URL: string | undefined;
  export const LLM_SECONDARY_URL: string | undefined;
  export const LLM_MODEL_NAME: string | undefined;
  export const LLM_SECONDARY_MODEL: string | undefined;
  export const MODEL_VERSION_URL: string | undefined;
  /** 知识库 version.json 地址；未配置时跳过知识库在线更新检查 */
  export const KNOWLEDGE_VERSION_URL: string | undefined;

  /** 常驻托管服务地址，如 http://192.168.1.20:8000；留空则走进程内 mock */
  export const HOSTED_API_BASE_URL: string | undefined;
  /** 'true' 时强制走 mock（即使配了地址），用于演示与离线自测 */
  export const HOSTED_API_USE_MOCK: string | undefined;
}
