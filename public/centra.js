(() => {
 const endpoint = new URL("/collect", document.currentScript.dataset.api);
 window.centra = event => navigator.sendBeacon(endpoint, event);
 if (navigator.doNotTrack !== "1") window.centra("pageview");
})();
