import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "../design-kit/ink-peach-hud/tokens.css";
import "../design-kit/ink-peach-hud/theme.css";
import "../design-kit/ink-peach-hud/kit.css";
import "./app.css";
import App from "./App.jsx";

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
