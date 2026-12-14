export function openTab(url: string) {
  void chrome.tabs.create({ url })
}
