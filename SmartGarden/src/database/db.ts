/**
 * 智慧花园 — SQLite 数据库初始化模块
 * ====================================
 * 职责：
 *   - 数据库连接管理（单例模式）
 *   - Phase 1 三张核心表的 DDL（user / garden / feedback）
 *   - Phase 2 提醒表（reminder）DDL
 *   - 第 1 单元托管缓存两张表（hosted_plan / hosted_task，v2 新增）
 *
 * 使用方式：
 *   const db = await getDatabase();         // 获取连接（首次自动建表）
 *   const [rows] = await db.executeSql(...); // 执行查询
 *
 * SQLite 库: react-native-quick-sqlite
 * 本模块封装了 executeSql 适配层，使 Repositories 层无需关心底层库差异。
 */

import logger from '../services/LoggerService';
import {open, type QuickSQLiteConnection} from 'react-native-quick-sqlite';

// ━━━━━ 常量 ━━━━━

const DB_NAME = 'smart_garden.db';
// v2：新增托管计划/检查结果缓存表（hosted_plan / hosted_task）
const DB_VERSION = 2;

// ━━━━━ 类型定义 ━━━━━

/**
 * 适配后的结果集行接口，与 react-native-sqlite-storage 风格兼容。
 */
export interface SqlResult {
  insertId?: number;
  rowsAffected: number;
  rows: {
    length: number;
    raw(): any[];
    item(idx: number): any;
  };
}

/**
 * 适配后的数据库接口（供 Repositories 层使用）。
 */
export interface SqliteDatabaseAdapter {
  executeSql(sql: string, params?: any[]): Promise<SqlResult[]>;
  close(): void;
}

// ━━━━━ 适配层 ━━━━━

/**
 * 将 react-native-quick-sqlite 的 API 适配为 Repository 层期望的 executeSql 接口。
 */
function createAdapter(rawDb: QuickSQLiteConnection): SqliteDatabaseAdapter {
  return {
    executeSql: async (sql: string, params?: any[]) => {
      try {
        const result = await rawDb.executeAsync(sql, params);

        const rowsArray = result.rows?._array ?? [];

        return [
          {
            insertId: result.insertId ?? undefined,
            rowsAffected: result.rowsAffected ?? 0,
            rows: {
              length: rowsArray.length,
              raw: () => rowsArray,
              item: (idx: number) => rowsArray[idx],
            },
          },
        ];
      } catch (error) {
        logger.error('DB', 'SQL 执行失败:', sql.slice(0, 80), error);
        throw error;
      }
    },
    close: () => {
      rawDb.close();
    },
  };
}

// ━━━━━ 数据库单例 ━━━━━

let db: SqliteDatabaseAdapter | null = null;

// ━━━━━ DDL 语句 ━━━━━

const DDL_CREATE_TABLES = `-- ============================================================
-- 智慧花园 SQLite 建表脚本
-- 版本: v1.0 | Phase 1
-- 兼容: SQLite 3.x
-- ============================================================

-- -----------------------------------------------------------
-- 1. 用户表（免注册设计）
-- -----------------------------------------------------------
CREATE TABLE IF NOT EXISTS user (
    userId        TEXT    NOT NULL PRIMARY KEY,
    createdAt     TEXT    NOT NULL,
    phone         TEXT    NULL,
    passwordHash  TEXT    NULL,
    nickname      TEXT    NOT NULL DEFAULT '花友',
    avatarPath    TEXT    NULL
);

-- -----------------------------------------------------------
-- 2. 花园表（我的花卉收藏）
-- -----------------------------------------------------------
CREATE TABLE IF NOT EXISTS garden (
    gardenId      INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    userId        TEXT    NOT NULL,
    flowerId      INTEGER NOT NULL,
    customName    TEXT    NULL,
    location      TEXT    NULL,
    addedDate     TEXT    NULL,
    photoPath     TEXT    NULL,
    createdAt     TEXT    NOT NULL DEFAULT (datetime('now','localtime')),
    updatedAt     TEXT    NOT NULL DEFAULT (datetime('now','localtime')),
    FOREIGN KEY (userId) REFERENCES user(userId)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_garden_user_flower
    ON garden(userId, flowerId, customName);

CREATE INDEX IF NOT EXISTS idx_garden_userId
    ON garden(userId);

-- -----------------------------------------------------------
-- 3. 识别纠错反馈表
-- -----------------------------------------------------------
CREATE TABLE IF NOT EXISTS feedback (
    id             INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    userId         TEXT    NOT NULL,
    imageHash      TEXT    NOT NULL,
    yoloResult     TEXT    NOT NULL,
    confidence     REAL    NOT NULL,
    userCorrection TEXT    NOT NULL,
    timestamp      TEXT    NOT NULL,
    source         TEXT    NOT NULL DEFAULT 'yolov11',
    synced         INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY (userId) REFERENCES user(userId)
);

CREATE INDEX IF NOT EXISTS idx_feedback_hash
    ON feedback(imageHash);

-- -----------------------------------------------------------
-- 4. 托管计划缓存（v2 新增，第 1 单元）
--    服务端是唯一事实来源；这里只做「离线也能看到上次同步内容」的兜底缓存。
-- -----------------------------------------------------------
CREATE TABLE IF NOT EXISTS hosted_plan (
    planId               TEXT    NOT NULL PRIMARY KEY,
    familyId             TEXT    NOT NULL,
    plantId              TEXT    NOT NULL,
    planVersion          INTEGER NOT NULL,
    timezone             TEXT    NOT NULL,
    startAt              TEXT    NOT NULL,
    endAt                TEXT    NOT NULL,
    nextCheckAt          TEXT    NOT NULL,
    checkIntervalMinutes INTEGER NOT NULL,
    status               TEXT    NOT NULL,
    source               TEXT    NOT NULL,
    createdAt            TEXT    NOT NULL,
    updatedAt            TEXT    NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_hosted_plan_plantId
    ON hosted_plan(plantId);

-- -----------------------------------------------------------
-- 5. 检查结果缓存（v2 新增，第 1 单元）
--    evidence 存 JSON 文本：单条最多几条依据，拆第三张表收益很低。
-- -----------------------------------------------------------
CREATE TABLE IF NOT EXISTS hosted_task (
    taskId       TEXT    NOT NULL PRIMARY KEY,
    planId       TEXT    NOT NULL,
    plantId      TEXT    NOT NULL,
    checkId      TEXT    NOT NULL,
    status       TEXT    NOT NULL,
    branch       TEXT    NOT NULL,
    reason       TEXT    NOT NULL,
    evidenceJson TEXT    NOT NULL,
    scheduledAt  TEXT    NOT NULL,
    checkedAt    TEXT    NULL,
    source       TEXT    NOT NULL,
    createdAt    TEXT    NOT NULL,
    updatedAt    TEXT    NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_hosted_task_planId
    ON hosted_task(planId);
CREATE INDEX IF NOT EXISTS idx_hosted_task_plantId
    ON hosted_task(plantId);
`;

// Phase 2 提醒表 DDL（Day41-42）
// 单独抽出常量，使 getDatabase() 的逐条执行数组与文档字符串保持同源、避免漂移。
const DDL_REMINDER_TABLE = `CREATE TABLE IF NOT EXISTS reminder (
    reminderId      INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    userId          TEXT    NOT NULL,
    gardenId        INTEGER NOT NULL,
    type            TEXT    NOT NULL,
    frequency       TEXT    NOT NULL,
    intervalValue   INTEGER NULL,
    daysOfWeek      TEXT    NULL,
    dayOfMonth      INTEGER NULL,
    time            TEXT    NOT NULL,
    nextRemindTime  TEXT    NOT NULL,
    notificationId  TEXT    NULL,
    lastTriggeredAt TEXT    NULL,
    title           TEXT    NULL,
    note            TEXT    NULL,
    enabled         INTEGER NOT NULL DEFAULT 1,
    createdAt       TEXT    NOT NULL,
    updatedAt       TEXT    NOT NULL,
    FOREIGN KEY (userId)   REFERENCES user(userId),
    FOREIGN KEY (gardenId) REFERENCES garden(gardenId)
)`;

const DDL_REMINDER_INDEXES = [
  `CREATE INDEX IF NOT EXISTS idx_reminder_userId
     ON reminder(userId)`,
  `CREATE INDEX IF NOT EXISTS idx_reminder_gardenId
     ON reminder(userId, gardenId)`,
  `CREATE INDEX IF NOT EXISTS idx_reminder_nextRemindTime
     ON reminder(enabled, nextRemindTime)`,
];

// ━━━━━ 托管缓存表（v2，可被单独补建） ━━━━━

/**
 * 两张托管缓存表的全部建表语句。
 *
 * 单独抽出来是因为它必须能被**重复执行**：Fast Refresh 会复用 `db` 单例，
 * 而建表只在首次 `open` 时跑过一次——此时若代码已经加了新表，
 * 旧连接上仍然没有它们（表现为 `no such table: hosted_task`）。
 * `ensureHostedSchema()` 就是给这种场景补建用的。
 */
const HOSTED_TABLE_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS hosted_plan (
    planId TEXT NOT NULL PRIMARY KEY,
    familyId TEXT NOT NULL,
    plantId TEXT NOT NULL,
    planVersion INTEGER NOT NULL,
    timezone TEXT NOT NULL,
    startAt TEXT NOT NULL,
    endAt TEXT NOT NULL,
    nextCheckAt TEXT NOT NULL,
    checkIntervalMinutes INTEGER NOT NULL,
    status TEXT NOT NULL,
    source TEXT NOT NULL,
    createdAt TEXT NOT NULL,
    updatedAt TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_hosted_plan_plantId ON hosted_plan(plantId)`,
  `CREATE TABLE IF NOT EXISTS hosted_task (
    taskId TEXT NOT NULL PRIMARY KEY,
    planId TEXT NOT NULL,
    plantId TEXT NOT NULL,
    checkId TEXT NOT NULL,
    status TEXT NOT NULL,
    branch TEXT NOT NULL,
    reason TEXT NOT NULL,
    evidenceJson TEXT NOT NULL,
    scheduledAt TEXT NOT NULL,
    checkedAt TEXT NULL,
    source TEXT NOT NULL,
    createdAt TEXT NOT NULL,
    updatedAt TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_hosted_task_planId ON hosted_task(planId)`,
  `CREATE INDEX IF NOT EXISTS idx_hosted_task_plantId ON hosted_task(plantId)`,
] as const;

// ━━━━━ 公开 API ━━━━━

/**
 * 补建托管缓存表（幂等）。
 *
 * 只跑两张托管表的 CREATE IF NOT EXISTS，不动 Phase 1 的三张表。
 * 缓存读写遇到 `no such table` 时调用它再重试一次。
 */
export async function ensureHostedSchema(): Promise<void> {
  const database = await getDatabase();
  for (const sql of HOSTED_TABLE_STATEMENTS) {
    await database.executeSql(sql);
  }
  logger.info('DB', '托管缓存表已确保存在 (hosted_plan / hosted_task)');
}

/**
 * 获取数据库实例（单例模式）。
 * 首次调用时自动执行 DDL 建表。
 *
 * @returns 适配后的数据库实例
 */
export async function getDatabase(): Promise<SqliteDatabaseAdapter> {
  if (db) return db;

  try {
    const rawDb = open({name: DB_NAME});
    db = createAdapter(rawDb);

    // 逐条执行建表（CREATE TABLE IF NOT EXISTS 支持重复执行）
    const cmds = [
      `CREATE TABLE IF NOT EXISTS user (
        userId TEXT NOT NULL PRIMARY KEY,
        createdAt TEXT NOT NULL,
        phone TEXT NULL,
        passwordHash TEXT NULL,
        nickname TEXT NOT NULL DEFAULT '花友',
        avatarPath TEXT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS garden (
        gardenId INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
        userId TEXT NOT NULL,
        flowerId INTEGER NOT NULL,
        customName TEXT NULL,
        location TEXT NULL,
        addedDate TEXT NULL,
        photoPath TEXT NULL,
        createdAt TEXT NOT NULL DEFAULT (datetime('now','localtime')),
        updatedAt TEXT NOT NULL DEFAULT (datetime('now','localtime')),
        FOREIGN KEY (userId) REFERENCES user(userId)
      )`,
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_garden_user_flower ON garden(userId, flowerId, customName)`,
      `CREATE INDEX IF NOT EXISTS idx_garden_userId ON garden(userId)`,
      `CREATE TABLE IF NOT EXISTS feedback (
        id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
        userId TEXT NOT NULL,
        imageHash TEXT NOT NULL,
        yoloResult TEXT NOT NULL,
        confidence REAL NOT NULL,
        userCorrection TEXT NOT NULL,
        timestamp TEXT NOT NULL,
        source TEXT NOT NULL DEFAULT 'yolov11',
        synced INTEGER NOT NULL DEFAULT 0,
        FOREIGN KEY (userId) REFERENCES user(userId)
      )`,
      `CREATE INDEX IF NOT EXISTS idx_feedback_hash ON feedback(imageHash)`,
      DDL_REMINDER_TABLE,
      ...DDL_REMINDER_INDEXES,
      ...HOSTED_TABLE_STATEMENTS,
    ];
    for (const sql of cmds) {
      await db.executeSql(sql);
    }

    logger.info('DB', `已初始化: ${DB_NAME} (v${DB_VERSION})`);
    return db;
  } catch (error) {
    logger.error('DB', '数据库初始化失败:', error);
    throw error;
  }
}

/**
 * 获取内联 DDL 语句（用于单元测试或手动执行）。
 *
 * 各部分自带/不带结尾分号不一，这里统一去掉后再用 ';' 拼接，
 * 避免出现 ';;' 空语句。
 */
export function getDDL(): string {
  return (
    [DDL_CREATE_TABLES, DDL_REMINDER_TABLE, ...DDL_REMINDER_INDEXES]
      .map(stmt => stmt.trim().replace(/;+$/, ''))
      .join(';\n') + ';'
  );
}

/**
 * 重置数据库（仅开发/测试用）。
 * 删除所有表并重新创建。
 */
export async function resetDatabase(): Promise<void> {
  if (!db) return;

  try {
    await db.executeSql(
      'DROP TABLE IF EXISTS reminder;\n' +
      'DROP TABLE IF EXISTS hosted_task;\n' +
      'DROP TABLE IF EXISTS hosted_plan;\n' +
      'DROP TABLE IF EXISTS feedback;\n' +
      'DROP TABLE IF EXISTS garden;\n' +
      'DROP TABLE IF EXISTS user;',
    );
    await db.executeSql(getDDL());
    logger.info('DB', '数据库已重置');
  } catch (error) {
    logger.error('DB', '数据库重置失败:', error);
    throw error;
  }
}

/**
 * 关闭数据库连接。
 */
export function closeDatabase(): void {
  if (!db) return;
  try {
    db.close();
    db = null;
    logger.info('DB', '数据库连接已关闭');
  } catch (error) {
    logger.error('DB', '关闭数据库失败:', error);
    throw error;
  }
}
