const APP = 'https://cookbreh.github.io/singalong-app/app/';

async function sing(page = '') {
  const id = page.match(/(?:youtu\.be\/|[?&]v=|\/(?:shorts|embed|live)\/)([\w-]{11})(?![\w-])/)?.[1];
  const song = id ? '#song=' + id : '';
  const [tab] = await chrome.tabs.query({ url: APP + '*' });
  if (!tab) return chrome.tabs.create({ url: APP + song });
  chrome.windows.update(tab.windowId, { focused: true });
  const url = tab.url.replace(/#.*|$/, song); // only the part after # changes, so the page isn't loaded again and a recording goes on
  chrome.tabs.update(tab.id, song && url !== tab.url ? { active: true, url } : { active: true });
}

chrome.runtime.onMessage.addListener((page) => void sing(page));
// The icon of the extension works on every video, also where the button is missing
chrome.action.onClicked.addListener((tab) => sing(tab.url));
