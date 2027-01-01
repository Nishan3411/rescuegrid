const PATHS: Record<string, string> = {
  control: "M3 10h3M14 10h3M10 3v3M10 14v3M10 7.2a2.8 2.8 0 100 5.6 2.8 2.8 0 000-5.6z",
  layers: "M10 3l7 3.6-7 3.6-7-3.6zM3 10.2l7 3.6 7-3.6M3 13.6l7 3.6 7-3.6",
  wave: "M2.5 7.5c2.5-2 5 2 7.5 0s5 2 7.5 0M2.5 12c2.5-2 5 2 7.5 0s5 2 7.5 0M2.5 16.5c2.5-2 5 2 7.5 0s5 2 7.5 0M10 2v2.6",
  rain: "M6 11.5a3.6 3.6 0 01.2-7.1 4.6 4.6 0 018.8 1.3 3 3 0 01-.6 5.8M7 14l-1 3M10.5 13l-1 3M14 14l-1 3",
  drone: "M7.4 8.4h5.2v3.2H7.4zM7.6 8.6L4.6 6M12.4 8.6l3-2.6M7.6 11.4L4.6 14M12.4 11.4l3 2.6M2.4 5.6h4.4M13.2 5.6h4.4M2.4 14.4h4.4M13.2 14.4h4.4",
  camera: "M2.5 6h10v8.5h-10zM12.5 9l5-2.6v7.8l-5-2.6",
  eye: "M2 10s3-5 8-5 8 5 8 5-3 5-8 5-8-5-8-5zM10 7.7a2.3 2.3 0 100 4.6 2.3 2.3 0 000-4.6z",
  satellite: "M8 12l4-4M7 9.2l3.8 3.8 3-3-3.8-3.8zM3 7l3-3 2.6 2.6-3 3zM11.4 14.4l3-3L17 14l-3 3zM4 13a3.4 3.4 0 003.4 3.4",
  people: "M7 9.4a2.8 2.8 0 100-5.6 2.8 2.8 0 000 5.6zM2 16.6c0-3 2-4.7 5-4.7s5 1.7 5 4.7M13 9.2a2.4 2.4 0 100-4.8M14 12c2.6.3 4 1.9 4 4.6",
  rank: "M4 16V11M8.5 16V7.5M13 16V4M17 16v-6",
  route: "M5 16.5a2 2 0 100-4 2 2 0 000 4zM15 7.5a2 2 0 100-4 2 2 0 000 4zM7 14.5h6.5a2.5 2.5 0 000-5h-7a2.5 2.5 0 010-5H13",
  boat: "M2.5 12.5h15l-2.2 4H5zM5.5 12.5V8h6l3 4.5M8 8V4.5",
  stamp: "M4 16.5h12M5 13.5h10v-1.3c0-1-.7-1.7-1.7-1.7h-1.5c0-2.5 1.2-3 1.2-5a3 3 0 00-6 0c0 2 1.2 2.5 1.2 5H6.7C5.7 10.5 5 11.2 5 12.2z",
  radio: "M10 11.2a1.7 1.7 0 100-3.4 1.7 1.7 0 000 3.4zM10 11.2V17M6.4 13a5 5 0 010-7M13.6 6a5 5 0 010 7M4 15.4a8.4 8.4 0 010-11.8M16 3.6a8.4 8.4 0 010 11.8",
  timeline: "M3 5h7M7 10h9M5 15h6M3 2.8v14.4",
  replay: "M4 10a6 6 0 106-6H5.5M8 1.5L5.5 4 8 6.5M8.7 7.8v4.4l3.6-2.2z",
  report: "M5 2.5h7l3.5 3.5v11.5H5zM12 2.5V6h3.5M7.5 9.5h5M7.5 12h5M7.5 14.5h3",
  gear: "M10 12.6a2.6 2.6 0 100-5.2 2.6 2.6 0 000 5.2zM10 2.5v2M10 15.5v2M17.5 10h-2M4.5 10h-2M15.3 4.7l-1.4 1.4M6.1 13.9l-1.4 1.4M15.3 15.3l-1.4-1.4M6.1 6.1L4.7 4.7",
  search: "M9 14.5a5.5 5.5 0 100-11 5.5 5.5 0 000 11zM13 13l4 4", close: "M5 5l10 10M15 5L5 15", check: "M4 10.5l4 4 8-9", play: "M6 4l10 6-10 6z", pause: "M6.5 4v12M13.5 4v12",
  bell: "M5 13.5V9a5 5 0 0110 0v4.5l1.5 1.5h-13zM8.5 17h3", chevron: "M7 5l5 5-5 5", back: "M12 5l-5 5 5 5", down: "M5 7.5l5 5 5-5", plus: "M10 4v12M4 10h12", minus: "M4 10h12",
  north: "M10 3l4 13-4-3-4 3z", home: "M3 10l7-6 7 6M5 8.5V16h10V8.5", target: "M10 5.5a4.5 4.5 0 100 9 4.5 4.5 0 000-9zM10 2v4M10 14v4M2 10h4M14 10h4", panel: "M3 4h14v12H3zM12 4v12",
  menu: "M3 5.5h14M3 10h14M3 14.5h14", user: "M10 10a3.2 3.2 0 100-6.4A3.2 3.2 0 0010 10zM3.5 17c0-3.4 2.6-5.3 6.5-5.3s6.5 1.9 6.5 5.3", sun: "M10 13.5a3.5 3.5 0 100-7 3.5 3.5 0 000 7zM10 2v1.8M10 16.2V18M18 10h-1.8M3.8 10H2M15.6 4.4l-1.2 1.2M5.6 14.4l-1.2 1.2M15.6 15.6l-1.2-1.2M5.6 5.6L4.4 4.4",
  moon: "M16.5 11.8A7 7 0 018.2 3.5a7 7 0 108.3 8.3z", warn: "M10 3l7.5 13.5h-15zM10 8v4M10 14.2v.1", truck: "M2 5.5h9.5V14H2zM11.5 8.5h3.5l3 3V14h-6.5M5.5 16a1.5 1.5 0 100-3 1.5 1.5 0 000 3zM14.5 16a1.5 1.5 0 100-3 1.5 1.5 0 000 3z",
  download: "M10 3v9M6 8.5l4 4 4-4M3.5 16.5h13", pin: "M10 17.5s5.5-5.2 5.5-9.5a5.5 5.5 0 00-11 0c0 4.3 5.5 9.5 5.5 9.5zM10 10a2 2 0 100-4 2 2 0 000 4z", flag: "M5 17.5V3M5 3.5h9.5L12 7l2.5 3.5H5", expand: "M4 8V4h4M16 12v4h-4M12 4h4v4M8 16H4v-4",
  out: "M8 3.5H4v13h4M12.5 6.5L16 10l-3.5 3.5M16 10H7.5", keys: "M2.5 5.5h15v9h-15zM5 8.5h.1M8.3 8.5h.1M11.6 8.5h.1M15 8.5h.1M6 11.7h8", clock: "M10 17a7 7 0 100-14 7 7 0 000 14zM10 6v4l2.8 1.8",
};
export function Icon({ name, size = 20 }: { name: string; size?: number }) {
  return <svg className="icon" width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={PATHS[name] ?? PATHS.control} /></svg>;
}

/** Search lanes that end at the person they found. */
export function Mark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <path d="M3.5 5.5h21a3.6 3.6 0 010 7.2h-17a3.6 3.6 0 000 7.2h17a3.6 3.6 0 010 7.2h-8" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
      <circle cx="8" cy="27.1" r="3.6" fill="var(--decide, #ff6a2b)" />
    </svg>
  );
}
