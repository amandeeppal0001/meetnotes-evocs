(function () {
  let lastSentName = "";
  let lastSentAt = 0;
  let lastParticipantsAt = 0;
  let lastSelfSent = "";
  let lastPingAt = 0;
  let timerId = null;

  // Tracks recent DOM/style/class mutations per participant tile (excluding hover tooltips)
  const tileActivity = new Map();
  let observerAttached = false;

  const IGNORED_TEXT = new Set([
    "mic",
    "mic_off",
    "videocam",
    "videocam_off",
    "more_vert",
    "push_pin",
    "keep",
    "keep_off",
    "frame_person",
    "visual_effects",
    "devices",
    "present_to_all",
    "front_hand",
    "back_hand",
    "call_end",
    "reframe",
    "backgrounds and effects",
    "apply visual effects",
    "more options",
    "pin",
    "unpin",
    "mute",
    "unmute",
    "turn on microphone",
    "turn off microphone",
    "turn on camera",
    "turn off camera",
    "raise hand",
    "lower hand",
    "add others",
    "you",
  ]);

  function cleanName(raw) {
    if (!raw) return "";
    const cleaned = raw
      .replace(/\s*\(You\)\s*$/i, "")
      .replace(/\s*\(Host\)\s*$/i, "")
      .replace(/\s*\(Guest\)\s*$/i, "")
      .replace(/,\s*presenting.*$/i, "")
      .trim();
    if (!cleaned || IGNORED_TEXT.has(cleaned.toLowerCase())) {
      return "";
    }
    if (/^[a-z0-9]+(_[a-z0-9]+)+$/.test(cleaned)) {
      return "";
    }
    return cleaned;
  }

  function isSelfTile(tile) {
    if (!tile) return false;
    if (tile.querySelector("[data-self-name]")) return true;
    const text = tile.textContent || "";
    return /\(You\)/i.test(text);
  }

  function extractTileName(tile) {
    if (!tile) return "";

    const explicit =
      tile.querySelector("[data-self-name]") ||
      tile.querySelector('[data-tid="participant-name"]') ||
      tile.querySelector('[data-tid="roster-participant-name"]') ||
      tile.querySelector('[data-tid="display-name"]') ||
      tile.querySelector(".video-avatar__avatar-name, .video-item-name");

    if (explicit) {
      const attr = cleanName(
        explicit.getAttribute("data-self-name") || explicit.textContent || ""
      );
      if (attr) return attr;
    }

    const spans = Array.from(
      tile.querySelectorAll("span[dir='auto'], div[dir='auto'], span")
    ).reverse();

    for (const el of spans) {
      if (el.children.length > 0) continue;
      if (
        el.closest("button") ||
        el.closest("i") ||
        el.closest('[role="tooltip"]')
      ) {
        continue;
      }
      const cls = typeof el.className === "string" ? el.className : "";
      if (/icon|material/i.test(cls)) continue;

      const text = cleanName(el.textContent || "");
      if (text && text.length >= 2 && text.length <= 60) {
        return text;
      }
    }

    return cleanName(tile.getAttribute("aria-label") || "");
  }

  function isTileMuted(tile) {
    if (!tile) return false;
    if (tile.getAttribute("data-is-muted") === "true") return true;
    if (tile.querySelector('[data-is-muted="true"]')) return true;
    if (tile.querySelector('[aria-label*="microphone is off" i], [aria-label*="muted" i]')) {
      return true;
    }
    const icons = tile.querySelectorAll("i, span.google-material-icons, span[class*='material']");
    for (const icon of icons) {
      if ((icon.textContent || "").trim().toLowerCase() === "mic_off") {
        return true;
      }
    }
    return false;
  }

  function hasActiveHighlightRing(tile) {
    if (!tile) return false;
    if (
      tile.getAttribute("data-is-speaking") === "true" ||
      tile.getAttribute("data-speaking") === "true" ||
      tile.querySelector('[data-is-speaking="true"], [data-speaking="true"]')
    ) {
      return true;
    }
    if (tile.querySelector('[aria-label*="speaking" i]')) return true;

    const bars = tile.querySelectorAll("div[style*='scaleY'], div[style*='height']");
    for (const bar of bars) {
      const style = bar.getAttribute("style") || "";
      if (/scaleY\((?!0\b)[0-9.]+\)/.test(style)) {
        return true;
      }
    }

    // Check computed border/boxShadow on tile and immediate wrapper children
    const targets = [tile, tile.firstElementChild, tile.firstElementChild?.firstElementChild].filter(Boolean);
    for (const el of targets) {
      const cs = window.getComputedStyle(el);
      if (
        cs.borderWidth &&
        cs.borderWidth !== "0px" &&
        cs.borderStyle !== "none" &&
        cs.borderColor &&
        !cs.borderColor.includes("0, 0, 0, 0") &&
        cs.borderColor !== "transparent"
      ) {
        return true;
      }
      if (cs.outlineWidth && cs.outlineWidth !== "0px" && cs.outlineStyle !== "none") {
        return true;
      }
    }

    return false;
  }

  function ensureMeetObserver() {
    if (observerAttached || typeof MutationObserver === "undefined") return;
    observerAttached = true;

    const observer = new MutationObserver((mutations) => {
      const now = Date.now();
      for (const m of mutations) {
        const targetEl =
          m.target instanceof Element ? m.target : m.target.parentElement;
        if (!targetEl) continue;
        if (targetEl.closest('[role="tooltip"]') || targetEl.closest("button")) {
          continue;
        }
        const tile =
          targetEl.closest("[data-participant-id]") ||
          targetEl.closest("[data-requested-participant-id]");
        if (!tile) continue;

        const pid =
          tile.getAttribute("data-participant-id") ||
          tile.getAttribute("data-requested-participant-id") ||
          extractTileName(tile);
        if (pid) {
          tileActivity.set(pid, now);
        }
      }
    });

    observer.observe(document.body, {
      subtree: true,
      attributes: true,
      attributeFilter: ["class", "style", "data-is-speaking", "data-speaking", "aria-label"],
      childList: true,
    });
  }

  // --- Microsoft Teams Web ---
  function getTeamsParticipants() {
    const tiles = document.querySelectorAll(
      '[data-tid="calling-participant-stream"], [data-tid="video-tile"], [data-tid="participant-item"], [data-cid="roster-participant"]'
    );
    const names = [];
    const seen = new Set();
    for (const tile of tiles) {
      const name = extractTileName(tile);
      if (name && !seen.has(name)) {
        seen.add(name);
        names.push(name);
      }
    }
    return names;
  }

  function detectTeamsSpeaker() {
    const speakingEl =
      document.querySelector('[data-is-speaking="true"]') ||
      document.querySelector(
        '[data-tid="voice-level-indicator"][aria-hidden="false"]'
      ) ||
      document.querySelector(
        '[data-tid="calling-participant-stream"][class*="speaking" i], [data-tid="video-tile"][class*="speaking" i]'
      );

    if (speakingEl) {
      const tile =
        speakingEl.closest('[data-tid="calling-participant-stream"]') ||
        speakingEl.closest('[data-tid="video-tile"]') ||
        speakingEl.closest('[data-tid="participant-item"]') ||
        speakingEl.closest('[data-cid="roster-participant"]') ||
        speakingEl;

      const name = extractTileName(tile);
      if (name) return { name, source: "active_tile" };
    }

    const authors = document.querySelectorAll(
      '[data-tid="author-name"], [data-tid="closed-caption-author"]'
    );
    const lastAuthor = cleanName(authors[authors.length - 1]?.textContent || "");
    return lastAuthor ? { name: lastAuthor, source: "caption" } : null;
  }

  // --- Zoom Web ---
  function getZoomParticipants() {
    const tiles = document.querySelectorAll(
      ".video-avatar__avatar, .gallery-video-container__video-frame, .speaker-active-container__video-frame, [class*='video-item']"
    );
    const names = [];
    const seen = new Set();
    for (const tile of tiles) {
      const name = extractTileName(tile);
      if (name && !seen.has(name)) {
        seen.add(name);
        names.push(name);
      }
    }
    return names;
  }

  function detectZoomSpeaker() {
    const captionAuthors = document.querySelectorAll(
      ".live-transcription-subtitle__speaker, .closed-caption-speaker, [class*='caption'] [class*='speaker' i]"
    );
    const captionName = cleanName(
      captionAuthors[captionAuthors.length - 1]?.textContent || ""
    );
    if (captionName) return { name: captionName, source: "caption" };

    const activeTile =
      document.querySelector(".video-avatar__avatar--speaking") ||
      document.querySelector(".gallery-video-container__video-frame--active") ||
      document.querySelector('[class*="active-speaker" i]') ||
      document.querySelector(".speaker-active-container__video-frame");

    if (activeTile) {
      const name = extractTileName(activeTile);
      if (name) return { name, source: "active_tile" };
    }
    return null;
  }

  // --- Google Meet (UI card-first, zero caption dependency) ---
  function getMeetTiles() {
    const primary = document.querySelectorAll("[data-participant-id]");
    if (primary.length > 0) return Array.from(primary);
    return Array.from(document.querySelectorAll("[data-requested-participant-id]"));
  }

  function getGoogleMeetParticipants() {
    const tiles = getMeetTiles();
    const names = [];
    const seen = new Set();
    for (const tile of tiles) {
      const name = extractTileName(tile);
      if (name && !seen.has(name)) {
        seen.add(name);
        names.push(name);
      }
    }
    return names;
  }

  function detectMeetCaptionSpeaker() {
    const regions = document.querySelectorAll(
      'div[role="region"][aria-label*="Captions" i], .a4cQT'
    );
    for (const region of regions) {
      const speakers = region.querySelectorAll("img[alt], .zs7s8d, .KcIKyf");
      const last = speakers[speakers.length - 1];
      const text = cleanName(last?.getAttribute("alt") || last?.textContent || "");
      if (text) return text;
    }
    return "";
  }

  function detectGoogleMeetSpeaker() {
    const captionName = detectMeetCaptionSpeaker();
    if (captionName) return { name: captionName, source: "caption" };

    ensureMeetObserver();
    const tiles = getMeetTiles();
    const now = Date.now();

    // 1. Check explicit highlight ring / speaking bars on any unmuted tile
    for (const tile of tiles) {
      if (isTileMuted(tile)) continue;
      if (hasActiveHighlightRing(tile)) {
        const name = extractTileName(tile);
        if (name) return { name, source: "active_tile" };
      }
    }

    // 2. Check most recently mutated unmuted remote tile (UI card animation/mic change)
    let bestTile = null;
    let bestTime = 0;
    const unmutedRemoteTiles = [];

    for (const tile of tiles) {
      if (isTileMuted(tile)) continue;
      if (!isSelfTile(tile)) {
        unmutedRemoteTiles.push(tile);
      }
      const pid =
        tile.getAttribute("data-participant-id") ||
        tile.getAttribute("data-requested-participant-id") ||
        extractTileName(tile);
      const t = pid ? (tileActivity.get(pid) || 0) : 0;
      if (now - t <= 1500 && t > bestTime) {
        bestTime = t;
        bestTile = tile;
      }
    }

    if (bestTile) {
      const name = extractTileName(bestTile);
      if (name) return { name, source: "active_tile" };
    }

    // 3. If exactly 1 remote participant is unmuted, they are the active speaker
    if (unmutedRemoteTiles.length === 1) {
      const name = extractTileName(unmutedRemoteTiles[0]);
      if (name) return { name, source: "active_tile" };
    }

    return null;
  }

  function detectPlatform() {
    const host = window.location.hostname;
    if (host.includes("teams.microsoft.com") || host.includes("teams.live.com")) {
      return "teams";
    }
    if (host.includes("zoom.us")) {
      return "zoom";
    }
    if (host.includes("meet.google.com")) {
      return "meet";
    }
    return "unknown";
  }

  function safeSendMessage(payload) {
    try {
      if (!chrome?.runtime?.id) {
        if (timerId !== null) clearInterval(timerId);
        return;
      }
      chrome.runtime.sendMessage(payload).catch(() => {});
    } catch {
      if (timerId !== null) clearInterval(timerId);
    }
  }

  timerId = setInterval(() => {
    const now = Date.now();
    const platform = detectPlatform();

    if (platform !== "unknown" && now - lastPingAt >= 2000) {
      lastPingAt = now;
      safeSendMessage({
        type: "MEETNOTES_PING",
        platform,
        ts: now,
      });
    }

    if (platform === "meet") {
      for (const tile of getMeetTiles()) {
        if (isSelfTile(tile)) {
          const selfName = extractTileName(tile);
          if (selfName && selfName !== lastSelfSent) {
            lastSelfSent = selfName;
            safeSendMessage({
              type: "MEETNOTES_SELF",
              name: selfName,
              ts: now,
            });
          }
          break;
        }
      }
    }

    if (now - lastParticipantsAt >= 3000) {
      const participants =
        platform === "teams"
          ? getTeamsParticipants()
          : platform === "zoom"
            ? getZoomParticipants()
            : platform === "meet"
              ? getGoogleMeetParticipants()
              : [];

      if (participants.length > 0) {
        lastParticipantsAt = now;
        safeSendMessage({
          type: "MEETNOTES_PARTICIPANTS",
          names: participants,
          ts: now,
        });
      }
    }

    const detected =
      platform === "teams"
        ? detectTeamsSpeaker()
        : platform === "zoom"
          ? detectZoomSpeaker()
          : platform === "meet"
            ? detectGoogleMeetSpeaker()
            : null;

    if (!detected?.name) return;

    if (detected.name !== lastSentName || now - lastSentAt > 1000) {
      lastSentName = detected.name;
      lastSentAt = now;
      safeSendMessage({
        type: "MEETNOTES_SPEAKER",
        name: detected.name,
        source: detected.source,
        ts: now,
      });
    }
  }, 250);
})();
