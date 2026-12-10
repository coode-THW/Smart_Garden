/**
 * 托管服务的 Mock 样例数据
 *
 * 必须与 docs/单元1接口契约.md 第 3 节逐字一致：B 的服务端测试与本文件共用同一组样例，
 * 任何一端改了这里，另一方要在同一天跟进（Day 7 联调就是比对这两份）。
 *
 * 用途：Day 2 起不连服务端也能走完「花园 → 开启托管 → 预览 → 启用 → 首页出现持续关注」。
 */

import type {Evidence, HostedPlan, HostedTask} from './types';

export const MOCK_FAMILY_ID = 'fam_demo';
export const MOCK_PLANT_ID = 'plant_7f3a91';

/** 契约 3.1：一盆三天托管（进行中） */
export const MOCK_ACTIVE_PLAN: HostedPlan = {
  familyId: MOCK_FAMILY_ID,
  plantId: MOCK_PLANT_ID,
  planId: 'plan_9c1e02',
  planVersion: 1,
  timezone: 'Asia/Shanghai',
  startAt: '2026-12-11T01:00:00Z',
  endAt: '2026-12-14T01:00:00Z',
  nextCheckAt: '2026-12-11T07:00:00Z',
  checkIntervalMinutes: 360,
  status: 'active',
  source: 'mock',
  createdAt: '2026-12-10T12:00:00Z',
  updatedAt: '2026-12-10T12:00:00Z',
};

/** 草案态计划：用在计划编辑页的预览，避免每次进页面都新建 */
export const MOCK_DRAFT_PLAN: HostedPlan = {
  ...MOCK_ACTIVE_PLAN,
  planId: 'plan_draft01',
  planVersion: 1,
  nextCheckAt: '',
  status: 'draft',
};

/** 契约 3.2：继续观察分支的检查依据 */
export const MOCK_OBSERVE_EVIDENCE: Evidence[] = [
  {
    refType: 'reading',
    refId: 'rd_88a1',
    kind: 'soil_moisture',
    label: '土壤湿度 18%',
    value: 18,
    unit: '%',
    occurredAt: null,
    measuredAt: '2026-12-11T06:40:00Z',
    validUntil: '2026-12-11T08:40:00Z',
  },
  {
    refType: 'event',
    refId: 'evt_22c0',
    kind: 'watering',
    label: '12 小时前浇过水',
    value: null,
    unit: null,
    occurredAt: '2026-12-10T18:30:00Z',
    measuredAt: null,
    validUntil: null,
  },
  {
    refType: 'device',
    refId: 'dev_01',
    kind: 'online',
    label: '模拟设备在线',
    value: null,
    unit: null,
    occurredAt: null,
    measuredAt: '2026-12-11T06:40:00Z',
    validUntil: null,
  },
];

/** 契约 3.3：读数过期 → 人工待办分支的检查依据 */
export const MOCK_STALE_EVIDENCE: Evidence[] = [
  {
    refType: 'reading',
    refId: 'rd_88a2',
    kind: 'soil_moisture',
    label: '读数已过期（测量于 6 小时前）',
    value: 21,
    unit: '%',
    occurredAt: null,
    measuredAt: '2026-12-11T01:10:00Z',
    validUntil: '2026-12-11T03:10:00Z',
  },
  {
    refType: 'device',
    refId: 'dev_01',
    kind: 'online',
    label: '模拟设备离线',
    value: null,
    unit: null,
    occurredAt: null,
    measuredAt: '2026-12-11T01:10:00Z',
    validUntil: null,
  },
];

export const MOCK_TASK_OBSERVE: HostedTask = {
  taskId: 'task_4b21',
  planId: 'plan_9c1e02',
  plantId: MOCK_PLANT_ID,
  checkId: 'check_9c1e02_20261211T0700Z',
  status: 'done',
  branch: 'observe',
  reason: '土壤偏干但 12 小时前浇过水，安排下次复查',
  evidence: MOCK_OBSERVE_EVIDENCE,
  scheduledAt: '2026-12-11T07:00:00Z',
  checkedAt: '2026-12-11T07:00:04Z',
  source: 'mock',
  createdAt: '2026-12-11T07:00:00Z',
  updatedAt: '2026-12-11T07:00:04Z',
};

export const MOCK_TASK_MANUAL_TODO: HostedTask = {
  taskId: 'task_5c33',
  planId: 'plan_9c1e02',
  plantId: MOCK_PLANT_ID,
  checkId: 'check_9c1e02_20261211T0100Z',
  status: 'done',
  branch: 'manual_todo',
  reason: '最近读数已过期，无法判断土壤湿度',
  evidence: MOCK_STALE_EVIDENCE,
  scheduledAt: '2026-12-11T01:00:00Z',
  checkedAt: '2026-12-11T01:00:06Z',
  source: 'mock',
  createdAt: '2026-12-11T01:00:00Z',
  updatedAt: '2026-12-11T01:00:06Z',
};

/** 第 1 单元「等待确认」是空态占位，故意不放 confirm_needed 任务 */
export const MOCK_TASKS: HostedTask[] = [MOCK_TASK_OBSERVE, MOCK_TASK_MANUAL_TODO];

export const MOCK_PLANS: HostedPlan[] = [MOCK_ACTIVE_PLAN, MOCK_DRAFT_PLAN];
