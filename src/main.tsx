import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { WidgetApp } from "./components/WidgetApp";
import "./styles/tokens.css";
import "./styles/app.css";

const isWidget = window.location.hash === "#widget";

createRoot(document.getElementById("root")!).render(
  <StrictMode>{isWidget ? <WidgetApp /> : <App />}</StrictMode>
);
