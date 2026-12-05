import i18n from "i18next";
import { initReactI18next } from "react-i18next";

import en from "./locales/en.json";
import zhCN from "./locales/zh-CN.json";
import zhTW from "./locales/zh-TW.json";

export const SUPPORTED_LANGUAGES = ["zh-TW", "zh-CN", "en"] as const;

void i18n.use(initReactI18next).init({
  resources: {
    "zh-TW": { translation: zhTW },
    "zh-CN": { translation: zhCN },
    en: { translation: en },
  },
  lng: "zh-TW",
  fallbackLng: "en",
  supportedLngs: [...SUPPORTED_LANGUAGES],
  interpolation: {
    // React already escapes interpolated values.
    escapeValue: false,
  },
});

export default i18n;
