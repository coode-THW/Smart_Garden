/**
 * 托管缓存仓库测试
 * ================
 * 用内存数组模拟 SQLite，验证：
 *   - 计划/任务写入后能按字段完整还原（数值、null、evidence 数组）
 *   - 写入是整表替换语义，不会残留服务端已删除的幽灵记录
 *   - 脏数据（evidence JSON 损坏）不炸，降级为空数组
 *
 * 真实的建表语句由 __tests__/database.test.ts 覆盖，这里只测映射与替换语义。
 */

import type {Evidence, HostedPlan, HostedTask} from '../../api/types';

// ━━━━━ SQLite 假实现 ━━━━━

jest.mock('../db', () => {
  const tables: Record<string, any[]> = {hosted_plan: [], hosted_task: []};

  const empty = () => [{rowsAffected: 0, rows: {length: 0, raw: () => [], item: () => null}}];

  // 模拟「表还没建」：命中时抛 quick-sqlite 的真实报错文案，
  // 供 ensureHostedSchema 的兜底重试路径使用。
  const missing = new Set<string>();
  const assertExists = (table: string) => {
    if (missing.has(table)) {
      throw new Error(`[react-native-quick-sqlite] SQL execution error: no such table: ${table}`);
    }
  };

  const adapter = {
    executeSql: async (sql: string, params: unknown[] = []) => {
      const statement = sql.replace(/\s+/g, ' ').trim();

      if (/^CREATE\s/i.test(statement)) {
        const created = /CREATE TABLE IF NOT EXISTS (\w+)/i.exec(statement);
        if (created) {
          missing.delete(created[1]);
        }
        return [{rowsAffected: 0, rows: {length: 0, raw: () => [], item: () => null}}];
      }

      const deleteMatch = /^DELETE FROM (\w+)$/i.exec(statement);
      if (deleteMatch) {
        const table = deleteMatch[1];
        assertExists(table);
        const affected = tables[table].length;
        tables[table] = [];
        return [{rowsAffected: affected, rows: {length: 0, raw: () => [], item: () => null}}];
      }

      const insertMatch = /^INSERT OR REPLACE INTO (\w+) \(([^)]*)\) VALUES \(([^)]*)\)$/i.exec(
        statement,
      );
      if (insertMatch) {
        const [, table, columnList] = insertMatch;
        assertExists(table);
        const columns = columnList.split(',').map(column => column.trim());
        const row: Record<string, unknown> = {};
        columns.forEach((column, index) => {
          row[column] = params[index] ?? null;
        });
        // 主键名：hosted_plan → planId，hosted_task → taskId
        const key = table === 'hosted_plan' ? 'planId' : 'taskId';
        const existingIndex = tables[table].findIndex(item => item[key] === row[key]);
        if (existingIndex === -1) {
          tables[table].push(row);
        } else {
          tables[table][existingIndex] = row;
        }
        return [{rowsAffected: 1, rows: {length: 0, raw: () => [], item: () => null}}];
      }

      const selectMatch = /^SELECT \* FROM (\w+)(?: WHERE (\w+) = \?)?$/i.exec(statement);
      if (selectMatch) {
        const [, table, column] = selectMatch;
        assertExists(table);
        const rows = column
          ? tables[table].filter(item => item[column] === params[0])
          : [...tables[table]];
        return [
          {
            rowsAffected: 0,
            rows: {
              length: rows.length,
              raw: () => rows,
              item: (index: number) => rows[index],
            },
          },
        ];
      }

      throw new Error(`Mock SQLite 未覆盖的语句: ${statement}`);
    },
    close: () => {},
  };

  return {
    getDatabase: async () => adapter,
    ensureHostedSchema: async () => {
      missing.delete('hosted_plan');
      missing.delete('hosted_task');
    },
    __tables: tables,
    __dropTable: (table: string) => missing.add(table),
    __reset: () => {
      tables.hosted_plan = [];
      tables.hosted_task = [];
      missing.clear();
    },
  };
});

const dbMock = jest.requireMock('../db') as {
  __tables: Record<string, any[]>;
  __dropTable: (table: string) => void;
  __reset: () => void;
};

// 被测模块必须在 jest.mock 之后引入
import {HostedCacheRepository} from '../hostedCacheRepository';

// ━━━━━ 夹具 ━━━━━

function buildEvidence(overrides: Partial<Evidence> = {}): Evidence {
  return {
    refType: 'event',
    refId: 'evt_1',
    kind: 'watering',
    label: '12 小时前浇过水',
    value: 12,
    unit: 'hour',
    occurredAt: '2026-12-10T19:00:00Z',
    measuredAt: null,
    validUntil: null,
    ...overrides,
  };
}

function buildPlan(overrides: Partial<HostedPlan> = {}): HostedPlan {
  return {
    familyId: 'family_test',
    plantId: 'plant_7f3a91',
    planId: 'plan_9c1e02',
    planVersion: 3,
    timezone: 'Asia/Shanghai',
    startAt: '2026-12-11T01:00:00Z',
    endAt: '2026-12-14T01:00:00Z',
    nextCheckAt: '2026-12-11T07:00:00Z',
    checkIntervalMinutes: 360,
    status: 'active',
    source: 'mock',
    createdAt: '2026-12-10T09:00:00Z',
    updatedAt: '2026-12-10T09:30:00Z',
    ...overrides,
  };
}

function buildTask(overrides: Partial<HostedTask> = {}): HostedTask {
  return {
    taskId: 'task_4b21',
    planId: 'plan_9c1e02',
    plantId: 'plant_7f3a91',
    checkId: 'check_20261211_0700',
    status: 'done',
    branch: 'observe',
    reason: '土壤湿度正常，建议继续观察',
    evidence: [buildEvidence()],
    scheduledAt: '2026-12-11T07:00:00Z',
    checkedAt: '2026-12-11T07:00:03Z',
    source: 'mock',
    createdAt: '2026-12-11T07:00:00Z',
    updatedAt: '2026-12-11T07:00:03Z',
    ...overrides,
  };
}

// ━━━━━ 用例 ━━━━━

describe('HostedCacheRepository', () => {
  let repo: HostedCacheRepository;

  beforeEach(() => {
    dbMock.__reset();
    repo = new HostedCacheRepository();
  });

  describe('计划缓存', () => {
    it('写入后按字段完整还原', async () => {
      const plan = buildPlan();
      await repo.savePlans([plan]);

      const restored = await repo.findAllPlans();

      expect(restored).toHaveLength(1);
      expect(restored[0]).toEqual(plan);
    });

    it('整表替换：第二次写入不残留旧计划', async () => {
      await repo.savePlans([buildPlan(), buildPlan({planId: 'plan_old', plantId: 'plant_old'})]);
      await repo.savePlans([buildPlan({planVersion: 4})]);

      const restored = await repo.findAllPlans();

      expect(restored).toHaveLength(1);
      expect(restored[0].planVersion).toBe(4);
      expect(restored.find(plan => plan.planId === 'plan_old')).toBeUndefined();
    });

    it('savePlan 按主键 upsert，不产生重复行', async () => {
      await repo.savePlan(buildPlan());
      await repo.savePlan(buildPlan({planVersion: 5, status: 'paused', checkIntervalMinutes: 5}));

      const restored = await repo.findAllPlans();

      expect(restored).toHaveLength(1);
      expect(restored[0].planVersion).toBe(5);
      expect(restored[0].status).toBe('paused');
    });

    it('findPlanByPlantId 命中返回计划，未命中返回 null', async () => {
      await repo.savePlans([buildPlan()]);

      await expect(repo.findPlanByPlantId('plant_7f3a91')).resolves.toMatchObject({
        planId: 'plan_9c1e02',
      });
      await expect(repo.findPlanByPlantId('plant_unknown')).resolves.toBeNull();
    });
  });

  describe('检查结果缓存', () => {
    it('写入后按计划时间倒序返回，evidence 完整还原', async () => {
      const older = buildTask({
        taskId: 'task_older',
        scheduledAt: '2026-12-10T07:00:00Z',
        evidence: [buildEvidence({refType: 'reading', refId: 'rd_1', kind: 'soil_moisture'})],
      });
      const newer = buildTask({taskId: 'task_newer', scheduledAt: '2026-12-11T07:00:00Z'});

      await repo.saveTasks([older, newer]);
      const restored = await repo.findAllTasks();

      expect(restored.map(task => task.taskId)).toEqual(['task_newer', 'task_older']);
      expect(restored[1].evidence[0]).toEqual(older.evidence[0]);
      expect(restored[1].evidence[0].refType).toBe('reading');
    });

    it('checkedAt 为 null（尚未执行）能原样还原', async () => {
      await repo.saveTasks([
        buildTask({taskId: 'task_pending', status: 'pending_check', checkedAt: null}),
      ]);

      const [task] = await repo.findAllTasks();

      expect(task.checkedAt).toBeNull();
      expect(task.status).toBe('pending_check');
    });

    it('findTasksByPlanId 只返回该计划的检查结果', async () => {
      await repo.saveTasks([
        buildTask({taskId: 'task_a', planId: 'plan_a'}),
        buildTask({taskId: 'task_b', planId: 'plan_b'}),
      ]);

      const restored = await repo.findTasksByPlanId('plan_a');

      expect(restored).toHaveLength(1);
      expect(restored[0].taskId).toBe('task_a');
    });

    it('evidence JSON 损坏时降级为空数组而不是抛错', async () => {
      dbMock.__tables.hosted_task = [
        {
          taskId: 'task_broken',
          planId: 'plan_1',
          plantId: 'plant_1',
          checkId: 'check_1',
          status: 'done',
          branch: 'observe',
          reason: '脏数据',
          evidenceJson: '{不是合法JSON',
          scheduledAt: '2026-12-11T07:00:00Z',
          checkedAt: null,
          source: 'mock',
          createdAt: '2026-12-11T07:00:00Z',
          updatedAt: '2026-12-11T07:00:00Z',
        },
      ];

      const [task] = await repo.findAllTasks();

      expect(task.evidence).toEqual([]);
      expect(task.reason).toBe('脏数据');
    });
  });

  describe('清空', () => {
    it('clear 同时清掉计划与检查结果', async () => {
      await repo.savePlans([buildPlan()]);
      await repo.saveTasks([buildTask()]);

      await repo.clear();

      await expect(repo.findAllPlans()).resolves.toEqual([]);
      await expect(repo.findAllTasks()).resolves.toEqual([]);
    });
  });

  describe('schema 兜底（Fast Refresh 复用旧连接 / v1 升级 v2）', () => {
    it('写入时表缺失，补建后重试一次，数据不丢', async () => {
      dbMock.__dropTable('hosted_task');

      await expect(
        repo.saveTasks([buildTask({taskId: 'task_recovered'})]),
      ).resolves.toBeUndefined();

      const restored = await repo.findAllTasks();
      expect(restored.map(task => task.taskId)).toEqual(['task_recovered']);
    });

    it('读取时表缺失，补建后返回空列表而不是抛错', async () => {
      dbMock.__dropTable('hosted_plan');

      await expect(repo.findAllPlans()).resolves.toEqual([]);
    });
  });
});
