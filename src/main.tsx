import { StrictMode, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";

import "./index.css";
import "./i18n";

import { ToastProvider } from "@/components/ToastProvider";
import MainWindow from "./windows/MainWindow";
import OverlayWindow from "./windows/OverlayWindow";
import PickerWindow from "./windows/PickerWindow";
import SplashWindow from "./windows/SplashWindow";

/**
 * Which Tauri window are we rendering?
 *
 * Outside Tauri (plain `vite dev` in a browser) the API throws, so we fall back
 * to the main window instead of crashing the preview.
 */
function currentWindowLabel(): string {
  try {
    return getCurrentWebviewWindow().label;
  } catch {
    return "main";
  }
}

const WINDOWS: Record<string, () => ReactElement> = {
  main: MainWindow,
  splash: SplashWindow,
  picker: PickerWindow,
  overlay: OverlayWindow,
};

const Window = WINDOWS[currentWindowLabel()] ?? MainWindow;

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ToastProvider>
      <Window />
    </ToastProvider>
  </StrictMode>,
);
