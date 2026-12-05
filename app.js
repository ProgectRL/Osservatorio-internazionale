"use strict";
/* Osservatorio Geopolitico
 * Legge data/articoli.json (prodotto ogni ora da strumenti/raccogli_feed.py)
 * e fonti.json (elenco delle fonti e dei temi). Nessun servizio esterno. */

const DATI = "data/articoli.json";
const CONFIG = "fonti.json";
const PER_PAGINA = 50;
const AGGIORNA_OGNI = 15 * 60 * 1000;   // ricarica automatica se la pagina è aperta
const CHIAVE = "osg.";                    // prefisso per localStorage

const $ = id => document.getElementById(id);

// ── stato ────────────────────────────────────────────────────────────────
let articoli = [];
let fonti = [];          // da fonti.json (attive), con colore
let statoFonti = {};     // nome → {ok, articoli, errore}
let temi = [];           // [{id, nome, re}]
let aggiornato = null;
let aperto = null;
let mostrati = PER_PAGINA;
let ultimaVisita = 0;

const filtri = { ambito: "tutte", tipo: "tutti", vista: "tutti", tema: "tutti", fonte: "", q: "" };

const memoria = {
  leggi(k, def) { try { const v = localStorage.getItem(CHIAVE + k); return v ? JSON.parse(v) : def; } catch { return def; } },
  scrivi(k, v) { try { localStorage.setItem(CHIAVE + k, JSON.stringify(v)); } catch { /* spazio esaurito o privato */ } },
};
let salvati = memoria.leggi("salvati", {});            // id → articolo
let letti = new Set(memoria.leggi("letti", []));

// ── utilità ──────────────────────────────────────────────────────────────
const ENT = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ENT[c]);
const linkSicuro = u => (/^https?:\/\//i.test(u || "") ? u : null);
const piega = s => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

function coloreFonte(nome) {
  let h = 0;
  for (const c of nome) h = (h * 31 + c.codePointAt(0)) >>> 0;
  return `hsl(${h % 360} 62% 66%)`;   // luminosità alta: leggibile sullo sfondo scuro
}

function tempoFa(iso) {
  const t = Date.parse(iso);
  if (isNaN(t)) return "";
  const s = Math.max(0, Math.floor((Date.now() - t) / 1000));
  if (s < 60) return "adesso";
  if (s < 3600) return Math.floor(s / 60) + " min fa";
  if (s < 86400) { const h = Math.floor(s / 3600); return h + (h === 1 ? " ora fa" : " ore fa"); }
  if (s < 7 * 86400) { const g = Math.floor(s / 86400); return g === 1 ? "ieri" : g + " giorni fa"; }
  return new Date(t).toLocaleDateString("it-IT", { day: "numeric", month: "short" });
}

const dataEstesa = iso => new Date(iso).toLocaleString("it-IT",
  { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });

function notifica(testo) {
  const el = $("notifica");
  el.textContent = testo;
  el.hidden = false;
  clearTimeout(notifica.t);
  notifica.t = setTimeout(() => { el.hidden = true; }, 2600);
}

// Parole chiave dei temi: inizio di parola, oppure parola intera con "="
function regexTema(parole) {
  const pezzi = parole.map(p => {
    const intera = p.startsWith("=");
    const w = piega(intera ? p.slice(1) : p).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return w + (intera ? "(?![\\p{L}\\p{N}])" : "");
  });
  return new RegExp("(?<![\\p{L}\\p{N}])(?:" + pezzi.join("|") + ")", "u");
}

function preparaArticolo(a) {
  const testo = piega([a.titolo, a.titoloOriginale, a.desc, a.descOriginale, a.cat].join(" "));
  a._temi = temi.filter(t => t.re.test(testo)).map(t => t.id);
  a._cerca = testo + " " + piega(a.fonte);
  return a;
}

// ── filtri e URL ─────────────────────────────────────────────────────────
function leggiURL() {
  const p = new URLSearchParams(location.hash.slice(1));
  for (const k of Object.keys(filtri)) {
    if (p.has(k)) filtri[k] = p.get(k);
  }
  $("cerca").value = filtri.q;
}

function scriviURL() {
  const def = { ambito: "tutte", tipo: "tutti", vista: "tutti", tema: "tutti", fonte: "", q: "" };
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(filtri)) if (v && v !== def[k]) p.set(k, v);
  const h = p.toString();
  history.replaceState(null, "", h ? "#" + h : location.pathname + location.search);
}

function passa(a, salta = "") {
  if (salta !== "ambito" && filtri.ambito !== "tutte" && a.ambito !== filtri.ambito) return false;
  if (salta !== "tipo" && filtri.tipo !== "tutti" && a.tipo !== filtri.tipo) return false;
  if (salta !== "vista") {
    if (filtri.vista === "salvati" && !salvati[a.id]) return false;
    if (filtri.vista === "nonletti" && letti.has(a.id)) return false;
  }
  if (salta !== "tema" && filtri.tema !== "tutti" && !a._temi.includes(filtri.tema)) return false;
  if (salta !== "fonte" && filtri.fonte && a.fonte !== filtri.fonte) return false;
  if (filtri.q) {
    const parole = piega(filtri.q).split(/\s+/).filter(Boolean);
    if (!parole.every(w => a._cerca.includes(w))) return false;
  }
  return true;
}

function insieme() {
  // nella vista "salvati" compaiono anche gli articoli non più presenti nei feed
  if (filtri.vista !== "salvati") return articoli;
  const ids = new Set(articoli.map(a => a.id));
  const extra = Object.values(salvati).filter(a => !ids.has(a.id)).map(preparaArticolo);
  return articoli.concat(extra).sort((a, b) => (b.data || "").localeCompare(a.data || ""));
}

function imposta(chiave, valore) {
  filtri[chiave] = valore;
  aperto = null;
  mostrati = PER_PAGINA;
  scriviURL();
  disegnaTutto();
}

// ── disegno ──────────────────────────────────────────────────────────────
function bottoni(contenitore, chiave, voci, classe = "tab") {
  const base = insieme();
  $(contenitore).innerHTML = voci.map(v => {
    const n = v.conta === false ? "" : base.filter(a => passa(a, chiave) && (v.test ? v.test(a) : true)).length;
    if (v.nascondiSeVuoto && n === 0 && filtri[chiave] !== v.id) return "";
    const attivo = filtri[chiave] === v.id;
    return `<button type="button" class="${classe}" data-chiave="${chiave}" data-valore="${esc(v.id)}" aria-pressed="${attivo}">` +
      `${esc(v.nome)}${n === "" ? "" : ` <span class="conta">${n}</span>`}</button>`;
  }).join("");
}

function disegnaFiltri() {
  bottoni("tabAmbito", "ambito", [
    { id: "tutte", nome: "Tutte" },
    { id: "ita", nome: "Italiane", test: a => a.ambito === "ita" },
    { id: "int", nome: "Internazionali", test: a => a.ambito === "int" },
  ]);
  bottoni("tabTipo", "tipo", [
    { id: "tutti", nome: "Tutto" },
    { id: "analisi", nome: "Analisi", test: a => a.tipo === "analisi" },
    { id: "notizie", nome: "Notizie", test: a => a.tipo === "notizie" },
  ]);
  bottoni("tabVista", "vista", [
    { id: "tutti", nome: "Tutti", conta: false },
    { id: "nonletti", nome: "Da leggere", test: a => !letti.has(a.id) },
    { id: "salvati", nome: "Salvati", test: a => !!salvati[a.id] },
  ]);
  bottoni("barraTemi", "tema",
    [{ id: "tutti", nome: "Tutti i temi" }].concat(
      temi.map(t => ({ id: t.id, nome: t.nome, test: a => a._temi.includes(t.id), nascondiSeVuoto: true }))),
    "tema");

  const attivi = Object.entries(filtri).some(([k, v]) =>
    v && v !== { ambito: "tutte", tipo: "tutti", vista: "tutti", tema: "tutti", fonte: "", q: "" }[k]);
  $("btnAzzera").hidden = !attivi;
  // su schermi stretti la barra dei temi scorre: porta in vista il tema scelto
  const barra = $("barraTemi"), scelto = barra.querySelector('[aria-pressed="true"]');
  if (scelto && barra.scrollWidth > barra.clientWidth) {
    const sx = scelto.offsetLeft - barra.offsetLeft;
    if (sx < barra.scrollLeft || sx + scelto.offsetWidth > barra.scrollLeft + barra.clientWidth) barra.scrollLeft = sx - 16;
  }
}

function disegnaFonti() {
  const visibili = fonti.filter(f => filtri.ambito === "tutte" || f.ambito === filtri.ambito);
  const ok = fonti.filter(f => statoFonti[f.nome]?.ok !== false).length;
  $("contaFonti").textContent = `(${ok} attive su ${fonti.length}${filtri.fonte ? " · filtro: " + filtri.fonte : ""})`;
  $("elencoFonti").innerHTML = visibili.map(f => {
    const st = statoFonti[f.nome] || {};
    const ko = st.ok === false;
    const titolo = ko ? `Non raggiungibile all'ultimo aggiornamento: ${st.errore || "errore"}`
      : `${f.tipo === "notizie" ? "Notizie" : "Analisi"} · ${f.lingua.toUpperCase()} · mostra solo questa fonte`;
    return `<button type="button" class="fonte${ko ? " ko" : ""}" data-fonte="${esc(f.nome)}" aria-pressed="${filtri.fonte === f.nome}" title="${esc(titolo)}" style="color:${f.colore}">` +
      `<span class="pallino" style="background:${f.colore}" aria-hidden="true"></span>${esc(f.nome)}` +
      `${st.articoli ? ` <span class="conta">${st.articoli}</span>` : ""}</button>`;
  }).join("");
}

function etichette(a) {
  const e = [];
  if (a.lingua === "it") e.push('<span class="etichetta ita mono" title="Fonte italiana">ITA</span>');
  else if (a.tradotto) e.push(`<span class="etichetta trad mono" title="Titolo tradotto automaticamente dall'originale">TRAD</span>`);
  else e.push(`<span class="etichetta en mono" title="Testo in lingua originale">${esc(a.lingua.toUpperCase())}</span>`);
  if (a.tipo === "notizie") e.push('<span class="etichetta notizie mono">notizia</span>');
  if (ultimaVisita && Date.parse(a.data) > ultimaVisita && !letti.has(a.id)) e.push('<span class="etichetta nuovo mono" title="Pubblicato dopo la tua ultima visita">NUOVO</span>');
  return e.join("");
}

function htmlArticolo(a) {
  const apri = aperto === a.id;
  const link = linkSicuro(a.link);
  const colore = fonti.find(f => f.nome === a.fonte)?.colore || coloreFonte(a.fonte);
  const idCorpo = "corpo-" + a.id;
  const corpo = !apri ? "" : `
      <div class="corpo" id="${idCorpo}">
        ${a.titoloOriginale ? `<p class="originale" lang="${esc(a.lingua)}">Titolo originale: ${esc(a.titoloOriginale)}</p>` : ""}
        <p class="desc">${esc(a.desc || "Anteprima non disponibile.")}</p>
        ${a.descOriginale ? `<details class="originale"><summary>Anteprima originale</summary><p lang="${esc(a.lingua)}">${esc(a.descOriginale)}</p></details>` : ""}
        <div class="azioni">
          ${link ? `<a class="azione principale" href="${esc(link)}" target="_blank" rel="noopener noreferrer" data-leggi="${a.id}">Leggi su ${esc(a.fonte)} <span aria-hidden="true">↗</span></a>` : ""}
          <button type="button" class="azione" data-salva="${a.id}" aria-pressed="${!!salvati[a.id]}">${salvati[a.id] ? "★ Salvato" : "☆ Salva"}</button>
          ${link ? `<button type="button" class="azione" data-condividi="${a.id}">Condividi</button>` : ""}
          <button type="button" class="azione" data-letto="${a.id}">${letti.has(a.id) ? "Segna da leggere" : "Segna come letto"}</button>
        </div>
      </div>`;
  return `
    <article class="articolo${apri ? " aperto" : ""}${letti.has(a.id) ? " letto" : ""}" style="--colore:${colore}" data-id="${a.id}">
      <div class="meta mono">
        <span class="fonte-nome">${esc(a.fonte)}</span>
        ${etichette(a)}
        ${a.data ? `<time datetime="${esc(a.data)}" title="${esc(dataEstesa(a.data))}">${tempoFa(a.data)}</time>` : ""}
      </div>
      <h2 class="titolo-h"><button type="button" class="titolo-art" data-apri="${a.id}" aria-expanded="${apri}" aria-controls="${idCorpo}">${esc(a.titolo)}</button></h2>
      ${corpo}
    </article>`;
}

function disegnaArticoli() {
  const lista = insieme().filter(a => passa(a));
  const parti = [lista.length + (lista.length === 1 ? " articolo" : " articoli")];
  if (filtri.ambito !== "tutte") parti.push(filtri.ambito === "ita" ? "fonti italiane" : "fonti internazionali");
  if (filtri.tipo !== "tutti") parti.push(filtri.tipo);
  if (filtri.vista === "salvati") parti.push("salvati");
  if (filtri.vista === "nonletti") parti.push("da leggere");
  if (filtri.tema !== "tutti") parti.push(temi.find(t => t.id === filtri.tema)?.nome || filtri.tema);
  if (filtri.fonte) parti.push(filtri.fonte);
  if (filtri.q) parti.push(`“${filtri.q}”`);
  $("contatore").textContent = parti.join(" · ");

  if (!lista.length) {
    $("elenco").innerHTML = `<p class="vuoto">${filtri.vista === "salvati"
      ? "Non hai ancora salvato articoli. Apri un articolo e premi ☆ Salva."
      : "Nessun articolo corrisponde ai filtri scelti."}</p>`;
    $("btnAltri").hidden = true;
    return;
  }
  $("elenco").innerHTML = lista.slice(0, mostrati).map(htmlArticolo).join("");
  const resto = lista.length - mostrati;
  $("btnAltri").hidden = resto <= 0;
  $("btnAltri").textContent = `Mostra altri ${Math.min(resto, PER_PAGINA)} (ne restano ${resto})`;
}

function disegnaTutto() {
  disegnaFiltri();
  disegnaFonti();
  disegnaArticoli();
}

// ── azioni sugli articoli ────────────────────────────────────────────────
const trova = id => articoli.find(a => a.id === id) || salvati[id];

function segnaLetto(id, letto = true) {
  if (letto) letti.add(id); else letti.delete(id);
  // tiene solo gli ultimi 4000 identificativi
  const elenco = [...letti].slice(-4000);
  letti = new Set(elenco);
  memoria.scrivi("letti", elenco);
}

function ridisegnaArticolo(id) {
  const vecchio = document.querySelector(`.articolo[data-id="${CSS.escape(id)}"]`);
  const a = trova(id);
  if (!vecchio || !a) return disegnaArticoli();
  const tmp = document.createElement("div");
  tmp.innerHTML = htmlArticolo(a);
  vecchio.replaceWith(tmp.firstElementChild);
}

$("elenco").addEventListener("click", async e => {
  const b = e.target.closest("[data-apri],[data-salva],[data-condividi],[data-letto],[data-leggi]");
  if (!b) return;
  if (b.dataset.apri) {
    const id = b.dataset.apri;
    const precedente = aperto;
    aperto = aperto === id ? null : id;
    if (precedente && precedente !== id) ridisegnaArticolo(precedente);
    ridisegnaArticolo(id);
    document.querySelector(`[data-apri="${CSS.escape(id)}"]`)?.focus();
  } else if (b.dataset.leggi) {
    segnaLetto(b.dataset.leggi);
    setTimeout(() => { ridisegnaArticolo(b.dataset.leggi); disegnaFiltri(); }, 50);
  } else if (b.dataset.salva) {
    const id = b.dataset.salva;
    if (salvati[id]) delete salvati[id];
    else { const { _temi, _cerca, ...a } = trova(id); salvati[id] = a; }
    memoria.scrivi("salvati", salvati);
    notifica(salvati[id] ? "Articolo salvato" : "Articolo tolto dai salvati");
    ridisegnaArticolo(id);
    disegnaFiltri();
  } else if (b.dataset.letto) {
    const id = b.dataset.letto;
    segnaLetto(id, !letti.has(id));
    ridisegnaArticolo(id);
    disegnaFiltri();
  } else if (b.dataset.condividi) {
    const a = trova(b.dataset.condividi);
    const dati = { title: a.titolo, text: `${a.titolo} (${a.fonte})`, url: a.link };
    try {
      if (navigator.share) await navigator.share(dati);
      else { await navigator.clipboard.writeText(`${dati.text}\n${a.link}`); notifica("Link copiato negli appunti"); }
    } catch (err) {
      if (err?.name !== "AbortError") notifica("Condivisione non riuscita");
    }
  }
});

document.addEventListener("click", e => {
  const b = e.target.closest("[data-chiave]");
  if (b) return imposta(b.dataset.chiave, b.dataset.valore);
  const f = e.target.closest("[data-fonte]");
  if (f) imposta("fonte", filtri.fonte === f.dataset.fonte ? "" : f.dataset.fonte);
});

let attesaCerca;
$("cerca").addEventListener("input", e => {
  clearTimeout(attesaCerca);
  attesaCerca = setTimeout(() => imposta("q", e.target.value.trim()), 180);
});
$("btnAzzera").addEventListener("click", () => {
  Object.assign(filtri, { ambito: "tutte", tipo: "tutti", vista: "tutti", tema: "tutti", fonte: "", q: "" });
  $("cerca").value = "";
  imposta("q", "");
});
$("btnAltri").addEventListener("click", () => {
  const primoNuovo = mostrati;
  mostrati += PER_PAGINA;
  disegnaArticoli();
  document.querySelectorAll(".titolo-art")[primoNuovo]?.focus();
});
$("btnAggiorna").addEventListener("click", () => carica(true));
window.addEventListener("hashchange", () => { leggiURL(); disegnaTutto(); });

// ── caricamento ──────────────────────────────────────────────────────────
function applicaDati(config, dati) {
  temi = (config.temi || []).map(t => ({ id: t.id, nome: t.nome, re: regexTema(t.parole) }));
  fonti = (config.fonti || []).filter(f => f.attiva !== false)
    .map(f => ({ ...f, colore: f.colore || coloreFonte(f.nome) }));
  statoFonti = Object.fromEntries((dati.fonti || []).map(s => [s.nome, s]));
  aggiornato = dati.aggiornato;
  articoli = (dati.articoli || []).filter(a => a.id && a.titolo).map(preparaArticolo);

  $("ultimoAgg").textContent = aggiornato ? dataEstesa(aggiornato) : "—";
  $("sottotitolo").textContent = `${fonti.length} fonti · aggiornato ${aggiornato ? tempoFa(aggiornato) : "—"} · titoli tradotti in italiano`;
  const ko = fonti.filter(f => statoFonti[f.nome]?.ok === false).map(f => f.nome);
  const vecchio = aggiornato && Date.now() - Date.parse(aggiornato) > 6 * 3600 * 1000;
  const avvisi = [];
  if (ko.length) avvisi.push(`Fonti non raggiungibili all'ultimo aggiornamento: ${ko.join(", ")}.`);
  if (vecchio) avvisi.push(`I dati risalgono a ${tempoFa(aggiornato)}: la raccolta automatica potrebbe essersi fermata.`);
  $("avviso").textContent = avvisi.join(" ");
  $("avviso").hidden = !avvisi.length;
  $("caricamento").hidden = true;
  disegnaTutto();
}

async function scarica(url) {
  const r = await fetch(url, { cache: "no-cache" });
  if (!r.ok) throw new Error(url + ": " + r.status);
  return r.json();
}

async function carica(manuale = false) {
  const btn = $("btnAggiorna"), punto = $("statoPunto");
  btn.disabled = true;
  punto.className = "stato-punto caricamento";
  try {
    const [config, dati] = await Promise.all([scarica(CONFIG), scarica(DATI)]);
    const prima = aggiornato;
    applicaDati(config, dati);
    memoria.scrivi("cache", { config, dati });
    punto.className = "stato-punto";
    if (manuale) notifica(prima === dati.aggiornato ? "Nessun articolo nuovo" : "Articoli aggiornati");
  } catch (err) {
    console.warn(err);
    punto.className = "stato-punto errore";
    if (!articoli.length) {
      $("caricamento").hidden = true;
      $("elenco").innerHTML = '<p class="vuoto">Impossibile caricare gli articoli. Controlla la connessione e premi Aggiorna.</p>';
    } else if (manuale) {
      notifica("Sei offline: mostro gli ultimi articoli scaricati");
    }
  } finally {
    btn.disabled = false;
  }
}

// ── avvio ────────────────────────────────────────────────────────────────
ultimaVisita = memoria.leggi("ultimaVisita", 0);
window.addEventListener("pagehide", () => memoria.scrivi("ultimaVisita", Date.now()));
leggiURL();

// mostra subito gli ultimi articoli già scaricati, poi aggiorna
const cache = memoria.leggi("cache", null);
if (cache?.config && cache?.dati) {
  try { applicaDati(cache.config, cache.dati); } catch (e) { console.warn(e); }
}
carica();

setInterval(() => { if (document.visibilityState === "visible") carica(); }, AGGIORNA_OGNI);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && aggiornato && Date.now() - Date.parse(aggiornato) > 70 * 60 * 1000) carica();
});

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => navigator.serviceWorker.register("./sw.js").catch(e => console.warn("SW:", e)));
}
