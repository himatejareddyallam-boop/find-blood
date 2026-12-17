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
    if (GOOGLE_MAPS_KEY) return 'Google Maps API';
    if (MAPBOX_TOKEN) return 'Mapbox API';
    return 'OpenStreetMap API';
  },

  /**
   * Searches for areas, landmarks, or addresses.
   * Uses Google Places / Mapbox if configured, otherwise OpenStreetMap Nominatim.
   */
  async searchPlaces(query: string): Promise<MapPlaceResult[]> {
    const q = query.trim();
    if (!q) return [];

    if (GOOGLE_MAPS_KEY) {
      const res = await fetch(
        `https://maps.googleapis.com/maps/api/place/textsearch/json?query=${encodeURIComponent(
          q
        )}&key=${encodeURIComponent(GOOGLE_MAPS_KEY)}`
      );
      if (res.ok) {
        const data = (await res.json()) as {
          results?: Array<{
            place_id: string;
            name: string;
            formatted_address?: string;
            geometry?: { location?: { lat: number; lng: number } };
          }>;
        };
        return (data.results || [])
          .filter((r) => r.geometry?.location)
          .slice(0, 5)
          .map((r) => ({
            id: r.place_id,
            label: r.formatted_address ? `${r.name}, ${r.formatted_address}` : r.name,
            lat: r.geometry!.location!.lat,
            lon: r.geometry!.location!.lng,
          }));
      }
    }

    if (MAPBOX_TOKEN) {
      const res = await fetch(
        `https://api.mapbox.com/geocoding/v5/mapbox.places/${encodeURIComponent(
          q
        )}.json?limit=5&access_token=${encodeURIComponent(MAPBOX_TOKEN)}`
      );
      if (res.ok) {
        const data = (await res.json()) as {
          features?: Array<{ id: string; place_name: string; center: [number, number] }>;
        };
        return (data.features || []).map((f) => ({
          id: f.id,
          label: f.place_name,
          lat: f.center[1],
          lon: f.center[0],
        }));
      }
    }

    const res = await fetch(
      `https://nominatim.openstreetmap.org/search?format=json&limit=5&q=${encodeURIComponent(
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
      if (GOOGLE_MAPS_KEY) {
        const res = await fetch(
          `https://maps.googleapis.com/maps/api/geocode/json?latlng=${lat},${lon}&key=${encodeURIComponent(
            GOOGLE_MAPS_KEY
          )}`
        );
        if (res.ok) {
          const data = (await res.json()) as {
            results?: Array<{ formatted_address?: string }>;
          };
          return data.results?.[0]?.formatted_address;
        }
      }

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
