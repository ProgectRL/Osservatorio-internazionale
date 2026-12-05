#!/usr/bin/env python3
"""Raccoglie i feed RSS elencati in fonti.json, traduce in italiano gli
articoli in altre lingue e scrive data/articoli.json, che il sito legge.

Lanciato ogni ora da GitHub Actions (.github/workflows/aggiorna-feed.yml).
Si può lanciare anche a mano:

    pip install -r strumenti/requirements.txt
    python strumenti/raccogli_feed.py            # con traduzione
    python strumenti/raccogli_feed.py --no-trad  # senza traduzione (prove)
"""
from __future__ import annotations

import argparse
import calendar
import hashlib
import html
import json
import os
import re
import socket
import sys
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path

import feedparser

RADICE = Path(__file__).resolve().parent.parent
FONTI = RADICE / "fonti.json"
USCITA = RADICE / "data" / "articoli.json"

UA = ("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) "
      "Chrome/131.0 Safari/537.36 OsservatorioGeopolitico/2.0 "
      "(+https://progectrl.github.io/Osservatorio-internazionale/)")
TIMEOUT = 25
GIORNI_STORICO = 10        # articoli più vecchi vengono scartati
MAX_PER_FONTE = 25         # articoli tenuti per ciascuna fonte
MAX_ARTICOLI = 1200        # tetto complessivo del file
LUNGHEZZA_DESC = 420

socket.setdefaulttimeout(TIMEOUT)


# ── utilità ──────────────────────────────────────────────────────────────

TAG = re.compile(r"<[^>]+>")
SPAZI = re.compile(r"\s+")


def testo_pulito(s: str | None) -> str:
    """Toglie l'HTML e gli spazi superflui, decodifica le entità."""
    if not s:
        return ""
    s = TAG.sub(" ", s)
    s = html.unescape(html.unescape(s))
    return SPAZI.sub(" ", s).strip()


def taglia(s: str, n: int) -> str:
    if len(s) <= n:
        return s
    taglio = s[:n].rsplit(" ", 1)[0]
    return taglio.rstrip(",;:.–- ") + "…"


def link_sicuro(u: str | None) -> str | None:
    u = (u or "").strip()
    return u if re.match(r"^https?://", u, re.I) else None


def data_iso(voce) -> str | None:
    for campo in ("published_parsed", "updated_parsed", "created_parsed"):
        t = voce.get(campo)
        if t:
            try:
                dt = datetime.fromtimestamp(calendar.timegm(t), tz=timezone.utc)
            except (OverflowError, ValueError):
                continue
            # date nel futuro (fusi sbagliati) riportate ad adesso
            adesso = datetime.now(timezone.utc)
            if dt > adesso + timedelta(hours=1):
                dt = adesso
            return dt.strftime("%Y-%m-%dT%H:%M:%SZ")
    return None


def id_articolo(link: str) -> str:
    return hashlib.sha1(link.encode("utf-8")).hexdigest()[:12]


# ── scaricamento ─────────────────────────────────────────────────────────

def scarica(fonte: dict) -> dict:
    """Prova gli indirizzi della fonte in ordine; restituisce l'esito."""
    urls = fonte["url"] if isinstance(fonte["url"], list) else [fonte["url"]]
    ultimo_errore = "nessun articolo"
    for url in urls:
        try:
            req = urllib.request.Request(url, headers={
                "User-Agent": UA,
                "Accept": "application/rss+xml, application/atom+xml, application/xml;q=0.9, */*;q=0.8",
            })
            with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
                corpo = r.read()
            feed = feedparser.parse(corpo)
            if feed.entries:
                return {"fonte": fonte, "voci": feed.entries, "errore": None}
            ultimo_errore = "feed vuoto o non valido"
        except Exception as e:  # noqa: BLE001 - qualsiasi errore di rete va registrato
            ultimo_errore = f"{type(e).__name__}: {str(e)[:120]}"
    return {"fonte": fonte, "voci": [], "errore": ultimo_errore}


def normalizza(fonte: dict, voci) -> list[dict]:
    articoli, visti = [], set()
    for v in voci:
        link = link_sicuro(v.get("link"))
        titolo = testo_pulito(v.get("title"))
        if not link or not titolo or link in visti:
            continue
        visti.add(link)
        desc = v.get("summary") or ""
        if not desc and v.get("content"):
            desc = v["content"][0].get("value", "")
        categorie = [testo_pulito(t.get("term")) for t in v.get("tags", []) if t.get("term")]
        articoli.append({
            "id": id_articolo(link),
            "titolo": titolo,
            "desc": taglia(testo_pulito(desc), LUNGHEZZA_DESC),
            "link": link,
            "data": data_iso(v),
            "fonte": fonte["nome"],
            "lingua": fonte["lingua"],
            "ambito": fonte["ambito"],
            "tipo": fonte.get("tipo", "analisi"),
            "cat": " ".join(categorie)[:200],
        })
        if len(articoli) >= MAX_PER_FONTE:
            break
    return articoli


# ── traduzione ───────────────────────────────────────────────────────────
#
# Si usa l'endpoint pubblico di Google Translate, inviando molti testi in una
# sola richiesta (uno per riga). Se non risponde, si ripiega su MyMemory: con
# il segreto MYMEMORY_EMAIL impostato nel repository il limite giornaliero sale
# da 5.000 a 50.000 caratteri, senza che l'indirizzo compaia nel codice.

GOOGLE = "https://translate.googleapis.com/translate_a/single?client=gtx&dt=t&sl={src}&tl=it"
MYMEMORY = "https://api.mymemory.translated.net/get"
LOTTO_CARATTERI = 3500


class Traduttore:
    def __init__(self, attiva: bool):
        self.attiva = attiva
        self.fatte = 0
        self.errori = 0
        self.email = os.environ.get("MYMEMORY_EMAIL", "").strip()

    def _google(self, testi: list[str], lingua: str) -> list[str] | None:
        dati = urllib.parse.urlencode({"q": "\n".join(testi)}).encode()
        req = urllib.request.Request(GOOGLE.format(src=lingua), data=dati, headers={"User-Agent": UA})
        with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
            risposta = json.load(r)
        righe = "".join(pezzo[0] for pezzo in risposta[0] if pezzo and pezzo[0]).split("\n")
        righe = [r.strip() for r in righe]
        return righe if len(righe) == len(testi) else None

    def _mymemory(self, testo: str, lingua: str) -> str | None:
        parametri = {"q": testo[:500], "langpair": f"{lingua}|it"}
        if self.email:
            parametri["de"] = self.email
        url = MYMEMORY + "?" + urllib.parse.urlencode(parametri)
        with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": UA}), timeout=TIMEOUT) as r:
            d = json.load(r)
        if d.get("responseStatus") == 200 and not d.get("quotaFinished"):
            return (d.get("responseData") or {}).get("translatedText")
        return None

    def traduci_molti(self, testi: list[str], lingua: str) -> list[str | None]:
        """Traduce una lista di testi; None dove la traduzione non è riuscita."""
        if not self.attiva or not testi:
            return [None] * len(testi)
        risultati: list[str | None] = [None] * len(testi)
        # lotti di testi che stanno in una richiesta
        lotti, corrente, lung = [], [], 0
        for i, t in enumerate(testi):
            if corrente and lung + len(t) > LOTTO_CARATTERI:
                lotti.append(corrente)
                corrente, lung = [], 0
            corrente.append(i)
            lung += len(t) + 1
        if corrente:
            lotti.append(corrente)

        for lotto in lotti:
            if self.errori > 10:
                break
            tradotti = None
            try:
                tradotti = self._google([testi[i] for i in lotto], lingua)
                time.sleep(0.4)
            except Exception as e:  # noqa: BLE001
                self.errori += 1
                print(f"  Google Translate non risponde: {type(e).__name__}: {str(e)[:80]}", file=sys.stderr)
            if tradotti is None:
                tradotti = []
                for i in lotto:
                    try:
                        tradotti.append(self._mymemory(testi[i], lingua))
                        time.sleep(0.3)
                    except Exception as e:  # noqa: BLE001
                        self.errori += 1
                        tradotti.append(None)
                        print(f"  MyMemory non risponde: {type(e).__name__}", file=sys.stderr)
                        if self.errori > 10:
                            break
            for i, t in zip(lotto, tradotti):
                if t and t.strip() and t.strip() != testi[i].strip():
                    risultati[i] = html.unescape(t.strip())
                    self.fatte += 1
        return risultati


def applica_traduzioni(articoli: list[dict], precedenti: dict, trad: Traduttore) -> None:
    """Riusa le traduzioni già fatte; traduce il resto, prima i titoli e poi le anteprime."""
    titoli, anteprime = [], []
    for a in articoli:
        if a["lingua"] == "it":
            continue
        vecchio = precedenti.get(a["id"]) or {}
        if vecchio.get("titoloOriginale") == a["titolo"]:
            a["titoloOriginale"], a["titolo"], a["tradotto"] = vecchio["titoloOriginale"], vecchio["titolo"], True
        else:
            titoli.append(a)
        if a["desc"] and vecchio.get("descOriginale") == a["desc"] and vecchio.get("desc"):
            a["descOriginale"], a["desc"] = vecchio["descOriginale"], vecchio["desc"]
        elif a["desc"]:
            anteprime.append(a)

    for lingua in sorted({a["lingua"] for a in titoli + anteprime}):
        gruppo = [a for a in titoli if a["lingua"] == lingua]
        for a, t in zip(gruppo, trad.traduci_molti([a["titolo"] for a in gruppo], lingua)):
            if t:
                a["titoloOriginale"], a["titolo"], a["tradotto"] = a["titolo"], t, True
        gruppo = [a for a in anteprime if a["lingua"] == lingua]
        for a, t in zip(gruppo, trad.traduci_molti([a["desc"] for a in gruppo], lingua)):
            if t:
                a["descOriginale"], a["desc"] = a["desc"], t


# ── programma ────────────────────────────────────────────────────────────

def main() -> int:
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    p.add_argument("--no-trad", action="store_true", help="non tradurre")
    args = p.parse_args()

    config = json.loads(FONTI.read_text(encoding="utf-8"))
    fonti = [f for f in config["fonti"] if f.get("attiva", True)]

    precedenti: dict[str, dict] = {}
    if USCITA.exists():
        try:
            for a in json.loads(USCITA.read_text(encoding="utf-8")).get("articoli", []):
                precedenti[a["id"]] = a
        except (json.JSONDecodeError, KeyError):
            pass

    adesso = datetime.now(timezone.utc)
    with ThreadPoolExecutor(max_workers=12) as pool:
        esiti = list(pool.map(scarica, fonti))

    nuovi: list[dict] = []
    stato = []
    for e in esiti:
        f = e["fonte"]
        arts = normalizza(f, e["voci"])
        nuovi += arts
        stato.append({"nome": f["nome"], "ok": bool(arts), "articoli": len(arts),
                      **({"errore": e["errore"]} if e["errore"] else {})})
        segno = "ok " if arts else "KO "
        print(f"{segno} {f['nome']:<24} {len(arts):>3}  {e['errore'] or ''}")

    trad = Traduttore(not args.no_trad)
    applica_traduzioni(nuovi, precedenti, trad)
    if trad.attiva:
        print(f"testi tradotti: {trad.fatte}, errori di traduzione: {trad.errori}")

    # unisce con lo storico: gli articoli spariti dal feed restano per qualche giorno
    per_id = {a["id"]: a for a in nuovi}
    nomi_attivi = {f["nome"] for f in fonti}
    limite = (adesso - timedelta(days=GIORNI_STORICO)).strftime("%Y-%m-%dT%H:%M:%SZ")
    for id_, a in precedenti.items():
        if id_ not in per_id and a.get("fonte") in nomi_attivi and (a.get("data") or "") >= limite:
            per_id[id_] = a

    # articoli senza data: si usa la prima volta che li abbiamo visti
    for a in per_id.values():
        if not a.get("data"):
            vecchio = precedenti.get(a["id"])
            a["data"] = (vecchio or {}).get("data") or adesso.strftime("%Y-%m-%dT%H:%M:%SZ")

    articoli = sorted(per_id.values(), key=lambda a: a["data"], reverse=True)
    articoli = [a for a in articoli if a["data"] >= limite][:MAX_ARTICOLI]

    USCITA.parent.mkdir(parents=True, exist_ok=True)
    uscita = {
        "aggiornato": adesso.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "fonti": stato,
        "articoli": articoli,
    }
    USCITA.write_text(json.dumps(uscita, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    ok = sum(s["ok"] for s in stato)
    print(f"\n{len(articoli)} articoli, {ok}/{len(stato)} fonti raggiungibili → {USCITA.relative_to(RADICE)}")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
