import React from "react";

interface IconProps {
  className?: string;
  size?: number;
  style?: React.CSSProperties;
}

const base = (size = 14) => ({
  width: size,
  height: size,
  viewBox: "0 0 16 16",
  fill: "none",
  xmlns: "http://www.w3.org/2000/svg",
  "aria-hidden": true as const,
});

/** Collection / Folder icon for connection groups */
export function FolderIcon({ className = "", size = 14, open = false }: IconProps & { open?: boolean }) {
  return open ? (
    <svg {...base(size)} className={`ob-ic ob-ic-folder ${className}`}>
      <path
        d="M1.75 4.2C1.75 3.4 2.4 2.75 3.2 2.75H6.1L7.5 4.25H12.8C13.6 4.25 14.25 4.9 14.25 5.7V6.4H3.4L2.1 12.6C1.88 12.35 1.75 12 1.75 11.6V4.2Z"
        fill="currentColor"
        fillOpacity="0.16"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinejoin="round"
      />
      <path
        d="M2.2 12.75L3.55 6.4H14.5L13.15 12.75C13.05 13.2 12.65 13.5 12.2 13.5H3.15C2.55 13.5 2.08 13.25 2.2 12.75Z"
        fill="currentColor"
        fillOpacity="0.22"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinejoin="round"
      />
    </svg>
  ) : (
    <svg {...base(size)} className={`ob-ic ob-ic-folder ${className}`}>
      <path
        d="M1.75 4.2C1.75 3.4 2.4 2.75 3.2 2.75H6.1L7.5 4.25H12.8C13.6 4.25 14.25 4.9 14.25 5.7V11.8C14.25 12.6 13.6 13.25 12.8 13.25H3.2C2.4 13.25 1.75 12.6 1.75 11.8V4.2Z"
        fill="currentColor"
        fillOpacity="0.18"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** Server / connection host icon (DataGrip / Lucide inspired) */
export function ServerIcon({ className = "", size = 14, style }: IconProps) {
  return (
    <svg {...base(size)} style={style} className={`ob-ic ob-ic-server ${className}`}>
      <rect x="2" y="2.25" width="12" height="4.5" rx="1.2" stroke="currentColor" strokeWidth="1.35" />
      <rect x="2" y="9.25" width="12" height="4.5" rx="1.2" stroke="currentColor" strokeWidth="1.35" />
      <circle cx="4.5" cy="4.5" r="0.8" fill="currentColor" />
      <circle cx="4.5" cy="11.5" r="0.8" fill="currentColor" />
      <line x1="7.5" y1="4.5" x2="11.5" y2="4.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
      <line x1="7.5" y1="11.5" x2="11.5" y2="11.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  );
}

/** 3-tier Database cylinder icon */
export function DatabaseIcon({ className = "", size = 14 }: IconProps) {
  return (
    <svg {...base(size)} className={`ob-ic ob-ic-db ${className}`}>
      <ellipse cx="8" cy="3.6" rx="5.5" ry="2.1" fill="currentColor" fillOpacity="0.16" stroke="currentColor" strokeWidth="1.35" />
      <path d="M2.5 3.6V12.4C2.5 13.56 4.96 14.5 8 14.5C11.04 14.5 13.5 13.56 13.5 12.4V3.6" stroke="currentColor" strokeWidth="1.35" />
      <path d="M2.5 8C2.5 9.16 4.96 10.1 8 10.1C11.04 10.1 13.5 9.16 13.5 8" stroke="currentColor" strokeWidth="1.25" />
    </svg>
  );
}

/** Crisp Table grid icon with shaded header bar */
export function TableIcon({ className = "", size = 14 }: IconProps) {
  return (
    <svg {...base(size)} className={`ob-ic ob-ic-table ${className}`}>
      <rect x="1.75" y="2.25" width="12.5" height="11.5" rx="1.6" stroke="currentColor" strokeWidth="1.35" />
      <path d="M1.75 5.75H14.25" stroke="currentColor" strokeWidth="1.35" />
      <rect x="2.4" y="2.9" width="11.2" height="2.3" fill="currentColor" fillOpacity="0.22" />
      <path d="M1.75 9.75H14.25" stroke="currentColor" strokeWidth="1.1" strokeOpacity="0.7" />
      <path d="M6.25 5.75V13.75" stroke="currentColor" strokeWidth="1.1" strokeOpacity="0.7" />
      <path d="M10.25 5.75V13.75" stroke="currentColor" strokeWidth="1.1" strokeOpacity="0.7" />
    </svg>
  );
}

/** View icon (eye / virtual table) */
export function ViewIcon({ className = "", size = 14 }: IconProps) {
  return (
    <svg {...base(size)} className={`ob-ic ob-ic-view ${className}`}>
      <path
        d="M1.75 8C3.1 5.2 5.3 3.75 8 3.75C10.7 3.75 12.9 5.2 14.25 8C12.9 10.8 10.7 12.25 8 12.25C5.3 12.25 3.1 10.8 1.75 8Z"
        fill="currentColor"
        fillOpacity="0.12"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinejoin="round"
      />
      <circle cx="8" cy="8" r="2" stroke="currentColor" strokeWidth="1.35" />
    </svg>
  );
}

/** Stored Procedure icon (executable code block) */
export function ProcedureIcon({ className = "", size = 14 }: IconProps) {
  return (
    <svg {...base(size)} className={`ob-ic ob-ic-proc ${className}`}>
      <rect x="2" y="2.25" width="12" height="11.5" rx="1.8" fill="currentColor" fillOpacity="0.12" stroke="currentColor" strokeWidth="1.35" />
      <path d="M5.2 6.2L7.3 8L5.2 9.8" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M8.6 9.8H11" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" />
    </svg>
  );
}

/** Function icon (fx) */
export function FunctionIcon({ className = "", size = 14 }: IconProps) {
  return (
    <svg {...base(size)} className={`ob-ic ob-ic-func ${className}`}>
      <path
        d="M9.6 3.1C8.3 3.1 7.6 3.9 7.3 5.2L6.2 10.8C5.9 12.1 5.2 12.9 3.9 12.9"
        stroke="currentColor"
        strokeWidth="1.45"
        strokeLinecap="round"
      />
      <path d="M4.8 7H9.2" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" />
      <path d="M10.2 8.2L13 12.2M13 8.2L10.2 12.2" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}

/** Trigger icon (lightning bolt) */
export function TriggerIcon({ className = "", size = 14 }: IconProps) {
  return (
    <svg {...base(size)} className={`ob-ic ob-ic-trigger ${className}`}>
      <path
        d="M9.2 1.75L3.6 8.8H7.8L6.8 14.25L12.4 7.2H8.2L9.2 1.75Z"
        fill="currentColor"
        fillOpacity="0.16"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** Event / Scheduled job icon (clock) */
export function EventIcon({ className = "", size = 14 }: IconProps) {
  return (
    <svg {...base(size)} className={`ob-ic ob-ic-event ${className}`}>
      <circle cx="8" cy="8" r="5.75" fill="currentColor" fillOpacity="0.12" stroke="currentColor" strokeWidth="1.35" />
      <path d="M8 4.8V8.1L10.3 9.6" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Primary Key icon */
export function KeyIcon({ className = "", size = 12 }: IconProps) {
  return (
    <svg {...base(size)} className={`ob-ic ob-ic-pk ${className}`}>
      <circle cx="5.2" cy="8" r="2.8" fill="currentColor" fillOpacity="0.2" stroke="currentColor" strokeWidth="1.35" />
      <path d="M8 8H14M11.6 8V10.3M13.6 8V9.8" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" />
    </svg>
  );
}

/** Regular Column icon */
export function ColumnIcon({ className = "", size = 12 }: IconProps) {
  return (
    <svg {...base(size)} className={`ob-ic ob-ic-col ${className}`}>
      <rect x="3" y="2.5" width="10" height="11" rx="1.5" stroke="currentColor" strokeWidth="1.3" />
      <path d="M6.5 2.5V13.5" stroke="currentColor" strokeWidth="1.2" />
    </svg>
  );
}

/** Trash / Delete row icon */
export function TrashIcon({ className = "", size = 12 }: IconProps) {
  return (
    <svg {...base(size)} className={`ob-ic ${className}`}>
      <path d="M2.5 4.25H13.5" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" />
      <path d="M6 4.25V2.75C6 2.34 6.34 2 6.75 2H9.25C9.66 2 10 2.34 10 2.75V4.25" stroke="currentColor" strokeWidth="1.3" />
      <path d="M4 4.25L4.65 13C4.7 13.56 5.16 14 5.72 14H10.28C10.84 14 11.3 13.56 11.35 13L12 4.25" stroke="currentColor" strokeWidth="1.35" strokeLinejoin="round" />
      <path d="M6.6 7V11.2M9.4 7V11.2" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  );
}

/** Duplicate / Copy row icon */
export function DuplicateIcon({ className = "", size = 12 }: IconProps) {
  return (
    <svg {...base(size)} className={`ob-ic ${className}`}>
      <rect x="5.25" y="5.25" width="8.5" height="8.5" rx="1.5" stroke="currentColor" strokeWidth="1.35" />
      <path d="M3.75 10.75H3.25C2.7 10.75 2.25 10.3 2.25 9.75V3.25C2.25 2.7 2.7 2.25 3.25 2.25H9.75C10.3 2.25 10.75 2.7 10.75 3.25V3.75" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" />
    </svg>
  );
}

/** New Connection plug icon (SQLyog-inspired vibrant plug) */
export function PlugIcon({ className = "", size = 15 }: IconProps) {
  return (
    <svg {...base(size)} className={`ob-ic ${className}`}>
      <path d="M6.2 2.2V5M9.8 2.2V5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M4.2 5H11.8V7.6C11.8 9.7 10.1 11.4 8 11.4C5.9 11.4 4.2 9.7 4.2 7.6V5Z" fill="currentColor" fillOpacity="0.18" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
      <path d="M8 11.4V14" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

/** Play / Execute single query */
export function PlayIcon({ className = "", size = 14 }: IconProps) {
  return (
    <svg {...base(size)} className={`ob-ic ${className}`}>
      <path d="M4.5 2.8L12.8 8L4.5 13.2V2.8Z" fill="currentColor" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
    </svg>
  );
}

/** Execute all statements */
export function PlayAllIcon({ className = "", size = 14 }: IconProps) {
  return (
    <svg {...base(size)} className={`ob-ic ${className}`}>
      <path d="M2.5 3.2L8 8L2.5 12.8V3.2Z" fill="currentColor" fillOpacity="0.85" stroke="currentColor" strokeWidth="1.1" strokeLinejoin="round" />
      <path d="M8.5 3.2L14 8L8.5 12.8V3.2Z" fill="currentColor" fillOpacity="0.85" stroke="currentColor" strokeWidth="1.1" strokeLinejoin="round" />
    </svg>
  );
}

/** Explain / Execution Plan */
export function ExplainIcon({ className = "", size = 14 }: IconProps) {
  return (
    <svg {...base(size)} className={`ob-ic ${className}`}>
      <circle cx="7" cy="7" r="4.5" stroke="currentColor" strokeWidth="1.4" />
      <path d="M10.4 10.4L13.8 13.8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M5.4 7H8.6M7 5.4V8.6" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" />
    </svg>
  );
}

/** Format SQL */
export function FormatIcon({ className = "", size = 14 }: IconProps) {
  return (
    <svg {...base(size)} className={`ob-ic ${className}`}>
      <path d="M2.5 3.5H13.5M2.5 6.8H10.5M4.5 10.1H12.5M2.5 13.2H8.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

/** New Query Tab */
export function QueryPlusIcon({ className = "", size = 14 }: IconProps) {
  return (
    <svg {...base(size)} className={`ob-ic ${className}`}>
      <path d="M3.2 2.2H9.8L12.8 5.2V13.8H3.2V2.2Z" stroke="currentColor" strokeWidth="1.35" strokeLinejoin="round" />
      <path d="M8 6.8V11.2M5.8 9H10.2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

/** Refresh */
export function RefreshIcon({ className = "", size = 14 }: IconProps) {
  return (
    <svg {...base(size)} className={`ob-ic ${className}`}>
      <path d="M13 8A5 5 0 1 1 11.4 4.3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      <path d="M11.6 2V4.8H8.8" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Snippets / Bookmark */
export function SnippetIcon({ className = "", size = 14 }: IconProps) {
  return (
    <svg {...base(size)} className={`ob-ic ${className}`}>
      <path d="M4 2.4H12V13.8L8 11.2L4 13.8V2.4Z" fill="currentColor" fillOpacity="0.14" stroke="currentColor" strokeWidth="1.35" strokeLinejoin="round" />
    </svg>
  );
}

/** AI Sparkle */
export function SparkleIcon({ className = "", size = 14 }: IconProps) {
  return (
    <svg {...base(size)} className={`ob-ic ${className}`}>
      <path d="M8 1.8L9.5 6.5L14.2 8L9.5 9.5L8 14.2L6.5 9.5L1.8 8L6.5 6.5L8 1.8Z" fill="currentColor" fillOpacity="0.18" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
    </svg>
  );
}

/** Config / Gear */
export function GearIcon({ className = "", size = 14 }: IconProps) {
  return (
    <svg {...base(size)} className={`ob-ic ${className}`}>
      <circle cx="8" cy="8" r="2.3" stroke="currentColor" strokeWidth="1.35" />
      <path d="M8 1.8V3.4M8 12.6V14.2M1.8 8H3.4M12.6 8H14.2M3.6 3.6L4.7 4.7M11.3 11.3L12.4 12.4M12.4 3.6L11.3 4.7M4.7 11.3L3.6 12.4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

/** Sun / Light Theme */
export function SunIcon({ className = "", size = 14 }: IconProps) {
  return (
    <svg {...base(size)} className={`ob-ic ${className}`}>
      <circle cx="8" cy="8" r="3" fill="currentColor" fillOpacity="0.2" stroke="currentColor" strokeWidth="1.35" />
      <path d="M8 1.8V3.2M8 12.8V14.2M1.8 8H3.2M12.8 8H14.2M3.6 3.6L4.6 4.6M11.4 11.4L12.4 12.4M12.4 3.6L11.4 4.6M4.6 11.4L3.6 12.4" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" />
    </svg>
  );
}

/** Moon / Dark Theme */
export function MoonIcon({ className = "", size = 14 }: IconProps) {
  return (
    <svg {...base(size)} className={`ob-ic ${className}`}>
      <path d="M12.8 9.8A5.2 5.2 0 1 1 6.2 3.2A4.2 4.2 0 0 0 12.8 9.8Z" fill="currentColor" fillOpacity="0.18" stroke="currentColor" strokeWidth="1.35" strokeLinejoin="round" />
    </svg>
  );
}

export function DbObjectIcon({ kind, size = 14 }: { kind: string; size?: number }) {
  switch (kind) {
    case "tables":
      return <TableIcon size={size} />;
    case "views":
      return <ViewIcon size={size} />;
    case "procedures":
      return <ProcedureIcon size={size} />;
    case "functions":
      return <FunctionIcon size={size} />;
    case "triggers":
      return <TriggerIcon size={size} />;
    case "events":
      return <EventIcon size={size} />;
    default:
      return <TableIcon size={size} />;
  }
}

