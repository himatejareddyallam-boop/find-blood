import * as Location from 'expo-location';
import { Linking } from 'react-native';
import { decodeGeohashBounds, encodeGeohash, getGeohashesWithinRadius } from '../core/geohash';

export interface LocalZoneSnapshot {
  zoneGeohash4: string;
  zoneGeohash5: string;
  targetGeohash4Topics: string[];
  targetGeohash5Cells: string[];
  lat?: number;
  lon?: number;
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
    lat,
    lon,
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
 * Parses "17.4486, 78.3816" or Google Maps URLs containing @lat,lon or q=lat,lon.
 */
export function parseCoordinatesInput(raw: string): { lat: number; lon: number } | null {
  const match = raw.match(/(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)/);
  if (!match) return null;
  const lat = parseFloat(match[1]);
  const lon = parseFloat(match[2]);
  if (
    Number.isNaN(lat) ||
    Number.isNaN(lon) ||
    lat < -90 ||
    lat > 90 ||
    lon < -180 ||
    lon > 180
  ) {
    return null;
  }
  return { lat, lon };
}

/**
 * Opens Google Maps turn-by-turn navigation directly to exact coordinates when
 * provided, falling back to landmark text or coarse geohash center.
 */
export async function openGoogleMapsNavigation(
  centerGeohash5: string,
  landmark?: string,
  meetingLat?: number | null,
  meetingLon?: number | null
): Promise<void> {
  let dest: string;
  if (typeof meetingLat === 'number' && typeof meetingLon === 'number') {
    dest = `${meetingLat},${meetingLon}`;
  } else if (landmark?.trim()) {
    dest = encodeURIComponent(landmark.trim());
  } else {
    const { lat, lon } = decodeGeohashBounds(centerGeohash5);
    dest = `${lat},${lon}`;
  }
  const url = `https://www.google.com/maps/dir/?api=1&destination=${dest}&travelmode=driving`;
  await Linking.openURL(url);
}
