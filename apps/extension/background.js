chrome.runtime.onMessage.addListener((message) => {
  if (
    !message ||
    (message.type !== "MEETNOTES_SPEAKER" &&
      message.type !== "MEETNOTES_PARTICIPANTS" &&
      message.type !== "MEETNOTES_SELF" &&
      message.type !== "MEETNOTES_PING")
  ) {
    return;
  }

  chrome.tabs.query(
    { url: ["http://localhost:3000/*", "https://*.vercel.app/*"] },
    (tabs) => {
      for (const tab of tabs) {
        if (typeof tab.id === "number") {
          chrome.tabs.sendMessage(tab.id, message).catch(() => {
            // Ignore tabs without an active bridge listener.
          });
        }
      }
    }
  );
});
