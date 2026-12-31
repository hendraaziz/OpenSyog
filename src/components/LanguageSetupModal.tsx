import { useState } from "react";
import { Lang, getT, useI18n } from "../i18n";

export default function LanguageSetupModal() {
  const { confirmInitialLang } = useI18n();
  const [selected, setSelected] = useState<Lang>("en");
  const t = getT(selected);

  return (
    <div className="modal-backdrop">
      <div className="modal cfg-modal setup-modal" role="dialog" aria-modal="true">
        <div className="cd-stripe" />
        <div className="cd-header">
          <div className="cd-header-main">
            <h2>{t("setupWelcomeTitle")}</h2>
            <p className="cd-subtitle">{t("setupWelcomeSubtitle")}</p>
          </div>
        </div>

        <div className="cfg-body">
          <div className="cfg-lang-grid" role="radiogroup" aria-label={t("configLanguage")}>
            <button
              type="button"
              role="radio"
              aria-checked={selected === "en"}
              className={"cfg-choice-card" + (selected === "en" ? " active" : "")}
              onClick={() => setSelected("en")}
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
              aria-checked={selected === "id"}
              className={"cfg-choice-card" + (selected === "id" ? " active" : "")}
              onClick={() => setSelected("id")}
            >
              <span className="cfg-choice-code">ID</span>
              <span className="cfg-choice-meta">
                <span className="cfg-choice-title">{t("langIndonesian")}</span>
                <span className="cfg-choice-desc">{t("langIndonesianDesc")}</span>
              </span>
            </button>
          </div>
        </div>

        <div className="cd-footer">
          <span className="cfg-saved-note">OpenSyog</span>
          <div className="cd-footer-right">
            <button
              type="button"
              className="cd-btn-primary"
              onClick={() => confirmInitialLang(selected)}
            >
              {t("setupContinue")} →
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

