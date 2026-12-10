/**
 * HostedPlanEditScreen — 开启托管（计划草案 → 预览 → 启用）
 *
 * 唯一入口是花园详情的「开启托管」，所以这里不再提供选植物，
 * 只负责：定托管区间、定检查节奏、看草案预览、确认启用。
 *
 * 草案预览与已启用是两个界面状态：先看到「服务端会按这个区间检查」，
 * 再点启用拿到 planVersion 与 nextCheckAt（nextCheckAt 只由服务端算，客户端不推算）。
 */

import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {
  Alert,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useColorScheme,
} from 'react-native';
import {Icon} from 'react-native-paper';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import ActionButton from '../components/ActionButton';
import DesignCard from '../components/DesignCard';
import FlowerAvatar from '../components/FlowerAvatar';
import StatusBadge from '../components/StatusBadge';
import {COLORS, RADIUS, SPACING, TYPOGRAPHY} from '../constants';
import hostedClient, {toIsoSeconds} from '../api/hostedClient';
import {GardenService, type GardenEntry} from '../services/GardenService';
import {toPlantId, useHostedStore} from '../store/useHostedStore';

import type {HostedPlanEditScreenProps} from '../navigation/types';
import type {HostedPlan} from '../api/types';

// ━━━ 计划选项 ━━━

type DurationKey = 1 | 3 | 7;
type StartKey = 'now' | 'tomorrow';
type IntervalKey = 360 | 720 | 1440 | 5;

const DURATION_OPTIONS: {key: DurationKey; label: string}[] = [
  {key: 1, label: '1 天'},
  {key: 3, label: '3 天'},
  {key: 7, label: '7 天'},
];

const START_OPTIONS: {key: StartKey; label: string; hint: string}[] = [
  {key: 'now', label: '立即开始', hint: '现在就开始检查'},
  {key: 'tomorrow', label: '明早 8 点', hint: '明天首次检查'},
];

const INTERVAL_OPTIONS: {key: IntervalKey; label: string; debug?: boolean}[] = [
  {key: 360, label: '每 6 小时'},
  {key: 720, label: '每 12 小时'},
  {key: 1440, label: '每天'},
  {key: 5, label: '每 5 分钟', debug: true},
];

const DEBUG_INTERVAL_VISIBLE = __DEV__;

// ━━━ 时间工具（不走 Intl：Hermes 的时区名支持不全，这里只做本地格式化）━━━

function pad(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}

function formatLocal(date: Date): string {
  return `${date.getMonth() + 1}月${date.getDate()}日 ${pad(date.getHours())}:${pad(
    date.getMinutes(),
  )}`;
}

function startFromOption(key: StartKey): Date {
  if (key === 'now') {
    return new Date();
  }
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(8, 0, 0, 0);
  return tomorrow;
}

// ━━━ 屏幕 ━━━

function HostedPlanEditScreen({
  route,
  navigation,
}: HostedPlanEditScreenProps): React.JSX.Element {
  const {gardenId} = route.params;
  const isDark = useColorScheme() === 'dark';
  const insets = useSafeAreaInsets();

  const textColor = isDark ? COLORS.textDark : COLORS.text;
  const secondaryColor = isDark ? COLORS.textSecondaryDark : COLORS.textSecondary;
  const pageBg = isDark ? COLORS.bgDark : COLORS.bg;
  const cardBg = isDark ? COLORS.cardDark : COLORS.card;
  const borderColor = isDark ? COLORS.borderDark : COLORS.border;

  const {createDraft, activate} = useHostedStore();
  const planForPlant = useHostedStore(state => state.planForPlant);
  const lastError = useHostedStore(state => state.lastError);
  const clearError = useHostedStore(state => state.clearError);

  const [entry, setEntry] = useState<GardenEntry | null>(null);
  const [duration, setDuration] = useState<DurationKey>(3);
  const [startKey, setStartKey] = useState<StartKey>('now');
  const [intervalMinutes, setIntervalMinutes] = useState<IntervalKey>(360);
  const [draft, setDraft] = useState<HostedPlan | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const plantId = toPlantId(gardenId);
  const existingPlan = planForPlant(plantId);
  const isMock = hostedClient.isMockMode();

  const plantName =
    entry?.garden.customName || entry?.careGuide?.flowerName || `花园 #${gardenId}`;

  // 已有 active 计划时直接展示现状，避免重复建第二个
  const lockedPlan = useMemo(
    () => (existingPlan && existingPlan.status === 'active' ? existingPlan : null),
    [existingPlan],
  );

  useEffect(() => {
    let alive = true;
    GardenService.getInstance()
      .getMyGarden()
      .then(list => {
        if (!alive) {
          return;
        }
        setEntry(list.find(item => item.garden.gardenId === gardenId) ?? null);
      })
      .catch(() => {
        if (alive) {
          setEntry(null);
        }
      });
    return () => {
      alive = false;
    };
  }, [gardenId]);

  const range = useMemo(() => {
    const start = startFromOption(startKey);
    const end = new Date(start.getTime() + duration * 24 * 60 * 60 * 1000);
    return {start, end};
  }, [startKey, duration]);

  const estimatedChecks = useMemo(() => {
    const spanMinutes = (range.end.getTime() - range.start.getTime()) / 60000;
    return Math.max(1, Math.ceil(spanMinutes / intervalMinutes));
  }, [range, intervalMinutes]);

  const handleBuildDraft = useCallback(async () => {
    clearError();
    const plan = await createDraft({
      plantId,
      gardenId,
      timezone: 'Asia/Shanghai',
      startAt: toIsoSeconds(range.start),
      endAt: toIsoSeconds(range.end),
      checkIntervalMinutes: intervalMinutes,
    });
    if (plan) {
      setDraft(plan);
    }
  }, [clearError, createDraft, intervalMinutes, plantId, gardenId, range]);

  const handleActivate = useCallback(async () => {
    const target = draft ?? existingPlan;
    if (!target) {
      return;
    }
    setSubmitting(true);
    const plan = await activate(target.planId, target.planVersion);
    setSubmitting(false);
    if (plan) {
      Alert.alert(
        '托管已开始',
        `${plantName} 将从${formatLocal(new Date(plan.startAt))}开始接受检查，${
          plan.nextCheckAt ? `下次检查 ${formatLocal(new Date(plan.nextCheckAt))}` : ''
        }`,
        [{text: '好', onPress: () => navigation.goBack()}],
      );
    }
  }, [activate, draft, existingPlan, navigation, plantName]);

  return (
    <View style={[styles.root, {backgroundColor: pageBg}]}>
      {/* 头部 */}
      <View style={[styles.header, {paddingTop: insets.top + SPACING.sm}]}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.headerBtn}>
          <Icon source="chevron-left" size={24} color={textColor} />
        </TouchableOpacity>
        <Text style={[styles.headerTitle, {color: textColor}]}>开启托管</Text>
        <View style={styles.headerBtn} />
      </View>

      <ScrollView
        contentContainerStyle={[
          styles.scroll,
          {paddingBottom: insets.bottom + SPACING.huge + SPACING.xxl},
        ]}
        showsVerticalScrollIndicator={false}>
        {/* 植物 */}
        <DesignCard padding={SPACING.xl} bg={cardBg} radius={RADIUS.xl}>
          <View style={styles.plantRow}>
            <FlowerAvatar name={plantName} size={52} />
            <View style={styles.plantMeta}>
              <Text style={[styles.plantName, {color: textColor}]}>{plantName}</Text>
              <View style={styles.badgeRow}>
                <StatusBadge text={isMock ? '模拟数据' : '已连接服务'} variant={isMock ? 'warning' : 'success'} />
                {entry?.garden.location ? (
                  <StatusBadge text={entry.garden.location} variant="default" />
                ) : null}
              </View>
            </View>
          </View>
        </DesignCard>

        {lockedPlan ? (
          <DesignCard padding={SPACING.xl} bg={cardBg} radius={RADIUS.xl} style={styles.section}>
            <Text style={[styles.sectionLabel, {color: secondaryColor}]}>CURRENT PLAN</Text>
            <Text style={[styles.sectionTitle, {color: textColor}]}>这盆花已在托管中</Text>
            <View style={styles.kvRow}>
              <Text style={[styles.kvKey, {color: secondaryColor}]}>托管区间</Text>
              <Text style={[styles.kvValue, {color: textColor}]}>
                {formatLocal(new Date(lockedPlan.startAt))} – {formatLocal(new Date(lockedPlan.endAt))}
              </Text>
            </View>
            <View style={styles.kvRow}>
              <Text style={[styles.kvKey, {color: secondaryColor}]}>下次检查</Text>
              <Text style={[styles.kvValue, {color: textColor}]}>
                {lockedPlan.nextCheckAt ? formatLocal(new Date(lockedPlan.nextCheckAt)) : '待服务端安排'}
              </Text>
            </View>
            <Text style={[styles.hint, {color: secondaryColor}]}>
              第 1 单元只支持一盆一份计划，暂停或结束留到第 2 单元。
            </Text>
          </DesignCard>
        ) : (
          <>
            {/* 时长 */}
            <DesignCard padding={SPACING.xl} bg={cardBg} radius={RADIUS.xl} style={styles.section}>
              <Text style={[styles.sectionLabel, {color: secondaryColor}]}>DURATION</Text>
              <Text style={[styles.sectionTitle, {color: textColor}]}>托管多久</Text>
              <View style={styles.chipRow}>
                {DURATION_OPTIONS.map(option => (
                  <Chip
                    key={option.key}
                    label={option.label}
                    active={duration === option.key}
                    onPress={() => {
                      setDuration(option.key);
                      setDraft(null);
                    }}
                  />
                ))}
              </View>
            </DesignCard>

            {/* 开始时间 */}
            <DesignCard padding={SPACING.xl} bg={cardBg} radius={RADIUS.xl} style={styles.section}>
              <Text style={[styles.sectionLabel, {color: secondaryColor}]}>START</Text>
              <Text style={[styles.sectionTitle, {color: textColor}]}>什么时候开始</Text>
              {START_OPTIONS.map(option => (
                <TouchableOpacity
                  key={option.key}
                  onPress={() => {
                    setStartKey(option.key);
                    setDraft(null);
                  }}
                  style={[styles.optionRow, {borderColor}]}>
                  <Icon
                    source={
                      startKey === option.key ? 'radiobox-marked' : 'radiobox-blank'
                    }
                    size={20}
                    color={startKey === option.key ? COLORS.forest : secondaryColor}
                  />
                  <View style={styles.optionText}>
                    <Text style={[styles.optionLabel, {color: textColor}]}>{option.label}</Text>
                    <Text style={[styles.optionHint, {color: secondaryColor}]}>{option.hint}</Text>
                  </View>
                </TouchableOpacity>
              ))}
            </DesignCard>

            {/* 检查节奏 */}
            <DesignCard padding={SPACING.xl} bg={cardBg} radius={RADIUS.xl} style={styles.section}>
              <Text style={[styles.sectionLabel, {color: secondaryColor}]}>CHECK RHYTHM</Text>
              <Text style={[styles.sectionTitle, {color: textColor}]}>多久检查一次</Text>
              <View style={styles.chipRow}>
                {INTERVAL_OPTIONS.filter(
                  option => !option.debug || DEBUG_INTERVAL_VISIBLE,
                ).map(option => (
                  <Chip
                    key={option.key}
                    label={option.label}
                    active={intervalMinutes === option.key}
                    onPress={() => {
                      setIntervalMinutes(option.key);
                      setDraft(null);
                    }}
                  />
                ))}
              </View>
              <Text style={[styles.hint, {color: secondaryColor}]}>
                间隔由服务端调度，关掉 APP 也会继续检查。演示验收用「每 5 分钟」不必等 6 小时。
              </Text>
            </DesignCard>

            {/* 草案预览 */}
            <DesignCard padding={SPACING.xl} bg={cardBg} radius={RADIUS.xl} style={styles.section}>
              <Text style={[styles.sectionLabel, {color: secondaryColor}]}>PREVIEW</Text>
              <Text style={[styles.sectionTitle, {color: textColor}]}>
                {draft ? '草案已生成' : '草案预览'}
              </Text>
              <View style={styles.kvRow}>
                <Text style={[styles.kvKey, {color: secondaryColor}]}>开始</Text>
                <Text style={[styles.kvValue, {color: textColor}]}>{formatLocal(range.start)}</Text>
              </View>
              <View style={styles.kvRow}>
                <Text style={[styles.kvKey, {color: secondaryColor}]}>结束</Text>
                <Text style={[styles.kvValue, {color: textColor}]}>{formatLocal(range.end)}</Text>
              </View>
              <View style={styles.kvRow}>
                <Text style={[styles.kvKey, {color: secondaryColor}]}>预计检查</Text>
                <Text style={[styles.kvValue, {color: textColor}]}>{estimatedChecks} 次</Text>
              </View>
              <View style={styles.kvRow}>
                <Text style={[styles.kvKey, {color: secondaryColor}]}>首检时间</Text>
                <Text style={[styles.kvValue, {color: textColor}]}>
                  {draft && draft.nextCheckAt
                    ? formatLocal(new Date(draft.nextCheckAt))
                    : '启用后由服务端计算'}
                </Text>
              </View>
              {draft ? (
                <Text style={[styles.hint, {color: secondaryColor}]}>
                  草案号 {draft.planId} · 版本 v{draft.planVersion}
                </Text>
              ) : null}
            </DesignCard>

            {lastError ? (
              <View style={[styles.errorBox, {borderColor: COLORS.error}]}>
                <Icon source="alert-circle-outline" size={18} color={COLORS.error} />
                <Text style={[styles.errorText, {color: COLORS.error}]}>{lastError.message}</Text>
              </View>
            ) : null}
          </>
        )}
      </ScrollView>

      {/* 底部操作 */}
      {!lockedPlan ? (
        <View
          style={[
            styles.footer,
            {paddingBottom: insets.bottom + SPACING.md, backgroundColor: pageBg, borderColor},
          ]}>
          {draft ? (
            <ActionButton
              title={submitting ? '正在启用…' : '启用托管'}
              variant="primary"
              fullWidth
              disabled={submitting}
              onPress={handleActivate}
            />
          ) : (
            <ActionButton
              title="生成草案并预览"
              variant="outline"
              fullWidth
              onPress={handleBuildDraft}
            />
          )}
        </View>
      ) : null}
    </View>
  );
}

// ━━━ 小组件 ━━━

function Chip({
  label,
  active,
  onPress,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
}): React.JSX.Element {
  return (
    <TouchableOpacity
      onPress={onPress}
      style={[
        styles.chip,
        {
          backgroundColor: active ? COLORS.forest : 'transparent',
          borderColor: active ? COLORS.forest : COLORS.border,
        },
      ]}>
      <Text style={[styles.chipText, {color: active ? '#FFFFFF' : COLORS.textSecondary}]}>
        {label}
      </Text>
    </TouchableOpacity>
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
  plantRow: {flexDirection: 'row', alignItems: 'center', gap: SPACING.md},
  plantMeta: {flex: 1, gap: SPACING.xs},
  plantName: {...TYPOGRAPHY.h3},
  badgeRow: {flexDirection: 'row', gap: SPACING.xs, flexWrap: 'wrap'},
  section: {marginTop: SPACING.sm},
  sectionLabel: {
    fontSize: 10,
    letterSpacing: 1.2,
    fontWeight: '700',
    marginBottom: SPACING.xs,
  },
  sectionTitle: {...TYPOGRAPHY.h2, marginBottom: SPACING.md},
  chipRow: {flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.sm},
  chip: {
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.sm,
    borderRadius: RADIUS.pill,
    borderWidth: StyleSheet.hairlineWidth * 2,
  },
  chipText: {fontSize: 14, fontWeight: '600'},
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
    paddingVertical: SPACING.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  optionText: {flex: 1},
  optionLabel: {fontSize: 15, fontWeight: '600'},
  optionHint: {fontSize: 12, marginTop: 2},
  kvRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: SPACING.xs,
    gap: SPACING.md,
  },
  kvKey: {fontSize: 13},
  kvValue: {fontSize: 13, fontWeight: '600', flexShrink: 1, textAlign: 'right'},
  hint: {fontSize: 12, lineHeight: 18, marginTop: SPACING.sm},
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    padding: SPACING.md,
    borderRadius: RADIUS.md,
    borderWidth: StyleSheet.hairlineWidth * 2,
  },
  errorText: {flex: 1, fontSize: 13, lineHeight: 18},
  footer: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.md,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
});

export default HostedPlanEditScreen;
