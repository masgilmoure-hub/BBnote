use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TodoCategory {
    pub id: String,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
}

fn default_categories() -> Vec<TodoCategory> {
    vec![
        TodoCategory {
            id: "cat-work".to_string(),
            name: "工作".to_string(),
            color: Some("#38BDF8".to_string()),
        },
        TodoCategory {
            id: "cat-life".to_string(),
            name: "生活".to_string(),
            color: Some("#4ADE80".to_string()),
        },
    ]
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecurrenceRule {
    /// "daily" | "workdays" | "weekly" | "monthly" | "yearly" | "lunar_yearly"
    pub frequency: String,
    /// Repeat interval (>= 1, defaults to 1; e.g. 2 for biweekly / every 2 months)
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub interval: Option<u32>,
    /// ISO weekday numbers 1=Mon .. 7=Sun (used when frequency == "weekly")
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub weekdays: Vec<u8>,
    /// Optional inclusive end date "YYYY-MM-DD"
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub until: Option<String>,
    /// Optional time-of-day "HH:mm" for recurring reminders
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reminder_time: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TodoItem {
    pub id: String,
    pub title: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub content: Option<String>,
    pub done: bool,
    #[serde(default)]
    pub pinned: bool,
    pub created_at: String,
    pub updated_at: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub completed_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub start_date: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub end_date: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reminder_at: Option<String>,
    #[serde(default)]
    pub reminder_fired: bool,
    #[serde(default)]
    pub calendar_only: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub recurrence: Option<RecurrenceRule>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub completed_dates: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub excluded_dates: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub category_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sort_order: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CountdownItem {
    pub id: String,
    pub title: String,
    /// "YYYY-MM-DD" (for lunar_yearly, stores reference solar date whose lunar month/day repeats annually)
    pub target_date: String,
    /// "countdown" | "countup"
    #[serde(default = "default_countdown_mode")]
    pub mode: String,
    /// "none" | "monthly" | "yearly" | "lunar_yearly"
    #[serde(default = "default_repeat_none")]
    pub repeat: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    #[serde(default)]
    pub pinned: bool,
}

fn default_countdown_mode() -> String {
    "countdown".to_string()
}

fn default_repeat_none() -> String {
    "none".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteItem {
    pub id: String,
    pub title: String,
    pub content: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub content_html: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub pinned: bool,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WeatherLocation {
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub admin: Option<String>,
    pub latitude: f64,
    pub longitude: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    #[serde(default = "default_opacity")]
    pub opacity: f64,
    #[serde(default = "default_font_size")]
    pub font_size: String,
    #[serde(default)]
    pub blur_enabled: bool,
    #[serde(default)]
    pub autostart: bool,
    /// "auto" (IP auto-detect) | "manual" (user-chosen city)
    #[serde(default = "default_weather_mode")]
    pub weather_mode: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub weather_location: Option<WeatherLocation>,
    /// Gentle winter snowfall ambiance (defaults to true)
    #[serde(default = "default_true")]
    pub snow_effect: bool,
}

fn default_opacity() -> f64 {
    0.48
}

fn default_font_size() -> String {
    "md".to_string()
}

fn default_weather_mode() -> String {
    "auto".to_string()
}

fn default_true() -> bool {
    true
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            opacity: default_opacity(),
            font_size: default_font_size(),
            blur_enabled: false,
            autostart: false,
            weather_mode: default_weather_mode(),
            weather_location: None,
            snow_effect: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BbnoteData {
    #[serde(default = "default_version")]
    pub version: u32,
    #[serde(default)]
    pub updated_at: String,
    #[serde(default)]
    pub todos: Vec<TodoItem>,
    #[serde(default)]
    pub notes: Vec<NoteItem>,
    #[serde(default = "default_categories")]
    pub categories: Vec<TodoCategory>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub countdowns: Vec<CountdownItem>,
    #[serde(default)]
    pub settings: AppSettings,
}

fn default_version() -> u32 {
    2
}

impl Default for BbnoteData {
    fn default() -> Self {
        let now = chrono::Local::now();
        let today = now.format("%Y-%m-%d").to_string();
        let tomorrow = (now + chrono::Duration::days(1))
            .format("%Y-%m-%d")
            .to_string();
        let in_three_days = (now + chrono::Duration::days(3))
            .format("%Y-%m-%d")
            .to_string();
        let in_five_days = (now + chrono::Duration::days(5))
            .format("%Y-%m-%d")
            .to_string();
        let iso = now.to_rfc3339();
        let display_time = now.format("%Y-%m-%d %H:%M:%S").to_string();

        Self {
            version: 2,
            updated_at: iso.clone(),
            todos: vec![
                TodoItem {
                    id: "welcome-1".to_string(),
                    title: "欢迎使用小冰贴！点圆圈完成，上下拖动排优先级，拖到右侧日历排程".to_string(),
                    content: None,
                    done: false,
                    pinned: true,
                    created_at: iso.clone(),
                    updated_at: iso.clone(),
                    completed_at: None,
                    start_date: Some(today.clone()),
                    end_date: Some(today.clone()),
                    color: Some("#F59E0B".to_string()),
                    reminder_at: None,
                    reminder_fired: false,
                    calendar_only: false,
                    recurrence: None,
                    completed_dates: Vec::new(),
                    excluded_dates: Vec::new(),
                    category_id: None,
                    sort_order: None,
                },
                TodoItem {
                    id: "welcome-2".to_string(),
                    title: "新增待办直接输入「明天 15:00」自动排期，双击日历格可设周期提醒".to_string(),
                    content: None,
                    done: false,
                    pinned: false,
                    created_at: iso.clone(),
                    updated_at: iso.clone(),
                    completed_at: None,
                    start_date: Some(tomorrow),
                    end_date: None,
                    color: Some("#3B82F6".to_string()),
                    reminder_at: None,
                    reminder_fired: false,
                    calendar_only: false,
                    recurrence: None,
                    completed_dates: Vec::new(),
                    excluded_dates: Vec::new(),
                    category_id: None,
                    sort_order: None,
                },
                TodoItem {
                    id: "welcome-3".to_string(),
                    title: "跨天日程示例（可点击色条修改日期与颜色）".to_string(),
                    content: None,
                    done: false,
                    pinned: false,
                    created_at: iso.clone(),
                    updated_at: iso.clone(),
                    completed_at: None,
                    start_date: Some(in_three_days),
                    end_date: Some(in_five_days),
                    color: Some("#F97316".to_string()),
                    reminder_at: None,
                    reminder_fired: false,
                    calendar_only: false,
                    recurrence: None,
                    completed_dates: Vec::new(),
                    excluded_dates: Vec::new(),
                    category_id: None,
                    sort_order: None,
                },
            ],
            notes: vec![NoteItem {
                id: "note-welcome-1".to_string(),
                title: "小冰贴使用小贴士".to_string(),
                content: "快速上手\n1. 便签支持点击右上角「Aa」使用小标题、加粗、高亮与列表排版，点顶栏可一键展开双栏记事本。\n2. 时钟天气小窗右上角可添加倒数日（支持每月发薪日、公历与农历生日/纪念日），滚轮即可切换。\n3. 右上角小锁可防误触锁定；按 Win+D 显示桌面时，小冰贴会贴在桌面底层常驻不隐藏。\n4. 设置里可更改数据目录至 OneDrive / 坚果云实现跨电脑无感同步，也可以一键开关冬日飘雪氛围。".to_string(),
                content_html: Some("<h3>快速上手</h3><ol><li><p>便签支持点击右上角 <strong>Aa</strong> 使用小标题、<strong>加粗</strong>、<mark>高亮</mark>与列表排版，点顶栏可一键展开双栏记事本。</p></li><li><p>时钟天气小窗右上角可添加<strong>倒数日</strong>（支持每月发薪日、公历与农历生日/纪念日），底部滚轮即可切换。</p></li><li><p>右上角小锁可防误触锁定；按 <strong>Win+D</strong> 显示桌面时，小冰贴会贴在桌面底层常驻不隐藏。</p></li><li><p>设置里可更改数据目录至 OneDrive / 坚果云实现跨电脑无感同步，也可以一键开关<strong>冬日飘雪氛围</strong>。</p></li></ol>".to_string()),
                color: Some("#38BDF8".to_string()),
                tags: vec!["小贴士".to_string(), "入门".to_string()],
                pinned: true,
                created_at: display_time.clone(),
                updated_at: display_time,
            }],
            categories: default_categories(),
            countdowns: Vec::new(),
            settings: AppSettings::default(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowGeometry {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowLocalState {
    #[serde(default = "default_true")]
    pub todo_calendar_visible: bool,
    #[serde(default = "default_true")]
    pub notes_visible: bool,
    #[serde(default = "default_true")]
    pub weather_clock_visible: bool,
    #[serde(default)]
    pub todo_calendar_locked: bool,
    #[serde(default)]
    pub notes_locked: bool,
    #[serde(default)]
    pub weather_clock_locked: bool,
    #[serde(default)]
    pub todo_calendar_always_on_top: bool,
    #[serde(default)]
    pub notes_always_on_top: bool,
    #[serde(default)]
    pub weather_clock_always_on_top: bool,
    #[serde(default = "default_true")]
    pub calendar_expanded: bool,
    #[serde(default)]
    pub notes_expanded: bool,
    #[serde(default)]
    pub todo_collapsed_bounds: Option<WindowGeometry>,
    #[serde(default)]
    pub todo_expanded_bounds: Option<WindowGeometry>,
    #[serde(default)]
    pub notes_bounds: Option<WindowGeometry>,
    #[serde(default)]
    pub notes_expanded_bounds: Option<WindowGeometry>,
    #[serde(default)]
    pub weather_clock_bounds: Option<WindowGeometry>,
}

impl Default for WindowLocalState {
    fn default() -> Self {
        Self {
            todo_calendar_visible: true,
            notes_visible: true,
            weather_clock_visible: true,
            todo_calendar_locked: false,
            notes_locked: false,
            weather_clock_locked: false,
            todo_calendar_always_on_top: false,
            notes_always_on_top: false,
            weather_clock_always_on_top: false,
            calendar_expanded: true,
            notes_expanded: false,
            todo_collapsed_bounds: None,
            todo_expanded_bounds: None,
            notes_bounds: None,
            notes_expanded_bounds: None,
            weather_clock_bounds: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct LocalConfig {
    #[serde(default)]
    pub data_dir: Option<String>,
    #[serde(default)]
    pub windows: WindowLocalState,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BootstrapPayload {
    pub data: BbnoteData,
    pub window_state: WindowLocalState,
    pub data_dir: String,
    pub is_custom_data_dir: bool,
}
