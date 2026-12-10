/**
 * 常驻托管服务（Python 服务）客户端类型
 *
 * 契约唯一口径：docs/单元1接口契约.md
 * 字段名已与 B 约定，**不要单端改字段**；需要改先改契约文档，再同步两端与样例。
 */

/** 数据来源：界面必须对 mock 显式标注「模拟数据」 */
export type DataSource = 'mock' | 'sensor' | 'manual' | 'model';

/** 计划业务状态（架构文档 4.2） */
export type PlanStatus = 'draft' | 'active' | 'paused' | 'ended';

/** 任务业务状态（架构文档 4.2） */
export type TaskStatus =
  | 'pending_check'
  | 'pending_confirm'
  | 'executing'
  | 'pending_verify'
  | 'done'
  | 'closed';

/** 判断依据的引用类型 */
export type EvidenceRefType = 'event' | 'reading' | 'device';

/**
 * 自检的路由结果（架构文档 4.1 的三条条件边）
 * 管家首页的四个分区按此字段分组，不用 TaskStatus 去猜。
 */
export type TaskBranch = 'observe' | 'manual_todo' | 'confirm_needed';

/**
 * 判断依据：一次检查「读到了什么」
 * 第 1 单元的验收要求界面能展示这些事实，不能只给结论。
 */
export interface Evidence {
  refType: EvidenceRefType;
  /** 稳定标识，可回查 */
  refId: string;
  /** watering / soil_moisture / online 等 */
  kind: string;
  /** 界面直接展示的中文短标签，如「12 小时前浇过水」 */
  label: string;
  value: number | null;
  unit: string | null;
  /** event 用 occurredAt */
  occurredAt: string | null;
  /** reading 用 measuredAt */
  measuredAt: string | null;
  /** 读数有效期；过期后界面必须标「读数已过期」 */
  validUntil: string | null;
}

/** 托管计划。nextCheckAt 由服务端计算写回，客户端不得自行推算 */
export interface HostedPlan {
  familyId: string;
  /** 全局植物 ID，跨端唯一 */
  plantId: string;
  planId: string;
  planVersion: number;
  /** IANA 名，如 Asia/Shanghai */
  timezone: string;
  /** UTC ISO8601 */
  startAt: string;
  endAt: string;
  /** UTC ISO8601，服务端权威 */
  nextCheckAt: string;
  checkIntervalMinutes: number;
  status: PlanStatus;
  source: DataSource;
  createdAt: string;
  updatedAt: string;
}

/** 一次到期检查产生的任务 */
export interface HostedTask {
  taskId: string;
  planId: string;
  plantId: string;
  /** 调度为每次到期检查生成的稳定标识，同一检查点重复触发不变 */
  checkId: string;
  status: TaskStatus;
  /** 自检路由结果，首页分区依据 */
  branch: TaskBranch;
  /** 面向用户的一句话原因 */
  reason: string;
  evidence: Evidence[];
  /** 本次检查的计划时间 */
  scheduledAt: string;
  /** 实际检查时间，未执行时为 null */
  checkedAt: string | null;
  source: DataSource;
  createdAt: string;
  updatedAt: string;
}

/** 统一错误码（契约 1.4） */
export type ApiErrorCode =
  | 'VALIDATION_ERROR'
  | 'PLAN_NOT_FOUND'
  | 'PLAN_STATE_INVALID'
  | 'PLAN_VERSION_CONFLICT'
  | 'FAMILY_FORBIDDEN'
  | 'SERVICE_UNAVAILABLE'
  | 'INTERNAL_ERROR'
  | 'NETWORK_ERROR'
  | 'UNKNOWN_ERROR';

/** 服务端错误体与客户端归一化后的错误共用此结构 */
export interface ApiError {
  code: ApiErrorCode;
  message: string;
  requestId?: string;
  /** VALIDATION_ERROR 时给出出错字段 */
  fields?: string[];
}

/** 列表响应（契约 0 节） */
export interface ListResponse<T> {
  items: T[];
  total: number;
}

/** 健康检查响应 */
export interface HealthResponse {
  ok: boolean;
  version: string;
}

/** 创建草案请求 */
export interface CreatePlanDraftRequest {
  /** 客户端生成 UUID，重复提交返回首次结果 */
  clientRequestId: string;
  plantId: string;
  /** 本机 gardenId，仅调试留痕，服务端可忽略 */
  gardenId?: number;
  timezone: string;
  /** UTC ISO8601 */
  startAt: string;
  endAt: string;
  checkIntervalMinutes: number;
}

/** 启用 / 暂停请求（带乐观锁版本） */
export interface PlanActionRequest {
  planVersion: number;
  clientRequestId: string;
}

/** 任务列表过滤条件 */
export interface TaskListQuery {
  planId?: string;
  status?: TaskStatus;
  limit?: number;
  cursor?: string;
}
