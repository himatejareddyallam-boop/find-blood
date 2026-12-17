import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import MapView, { Circle, Marker, Polygon } from 'react-native-maps';
import { useTheme } from '../ThemeContext';
import { decodeGeohashBounds } from '../core/geohash';
import { BloodRequest } from '../core/types';
import { RADIUS } from '../theme';

interface GeohashRadarProps {
  centerGeohash5: string;
  targetGeohash4Topics: string[];
  targetGeohash5CellsCount: number;
  requests?: BloodRequest[];
  onSelectRequest?: (requestId: string) => void;
}

export const GeohashRadar: React.FC<GeohashRadarProps> = ({
  centerGeohash5,
  targetGeohash4Topics,
  targetGeohash5CellsCount,
  requests = [],
  onSelectRequest,
}) => {
  const { colors, isDark } = useTheme();
  const pulse = useRef(new Animated.Value(0.9)).current;
  const [selectedTopic, setSelectedTopic] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'MAP' | 'GRID'>(
    Platform.OS === 'web' ? 'GRID' : 'MAP'
  );

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 1.07,
          duration: 1300,
          useNativeDriver: true,
        }),
        Animated.timing(pulse, {
          toValue: 0.9,
          duration: 1300,
          useNativeDriver: true,
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [pulse]);

  const center = useMemo(
    () => decodeGeohashBounds(centerGeohash5),
    [centerGeohash5]
  );

  const geohashPolygons = useMemo(
    () =>
      targetGeohash4Topics.slice(0, 12).map((hash) => {
        const b = decodeGeohashBounds(hash);
        return {
          hash,
          coords: [
            { latitude: b.minLat, longitude: b.minLon },
            { latitude: b.minLat, longitude: b.maxLon },
            { latitude: b.maxLat, longitude: b.maxLon },
            { latitude: b.maxLat, longitude: b.minLon },
          ],
        };
      }),
    [targetGeohash4Topics]
  );

  const activePins = useMemo(
    () =>
      requests
        .filter(
          (r) => r.status === 'WAITING_FOR_DONOR' || r.status === 'DONOR_ON_THE_WAY'
        )
        .map((r) => {
          const b = decodeGeohashBounds(r.centerGeohash5);
          return {
            id: r.id,
            bloodGroup: r.bloodGroup,
            landmark: r.hospitalLandmark,
            latitude: b.lat,
            longitude: b.lon,
          };
        }),
    [requests]
  );

  return (
    <View
      style={[
        styles.card,
        { backgroundColor: colors.surface, borderColor: colors.border },
      ]}
    >
      <View style={styles.headerRow}>
        <View style={{ flex: 1 }}>
          <Text style={[styles.title, { color: colors.text }]}>
            25 km Geohash Zone
          </Text>
          <Text style={[styles.subtitle, { color: colors.textSecondary }]}>
            Zone #{centerGeohash5} · {targetGeohash5CellsCount} sub-zones
          </Text>
        </View>

        <View style={styles.rightControls}>
          <View style={[styles.modePill, { backgroundColor: colors.surfaceMuted }]}>
            <Pressable
              onPress={() => setViewMode('MAP')}
              style={[
                styles.modeBtn,
                viewMode === 'MAP' && { backgroundColor: colors.surface },
              ]}
            >
              <Text
                style={[
                  styles.modeText,
                  { color: viewMode === 'MAP' ? colors.text : colors.textSecondary },
                ]}
              >
                Map
              </Text>
            </Pressable>
            <Pressable
              onPress={() => setViewMode('GRID')}
              style={[
                styles.modeBtn,
                viewMode === 'GRID' && { backgroundColor: colors.surface },
              ]}
            >
              <Text
                style={[
                  styles.modeText,
                  { color: viewMode === 'GRID' ? colors.text : colors.textSecondary },
                ]}
              >
                Grid
              </Text>
            </Pressable>
          </View>

          <Animated.View
            style={[
              styles.pulseBadge,
              {
                backgroundColor: colors.crimsonSoft,
                borderColor: colors.crimsonBorder,
                transform: [{ scale: pulse }],
              },
            ]}
          >
            <View style={[styles.pulseDot, { backgroundColor: colors.crimson }]} />
            <Text style={[styles.pulseText, { color: colors.crimson }]}>
              Zero-GPS
            </Text>
          </Animated.View>
        </View>
      </View>

      {viewMode === 'MAP' && Platform.OS !== 'web' ? (
        <View
          style={[
            styles.mapContainer,
            { borderColor: colors.border, backgroundColor: colors.surfaceMuted },
          ]}
        >
          <MapView
            style={styles.map}
            userInterfaceStyle={isDark ? 'dark' : 'light'}
            showsUserLocation
            showsMyLocationButton
            initialRegion={{
              latitude: center.lat,
              longitude: center.lon,
              latitudeDelta: 0.55,
              longitudeDelta: 0.55,
            }}
          >
            {geohashPolygons.map((poly) => (
              <Polygon
                key={poly.hash}
                coordinates={poly.coords}
                strokeColor="rgba(225, 29, 72, 0.35)"
                fillColor="rgba(225, 29, 72, 0.04)"
                strokeWidth={1}
              />
            ))}

            <Circle
              center={{ latitude: center.lat, longitude: center.lon }}
              radius={25000}
              strokeColor={colors.crimson}
              fillColor="rgba(225, 29, 72, 0.1)"
              strokeWidth={1.5}
            />

            {activePins.map((pin) => (
              <Marker
                key={pin.id}
                coordinate={{ latitude: pin.latitude, longitude: pin.longitude }}
                title={`${pin.bloodGroup} Needed`}
                description={pin.landmark}
                onPress={() => onSelectRequest?.(pin.id)}
              >
                <View style={[styles.pinBadge, { backgroundColor: colors.crimson }]}>
                  <Text style={styles.pinText}>{pin.bloodGroup}</Text>
                </View>
              </Marker>
            ))}
          </MapView>
        </View>
      ) : (
        <View style={styles.topicGrid}>
          {targetGeohash4Topics.slice(0, 9).map((hash) => {
            const active = selectedTopic === hash;
            return (
              <Pressable
                key={hash}
                onPress={() => setSelectedTopic(active ? null : hash)}
                style={[
                  styles.topicCell,
                  {
                    backgroundColor: active
                      ? colors.crimsonSoft
                      : colors.surfaceMuted,
                    borderColor: active ? colors.crimson : colors.border,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.topicText,
                    { color: active ? colors.crimson : colors.slate },
                  ]}
                >
                  {hash}
                </Text>
              </Pressable>
            );
          })}
        </View>
      )}

      <Text style={[styles.caption, { color: colors.textMuted }]}>
        {viewMode === 'MAP'
          ? '25 km broadcast circle · Tap any blood pin to highlight request'
          : selectedTopic
          ? `FCM topic: geohash_${selectedTopic} (routed without storing user coordinates)`
          : 'Tap any geohash cell to inspect its anonymous FCM routing topic'}
      </Text>
    </View>
  );
};

const styles = StyleSheet.create({
  card: {
    borderRadius: RADIUS.md,
    borderWidth: 1,
    padding: 16,
    marginBottom: 14,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
    gap: 8,
  },
  rightControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  modePill: {
    flexDirection: 'row',
    borderRadius: RADIUS.pill,
    padding: 2,
  },
  modeBtn: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
  },
  modeText: {
    fontSize: 11,
    fontWeight: '600',
  },
  title: {
    fontSize: 15,
    fontWeight: '600',
  },
  subtitle: {
    fontSize: 12,
    marginTop: 2,
  },
  pulseBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: RADIUS.pill,
  },
  pulseDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    marginRight: 5,
  },
  pulseText: {
    fontSize: 11,
    fontWeight: '600',
  },
  mapContainer: {
    height: 210,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    overflow: 'hidden',
  },
  map: {
    flex: 1,
  },
  pinBadge: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 2,
    borderColor: '#FFFFFF',
  },
  pinText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
  },
  topicGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  topicCell: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
  },
  topicText: {
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  caption: {
    fontSize: 11,
    marginTop: 10,
  },
});
