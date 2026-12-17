import * as Location from 'expo-location';
import React, { useRef, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import MapView, { Circle, MapPressEvent, Marker } from 'react-native-maps';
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
  const mapRef = useRef<MapView | null>(null);

  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [locating, setLocating] = useState(false);
  const [results, setResults] = useState<MapPlaceResult[]>([]);
  const [pinCoords, setPinCoords] = useState({
    latitude: initialLat,
    longitude: initialLon,
  });
  const [pinLabel, setPinLabel] = useState('Tap anywhere on map to point location');

  const handleSearch = async () => {
    const q = query.trim();
    if (!q) return;
    setSearching(true);
    try {
      const found = await MapApi.searchPlaces(q);
      setResults(found);
    } finally {
      setSearching(false);
    }
  };

  const moveMapPin = (lat: number, lon: number, label?: string) => {
    const next = { latitude: lat, longitude: lon };
    setPinCoords(next);
    const zone = computeZoneFromCoords(lat, lon, 'map');
    onSelectZone(zone, label);
    if (label) {
      setPinLabel(`${label.split(',').slice(0, 2).join(',')} · #${zone.zoneGeohash5}`);
    } else {
      setPinLabel(`Pinned zone #${zone.zoneGeohash5}`);
    }
    mapRef.current?.animateToRegion(
      {
        latitude: lat,
        longitude: lon,
        latitudeDelta: 0.12,
        longitudeDelta: 0.12,
      },
      350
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

  const handleMapPoint = async (lat: number, lon: number) => {
    const zone = computeZoneFromCoords(lat, lon, 'map');
    setPinCoords({ latitude: lat, longitude: lon });
    setPinLabel(`Pinned zone #${zone.zoneGeohash5}`);
    onSelectZone(zone);
    const label = await MapApi.reverseGeocode(lat, lon);
    if (label) {
      setPinLabel(`${label.split(',').slice(0, 2).join(',')} · #${zone.zoneGeohash5}`);
      onSelectZone(zone, label);
    }
  };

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
              Native Maps UI runs on Android/iOS Expo Go. Use search above to
              pin a location.
            </Text>
          </View>
        ) : (
          <MapView
            ref={mapRef}
            style={styles.map}
            userInterfaceStyle={isDark ? 'dark' : 'light'}
            showsUserLocation
            showsMyLocationButton
            initialRegion={{
              latitude: initialLat,
              longitude: initialLon,
              latitudeDelta: 0.25,
              longitudeDelta: 0.25,
            }}
            onPress={(e: MapPressEvent) => {
              const { latitude, longitude } = e.nativeEvent.coordinate;
              handleMapPoint(latitude, longitude);
            }}
          >
            <Circle
              center={pinCoords}
              radius={25000}
              strokeColor={colors.crimson}
              fillColor="rgba(225, 29, 72, 0.12)"
              strokeWidth={1.5}
            />
            <Marker
              coordinate={pinCoords}
              draggable
              pinColor={colors.crimson}
              onDragEnd={(e) => {
                const { latitude, longitude } = e.nativeEvent.coordinate;
                handleMapPoint(latitude, longitude);
              }}
            />
          </MapView>
        )}
      </View>

      <Text style={[styles.pinCaption, { color: colors.textSecondary }]}>
        {pinLabel} · 25 km broadcast circle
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
    height: 230,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    overflow: 'hidden',
  },
  map: {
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
