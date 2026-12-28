const GOOGLE_MAPS_KEY = process.env.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY?.trim() || '';
const MAPBOX_TOKEN = process.env.EXPO_PUBLIC_MAPBOX_TOKEN?.trim() || '';

export interface MapPlaceResult {
  id: string;
  label: string;
  lat: number;
  lon: number;
}

export const MapApi = {
  getProviderName(): string {
    return 'OpenStreetMap · Photon';
  },

  /**
   * Searches for areas, landmarks, or addresses.
   * Tries Google Places if billed/authorized, otherwise uses Photon (OSM fuzzy
   * autocomplete biased near biasLat/biasLon) with Nominatim fallback.
   */
  async searchPlaces(
    query: string,
    biasLat?: number,
    biasLon?: number
  ): Promise<MapPlaceResult[]> {
    const q = query.trim();
    if (!q) return [];

    if (GOOGLE_MAPS_KEY) {
      try {
        const locParam =
          typeof biasLat === 'number' && typeof biasLon === 'number'
            ? `&location=${biasLat},${biasLon}&radius=50000`
            : '';
        const res = await fetch(
          `https://maps.googleapis.com/maps/api/place/textsearch/json?query=${encodeURIComponent(
            q
          )}${locParam}&key=${encodeURIComponent(GOOGLE_MAPS_KEY)}`
        );
        if (res.ok) {
          const data = (await res.json()) as {
            status?: string;
            results?: Array<{
              place_id: string;
              name: string;
              formatted_address?: string;
              geometry?: { location?: { lat: number; lng: number } };
            }>;
          };
          if (data.status === 'OK' && data.results?.length) {
            return data.results
              .filter((r) => r.geometry?.location)
              .slice(0, 6)
              .map((r) => ({
                id: r.place_id,
                label: r.formatted_address
                  ? `${r.name}, ${r.formatted_address}`
                  : r.name,
                lat: r.geometry!.location!.lat,
                lon: r.geometry!.location!.lng,
              }));
          }
        }
      } catch {
        // Fall through to Photon
      }
    }

    if (MAPBOX_TOKEN) {
      try {
        const prox =
          typeof biasLat === 'number' && typeof biasLon === 'number'
            ? `&proximity=${biasLon},${biasLat}`
            : '';
        const res = await fetch(
          `https://api.mapbox.com/geocoding/v5/mapbox.places/${encodeURIComponent(
            q
          )}.json?limit=6${prox}&access_token=${encodeURIComponent(MAPBOX_TOKEN)}`
        );
        if (res.ok) {
          const data = (await res.json()) as {
            features?: Array<{ id: string; place_name: string; center: [number, number] }>;
          };
          if (data.features?.length) {
            return data.features.map((f) => ({
              id: f.id,
              label: f.place_name,
              lat: f.center[1],
              lon: f.center[0],
            }));
          }
        }
      } catch {
        // Fall through to Photon
      }
    }

    // Photon (Komoot OpenStreetMap fuzzy autocomplete, zero API key needed)
    try {
      const bias =
        typeof biasLat === 'number' && typeof biasLon === 'number'
          ? `&lat=${biasLat}&lon=${biasLon}`
          : '';
      const pRes = await fetch(
        `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=6${bias}`,
        { headers: { 'User-Agent': 'FindBloodApp/1.0' } }
      );
      if (pRes.ok) {
        const pData = (await pRes.json()) as {
          features?: Array<{
            geometry: { coordinates: [number, number] };
            properties: {
              osm_id?: number;
              name?: string;
              street?: string;
              city?: string;
              state?: string;
              country?: string;
            };
          }>;
        };
        const mapped = (pData.features || [])
          .map((f, idx) => {
            const p = f.properties || {};
            const parts = [p.name, p.street, p.city, p.state, p.country].filter(Boolean);
            return {
              id: `ph_${p.osm_id ?? idx}_${f.geometry.coordinates[0]}`,
              label: Array.from(new Set(parts)).join(', '),
              lat: f.geometry.coordinates[1],
              lon: f.geometry.coordinates[0],
            };
          })
          .filter((item) => item.label.length > 0);

        if (mapped.length > 0) return mapped;
      }
    } catch {
      // Fall through to Nominatim
    }

    const res = await fetch(
      `https://nominatim.openstreetmap.org/search?format=json&limit=6&q=${encodeURIComponent(
        q
      )}`,
      { headers: { 'User-Agent': 'FindBloodApp/1.0' } }
    );
    if (!res.ok) return [];
    const data = (await res.json()) as Array<{
      place_id: number;
      display_name: string;
      lat: string;
      lon: string;
    }>;
    return data.map((d) => ({
      id: String(d.place_id),
      label: d.display_name,
      lat: parseFloat(d.lat),
      lon: parseFloat(d.lon),
    }));
  },

  /**
   * Reverse-geocodes (lat, lon) to a human-readable area name.
   */
  async reverseGeocode(lat: number, lon: number): Promise<string | undefined> {
    try {
      const res = await fetch(
        `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lon}&zoom=16`,
        { headers: { 'User-Agent': 'FindBloodApp/1.0' } }
      );
      if (!res.ok) return undefined;
      const data = (await res.json()) as { display_name?: string };
      return data.display_name;
    } catch {
      return undefined;
    }
  },
};
