/**
 * 托管服务客户端（常驻 Python 服务的唯一入口）
 *
 * 页面只依赖本模块，不直接碰 fetch，也不 import mock 文件。
 * 切换 mock / 真实服务：`.env` 里的 `HOSTED_API_BASE_URL` 与 `HOSTED_API_USE_MOCK`。
 *   - `HOSTED_API_USE_MOCK=true` 或地址为空 → 进程内 mock（Day 2 起做页面用）
 *   - 填了地址 → 打真实服务（Day 4 起联调用）
 *
 * 契约：docs/单元1接口契约.md
 */

import {HOSTED_API_BASE_URL, HOSTED_API_USE_MOCK} from '@env';

import logger from '../services/LoggerService';

import {
  MOCK_ACTIVE_PLAN,
  MOCK_DRAFT_PLAN,
  MOCK_FAMILY_ID,
  MOCK_PLANT_ID,
  MOCK_TASKS,
} from './mockFixtures';

import type {
  ApiError,
  ApiErrorCode,
  CreatePlanDraftRequest,
  HealthResponse,
  HostedPlan,
  HostedTask,
  ListResponse,
  PlanActionRequest,
  TaskListQuery,
} from './types';

/** 单次请求超时；超时按可重试错误处理 */
const DEFAULT_TIMEOUT_MS = 10000;

/** mock 模拟的网络延迟，让加载态在页面上真的看得见 */
const MOCK_LATENCY_MS = 120;

// ━━━━━ 配置 ━━━━━

function getBaseUrl(): string {
  return (HOSTED_API_BASE_URL ?? '').trim().replace(/\/+$/, '');
}

/** 当前是否走进程内 mock */
export function isMockMode(): boolean {
  return String(HOSTED_API_USE_MOCK ?? '').toLowerCase() === 'true' || !getBaseUrl();
}

// ━━━━━ 工具 ━━━━━

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/** UTC ISO8601 到秒，与 Python 服务端的输出保持同一形态（避免 mock 与真实数据 diff 出毫秒） */
export function toIsoSeconds(date: Date): string {
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function newId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${rand}`;
}

/** 客户端幂等键：同一意图重复提交沿用它 */
export function createClientRequestId(): string {
  return `req_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

function apiError(code: ApiErrorCode, message: string, extra?: Partial<ApiError>): ApiError {
  return {code, message, ...extra};
}

/**
 * 把任意异常归一成 ApiError，界面据此显示文案。
 * 网络层异常对外只说人话，不把 fetch 的原始 message 抛给用户。
 */
export function normalizeApiError(error: unknown): ApiError {
  if (
    typeof error === 'object' &&
    error !== null &&
    typeof (error as ApiError).code === 'string' &&
    typeof (error as ApiError).message === 'string'
  ) {
    return error as ApiError;
  }

  if (typeof error === 'object' && error !== null && (error as {name?: string}).name === 'AbortError') {
    return apiError('NETWORK_ERROR', '托管服务响应超时，请确认服务已启动');
  }

  logger.error('HostedClient', '请求异常:', error);
  return apiError('NETWORK_ERROR', '无法连接托管服务，已显示本地缓存');
}

// ━━━━━ 真实服务 ━━━━━

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);

  try {
    const response = await fetch(`${getBaseUrl()}${path}`, {
      ...init,
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        ...(init?.headers ?? {}),
      },
    });

    const text = await response.text();
    let body: unknown;
    try {
      body = text ? JSON.parse(text) : undefined;
    } catch {
      throw apiError('INTERNAL_ERROR', `托管服务返回了无法解析的内容 (HTTP ${response.status})`);
    }

    if (!response.ok) {
      const err = body as Partial<ApiError> | undefined;
      throw apiError(
        (err?.code as ApiErrorCode) ?? 'INTERNAL_ERROR',
        err?.message ?? `托管服务返回错误 (HTTP ${response.status})`,
        {requestId: err?.requestId, fields: err?.fields},
      );
    }

    return body as T;
  } catch (error) {
    throw normalizeApiError(error);
  } finally {
    clearTimeout(timer);
  }
}

// ━━━━━ 进程内 mock ━━━━━

/**
 * 内存版托管服务：支持建草案、启用、暂停、查列表，状态流转与真实服务一致。
 * 仅供开发与页面自测，进程重启即回到样例初始态。
 */
class MockHostedBackend {
  private plans = new Map<string, HostedPlan>();
  private tasks = new Map<string, HostedTask>();
  /** clientRequestId → planId，实现创建幂等 */
  private idempotency = new Map<string, string>();

  constructor() {
    this.reset();
  }

  reset(): void {
    this.plans.clear();
    this.tasks.clear();
    this.idempotency.clear();
    for (const plan of [MOCK_ACTIVE_PLAN, MOCK_DRAFT_PLAN]) {
      this.plans.set(plan.planId, {...plan});
    }
    for (const task of MOCK_TASKS) {
      this.tasks.set(task.taskId, {...task});
    }
  }

  async health(): Promise<HealthResponse> {
    await sleep(MOCK_LATENCY_MS);
    return {ok: true, version: 'mock'};
  }

  async listPlans(): Promise<ListResponse<HostedPlan>> {
    await sleep(MOCK_LATENCY_MS);
    const items = [...this.plans.values()];
    return {items, total: items.length};
  }

  async getPlan(planId: string): Promise<HostedPlan> {
    await sleep(MOCK_LATENCY_MS);
    const plan = this.plans.get(planId);
    if (!plan) {
      throw apiError('PLAN_NOT_FOUND', '计划不存在或已被删除');
    }
    return plan;
  }

  async createDraft(payload: CreatePlanDraftRequest): Promise<HostedPlan> {
    await sleep(MOCK_LATENCY_MS);

    const existed = this.idempotency.get(payload.clientRequestId);
    if (existed) {
      const plan = this.plans.get(existed);
      if (plan) {
        return plan;
      }
    }

    if (!(Date.parse(payload.endAt) > Date.parse(payload.startAt))) {
      throw apiError('VALIDATION_ERROR', '结束时间必须晚于开始时间', {fields: ['endAt']});
    }

    const now = toIsoSeconds(new Date());
    const plan: HostedPlan = {
      familyId: MOCK_FAMILY_ID,
      plantId: payload.plantId || MOCK_PLANT_ID,
      planId: newId('plan'),
      planVersion: 1,
      timezone: payload.timezone,
      startAt: payload.startAt,
      endAt: payload.endAt,
      nextCheckAt: '',
      checkIntervalMinutes: payload.checkIntervalMinutes,
      status: 'draft',
      source: 'mock',
      createdAt: now,
      updatedAt: now,
    };

    this.plans.set(plan.planId, plan);
    this.idempotency.set(payload.clientRequestId, plan.planId);
    return plan;
  }

  async activatePlan(planId: string, payload: PlanActionRequest): Promise<HostedPlan> {
    const plan = await this.getPlan(planId);
    this.assertVersion(plan, payload.planVersion);

    if (plan.status !== 'draft' && plan.status !== 'paused') {
      throw apiError('PLAN_STATE_INVALID', `计划当前为 ${plan.status}，不能启用`);
    }

    const now = new Date();
    const startAt = Date.parse(plan.startAt);
    const checkAt =
      startAt > now.getTime()
        ? new Date(startAt)
        : new Date(now.getTime() + plan.checkIntervalMinutes * 60 * 1000);

    const updated: HostedPlan = {
      ...plan,
      status: 'active',
      planVersion: plan.planVersion + 1,
      nextCheckAt: toIsoSeconds(checkAt),
      updatedAt: toIsoSeconds(now),
    };
    this.plans.set(planId, updated);
    return updated;
  }

  async pausePlan(planId: string, payload: PlanActionRequest): Promise<HostedPlan> {
    const plan = await this.getPlan(planId);
    this.assertVersion(plan, payload.planVersion);

    if (plan.status !== 'active') {
      throw apiError('PLAN_STATE_INVALID', `计划当前为 ${plan.status}，不能暂停`);
    }

    const updated: HostedPlan = {
      ...plan,
      status: 'paused',
      planVersion: plan.planVersion + 1,
      nextCheckAt: '',
      updatedAt: toIsoSeconds(new Date()),
    };
    this.plans.set(planId, updated);
    return updated;
  }

  async listTasks(query: TaskListQuery = {}): Promise<ListResponse<HostedTask>> {
    await sleep(MOCK_LATENCY_MS);
    let items = [...this.tasks.values()];
    if (query.planId) {
      items = items.filter(task => task.planId === query.planId);
    }
    if (query.status) {
      items = items.filter(task => task.status === query.status);
    }
    items.sort((a, b) => Date.parse(b.scheduledAt) - Date.parse(a.scheduledAt));
    return {items, total: items.length};
  }

  async getTask(taskId: string): Promise<HostedTask> {
    await sleep(MOCK_LATENCY_MS);
    const task = this.tasks.get(taskId);
    if (!task) {
      throw apiError('INTERNAL_ERROR', '任务不存在或已被清理');
    }
    return task;
  }

  private assertVersion(plan: HostedPlan, planVersion: number): void {
    if (plan.planVersion !== planVersion) {
      throw apiError('PLAN_VERSION_CONFLICT', '计划已被修改，请重新加载');
    }
  }
}

const mockBackend = new MockHostedBackend();

// ━━━━━ 对外接口 ━━━━━

export const hostedClient = {
  isMockMode,

  health(): Promise<HealthResponse> {
    return isMockMode() ? mockBackend.health() : request<HealthResponse>('/health');
  },

  listPlans(): Promise<ListResponse<HostedPlan>> {
    return isMockMode() ? mockBackend.listPlans() : request<ListResponse<HostedPlan>>('/plans');
  },

  getPlan(planId: string): Promise<HostedPlan> {
    return isMockMode()
      ? mockBackend.getPlan(planId)
      : request<HostedPlan>(`/plans/${encodeURIComponent(planId)}`);
  },

  createPlanDraft(payload: CreatePlanDraftRequest): Promise<HostedPlan> {
    return isMockMode()
      ? mockBackend.createDraft(payload)
      : request<HostedPlan>('/plans', {method: 'POST', body: JSON.stringify(payload)});
  },

  activatePlan(planId: string, payload: PlanActionRequest): Promise<HostedPlan> {
    return isMockMode()
      ? mockBackend.activatePlan(planId, payload)
      : request<HostedPlan>(`/plans/${encodeURIComponent(planId)}/activate`, {
          method: 'POST',
          body: JSON.stringify(payload),
        });
  },

  pausePlan(planId: string, payload: PlanActionRequest): Promise<HostedPlan> {
    return isMockMode()
      ? mockBackend.pausePlan(planId, payload)
      : request<HostedPlan>(`/plans/${encodeURIComponent(planId)}/pause`, {
          method: 'POST',
          body: JSON.stringify(payload),
        });
  },

  listTasks(query: TaskListQuery = {}): Promise<ListResponse<HostedTask>> {
    if (isMockMode()) {
      return mockBackend.listTasks(query);
    }
    // 手拼查询串：RN 的 URLSearchParams 实现不完整，不要依赖
    const parts: string[] = [];
    if (query.planId) {
      parts.push(`planId=${encodeURIComponent(query.planId)}`);
    }
    if (query.status) {
      parts.push(`status=${encodeURIComponent(query.status)}`);
    }
    if (query.limit) {
      parts.push(`limit=${query.limit}`);
    }
    if (query.cursor) {
      parts.push(`cursor=${encodeURIComponent(query.cursor)}`);
    }
    const suffix = parts.length > 0 ? `?${parts.join('&')}` : '';
    return request<ListResponse<HostedTask>>(`/tasks${suffix}`);
  },

  getTask(taskId: string): Promise<HostedTask> {
    return isMockMode()
      ? mockBackend.getTask(taskId)
      : request<HostedTask>(`/tasks/${encodeURIComponent(taskId)}`);
  },

  /** 仅调试：把 mock 数据恢复到样例初始态 */
  resetMock(): void {
    mockBackend.reset();
  },
};

export default hostedClient;
