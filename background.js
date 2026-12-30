// 조판이 (Jopan-i) — MV3 service worker (minimal).
// Action icon click opens the Side Panel. No network calls anywhere.

function enableActionOpensPanel() {
  try {
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  } catch (e) {
    /* older Chrome */
  }
}

chrome.runtime.onInstalled.addListener(() => {
  enableActionOpensPanel();
  // v0.1.0 — no remote config, no telemetry. Everything stays on device.
  chrome.storage.local.get(['jpInstalledAt'], (res) => {
    if (!res || !res.jpInstalledAt) {
      chrome.storage.local.set({ jpInstalledAt: new Date().toISOString(), jpVersion: chrome.runtime.getManifest().version });
    }
  });
});

chrome.runtime.onStartup.addListener(enableActionOpensPanel);
enableActionOpensPanel();
