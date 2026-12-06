/* Service worker dell'Osservatorio Geopolitico.
 * - Pagina, script, stile e dati: prima la rete (così gli aggiornamenti si
 *   vedono subito), la copia in cache solo se si è offline.
 * - Caratteri e icone: prima la cache (non cambiano).
 * Cambiare VERSIONE quando si aggiungono o rinominano file statici. */
const VERSIONE = "osg-v4";
const GUSCIO = [
  "./", "./index.html", "./app.js", "./stile.css", "./manifest.json", "./fonti.json",
  "./icon-192.png", "./icon-512.png", "./icon-maskable-192.png", "./apple-touch-icon.png",
  "./font/dmsans-latin.woff2", "./font/dmserif-latin.woff2", "./font/jbmono-latin.woff2",
];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(VERSIONE).then(c => c.addAll(GUSCIO)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", e => {
  e.waitUntil(
    caches.keys()
      .then(k => Promise.all(k.filter(n => n !== VERSIONE).map(n => caches.delete(n))))
      .then(() => self.clients.claim())
  );
});

const statico = url => /\.(woff2|png|ico|svg)$/.test(url.pathname);

self.addEventListener("fetch", e => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin) return;

  if (statico(url)) {
    e.respondWith(caches.match(req).then(c => c || fetch(req).then(r => salva(req, r))));
    return;
  }

  e.respondWith(
    fetch(req)
      .then(r => salva(req, r))
      .catch(async () => (await caches.match(req, { ignoreSearch: true }))
        || (req.mode === "navigate" ? caches.match("./index.html") : Response.error()))
  );
});

function salva(req, risposta) {
  if (risposta.ok) {
    const copia = risposta.clone();
    caches.open(VERSIONE).then(c => c.put(req, copia));
  }
  return risposta;
}
