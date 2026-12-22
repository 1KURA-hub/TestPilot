const PATHS = {
  home: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  book: 'M12 6C9 4 5 4 2 5v14c3-1 7-1 10 1 3-2 7-2 10-1V5c-3-1-7-1-10 1v14',
  cases: 'M3 3h18v18H3z M3 9h18 M9 9v12 M3 15h18',
  branch: 'M7 3a2.5 2.5 0 1 0 .01 0M7 16a2.5 2.5 0 1 0 .01 0M17 3a2.5 2.5 0 1 0 .01 0 M7 8v8m10-8c0 6-10 2-10 8',
  report: 'M5 3h10l4 4v14H5z M14 3v5h5M9 17v-3m3 3v-6m3 6v-4',
  pulse: 'M2 12h5l3-9 4 18 3-9h5',
  runs: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M10 8l6 4-6 4z',
  play: 'M6 4l13 8-13 8z',
  zap: 'M13 2L4 14h7l-1 8 10-12h-8z',
  sun: 'M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5',
  moon: 'M20.8 14.2A9 9 0 0 1 9.8 3.2a9 9 0 1 0 11 11z',
  collapse: 'M3 4h18v16H3zM9 4v16',
  menu: 'M3 6h18M3 12h18M3 18h18',
  download: 'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4',
  share: 'M13 4h7v7m0-7L9 15M9 5H4v15h15v-5',
  copy: 'M8 8h12v13H8z M16 5V3H4v13h1',
  eye: 'M2 12q10-16 20 0-10 16-20 0 M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
  check: 'M4 12l5 5L20 6',
  right: 'M9 5l7 7-7 7',
  down: 'M6 9l6 6 6-6',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  back: 'M20 12H4m6-6-6 6 6 6',
  out: 'M5 19 19 5M6 5h13v13',
  close: 'M6 6l12 12M18 6 6 18',
  cube: 'M12 2l9 5v10l-9 5-9-5V7zM3 7l9 5 9-5m-9 5v10M8 4l9 5',
  layers: 'M2 7l10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5',
  alert: 'M8 2h8l6 6v8l-6 6H8l-6-6V8zM12 7v6m0 4v.1',
  bug: 'M7 11a5 5 0 0 1 10 0v5a5 5 0 0 1-10 0zM9 6 7 3M15 6l2-3M3 7l4 3m-4 3h4m-4 6 4-3M21 7l-4 3m4 3h-4m4 6-4-3M12 21v-6',
  nodes: 'M9 3h6v5H9z M3 16h6v5H3z M15 16h6v5h-6z M12 8v4M6 16v-4h12v4',
  filter: 'M3 6h18M6 12h12m-9 6h6',
  clock: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 6v6l4 2',
  spark: 'M10 4q1 8 8 9-7 1-8 9-1-8-8-9 7-1 8-9zM19 2v6M16 5h6',
  heal: 'M15 4a5 5 0 0 0-6 6L3 16q-2 3 1 5 2 1 4-1l6-6a5 5 0 0 0 6-6l-4 3-3-3z',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6',
  info: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 11v6m0-10v.1',
  expand: 'M9 3H3v6M15 3h6v6M3 15v6h6m6 0h6v-6',
  refresh: 'M20 10a8.5 8.5 0 1 0 0 6M20 4v6h-6',
  code: 'M7 7l-5 5 5 5m10-10 5 5-5 5m-3-13-4 16',
  monitor: 'M2 4h20v13H2zM12 17v4M8 21h8',
  doc: 'M5 3h10l4 4v14H5z M14 3v5h5M9 12h6M9 16h4',
  plus: 'M12 4v16M4 12h16',
  minus: 'M4 12h16',
  list: 'M8 6h13M8 12h13M8 18h13M3 6h.5M3 12h.5M3 18h.5',
  terminal: 'M4 6l6 6-6 6m8 0h8',
  stop: 'M6 5h4v14H6zM14 5h4v14h-4z',
  settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z',
  key: 'M21 2l-2 2m-7.6 7.6a5.5 5.5 0 1 1-7.8 7.8 5.5 5.5 0 0 1 7.8-7.8zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4',
  user: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2 M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z',
  logout: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4 M16 17l5-5-5-5 M21 12H9',
  trash: 'M3 6h18 M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6 M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2',
  edit: 'M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7 M18.5 2.5a2.12 2.12 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z',
  globe: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z M2 12h20 M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z',
} as const;

export type StudioIconName = keyof typeof PATHS;

export function StudioIcon({
  name,
  size = 17,
  className = '',
}: {
  name: StudioIconName;
  size?: number;
  className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      className={className ? `ico ${className}` : 'ico'}
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill={name === 'play' ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={PATHS[name]} />
    </svg>
  );
}

export function StudioLogo({ onClick }: { onClick?: () => void }) {
  return (
    <button
      type="button"
      className="brandMark"
      aria-label="TestPilot AI 工作台"
      onClick={onClick}
    >
      <svg className="logo" viewBox="0 0 36 32" fill="none" aria-hidden="true">
        <path
          d="M2 17h7l5-13 7.5 24L27 14l2 3h5"
          stroke="currentColor"
          strokeLinejoin="round"
          strokeWidth="3.4"
          strokeLinecap="round"
        />
      </svg>
      <span>TestPilot AI</span>
    </button>
  );
}
