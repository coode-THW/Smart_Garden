/**
 * RootNavigator — root native-stack navigator
 *
 * Currently wraps MainTabNavigator only.
 * Add detail screens (CareGuide, Reminder, Settings) here later.
 */

import React from 'react';
import {createNativeStackNavigator} from '@react-navigation/native-stack';
import MainTabNavigator from './MainTabNavigator';
import HostedPlanEditScreen from '../screens/HostedPlanEditScreen';
import HostedTaskDetailScreen from '../screens/HostedTaskDetailScreen';
import type {RootStackParamList} from './types';

const Stack = createNativeStackNavigator<RootStackParamList>();

function RootNavigator(): React.JSX.Element {
  return (
    <Stack.Navigator screenOptions={{headerShown: false}}>
      <Stack.Screen name="MainTabs" component={MainTabNavigator} />
      <Stack.Screen name="HostedPlanEdit" component={HostedPlanEditScreen} />
      <Stack.Screen name="HostedTaskDetail" component={HostedTaskDetailScreen} />
    </Stack.Navigator>
  );
}

export default RootNavigator;
