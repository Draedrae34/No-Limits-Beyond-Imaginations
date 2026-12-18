/* NLBL first-party visitor tracking.
   Anonymous only: a random session id, page path, optional product
   id/title/price, and referrer host. No name, email, or IP is sent.
   Never breaks the storefront — every failure is swallowed. */
(function () {
  "use strict";
  try {
    var path = window.location.pathname || "/";
    // Never count Aundrae's own command center / workshop.
    if (/^\/(schematics|workshop)/.test(path)) return;

    function storageGet() {
      try { return window.localStorage.getItem("nlbl-sid"); } catch (e) { return null; }
    }
    function storageSet(v) {
      try { window.localStorage.setItem("nlbl-sid", v); return; } catch (e) {}
      try { window.sessionStorage.setItem("nlbl-sid", v); } catch (e) {}
    }
    var sid = storageGet();
    if (!sid) {
      try { sid = window.sessionStorage.getItem("nlbl-sid"); } catch (e) {}
    }
    if (!sid || sid.length < 8) {
      sid = (window.crypto && crypto.randomUUID)
        ? crypto.randomUUID()
        : "s-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 14);
      storageSet(sid);
    }

    function referrerHost() {
      try {
        if (!document.referrer) return null;
        var h = new URL(document.referrer).hostname;
        return h && h !== window.location.hostname ? h : null;
      } catch (e) { return null; }
    }

    function track(event, data) {
      try {
        data = data || {};
        var payload = {
          event: String(event || ""),
          session_id: sid,
          path: window.location.pathname || "/",
          product_id: data.product_id != null ? String(data.product_id) : null,
          product_title: data.product_title != null ? String(data.product_title) : null,
          price: data.price != null && isFinite(Number(data.price)) ? Number(data.price) : null,
          referrer_host: referrerHost()
        };
        var body = JSON.stringify(payload);
        var url = "/api/shop?action=track";
        // text/plain keeps sendBeacon a simple request (no preflight);
        // the server parses the JSON string body itself.
        if (navigator.sendBeacon) {
          var ok = navigator.sendBeacon(url, new Blob([body], { type: "text/plain" }));
          if (ok) return;
        }
        fetch(url, {
          method: "POST",
          headers: { "Content-Type": "text/plain" },
          body: body,
          keepalive: true,
          credentials: "omit"
        }).catch(function () {});
      } catch (e) { /* tracking must never break the shop */ }
    }

    window.NLBLTrack = track;
    window.nlblTrack = track;

    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", function () { track("page_view"); });
    } else {
      track("page_view");
    }
  } catch (e) { /* no-op */ }
})();
