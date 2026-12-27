/* Hears the extension's beats and passes them on to awake.js, which keeps the hidden relay tab working.
 * A file of its own, because Chrome loads the same file only once per page, even for two worlds.
 */
(() => {
  if (window.__MARGINMD_BEAT__) return;
  window.__MARGINMD_BEAT__ = true;

  let heard = false;
  chrome.runtime.onConnect.addListener((port) => {
    if (port.name !== 'marginmd-awake') return;
    port.onMessage.addListener(() => {
      document.dispatchEvent(new Event('marginmd-beat'));
      if (heard) return;
      heard = true;
      port.postMessage('heard');
      // Chrome does not freeze a page that holds a lock.
      void navigator.locks?.request(`marginmd-awake-${Math.random()}`, () => new Promise(() => {})).catch(() => {});
    });
  });
})();
