import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { useStore, SavedConnection, SshConfig } from "../store";
import { useI18n, L } from "../i18n";

const emptyForm = {
  name: "",
  group: "",
  db_type: "mysql",
  color: "",
  host: "127.0.0.1",
  port: 3306,
  user: "root",
  password: "",
  database: "",
  ssl: false,
  save_password: true,
  use_ssh: false,
  ssh: { host: "", port: 22, user: "", password: "", private_key_path: "" } as SshConfig & {
    password: string;
  },
};

const COLOR_OPTIONS = [
  { value: "", label: "None" },
  { value: "#ef4444", label: "Red" },
  { value: "#f59e0b", label: "Amber" },
  { value: "#10b981", label: "Emerald" },
  { value: "#3b82f6", label: "Blue" },
  { value: "#8b5cf6", label: "Violet" },
  { value: "#64748b", label: "Slate" },
];

const ENGINES = [
  { id: "mysql", label: "MySQL / MariaDB", defaultPort: 3306, badge: "MYSQL" },
  { id: "postgres", label: "PostgreSQL", defaultPort: 5432, badge: "PGSQL" },
  { id: "sqlite", label: "SQLite", defaultPort: 0, badge: "FILE" },
] as const;

export default function ConnectionDialog({
  onClose,
  edit,
  initialGroup,
}: {
  onClose: () => void;
  edit?: SavedConnection | null;
  initialGroup?: string | null;
}) {
  const { t } = useI18n();
  const savedList = useStore((s) => s.savedList);
  const existingGroups = Array.from(
    new Set(savedList.map((c) => (c.group ?? "").trim()).filter(Boolean))
  ).sort((a, b) => a.localeCompare(b));
  const [form, setForm] = useState(() =>
    edit
      ? {
          ...emptyForm,
          name: edit.name,
          group: edit.group ?? "",
          db_type: edit.db_type,
          color: edit.color ?? "",
          host: edit.host,
          port: edit.port,
          user: edit.user,
          database: edit.database ?? "",
          ssl: edit.ssl,
          save_password: edit.save_password,
          use_ssh: Boolean(edit.ssh),
          ssh: {
            host: edit.ssh?.host ?? "",
            port: edit.ssh?.port ?? 22,
            user: edit.ssh?.user ?? "",
            password: "",
            private_key_path: edit.ssh?.private_key_path ?? "",
          },
        }
      : { ...emptyForm, group: initialGroup ?? "" }
  );
  const [savedId, setSavedId] = useState<string | null>(edit?.id ?? null);
  const [savedSnapshot, setSavedSnapshot] = useState<string | null>(() =>
    edit ? JSON.stringify(form) : null
  );
  const [busyAction, setBusyAction] = useState<"test" | "connect" | "save" | "saveOnly" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [testOk, setTestOk] = useState<string | null>(null);
  const [showPw, setShowPw] = useState(false);
  const [showSshPw, setShowSshPw] = useState(false);

  const busy = busyAction !== null;
  const isDirty = savedSnapshot === null || savedSnapshot !== JSON.stringify(form);

  // Prefill saved passwords from OS keyring when editing
  useEffect(() => {
    if (!edit) return;
    (async () => {
      try {
        const pw = await invoke<string | null>("get_saved_password", { id: edit.id });
        const spw = edit.ssh
          ? await invoke<string | null>("get_saved_ssh_password", { id: edit.id })
          : null;
        if (pw || spw) {
          setForm((f) => {
            const next = {
              ...f,
              password: pw ?? f.password,
              ssh: spw ? { ...f.ssh, password: spw } : f.ssh,
            };
            setSavedSnapshot((prev) => (prev === JSON.stringify(f) ? JSON.stringify(next) : prev));
            return next;
          });
        }
      } catch {
        // Keyring unavailable or empty
      }
    })();
  }, [edit?.id]);

  const set = (k: string, v: any) => {
    setError(null);
    setTestOk(null);
    setForm((f) => ({ ...f, [k]: v }));
  };

  const setSsh = (k: string, v: any) => {
    setError(null);
    setTestOk(null);
    setForm((f) => ({ ...f, ssh: { ...f.ssh, [k]: v } }));
  };

  const isSqlite = form.db_type === "sqlite";
  const defaultName = () =>
    isSqlite ? form.database.split(/[\\/]/).pop() || "SQLite" : `${form.host}:${form.port}`;

  const connectionPreview = isSqlite
    ? `sqlite://${form.database || "<select-file>"}`
    : `${form.db_type}://${form.user || "user"}@${form.host || "127.0.0.1"}:${form.port}${
        form.database ? `/${form.database}` : ""
      }${form.use_ssh && form.ssh.host ? ` via ${form.ssh.host}` : ""}`;

  const pickDbFile = async () => {
    const file = await open({
      multiple: false,
      title: t("connSqlitePickTitle"),
      filters: [
        { name: "SQLite", extensions: ["db", "sqlite", "sqlite3", "db3"] },
        { name: t("connAllFiles"), extensions: ["*"] },
      ],
    });
    if (file) set("database", file as string);
  };

  const pickKey = async () => {
    const file = await open({ multiple: false, title: t("connSshPickTitle") });
    if (file) setSsh("private_key_path", file as string);
  };

  const sshFromForm = () => ({
    host: form.ssh.host,
    port: form.ssh.port,
    user: form.ssh.user,
    password: form.ssh.password || null,
    private_key_path: form.ssh.private_key_path || null,
  });

  const connectOnly = async () => {
    setBusyAction("connect");
    setError(null);
    try {
      await useStore.getState().connectAdhoc(
        {
          db_type: form.db_type,
          host: form.host,
          port: form.port,
          user: form.user,
          password: form.password,
          database: form.database || null,
          ssl: form.ssl,
          ssh: form.use_ssh ? sshFromForm() : null,
        },
        form.name || defaultName()
      );
      onClose();
    } catch (e: any) {
      setError(String(e));
    } finally {
      setBusyAction(null);
    }
  };

  const persistForm = async (): Promise<SavedConnection> => {
    const id = savedId ?? crypto.randomUUID();
    const saved: SavedConnection = {
      id,
      name: form.name || defaultName(),
      group: form.group.trim() || null,
      db_type: form.db_type,
      color: form.color || null,
      host: form.host,
      port: form.port,
      user: form.user,
      database: form.database || null,
      ssl: form.ssl,
      save_password: form.save_password,
      ssh: form.use_ssh
        ? {
            host: form.ssh.host,
            port: form.ssh.port,
            user: form.ssh.user,
            password: form.ssh.password || null,
            private_key_path: form.ssh.private_key_path || null,
          }
        : null,
    };
    await useStore.getState().saveConn(
      saved,
      form.save_password && form.password !== "" ? form.password : undefined
    );
    if (form.use_ssh && form.ssh.password) {
      await invoke("store_ssh_password", {
        id: saved.id,
        password: form.ssh.password,
      }).catch(() => {});
    }
    setSavedId(saved.id);
    setSavedSnapshot(JSON.stringify(form));
    return saved;
  };

  const saveOnly = async () => {
    setBusyAction("saveOnly");
    setError(null);
    setTestOk(null);
    try {
      const saved = await persistForm();
      setTestOk(L(`Saved "${saved.name}".`, `Koneksi "${saved.name}" tersimpan.`));
    } catch (e: any) {
      setError(String(e));
    } finally {
      setBusyAction(null);
    }
  };

  const saveAndConnect = async () => {
    setBusyAction("save");
    setError(null);
    try {
      const saved = await persistForm();
      await useStore.getState().connectSaved(saved.id);
      onClose();
    } catch (e: any) {
      setError(String(e));
    } finally {
      setBusyAction(null);
    }
  };

  const testConn = async () => {
    setBusyAction("test");
    setError(null);
    setTestOk(null);
    try {
      const version = await invoke<string>("test_connection", {
        params: {
          db_type: form.db_type,
          host: form.host,
          port: form.port,
          user: form.user,
          password: form.password,
          database: form.database || null,
          ssl: form.ssl,
          ssh: form.use_ssh ? sshFromForm() : null,
        },
      });
      setTestOk(version);
    } catch (e: any) {
      setTestOk(null);
      setError(`${t("connTestFailed")}: ${e}`);
    } finally {
      setBusyAction(null);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!busy) void saveAndConnect();
  };

  return (
    <div className="modal-backdrop">
      <form
        className="modal cd-modal"
        onSubmit={handleSubmit}
        style={
          form.color
            ? ({ ["--cd-stripe" as any]: form.color } as React.CSSProperties)
            : undefined
        }
      >
        <div className="cd-stripe" />

        <div className="cd-header">
          <div className="cd-header-main">
            <h2>{edit ? `${t("connEditTitle")} — ${edit.name}` : t("connNewTitle")}</h2>
            <p className="cd-subtitle">{t("connSubtitle")}</p>
          </div>
          <button
            type="button"
            className="cd-close"
            onClick={onClose}
            disabled={busy}
            aria-label={t("close")}
            title={t("close")}
          >
            ×
          </button>
        </div>

        <div className="cd-preview" title={connectionPreview}>
          <span
            className="cd-preview-dot"
            style={{ background: form.color || "var(--accent)" }}
          />
          <code className="cd-preview-uri">{connectionPreview}</code>
        </div>

        <div className="cd-body">
          {/* Engine selector */}
          <div className="cd-field">
            <span className="cd-label">{t("connEngine")}</span>
            <div className="cd-engine-grid" role="radiogroup" aria-label={t("connEngine")}>
              {ENGINES.map((eng) => {
                const active = form.db_type === eng.id;
                return (
                  <button
                    key={eng.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className={"cd-engine-card" + (active ? " active" : "")}
                    onClick={() => {
                      set("db_type", eng.id);
                      set("port", eng.defaultPort);
                    }}
                  >
                    <span className="cd-engine-badge">{eng.badge}</span>
                    <span className="cd-engine-name">{eng.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Connection Name + Color Tag */}
          <div className="cd-grid-identity">
            <label className="cd-field">
              <span className="cd-label">{t("connName")}</span>
              <input
                type="text"
                autoFocus
                value={form.name}
                onChange={(e) => set("name", e.target.value)}
                placeholder={t("connNamePlaceholder")}
              />
            </label>

            <div className="cd-field">
              <span className="cd-label" title={t("connColorHint")}>
                {t("connColor")}
              </span>
              <div className="cd-swatches" role="radiogroup" aria-label={t("connColor")}>
                {COLOR_OPTIONS.map((c) => {
                  const active = form.color === c.value;
                  return (
                    <button
                      key={c.value || "none"}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      className={
                        "cd-swatch" +
                        (active ? " active" : "") +
                        (c.value ? "" : " none")
                      }
                      style={c.value ? { background: c.value } : undefined}
                      title={c.value ? c.label : t("connColorNone")}
                      onClick={() => set("color", c.value)}
                    >
                      {c.value ? "" : "×"}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Collection / Group */}
          <label className="cd-field">
            <span className="cd-label-row">
              <span className="cd-label">Collection</span>
              <span className="cd-opt-pill">{t("optional")}</span>
            </span>
            <input
              type="text"
              list="cd-collection-list"
              value={form.group}
              onChange={(e) => set("group", e.target.value)}
              placeholder="e.g. Office, Project, Freelance"
            />
            <datalist id="cd-collection-list">
              {existingGroups.map((g) => (
                <option key={g} value={g} />
              ))}
            </datalist>
          </label>

          <div className="cd-divider" />

          {isSqlite ? (
            <div className="cd-field">
              <span className="cd-label">{t("connSqliteFile")}</span>
              <div className="cd-input-group">
                <input
                  type="text"
                  value={form.database}
                  onChange={(e) => set("database", e.target.value)}
                  placeholder={t("connSqlitePlaceholder")}
                />
                <button type="button" className="cd-browse-btn" onClick={pickDbFile}>
                  {t("browse")}
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="cd-grid-host">
                <label className="cd-field">
                  <span className="cd-label">{t("connHost")}</span>
                  <input
                    type="text"
                    className="cd-mono"
                    value={form.host}
                    onChange={(e) => set("host", e.target.value)}
                    placeholder="127.0.0.1"
                  />
                </label>
                <label className="cd-field">
                  <span className="cd-label">{t("connPort")}</span>
                  <input
                    type="number"
                    className="cd-mono"
                    value={form.port}
                    onChange={(e) => set("port", Number(e.target.value))}
                  />
                </label>
              </div>

              <div className="cd-grid-2">
                <label className="cd-field">
                  <span className="cd-label">{t("connUser")}</span>
                  <input
                    type="text"
                    className="cd-mono"
                    value={form.user}
                    onChange={(e) => set("user", e.target.value)}
                    placeholder="root"
                  />
                </label>
                <label className="cd-field">
                  <span className="cd-label">{t("connPassword")}</span>
                  <div className="cd-pw-wrap">
                    <input
                      type={showPw ? "text" : "password"}
                      value={form.password}
                      onChange={(e) => set("password", e.target.value)}
                      placeholder={t("connPasswordPlaceholder")}
                    />
                    <button
                      type="button"
                      className="cd-pw-toggle"
                      onClick={() => setShowPw((v) => !v)}
                      title={showPw ? t("connHidePassword") : t("connShowPassword")}
                      aria-label={showPw ? t("connHidePassword") : t("connShowPassword")}
                    >
                      {showPw ? "Hide" : "Show"}
                    </button>
                  </div>
                </label>
              </div>

              <label className="cd-field">
                <span className="cd-label-row">
                  <span className="cd-label">{t("connDatabase")}</span>
                  <span className="cd-opt-pill">{t("optional")}</span>
                </span>
                <input
                  type="text"
                  className="cd-mono"
                  value={form.database}
                  onChange={(e) => set("database", e.target.value)}
                  placeholder={t("connDatabasePlaceholder")}
                />
              </label>

              {/* Options */}
              <div className="cd-options-grid">
                <label className={"cd-toggle-card" + (form.ssl ? " checked" : "")}>
                  <input
                    type="checkbox"
                    checked={form.ssl}
                    onChange={(e) => set("ssl", e.target.checked)}
                  />
                  <span className="cd-toggle-text">
                    <span className="cd-toggle-title">{t("connSsl")}</span>
                    <span className="cd-toggle-desc">{t("connSslHint")}</span>
                  </span>
                </label>

                <label className={"cd-toggle-card" + (form.save_password ? " checked" : "")}>
                  <input
                    type="checkbox"
                    checked={form.save_password}
                    onChange={(e) => set("save_password", e.target.checked)}
                  />
                  <span className="cd-toggle-text">
                    <span className="cd-toggle-title">{t("connSavePassword")}</span>
                    <span className="cd-toggle-desc">{t("connSavePasswordHint")}</span>
                  </span>
                </label>

                <label className={"cd-toggle-card" + (form.use_ssh ? " checked" : "")}>
                  <input
                    type="checkbox"
                    checked={form.use_ssh}
                    onChange={(e) => set("use_ssh", e.target.checked)}
                  />
                  <span className="cd-toggle-text">
                    <span className="cd-toggle-title">{t("connUseSsh")}</span>
                    <span className="cd-toggle-desc">{t("connUseSshHint")}</span>
                  </span>
                </label>
              </div>

              {form.use_ssh && (
                <div className="cd-ssh-panel">
                  <div className="cd-ssh-head">{t("connSshSection")}</div>
                  <div className="cd-grid-host">
                    <label className="cd-field">
                      <span className="cd-label">{t("connSshHost")}</span>
                      <input
                        type="text"
                        className="cd-mono"
                        value={form.ssh.host}
                        onChange={(e) => setSsh("host", e.target.value)}
                        placeholder={t("connSshHostPlaceholder")}
                      />
                    </label>
                    <label className="cd-field">
                      <span className="cd-label">{t("connPort")}</span>
                      <input
                        type="number"
                        className="cd-mono"
                        value={form.ssh.port}
                        onChange={(e) => setSsh("port", Number(e.target.value))}
                      />
                    </label>
                  </div>

                  <div className="cd-grid-2">
                    <label className="cd-field">
                      <span className="cd-label">{t("connSshUser")}</span>
                      <input
                        type="text"
                        className="cd-mono"
                        value={form.ssh.user}
                        onChange={(e) => setSsh("user", e.target.value)}
                        placeholder={t("connSshUserPlaceholder")}
                      />
                    </label>
                    <label className="cd-field">
                      <span className="cd-label">{t("connSshPassword")}</span>
                      <div className="cd-pw-wrap">
                        <input
                          type={showSshPw ? "text" : "password"}
                          value={form.ssh.password}
                          onChange={(e) => setSsh("password", e.target.value)}
                          placeholder={t("connSshPasswordPlaceholder")}
                        />
                        <button
                          type="button"
                          className="cd-pw-toggle"
                          onClick={() => setShowSshPw((v) => !v)}
                        >
                          {showSshPw ? "Hide" : "Show"}
                        </button>
                      </div>
                    </label>
                  </div>

                  <div className="cd-field">
                    <span className="cd-label-row">
                      <span className="cd-label">{t("connSshKey")}</span>
                      <span className="cd-opt-pill">{t("optional")}</span>
                    </span>
                    <div className="cd-input-group">
                      <input
                        type="text"
                        className="cd-mono"
                        value={form.ssh.private_key_path ?? ""}
                        onChange={(e) => setSsh("private_key_path", e.target.value)}
                        placeholder={t("connSshKeyPlaceholder")}
                      />
                      <button type="button" className="cd-browse-btn" onClick={pickKey}>
                        {t("browse")}
                      </button>
                    </div>
                  </div>

                  <p className="cd-ssh-hint">{t("connSshHint")}</p>
                </div>
              )}
            </>
          )}

          {error && (
            <div className="cd-status cd-status-err" role="alert">
              <span className="cd-status-badge">!</span>
              <span>{error}</span>
            </div>
          )}
          {testOk && (
            <div className="cd-status cd-status-ok" role="status">
              <span className="cd-status-badge">✓</span>
              <span>{testOk}</span>
            </div>
          )}
        </div>

        <div className="cd-footer">
          <div className="cd-footer-left">
            <button
              type="button"
              className="cd-btn-secondary"
              disabled={busy}
              onClick={testConn}
            >
              {busyAction === "test" ? t("connTesting") : t("connTest")}
            </button>
            <button
              type="button"
              className="cd-btn-secondary"
              disabled={busy}
              onClick={connectOnly}
              title={L("Connect once without saving profile", "Konek sekali tanpa menyimpan profil")}
            >
              {busyAction === "connect" ? t("connConnecting") : t("connConnectOnly")}
            </button>
          </div>
          <div className="cd-footer-right">
            <button
              type="button"
              className="cd-btn-secondary"
              disabled={busy || !isDirty}
              onClick={saveOnly}
            >
              {busyAction === "saveOnly"
                ? L("Saving…", "Menyimpan…")
                : L("Save", "Simpan")}
            </button>
            <button type="submit" className="cd-btn-primary" disabled={busy}>
              {busyAction === "save"
                ? t("connConnecting")
                : L("Save & Connect", "Simpan & Connect")}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
