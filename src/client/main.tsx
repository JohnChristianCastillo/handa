import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { startServiceWorker } from "./lib/serviceWorker";
import { openKitchen } from "./lib/theKitchen";
import "./themes";
import "./styles.css";

const root = document.getElementById("root");
if (!root) {
  throw new Error("Missing #root element");
}

openKitchen();
startServiceWorker();

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
