import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { WebView, WebViewMessageEvent } from 'react-native-webview';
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

  const MapWebView = WebView as unknown as React.ComponentType<
    Record<string, unknown>
  >;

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

  const mapHtml = useMemo(() => {
    const center = decodeGeohashBounds(centerGeohash5);
    const tileUrl =
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}';

    const geohashBoxes = targetGeohash4Topics.slice(0, 12).map((h) => {
      const b = decodeGeohashBounds(h);
      return {
        hash: h,
        bounds: [
          [b.minLat, b.minLon],
          [b.maxLat, b.maxLon],
        ],
      };
    });

    const requestPins = requests
      .filter((r) => r.status === 'WAITING_FOR_DONOR' || r.status === 'DONOR_ON_THE_WAY')
      .map((r) => {
        const b = decodeGeohashBounds(r.centerGeohash5);
        return {
          id: r.id,
          bloodGroup: r.bloodGroup,
          landmark: r.hospitalLandmark,
          lat: typeof r.meetingLat === 'number' ? r.meetingLat : b.lat,
          lon: typeof r.meetingLon === 'number' ? r.meetingLon : b.lon,
        };
      });

    return `<!DOCTYPE html>
<html>
<head>
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
  <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
  <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
  <style>
    html, body, #map { height: 100%; width: 100%; margin: 0; padding: 0; background: ${colors.bg}; }
    ${isDark ? '.leaflet-tile-pane { filter: invert(92%) hue-rotate(180deg) brightness(95%) contrast(90%); }' : ''}
    .leaflet-control-attribution { font-size: 9px !important; opacity: 0.6; }
    .blood-pin {
      background: ${colors.crimson};
      color: #fff;
      font-family: -apple-system, sans-serif;
      font-size: 11px;
      font-weight: 700;
      border: 2px solid #fff;
      border-radius: 999px;
      padding: 3px 7px;
      box-shadow: 0 2px 6px rgba(0,0,0,0.3);
      white-space: nowrap;
    }
  </style>
</head>
<body>
  <div id="map"></div>
  <script>
    const map = L.map('map', { zoomControl: false }).setView([${center.lat}, ${center.lon}], 10);
    L.tileLayer('${tileUrl}', { maxZoom: 17 }).addTo(map);

    const boxes = ${JSON.stringify(geohashBoxes)};
    boxes.forEach(function(box) {
      L.rectangle(box.bounds, {
        color: '${colors.crimson}',
        weight: 0.8,
        opacity: 0.35,
        fillColor: '${colors.crimson}',
        fillOpacity: 0.04
      }).addTo(map);
    });

    L.circle([${center.lat}, ${center.lon}], {
      radius: 25000,
      color: '${colors.crimson}',
      weight: 1.5,
      dashArray: '5, 5',
      fillColor: '${colors.crimson}',
      fillOpacity: 0.08
    }).addTo(map);

    L.circleMarker([${center.lat}, ${center.lon}], {
      radius: 6,
      color: '#fff',
      weight: 2,
      fillColor: '${colors.slate}',
      fillOpacity: 1
    }).addTo(map);

    const pins = ${JSON.stringify(requestPins)};
    pins.forEach(function(pin) {
      const icon = L.divIcon({
        className: '',
        html: '<div class="blood-pin">' + pin.bloodGroup + '</div>',
        iconSize: [36, 24],
        iconAnchor: [18, 12]
      });
      const m = L.marker([pin.lat, pin.lon], { icon }).addTo(map);
      m.on('click', function() {
        if (window.ReactNativeWebView) {
          window.ReactNativeWebView.postMessage(JSON.stringify({ requestId: pin.id }));
        }
      });
    });
  </script>
</body>
</html>`;
  }, [centerGeohash5, colors.bg, colors.crimson, colors.slate, isDark, requests, targetGeohash4Topics]);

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
          <MapWebView
            source={{ html: mapHtml, baseUrl: 'https://find-blood-api.onrender.com' }}
            style={styles.webview}
            originWhitelist={['*']}
            javaScriptEnabled
            domStorageEnabled
            onMessage={(ev: WebViewMessageEvent) => {
              try {
                const payload = JSON.parse(ev.nativeEvent.data) as {
                  requestId?: string;
                };
                if (payload.requestId && onSelectRequest) {
                  onSelectRequest(payload.requestId);
                }
              } catch {
                // Ignore
              }
            }}
          />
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
          ? 'Pin shows coarse zone · Tap "Open in Google Maps" for exact landmark'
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
    height: 205,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    overflow: 'hidden',
  },
  webview: {
    flex: 1,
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
