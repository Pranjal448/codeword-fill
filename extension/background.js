'use strict';
browser.action.onClicked.addListener(() => browser.runtime.openOptionsPage());

browser.runtime.onInstalled.addListener(async ({ reason }) => {
  const saved = await browser.storage.local.get(['entries', 'trigger']);
  if (!Array.isArray(saved.entries)) {
    await browser.storage.local.set({
      entries: STARTER_NAMES.map((name) => ({ name, value: '' })),
      trigger: saved.trigger || DEFAULT_TRIGGER,
      offSites: []
    });
  }
  if (reason === 'install') browser.runtime.openOptionsPage();
});
