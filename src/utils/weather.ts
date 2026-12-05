import type { WeatherLocation } from "../types/bbnote";

export type WeatherIconKind =
  | "clear-day"
  | "clear-night"
  | "partly-cloudy-day"
  | "partly-cloudy-night"
  | "cloudy"
  | "fog"
  | "drizzle"
  | "rain"
  | "snow"
  | "thunder";

export interface WeatherMeta {
  label: string;
  icon: WeatherIconKind;
  accent: string;
}

export interface WeatherSnapshot {
  location: WeatherLocation;
  isAutoLocation: boolean;
  temperature: number;
  apparentTemperature: number;
  tempMax: number;
  tempMin: number;
  weatherCode: number;
  isDay: boolean;
  humidity?: number;
  windSpeed?: number;
  fetchedAt: number; // Unix ms
}

export interface CitySearchResult extends WeatherLocation {
  id: string;
  country?: string;
}

const CACHE_KEY = "bbnote.weatherCache.v1";
const AUTO_LOC_CACHE_KEY = "bbnote.autoLocation.v1";
const AUTO_LOC_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours

export function describeWeatherCode(code: number, isDay = true): WeatherMeta {
  if (code === 0) {
    return {
      label: "晴",
      icon: isDay ? "clear-day" : "clear-night",
      accent: isDay ? "#fbbf24" : "#93c5fd",
    };
  }
  if (code === 1) {
    return {
      label: "晴间多云",
      icon: isDay ? "partly-cloudy-day" : "partly-cloudy-night",
      accent: isDay ? "#fcd34d" : "#93c5fd",
    };
  }
  if (code === 2) {
    return {
      label: "多云",
      icon: isDay ? "partly-cloudy-day" : "partly-cloudy-night",
      accent: "#cbd5e1",
    };
  }
  if (code === 3) {
    return { label: "阴", icon: "cloudy", accent: "#94a3b8" };
  }
  if (code === 45 || code === 48) {
    return { label: code === 48 ? "冻雾" : "雾", icon: "fog", accent: "#94a3b8" };
  }
  if (code === 51 || code === 53 || code === 55) {
    return { label: "细雨", icon: "drizzle", accent: "#7dd3fc" };
  }
  if (code === 56 || code === 57) {
    return { label: "冻毛毛雨", icon: "drizzle", accent: "#7dd3fc" };
  }
  if (code === 61 || code === 63 || code === 65) {
    const label = code === 61 ? "小雨" : code === 63 ? "中雨" : "大雨";
    return { label, icon: "rain", accent: "#38bdf8" };
  }
  if (code === 66 || code === 67) {
    return { label: "冻雨", icon: "rain", accent: "#38bdf8" };
  }
  if (code === 71 || code === 73 || code === 75 || code === 77) {
    const label =
      code === 71 ? "小雪" : code === 73 ? "中雪" : code === 75 ? "大雪" : "阵雪";
    return { label, icon: "snow", accent: "#e0f2fe" };
  }
  if (code === 80 || code === 81 || code === 82) {
    return {
      label: code === 82 ? "强阵雨" : "阵雨",
      icon: "rain",
      accent: "#38bdf8",
    };
  }
  if (code === 85 || code === 86) {
    return { label: "阵雪", icon: "snow", accent: "#e0f2fe" };
  }
  if (code === 95 || code === 96 || code === 99) {
    return {
      label: code === 95 ? "雷阵雨" : "强雷暴",
      icon: "thunder",
      accent: "#facc15",
    };
  }
  return { label: "多云", icon: "cloudy", accent: "#cbd5e1" };
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 7000): Promise<T> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: "application/json" },
    });
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }
    return (await resp.json()) as T;
  } finally {
    window.clearTimeout(timer);
  }
}

export function loadCachedWeather(): WeatherSnapshot | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as WeatherSnapshot;
    if (
      parsed &&
      parsed.location &&
      typeof parsed.temperature === "number" &&
      typeof parsed.fetchedAt === "number"
    ) {
      return parsed;
    }
  } catch {
    // ignore corrupted cache
  }
  return null;
}

export function saveCachedWeather(snapshot: WeatherSnapshot): void {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(snapshot));
  } catch {
    // ignore storage quota errors
  }
}

interface CachedAutoLoc {
  location: WeatherLocation;
  savedAt: number;
}

function loadCachedAutoLocation(): WeatherLocation | null {
  try {
    const raw = localStorage.getItem(AUTO_LOC_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedAutoLoc;
    if (
      parsed &&
      parsed.location &&
      Date.now() - parsed.savedAt < AUTO_LOC_TTL_MS
    ) {
      return parsed.location;
    }
  } catch {
    // ignore
  }
  return null;
}

function saveCachedAutoLocation(location: WeatherLocation): void {
  try {
    const payload: CachedAutoLoc = { location, savedAt: Date.now() };
    localStorage.setItem(AUTO_LOC_CACHE_KEY, JSON.stringify(payload));
  } catch {
    // ignore
  }
}

export function clearCachedAutoLocation(): void {
  try {
    localStorage.removeItem(AUTO_LOC_CACHE_KEY);
  } catch {
    // ignore
  }
}

async function queryGeocodingRaw(query: string, count = 6): Promise<CitySearchResult[]> {
  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(
    query
  )}&count=${count}&language=zh&format=json`;
  const data = await fetchJsonWithTimeout<{
    results?: Array<{
      id: number;
      name: string;
      admin1?: string;
      country?: string;
      latitude: number;
      longitude: number;
    }>;
  }>(url, 6500);

  if (!Array.isArray(data.results)) return [];
  return data.results.map((r) => ({
    id: String(r.id),
    name: r.name,
    admin: r.admin1,
    country: r.country,
    latitude: r.latitude,
    longitude: r.longitude,
  }));
}

/**
 * Search cities via Open-Meteo Geocoding API (free, no key, supports Chinese names).
 * Automatically strips trailing "市"/"区"/"县" as fallback when exact suffix returns empty.
 */
export async function searchCities(keyword: string): Promise<CitySearchResult[]> {
  const trimmed = keyword.trim();
  if (!trimmed) return [];

  const direct = await queryGeocodingRaw(trimmed, 6);
  if (direct.length > 0) return direct;

  const stripped = trimmed.replace(/[市区县省]$/, "");
  if (stripped && stripped !== trimmed) {
    return queryGeocodingRaw(stripped, 6);
  }
  return [];
}

/** Try resolving an English IP city name to localized Chinese display name via Open-Meteo. */
async function localizeCityName(
  rawCity: string,
  lat: number,
  lon: number
): Promise<string> {
  if (!rawCity || /[\u4e00-\u9fa5]/.test(rawCity)) return rawCity;
  try {
    const candidates = await queryGeocodingRaw(rawCity, 4);
    const matched = candidates.find(
      (c) => Math.abs(c.latitude - lat) < 1.2 && Math.abs(c.longitude - lon) < 1.2
    );
    if (matched?.name) return matched.name;
  } catch {
    // fallback to original name
  }
  return rawCity;
}

/**
 * Auto-detect current city & coordinates via free HTTPS IP geolocation providers
 * with multi-provider fallback and 6-hour local cache.
 */
export async function detectLocationByIp(forceRefresh = false): Promise<WeatherLocation> {
  if (!forceRefresh) {
    const cached = loadCachedAutoLocation();
    if (cached) return cached;
  }

  const providers: Array<() => Promise<WeatherLocation | null>> = [
    async () => {
      const res = await fetchJsonWithTimeout<{
        success?: boolean;
        city?: string;
        region?: string;
        latitude?: number;
        longitude?: number;
      }>("https://ipwho.is/", 5500);
      if (
        res.success !== false &&
        typeof res.latitude === "number" &&
        typeof res.longitude === "number"
      ) {
        const rawName = (res.city || res.region || "当前位置").trim();
        const name = await localizeCityName(rawName, res.latitude, res.longitude);
        return {
          name,
          admin: res.region,
          latitude: res.latitude,
          longitude: res.longitude,
        };
      }
      return null;
    },
    async () => {
      const res = await fetchJsonWithTimeout<{
        city?: string;
        region?: string;
        latitude?: string | number;
        longitude?: string | number;
      }>("https://get.geojs.io/v1/ip/geo.json", 5500);
      const lat = Number(res.latitude);
      const lon = Number(res.longitude);
      if (Number.isFinite(lat) && Number.isFinite(lon)) {
        const rawName = (res.city || res.region || "当前位置").trim();
        const name = await localizeCityName(rawName, lat, lon);
        return {
          name,
          admin: res.region,
          latitude: lat,
          longitude: lon,
        };
      }
      return null;
    },
    async () => {
      const res = await fetchJsonWithTimeout<{
        city?: string;
        region?: string;
        latitude?: number;
        longitude?: number;
      }>("https://ipapi.co/json/", 5500);
      if (typeof res.latitude === "number" && typeof res.longitude === "number") {
        const rawName = (res.city || res.region || "当前位置").trim();
        const name = await localizeCityName(rawName, res.latitude, res.longitude);
        return {
          name,
          admin: res.region,
          latitude: res.latitude,
          longitude: res.longitude,
        };
      }
      return null;
    },
  ];

  for (const runProvider of providers) {
    try {
      const loc = await runProvider();
      if (loc) {
        saveCachedAutoLocation(loc);
        return loc;
      }
    } catch {
      // try next provider
    }
  }

  throw new Error("自动定位失败，请点击城市名手动选择");
}

/**
 * Fetch live weather + today's high/low from Open-Meteo (free, zero API key).
 */
export async function fetchOpenMeteoWeather(
  location: WeatherLocation,
  isAutoLocation: boolean
): Promise<WeatherSnapshot> {
  const url =
    `https://api.open-meteo.com/v1/forecast` +
    `?latitude=${location.latitude.toFixed(4)}` +
    `&longitude=${location.longitude.toFixed(4)}` +
    `&current=temperature_2m,apparent_temperature,weather_code,is_day,relative_humidity_2m,wind_speed_10m` +
    `&daily=temperature_2m_max,temperature_2m_min` +
    `&timezone=auto&forecast_days=1`;

  const res = await fetchJsonWithTimeout<{
    current?: {
      temperature_2m: number;
      apparent_temperature?: number;
      weather_code: number;
      is_day?: number;
      relative_humidity_2m?: number;
      wind_speed_10m?: number;
    };
    daily?: {
      temperature_2m_max?: number[];
      temperature_2m_min?: number[];
    };
  }>(url, 7500);

  if (!res.current || typeof res.current.temperature_2m !== "number") {
    throw new Error("天气数据格式异常");
  }

  const temp = Math.round(res.current.temperature_2m);
  const apparent = Math.round(res.current.apparent_temperature ?? res.current.temperature_2m);
  const maxRaw = res.daily?.temperature_2m_max?.[0];
  const minRaw = res.daily?.temperature_2m_min?.[0];

  const snapshot: WeatherSnapshot = {
    location,
    isAutoLocation,
    temperature: temp,
    apparentTemperature: apparent,
    tempMax: typeof maxRaw === "number" ? Math.round(maxRaw) : temp,
    tempMin: typeof minRaw === "number" ? Math.round(minRaw) : temp,
    weatherCode: res.current.weather_code ?? 0,
    isDay: res.current.is_day !== 0,
    humidity:
      typeof res.current.relative_humidity_2m === "number"
        ? Math.round(res.current.relative_humidity_2m)
        : undefined,
    windSpeed:
      typeof res.current.wind_speed_10m === "number"
        ? Math.round(res.current.wind_speed_10m)
        : undefined,
    fetchedAt: Date.now(),
  };

  saveCachedWeather(snapshot);
  return snapshot;
}
