/**
 * Navigation type definitions for SmartGarden
 *
 * RootStackParamList  — root native-stack screens
 * MainTabParamList    — bottom tab screens
 */

import type {NavigatorScreenParams} from '@react-navigation/native';
import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import type {BottomTabScreenProps} from '@react-navigation/bottom-tabs';

// ━━━ Root Stack ━━━

export type RootStackParamList = {
  MainTabs: NavigatorScreenParams<MainTabParamList>;
  /** 计划编辑与草案预览。gardenId 为本地花园主键，服务端只认 plantId */
  HostedPlanEdit: {gardenId: number; planId?: string};
  /** 托管任务详情（检查依据 / 结果 / 下次检查时间） */
  HostedTaskDetail: {taskId: string};
  // Future detail screens (add as needed):
  // CareGuide: { flowerName: string; confidence: number };
  // Reminder: { flowerName: string };
  // Settings: undefined;
};

// ━━━ Bottom Tabs ━━━

export type MainTabParamList = {
  Home: undefined;
  Recognize: undefined;
  Garden: undefined;
};

// ━━━ Screen Prop Helpers ━━━

export type HomeScreenProps = BottomTabScreenProps<MainTabParamList, 'Home'>;
export type RecognizeScreenProps = BottomTabScreenProps<MainTabParamList, 'Recognize'>;
export type GardenScreenProps = BottomTabScreenProps<MainTabParamList, 'Garden'>;

export type RootStackScreenProps<T extends keyof RootStackParamList> =
  NativeStackScreenProps<RootStackParamList, T>;

export type HostedPlanEditScreenProps = RootStackScreenProps<'HostedPlanEdit'>;
export type HostedTaskDetailScreenProps = RootStackScreenProps<'HostedTaskDetail'>;
