# Osservatorio Geopolitico

Rassegna di analisi geopolitiche e notizie internazionali, in italiano.
Sito: **https://progectrl.github.io/Osservatorio-internazionale/** (installabile come app su telefono e computer).

## Come funziona

1. **Ogni ora** GitHub Actions lancia `strumenti/raccogli_feed.py`
   ([flusso](.github/workflows/aggiorna-feed.yml)).
2. Lo script scarica in parallelo i feed RSS elencati in `fonti.json`, pulisce i testi,
   traduce in italiano titoli e anteprime delle fonti straniere e salva tutto in
   `data/articoli.json` (gli ultimi 10 giorni, al massimo 25 articoli per fonte).
3. Il sito (`index.html`, `app.js`, `stile.css`) legge quel file: si apre subito,
   funziona anche offline e non contatta servizi esterni.

## Aggiungere o togliere una fonte

Modifica `fonti.json` direttamente da GitHub. Ogni fonte ha:

| campo    | significato                                          |
|----------|------------------------------------------------------|
| `nome`   | nome mostrato sul sito                               |
| `url`    | indirizzo del feed RSS (o un elenco di indirizzi da provare in ordine) |
| `lingua` | `it`, `en`, `fr`… (le lingue diverse da `it` vengono tradotte) |
| `ambito` | `ita` (fonte italiana) o `int` (internazionale)      |
| `tipo`   | `analisi` o `notizie`                                |
| `attiva` | `false` per sospendere la fonte senza cancellarla    |

Al salvataggio parte subito un aggiornamento. Nello stesso file ci sono i **temi**
(Russia e Ucraina, Medio Oriente…): una parola chiave trova le parole che iniziano così
(`ucrain` → ucraina, ucraino…), con `=` davanti trova solo la parola intera (`=mali`).

## Comandi utili

```bash
pip install -r strumenti/requirements.txt
python strumenti/raccogli_feed.py            # raccoglie e traduce
python strumenti/raccogli_feed.py --no-trad  # senza traduzione, per prove veloci
python -m http.server                        # anteprima su http://localhost:8000
```

Per lanciare un aggiornamento a mano: scheda **Actions** → *Aggiorna feed* → *Run workflow*.

## Traduzione

Si usa Google Translate (endpoint pubblico, a lotti). Se non risponde, si ripiega su
MyMemory: per alzarne il limite giornaliero si può aggiungere il segreto
`MYMEMORY_EMAIL` in *Settings → Secrets and variables → Actions*, così l'indirizzo
non compare nel codice.

## Fonti sospese

In `fonti.json` alcune fonti hanno `"attiva": false` con una `nota` che spiega il motivo
(ad esempio ISPI e Chatham House bloccano i lettori automatici). Si possono riattivare
quando il problema si risolve.

## Licenza

Il codice è distribuito con licenza [MIT](LICENSE). Titoli, anteprime e articoli restano
delle rispettive testate: il sito ne mostra solo un estratto con il link alla fonte originale.
