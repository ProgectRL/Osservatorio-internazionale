import feedparser, sys, urllib.parse, urllib.request, socket, time
socket.setdefaulttimeout(20)
UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 OsservatorioGeopolitico/2.0"
C = """Affari Int.|https://www.affarinternazionali.it/feed/ https://www.affarinternazionali.it/rss https://www.affarinternazionali.it/feed/?post_type=post https://www.affarinternazionali.it/category/analisi/feed/
Atlante Guerre|https://www.atlanteguerre.it/feed/atom/ https://www.atlanteguerre.it/?feed=rss2 https://www.atlanteguerre.it/category/news/feed/
CSIS|https://www.csis.org/analysis/rss https://www.csis.org/rss/analysis https://www.csis.org/analysis.xml https://www.csis.org/feeds/analysis
Brookings|https://www.brookings.edu/feeds/rss/ https://www.brookings.edu/rss https://www.brookings.edu/articles/feed/
Carnegie|https://carnegieendowment.org/rss/solr/?fa=all https://carnegieendowment.org/rss/solr/?lang=en&fa=all https://carnegieendowment.org/feeds/research https://carnegieendowment.org/russia-eurasia/politika/rss
Kyiv Independent|https://kyivindependent.com/news-archive/rss/ https://kyivindependent.com/feed/ https://kyivindependent.com/rss
Middle East Eye|https://www.middleeasteye.net/rss.xml https://www.middleeasteye.net/rss/all
ISS Africa|https://issafrica.org/iss-today/rss https://issafrica.org/rss/iss-today https://issafrica.org/rss.xml
RUSI|https://www.rusi.org/rss/latest https://www.rusi.org/explore-our-research/rss.xml
Balcani Caucaso|https://www.balcanicaucaso.org/feed/ https://www.balcanicaucaso.org/rss/aree https://www.balcanicaucaso.org/rss/ita
CeSI|https://www.cesi-italia.org/it/feed https://www.cesi-italia.org/en/feed
Le Grand Continent IT|https://legrandcontinent.eu/it/feed/
Le Grand Continent FR|https://legrandcontinent.eu/fr/feed/
Domani Esteri|https://www.editorialedomani.it/rss/politica/mondo https://www.editorialedomani.it/rss
Rai News Mondo|https://www.rainews.it/rss/esteri https://www.rainews.it/rss/mondo
Avvenire Mondo|https://www.avvenire.it/rss/mondo
Osservatorio Diritti|https://www.osservatoriodiritti.it/feed/
Euronews|https://www.euronews.com/rss?level=theme&name=news https://it.euronews.com/rss?level=theme&name=news
Le Monde diplomatique|https://www.monde-diplomatique.fr/recents.xml
Nikkei Asia|https://asia.nikkei.com/rss/feed/nar
ReliefWeb|https://reliefweb.int/updates/rss.xml?primary_country=0
UN News|https://news.un.org/feed/subscribe/en/news/all/rss.xml https://news.un.org/feed/subscribe/it/news/all/rss.xml
Carnegie Politika|https://carnegieendowment.org/politika/rss
Euractiv|https://www.euractiv.com/feed/
Politico Europe|https://www.politico.eu/feed/
Arms Control Assoc|https://www.armscontrol.org/rss.xml
Bellingcat|https://www.bellingcat.com/feed/
Sole24 Mondo|https://www.ilsole24ore.com/rss/mondo.xml
"""
for line in C.strip().splitlines():
    name, urls = line.split("|")
    res = []
    for u in urls.split():
        t=time.time()
        try:
            req = urllib.request.Request(u, headers={"User-Agent": UA, "Accept": "application/rss+xml, application/xml, text/xml, */*"})
            with urllib.request.urlopen(req, timeout=20) as r:
                body = r.read(); code = r.status; final = r.url
            d = feedparser.parse(body)
            n = len(d.entries)
            last = max((e.get("published") or e.get("updated") or "" for e in d.entries[:5]), default="")
            res.append(f"  {code} n={n} {time.time()-t:.1f}s {u} -> {final if final!=u else ''} last={last[:31]}")
            if n: break
        except Exception as e:
            res.append(f"  ERR {u} {type(e).__name__}: {str(e)[:80]}")
    print(name); print("\n".join(res), flush=True)

import json
for u in ["https://www.ispionline.it/it/feed","https://www.chathamhouse.org/rss","https://www.understandingwar.org/rss.xml","https://it.insideover.com/feed","https://www.bruegel.org/rss.xml","https://www.iiss.org/rss","https://www.startmag.it/feed/"]:
    try:
        r=urllib.request.urlopen("https://api.rss2json.com/v1/api.json?rss_url="+urllib.parse.quote(u,safe=""),timeout=30)
        d=json.load(r); print("rss2json",u,d.get("status"),len(d.get("items",[])),(d.get("items") or [{}])[0].get("pubDate"), d.get("message"))
    except Exception as e: print("rss2json",u,"ERR",e)
