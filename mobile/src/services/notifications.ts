import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { BloodGroup } from '../core/types';

export const URGENT_CHANNEL_ID = 'urgent-blood';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

/**
 * Ensures an Android MAX-importance notification channel exists so alerts
 * appear as heads-up popup banners rather than silent tray icons.
 */
export async function ensureAndroidPopupChannel(): Promise<void> {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(URGENT_CHANNEL_ID, {
    name: 'Urgent Blood Alerts',
    importance: Notifications.AndroidImportance.MAX,
    vibrationPattern: [0, 250, 250, 250],
    lightColor: '#E11D48',
    sound: 'default',
    enableVibrate: true,
    showBadge: true,
  });
}

export async function requestNotificationPermission(): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  await ensureAndroidPopupChannel();
  const { status: existing } = await Notifications.getPermissionsAsync();
  if (existing === 'granted') return true;
  const { status } = await Notifications.requestPermissionsAsync();
  return status === 'granted';
}

export async function getFcmDeviceToken(): Promise<string | null> {
  if (Platform.OS === 'web') return null;
  try {
    const granted = await requestNotificationPermission();
    if (!granted) return null;
    const tokenObj = await Notifications.getDevicePushTokenAsync();
    return typeof tokenObj?.data === 'string' ? tokenObj.data : null;
  } catch {
    return null;
  }
}

/**
 * Schedules up to 3 daily 7:30 PM local follow-up reminders when a donor accepts.
 * Cancelling on confirmation or after 3 days is handled via cancelFollowUpReminders.
 */
export async function scheduleDaily730PmFollowUps(
  requestId: string,
  hospitalLandmark: string,
  bloodGroup: BloodGroup
): Promise<void> {
  if (Platform.OS === 'web') return;
  const granted = await requestNotificationPermission();
  if (!granted) return;

  await cancelFollowUpReminders(requestId);

  const now = new Date();
  for (let day = 0; day < 3; day++) {
    const triggerDate = new Date(now);
    triggerDate.setDate(now.getDate() + day);
    triggerDate.setHours(19, 30, 0, 0);
    if (triggerDate.getTime() <= now.getTime()) {
      triggerDate.setDate(triggerDate.getDate() + 1);
    }

    await Notifications.scheduleNotificationAsync({
      identifier: `followup_${requestId}_day_${day + 1}`,
      content: {
        title: `Find Blood · Day ${day + 1}/3 Check-in`,
        body: `Did you complete the ${bloodGroup} donation at ${hospitalLandmark}? Confirm to start your 100-day recovery cooldown.`,
        data: { requestId, dayNumber: day + 1, type: 'FOLLOW_UP_730PM' },
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DATE,
        date: triggerDate,
        channelId: Platform.OS === 'android' ? URGENT_CHANNEL_ID : undefined,
      },
    });
  }
}

export async function cancelFollowUpReminders(requestId: string): Promise<void> {
  if (Platform.OS === 'web') return;
  for (let day = 1; day <= 3; day++) {
    try {
      await Notifications.cancelScheduledNotificationAsync(`followup_${requestId}_day_${day}`);
    } catch {
      // Ignore if not scheduled
    }
  }
}

export async function notifyImmediate(
  title: string,
  body: string,
  data?: Record<string, unknown>
): Promise<void> {
  if (Platform.OS === 'web') return;
  const granted = await requestNotificationPermission();
  if (!granted) return;
  await Notifications.scheduleNotificationAsync({
    content: {
      title,
      body,
      sound: 'default',
      data,
    },
    trigger:
      Platform.OS === 'android' ? { channelId: URGENT_CHANNEL_ID } : null,
  });
}
