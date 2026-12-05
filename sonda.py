import feedparser, sys, urllib.request, socket, time
socket.setdefaulttimeout(20)
UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 OsservatorioGeopolitico/2.0"
C = """ISPI|https://www.ispionline.it/it/feed https://www.ispionline.it/feed/ https://www.ispionline.it/it/rss.xml https://www.ispionline.it/en/feed
Affari Int.|https://www.affarinternazionali.it/feed/
Limes|https://www.limesonline.com/feed https://www.limesonline.com/rss https://www.limesonline.com/feed/rss https://www.limesonline.com/rss.xml https://www.limesonline.com/rubriche/rss
Caffè Geopolitico|https://ilcaffegeopolitico.net/feed
Notizie Geopolitiche|https://www.notiziegeopolitiche.net/feed/
Geopolitica.info|https://geopolitica.info/feed/
Internazionale|https://www.internazionale.it/sitemaps/rss.xml
Atlante Guerre|https://www.atlanteguerre.it/feed/ https://www.atlanteguerre.it/feed/rss/
Formiche|https://formiche.net/feed/
Analisi Difesa|https://www.analisidifesa.it/feed/
Pagine Esteri|https://pagineesteri.it/feed/
InsideOver|https://it.insideover.com/feed https://it.insideover.com/feed/
Il Post Mondo|https://www.ilpost.it/mondo/feed/
ANSA Mondo|https://www.ansa.it/sito/notizie/mondo/mondo_rss.xml
Balcani Caucaso|https://www.balcanicaucaso.org/rss https://www.balcanicaucaso.org/feed/rss/it
East Journal|https://www.eastjournal.net/feed
Eastwest|https://eastwest.eu/it/feed/ https://eastwest.eu/feed/
Domino|https://www.dominoproject.it/feed/
CeSI|https://www.cesi-italia.org/feed https://www.cesi-italia.org/rss
Treccani Atlante|https://www.treccani.it/magazine/atlante/geopolitica/rss
Difesa Online|https://www.difesaonline.it/rss.xml https://www.difesaonline.it/feed
Startmag|https://www.startmag.it/feed/
Rivista Italiana Difesa|https://www.rid.it/feed
CSIS|https://www.csis.org/analysis/feed https://www.csis.org/rss.xml https://www.csis.org/analysis/rss.xml
Crisis Group|https://www.crisisgroup.org/rss.xml
Brookings|https://www.brookings.edu/feed/ https://www.brookings.edu/topic/international-affairs/feed/
RAND|https://www.rand.org/blog.xml https://www.rand.org/pubs.xml https://www.rand.org/news.xml
Carnegie|https://carnegieendowment.org/rss/solr/?lang=en https://carnegieendowment.org/rss https://carnegieendowment.org/rss.xml https://carnegieendowment.org/research/rss
Chatham House|https://www.chathamhouse.org/rss https://www.chathamhouse.org/path/rss.xml https://www.chathamhouse.org/rss.xml
War on the Rocks|https://warontherocks.com/feed/
Foreign Policy|https://foreignpolicy.com/feed/
Foreign Affairs|https://www.foreignaffairs.com/rss.xml
The Diplomat|https://thediplomat.com/feed/
ECFR|https://ecfr.eu/feed/
Atlantic Council|https://www.atlanticcouncil.org/feed/
SIPRI|https://www.sipri.org/rss/combined.xml https://www.sipri.org/rss.xml
Stimson|https://www.stimson.org/feed/
Responsible Statecraft|https://responsiblestatecraft.org/feed/
CFR|https://www.cfr.org/rss.xml https://feeds.cfr.org/publication/all
ISW|https://www.understandingwar.org/rss.xml https://understandingwar.org/feed/
Lawfare|https://www.lawfaremedia.org/feeds/articles
Al Jazeera|https://www.aljazeera.com/xml/rss/all.xml
BBC World|https://feeds.bbci.co.uk/news/world/rss.xml
Guardian World|https://www.theguardian.com/world/rss
DW World|https://rss.dw.com/rdf/rss-en-world https://rss.dw.com/xml/rss-en-world
France 24|https://www.france24.com/en/rss
Kyiv Independent|https://kyivindependent.com/rss/
Meduza|https://meduza.io/rss/en/all
Middle East Eye|https://www.middleeasteye.net/rss
Defense News|https://www.defensenews.com/arc/outboundfeeds/rss/
Bruegel|https://www.bruegel.org/rss.xml
IISS|https://www.iiss.org/rss
GMF|https://www.gmfus.org/rss.xml
Hudson|https://www.hudson.org/rss.xml
Lowy Interpreter|https://www.lowyinstitute.org/the-interpreter/rss.xml
Africa Report|https://www.theafricareport.com/feed/
ISS Africa|https://issafrica.org/rss
RUSI|https://www.rusi.org/rss.xml
Asia Times|https://asiatimes.com/feed/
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
