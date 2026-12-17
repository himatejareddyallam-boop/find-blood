import * as Location from 'expo-location';
import { Linking } from 'react-native';
import { decodeGeohashBounds, encodeGeohash, getGeohashesWithinRadius } from '../core/geohash';

export interface LocalZoneSnapshot {
  zoneGeohash4: string;
  zoneGeohash5: string;
  targetGeohash4Topics: string[];
  targetGeohash5Cells: string[];
  source: 'gps' | 'preset' | 'map';
}

export interface ZonePreset {
  label: string;
  lat: number;
  lon: number;
}

export const ZONE_PRESETS: ZonePreset[] = [
  { label: 'Central Metro', lat: 12.9716, lon: 77.5946 },
  { label: 'North District', lat: 13.0827, lon: 80.2707 },
  { label: 'West Bay', lat: 19.076, lon: 72.8777 },
];

/**
 * Computes coarse geohashes on-device. Raw GPS coordinates are discarded
 * immediately and never persisted or transmitted.
 */
export function computeZoneFromCoords(
  lat: number,
  lon: number,
  source: 'gps' | 'preset' | 'map'
): LocalZoneSnapshot {
  return {
    zoneGeohash4: encodeGeohash(lat, lon, 4),
    zoneGeohash5: encodeGeohash(lat, lon, 5),
    targetGeohash4Topics: getGeohashesWithinRadius(lat, lon, 25, 4),
    targetGeohash5Cells: getGeohashesWithinRadius(lat, lon, 25, 5),
    source,
  };
}

export async function detectLocalZone(): Promise<LocalZoneSnapshot> {
  try {
    const { status } = await Location.requestForegroundPermissionsAsync();
    if (status === 'granted') {
      const pos = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      });
      return computeZoneFromCoords(pos.coords.latitude, pos.coords.longitude, 'gps');
    }
  } catch {
    // Fall back to preset zone if GPS is unavailable (e.g., simulator/web)
  }
  const fallback = ZONE_PRESETS[0];
  return computeZoneFromCoords(fallback.lat, fallback.lon, 'preset');
}

/**
 * Opens Google Maps turn-by-turn navigation to the request's coarse geohash
 * zone (preserving zero exact home-address tracking).
 */
export async function openGoogleMapsNavigation(
  centerGeohash5: string
): Promise<void> {
  const { lat, lon } = decodeGeohashBounds(centerGeohash5);
  const url = `https://www.google.com/maps/dir/?api=1&destination=${lat},${lon}&travelmode=driving`;
  await Linking.openURL(url);
}
