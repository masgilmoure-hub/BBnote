import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Solar } from "lunar-typescript";
import {
  Cloud,
  CloudDrizzle,
  CloudFog,
  CloudLightning,
  CloudMoon,
  CloudRain,
  CloudSnow,
  CloudSun,
  LocateFixed,
  Lock,
  MapPin,
  Moon,
  Pin,
  RefreshCw,
  Search,
  Sun,
  Unlock,
  X,
} from "lucide-react";
import { startWindowDragging } from "../api/bridge";
import { useBbnoteStore } from "../hooks/useBbnoteStore";
import { RoofSnowBank, SnowOverlay } from "./SnowOverlay";
import { TopResizeHandles } from "./TopResizeHandles";
import type { WeatherLocation } from "../types/bbnote";
import { pad2 } from "../utils/date";
import {
  clearCachedAutoLocation,
  describeWeatherCode,
  detectLocationByIp,
  fetchOpenMeteoWeather,
  loadCachedWeather,
  searchCities,
  type CitySearchResult,
  type WeatherIconKind,
  type WeatherSnapshot,
} from "../utils/weather";

const CN_WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"];
const REFRESH_INTERVAL_MS = 30 * 60 * 1000; // 30 minutes

const QUICK_CITIES: WeatherLocation[] = [
  { name: "北京", admin: "北京市", latitude: 39.9042, longitude: 116.4074 },
  { name: "上海", admin: "上海市", latitude: 31.2304, longitude: 121.4737 },
  { name: "广州", admin: "广东省", latitude: 23.1291, longitude: 113.2644 },
  { name: "深圳", admin: "广东省", latitude: 22.5431, longitude: 114.0579 },
  { name: "杭州", admin: "浙江省", latitude: 30.2741, longitude: 120.1551 },
  { name: "成都", admin: "四川省", latitude: 30.5728, longitude: 104.0668 },
];

function WeatherGlyph({ kind, size = 28 }: { kind: WeatherIconKind; size?: number }) {
  switch (kind) {
    case "clear-day":
      return <Sun size={size} strokeWidth={1.9} />;
    case "clear-night":
      return <Moon size={size} strokeWidth={1.9} />;
    case "partly-cloudy-day":
      return <CloudSun size={size} strokeWidth={1.9} />;
    case "partly-cloudy-night":
      return <CloudMoon size={size} strokeWidth={1.9} />;
    case "fog":
      return <CloudFog size={size} strokeWidth={1.9} />;
    case "drizzle":
      return <CloudDrizzle size={size} strokeWidth={1.9} />;
    case "rain":
      return <CloudRain size={size} strokeWidth={1.9} />;
    case "snow":
      return <CloudSnow size={size} strokeWidth={1.9} />;
    case "thunder":
      return <CloudLightning size={size} strokeWidth={1.9} />;
    default:
      return <Cloud size={size} strokeWidth={1.9} />;
  }
}

export function WeatherClockWindow() {
  const {
    data,
    windowState,
    loading,
    initError,
    retryInit,
    updateData,
    toggleLock,
    toggleAlwaysOnTop,
    toggleWindowVisible,
  } = useBbnoteStore();

  const [now, setNow] = useState(() => new Date());
  const [weather, setWeather] = useState<WeatherSnapshot | null>(() => loadCachedWeather());
  const [weatherLoading, setWeatherLoading] = useState(false);
  const [weatherError, setWeatherError] = useState<string | null>(null);

  // Inline city picker overlay state
  const [pickerOpen, setPickerOpen] = useState(false);
  const [cityQuery, setCityQuery] = useState("");
  const [cityResults, setCityResults] = useState<CitySearchResult[]>([]);
  const [searchingCities, setSearchingCities] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const fetchSeqRef = useRef(0);

  const locked = windowState?.weatherClockLocked ?? false;
  const alwaysOnTop = windowState?.weatherClockAlwaysOnTop ?? false;
  const weatherMode = data?.settings.weatherMode ?? "auto";
  const manualLocation = data?.settings.weatherLocation;

  // Live second-accurate clock tick
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const refreshWeather = useCallback(
    async (forceReLocate = false) => {
      const seq = ++fetchSeqRef.current;
      setWeatherLoading(true);
      setWeatherError(null);
      try {
        let targetLoc: WeatherLocation;
        let isAuto = true;
        if (weatherMode === "manual" && manualLocation) {
          targetLoc = manualLocation;
          isAuto = false;
        } else {
          targetLoc = await detectLocationByIp(forceReLocate);
          isAuto = true;
        }
        const snap = await fetchOpenMeteoWeather(targetLoc, isAuto);
        if (seq === fetchSeqRef.current) {
          setWeather(snap);
          setWeatherError(null);
        }
      } catch (err) {
        if (seq === fetchSeqRef.current) {
          setWeatherError(err instanceof Error ? err.message : "天气获取失败");
        }
      } finally {
        if (seq === fetchSeqRef.current) {
          setWeatherLoading(false);
        }
      }
    },
    [weatherMode, manualLocation]
  );

  // Initial fetch + periodic 30-min refresh + refresh when returning online
  useEffect(() => {
    if (loading) return;
    void refreshWeather(false);
    const interval = window.setInterval(() => {
      void refreshWeather(false);
    }, REFRESH_INTERVAL_MS);
    const onOnline = () => void refreshWeather(false);
    window.addEventListener("online", onOnline);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("online", onOnline);
    };
  }, [loading, refreshWeather]);

  // Debounced city search when city picker is open
  useEffect(() => {
    if (!pickerOpen) return;
    const trimmed = cityQuery.trim();
    if (!trimmed) {
      setCityResults([]);
      setSearchingCities(false);
      setSearchError(null);
      return;
    }
    let cancelled = false;
    setSearchingCities(true);
    setSearchError(null);
    const timer = window.setTimeout(async () => {
      try {
        const list = await searchCities(trimmed);
        if (!cancelled) {
          setCityResults(list);
          if (list.length === 0) {
            setSearchError("未找到匹配城市");
          }
        }
      } catch {
        if (!cancelled) {
          setCityResults([]);
          setSearchError("搜索失败，请检查网络");
        }
      } finally {
        if (!cancelled) setSearchingCities(false);
      }
    }, 300);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [pickerOpen, cityQuery]);

  useEffect(() => {
    if (!pickerOpen) return;
    const timer = window.setTimeout(() => searchInputRef.current?.focus(), 30);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setPickerOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [pickerOpen]);

  const handleDragMouseDown = (e: React.MouseEvent) => {
    if (locked || pickerOpen || e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (target.closest("button, input, textarea, select, a")) return;
    startWindowDragging();
  };

  const selectManualCity = (loc: WeatherLocation) => {
    updateData((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        weatherMode: "manual",
        weatherLocation: {
          name: loc.name,
          admin: loc.admin,
          latitude: loc.latitude,
          longitude: loc.longitude,
        },
      },
    }));
    setPickerOpen(false);
    setCityQuery("");
    setCityResults([]);
  };

  const switchToAutoLocation = () => {
    clearCachedAutoLocation();
    const alreadyAuto = weatherMode === "auto" && !manualLocation;
    updateData((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        weatherMode: "auto",
        weatherLocation: undefined,
      },
    }));
    setPickerOpen(false);
    setCityQuery("");
    setCityResults([]);
    if (alreadyAuto) {
      void refreshWeather(true);
    }
  };

  const dateKey = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
  const calendarMeta = useMemo(() => {
    const year = now.getFullYear();
    const month = now.getMonth() + 1;
    const day = now.getDate();
    const solar = Solar.fromYmd(year, month, day);
    const lunar = solar.getLunar();
    const jieQi = lunar.getJieQi();
    const fest = lunar.getFestivals()[0] || solar.getFestivals()[0];
    return {
      solarText: `${month}月${day}日 周${CN_WEEKDAYS[now.getDay()]}`,
      lunarText: `农历${lunar.getMonthInChinese()}月${lunar.getDayInChinese()}`,
      specialTag: fest && fest.length <= 5 ? fest : jieQi || "",
      isFestival: Boolean(fest && fest.length <= 5),
    };
    // Recompute only when calendar date changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dateKey]);

  const hhmm = `${pad2(now.getHours())}:${pad2(now.getMinutes())}`;
  const seconds = pad2(now.getSeconds());

  const weatherMeta = weather
    ? describeWeatherCode(weather.weatherCode, weather.isDay)
    : null;

  const displayCityName =
    weatherMode === "manual" && manualLocation
      ? manualLocation.name
      : weather?.location.name || "定位中…";

  const weatherTooltip = useMemo(() => {
    if (!weather || !weatherMeta) return "点击右上角刷新天气";
    const updatedDate = new Date(weather.fetchedAt);
    const updatedStr = `${pad2(updatedDate.getHours())}:${pad2(updatedDate.getMinutes())}`;
    const parts = [
      `${weather.location.name} · ${weatherMeta.label}`,
      `体感 ${weather.apparentTemperature}°C`,
    ];
    if (typeof weather.humidity === "number") parts.push(`湿度 ${weather.humidity}%`);
    if (typeof weather.windSpeed === "number") parts.push(`风速 ${weather.windSpeed} km/h`);
    parts.push(`更新于 ${updatedStr}`);
    return parts.join(" · ");
  }, [weather, weatherMeta]);

  if (loading || !data) {
    return (
      <div className="widget-shell weather-shell" style={{ alignItems: "center", justifyContent: "center" }}>
        {initError ? (
          <button type="button" className="todo-confirm-btn" onClick={retryInit}>
            重新加载
          </button>
        ) : (
          <div className="todo-empty" style={{ padding: 10 }}>正在加载时钟与天气…</div>
        )}
      </div>
    );
  }

  const snowEnabled = data.settings.snowEffect !== false;

  return (
    <div className={`widget-stage ${snowEnabled ? "has-snow-roof" : ""}`}>
      <RoofSnowBank enabled={snowEnabled} wide={false} />
      <div
        className={`widget-shell weather-shell ${locked ? "is-locked" : ""}`}
        onMouseDown={handleDragMouseDown}
      >
        <TopResizeHandles enabled={!locked && snowEnabled} />
        <SnowOverlay enabled={snowEnabled} variant="full" />
        {/* Subtle Top Chrome Bar */}
      <header className="weather-header">
        <button
          type="button"
          className="weather-city-btn"
          title="点击切换城市或重新自动定位"
          onClick={() => setPickerOpen((o) => !o)}
        >
          {weatherMode === "auto" ? (
            <LocateFixed size={12} className="weather-city-icon is-auto" />
          ) : (
            <MapPin size={12} className="weather-city-icon" />
          )}
          <span className="weather-city-name">{displayCityName}</span>
        </button>

        <div className="weather-actions">
          <button
            type="button"
            className="icon-btn weather-mini-btn"
            title="立即刷新天气"
            aria-label="刷新天气"
            disabled={weatherLoading}
            onClick={() => void refreshWeather(weatherMode === "auto")}
          >
            <RefreshCw size={12} className={weatherLoading ? "is-spinning" : ""} />
          </button>
          <button
            type="button"
            className={`icon-btn weather-mini-btn ${alwaysOnTop ? "is-active" : ""}`}
            title={alwaysOnTop ? "取消置顶（回到桌面底层）" : "临时置顶小窗"}
            aria-label="切换时钟天气窗口置顶"
            onClick={() => toggleAlwaysOnTop("weather-clock", !alwaysOnTop)}
          >
            <Pin size={12} />
          </button>
          <button
            type="button"
            className={`icon-btn weather-mini-btn ${locked ? "is-active" : ""}`}
            title={locked ? "解锁窗口位置与大小" : "锁定窗口防止误触"}
            aria-label="切换时钟天气窗口锁定"
            onClick={() => toggleLock("weather-clock", !locked)}
          >
            {locked ? <Lock size={12} /> : <Unlock size={12} />}
          </button>
          <button
            type="button"
            className="icon-btn weather-mini-btn is-close"
            title="关闭时钟与天气窗口（可从托盘或主窗口重新打开）"
            aria-label="关闭时钟与天气窗口"
            onClick={() => toggleWindowVisible("weather-clock", false)}
          >
            <X size={13} />
          </button>
        </div>
      </header>

      {/* Main Dual-Zone Body: Clock Left + Weather Right */}
      <main className="weather-main">
        <div className="clock-zone">
          <div className="clock-time-row" aria-label={`当前时间 ${hhmm}:${seconds}`}>
            <span className="clock-hhmm">{hhmm}</span>
            <span className="clock-ss">{seconds}</span>
          </div>
          <div className="clock-date-row">
            <span>{calendarMeta.solarText}</span>
            <span className="clock-sep">·</span>
            <span>{calendarMeta.lunarText}</span>
            {calendarMeta.specialTag && (
              <span
                className={`clock-special-tag ${
                  calendarMeta.isFestival ? "is-festival" : "is-jieqi"
                }`}
              >
                {calendarMeta.specialTag}
              </span>
            )}
          </div>
        </div>

        <div className="weather-divider" />

        <div className="weather-zone" title={weatherTooltip}>
          {weather && weatherMeta ? (
            <>
              <div className="weather-temp-row">
                <span className="weather-glyph" style={{ color: weatherMeta.accent }}>
                  <WeatherGlyph kind={weatherMeta.icon} size={26} />
                </span>
                <span className="weather-temp">{weather.temperature}°</span>
              </div>
              <div className="weather-cond-line">
                <span className="weather-cond-label">{weatherMeta.label}</span>
                <span className="weather-range">
                  {weather.tempMin}° / {weather.tempMax}°
                </span>
              </div>
            </>
          ) : weatherLoading ? (
            <div className="weather-status-box">
              <RefreshCw size={16} className="is-spinning weather-status-icon" />
              <span>获取天气中…</span>
            </div>
          ) : (
            <button
              type="button"
              className="weather-retry-btn"
              onClick={() => {
                if (weatherError?.includes("手动")) {
                  setPickerOpen(true);
                } else {
                  void refreshWeather(weatherMode === "auto");
                }
              }}
            >
              <Cloud size={17} />
              <span>{weatherError ? "点此重试/选城" : "获取天气"}</span>
            </button>
          )}
        </div>
      </main>

      {/* Inline City Picker Overlay */}
      {pickerOpen && (
        <div
          className="weather-picker-overlay"
          role="dialog"
          aria-label="切换天气城市"
          onMouseDown={(e) => e.stopPropagation()}
        >
          <div className="weather-picker-top">
            <div className="weather-search-wrap">
              <Search size={12} className="weather-search-icon" />
              <input
                ref={searchInputRef}
                type="text"
                className="weather-search-input"
                value={cityQuery}
                placeholder="搜城市，如 上海 / 北京（Enter 确认）…"
                onChange={(e) => setCityQuery(e.target.value)}
                onKeyDown={async (e) => {
                  if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    if (cityResults.length > 0) {
                      selectManualCity(cityResults[0]);
                      return;
                    }
                    const trimmed = cityQuery.trim();
                    if (!trimmed) return;
                    setSearchingCities(true);
                    setSearchError(null);
                    try {
                      const list = await searchCities(trimmed);
                      if (list.length > 0) {
                        selectManualCity(list[0]);
                      } else {
                        setCityResults([]);
                        setSearchError("未找到匹配城市");
                      }
                    } catch {
                      setSearchError("搜索失败，请检查网络");
                    } finally {
                      setSearchingCities(false);
                    }
                  }
                }}
              />
            </div>
            <button
              type="button"
              className={`weather-auto-btn ${weatherMode === "auto" ? "is-active" : ""}`}
              title="按当前 IP 自动定位"
              onClick={switchToAutoLocation}
            >
              <LocateFixed size={11} />
              <span>自动</span>
            </button>
            <button
              type="button"
              className="icon-btn weather-mini-btn"
              aria-label="关闭城市选择"
              onClick={() => setPickerOpen(false)}
            >
              <X size={13} />
            </button>
          </div>

          <div className="weather-picker-body scroller">
            {cityQuery.trim() ? (
              searchingCities ? (
                <div className="weather-picker-hint">搜索中…</div>
              ) : cityResults.length > 0 ? (
                <div className="weather-city-list">
                  {cityResults.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      className="weather-city-option"
                      onClick={() => selectManualCity(c)}
                    >
                      <span className="weather-opt-name">{c.name}</span>
                      <span className="weather-opt-sub">
                        {[c.admin, c.country].filter(Boolean).join(" · ")}
                      </span>
                    </button>
                  ))}
                </div>
              ) : (
                <div className="weather-picker-hint">{searchError || "未找到匹配城市"}</div>
              )
            ) : (
              <div className="weather-quick-chips">
                {QUICK_CITIES.map((city) => (
                  <button
                    key={city.name}
                    type="button"
                    className={`weather-quick-chip ${
                      weatherMode === "manual" && manualLocation?.name === city.name
                        ? "is-active"
                        : ""
                    }`}
                    onClick={() => selectManualCity(city)}
                  >
                    {city.name}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
      </div>
    </div>
  );
}
