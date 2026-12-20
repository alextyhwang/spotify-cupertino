// Spotify Cupertino: a sidebar-only, macOS-style layout for Spotify.
// - The content toolbar holds the sidebar toggle, history, account, Friend Activity and Settings.
//   The sidebar holds the window controls, search and navigation.
// - Spotify's native back/forward, search, account and Friend Activity elements are kept
//   (they ignore programmatic clicks) and positioned by CSS.
// - Playlists move from the sidebar to a "Your Playlists" grid at the top of Home.
// - Backdrop: the current track's album art. Spotify's lyrics button is hidden when
//   Spicy Lyrics or Beautiful Lyrics is installed.
(function spotifyCupertino() {
  const S = window.Spicetify;
  const navBar = document.querySelector(".Root__nav-bar");
  if (!S?.Player?.addEventListener || !S.Platform?.History || !S.Platform?.RootlistAPI || !navBar) {
    setTimeout(spotifyCupertino, 300);
    return;
  }
  const root = document.documentElement;
  const H = S.Platform.History;
  const path = () => H.location?.pathname || "/";

  // ── Search suggestions (once) ────────────────────────────────────────────
  // Spotify's suggestion dropdown sits behind its "enableSearchSuggestions" flag, which is off
  // for most accounts. Turn it on once through Spicetify's Experimental features store, which
  // applies stored values at startup, then reload once. Users can still switch it off there.
  try {
    const DONE = "spotify-cupertino:suggestions-defaulted", EXP = "spicetify-exp-features";
    if (!localStorage.getItem(DONE)) {
      localStorage.setItem(DONE, "1");
      const exp = JSON.parse(localStorage.getItem(EXP) || "{}") || {};
      if (exp.enableSearchSuggestions?.value !== true) {
        exp.enableSearchSuggestions = { description: "Enables the search suggestions dropdown", ...exp.enableSearchSuggestions, value: true };
        localStorage.setItem(EXP, JSON.stringify(exp));
        setTimeout(() => location.reload(), 500);
      }
    }
  } catch {}

  // ── Title bar ───────────────────────────────────────────────────────────
  // macOS draws the window buttons 20 pt from the left edge (fixed by Spotify's native side)
  // and centres them vertically in a "title bar" height the UI reports, in points. Report
  // 20 + 7 + 7 + 20 = 54 pt so the 14 pt buttons sit 20 pt from the top too, at any zoom.
  // CSS needs that height in CSS px (pt ÷ zoom) to line up back/forward and the search box.
  // On Windows, Spotify's native side draws its "..." menu at the left of this same strip and the
  // minimize/maximize/close buttons at the right, one title bar tall and 135 pt wide (Spotify's
  // own .main-globalNav-contentRightSpacer), over a translucent dark backing. The strip height is
  // kept so the layout matches macOS; the trailing toolbar moves left of the buttons.
  const isWindows = root.classList.contains("spotify__os--is-windows") || /Windows/.test(navigator.userAgent);
  root.classList.toggle("gs-windows", isWindows);
  const CAPTION_BUTTONS_PT = 135;
  const INSET = 20, BUTTON = 14, TITLEBAR_PT = 2 * INSET + BUTTON;
  const C = S.Platform.ControlMessageAPI;
  if (C?.setTitlebarHeight && !C.__gsTitlebar) {
    const send = C.setTitlebarHeight.bind(C);
    C.setTitlebarHeight = () => send(TITLEBAR_PT); // Spotify re-sends on zoom changes
    C.__gsTitlebar = true;
    send(TITLEBAR_PT); // the startup call ran before this theme loaded
  }
  // The window's corner radius in CSS px (16 pt on macOS, measured; 8 on Windows 11), so inner
  // corners near the window's corners can be concentric: inner radius = window radius - inset.
  const WINDOW_RADIUS_PT = isWindows ? 8 : 16;
  let layoutFrame = 0;
  const scheduleLayout = () => {
    if (layoutFrame) return;
    layoutFrame = requestAnimationFrame(() => {
      layoutFrame = 0;
      syncLayout();
    });
  };
  window.addEventListener("resize", scheduleLayout, { passive: true });

  // ── Backdrop ─────────────────────────────────────────────────────────────
  const imageUrl = (uri, size = 300) => {
    if (!uri) return "";
    if (uri.startsWith("spotify:image:")) return `https://i.scdn.co/image/${uri.slice(14)}`;
    if (uri.startsWith("spotify:mosaic:")) return `https://mosaic.scdn.co/${size}/${uri.slice(15).split(":").join("")}`;
    return uri;
  };
  const backdrop = document.createElement("div");
  backdrop.className = "gs-backdrop";
  backdrop.setAttribute("aria-hidden", "true");
  navBar.closest(".Root__top-container")?.prepend(backdrop);
  let requestedArt = "";
  let artworkRequest = 0;
  let currentArt;
  let incomingArt;
  let artworkFade;
  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const finishArtworkFade = () => {
    currentArt?.remove();
    currentArt = incomingArt;
    incomingArt = null;
    artworkFade = null;
  };
  const settleArtwork = () => {
    if (!artworkFade) return;
    artworkFade.cancel();
    finishArtworkFade();
  };
  window.addEventListener("blur", settleArtwork);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) settleArtwork();
  });
  const updateArt = async () => {
    const meta = S.Player.data?.item?.metadata || {};
    const url = imageUrl(meta.image_small_url || meta.image_url);
    if (!url || url === requestedArt) return;
    requestedArt = url;
    const request = ++artworkRequest;
    const image = new Image();
    image.alt = "";
    image.src = url;
    try {
      await image.decode();
    } catch {
      if (request === artworkRequest) requestedArt = "";
      return;
    }
    if (request !== artworkRequest) return;
    // Rasterize the filter once on a small surface. CSS scales the finished artwork.
    const art = document.createElement("canvas");
    const size = 160;
    art.width = art.height = size;
    const context = art.getContext("2d");
    if (!context) return;
    const scale = (size + 32) / Math.min(image.naturalWidth, image.naturalHeight);
    const width = image.naturalWidth * scale;
    const height = image.naturalHeight * scale;
    context.filter = "blur(8px) saturate(1.5) brightness(0.55)";
    context.drawImage(image, (size - width) / 2, (size - height) / 2, width, height);

    settleArtwork();
    backdrop.append(art);
    if (!currentArt || document.hidden || !document.hasFocus() || reduceMotion.matches) {
      currentArt?.remove();
      currentArt = art;
      return;
    }
    incomingArt = art;
    artworkFade = art.animate([{ opacity: 0 }, { opacity: 1 }], {
      duration: 200, easing: "ease-in-out",
    });
    artworkFade.onfinish = finishArtworkFade;
  };
  S.Player.addEventListener("songchange", updateArt);
  updateArt();
  [800, 2500, 6000].forEach((ms) => setTimeout(updateArt, ms)); // player data can arrive after load

  // ── Lyrics extension detection ──────────────────────────────────────────
  const lyricsExt = /spicy-?lyrics|beautiful-?lyrics/i;
  const syncLyrics = () =>
    root.classList.toggle(
      "gs-has-lyrics-ext",
      (S.Config?.extensions || []).some((e) => lyricsExt.test(e)) ||
        (S.Config?.custom_apps || []).some((a) => lyricsExt.test(a)) ||
        !!document.querySelector("#SpicyLyrics_PageButton, [id^='BeautifulLyrics'], [class*='BeautifulLyrics']")
    );

  // ── Sidebar ─────────────────────────────────────────────────────────────
  const svg = (d) =>
    `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  const ICONS = {
    home: svg('<path d="M3.5 10.5 12 3.5l8.5 7"/><path d="M5.5 9v11h4.5v-6h4v6h4.5V9"/>'),
    browse: svg('<rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/>'),
    liked: svg('<path d="M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.3a4.3 4.3 0 0 1 7.5 2.5C19.5 15.4 12 20 12 20Z"/>'),
    playlists: svg('<path d="M4 6h11M4 11h11M4 16h7"/><circle cx="17.5" cy="16.5" r="2.5"/><path d="M20 16.5V6.5l-2.5.8"/>'),
    whatsnew: svg('<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15Z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>'),
    marketplace: svg('<path d="M4 9.5 5.5 4h13L20 9.5"/><path d="M4 9.5h16v2a2.7 2.7 0 0 1-5.3 0 2.7 2.7 0 0 1-5.4 0 2.7 2.7 0 0 1-5.3 0Z"/><path d="M5.5 13.5V20h13v-6.5"/>'),
    settings: svg('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z"/>'),
  };
  const collapseIcon = svg('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M9 5v14"/>');
  const panelButtons = [
    '[data-testid="control-button-npv"]',
    'button[data-restore-focus-key="device_picker"]',
  ];
  const openPanels = panelButtons.map(() => false);
  let manualCollapsed = false;
  let panelOverride = null;
  const syncSidebar = () => {
    const collapsed = panelOverride ?? manualCollapsed;
    root.classList.toggle("gs-sidebar-collapsed", collapsed);
    const toggle = document.querySelector(".gs-sidebar-toggle");
    if (toggle) {
      const label = collapsed ? "Expand sidebar" : "Collapse sidebar";
      toggle.setAttribute("aria-expanded", String(!collapsed));
      toggle.setAttribute("aria-label", label);
      toggle.title = label;
    }
    syncPlayerLayout();
    scheduleLayout();
  };
  let observedControls;
  const syncPanels = () => {
    const next = panelButtons.map((selector) =>
      !!observedControls?.querySelector(`${selector}[aria-pressed="true"]`));
    if (next.some((open, i) => open && !openPanels[i])) panelOverride = true;
    else if (!next.some(Boolean)) panelOverride = null;
    if (next.every((open, i) => open === openPanels[i])) return;
    next.forEach((open, i) => { openPanels[i] = open; });
    syncSidebar();
  };
  const panelObserver = new MutationObserver(syncPanels);
  const watchPanels = () => {
    const controls = document.querySelector(".main-nowPlayingBar-extraControls");
    if (controls === observedControls) return;
    panelObserver.disconnect();
    observedControls = controls;
    if (controls) panelObserver.observe(controls, {
      childList: true, subtree: true, attributes: true, attributeFilter: ["aria-pressed"],
    });
    syncPanels();
  };

  const NAV = [
    { section: null, items: [
      { id: "home", label: "Home", run: () => H.push("/"), on: (p) => p === "/" },
      { id: "browse", label: "Browse", run: () => H.push("/search"), on: (p) => p.startsWith("/search") },
      // Playlists live on Home, and Spotify has no other library pages (albums/artists redirect
      // to Liked Songs), so Liked Songs joins the top group instead of a one-item "Library".
      { id: "liked", label: "Liked Songs", run: () => H.push("/collection/tracks"), on: (p) => p.startsWith("/collection/tracks") },
    ] },
    { section: "Discover", items: [
      { id: "whatsnew", label: "What's New", run: () => H.push("/content-feed"), on: (p) => p.startsWith("/content-feed") },
      // Only when the Spicetify Marketplace custom app is installed (it's optional).
      ...((S.Config?.custom_apps || []).includes("marketplace")
        ? [{ id: "marketplace", label: "Marketplace", run: () => H.push("/marketplace"), on: (p) => p.startsWith("/marketplace") }]
        : []),
    ] },
  ];
  const buildSidebar = () => {
    if (document.getElementById("gs-sidebar")?.isConnected) return;
    const side = document.createElement("div");
    side.id = "gs-sidebar";
    const nav = NAV.map((g) => `
      ${g.section ? `<div class="gs-section">${g.section}</div>` : ""}
      ${g.items.map((i) => `<button type="button" class="gs-item" data-nav="${i.id}" aria-label="${i.label}" title="${i.label}">${ICONS[i.id]}<span>${i.label}</span></button>`).join("")}`).join("");
    side.innerHTML = `
      <div class="gs-side-top" aria-hidden="true"></div>
      <div class="gs-search-slot" aria-hidden="true"></div>
      <nav id="gs-sidebar-nav" class="gs-nav" aria-label="Navigation">${nav}</nav>`;
    for (const g of NAV) for (const i of g.items) side.querySelector(`[data-nav="${i.id}"]`).addEventListener("click", i.run);
    navBar.prepend(side);
    syncSidebar();
    syncActive();
  };
  const buildToolbar = () => {
    if (document.querySelector(".gs-sidebar-toggle")) return;
    const main = document.querySelector(".Root__main-view");
    if (!main) return;
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "gs-sidebar-toggle";
    toggle.setAttribute("aria-controls", "gs-sidebar-nav");
    toggle.innerHTML = collapseIcon;
    toggle.addEventListener("click", () => {
      const next = !root.classList.contains("gs-sidebar-collapsed");
      if (openPanels.some(Boolean)) panelOverride = next;
      else manualCollapsed = next;
      syncSidebar();
    });
    const settings = document.createElement("button");
    settings.type = "button";
    settings.className = "gs-toolbar-settings";
    settings.title = "Settings";
    settings.setAttribute("aria-label", "Settings");
    settings.innerHTML = ICONS.settings;
    settings.addEventListener("click", () => H.push("/preferences"));
    main.prepend(toggle, settings);
    syncSidebar();
  };
  const syncActive = () => {
    const p = path();
    for (const g of NAV) for (const i of g.items) document.querySelector(`#gs-sidebar [data-nav="${i.id}"]`)?.classList.toggle("is-active", i.on(p));
    const settings = document.querySelector(".gs-toolbar-settings");
    if (settings) {
      if (p.startsWith("/preferences")) settings.setAttribute("aria-current", "page");
      else settings.removeAttribute("aria-current");
    }
  };

  // ── Player style: bar (default) · float · side ───────────────────────────
  const STYLES = [["bar", "Bar"], ["float", "Floating"], ["side", "In sidebar"]];
  const KEY = "glassify:player-style";
  let style = "bar";
  try { style = localStorage.getItem(KEY) || "bar"; } catch {}
  const applyStyle = (s) => {
    style = STYLES.some(([id]) => id === s) ? s : "bar";
    try { localStorage.setItem(KEY, style); } catch {}
    syncPlayerLayout();
  };
  // Floating player spans the content area; the sidebar card reserves its own height.
  const playerObserver = new ResizeObserver(scheduleLayout);
  let observedPlayerLayout;
  let playerLayout;
  const syncPlayerLayout = () => {
    const next = style === "side" && root.classList.contains("gs-sidebar-collapsed") ? "bar" : style;
    if (playerLayout === next) return;
    playerLayout = next;
    for (const [id] of STYLES) root.classList.toggle(`gs-player-${id}`, id === playerLayout);
    scheduleLayout();
  };
  const syncLayout = () => {
    const zoom = outerWidth / innerWidth || 1;
    const mainView = playerLayout === "float" ? document.querySelector(".Root__main-view") : null;
    const playerBar = playerLayout !== "bar" ? document.querySelector(".Root__now-playing-bar") : null;
    const target = mainView ?? playerBar;
    if (observedPlayerLayout !== target) {
      playerObserver.disconnect();
      observedPlayerLayout = target;
      if (target) playerObserver.observe(target);
    }
    const main = mainView?.getBoundingClientRect();
    const player = playerLayout === "side" ? playerBar?.getBoundingClientRect() : null;

    // Read all geometry before changing inherited styles, and skip unchanged values.
    const set = (name, value, target = root) => {
      const pixels = `${value}px`;
      if (target.style.getPropertyValue(name) !== pixels) target.style.setProperty(name, pixels);
    };
    set("--gs-titlebar", (TITLEBAR_PT / zoom).toFixed(2));
    // Room the window buttons need: macOS's sit at the left of the sidebar, Windows' at the right
    // of the toolbar.
    set("--gs-window-controls-width", isWindows ? 0 : Math.ceil(94 / zoom));
    set("--gs-caption-w", isWindows ? Math.ceil(CAPTION_BUTTONS_PT / zoom) : 0);
    set("--gs-window-r", (WINDOW_RADIUS_PT / zoom).toFixed(2));
    if (main && playerBar) {
      set("--gs-main-left", main.left, playerBar);
      set("--gs-main-width", main.width, playerBar);
    }
    if (player) set("--gs-player-h", player.height + 12, navBar);
  };
  applyStyle(style);
  window.SpotifyCupertino = window.GlassifySidebar = { setPlayerStyle: applyStyle, get playerStyle() { return style; } };
  const registerMenu = (tries = 0) => {
    const M = S.Menu;
    if (!M?.Item || !M?.SubMenu) { if (tries < 30) setTimeout(() => registerMenu(tries + 1), 200); return; }
    const items = STYLES.map(([id, label]) => new M.Item(label, style === id, () => {
      applyStyle(id);
      items.forEach((it, i) => { it.isEnabled = STYLES[i][0] === style; });
    }));
    new M.SubMenu("Player style", items).register();
  };
  registerMenu();

  // A short placeholder fits the sidebar's search box ("What do you want to play?" is cut off).
  const shortPlaceholder = () => {
    const input = document.querySelector(".Root__globalNav input.main-topBar-searchBar");
    if (input && input.placeholder !== "Search") input.placeholder = "Search";
  };

  // ── Home: "Your Playlists" grid ─────────────────────────────────────────
  let playlists = null;
  const loadPlaylists = async () => {
    const res = await S.Platform.RootlistAPI.getContents();
    const out = [];
    const walk = (items) => { for (const i of items || []) { if (i.type === "playlist") out.push(i); else if (i.items) walk(i.items); } };
    walk(res.items);
    playlists = out;
  };
  const esc = (t) => String(t ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const renderGrid = (host) => {
    const sec = document.createElement("section");
    sec.id = "gs-home-playlists";
    sec.setAttribute("aria-label", "Your Playlists");
    const tiles = [
      `<button type="button" class="gs-tile" data-uri="liked"><span class="gs-tile-art gs-liked-art">${ICONS.liked}</span><span class="gs-tile-name">Liked Songs</span></button>`,
      ...(playlists || []).map((p) => {
        const img = imageUrl(p.images?.[0]?.url);
        return `<button type="button" class="gs-tile" data-uri="${esc(p.uri)}"><span class="gs-tile-art">${img ? `<img src="${esc(img)}" alt="" loading="lazy">` : ICONS.playlists}</span><span class="gs-tile-name">${esc(p.name)}</span></button>`;
      }),
    ].join("");
    const count = (playlists || []).length + 1;
    sec.innerHTML = `<div class="gs-head"><h2 class="gs-h2">Your Playlists</h2>${count > 12 ? `<button type="button" class="gs-more" aria-expanded="false">Show all ${count}</button>` : ""}</div><div class="gs-grid">${tiles}</div>`;
    sec.addEventListener("click", (e) => {
      const more = e.target.closest(".gs-more");
      if (more) {
        const open = sec.classList.toggle("is-expanded");
        more.setAttribute("aria-expanded", String(open));
        more.textContent = open ? "Show less" : `Show all ${count}`;
        fitRows();
        return;
      }
      const t = e.target.closest(".gs-tile");
      if (!t) return;
      const uri = t.dataset.uri;
      H.push(uri === "liked" ? "/collection/tracks" : `/playlist/${uri.split(":").pop()}`);
    });
    host.prepend(sec);
    // Collapsed: exactly two full rows, whatever the width.
    const grid = sec.querySelector(".gs-grid");
    const tilesInGrid = [...grid.querySelectorAll(".gs-tile")];
    let visibleCount = tilesInGrid.length;
    const fitRows = () => {
      const nextCount = sec.classList.contains("is-expanded")
        ? tilesInGrid.length
        : Math.min(tilesInGrid.length, getComputedStyle(grid).gridTemplateColumns.split(" ").length * 2);
      for (let i = Math.min(nextCount, visibleCount); i < Math.max(nextCount, visibleCount); i++) {
        tilesInGrid[i].hidden = i >= nextCount;
      }
      visibleCount = nextCount;
    };
    new ResizeObserver(fitRows).observe(grid);
    fitRows();
    // The library list omits some covers (e.g. auto-generated mosaics).
    tilesInGrid.forEach(async (tile) => {
      const uri = tile.dataset.uri;
      if (uri === "liked" || tile.querySelector("img")) return;
      try {
        const meta = await S.Platform.PlaylistAPI.getMetadata(uri);
        const img = imageUrl(meta?.images?.[0]?.url);
        if (img) tile.querySelector(".gs-tile-art").innerHTML = `<img src="${esc(img)}" alt="" loading="lazy">`;
      } catch { /* keep the placeholder */ }
    });
  };
  const ensureHomeGrid = () => {
    if (path() !== "/" || !playlists) return;
    const host = document.querySelector(".main-home-content");
    if (host && !host.querySelector("#gs-home-playlists")) renderGrid(host);
  };
  S.Platform.RootlistAPI.getEvents?.()?.addListener?.("update", () => loadPlaylists().then(() => { document.getElementById("gs-home-playlists")?.remove(); ensureHomeGrid(); }));

  // ── Wiring ──────────────────────────────────────────────────────────────
  // Narrow on purpose: no subtree observer on the whole app (the player's time label
  // changes every second). The Home grid is (re)inserted after each navigation, retrying
  // briefly while Home renders; the sidebar is re-added if React replaces the nav bar.
  // Insert the grid in the same frame Spotify creates Home, before it paints; polling left
  // Home visible for up to 150 ms without the grid, then shifted everything down. The observer
  // only runs for a few seconds after a navigation to Home, never in the background.
  let homeWatch = null;
  const ensureHomeSoon = () => {
    ensureHomeGrid();
    if (path() !== "/" || homeWatch) return;
    const target = document.querySelector(".Root__main-view");
    if (!target) return;
    homeWatch = new MutationObserver(ensureHomeGrid);
    homeWatch.observe(target, { childList: true, subtree: true });
    setTimeout(() => { homeWatch?.disconnect(); homeWatch = null; }, 3000);
  };
  H.listen(() => {
    syncActive();
    ensureHomeSoon();
    requestAnimationFrame(() => { buildToolbar(); shortPlaceholder(); watchPanels(); });
  });
  new MutationObserver(buildSidebar).observe(navBar, { childList: true });

  buildSidebar();
  buildToolbar();
  syncActive();
  watchPanels();
  syncLyrics();
  shortPlaceholder();
  loadPlaylists().then(ensureHomeSoon);
  setTimeout(() => { syncLyrics(); shortPlaceholder(); watchPanels(); scheduleLayout(); }, 2000);
})();
