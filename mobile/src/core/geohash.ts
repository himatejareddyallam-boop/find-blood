const BASE32 = '0123456789bcdefghjkmnpqrstuvwxyz';
const EARTH_RADIUS_KM = 6371;

export interface GeohashBounds {
  minLat: number;
  maxLat: number;
  minLon: number;
  maxLon: number;
  lat: number;
  lon: number;
}

/**
 * Encodes latitude/longitude into a Base32 geohash string on-device.
 * Coordinates never leave the device; only the coarse geohash is used.
 */
export function encodeGeohash(lat: number, lon: number, precision = 5): string {
  let idx = 0;
  let bit = 0;
  let evenBit = true;
  let geohash = '';

  let latMin = -90;
  let latMax = 90;
  let lonMin = -180;
  let lonMax = 180;

  while (geohash.length < precision) {
    if (evenBit) {
      const lonMid = (lonMin + lonMax) / 2;
      if (lon >= lonMid) {
        idx = idx * 2 + 1;
        lonMin = lonMid;
      } else {
        idx = idx * 2;
        lonMax = lonMid;
      }
    } else {
      const latMid = (latMin + latMax) / 2;
      if (lat >= latMid) {
        idx = idx * 2 + 1;
        latMin = latMid;
      } else {
        idx = idx * 2;
        latMax = latMid;
      }
    }
    evenBit = !evenBit;

    if (++bit === 5) {
      geohash += BASE32[idx];
      bit = 0;
      idx = 0;
    }
  }

  return geohash;
}

/**
 * Decodes a geohash into its bounding box and center point.
 */
export function decodeGeohashBounds(geohash: string): GeohashBounds {
  let evenBit = true;
  let latMin = -90;
  let latMax = 90;
  let lonMin = -180;
  let lonMax = 180;

  for (const ch of geohash.toLowerCase()) {
    const idx = BASE32.indexOf(ch);
    if (idx === -1) {
      throw new Error(`Invalid geohash character: ${ch}`);
    }
    for (let n = 4; n >= 0; n--) {
      const bitN = (idx >> n) & 1;
      if (evenBit) {
        const lonMid = (lonMin + lonMax) / 2;
        if (bitN === 1) {
          lonMin = lonMid;
        } else {
          lonMax = lonMid;
        }
      } else {
        const latMid = (latMin + latMax) / 2;
        if (bitN === 1) {
          latMin = latMid;
        } else {
          latMax = latMid;
        }
      }
      evenBit = !evenBit;
    }
  }

  return {
    minLat: latMin,
    maxLat: latMax,
    minLon: lonMin,
    maxLon: lonMax,
    lat: (latMin + latMax) / 2,
    lon: (lonMin + lonMax) / 2,
  };
}

function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function haversineDistanceKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_KM * c;
}

/**
 * Computes the minimum distance (in km) from (lat, lon) to any point inside the geohash cell.
 * Guarantees no edge cell overlapping the 25 km circle is missed.
 */
function minDistanceToCellKm(lat: number, lon: number, bounds: GeohashBounds): number {
  const clampedLat = Math.max(bounds.minLat, Math.min(lat, bounds.maxLat));
  const clampedLon = Math.max(bounds.minLon, Math.min(lon, bounds.maxLon));
  return haversineDistanceKm(lat, lon, clampedLat, clampedLon);
}

/**
 * Returns all unique geohashes of `precision` whose bounding box intersects
 * a circle of `radiusKm` (default 25 km) around `(lat, lon)`.
 */
export function getGeohashesWithinRadius(
  lat: number,
  lon: number,
  radiusKm = 25,
  precision = 4
): string[] {
  const centerHash = encodeGeohash(lat, lon, precision);
  const centerBounds = decodeGeohashBounds(centerHash);

  const cellHeightDeg = centerBounds.maxLat - centerBounds.minLat;
  const cellWidthDeg = centerBounds.maxLon - centerBounds.minLon;

  const latDeltaDeg = (radiusKm / EARTH_RADIUS_KM) * (180 / Math.PI);
  const cosLat = Math.max(0.01, Math.cos(toRad(lat)));
  const lonDeltaDeg = latDeltaDeg / cosLat;

  const stepsLat = Math.ceil(latDeltaDeg / cellHeightDeg) + 1;
  const stepsLon = Math.ceil(lonDeltaDeg / cellWidthDeg) + 1;

  const result = new Set<string>();

  for (let i = -stepsLat; i <= stepsLat; i++) {
    const sampleLat = Math.max(-89.999, Math.min(89.999, centerBounds.lat + i * cellHeightDeg));
    for (let j = -stepsLon; j <= stepsLon; j++) {
      let sampleLon = centerBounds.lon + j * cellWidthDeg;
      if (sampleLon > 180) sampleLon -= 360;
      if (sampleLon < -180) sampleLon += 360;

      const hash = encodeGeohash(sampleLat, sampleLon, precision);
      if (result.has(hash)) continue;

      const bounds = decodeGeohashBounds(hash);
      if (minDistanceToCellKm(lat, lon, bounds) <= radiusKm) {
        result.add(hash);
      }
    }
  }

  return Array.from(result).sort();
}

/**
 * Local-only distance check between a donor's coarse geohash and a request's coarse geohash.
 * Ensures zero central location tracking while filtering to <= 25 km on-device.
 */
export function isGeohashWithinRadius(
  donorGeohash: string,
  requestGeohash: string,
  radiusKm = 25
): boolean {
  const donorBounds = decodeGeohashBounds(donorGeohash);
  const reqBounds = decodeGeohashBounds(requestGeohash);
  return haversineDistanceKm(donorBounds.lat, donorBounds.lon, reqBounds.lat, reqBounds.lon) <= radiusKm;
}
