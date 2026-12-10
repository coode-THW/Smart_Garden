/**
 * HostedCareSection — 首页的「持续关注」区块
 *
 * 只读展示托管中的花与最近一次检查结论；服务不可用时显示最后一次成功数据 + 状态提示，
 * 不解锁任何写操作（确认/执行在第 2 单元）。
 */

import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  AppState,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useColorScheme,
  type AppStateStatus,
} from 'react-native';
import {Icon} from 'react-native-paper';
import {useNavigation} from '@react-navigation/native';
import type {CompositeNavigationProp} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';

import DesignCard from './DesignCard';
import StatusBadge from './StatusBadge';
import {COLORS, RADIUS, SPACING, TYPOGRAPHY} from '../constants';
import {GardenService, type GardenEntry} from '../services/GardenService';
import {useHostedStore} from '../store/useHostedStore';

import type {MainTabParamList, RootStackParamList} from '../navigation/types';
import type {HostedPlan, HostedTask, TaskBranch} from '../api/types';
import type {BottomTabNavigationProp} from '@react-navigation/bottom-tabs';

type Nav = CompositeNavigationProp<
  BottomTabNavigationProp<MainTabParamList>,
  NativeStackNavigationProp<RootStackParamList>
>;

const BRANCH_BADGE: Record<TaskBranch, {text: string; variant: 'info' | 'warning' | 'error'}> = {
  observe: {text: '继续观察', variant: 'info'},
  manual_todo: {text: '人工待办', variant: 'warning'},
  confirm_needed: {text: '待确认', variant: 'error'},
};

function pad(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}

function formatLocal(iso: string | null): string {
  if (!iso) {
    return '待安排';
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return '待安排';
  }
  return `${date.getMonth() + 1}月${date.getDate()}日 ${pad(date.getHours())}:${pad(
    date.getMinutes(),
  )}`;
}

/** plant_g12 → 12，用于回查本地花园名称 */
function gardenIdFromPlantId(plantId: string): number | null {
  const match = /^plant_g(\d+)$/.exec(plantId);
  return match ? Number(match[1]) : null;
}

function HostedCareSection(): React.JSX.Element {
  const isDark = useColorScheme() === 'dark';
  const navigation = useNavigation<Nav>();

  const textColor = isDark ? COLORS.textDark : COLORS.text;
  const secondaryColor = isDark ? COLORS.textSecondaryDark : COLORS.textSecondary;
  const cardBg = isDark ? COLORS.cardDark : COLORS.card;
  const borderColor = isDark ? COLORS.borderDark : COLORS.border;

  const plans = useHostedStore(state => state.plans);
  const tasks = useHostedStore(state => state.tasks);
  const loadingPlans = useHostedStore(state => state.loadingPlans);
  const lastSyncedAt = useHostedStore(state => state.lastSyncedAt);
  const lastError = useHostedStore(state => state.lastError);
  const isStale = useHostedStore(state => state.isStale);
  const loadOverview = useHostedStore(state => state.loadOverview);

  const [entries, setEntries] = useState<GardenEntry[]>([]);
  const lastSyncedRef = useRef<string | null>(lastSyncedAt);

  useEffect(() => {
    lastSyncedRef.current = lastSyncedAt;
  }, [lastSyncedAt]);

  useEffect(() => {
    loadOverview();
    GardenService.getInstance()
      .getMyGarden()
      .then(setEntries)
      .catch(() => setEntries([]));
  }, [loadOverview]);

  // 前台恢复：距上次同步超过 60 秒才重新拉，避免频繁切 tab 反复请求
  useEffect(() => {
    const onChange = (next: AppStateStatus) => {
      if (next !== 'active') {
        return;
      }
      const last = lastSyncedRef.current;
      const stale = !last || Date.now() - Date.parse(last) > 60 * 1000;
      if (stale) {
        loadOverview();
      }
    };
    const subscription = AppState.addEventListener('change', onChange);
    return () => subscription.remove();
  }, [loadOverview]);

  const nameByPlantId = useMemo(() => {
    const map = new Map<string, string>();
    for (const entry of entries) {
      const gardenId = entry.garden.gardenId;
      if (typeof gardenId !== 'number') {
        continue;
      }
      map.set(
        `plant_g${gardenId}`,
        entry.garden.customName || entry.careGuide?.flowerName || `花园 #${gardenId}`,
      );
    }
    return map;
  }, [entries]);

  const activePlans = useMemo(
    () => plans.filter((plan: HostedPlan) => plan.status === 'active'),
    [plans],
  );

  const latestTaskOf = useCallback(
    (planId: string): HostedTask | undefined =>
      tasks
        .filter(task => task.planId === planId)
        .sort((a, b) => Date.parse(b.scheduledAt) - Date.parse(a.scheduledAt))[0],
    [tasks],
  );

  const openTask = useCallback(
    (task: HostedTask | undefined, plan: HostedPlan) => {
      if (task) {
        navigation.navigate('HostedTaskDetail', {taskId: task.taskId});
        return;
      }
      const gardenId = gardenIdFromPlantId(plan.plantId);
      if (gardenId !== null) {
        navigation.navigate('HostedPlanEdit', {gardenId, planId: plan.planId});
      }
    },
    [navigation],
  );

  return (
    <View style={styles.root}>
      <Text style={[styles.label, {color: isDark ? COLORS.sage : COLORS.sageDark}]}>
        HOSTED CARE
      </Text>
      <Text style={[styles.title, {color: textColor}]}>持续关注</Text>

      {loadingPlans && activePlans.length === 0 ? (
        <Text style={[styles.placeholder, {color: secondaryColor}]}>正在读取托管状态…</Text>
      ) : activePlans.length === 0 ? (
        <TouchableOpacity
          activeOpacity={0.9}
          onPress={() => navigation.navigate('Garden')}
          style={styles.emptyWrap}>
          <DesignCard shadow="card" padding={SPACING.lg} radius={RADIUS.xl} bg={cardBg}>
            <View style={styles.emptyRow}>
              <Icon source="calendar-heart" size={22} color={COLORS.sage} />
              <View style={styles.emptyText}>
                <Text style={[styles.emptyTitle, {color: textColor}]}>还没有托管中的花</Text>
                <Text style={[styles.emptyHint, {color: secondaryColor}]}>
                  在「花园」里选一盆花开启托管，关掉 APP 也会继续检查
                </Text>
              </View>
              <Icon source="chevron-right" size={20} color={secondaryColor} />
            </View>
          </DesignCard>
        </TouchableOpacity>
      ) : (
        activePlans.map(plan => {
          const task = latestTaskOf(plan.planId);
          const name = nameByPlantId.get(plan.plantId) ?? '托管中的植物';
          return (
            <TouchableOpacity
              key={plan.planId}
              activeOpacity={0.9}
              onPress={() => openTask(task, plan)}
              style={styles.rowWrap}>
              <DesignCard shadow="card" padding={SPACING.lg} radius={RADIUS.xl} bg={cardBg}>
                <View style={styles.rowHead}>
                  <Text style={[styles.rowName, {color: textColor}]} numberOfLines={1}>
                    {name}
                  </Text>
                  <View style={styles.badgeRow}>
                    {plan.source === 'mock' ? <StatusBadge text="模拟" variant="warning" /> : null}
                    {task ? (
                      <StatusBadge
                        text={BRANCH_BADGE[task.branch].text}
                        variant={BRANCH_BADGE[task.branch].variant}
                      />
                    ) : (
                      <StatusBadge text="待首检" variant="default" />
                    )}
                  </View>
                </View>

                <Text style={[styles.rowReason, {color: secondaryColor}]} numberOfLines={2}>
                  {task ? task.reason : '托管已开启，等待第一次检查'}
                </Text>

                <View style={[styles.rowFoot, {borderColor}]}>
                  <View style={styles.footItem}>
                    <Icon source="clock-outline" size={14} color={secondaryColor} />
                    <Text style={[styles.footText, {color: secondaryColor}]}>
                      下次检查 {formatLocal(plan.nextCheckAt)}
                    </Text>
                  </View>
                  <View style={styles.footItem}>
                    <Icon source="history" size={14} color={secondaryColor} />
                    <Text style={[styles.footText, {color: secondaryColor}]}>
                      {task ? `检查于 ${formatLocal(task.checkedAt)}` : '尚无检查结果'}
                    </Text>
                  </View>
                </View>
              </DesignCard>
            </TouchableOpacity>
          );
        })
      )}

      <View style={styles.syncRow}>
        <Icon
          source={
            isStale ? 'cloud-off-outline' : lastError ? 'alert-circle-outline' : 'cloud-check-outline'
          }
          size={13}
          color={isStale || lastError ? COLORS.error : secondaryColor}
        />
        <Text
          style={[styles.syncText, {color: isStale || lastError ? COLORS.error : secondaryColor}]}
          numberOfLines={2}>
          {isStale
            ? '离线缓存 · 未连接到托管服务，以下为上次同步内容'
            : lastError
            ? lastError.message
            : lastSyncedAt
            ? `上次同步 ${formatLocal(lastSyncedAt)}`
            : '尚未同步'}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {gap: SPACING.sm},
  label: {fontSize: 10, letterSpacing: 1.2, fontWeight: '700'},
  title: {...TYPOGRAPHY.h2, marginBottom: SPACING.xs},
  placeholder: {fontSize: 13, paddingVertical: SPACING.md},
  emptyWrap: {marginTop: SPACING.xs},
  emptyRow: {flexDirection: 'row', alignItems: 'center', gap: SPACING.md},
  emptyText: {flex: 1},
  emptyTitle: {fontSize: 15, fontWeight: '600'},
  emptyHint: {fontSize: 12, lineHeight: 18, marginTop: 2},
  rowWrap: {marginTop: SPACING.xs},
  rowHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  rowName: {fontSize: 16, fontWeight: '700', flexShrink: 1},
  badgeRow: {flexDirection: 'row', gap: SPACING.xs},
  rowReason: {fontSize: 13, lineHeight: 19, marginTop: SPACING.xs},
  rowFoot: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: SPACING.md,
    marginTop: SPACING.md,
    paddingTop: SPACING.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  footItem: {flexDirection: 'row', alignItems: 'center', gap: 4},
  footText: {fontSize: 12},
  syncRow: {flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: SPACING.xs},
  syncText: {fontSize: 11, flexShrink: 1},
});

export default HostedCareSection;
