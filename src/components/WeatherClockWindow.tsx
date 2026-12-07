import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Solar } from "lunar-typescript";
import {
  CalendarHeart,
  Cloud,
  CloudDrizzle,
  CloudFog,
  CloudLightning,
  CloudMoon,
  CloudRain,
  CloudSnow,
  CloudSun,
  List,
  LocateFixed,
  Lock,
  MapPin,
  Moon,
  Pencil,
  Pin,
  Plus,
  RefreshCw,
  Search,
  Star,
  Sun,
  Trash2,
  Unlock,
  X,
} from "lucide-react";
import { startWindowDragging, subscribeReplayTour } from "../api/bridge";
import { useBbnoteStore } from "../hooks/useBbnoteStore";
import { RoofSnowBank, SnowOverlay } from "./SnowOverlay";
import { TopResizeHandles } from "./TopResizeHandles";
import { FeatureTour, type TourStep } from "./FeatureTour";
import {
  NOTE_COLORS,
  type CountdownItem,
  type CountdownRepeat,
  type WeatherLocation,
} from "../types/bbnote";
import { generateId, pad2 } from "../utils/date";
import {
  describeCountdownLunarHint,
  sortCountdownStatuses,
} from "../utils/countdown";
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

const WEATHER_TOUR_STEPS: TourStep[] = [
  {
    id: "weather-countdown",
    targetSelector: "[data-tour='weather-countdown-btn']",
    title: "新增倒数日",
    description:
      "点这里记下重要日期、假期、生日或纪念日（支持公历/农历循环），底部自动停在最近一条。",
    placement: "bottom",
  },
];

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

  // Inline countdown / anniversary manager state
  const [countdownOpen, setCountdownOpen] = useState(false);
  const [activeCountdownIdx, setActiveCountdownIdx] = useState(0);
  const [editingCountdownId, setEditingCountdownId] = useState<string | null>(null);
  const [cdFormOpen, setCdFormOpen] = useState(false);
  const [cdTitle, setCdTitle] = useState("");
  const [cdDate, setCdDate] = useState("");
  const [cdYearText, setCdYearText] = useState("");
  const [cdMonthText, setCdMonthText] = useState("");
  const [cdDayText, setCdDayText] = useState("");
  const [cdRepeat, setCdRepeat] = useState<CountdownRepeat>("none");
  const [cdColor, setCdColor] = useState<string>(NOTE_COLORS[0].value);
  const cdTitleInputRef = useRef<HTMLInputElement>(null);
  const [tourReplayNonce, setTourReplayNonce] = useState(0);
  const [tourActive, setTourActive] = useState(false);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    void subscribeReplayTour(() => setTourReplayNonce((n) => n + 1)).then((fn) => {
      unlisten = fn;
    });
    return () => unlisten?.();
  }, []);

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

  const countdownStatuses = useMemo(
    () => sortCountdownStatuses(data?.countdowns ?? [], dateKey),
    [data?.countdowns, dateKey]
  );

  // Keep active index cleanly bounded when countdowns are added/deleted
  useEffect(() => {
    if (countdownStatuses.length === 0) {
      setActiveCountdownIdx(0);
    } else if (activeCountdownIdx >= countdownStatuses.length) {
      setActiveCountdownIdx(0);
    }
  }, [countdownStatuses.length, activeCountdownIdx]);

  // Escape dismisses countdown form/manager overlay
  useEffect(() => {
    if (!countdownOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        if (cdFormOpen) {
          setCdFormOpen(false);
          setEditingCountdownId(null);
        } else {
          setCountdownOpen(false);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [countdownOpen, cdFormOpen]);

  const openNewCountdownForm = () => {
    const [y, m, d] = dateKey.split("-").map(Number);
    setEditingCountdownId(null);
    setCdTitle("");
    setCdDate(dateKey);
    setCdYearText(String(y));
    setCdMonthText(pad2(m));
    setCdDayText(pad2(d));
    setCdRepeat("none");
    setCdColor(NOTE_COLORS[0].value);
    setCdFormOpen(true);
    setTimeout(() => cdTitleInputRef.current?.focus(), 20);
  };

  const openEditCountdownForm = (item: CountdownItem) => {
    const [y, m, d] = item.targetDate.split("-").map(Number);
    setEditingCountdownId(item.id);
    setCdTitle(item.title);
    setCdDate(item.targetDate);
    setCdYearText(String(y || now.getFullYear()));
    setCdMonthText(pad2(m || now.getMonth() + 1));
    setCdDayText(pad2(d || now.getDate()));
    setCdRepeat(item.repeat);
    setCdColor(item.color || NOTE_COLORS[0].value);
    setCdFormOpen(true);
    setTimeout(() => cdTitleInputRef.current?.focus(), 20);
  };

  const handleSaveCountdown = () => {
    const cleanTitle = cdTitle.trim();
    if (!cleanTitle || !cdDate) return;
    if (editingCountdownId) {
      updateData((prev) => ({
        ...prev,
        countdowns: (prev.countdowns ?? []).map((item) =>
          item.id === editingCountdownId
            ? {
                ...item,
                title: cleanTitle,
                targetDate: cdDate,
                mode: "countdown",
                repeat: cdRepeat,
                color: cdColor,
              }
            : item
        ),
      }));
    } else {
      const created: CountdownItem = {
        id: generateId("cd"),
        title: cleanTitle,
        targetDate: cdDate,
        mode: "countdown",
        repeat: cdRepeat,
        color: cdColor,
        pinned: false,
      };
      updateData((prev) => ({
        ...prev,
        countdowns: [...(prev.countdowns ?? []), created],
      }));
      setActiveCountdownIdx(0);
    }
    setCdFormOpen(false);
    setEditingCountdownId(null);
  };

  const handleToggleCountdownPin = (id: string) => {
    updateData((prev) => ({
      ...prev,
      countdowns: (prev.countdowns ?? []).map((item) =>
        item.id === id ? { ...item, pinned: !item.pinned } : item
      ),
    }));
    setActiveCountdownIdx(0);
  };

  const handleDeleteCountdown = (id: string) => {
    updateData((prev) => ({
      ...prev,
      countdowns: (prev.countdowns ?? []).filter((item) => item.id !== id),
    }));
  };

  const activeCountdown = countdownStatuses[activeCountdownIdx] ?? countdownStatuses[0] ?? null;
  const cdLunarHint = cdRepeat === "lunar_yearly" ? describeCountdownLunarHint(cdDate) : "";
  const overlayActive = pickerOpen || countdownOpen;

  const parsedCdDate = useMemo(() => {
    const parts = cdDate.split("-").map(Number);
    const y = Number.isFinite(parts[0]) && parts[0] >= 1900 ? parts[0] : now.getFullYear();
    const m = Number.isFinite(parts[1]) && parts[1] >= 1 && parts[1] <= 12 ? parts[1] : now.getMonth() + 1;
    const maxD = new Date(y, m, 0).getDate();
    const d = Number.isFinite(parts[2]) && parts[2] >= 1 ? Math.min(parts[2], maxD) : now.getDate();
    return { y, m, d, maxD };
  }, [cdDate, now]);

  const setCdYmd = (nextY: number, nextM: number, nextD: number) => {
    const y = Math.max(1900, Math.min(2100, nextY));
    const m = Math.max(1, Math.min(12, nextM));
    const maxD = new Date(y, m, 0).getDate();
    const d = Math.max(1, Math.min(maxD, nextD));
    setCdDate(`${y}-${pad2(m)}-${pad2(d)}`);
    setCdYearText(String(y));
    setCdMonthText(pad2(m));
    setCdDayText(pad2(d));
  };

  const commitDateDrafts = () => {
    const y = Number(cdYearText);
    const m = Number(cdMonthText);
    const d = Number(cdDayText);
    setCdYmd(
      Number.isFinite(y) && y >= 1900 && y <= 2100 ? y : parsedCdDate.y,
      Number.isFinite(m) && m >= 1 && m <= 12 ? m : parsedCdDate.m,
      Number.isFinite(d) && d >= 1 && d <= 31 ? d : parsedCdDate.d
    );
  };

  const stepCdSegment = (part: "y" | "m" | "d", delta: number) => {
    const { y, m, d } = parsedCdDate;
    if (part === "y") {
      setCdYmd(y + delta, m, d);
    } else if (part === "m") {
      const dt = new Date(y, m - 1 + delta, 1);
      setCdYmd(dt.getFullYear(), dt.getMonth() + 1, d);
    } else {
      const dt = new Date(y, m - 1, d + delta);
      setCdYmd(dt.getFullYear(), dt.getMonth() + 1, dt.getDate());
    }
  };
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
        className={`widget-shell weather-shell ${locked ? "is-locked" : ""} ${
          activeCountdown ? "has-countdown" : ""
        } ${overlayActive ? "has-overlay-open" : ""} ${tourActive ? "is-tour-active" : ""}`}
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
            data-tour="weather-countdown-btn"
            className={`icon-btn weather-mini-btn ${countdownOpen ? "is-active" : ""}`}
            title="重要日 / 纪念日倒数"
            aria-label="管理重要日倒数"
            onClick={() => {
              setPickerOpen(false);
              setCountdownOpen((o) => !o);
              setCdFormOpen(false);
            }}
          >
            <CalendarHeart size={12} />
          </button>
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

      {/* Subtle Optional Bottom Countdown Strip */}
      {activeCountdown && (
        <div
          className="weather-countdown-strip"
          onMouseDown={(e) => e.stopPropagation()}
          onWheel={(e) => {
            if (countdownStatuses.length <= 1) return;
            const step = e.deltaY > 0 ? 1 : -1;
            setActiveCountdownIdx(
              (idx) => (idx + step + countdownStatuses.length) % countdownStatuses.length
            );
          }}
        >
          <button
            type="button"
            className="countdown-strip-main"
            title={
              countdownStatuses.length > 1
                ? `点击或滚轮切换倒数日（目标：${activeCountdown.resolvedDate}）`
                : `点击管理倒数日（目标：${activeCountdown.resolvedDate}）`
            }
            onClick={() => {
              if (countdownStatuses.length > 1) {
                setActiveCountdownIdx((idx) => (idx + 1) % countdownStatuses.length);
              } else {
                setPickerOpen(false);
                setCountdownOpen(true);
                setCdFormOpen(false);
              }
            }}
          >
            <span
              className="countdown-strip-dot"
              style={{ backgroundColor: activeCountdown.item.color || "#38BDF8" }}
            />
            <span className="countdown-strip-text">
              {activeCountdown.prefix && (
                <span className="countdown-strip-muted">{activeCountdown.prefix}</span>
              )}
              <strong className="countdown-strip-title">{activeCountdown.item.title}</strong>
              {activeCountdown.isToday ? (
                <span className="countdown-strip-metric is-today">就是今天</span>
              ) : activeCountdown.item.mode === "countup" && activeCountdown.prefix === "已" ? (
                <span className="countdown-strip-metric">
                  <strong>{activeCountdown.daysDelta}</strong> 天
                </span>
              ) : activeCountdown.isPast ? (
                <span className="countdown-strip-metric is-past">
                  已过 <strong>{activeCountdown.daysDelta}</strong> 天
                </span>
              ) : (
                <span
                  className={`countdown-strip-metric ${
                    activeCountdown.daysDelta <= 3 ? "is-soon" : ""
                  }`}
                >
                  还有 <strong>{activeCountdown.daysDelta}</strong> 天
                </span>
              )}
            </span>
          </button>

          <div className="countdown-strip-controls">
            {countdownStatuses.length > 1 && (
              <button
                type="button"
                className="countdown-strip-pager"
                title="切换下一条"
                onClick={() =>
                  setActiveCountdownIdx((idx) => (idx + 1) % countdownStatuses.length)
                }
              >
                {activeCountdownIdx + 1}/{countdownStatuses.length}
              </button>
            )}
            <button
              type="button"
              className="countdown-strip-manage-btn"
              title="查看并管理全部倒数日清单"
              aria-label="打开倒数日清单"
              onClick={() => {
                setPickerOpen(false);
                setCountdownOpen(true);
                setCdFormOpen(false);
              }}
            >
              <List size={12} />
            </button>
          </div>
        </div>
      )}

      {/* Inline Countdown Manager Overlay */}
      {countdownOpen && (
        <div
          className="weather-picker-overlay countdown-manager-overlay"
          role="dialog"
          aria-label="管理倒数日"
          onMouseDown={(e) => e.stopPropagation()}
        >
          {cdFormOpen ? (
            <div className="cd-form">
              <div className="cd-form-row">
                <input
                  ref={cdTitleInputRef}
                  type="text"
                  className="cd-input-title"
                  value={cdTitle}
                  placeholder="名称，如 妈妈生日 / 发薪日…"
                  onChange={(e) => setCdTitle(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      handleSaveCountdown();
                    }
                  }}
                />
                <div
                  className="cd-wheel-date"
                  title="支持直接输入或鼠标滚轮调节年 / 月 / 日"
                >
                  <input
                    type="text"
                    inputMode="numeric"
                    className="cd-date-seg is-year"
                    aria-label="年份"
                    value={cdYearText}
                    onFocus={(e) => e.currentTarget.select()}
                    onChange={(e) => {
                      const digits = e.target.value.replace(/\D/g, "").slice(0, 4);
                      setCdYearText(digits);
                      if (digits.length === 4) {
                        const v = Number(digits);
                        if (v >= 1900 && v <= 2100) setCdYmd(v, parsedCdDate.m, parsedCdDate.d);
                      }
                    }}
                    onBlur={commitDateDrafts}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        commitDateDrafts();
                        handleSaveCountdown();
                      }
                    }}
                    onWheel={(e) => {
                      stepCdSegment("y", e.deltaY < 0 ? 1 : -1);
                    }}
                  />
                  <span className="cd-date-sep">/</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    className="cd-date-seg"
                    aria-label="月份"
                    value={cdMonthText}
                    onFocus={(e) => e.currentTarget.select()}
                    onChange={(e) => {
                      const digits = e.target.value.replace(/\D/g, "").slice(0, 2);
                      setCdMonthText(digits);
                      const v = Number(digits);
                      if (digits.length > 0 && v >= 1 && v <= 12) {
                        const maxD = new Date(parsedCdDate.y, v, 0).getDate();
                        const d = Math.min(parsedCdDate.d, maxD);
                        setCdDate(`${parsedCdDate.y}-${pad2(v)}-${pad2(d)}`);
                      }
                    }}
                    onBlur={commitDateDrafts}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        commitDateDrafts();
                        handleSaveCountdown();
                      }
                    }}
                    onWheel={(e) => {
                      stepCdSegment("m", e.deltaY < 0 ? 1 : -1);
                    }}
                  />
                  <span className="cd-date-sep">/</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    className="cd-date-seg"
                    aria-label="日期"
                    value={cdDayText}
                    onFocus={(e) => e.currentTarget.select()}
                    onChange={(e) => {
                      const digits = e.target.value.replace(/\D/g, "").slice(0, 2);
                      setCdDayText(digits);
                      const v = Number(digits);
                      if (digits.length > 0 && v >= 1 && v <= parsedCdDate.maxD) {
                        setCdDate(`${parsedCdDate.y}-${pad2(parsedCdDate.m)}-${pad2(v)}`);
                      }
                    }}
                    onBlur={commitDateDrafts}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        commitDateDrafts();
                        handleSaveCountdown();
                      }
                    }}
                    onWheel={(e) => {
                      stepCdSegment("d", e.deltaY < 0 ? 1 : -1);
                    }}
                  />
                </div>
              </div>

              <div className="cd-form-row cd-form-options">
                <div className="cd-repeat-pills" role="group" aria-label="重复周期">
                  {(
                    [
                      ["none", "一次"],
                      ["monthly", "每月"],
                      ["yearly", "每年"],
                      ["lunar_yearly", "农历年"],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      className={`cd-repeat-pill ${cdRepeat === val ? "is-active" : ""}`}
                      onClick={() => setCdRepeat(val)}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div className="cd-color-dots">
                  {NOTE_COLORS.map((c) => (
                    <button
                      key={c.value}
                      type="button"
                      className={`note-color-dot ${cdColor === c.value ? "is-active" : ""}`}
                      style={{ backgroundColor: c.value }}
                      title={c.label}
                      onClick={() => setCdColor(c.value)}
                    />
                  ))}
                </div>
              </div>

              <div className="cd-form-footer">
                <span className="cd-form-hint">
                  {cdLunarHint || "日期支持滚轮滑动或直输"}
                </span>
                <div className="cd-form-btns">
                  <button
                    type="button"
                    className="cd-btn-ghost"
                    onClick={() => {
                      setCdFormOpen(false);
                      setEditingCountdownId(null);
                    }}
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    className="cd-btn-primary"
                    disabled={!cdTitle.trim() || !cdDate}
                    onClick={handleSaveCountdown}
                  >
                    保存
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <>
              <div className="weather-picker-top cd-panel-top">
                <span className="cd-panel-title">倒数日</span>
                <div className="cd-panel-actions">
                  {countdownStatuses.length > 0 && (
                    <button
                      type="button"
                      className="cd-add-pill"
                      onClick={openNewCountdownForm}
                    >
                      <Plus size={11} />
                      <span>新增</span>
                    </button>
                  )}
                  <button
                    type="button"
                    className="icon-btn weather-mini-btn"
                    aria-label="关闭倒数日管理"
                    onClick={() => setCountdownOpen(false)}
                  >
                    <X size={13} />
                  </button>
                </div>
              </div>

              <div
                className="weather-picker-body scroller"
                onDoubleClick={(e) => {
                  if ((e.target as HTMLElement).closest(".cd-list-row, button, input")) {
                    return;
                  }
                  openNewCountdownForm();
                }}
              >
                {countdownStatuses.length === 0 ? (
                  <div className="cd-empty-state">
                    <span>记下重要的日期、假期、生日或纪念日</span>
                    <button
                      type="button"
                      className="cd-btn-primary"
                      onClick={openNewCountdownForm}
                    >
                      + 添加倒数日
                    </button>
                  </div>
                ) : (
                  <div className="cd-list">
                    {countdownStatuses.map((st, idx) => (
                      <div
                        key={st.item.id}
                        className={`cd-list-row ${idx === activeCountdownIdx ? "is-focused" : ""}`}
                        onClick={() => {
                          setActiveCountdownIdx(idx);
                          setCountdownOpen(false);
                        }}
                      >
                        <span
                          className="countdown-strip-dot"
                          style={{ backgroundColor: st.item.color || "#38BDF8" }}
                        />
                        <span className="cd-row-title">{st.item.title}</span>
                        {st.repeatLabel && (
                          <span className="cd-row-repeat">{st.repeatLabel}</span>
                        )}
                        <span className={`cd-row-metric ${st.isToday ? "is-today" : ""}`}>
                          {st.shortTag}
                        </span>
                        <div
                          className="cd-row-actions"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            className={`cd-row-btn ${st.item.pinned ? "is-active" : ""}`}
                            title={st.item.pinned ? "取消首显置顶" : "置顶首显"}
                            onClick={() => handleToggleCountdownPin(st.item.id)}
                          >
                            <Star
                              size={11}
                              fill={st.item.pinned ? "currentColor" : "none"}
                            />
                          </button>
                          <button
                            type="button"
                            className="cd-row-btn"
                            title="编辑"
                            onClick={() => openEditCountdownForm(st.item)}
                          >
                            <Pencil size={11} />
                          </button>
                          <button
                            type="button"
                            className="cd-row-btn is-danger"
                            title="删除"
                            onClick={() => handleDeleteCountdown(st.item.id)}
                          >
                            <Trash2 size={11} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}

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

      <FeatureTour
        windowKey="weather"
        steps={WEATHER_TOUR_STEPS}
        ready={!loading && !pickerOpen && !countdownOpen}
        compact
        replayNonce={tourReplayNonce}
        onActiveChange={setTourActive}
      />
      </div>
    </div>
  );
}
