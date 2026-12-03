"use strict";

// 새 배포에서 이 값을 올리면 새 파일을 별도 캐시에 준비합니다.
const version = "2.0.0";
const scope = new URL(self.registration.scope);
const cachePrefix = "kotoba:" + scope.pathname + ":";
const cacheName = cachePrefix + version;
const entry = new URL("index.html", scope).href;
const assets = [
  "index.html", "style.css", "jlpt-words.js", "app.js", "data-tools.js", "pwa.js",
  "vendor/xlsx.full.min.js", "manifest.webmanifest", "JLPT-DATA.md",
  "icons/kotoba-180.png", "icons/kotoba-192.png", "icons/kotoba-512.png",
].map((path) => new URL(path, scope).href);

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(cacheName).then((cache) =>
    cache.addAll(assets.map((url) => new Request(url, { cache: "reload" })))));
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((name) => name.startsWith(cachePrefix) && name !== cacheName)
      .map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener("message", (event) => {
  if (event.data === "KOTOBA_APPLY_UPDATE") event.waitUntil(self.skipWaiting());
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== scope.origin) return;
  url.search = "";
  const target = request.mode === "navigate" && (url.href === scope.href || url.href === entry)
    ? entry : url.href;
  if (!assets.includes(target)) return;
  event.respondWith(caches.open(cacheName).then(async (cache) =>
    (await cache.match(target)) ?? fetch(request)));
});
