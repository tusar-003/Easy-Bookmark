chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === 'install' || details.reason === 'update') {
    console.log(`Easy Bookmarks ${details.reason}`);
  }
});
