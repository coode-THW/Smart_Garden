/**
 * 托管服务客户端（mock 模式）行为测试
 *
 * 目的不是测 mock，而是把 docs/单元1接口契约.md 的约定钉住：
 * 幂等、乐观锁、状态流转、样例字段。B 的服务端要过同一组断言。
 */

import {
  createClientRequestId,
  hostedClient,
  isMockMode,
  normalizeApiError,
  toIsoSeconds,
} from '../hostedClient';
import {MOCK_ACTIVE_PLAN, MOCK_DRAFT_PLAN} from '../mockFixtures';

import type {CreatePlanDraftRequest, HostedPlan} from '../types';

const BASE_DRAFT: CreatePlanDraftRequest = {
  clientRequestId: 'req_test_1',
  plantId: 'plant_7f3a91',
  timezone: 'Asia/Shanghai',
  startAt: '2026-12-11T01:00:00Z',
  endAt: '2026-12-14T01:00:00Z',
  checkIntervalMinutes: 360,
};

describe('hostedClient · mock 模式', () => {
  beforeEach(() => {
    hostedClient.resetMock();
  });

  it('未配置服务地址时默认走 mock', () => {
    expect(isMockMode()).toBe(true);
  });

  it('契约样例：一盆三天托管为 active、v1、source=mock', async () => {
    const plan = await hostedClient.getPlan(MOCK_ACTIVE_PLAN.planId);
    expect(plan.status).toBe('active');
    expect(plan.planVersion).toBe(1);
    expect(plan.source).toBe('mock');
    expect(plan.timezone).toBe('Asia/Shanghai');
    expect(plan.nextCheckAt).toMatch(/Z$/);
  });

  it('建草案 → 启用：版本 +1 且写入 nextCheckAt', async () => {
    const draft = await hostedClient.createPlanDraft(BASE_DRAFT);
    expect(draft.status).toBe('draft');
    expect(draft.nextCheckAt).toBe('');

    const active = await hostedClient.activatePlan(draft.planId, {
      planVersion: draft.planVersion,
      clientRequestId: createClientRequestId(),
    });
    expect(active.status).toBe('active');
    expect(active.planVersion).toBe(draft.planVersion + 1);
    expect(active.nextCheckAt).toMatch(/Z$/);
  });

  it('同一 clientRequestId 重复提交只建一份计划', async () => {
    const first = await hostedClient.createPlanDraft(BASE_DRAFT);
    const second = await hostedClient.createPlanDraft(BASE_DRAFT);
    expect(second.planId).toBe(first.planId);
  });

  it('结束时间早于开始时间被拒', async () => {
    await expect(
      hostedClient.createPlanDraft({
        ...BASE_DRAFT,
        clientRequestId: 'req_test_bad_time',
        startAt: '2026-12-14T01:00:00Z',
        endAt: '2026-12-11T01:00:00Z',
      }),
    ).rejects.toMatchObject({code: 'VALIDATION_ERROR'});
  });

  it('planVersion 落后返回 PLAN_VERSION_CONFLICT', async () => {
    await expect(
      hostedClient.pausePlan(MOCK_ACTIVE_PLAN.planId, {
        planVersion: 99,
        clientRequestId: createClientRequestId(),
      }),
    ).rejects.toMatchObject({code: 'PLAN_VERSION_CONFLICT'});
  });

  it('暂停后清空 nextCheckAt，草案不能暂停', async () => {
    const paused = await hostedClient.pausePlan(MOCK_ACTIVE_PLAN.planId, {
      planVersion: MOCK_ACTIVE_PLAN.planVersion,
      clientRequestId: createClientRequestId(),
    });
    expect(paused.status).toBe('paused');
    expect(paused.nextCheckAt).toBe('');

    await expect(
      hostedClient.pausePlan(MOCK_DRAFT_PLAN.planId, {
        planVersion: MOCK_DRAFT_PLAN.planVersion,
        clientRequestId: createClientRequestId(),
      }),
    ).rejects.toMatchObject({code: 'PLAN_STATE_INVALID'});
  });

  it('任务列表带判断依据，按计划时间倒序', async () => {
    const {items, total} = await hostedClient.listTasks({planId: MOCK_ACTIVE_PLAN.planId});
    expect(total).toBe(items.length);
    expect(items.length).toBeGreaterThan(0);

    const [latest] = items as HostedPlan extends never ? never[] : typeof items;
    expect(latest.evidence.length).toBeGreaterThan(0);
    expect(latest.branch).toBe('observe');

    const times = items.map(task => Date.parse(task.scheduledAt));
    expect([...times].sort((a, b) => b - a)).toEqual(times);
  });

  it('任务详情能取到结论与依据', async () => {
    const {items} = await hostedClient.listTasks({planId: MOCK_ACTIVE_PLAN.planId});
    const detail = await hostedClient.getTask(items[0].taskId);
    expect(detail.reason).not.toBe('');
    expect(detail.evidence.some(item => item.refType === 'reading')).toBe(true);
  });
});

describe('hostedClient · 工具函数', () => {
  it('toIsoSeconds 去掉毫秒，与服务端输出同形态', () => {
    expect(toIsoSeconds(new Date('2026-12-11T07:00:04.123Z'))).toBe('2026-12-11T07:00:04Z');
  });

  it('normalizeApiError 保留业务错误码', () => {
    const original = {code: 'PLAN_NOT_FOUND', message: '计划不存在'};
    expect(normalizeApiError(original)).toBe(original);
  });

  it('normalizeApiError 把未知异常归一为 NETWORK_ERROR', () => {
    expect(normalizeApiError(new Error('boom')).code).toBe('NETWORK_ERROR');
  });

  it('createClientRequestId 带 req_ 前缀且不重复', () => {
    const a = createClientRequestId();
    const b = createClientRequestId();
    expect(a.startsWith('req_')).toBe(true);
    expect(a).not.toBe(b);
  });
});
