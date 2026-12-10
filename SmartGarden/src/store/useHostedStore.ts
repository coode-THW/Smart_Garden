/**
 * 托管状态（计划 + 检查结果）
 *
 * 页面只从这里拿数据，不直接调 api：这样 mock / 真实服务切换对页面完全透明。
 * 失败时保留上一次成功数据，同时把 ApiError 放到 lastError，界面显示「重试」而不是白屏。
 */

import {create} from 'zustand';

import hostedClient, {createClientRequestId, normalizeApiError} from '../api/hostedClient';
import logger from '../services/LoggerService';

import type {
  ApiError,
  CreatePlanDraftRequest,
  HostedPlan,
  HostedTask,
} from '../api/types';

/**
 * 花园条目 → 服务端植物 ID 的临时映射。
 * 第 1 单元还没有 `garden.globalPlantId`（第 2 单元建 /plants 时才落），
 * 先用 gardenId 派生稳定 ID；B 的映射就绪后在 api 层替换这一处即可。
 */
export function toPlantId(gardenId: number): string {
  return `plant_g${gardenId}`;
}

type DraftInput = Omit<CreatePlanDraftRequest, 'clientRequestId'>;

interface HostedState {
  plans: HostedPlan[];
  tasks: HostedTask[];
  loadingPlans: boolean;
  loadingTasks: boolean;
  lastError: ApiError | null;
  lastSyncedAt: string | null;

  /** 拉计划 + 检查结果，用于首页与花园页 */
  loadOverview: () => Promise<void>;
  loadTasks: (planId?: string) => Promise<void>;

  createDraft: (input: DraftInput) => Promise<HostedPlan | null>;
  activate: (planId: string, planVersion: number) => Promise<HostedPlan | null>;
  pause: (planId: string, planVersion: number) => Promise<HostedPlan | null>;

  /** 某盆植物当前的有效计划（active 优先，其次 draft / paused） */
  planForPlant: (plantId: string) => HostedPlan | undefined;
  tasksForPlan: (planId: string) => HostedTask[];
  clearError: () => void;
}

function upsertPlan(plans: HostedPlan[], next: HostedPlan): HostedPlan[] {
  const index = plans.findIndex(plan => plan.planId === next.planId);
  if (index === -1) {
    return [next, ...plans];
  }
  const copy = [...plans];
  copy[index] = next;
  return copy;
}

export const useHostedStore = create<HostedState>((set, get) => ({
  plans: [],
  tasks: [],
  loadingPlans: false,
  loadingTasks: false,
  lastError: null,
  lastSyncedAt: null,

  async loadOverview() {
    set({loadingPlans: true});
    try {
      const [planPage, taskPage] = await Promise.all([
        hostedClient.listPlans(),
        hostedClient.listTasks({limit: 20}),
      ]);
      set({
        plans: planPage.items,
        tasks: taskPage.items,
        lastError: null,
        lastSyncedAt: new Date().toISOString(),
      });
    } catch (error) {
      const apiError = normalizeApiError(error);
      logger.error('HostedStore', '加载托管概览失败:', apiError.message);
      set({lastError: apiError});
    } finally {
      set({loadingPlans: false});
    }
  },

  async loadTasks(planId?: string) {
    set({loadingTasks: true});
    try {
      const page = await hostedClient.listTasks(planId ? {planId} : {limit: 20});
      set(state => ({
        tasks: planId
          ? [...page.items, ...state.tasks.filter(task => task.planId !== planId)]
          : page.items,
        lastError: null,
      }));
    } catch (error) {
      const apiError = normalizeApiError(error);
      logger.error('HostedStore', '加载检查结果失败:', apiError.message);
      set({lastError: apiError});
    } finally {
      set({loadingTasks: false});
    }
  },

  async createDraft(input) {
    try {
      const plan = await hostedClient.createPlanDraft({
        ...input,
        clientRequestId: createClientRequestId(),
      });
      set(state => ({plans: upsertPlan(state.plans, plan), lastError: null}));
      return plan;
    } catch (error) {
      const apiError = normalizeApiError(error);
      logger.error('HostedStore', '创建计划草案失败:', apiError.message);
      set({lastError: apiError});
      return null;
    }
  },

  async activate(planId, planVersion) {
    try {
      const plan = await hostedClient.activatePlan(planId, {
        planVersion,
        clientRequestId: createClientRequestId(),
      });
      set(state => ({plans: upsertPlan(state.plans, plan), lastError: null}));
      return plan;
    } catch (error) {
      const apiError = normalizeApiError(error);
      logger.error('HostedStore', '启用托管失败:', apiError.message);
      set({lastError: apiError});
      return null;
    }
  },

  async pause(planId, planVersion) {
    try {
      const plan = await hostedClient.pausePlan(planId, {
        planVersion,
        clientRequestId: createClientRequestId(),
      });
      set(state => ({plans: upsertPlan(state.plans, plan), lastError: null}));
      return plan;
    } catch (error) {
      const apiError = normalizeApiError(error);
      logger.error('HostedStore', '暂停托管失败:', apiError.message);
      set({lastError: apiError});
      return null;
    }
  },

  planForPlant(plantId) {
    const candidates = get().plans.filter(plan => plan.plantId === plantId);
    return (
      candidates.find(plan => plan.status === 'active') ??
      candidates.find(plan => plan.status === 'draft') ??
      candidates.find(plan => plan.status === 'paused')
    );
  },

  tasksForPlan(planId) {
    return get().tasks.filter(task => task.planId === planId);
  },

  clearError() {
    set({lastError: null});
  },
}));

export default useHostedStore;
