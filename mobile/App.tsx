import React, { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { ThemeProvider, useTheme } from './src/ThemeContext';
import { AnonymousSession } from './src/core/types';
import { AuthScreen } from './src/screens/AuthScreen';
import { HomeScreen } from './src/screens/HomeScreen';
import {
  LocalZoneSnapshot,
  ZONE_PRESETS,
  computeZoneFromCoords,
  detectLocalZone,
} from './src/services/location';
import { loadAnonymousSession } from './src/services/storage';
import { requestNotificationPermission } from './src/services/notifications';

const AppShell: React.FC = () => {
  const { colors, isDark } = useTheme();
  const [booting, setBooting] = useState(true);
  const [session, setSession] = useState<AnonymousSession | null>(null);
  const [zone, setZone] = useState<LocalZoneSnapshot>(() =>
    computeZoneFromCoords(ZONE_PRESETS[0].lat, ZONE_PRESETS[0].lon, 'preset')
  );

  useEffect(() => {
    (async () => {
      requestNotificationPermission().catch(() => {});
      const [saved, detectedZone] = await Promise.all([
        loadAnonymousSession(),
        detectLocalZone(),
      ]);
      setZone(detectedZone);
      setSession(saved);
      setBooting(false);
    })();
  }, []);

  return (
    <SafeAreaView
      style={[styles.safe, { backgroundColor: colors.bg }]}
      edges={['top', 'left', 'right']}
    >
      <StatusBar style={isDark ? 'light' : 'dark'} />
      {booting ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={colors.crimson} />
        </View>
      ) : session ? (
        <HomeScreen
          session={session}
          zone={zone}
          onSessionUpdate={setSession}
          onSignOut={() => setSession(null)}
        />
      ) : (
        <AuthScreen
          onAuthenticated={(newSession, detectedZone) => {
            setZone(detectedZone);
            setSession(newSession);
          }}
        />
      )}
    </SafeAreaView>
  );
};

export default function App() {
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <AppShell />
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
});
