import React, { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useTheme } from '../ThemeContext';
import { ThemeToggle } from './ThemeToggle';
import { ALL_BLOOD_GROUPS } from '../core/blood';
import { AnonymousSession, BloodGroup } from '../core/types';
import { FindBloodApi } from '../services/api';
import { LocalZoneSnapshot, detectLocalZone } from '../services/location';
import { getFcmDeviceToken } from '../services/notifications';
import { saveAnonymousSession } from '../services/storage';
import { RADIUS } from '../theme';

interface ProfileSectionProps {
  session: AnonymousSession;
  zone: LocalZoneSnapshot;
  cooldownDaysRemaining: number;
  onSessionUpdate: (session: AnonymousSession) => void;
  onZoneUpdate: (zone: LocalZoneSnapshot) => void;
  onResetLocal: () => void;
  onDeleteAccount: () => void;
}

export const ProfileSection: React.FC<ProfileSectionProps> = ({
  session,
  zone,
  cooldownDaysRemaining,
  onSessionUpdate,
  onZoneUpdate,
  onResetLocal,
  onDeleteAccount,
}) => {
  const { colors } = useTheme();
  const [savingBg, setSavingBg] = useState(false);
  const [refreshingZone, setRefreshingZone] = useState(false);

  const handleBloodGroupChange = async (nextBg: BloodGroup) => {
    if (nextBg === session.bloodGroup || savingBg) return;
    setSavingBg(true);
    try {
      const fcmToken = await getFcmDeviceToken();
      await FindBloodApi.updateProfile(session, {
        bloodGroup: nextBg,
        zoneGeohash4: zone.zoneGeohash4,
        zoneGeohash5: zone.zoneGeohash5,
        fcmToken,
        subscribeTopics: zone.targetGeohash4Topics,
      });
      const updated: AnonymousSession = { ...session, bloodGroup: nextBg };
      await saveAnonymousSession(updated);
      onSessionUpdate(updated);
    } catch (e) {
      Alert.alert(
        'Update Failed',
        e instanceof Error ? e.message : 'Could not update blood group'
      );
    } finally {
      setSavingBg(false);
    }
  };

  const handleRefreshZone = async () => {
    setRefreshingZone(true);
    try {
      const nextZone = await detectLocalZone();
      const fcmToken = await getFcmDeviceToken();
      await FindBloodApi.updateProfile(session, {
        bloodGroup: session.bloodGroup,
        zoneGeohash4: nextZone.zoneGeohash4,
        zoneGeohash5: nextZone.zoneGeohash5,
        fcmToken,
        subscribeTopics: nextZone.targetGeohash4Topics,
      });
      const updated: AnonymousSession = {
        ...session,
        zoneGeohash4: nextZone.zoneGeohash4,
        zoneGeohash5: nextZone.zoneGeohash5,
      };
      await saveAnonymousSession(updated);
      onZoneUpdate(nextZone);
      onSessionUpdate(updated);
      Alert.alert(
        'Zone Updated',
        `Subscribed to 25 km zone #${nextZone.zoneGeohash5} (${nextZone.targetGeohash4Topics.length} FCM cells).`
      );
    } catch {
      Alert.alert('Zone Update', 'Unable to refresh GPS zone right now.');
    } finally {
      setRefreshingZone(false);
    }
  };

  const joinedDate = new Date(session.createdAt).toLocaleDateString();

  return (
    <View style={styles.wrap}>
      {/* Anonymous Identity Card */}
      <View
        style={[
          styles.card,
          { backgroundColor: colors.surface, borderColor: colors.border },
        ]}
      >
        <View style={styles.rowBetween}>
          <View>
            <Text style={[styles.title, { color: colors.text }]}>
              {session.displayName ? session.displayName : 'Anonymous Profile'}
            </Text>
            <Text style={[styles.sub, { color: colors.textSecondary }]}>
              ID: {session.anonymousId} · Joined {joinedDate}
            </Text>
          </View>
          <View
            style={[
              styles.pill,
              { backgroundColor: colors.emeraldSoft, borderColor: colors.emeraldBorder },
            ]}
          >
            <Text style={[styles.pillText, { color: colors.emerald }]}>
              Persistent
            </Text>
          </View>
        </View>
        <Text style={[styles.note, { color: colors.textMuted }]}>
          Your login stays active unless you uninstall the app, clear app data,
          or reset/delete your session below.
        </Text>
      </View>

      {/* Blood Group Card */}
      <View
        style={[
          styles.card,
          { backgroundColor: colors.surface, borderColor: colors.border },
        ]}
      >
        <View style={styles.rowBetween}>
          <Text style={[styles.title, { color: colors.text }]}>Blood Group</Text>
          {savingBg && <ActivityIndicator size="small" color={colors.crimson} />}
        </View>
        <Text style={[styles.sub, { color: colors.textSecondary, marginBottom: 10 }]}>
          Only requests compatible with your blood group will notify you.
        </Text>
        <View style={styles.chipGrid}>
          {ALL_BLOOD_GROUPS.map((bg) => {
            const active = bg === session.bloodGroup;
            return (
              <Pressable
                key={bg}
                onPress={() => handleBloodGroupChange(bg)}
                style={[
                  styles.chip,
                  {
                    backgroundColor: active ? colors.crimsonSoft : colors.surfaceMuted,
                    borderColor: active ? colors.crimson : colors.border,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.chipText,
                    { color: active ? colors.crimson : colors.slate },
                  ]}
                >
                  {bg}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      {/* Coarse Zone & Eligibility Card */}
      <View
        style={[
          styles.card,
          { backgroundColor: colors.surface, borderColor: colors.border },
        ]}
      >
        <View style={styles.rowBetween}>
          <View style={{ flex: 1 }}>
            <Text style={[styles.title, { color: colors.text }]}>
              Coarse Zone #{zone.zoneGeohash5}
            </Text>
            <Text style={[styles.sub, { color: colors.textSecondary }]}>
              {zone.targetGeohash4Topics.length} geohash topics ·{' '}
              {cooldownDaysRemaining > 0
                ? `${cooldownDaysRemaining}-day recovery cooldown`
                : 'Active in donor pool'}
            </Text>
          </View>
          <Pressable
            onPress={handleRefreshZone}
            disabled={refreshingZone}
            style={[
              styles.actionChip,
              { backgroundColor: colors.surfaceMuted, borderColor: colors.border },
            ]}
          >
            {refreshingZone ? (
              <ActivityIndicator size="small" color={colors.crimson} />
            ) : (
              <Text style={[styles.actionChipText, { color: colors.text }]}>
                Update Zone
              </Text>
            )}
          </Pressable>
        </View>
      </View>

      {/* Preferences & Session Controls */}
      <View
        style={[
          styles.card,
          { backgroundColor: colors.surface, borderColor: colors.border },
        ]}
      >
        <View style={[styles.rowBetween, { marginBottom: 14 }]}>
          <Text style={[styles.title, { color: colors.text }]}>Appearance</Text>
          <ThemeToggle />
        </View>

        <View style={styles.btnStack}>
          <Pressable
            onPress={onResetLocal}
            style={[
              styles.outlineBtn,
              { borderColor: colors.border, backgroundColor: colors.surfaceMuted },
            ]}
          >
            <Text style={[styles.outlineBtnText, { color: colors.text }]}>
              Reset Local Token (Sign Out)
            </Text>
          </Pressable>
          <Pressable
            onPress={onDeleteAccount}
            style={[
              styles.outlineBtn,
              { borderColor: colors.crimsonBorder, backgroundColor: colors.crimsonSoft },
            ]}
          >
            <Text style={[styles.outlineBtnText, { color: colors.crimson }]}>
              Delete Server Data & Exit
            </Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  wrap: { gap: 12 },
  card: {
    borderRadius: RADIUS.md,
    borderWidth: 1,
    padding: 16,
  },
  rowBetween: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 10,
  },
  title: { fontSize: 15, fontWeight: '700' },
  sub: { fontSize: 12, marginTop: 2 },
  note: { fontSize: 11, marginTop: 10, lineHeight: 16 },
  pill: {
    borderWidth: 1,
    borderRadius: RADIUS.pill,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  pillText: { fontSize: 11, fontWeight: '700' },
  chipGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
  },
  chipText: { fontSize: 13, fontWeight: '600' },
  actionChip: {
    borderWidth: 1,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  actionChipText: { fontSize: 12, fontWeight: '600' },
  btnStack: { gap: 8 },
  outlineBtn: {
    borderWidth: 1,
    borderRadius: RADIUS.sm,
    paddingVertical: 11,
    alignItems: 'center',
  },
  outlineBtnText: { fontSize: 13, fontWeight: '600' },
});
