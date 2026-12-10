/**
 * HostedTaskDetailScreen — 一次托管检查的详情
 *
 * 这是路线图第 1 单元验收里「重开 APP 能看到检查依据和下次检查时间」的落点：
 * 结论（reason）+ 判断依据（evidence，过期的读数要明说）+ 下次检查时间。
 * 第 1 单元只读，不做确认/拒绝（那是第 2 单元）。
 */

import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {ScrollView, StyleSheet, Text, TouchableOpacity, View, useColorScheme} from 'react-native';
import {Icon} from 'react-native-paper';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import DesignCard from '../components/DesignCard';
import StatusBadge from '../components/StatusBadge';
import {COLORS, RADIUS, SPACING, TYPOGRAPHY} from '../constants';
import hostedClient from '../api/hostedClient';
import {useHostedStore} from '../store/useHostedStore';

import type {HostedTaskDetailScreenProps} from '../navigation/types';
import type {HostedPlan, HostedTask, TaskBranch, TaskStatus} from '../api/types';

const BRANCH_LABEL: Record<TaskBranch, {text: string; variant: 'info' | 'warning' | 'error'}> = {
  observe: {text: '继续观察', variant: 'info'},
  manual_todo: {text: '人工待办', variant: 'warning'},
  confirm_needed: {text: '待确认', variant: 'error'},
};

const STATUS_LABEL: Record<TaskStatus, string> = {
  pending_check: '待检查',
  pending_confirm: '待确认',
  executing: '执行中',
  pending_verify: '待复核',
  done: '已完成',
  closed: '已关闭',
};

function pad(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}

function formatLocal(iso: string | null): string {
  if (!iso) {
    return '—';
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return '—';
  }
  return `${date.getMonth() + 1}月${date.getDate()}日 ${pad(date.getHours())}:${pad(
    date.getMinutes(),
  )}`;
}

function HostedTaskDetailScreen({
  route,
  navigation,
}: HostedTaskDetailScreenProps): React.JSX.Element {
  const {taskId} = route.params;
  const isDark = useColorScheme() === 'dark';
  const insets = useSafeAreaInsets();

  const textColor = isDark ? COLORS.textDark : COLORS.text;
  const secondaryColor = isDark ? COLORS.textSecondaryDark : COLORS.textSecondary;
  const pageBg = isDark ? COLORS.bgDark : COLORS.bg;
  const cardBg = isDark ? COLORS.cardDark : COLORS.card;
  const borderColor = isDark ? COLORS.borderDark : COLORS.border;

  const cachedTask = useHostedStore(state => state.tasks.find(task => task.taskId === taskId));
  const plans = useHostedStore(state => state.plans);

  const [task, setTask] = useState<HostedTask | null>(cachedTask ?? null);
  const [loading, setLoading] = useState(!cachedTask);

  useEffect(() => {
    let alive = true;
    if (cachedTask) {
      setTask(cachedTask);
      setLoading(false);
      return () => {
        alive = false;
      };
    }
    setLoading(true);
    hostedClient
      .getTask(taskId)
      .then(detail => {
        if (alive) {
          setTask(detail);
        }
      })
      .catch(() => {
        if (alive) {
          setTask(null);
        }
      })
      .finally(() => {
        if (alive) {
          setLoading(false);
        }
      });
    return () => {
      alive = false;
    };
  }, [taskId, cachedTask]);

  const plan: HostedPlan | undefined = useMemo(
    () => plans.find(item => item.planId === task?.planId),
    [plans, task?.planId],
  );

  const isStale = useCallback((validUntil: string | null): boolean => {
    if (!validUntil) {
      return false;
    }
    return Date.parse(validUntil) < Date.now();
  }, []);

  return (
    <View style={[styles.root, {backgroundColor: pageBg}]}>
      <View style={[styles.header, {paddingTop: insets.top + SPACING.sm}]}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.headerBtn}>
          <Icon source="chevron-left" size={24} color={textColor} />
        </TouchableOpacity>
        <Text style={[styles.headerTitle, {color: textColor}]}>托管详情</Text>
        <View style={styles.headerBtn} />
      </View>

      <ScrollView
        contentContainerStyle={[
          styles.scroll,
          {paddingBottom: insets.bottom + SPACING.xxl},
        ]}
        showsVerticalScrollIndicator={false}>
        {loading ? (
          <Text style={[styles.placeholder, {color: secondaryColor}]}>正在读取检查结果…</Text>
        ) : !task ? (
          <Text style={[styles.placeholder, {color: secondaryColor}]}>
            找不到这条检查结果，可能已被清理
          </Text>
        ) : (
          <>
            {/* 结论 */}
            <DesignCard padding={SPACING.xl} bg={cardBg} radius={RADIUS.xl}>
              <View style={styles.badgeRow}>
                <StatusBadge text={BRANCH_LABEL[task.branch].text} variant={BRANCH_LABEL[task.branch].variant} />
                <StatusBadge text={STATUS_LABEL[task.status]} variant="default" />
                {task.source === 'mock' ? <StatusBadge text="模拟数据" variant="warning" /> : null}
              </View>
              <Text style={[styles.reason, {color: textColor}]}>{task.reason}</Text>
              <View style={styles.kvRow}>
                <Text style={[styles.kvKey, {color: secondaryColor}]}>检查时间</Text>
                <Text style={[styles.kvValue, {color: textColor}]}>{formatLocal(task.checkedAt)}</Text>
              </View>
              <View style={styles.kvRow}>
                <Text style={[styles.kvKey, {color: secondaryColor}]}>下次检查</Text>
                <Text style={[styles.kvValue, {color: textColor}]}>
                  {plan?.nextCheckAt ? formatLocal(plan.nextCheckAt) : '待服务端安排'}
                </Text>
              </View>
            </DesignCard>

            {/* 判断依据 */}
            <DesignCard padding={SPACING.xl} bg={cardBg} radius={RADIUS.xl} style={styles.section}>
              <Text style={[styles.sectionLabel, {color: secondaryColor}]}>EVIDENCE</Text>
              <Text style={[styles.sectionTitle, {color: textColor}]}>判断依据</Text>
              {task.evidence.length === 0 ? (
                <Text style={[styles.placeholder, {color: secondaryColor}]}>这条结果没有附带依据</Text>
              ) : (
                task.evidence.map(item => {
                  const stale = isStale(item.validUntil);
                  return (
                    <View key={`${item.refType}-${item.refId}`} style={[styles.evidenceRow, {borderColor}]}>
                      <Icon
                        source={
                          item.refType === 'reading'
                            ? 'gauge'
                            : item.refType === 'event'
                            ? 'calendar-clock'
                            : 'access-point'
                        }
                        size={18}
                        color={item.refType === 'device' ? COLORS.info : COLORS.forest}
                      />
                      <View style={styles.evidenceBody}>
                        <Text style={[styles.evidenceLabel, {color: textColor}]}>{item.label}</Text>
                        <Text style={[styles.evidenceMeta, {color: secondaryColor}]}>
                          {item.measuredAt
                            ? `测量于 ${formatLocal(item.measuredAt)}`
                            : item.occurredAt
                            ? `发生于 ${formatLocal(item.occurredAt)}`
                            : '来源未知'}
                        </Text>
                      </View>
                      {stale ? <StatusBadge text="读数已过期" variant="error" /> : null}
                    </View>
                  );
                })
              )}
            </DesignCard>

            <Text style={[styles.footnote, {color: secondaryColor}]}>
              第 1 单元只展示检查结果，确认与执行操作在第 2 单元开放。
            </Text>
          </>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {flex: 1},
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.md,
    paddingBottom: SPACING.sm,
  },
  headerBtn: {width: 44, height: 44, alignItems: 'center', justifyContent: 'center'},
  headerTitle: {...TYPOGRAPHY.h3},
  scroll: {paddingHorizontal: SPACING.lg, gap: SPACING.md},
  section: {marginTop: SPACING.sm},
  sectionLabel: {
    fontSize: 10,
    letterSpacing: 1.2,
    fontWeight: '700',
    marginBottom: SPACING.xs,
  },
  sectionTitle: {...TYPOGRAPHY.h2, marginBottom: SPACING.md},
  badgeRow: {flexDirection: 'row', gap: SPACING.xs, flexWrap: 'wrap', marginBottom: SPACING.md},
  reason: {...TYPOGRAPHY.h3, lineHeight: 26, marginBottom: SPACING.md},
  kvRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: SPACING.xs,
    gap: SPACING.md,
  },
  kvKey: {fontSize: 13},
  kvValue: {fontSize: 13, fontWeight: '600'},
  evidenceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
    paddingVertical: SPACING.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  evidenceBody: {flex: 1},
  evidenceLabel: {fontSize: 14, fontWeight: '600'},
  evidenceMeta: {fontSize: 12, marginTop: 2},
  placeholder: {fontSize: 14, lineHeight: 22},
  footnote: {fontSize: 12, lineHeight: 18, marginTop: SPACING.sm},
});

export default HostedTaskDetailScreen;
