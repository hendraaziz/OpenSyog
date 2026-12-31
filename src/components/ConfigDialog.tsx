import { useEffect, useState } from "react";
import { Lang, useI18n } from "../i18n";

export default function ConfigDialog({ onClose }: { onClose: () => void }) {
  const { lang, setLang, t } = useI18n();
  const [theme, setTheme] = useState<"light" | "dark">(() =>
    document.documentElement.getAttribute("data-theme") === "dark" ||
    localStorage.getItem("opensyog.theme") === "dark"
      ? "dark"
      : "light"
  );
  const [autoUpdate, setAutoUpdate] = useState(
    () => localStorage.getItem("opensyog.autoUpdate") !== "off"
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const applyTheme = (next: "light" | "dark") => {
    setTheme(next);
    document.documentElement.setAttribute("data-theme", next);
    try {
      localStorage.setItem("opensyog.theme", next);
    } catch {
      // ignore
    }
    window.dispatchEvent(new CustomEvent("opensyog:theme-changed", { detail: next }));
  };

  const applyAutoUpdate = (enabled: boolean) => {
    setAutoUpdate(enabled);
    try {
      localStorage.setItem("opensyog.autoUpdate", enabled ? "on" : "off");
    } catch {
      // ignore
    }
  };

  const selectLang = (next: Lang) => {
    setLang(next);
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal cfg-modal" onClick={(e) => e.stopPropagation()}>
        <div className="cd-stripe" />
        <div className="cd-header">
          <div className="cd-header-main">
            <h2>{t("configMenu")}</h2>
            <p className="cd-subtitle">{t("configLanguageDesc")}</p>
          </div>
          <button
            type="button"
            className="cd-close"
            onClick={onClose}
            aria-label={t("close")}
            title={t("close")}
          >
            ×
          </button>
        </div>

        <div className="cfg-body">
          {/* Language Section */}
          <section className="cfg-section">
            <div className="cfg-section-title">{t("configLanguage")}</div>
            <div className="cfg-lang-grid" role="radiogroup" aria-label={t("configLanguage")}>
              <button
                type="button"
                role="radio"
                aria-checked={lang === "en"}
                className={"cfg-choice-card" + (lang === "en" ? " active" : "")}
                onClick={() => selectLang("en")}
              >
                <span className="cfg-choice-code">EN</span>
                <span className="cfg-choice-meta">
                  <span className="cfg-choice-title">{t("langEnglish")}</span>
                  <span className="cfg-choice-desc">{t("langEnglishDesc")}</span>
                </span>
              </button>

              <button
                type="button"
                role="radio"
                aria-checked={lang === "id"}
                className={"cfg-choice-card" + (lang === "id" ? " active" : "")}
                onClick={() => selectLang("id")}
              >
                <span className="cfg-choice-code">ID</span>
                <span className="cfg-choice-meta">
                  <span className="cfg-choice-title">{t("langIndonesian")}</span>
                  <span className="cfg-choice-desc">{t("langIndonesianDesc")}</span>
                </span>
              </button>
            </div>
          </section>

          {/* Theme Section */}
          <section className="cfg-section">
            <div className="cfg-section-title">{t("configAppearance")}</div>
            <div className="cfg-lang-grid" role="radiogroup" aria-label={t("configTheme")}>
              <button
                type="button"
                role="radio"
                aria-checked={theme === "light"}
                className={"cfg-choice-card" + (theme === "light" ? " active" : "")}
                onClick={() => applyTheme("light")}
              >
                <span className="cfg-choice-code">☀</span>
                <span className="cfg-choice-meta">
                  <span className="cfg-choice-title">{t("configThemeLight")}</span>
                </span>
              </button>

              <button
                type="button"
                role="radio"
                aria-checked={theme === "dark"}
                className={"cfg-choice-card" + (theme === "dark" ? " active" : "")}
                onClick={() => applyTheme("dark")}
              >
                <span className="cfg-choice-code">☾</span>
                <span className="cfg-choice-meta">
                  <span className="cfg-choice-title">{t("configThemeDark")}</span>
                </span>
              </button>
            </div>
          </section>

          {/* Updates Section */}
          <section className="cfg-section">
            <div className="cfg-section-title">{t("configUpdates")}</div>
            <label className={"cd-toggle-card" + (autoUpdate ? " checked" : "")}>
              <input
                type="checkbox"
                checked={autoUpdate}
                onChange={(e) => applyAutoUpdate(e.target.checked)}
              />
              <span className="cd-toggle-text">
                <span className="cd-toggle-title">{t("configAutoUpdate")}</span>
                <span className="cd-toggle-desc">{t("configAutoUpdateDesc")}</span>
              </span>
            </label>
          </section>
        </div>

        <div className="cd-footer">
          <span className="cfg-saved-note">OpenSyog 0.1.7</span>
          <div className="cd-footer-right">
            <button type="button" className="cd-btn-primary" onClick={onClose}>
              {t("close")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

