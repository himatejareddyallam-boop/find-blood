import * as Location from 'expo-location';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { WebView, WebViewMessageEvent } from 'react-native-webview';
import { useTheme } from '../ThemeContext';
import { LocalZoneSnapshot, computeZoneFromCoords } from '../services/location';
import { MapApi, MapPlaceResult } from '../services/mapApi';
import { RADIUS } from '../theme';

interface MapLocationPickerProps {
  initialLat?: number;
  initialLon?: number;
  onSelectZone: (zone: LocalZoneSnapshot, suggestedLabel?: string) => void;
}

export const MapLocationPicker: React.FC<MapLocationPickerProps> = ({
  initialLat = 12.9716,
  initialLon = 77.5946,
  onSelectZone,
}) => {
  const { colors, isDark } = useTheme();
  const webRef = useRef<WebView | null>(null);
  const MapWebView = WebView as unknown as React.ComponentType<
    Record<string, unknown> & { ref?: React.Ref<WebView | null> }
  >;

  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [locating, setLocating] = useState(false);
  const [results, setResults] = useState<MapPlaceResult[]>([]);
  const [pinLabel, setPinLabel] = useState('Tap anywhere on map to point location');
  const skipNextAutoSearchRef = useRef(false);

  const runSearch = async (text: string) => {
    const q = text.trim();
    if (!q) {
      setResults([]);
      return;
    }
    setSearching(true);
    try {
      const found = await MapApi.searchPlaces(q, initialLat, initialLon);
      setResults(found);
    } finally {
      setSearching(false);
    }
  };

  useEffect(() => {
    if (skipNextAutoSearchRef.current) {
      skipNextAutoSearchRef.current = false;
      return;
    }
    const q = query.trim();
    if (q.length < 3) {
      if (q.length === 0) setResults([]);
      return;
    }
    const timer = setTimeout(() => {
      runSearch(q);
    }, 400);
    return () => clearTimeout(timer);
  }, [query]);

  const handleSearch = () => runSearch(query);

  const moveMapPin = (lat: number, lon: number, label?: string) => {
    const zone = computeZoneFromCoords(lat, lon, 'map');
    onSelectZone(zone, label);
    if (label) {
      setPinLabel(`${label.split(',').slice(0, 2).join(',')} · #${zone.zoneGeohash5}`);
    } else {
      setPinLabel(`Pinned zone #${zone.zoneGeohash5}`);
    }
    webRef.current?.injectJavaScript(
      `window.movePin && window.movePin(${lat}, ${lon}); true;`
    );
  };

  const handleUseGpsOnMap = async () => {
    setLocating(true);
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status === 'granted') {
        const pos = await Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.Balanced,
        });
        const label = await MapApi.reverseGeocode(
          pos.coords.latitude,
          pos.coords.longitude
        );
        moveMapPin(pos.coords.latitude, pos.coords.longitude, label);
      }
    } catch {
      // Keep current pin if GPS unavailable
    } finally {
      setLocating(false);
    }
  };

  const mapHtml = useMemo(() => {
    const tileUrl =
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}';
    const accent = colors.crimson;

    return `<!DOCTYPE html>
<html>
<head>
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
  <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
  <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
  <style>
    html, body, #map { height: 100%; width: 100%; margin: 0; padding: 0; background: ${colors.bg}; }
    ${isDark ? '.leaflet-tile-pane { filter: invert(92%) hue-rotate(180deg) brightness(95%) contrast(90%); }' : ''}
    .leaflet-control-attribution { font-size: 9px !important; opacity: 0.65; }
  </style>
</head>
<body>
  <div id="map"></div>
  <script>
    const map = L.map('map', { zoomControl: true }).setView([${initialLat}, ${initialLon}], 12);
    L.tileLayer('${tileUrl}', { maxZoom: 18 }).addTo(map);

    let marker = L.circleMarker([${initialLat}, ${initialLon}], {
      radius: 9,
      color: '#ffffff',
      weight: 2.5,
      fillColor: '${accent}',
      fillOpacity: 1
    }).addTo(map);

    let radiusCircle = L.circle([${initialLat}, ${initialLon}], {
      radius: 25000,
      color: '${accent}',
      weight: 1.5,
      fillColor: '${accent}',
      fillOpacity: 0.12
    }).addTo(map);

    function emit(payload) {
      if (window.ReactNativeWebView) {
        window.ReactNativeWebView.postMessage(JSON.stringify(payload));
      }
    }

    window.movePin = function(lat, lon) {
      marker.setLatLng([lat, lon]);
      radiusCircle.setLatLng([lat, lon]);
      map.setView([lat, lon], 12, { animate: true });
    };

    map.on('click', function(e) {
      const { lat, lng } = e.latlng;
      marker.setLatLng([lat, lng]);
      radiusCircle.setLatLng([lat, lng]);
      emit({ lat, lon: lng });
    });
  </script>
</body>
</html>`;
  }, [colors.bg, colors.crimson, initialLat, initialLon, isDark]);

  return (
    <View style={styles.container}>
      <View style={styles.searchRow}>
        <TextInput
          style={[
            styles.searchInput,
            {
              backgroundColor: colors.bg,
              borderColor: colors.border,
              color: colors.text,
            },
          ]}
          placeholder="Search area, street, or city..."
          placeholderTextColor={colors.textMuted}
          value={query}
          onChangeText={setQuery}
          onSubmitEditing={handleSearch}
          returnKeyType="search"
        />
        <Pressable
          onPress={handleSearch}
          disabled={searching}
          style={[styles.searchBtn, { backgroundColor: colors.crimson }]}
        >
          {searching ? (
            <ActivityIndicator size="small" color="#FFF" />
          ) : (
            <Text style={styles.searchBtnText}>Find</Text>
          )}
        </Pressable>
        <Pressable
          onPress={handleUseGpsOnMap}
          disabled={locating}
          style={[
            styles.gpsBtn,
            { backgroundColor: colors.surfaceMuted, borderColor: colors.border },
          ]}
        >
          {locating ? (
            <ActivityIndicator size="small" color={colors.crimson} />
          ) : (
            <Text style={[styles.gpsBtnText, { color: colors.text }]}>GPS</Text>
          )}
        </Pressable>
      </View>

      {results.length > 0 && (
        <View
          style={[
            styles.resultsBox,
            { backgroundColor: colors.bg, borderColor: colors.border },
          ]}
        >
          {results.map((item, idx) => (
            <Pressable
              key={item.id}
              onPress={() => {
                skipNextAutoSearchRef.current = true;
                setQuery(item.label.split(',').slice(0, 2).join(','));
                moveMapPin(item.lat, item.lon, item.label);
                setResults([]);
              }}
              style={[
                styles.resultRow,
                idx < results.length - 1 && {
                  borderBottomWidth: 1,
                  borderBottomColor: colors.border,
                },
              ]}
            >
              <Text
                numberOfLines={1}
                style={[styles.resultText, { color: colors.text }]}
              >
                {item.label}
              </Text>
            </Pressable>
          ))}
        </View>
      )}

      <View
        style={[
          styles.mapFrame,
          { borderColor: colors.border, backgroundColor: colors.surfaceMuted },
        ]}
      >
        {Platform.OS === 'web' ? (
          <View style={styles.webFallback}>
            <Text style={[styles.webText, { color: colors.textSecondary }]}>
              Interactive map preview runs on Android/iOS. Use search above to
              pin a location.
            </Text>
          </View>
        ) : (
          <MapWebView
            ref={webRef}
            source={{ html: mapHtml, baseUrl: 'https://find-blood-api.onrender.com' }}
            style={styles.webview}
            originWhitelist={['*']}
            javaScriptEnabled
            domStorageEnabled
            onMessage={async (ev: WebViewMessageEvent) => {
              try {
                const payload = JSON.parse(ev.nativeEvent.data) as {
                  lat: number;
                  lon: number;
                };
                if (typeof payload.lat === 'number' && typeof payload.lon === 'number') {
                  const zone = computeZoneFromCoords(payload.lat, payload.lon, 'map');
                  setPinLabel(`Pinned zone #${zone.zoneGeohash5}`);
                  onSelectZone(zone);
                  const label = await MapApi.reverseGeocode(payload.lat, payload.lon);
                  if (label) {
                    setPinLabel(
                      `${label.split(',').slice(0, 2).join(',')} · #${zone.zoneGeohash5}`
                    );
                    onSelectZone(zone, label);
                  }
                }
              } catch {
                // Ignore malformed message
              }
            }}
          />
        )}
      </View>

      <Text style={[styles.pinCaption, { color: colors.textSecondary }]}>
        {pinLabel} · 25 km broadcast circle ({MapApi.getProviderName()})
      </Text>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    marginTop: 6,
  },
  searchRow: {
    flexDirection: 'row',
    gap: 6,
    marginBottom: 8,
  },
  searchInput: {
    flex: 1,
    borderWidth: 1,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 13,
  },
  searchBtn: {
    paddingHorizontal: 13,
    borderRadius: RADIUS.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchBtnText: {
    color: '#FFF',
    fontSize: 13,
    fontWeight: '600',
  },
  gpsBtn: {
    paddingHorizontal: 11,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  gpsBtnText: {
    fontSize: 12,
    fontWeight: '600',
  },
  resultsBox: {
    borderWidth: 1,
    borderRadius: RADIUS.sm,
    marginBottom: 8,
    overflow: 'hidden',
  },
  resultRow: {
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  resultText: {
    fontSize: 12,
  },
  mapFrame: {
    height: 220,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    overflow: 'hidden',
  },
  webview: {
    flex: 1,
  },
  webFallback: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
  },
  webText: {
    fontSize: 12,
    textAlign: 'center',
  },
  pinCaption: {
    fontSize: 11,
    marginTop: 6,
  },
});
