"use strict";
/* Osservatorio Geopolitico
 * Legge data/articoli.json (prodotto ogni ora da strumenti/raccogli_feed.py)
 * e fonti.json (elenco delle fonti e dei temi). Nessun servizio esterno. */

const DATI = "data/articoli.json";
const CONFIG = "fonti.json";
const PER_PAGINA = 40;
const AGGIORNA_OGNI = 15 * 60 * 1000;   // ricarica automatica se la pagina è aperta
const CHIAVE = "osg.";                    // prefisso per localStorage
const PREDEFINITI = { ambito: "tutte", tipo: "tutti", vista: "tutti", tema: "tutti", fonte: "", q: "" };

const $ = id => document.getElementById(id);
const ico = (nome, extra = "") => `<svg aria-hidden="true"${extra}><use href="#i-${nome}"/></svg>`;

// ── stato ────────────────────────────────────────────────────────────────
let articoli = [];
let fonti = [];          // da fonti.json (attive), con tonalità di colore
let statoFonti = {};     // nome → {ok, articoli, errore}
let temi = [];           // [{id, nome, re}]
let aggiornato = null;
let aperto = null;
let mostrati = PER_PAGINA;
let ultimaVisita = 0;

const filtri = { ...PREDEFINITI };

const memoria = {
  leggi(k, def) { try { const v = localStorage.getItem(CHIAVE + k); return v ? JSON.parse(v) : def; } catch { return def; } },
  scrivi(k, v) { try { localStorage.setItem(CHIAVE + k, JSON.stringify(v)); } catch { /* spazio esaurito o navigazione privata */ } },
};
let salvati = memoria.leggi("salvati", {});            // id → articolo
let letti = new Set(memoria.leggi("letti", []));

// ── utilità ──────────────────────────────────────────────────────────────
const ENT = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ENT[c]);
const linkSicuro = u => (/^https?:\/\//i.test(u || "") ? u : null);
const piega = s => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

function tonalita(nome) {
  let h = 0;
  for (const c of nome) h = (h * 31 + c.codePointAt(0)) >>> 0;
  return h % 360;
}
const tonoFonte = nome => fonti.find(f => f.nome === nome)?.h ?? tonalita(nome);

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

function orario(iso) {
  const t = Date.parse(iso);
  if (isNaN(t)) return "";
  if (Date.now() - t < 3600 * 1000) return tempoFa(iso);
  return new Date(t).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" });
}

const dataEstesa = iso => new Date(iso).toLocaleString("it-IT",
  { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });

function etichettaGiorno(iso) {
  const d = new Date(iso);
  if (isNaN(d)) return "Senza data";
  const oggi = new Date(); oggi.setHours(0, 0, 0, 0);
  const g = new Date(d); g.setHours(0, 0, 0, 0);
  const diff = Math.round((oggi - g) / 86400000);
  if (diff <= 0) return "Oggi";
  if (diff === 1) return "Ieri";
  const testo = d.toLocaleDateString("it-IT", diff < 7
    ? { weekday: "long", day: "numeric", month: "long" }
    : { day: "numeric", month: "long" });
  return testo.charAt(0).toUpperCase() + testo.slice(1);
}

function notifica(testo) {
  const el = $("notifica");
  el.textContent = testo;
  el.hidden = false;
  clearTimeout(notifica.t);
  notifica.t = setTimeout(() => { el.hidden = true; }, 2400);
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
  for (const k of Object.keys(filtri)) filtri[k] = p.has(k) ? p.get(k) : PREDEFINITI[k];
  $("cerca").value = filtri.q;
  if (filtri.q) mostraCerca(true, false);
}

function scriviURL() {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(filtri)) if (v && v !== PREDEFINITI[k]) p.set(k, v);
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

function imposta(chiave, valore, { scorri = true } = {}) {
  filtri[chiave] = valore;
  aperto = null;
  mostrati = PER_PAGINA;
  scriviURL();
  disegnaTutto();
  if (scorri && window.scrollY > 0) window.scrollTo({ top: 0, behavior: "instant" });
}

// filtri del pannello che non si vedono nella testata
const filtriNascosti = () => ["ambito", "tipo", "vista", "fonte"]
  .filter(k => filtri[k] !== PREDEFINITI[k] && !(k === "vista" && filtri.vista === "salvati")).length;

// ── disegno ──────────────────────────────────────────────────────────────
function segmenti(contenitore, chiave, voci) {
  const base = insieme();
  $(contenitore).innerHTML = voci.map(v => {
    const n = base.filter(a => passa(a, chiave) && (v.test ? v.test(a) : true)).length;
    return `<button type="button" class="segmento" data-chiave="${chiave}" data-valore="${esc(v.id)}" aria-pressed="${filtri[chiave] === v.id}">` +
      `${esc(v.nome)}<span class="conta num">${n}</span></button>`;
  }).join("");
}

function disegnaFiltri() {
  const base = insieme();
  // temi: chip scorrevoli nella testata
  $("barraTemi").innerHTML = [{ id: "tutti", nome: "Tutti" }].concat(temi).map(t => {
    const n = t.id === "tutti" ? null : base.filter(a => passa(a, "tema") && a._temi.includes(t.id)).length;
    if (n === 0 && filtri.tema !== t.id) return "";
    return `<button type="button" class="chip" data-chiave="tema" data-valore="${esc(t.id)}" aria-pressed="${filtri.tema === t.id}">` +
      `${esc(t.nome)}${n === null ? "" : ` <span class="conta num">${n}</span>`}</button>`;
  }).join("");

  segmenti("tabAmbito", "ambito", [
    { id: "tutte", nome: "Tutte" },
    { id: "ita", nome: "Italiane", test: a => a.ambito === "ita" },
    { id: "int", nome: "Estere", test: a => a.ambito === "int" },
  ]);
  segmenti("tabTipo", "tipo", [
    { id: "tutti", nome: "Tutto" },
    { id: "analisi", nome: "Analisi", test: a => a.tipo === "analisi" },
    { id: "notizie", nome: "Notizie", test: a => a.tipo === "notizie" },
  ]);
  segmenti("tabVista", "vista", [
    { id: "tutti", nome: "Tutti" },
    { id: "nonletti", nome: "Da leggere", test: a => !letti.has(a.id) },
    { id: "salvati", nome: "Salvati", test: a => !!salvati[a.id] },
  ]);

  const n = filtriNascosti();
  $("contaFiltri").hidden = !n;
  $("contaFiltri").textContent = n;
  $("btnFiltri").setAttribute("aria-label", n ? `Filtri, ${n} attivi` : "Filtri");
  const ns = Object.keys(salvati).length;
  $("contaSalvati").hidden = !ns;
  $("contaSalvati").textContent = ns;

  $("btnAzzera").hidden = !Object.entries(filtri).some(([k, v]) => v !== PREDEFINITI[k]);

  // barra in basso: sezione corrente
  const sezione = filtri.vista === "salvati" ? "salvati" : "home";
  document.querySelectorAll(".navbar [data-nav]").forEach(b => {
    if (b.dataset.nav === sezione) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
  });

  // porta in vista il tema scelto nella barra scorrevole
  const barra = $("barraTemi"), scelto = barra.querySelector('[aria-pressed="true"]');
  if (scelto && barra.scrollWidth > barra.clientWidth) {
    const sx = scelto.offsetLeft - barra.offsetLeft;
    if (sx < barra.scrollLeft || sx + scelto.offsetWidth > barra.scrollLeft + barra.clientWidth) barra.scrollLeft = sx - 12;
  }
}

function disegnaFonti() {
  const visibili = fonti.filter(f => filtri.ambito === "tutte" || f.ambito === filtri.ambito);
  const ok = fonti.filter(f => statoFonti[f.nome]?.ok !== false).length;
  $("contaFonti").textContent = `· ${ok} attive su ${fonti.length}`;
  $("elencoFonti").innerHTML = visibili.map(f => {
    const st = statoFonti[f.nome] || {};
    const ko = st.ok === false;
    const titolo = ko ? `Non raggiungibile all'ultimo aggiornamento: ${st.errore || "errore"}`
      : `${f.tipo === "notizie" ? "Notizie" : "Analisi"} · ${f.lingua.toUpperCase()}`;
    return `<button type="button" class="fonte${ko ? " ko" : ""}" data-fonte="${esc(f.nome)}" aria-pressed="${filtri.fonte === f.nome}" title="${esc(titolo)}" style="--h:${f.h}">` +
      `<span class="pallino" aria-hidden="true"></span>${esc(f.nome)}` +
      `${st.articoli ? ` <span class="conta num">${st.articoli}</span>` : ""}</button>`;
  }).join("");
}

function htmlArticolo(a) {
  const apri = aperto === a.id;
  const link = linkSicuro(a.link);
  const idCorpo = "corpo-" + a.id;
  const nuovo = ultimaVisita && Date.parse(a.data) > ultimaVisita && !letti.has(a.id);
  const salvato = !!salvati[a.id], letto = letti.has(a.id);
  const destra = [
    a.tipo === "analisi" ? '<span class="tag-analisi">Analisi</span>' : "",
    a.tradotto ? `<span title="Tradotto automaticamente">${ico("globo")}<span class="sr-only">tradotto</span></span>` : "",
    salvato ? `<span title="Salvato">${ico("stella", ' class="salvato-ico"')}<span class="sr-only">salvato</span></span>` : "",
    nuovo ? '<span class="nuovo" title="Nuovo dall\'ultima visita"></span><span class="sr-only">nuovo</span>' : "",
  ].join("");

  const corpo = !apri ? "" : `
      <div class="corpo" id="${idCorpo}">
        <p class="desc">${esc(a.desc || "Anteprima non disponibile.")}</p>
        ${a.titoloOriginale || a.descOriginale ? `
        <details class="originale"><summary>Testo originale</summary>
          <p lang="${esc(a.lingua)}">${esc(a.titoloOriginale || "")}${a.descOriginale ? "<br><br>" + esc(a.descOriginale) : ""}</p>
        </details>` : ""}
        <div class="azioni">
          ${link ? `<a class="btn-leggi" href="${esc(link)}" target="_blank" rel="noopener noreferrer" data-leggi="${a.id}" aria-label="Leggi l'articolo completo su ${esc(a.fonte)}">Leggi l'articolo ${ico("esterno")}</a>` : ""}
          <button type="button" class="azione" data-salva="${a.id}" aria-pressed="${salvato}" aria-label="${salvato ? "Togli dai salvati" : "Salva"}" title="${salvato ? "Togli dai salvati" : "Salva"}">${ico("stella")}</button>
          ${link ? `<button type="button" class="azione" data-condividi="${a.id}" aria-label="Condividi" title="Condividi">${ico("condividi")}</button>` : ""}
          <button type="button" class="azione" data-letto="${a.id}" aria-pressed="${letto}" aria-label="${letto ? "Segna da leggere" : "Segna come letto"}" title="${letto ? "Segna da leggere" : "Segna come letto"}">${ico("letto")}</button>
        </div>
      </div>`;
  return `
    <article class="articolo${apri ? " aperto" : ""}${letto ? " letto" : ""}" style="--h:${tonoFonte(a.fonte)}" data-id="${a.id}">
      <div class="meta">
        <span class="pallino" aria-hidden="true"></span>
        <span class="fonte-nome">${esc(a.fonte)}</span>
        ${a.data ? `<span class="sep" aria-hidden="true">·</span><time class="num" datetime="${esc(a.data)}" title="${esc(dataEstesa(a.data))}">${orario(a.data)}</time>` : ""}
        <span class="destra">${destra}</span>
      </div>
      <h2 class="titolo-h"><button type="button" class="titolo-art" data-apri="${a.id}" aria-expanded="${apri}" aria-controls="${idCorpo}">${esc(a.titolo)}</button></h2>
      ${!apri && a.desc ? `<p class="anteprima">${esc(a.desc)}</p>` : ""}
      ${corpo}
    </article>`;
}

function disegnaArticoli() {
  const lista = insieme().filter(a => passa(a));
  const parti = [lista.length + (lista.length === 1 ? " articolo" : " articoli")];
  if (filtri.vista === "salvati") parti.push("salvati");
  if (filtri.vista === "nonletti") parti.push("da leggere");
  if (filtri.ambito !== "tutte") parti.push(filtri.ambito === "ita" ? "fonti italiane" : "fonti estere");
  if (filtri.tipo !== "tutti") parti.push(filtri.tipo);
  if (filtri.tema !== "tutti") parti.push(temi.find(t => t.id === filtri.tema)?.nome || filtri.tema);
  if (filtri.fonte) parti.push(filtri.fonte);
  if (filtri.q) parti.push(`“${filtri.q}”`);
  $("contatore").textContent = parti.join(" · ");

  if (!lista.length) {
    $("elenco").innerHTML = `<p class="vuoto">${filtri.vista === "salvati" && !filtri.q
      ? "Non hai ancora salvato articoli.<br>Apri un articolo e tocca la stella."
      : "Nessun articolo corrisponde ai filtri scelti."}</p>`;
    $("btnAltri").hidden = true;
    return;
  }
  let giorno = null;
  const html = [];
  for (const a of lista.slice(0, mostrati)) {
    const g = etichettaGiorno(a.data);
    if (g !== giorno) { html.push(`<h2 class="giorno">${esc(g)}</h2>`); giorno = g; }
    html.push(htmlArticolo(a));
  }
  $("elenco").innerHTML = html.join("");
  const resto = lista.length - mostrati;
  $("btnAltri").hidden = resto <= 0;
  $("btnAltri").textContent = `Mostra altri ${Math.min(resto, PER_PAGINA)} · ne restano ${resto}`;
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
  const elenco = [...letti].slice(-4000);   // tiene solo gli ultimi 4000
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
    const scheda = document.querySelector(`.articolo[data-id="${CSS.escape(id)}"]`);
    scheda?.querySelector(".titolo-art")?.focus({ preventScroll: true });
    // se la scheda aperta finisce sotto la testata, la riporta in vista
    if (scheda && aperto) {
      const r = scheda.getBoundingClientRect(), alto = $("testata").getBoundingClientRect().bottom;
      if (r.top < alto) window.scrollBy({ top: r.top - alto - 8, behavior: "smooth" });
    }
  } else if (b.dataset.leggi) {
    segnaLetto(b.dataset.leggi);
    setTimeout(() => { ridisegnaArticolo(b.dataset.leggi); disegnaFiltri(); }, 60);
  } else if (b.dataset.salva) {
    const id = b.dataset.salva;
    if (salvati[id]) delete salvati[id];
    else { const { _temi, _cerca, ...a } = trova(id); salvati[id] = a; }
    memoria.scrivi("salvati", salvati);
    notifica(salvati[id] ? "Salvato" : "Tolto dai salvati");
    ridisegnaArticolo(id);
    disegnaFiltri();
  } else if (b.dataset.letto) {
    const id = b.dataset.letto;
    segnaLetto(id, !letti.has(id));
    notifica(letti.has(id) ? "Segnato come letto" : "Segnato da leggere");
    ridisegnaArticolo(id);
    disegnaFiltri();
  } else if (b.dataset.condividi) {
    const a = trova(b.dataset.condividi);
    const dati = { title: a.titolo, text: `${a.titolo} (${a.fonte})`, url: a.link };
    try {
      if (navigator.share) await navigator.share(dati);
      else { await navigator.clipboard.writeText(`${dati.text}\n${a.link}`); notifica("Link copiato"); }
    } catch (err) {
      if (err?.name !== "AbortError") notifica("Condivisione non riuscita");
    }
  }
});

// chip dei temi, segmenti e fonti del pannello
document.addEventListener("click", e => {
  const b = e.target.closest("[data-chiave]");
  if (b) return imposta(b.dataset.chiave, b.dataset.valore, { scorri: !b.closest("dialog") });
  const f = e.target.closest("[data-fonte]");
  if (f) imposta("fonte", filtri.fonte === f.dataset.fonte ? "" : f.dataset.fonte, { scorri: false });
});

// ── ricerca ──────────────────────────────────────────────────────────────
function mostraCerca(si, fuoco = true) {
  $("rigaCerca").hidden = !si;
  $("btnCerca").setAttribute("aria-expanded", si);
  aggiornaAltezza();
  if (si && fuoco) { mostraTestata(); $("cerca").focus(); }
  if (!si && filtri.q) { $("cerca").value = ""; imposta("q", ""); }
}
$("btnCerca").addEventListener("click", () => mostraCerca($("rigaCerca").hidden));
let attesaCerca;
$("cerca").addEventListener("input", e => {
  clearTimeout(attesaCerca);
  attesaCerca = setTimeout(() => imposta("q", e.target.value.trim()), 180);
});
$("cerca").addEventListener("keydown", e => {
  if (e.key === "Enter") e.target.blur();
  if (e.key === "Escape") mostraCerca(false);
});

function azzera() {
  Object.assign(filtri, PREDEFINITI);
  $("cerca").value = "";
  imposta("q", "", { scorri: !pannello.open });
}
$("btnAzzera").addEventListener("click", azzera);
$("btnAzzeraPannello").addEventListener("click", azzera);
$("btnAltri").addEventListener("click", () => {
  const primo = mostrati;
  mostrati += PER_PAGINA;
  disegnaArticoli();
  document.querySelectorAll(".titolo-art")[primo]?.focus({ preventScroll: true });
});
$("btnAggiorna").addEventListener("click", () => carica(true));
window.addEventListener("hashchange", () => { leggiURL(); disegnaTutto(); });

// ── pannello filtri ──────────────────────────────────────────────────────
const pannello = $("pannello");
function apriPannello(sezione) {
  $("titoloPannello").textContent = sezione === "fonti" ? "Fonti e filtri" : "Filtri";
  pannello.showModal();
  const corpo = pannello.querySelector(".pannello-corpo");
  corpo.scrollTop = sezione === "fonti" ? $("sezioneFonti").offsetTop - corpo.offsetTop : 0;
}
$("btnFiltri").addEventListener("click", () => apriPannello("filtri"));
$("btnChiudi").addEventListener("click", () => pannello.close());
$("btnMostra").addEventListener("click", () => { pannello.close(); window.scrollTo({ top: 0 }); });
pannello.addEventListener("click", e => { if (e.target === pannello) pannello.close(); });  // tocco sullo sfondo

// ── barra in basso ───────────────────────────────────────────────────────
document.querySelector(".navbar").addEventListener("click", e => {
  const b = e.target.closest("[data-nav]");
  if (!b) return;
  const n = b.dataset.nav;
  if (n === "home") {
    if (filtri.vista === "salvati") imposta("vista", "tutti");
    else { mostraTestata(); window.scrollTo({ top: 0, behavior: "smooth" }); }
  } else if (n === "salvati") imposta("vista", filtri.vista === "salvati" ? "tutti" : "salvati");
  else if (n === "cerca") mostraCerca(true);
  else if (n === "fonti") apriPannello("fonti");
});

// ── testata che si nasconde scorrendo in giù (solo telefono) ─────────────
const stretto = matchMedia("(max-width: 759px)");
let ultimaY = window.scrollY;
function aggiornaAltezza() {
  const t = $("testata");
  document.documentElement.style.setProperty("--alto-testata",
    (t.classList.contains("nascosta") ? 0 : t.offsetHeight) + "px");
}
function mostraTestata() { $("testata").classList.remove("nascosta"); aggiornaAltezza(); }
window.addEventListener("scroll", () => {
  const y = window.scrollY, t = $("testata");
  if (!stretto.matches || document.activeElement === $("cerca")) { ultimaY = y; return; }
  if (y > ultimaY + 6 && y > t.offsetHeight) { t.classList.add("nascosta"); aggiornaAltezza(); }
  else if (y < ultimaY - 6 || y < 10) mostraTestata();
  ultimaY = y;
}, { passive: true });
new ResizeObserver(aggiornaAltezza).observe($("testata"));

// ── caricamento ──────────────────────────────────────────────────────────
function applicaDati(config, dati) {
  temi = (config.temi || []).map(t => ({ id: t.id, nome: t.nome, re: regexTema(t.parole) }));
  fonti = (config.fonti || []).filter(f => f.attiva !== false).map(f => ({ ...f, h: tonalita(f.nome) }));
  statoFonti = Object.fromEntries((dati.fonti || []).map(s => [s.nome, s]));
  aggiornato = dati.aggiornato;
  articoli = (dati.articoli || []).filter(a => a.id && a.titolo).map(preparaArticolo);

  $("ultimoAgg").textContent = aggiornato ? dataEstesa(aggiornato) : "—";
  $("sottotitolo").textContent = `${fonti.length} fonti · aggiornato ${aggiornato ? tempoFa(aggiornato) : "—"}`;
  const ko = fonti.filter(f => statoFonti[f.nome]?.ok === false).map(f => f.nome);
  const vecchio = aggiornato && Date.now() - Date.parse(aggiornato) > 6 * 3600 * 1000;
  const avvisi = [];
  if (ko.length) avvisi.push(`Fonti non raggiungibili all'ultimo aggiornamento: ${ko.join(", ")}.`);
  if (vecchio) avvisi.push(`I dati risalgono a ${tempoFa(aggiornato)}: la raccolta automatica potrebbe essersi fermata.`);
  $("avviso").textContent = avvisi.join(" ");
  $("avviso").hidden = !avvisi.length;
  $("caricamento").hidden = true;
  disegnaTutto();
  aggiornaAltezza();
}

async function scarica(url) {
  const r = await fetch(url, { cache: "no-cache" });
  if (!r.ok) throw new Error(url + ": " + r.status);
  return r.json();
}

async function carica(manuale = false) {
  const btn = $("btnAggiorna"), punto = $("statoPunto");
  btn.disabled = true;
  btn.classList.add("gira");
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
      $("elenco").innerHTML = '<p class="vuoto">Impossibile caricare gli articoli.<br>Controlla la connessione e tocca Aggiorna.</p>';
    } else if (manuale) {
      notifica("Sei offline: mostro gli ultimi articoli scaricati");
    }
  } finally {
    btn.disabled = false;
    btn.classList.remove("gira");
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
  window.addEventListener("load", () => navigator.serviceWorker.register("./sw.js", { scope: "./" }).catch(e => console.warn("SW:", e)));
}

// pulsante "Installa l'app": compare solo quando il browser permette l'installazione
let richiestaInstalla = null;
const btnInstalla = document.getElementById("btnInstalla");
window.addEventListener("beforeinstallprompt", e => {
  e.preventDefault();
  richiestaInstalla = e;
  btnInstalla.hidden = false;
});
btnInstalla.addEventListener("click", async () => {
  if (!richiestaInstalla) return;
  richiestaInstalla.prompt();
  await richiestaInstalla.userChoice.catch(() => null);
  richiestaInstalla = null;
  btnInstalla.hidden = true;
});
window.addEventListener("appinstalled", () => { btnInstalla.hidden = true; richiestaInstalla = null; });
