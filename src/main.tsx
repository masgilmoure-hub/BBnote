import React from "react";
import ReactDOM from "react-dom/client";
import { getWindowRole } from "./api/bridge";
import { NotesWindow } from "./components/NotesWindow";
import { TodoCalendarWindow } from "./components/TodoCalendarWindow";
import { WeatherClockWindow } from "./components/WeatherClockWindow";
import "./styles/global.css";

const role = getWindowRole();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {role === "notes" ? (
      <NotesWindow />
    ) : role === "weather-clock" ? (
      <WeatherClockWindow />
    ) : (
      <TodoCalendarWindow />
    )}
  </React.StrictMode>
);
