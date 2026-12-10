/**
 * 智慧花园 — 托管计划 / 检查结果本地缓存
 * ======================================
 * 职责：
 *   - 把托管服务的计划与检查结果落 SQLite（hosted_plan / hosted_task 两张表）
 *   - 服务不可达（换网络、服务重启、出门）时，让首页与任务详情仍能看到上次同步内容
 *
 * 设计约束：
 *   1. **服务端是唯一事实来源**。缓存只用于展示，命中缓存的内容一律视为 stale，
 *      界面必须显式提示「离线缓存」，不能让用户误以为是实时数据。
 *   2. 写入是「整表替换」语义（先 DELETE 再批量 INSERT）：服务端一次返回全量列表，
 *      增量合并会留下服务端已删除的幽灵记录。
 *   3. evidence 存 JSON 文本列（evidenceJson）：一条检查的依据只有几条，
 *      拆第三张表的收益远低于多一次 JOIN 的成本。
 *
 * 使用方式：
 *   const cache = new HostedCacheRepository();
 *   await cache.savePlans(plans);          // 同步成功后写入
 *   const plans = await cache.findAllPlans(); // 拉取失败时兜底
 */

import {ensureHostedSchema, getDatabase, SqliteDatabaseAdapter, SqlResult} from './db';
import logger from '../services/LoggerService';

import type {Evidence, HostedPlan, HostedTask} from '../api/types';

// ━━━━━ 列定义（与 db.ts 的 DDL 保持同序） ━━━━━

const PLAN_COLUMNS = [
  'planId',
  'familyId',
  'plantId',
  'planVersion',
  'timezone',
  'startAt',
  'endAt',
  'nextCheckAt',
  'checkIntervalMinutes',
  'status',
  'source',
  'createdAt',
  'updatedAt',
] as const;

const TASK_COLUMNS = [
  'taskId',
  'planId',
  'plantId',
  'checkId',
  'status',
  'branch',
  'reason',
  'evidenceJson',
  'scheduledAt',
  'checkedAt',
  'source',
  'createdAt',
  'updatedAt',
] as const;

const PLAN_INSERT_SQL = `INSERT OR REPLACE INTO hosted_plan (${PLAN_COLUMNS.join(', ')})
       VALUES (${PLAN_COLUMNS.map(() => '?').join(', ')})`;
const TASK_INSERT_SQL = `INSERT OR REPLACE INTO hosted_task (${TASK_COLUMNS.join(', ')})
       VALUES (${TASK_COLUMNS.map(() => '?').join(', ')})`;

// ━━━━━ 行 <-> 对象映射 ━━━━━

function planToParams(plan: HostedPlan): unknown[] {
  return [
    plan.planId,
    plan.familyId,
    plan.plantId,
    plan.planVersion,
    plan.timezone,
    plan.startAt,
    plan.endAt,
    plan.nextCheckAt,
    plan.checkIntervalMinutes,
    plan.status,
    plan.source,
    plan.createdAt,
    plan.updatedAt,
  ];
}

function rowToPlan(row: any): HostedPlan {
  return {
    planId: row.planId,
    familyId: row.familyId,
    plantId: row.plantId,
    planVersion: row.planVersion,
    timezone: row.timezone,
    startAt: row.startAt,
    endAt: row.endAt,
    nextCheckAt: row.nextCheckAt,
    checkIntervalMinutes: row.checkIntervalMinutes,
    status: row.status,
    source: row.source,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function taskToParams(task: HostedTask): unknown[] {
  return [
    task.taskId,
    task.planId,
    task.plantId,
    task.checkId,
    task.status,
    task.branch,
    task.reason,
    JSON.stringify(task.evidence ?? []),
    task.scheduledAt,
    task.checkedAt,
    task.source,
    task.createdAt,
    task.updatedAt,
  ];
}

function parseEvidence(json: string | null): Evidence[] {
  if (!json) {
    return [];
  }
  try {
    const parsed = JSON.parse(json);
    return Array.isArray(parsed) ? (parsed as Evidence[]) : [];
  } catch {
    // 缓存里的脏数据不能让任务详情整页崩掉
    logger.warn('HostedCache', '依据 JSON 解析失败，按空处理');
    return [];
  }
}

function rowToTask(row: any): HostedTask {
  return {
    taskId: row.taskId,
    planId: row.planId,
    plantId: row.plantId,
    checkId: row.checkId,
    status: row.status,
    branch: row.branch,
    reason: row.reason,
    evidence: parseEvidence(row.evidenceJson),
    scheduledAt: row.scheduledAt,
    checkedAt: row.checkedAt ?? null,
    source: row.source,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function rowsOf(resultSets: SqlResult[]): any[] {
  const [resultSet] = resultSets;
  return resultSet ? resultSet.rows.raw() : [];
}

// ━━━━━ schema 兜底 ━━━━━

function isMissingTable(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return message.toLowerCase().includes('no such table');
}

/**
 * 执行缓存读写；遇到「表不存在」先补建 schema 再重试一次。
 *
 * 触发场景（都不是服务端问题）：
 *   1. Fast Refresh 复用了旧的 `db` 单例，建表只在首次 open 时跑过一次；
 *   2. 用户从 v1 升级到 v2，旧连接先于新 DDL 建立。
 * 命中后补建再重试，避免整块缓存能力因为一次时序问题永久失效。
 */
async function withHostedSchema<T>(
  run: (database: SqliteDatabaseAdapter) => Promise<T>,
): Promise<T> {
  const database = await getDatabase();
  try {
    return await run(database);
  } catch (error) {
    if (!isMissingTable(error)) {
      throw error;
    }
    logger.warn('HostedCache', '缓存表缺失，补建 schema 后重试一次');
    await ensureHostedSchema();
    return run(database);
  }
}

// ━━━━━ HostedCacheRepository ━━━━━

export class HostedCacheRepository {
  // ─── 计划 ───

  /** 单条写入（草案创建 / 启用 / 暂停后即时落盘，避免下次冷启动丢状态） */
  async savePlan(plan: HostedPlan): Promise<void> {
    await withHostedSchema(async db => {
      await db.executeSql(PLAN_INSERT_SQL, planToParams(plan));
    });
  }

  /** 整表替换：列表拉取成功后调用 */
  async savePlans(plans: HostedPlan[]): Promise<void> {
    await withHostedSchema(async db => {
      await db.executeSql('DELETE FROM hosted_plan');
      for (const plan of plans) {
        await db.executeSql(PLAN_INSERT_SQL, planToParams(plan));
      }
    });
  }

  async findAllPlans(): Promise<HostedPlan[]> {
    const rows = await withHostedSchema(db =>
      db.executeSql('SELECT * FROM hosted_plan').then(rowsOf),
    );
    return rows.map(rowToPlan);
  }

  async findPlanByPlantId(plantId: string): Promise<HostedPlan | null> {
    const rows = await withHostedSchema(db =>
      db.executeSql('SELECT * FROM hosted_plan WHERE plantId = ?', [plantId]).then(rowsOf),
    );
    return rows.length > 0 ? rowToPlan(rows[0]) : null;
  }

  // ─── 检查结果 ───

  /** 整表替换：任务列表拉取成功后调用 */
  async saveTasks(tasks: HostedTask[]): Promise<void> {
    await withHostedSchema(async db => {
      await db.executeSql('DELETE FROM hosted_task');
      for (const task of tasks) {
        await db.executeSql(TASK_INSERT_SQL, taskToParams(task));
      }
    });
  }

  /**
   * 全部缓存的检查结果，按计划时间倒序。
   * 排序放在 JS 里做：缓存量级只有几十条，省掉 SQL 的 ORDER BY 方言差异。
   */
  async findAllTasks(): Promise<HostedTask[]> {
    const rows = await withHostedSchema(db =>
      db.executeSql('SELECT * FROM hosted_task').then(rowsOf),
    );
    return rows
      .map(rowToTask)
      .sort((a, b) => Date.parse(b.scheduledAt) - Date.parse(a.scheduledAt));
  }

  async findTasksByPlanId(planId: string): Promise<HostedTask[]> {
    const rows = await withHostedSchema(db =>
      db.executeSql('SELECT * FROM hosted_task WHERE planId = ?', [planId]).then(rowsOf),
    );
    return rows
      .map(rowToTask)
      .sort((a, b) => Date.parse(b.scheduledAt) - Date.parse(a.scheduledAt));
  }

  /** 清空缓存（退出托管 / 切换用户 / 调试用） */
  async clear(): Promise<void> {
    await withHostedSchema(async db => {
      await db.executeSql('DELETE FROM hosted_task');
      await db.executeSql('DELETE FROM hosted_plan');
    });
  }
}

export default HostedCacheRepository;
