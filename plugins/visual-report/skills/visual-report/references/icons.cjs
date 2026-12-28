// 24グリッド・線1.9・角丸の先端でそろえた自作アイコン。塗りは記号（問題・済み・おすすめ）だけに使う
// 内容の種類（JSON の icon で指定できる）
const KIND = {
  screen: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M6.5 6.5h.01M9.5 6.5h.01"/>',
  phone: '<rect x="6.5" y="2.5" width="11" height="19" rx="2"/><path d="M10.5 18.5h3"/>',
  call: '<path d="M6.5 3h3l1.7 4.5L9 9.1a12 12 0 0 0 5.9 5.9l1.6-2.2 4.5 1.7v3a3.5 3.5 0 0 1-3.5 3.5C10 20.5 3.5 14 3 6.5A3.5 3.5 0 0 1 6.5 3z"/>',
  db: '<ellipse cx="12" cy="5.5" rx="8" ry="3"/><path d="M4 5.5v13c0 1.7 3.6 3 8 3s8-1.3 8-3v-13M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>',
  server: '<rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 7.5h.01M7 16.5h.01M11 7.5h6M11 16.5h6"/>',
  gear: '<path d="M10.2 5.3L10.3 2.4L13.7 2.4L13.8 5.3L15.5 6.0L17.6 4.1L19.9 6.4L18.0 8.6L18.7 10.2L21.6 10.3L21.6 13.7L18.7 13.8L18.0 15.4L19.9 17.6L17.6 19.9L15.5 18.0L13.8 18.7L13.7 21.6L10.3 21.6L10.2 18.7L8.6 18.0L6.4 19.9L4.1 17.6L6.0 15.4L5.3 13.8L2.4 13.7L2.4 10.3L5.3 10.2L6.0 8.5L4.1 6.4L6.4 4.1L8.5 6.0z"/><circle cx="12" cy="12" r="2.8"/>',
  file: '<path d="M14 2.5H7a2 2 0 0 0-2 2v15a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-12z"/><path d="M14 2.5v5h5M8.5 12.5h7M8.5 16.5h5"/>',
  table: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9.5h18M3 14.7h18M9.5 9.5V20"/>',
  download: '<path d="M12 3v12M7 10.5l5 5 5-5M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/>',
  upload: '<path d="M12 15.5v-12M7 8l5-5 5 5M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3.8 7 8.2 6.5L20.2 7"/>',
  user: '<circle cx="12" cy="8" r="4.5"/><path d="M4 21c.6-4 3.7-6 8-6s7.4 2 8 6"/>',
  lock: '<rect x="4.5" y="10.5" width="15" height="11" rx="2"/><path d="M8 10.5V7a4 4 0 0 1 8 0v3.5M12 15v2.5"/>',
  switch: '<path d="M4 8h15M15 4l4 4-4 4M20 16H5M9 12l-4 4 4 4"/>',
  speed: '<path d="M5 19a9.5 9.5 0 1 1 14 0"/><path d="m12 13 4-5M12 13h.01"/>',
  search: '<circle cx="10.5" cy="10.5" r="7"/><path d="m15.7 15.7 5.3 5.3"/>',
  link: '<path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3A4.5 4.5 0 0 0 13 4.6l-1 1M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1"/>',
  chart: '<path d="M3.5 3.5v15a2 2 0 0 0 2 2h15M8.5 16v-4M13 16V7.5M17.5 16v-6"/>',
  money: '<circle cx="12" cy="12" r="9.5"/><path d="m8 7 4 5 4-5M12 12v5.5M8.5 12.2h7M8.5 15h7"/>',
  clock: '<circle cx="12" cy="12" r="9.5"/><path d="M12 6.5V12l3.5 2.5"/>',
  bell: '<path d="M4 17.5h16c-1.6-1.7-2-3.3-2-7.5a6 6 0 0 0-12 0c0 4.2-.4 5.8-2 7.5zM10 21h4"/>',
  code: '<path d="m7.5 7-5 5 5 5M16.5 7l5 5-5 5M13.5 4.5l-3 15"/>',
  trash: '<path d="M3.5 6h17M9 6V3.5h6V6M5.5 6l1 13.5a2 2 0 0 0 2 2h7a2 2 0 0 0 2-2l1-13.5M10 10.5v6.5M14 10.5v6.5"/>',
  paint: '<path d="M4 3.5h13v5H4zM17 6h3.5v6H12v3"/><rect x="10.2" y="15" width="3.6" height="6.5" rx="1"/>',
};
// 図の部品
const PART = {
  dot: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M8.5 12h7"/>',
  alert: '<path class="f" d="M12 2.8 1.5 21h21z"/><path class="k" d="M12 9.5v5M12 17.9v.01"/>',
  yet: '<circle cx="12" cy="12" r="9.5" stroke-dasharray="3.3 3.33"/><path d="M9.7 9.6a2.4 2.4 0 1 1 3.5 2.2c-.8.4-1.2.9-1.2 1.7M12 16.6v.01"/>',
  ok: '<circle cx="12" cy="12" r="9.5"/><path d="m7.5 12.3 3.1 3.1 5.9-6.3"/>',
  done: '<circle class="f" cx="12" cy="12" r="10"/><path class="k" d="m7.3 12.4 3.2 3.2 6.2-6.7"/>',
  next: '<circle class="f" cx="12" cy="12" r="10"/><path class="k" d="M7.3 12h9M12.7 8l4 4-4 4"/>',
  info: '<circle cx="12" cy="12" r="9.5"/><path d="M12 11v5.5M12 7.5v.01"/>',
  plus: '<path d="M12 6v12M6 12h12"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  tip: '<path d="m8 5 7 7-7 7"/>',
  zoom: '<path d="M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7"/>',
};
const svg = (k, cls) => `<svg class="ic${cls ? ` ${cls}` : ""}" viewBox="0 0 24 24" aria-hidden="true">${KIND[k] || PART[k]}</svg>`;
module.exports = {
  icon: svg,
  kinds: Object.keys(KIND),
  kind: (k) => svg(Object.hasOwn(KIND, k) ? k : "dot"),
};
