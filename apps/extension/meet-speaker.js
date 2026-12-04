(function () {
  let lastSentName = "";
  let lastSentAt = 0;
  let lastParticipantsAt = 0;
  let lastPingAt = 0;
  let timerId = null;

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

  // --- Microsoft Teams Web ---
  function detectTeamsCaptionSpeaker() {
    const authors = document.querySelectorAll(
      '[data-tid="author-name"], [data-tid="closed-caption-author"]'
    );
    const lastAuthor = authors[authors.length - 1];
    return cleanName(lastAuthor?.textContent || "");
  }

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
    const captionName = detectTeamsCaptionSpeaker();
    if (captionName) return { name: captionName, source: "caption" };

    const speakingEl =
      document.querySelector('[data-is-speaking="true"]') ||
      document.querySelector(
        '[data-tid="voice-level-indicator"][aria-hidden="false"]'
      ) ||
      document.querySelector(
        '[data-tid="calling-participant-stream"][class*="speaking" i], [data-tid="video-tile"][class*="speaking" i]'
      );

    if (!speakingEl) return null;

    const tile =
      speakingEl.closest('[data-tid="calling-participant-stream"]') ||
      speakingEl.closest('[data-tid="video-tile"]') ||
      speakingEl.closest('[data-tid="participant-item"]') ||
      speakingEl.closest('[data-cid="roster-participant"]') ||
      speakingEl;

    const name = extractTileName(tile);
    return name ? { name, source: "active_tile" } : null;
  }

  // --- Zoom Web ---
  function detectZoomCaptionSpeaker() {
    const authors = document.querySelectorAll(
      ".live-transcription-subtitle__speaker, .closed-caption-speaker, [class*='caption'] [class*='speaker' i]"
    );
    const last = authors[authors.length - 1];
    return cleanName(last?.textContent || "");
  }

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
    const captionName = detectZoomCaptionSpeaker();
    if (captionName) return { name: captionName, source: "caption" };

    const activeTile =
      document.querySelector(".video-avatar__avatar--speaking") ||
      document.querySelector(".gallery-video-container__video-frame--active") ||
      document.querySelector('[class*="active-speaker" i]') ||
      document.querySelector(".speaker-active-container__video-frame");

    if (!activeTile) return null;
    const name = extractTileName(activeTile);
    return name ? { name, source: "active_tile" } : null;
  }

  // --- Google Meet ---
  function getMeetTiles() {
    const primary = document.querySelectorAll("[data-participant-id]");
    if (primary.length > 0) return primary;
    return document.querySelectorAll("[data-requested-participant-id]");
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
    const regions = document.querySelectorAll('div[role="region"][aria-label*="Captions" i], .a4cQT');
    for (const region of regions) {
      const speakers = region.querySelectorAll("img[alt], .zs7s8d, .KcIKyf");
      const last = speakers[speakers.length - 1];
      const text = cleanName(last?.getAttribute("alt") || last?.textContent || "");
      if (text) return text;
    }
    return "";
  }

  function isMeetTileSpeaking(tile) {
    if (
      tile.getAttribute("data-is-speaking") === "true" ||
      tile.getAttribute("data-speaking") === "true" ||
      tile.querySelector('[data-is-speaking="true"], [data-speaking="true"]')
    ) {
      return true;
    }

    if (tile.querySelector('[aria-label*="speaking" i]')) return true;

    const bars = tile.querySelectorAll(
      "div[style*='scaleY'], div[style*='height']"
    );
    for (const bar of bars) {
      const style = bar.getAttribute("style") || "";
      if (/scaleY\((?!0\b)[0-9.]+\)/.test(style)) {
        return true;
      }
    }
    return false;
  }

  function detectGoogleMeetSpeaker() {
    const captionName = detectMeetCaptionSpeaker();
    if (captionName) return { name: captionName, source: "caption" };

    const tiles = getMeetTiles();
    for (const tile of tiles) {
      if (isMeetTileSpeaking(tile)) {
        const name = extractTileName(tile);
        if (name) return { name, source: "active_tile" };
      }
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
