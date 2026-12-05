import React from "react";
import ReactDOM from "react-dom/client";
import { getWindowRole } from "./api/bridge";
import { NotesWindow } from "./components/NotesWindow";
import { TodoCalendarWindow } from "./components/TodoCalendarWindow";
import { WeatherClockWindow } from "./components/WeatherClockWindow";
import "./styles/global.css";

interface BoundaryState {
  error: Error | null;
}

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  BoundaryState
> {
  state: BoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): BoundaryState {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <div
          className="widget-shell"
          style={{
            alignItems: "center",
            justifyContent: "center",
            gap: 10,
            padding: 16,
            textAlign: "center",
          }}
        >
          <div style={{ fontSize: 13, color: "#fca5a5" }}>
            页面渲染异常：{this.state.error.message}
          </div>
          <button
            type="button"
            className="todo-confirm-btn"
            onClick={() => window.location.reload()}
          >
            刷新窗口
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

const role = getWindowRole();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <AppErrorBoundary>
      {role === "notes" ? (
        <NotesWindow />
      ) : role === "weather-clock" ? (
        <WeatherClockWindow />
      ) : (
        <TodoCalendarWindow />
      )}
    </AppErrorBoundary>
  </React.StrictMode>
);
