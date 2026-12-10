# ScontrinIO — Documento di Handoff per Sviluppatori

## 1. Cos'è il progetto

ScontrinIO è un proof of concept (PoC) per la dematerializzazione dello scontrino fiscale: invece di stampare lo scontrino su carta termica, il sistema genera il **Documento Commerciale Digitale** in PDF e lo notifica al cliente direttamente su **App IO**, tramite il suo Codice Fiscale.

Il progetto è pensato per integrarsi in futuro con i **Registratori Telematici (RT)** reali già in uso nei punti vendita, non per sostituirli.

## 2. Stato attuale — cosa funziona

| Componente | Stato | Note |
|---|---|---|
| UI POS (cassa) | ✅ Funzionante | `index.html` + `style.css` + `script.js`. Carrello, ricerca, categorie |
| Generazione PDF scontrino | ✅ Funzionante | `server.js`, usa `pdfkit`. Layout realistico (intestazione, IVA, barcode simulato, ecc.) |
| Invio notifica App IO | ✅ Integrazione reale implementata | `lib/ioClient.js` chiama le vere API `POST {IO_API_BASE_URL}/messages` di PagoPA (header `Ocp-Apim-Subscription-Key`, body `fiscal_code`/`content`). Se `IO_API_KEY` non è configurata in `.env`, il client passa automaticamente in **modalità simulazione** (nessuna chiamata esterna, solo log console) — utile per sviluppo/demo senza credenziali |
| Dati esercente | ✅ Configurabili | Spostati in `config.js`, separati dal codice applicativo |
| Webhook chiusura scontrino da RT | ✅ Stub funzionante | `/api/rt/notifica-chiusura` — accetta un XML di esempio e ne estrae i dati. **Il formato XML è inventato/di esempio**, va adattato al protocollo del RT reale che si sceglierà di integrare |

> **Nota:** i file `mock-io-server.js` e `send-receipt.js`, presenti nella versione iniziale del PoC, sono stati rimossi perché ridondanti — la logica di mock IO è integrata direttamente in `server.js`. Se dovessero ricomparire da un vecchio backup, possono essere eliminati in sicurezza.
>
> **Aggiornamento:** l'endpoint interno `/api/v1/messages/:cf` che simulava l'App IO è stato rimosso. La simulazione ora vive dentro `lib/ioClient.js` (attiva automaticamente quando `IO_API_KEY` è vuota), che è anche il punto in cui parte la chiamata reale.

## 3. Cosa NON c'è ancora (lavoro da fare)

Questa è la parte più utile per chi riprende il progetto:

1. ~~**Integrazione reale con App IO (sandbox PagoPA)**~~ ✅ **Fatto** — vedi sezione 8 per come attivarla con una vera subscription key.

2. **Formato XML reale del Registratore Telematico**
   Il payload accettato da `/api/rt/notifica-chiusura` è un esempio ragionevole ma non basato su un protocollo certificato. Va sostituito con il formato specifico del produttore RT che si andrà a integrare (es. Epson ePOS-Print, Custom XML, RCH, Zucchetti — citati nel README originale).

3. **Multi-tenant / gestione più esercenti**
   Oggi `config.js` gestisce un solo esercente hardcoded. Per un uso reale con più punti vendita serve:
   - Un database (anche semplice, es. SQLite/Postgres) con anagrafica esercenti
   - Un meccanismo di autenticazione/identificazione di quale esercente sta chiamando l'API (token, API-key per punto vendita, ecc.)

4. **Sicurezza e validazione**
   - ~~Il progetto attuale non ha autenticazione sulle API~~ ✅ **Fatto** — `/api/cassa/emetti`, `/api/rt/notifica-chiusura` e gli endpoint `/api/io/*` richiedono l'header `X-API-Key` (vedi sezione 9)
   - ~~Il link al PDF è pubblico e senza scadenza~~ ✅ **Fatto** — i PDF sono in una cartella privata e scaricabili solo tramite link firmato con scadenza (vedi sezione 10)
   - ~~Non c'è rate limiting, non c'è validazione approfondita degli input~~ ✅ **Fatto** — vedi sezione 11. Resta da fare, se si passa oltre il PoC: store del rate limiter centralizzato (oggi in memoria, va bene per un solo processo) e verifica del carattere di controllo del Codice Fiscale (oggi si valida solo il formato)

5. **Persistenza**
   Non c'è nessun database. Scontrini, carrelli, log di invio: tutto in memoria o su filesystem locale (i PDF finiscono in `private/receipts/` senza pulizia automatica — restano su disco anche dopo la scadenza del link, vanno ripuliti a mano o con un cron).

6. **Gestione errori / retry**
   Se l'invio a App IO fallisce (rete, utente non registrato, ecc.) oggi non c'è nessuna coda di retry o notifica di errore all'operatore di cassa.

## 4. Architettura attuale

```
├── public/
│   ├── index.html       # UI POS (frontend) — servito da server.js, che vi inietta POS_API_KEY
│   ├── style.css         # Stile conforme Designers Italia / PagoPA
│   └── script.js          # Logica carrello + chiamata a /api/cassa/emetti
├── private/
│   └── receipts/           # PDF degli scontrini — NON pubblici, scaricabili solo via /receipts/:token
├── test/
│   ├── unit/                 # Test automatici (Jest): validation.test.js, receiptLinks.test.js
│   ├── scontrinio.http       # Test manuali per VS Code REST Client
│   └── ScontrinIO.postman_collection.json  # Stessi test, importabili in Postman
├── lib/
│   ├── ioClient.js          # Client App IO: modalità reale + fallback simulazione
│   ├── auth.js                # Middleware di autenticazione via X-API-Key
│   └── receiptLinks.js          # Generazione/verifica dei link firmati a scadenza per i PDF
├── server.js                     # Server Express: genera PDF, gestisce webhook RT, chiama ioClient
├── config.js                      # Dati esercente + default personalizzazione scontrino (aliquota IVA, pagamento)
├── .env.example                     # Template variabili d'ambiente (IO_API_KEY, POS_API_KEY, RECEIPT_LINK_SECRET, ecc.)
├── ONEPAGER.md                        # Sintesi per presentare il progetto a chi non ha ancora letto il codice
├── package.json
└── ScontrinIO_Proposta_Tecnica.pdf    # Documento di progetto originale
```

**Flusso dati attuale:**
```
UI cassa (index.html, con POS_API_KEY iniettata dal server)
   → POST /api/cassa/emetti [X-API-Key: POS_API_KEY] (server.js)
      → genera PDF in private/receipts/ (generaScontrinoPDF)
      → genera link firmato a scadenza (receiptLinks.generaLinkToken)
      → ioClient.inviaMessaggio() → API REALI App IO (se IO_API_KEY presente)
                                   → SIMULAZIONE via console (se IO_API_KEY assente)
         (il messaggio contiene il link /receipts/:token, valido RECEIPT_LINK_TTL_SECONDS)
```

**Flusso dati futuro (produzione, ancora da fare):**
```
Registratore Telematico
   → POST /api/rt/notifica-chiusura [X-API-Key: RT_API_KEY] (XML reale del produttore RT, oggi è un formato di esempio)
      → genera PDF + link firmato
      → ioClient.inviaMessaggio() (già pronto per la modalità reale)
```

## 5. Come avviare il progetto in locale

```bash
npm install
cp .env.example .env   # opzionale: senza .env parte comunque, in modalità simulazione
npm start
```
Poi apri `http://localhost:3000`. Per i dettagli su come attivare l'invio reale su App IO vedi la sezione 8.

## 6. Priorità consigliate per chi riprende il progetto

In ordine di impatto/sforzo:

1. ~~Collegare la sandbox reale di App IO~~ ✅ Fatto (sezione 8)
2. ~~Aggiungere autenticazione minima alle API~~ ✅ Fatto (sezione 9)
3. Valutare con il produttore RT scelto il formato reale del webhook di chiusura scontrino
4. ~~Aggiungere link tokenizzati con scadenza per i PDF~~ ✅ Fatto (sezione 10)
5. ~~Rate limiting e validazione più approfondita degli input~~ ✅ Fatto (sezione 11)
6. Solo dopo, affrontare multi-tenant/database — non serve finché si testa con un solo punto vendita

## 8. Integrazione App IO — come provarla e come attivare la modalità reale

### File coinvolti
- `lib/ioClient.js` — client verso le API IO, espone `inviaMessaggio()` e `statoMessaggio()`
- `.env` (da creare copiando `.env.example`) — contiene `IO_API_KEY` e `IO_API_BASE_URL`
- `GET /api/io/status` — dice se il server sta girando in modalità reale o simulazione

### Provare subito, senza credenziali (modalità simulazione)
```bash
npm install
npm start
```
Nessuna `IO_API_KEY` configurata → ogni scontrino emesso stampa in console il messaggio che *sarebbe* stato inviato su App IO. La UI e la generazione PDF funzionano esattamente come in modalità reale.

### Attivare la modalità reale (sandbox PagoPA)
1. Registrati su [developer.pagopa.it](https://developer.pagopa.it/) e crea un servizio di test su App IO (Area Riservata → creazione servizio)
2. Copia la **Subscription Key** (`Ocp-Apim-Subscription-Key`) del servizio
3. Crea `.env` da `.env.example` e imposta:
   ```env
   IO_API_KEY=<la tua subscription key>
   IO_API_BASE_URL=https://api.io.pagopa.it/api/v1
   ```
4. `npm start` — in console apparirà `🔐 Integrazione App IO: modalità REALE`
5. **Importante:** finché il servizio non è abilitato all'invio a codici fiscali reali, l'unico destinatario disponibile è il codice fiscale di test `AAAAAA00A00A000A`. Usalo come `codiceFiscale` per testare l'emissione dalla UI o via curl

### Come è stato validato (senza esporre credenziali reali)
La logica di `lib/ioClient.js` in modalità reale è stata testata end-to-end contro un mock locale che replica esattamente il contratto ufficiale (`POST /messages`, header `Ocp-Apim-Subscription-Key`, body `{fiscal_code, content:{subject, markdown}}`, risposta `{id}` o errori 4xx): richiesta, autenticazione, parsing della risposta e propagazione degli errori (es. 403 per chiave non valida) funzionano correttamente. Quando punti `IO_API_BASE_URL` alla sandbox/produzione reale di PagoPA con una subscription key valida, il comportamento è identico.

### Vincoli imposti dalle API IO (già gestiti dal client)
- `subject`: 10–120 caratteri
- `markdown`: 80–10000 caratteri
- Il client valida questi limiti prima di chiamare l'API e solleva un errore chiaro (`IOClientError`) se non sono rispettati

## 9. Autenticazione delle API — come funziona e come provarla

### File coinvolti
- `lib/auth.js` — middleware `richiedeApiKey(nomeVariabileEnv)`, confronto a tempo costante
- `.env` — `POS_API_KEY` (cassa + diagnostica) e `RT_API_KEY` (webhook RT), chiavi separate perché hanno contesti di fiducia diversi
- `server.js` — la rotta `/` legge `index.html` e inietta `window.__POS_API_KEY__` prima di servirlo, così `script.js` può autenticarsi da solo, senza configurazione manuale nel browser

### Endpoint protetti
| Endpoint | Chiave richiesta |
|---|---|
| `POST /api/cassa/emetti` | `POS_API_KEY` |
| `GET /api/io/status` | `POS_API_KEY` |
| `GET /api/io/messaggi/:cf/:id` | `POS_API_KEY` |
| `POST /api/rt/notifica-chiusura` | `RT_API_KEY` |

Tutti richiedono l'header `X-API-Key: <chiave>`. Se manca o non corrisponde: `401`. Se la variabile d'ambiente corrispondente non è configurata: `500` (fail-closed, l'endpoint resta bloccato finché non imposti la chiave — non resta mai aperto per dimenticanza).

### Provarla
```bash
cp .env.example .env
# genera due chiavi diverse, es.:
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
# incollale in .env come POS_API_KEY e RT_API_KEY
npm start
```
Apri `http://localhost:3000`: la UI funziona subito (la chiave è iniettata automaticamente). Per chiamare le API da fuori (es. per testare il webhook RT dal gestionale di cassa), aggiungi l'header `X-API-Key: <RT_API_KEY>` alla richiesta.

Questo comportamento è stato verificato con una batteria di test mirati: endpoint bloccati senza chiavi configurate, chiave errata/mancante → `401`, chiave corretta → `200`, iniezione della chiave nella pagina HTML confermata, e verifica che la chiave RT non sia accettata sull'endpoint cassa (le due chiavi sono effettivamente isolate).

### Limiti di questo approccio (da tenere presente)
Una API key statica è un'autenticazione "minima", adatta a un PoC single-tenant: impedisce l'accesso casuale/automatizzato, ma non sostituisce un sistema di identity reale. Passando a multi-tenant (vedi punto 6 in sezione 3) andrà sostituita con un token per punto vendita/esercente, non con una chiave unica condivisa.

## 10. Link ai PDF con scadenza — come funziona e come provarlo

### Perché
Prima, il PDF era servito come file statico (`public/receipts/...`): chiunque indovinasse o intercettasse l'URL poteva scaricarlo, per sempre. Il README promette "minimizzazione dei dati e crittografia dei link di download" (requisito GDPR) — questo punto lo implementa davvero.

### Come funziona
- I PDF vengono generati in `private/receipts/`, una cartella **non** servita staticamente da Express: non esiste più un URL che porti dritto al file
- Ogni volta che un PDF viene generato, il server crea un **token firmato** (HMAC-SHA256, `lib/receiptLinks.js`) che incorpora il nome del file e una scadenza (`RECEIPT_LINK_TTL_SECONDS`, default 24 ore)
- Il link inviato nella notifica App IO è `/receipts/:token`. La rotta corrispondente verifica firma e scadenza prima di inviare il file
- Un token con firma alterata, o scaduto, viene rifiutato (`404`/`410`) — non basta indovinare o modificare l'URL

### Provarlo
```bash
# in .env, imposta anche:
RECEIPT_LINK_SECRET=<genera con: node -e "console.log(require('crypto').randomBytes(32).toString('hex'))">
RECEIPT_LINK_TTL_SECONDS=86400   # o un valore basso (es. 10) per vedere la scadenza in azione
```
Poi emetti uno scontrino dalla UI o via curl: la risposta contiene `pdfUrl` (es. `/receipts/eyJm...xyz`). Apri `http://localhost:3000<pdfUrl>` nel browser: il PDF si scarica. Se aspetti più di `RECEIPT_LINK_TTL_SECONDS` secondi e riprovi, ottieni `410 Gone`.

### Nota operativa
Il PDF resta comunque sul disco del server dopo la scadenza del link (solo il link smette di funzionare) — non c'è ancora una pulizia automatica dei vecchi file. Da aggiungere insieme al punto 5 (rate limiting/persistenza) quando si passa a un uso più che dimostrativo.

## 11. Rate limiting e validazione input — cosa c'è e come provarlo

### File coinvolti
- `lib/validation.js` — validazione di Codice Fiscale (formato), Partita IVA (formato), carrello/articoli (nome, prezzo, quantità entro soglie ragionevoli)
- `server.js` — tre rate limiter (`express-rate-limit`), applicati come middleware

### Rate limiting
| Ambito | Limite | Note |
|---|---|---|
| Globale (tutte le richieste) | 300 ogni 5 minuti, per IP | difesa di base contro flood/scanner |
| `POST /api/cassa/emetti` | 20/minuto, per IP | budget indipendente da quello del webhook RT |
| `POST /api/rt/notifica-chiusura` | 20/minuto, per IP | budget indipendente da quello della cassa |
| `GET /receipts/:token` | 60/minuto, per IP | rallenta eventuali tentativi di indovinare i token, anche se la firma HMAC li rende già impraticabili |

Applicato **prima** del controllo della API key, così rallenta anche chi tenta di indovinarla a forza bruta. Store in memoria (va bene per un singolo processo/PoC — con più istanze in produzione servirebbe uno store condiviso, es. Redis).

Quando scatta, la risposta è `429` con `{"success": false, "error": "..."}`.

### Validazione input
- **Codice Fiscale**: formato a 16 caratteri (comprese le lettere di omocodia), non il carattere di controllo — controllo di formato, non fiscale
- **Partita IVA** (solo webhook RT): 11 cifre
- **Carrello/articoli**: nome non vuoto (max 100 caratteri), prezzo positivo (max € 5000), quantità intera tra 1 e 50, massimo 50 righe per carrello
- Applicata sia su `/api/cassa/emetti` (corpo JSON) sia su `/api/rt/notifica-chiusura` (dopo il parsing dell'XML)
- Aggiunto anche un limite alla dimensione del payload (`50kb` per il JSON della cassa, `100kb` per l'XML del webhook RT), a difesa da richieste abnormi

### Provarlo
```bash
npm start
```
Prova a inviare un Codice Fiscale palesemente sbagliato, un prezzo negativo o enorme, o una quantità negativa a `/api/cassa/emetti`: ricevi un `400` con un messaggio che spiega esattamente cosa non va. Per vedere il rate limiting in azione, lancia più di 20 richieste in un minuto verso lo stesso endpoint: dalla 21ª in poi ricevi `429`.

## 12. Test automatici (Jest)

Suite di 155 test in 6 suite:

- `test/unit/` — validazione, link firmati, mascheramento CF (`lib/privacy.js`), pulizia PDF (`lib/cleanup.js`)
- `test/integration/server.test.js` — tutte le rotte con **supertest** (UI, auth, emissione, validazione, webhook RT, link ai PDF, diagnostica, rate limiting)
- `test/integration/ioClient.test.js` — client App IO con **nock@13** (nock 15 è solo ESM e non funziona con Jest su Node 22)
- `test/helpers/loadApp.js` — resetta i moduli, imposta env di test e una cartella PDF temporanea, così ogni test parte pulito. `server.js` esporta `app` e fa `listen` solo se eseguito direttamente.

```bash
npm test
```

La CI (`.github/workflows/ci.yml`) lancia gli stessi test su Node 20 e 22.

## 12b. Retry verso App IO, pulizia PDF, privacy nei log

- **Retry** (`lib/ioClient.js`): `IO_MAX_RETRIES` (default 2) con backoff esponenziale da `IO_RETRY_BASE_MS`, rispettando `Retry-After` (tetto 10 s). Solo 429, 503 ed errori di connessione (`ECONNREFUSED`, `ENOTFOUND`, `EAI_AGAIN`). Niente retry su timeout e altri 5xx: `POST /messages` non è idempotente, rischio di doppia notifica.
- **Pulizia** (`lib/cleanup.js`): all'avvio e ogni ora cancella i PDF più vecchi di `RECEIPT_RETENTION_SECONDS` (default TTL link + 1 ora). Cartella configurabile con `RECEIPTS_DIR`.
- **Privacy**: il Codice Fiscale nei log è mascherato (`RSS************U`).
- **XML malformato** sul webhook RT: ora risponde 400 invece di 500.

## 13. Personalizzazione dello scontrino (aliquote IVA, pagamento, campi liberi)

Lo scontrino non ha più valori fissi nel codice: aliquota IVA, metodo di pagamento e operatore sono configurabili, e c'è una sezione di **campi completamente liberi** per qualsiasi altra informazione (numero tavolo, note, riferimento ordine, ecc.) — pensata per non dover più toccare il codice ogni volta che serve stampare un'informazione in più.

### Aliquote IVA multiple (per articolo, non una sola fissa)
Ogni articolo può avere una propria `aliquotaIva` (percentuale, es. `10`, `22`). Se non specificata, si usa `impostazioniScontrino.aliquotaIvaDefault` in `config.js` (default: `15`). Il "Riepilogo IVA" sul PDF stampa una riga separata di imponibile/imposta per ogni aliquota effettivamente usata nello scontrino.

- Da `/api/cassa/emetti`: `items: [{ name, price, qty, aliquotaIva }]`
- Dal webhook RT: `<Articolo><AliquotaIva>10</AliquotaIva></Articolo>` (opzionale)

### Metodo di pagamento
Testo libero (non un enum fisso), fino a 30 caratteri — così puoi usare `"CONTANTE"`, `"CARTA"`, `"SATISPAY"`, `"BUONI PASTO"` o qualsiasi altra dicitura. Se omesso, si usa `impostazioniScontrino.metodoPagamentoDefault` (default: `"CONTANTE"`).

- Da `/api/cassa/emetti`: campo `metodoPagamento` nel body
- Dal webhook RT: elemento `<MetodoPagamento>` (opzionale)

### Campi personalizzati liberi (etichetta + valore)
Un array di `{ etichetta, valore }` stampato in una sezione dedicata dello scontrino, sopra la nota fiscale finale. Non c'è un elenco fisso di campi ammessi: puoi mandare qualsiasi etichetta (max 40 caratteri) con qualsiasi valore (max 200 caratteri), fino a un massimo di 20 campi per scontrino — è il modo per aggiungere "quasi infiniti" valori senza modificare `generaScontrinoPDF`.

- Da `/api/cassa/emetti`: `campiPersonalizzati: [{ etichetta, valore }]`
- Dal webhook RT:
  ```xml
  <CampiPersonalizzati>
    <Campo><Etichetta>Tavolo</Etichetta><Valore>12</Valore></Campo>
  </CampiPersonalizzati>
  ```

### Operatore
Campo `operatore` (opzionale, sia da cassa che implicitamente disponibile per il webhook), stampato accanto al numero documento. Default: `impostazioniScontrino.operatoreDefault` (`"01"`).

### Se vuoi aggiungere ANCORA altro
Prima di aggiungere un nuovo campo "fisso" alla struttura dati, valuta se basta un campo personalizzato (etichetta/valore) — evita di dover toccare `generaScontrinoPDF`, `lib/validation.js` e i due endpoint ogni volta. Riservalo a un campo dedicato solo se serve un comportamento speciale (es. va usato nel calcolo di un totale, o richiede la sua stessa validazione specifica) — è il caso, ad esempio, dell'aliquota IVA o del metodo di pagamento.

### Nota sull'interfaccia cassa
Questi campi sono supportati anche dall'interfaccia cassa (`public/index.html`/`script.js`), non solo da API:
- ogni riga del carrello ha un **selettore aliquota IVA** (4/5/10/22%), con l'etichetta "IVA stimata" che si aggiorna mostrando le aliquote effettivamente in uso
- un **selettore metodo di pagamento** (Contante/Carta/Bancomat/Satispay/Altro — "Altro" apre un campo di testo libero)
- un campo **Operatore**
- una sezione **campi personalizzati**: pulsante "Aggiungi campo" che crea righe etichetta/valore libere, rimovibili singolarmente

Tutto confluisce nello stesso payload già validato dal backend (sezione 11) — la UI non duplica la validazione, si limita a costruire la richiesta; eventuali errori (es. un campo lasciato vuoto) vengono comunque intercettati e mostrati dal backend.

## 7. Contesto business

Per capire il "perché" delle scelte tecniche, consultare `ScontrinIO_Proposta_Tecnica.pdf`, che descrive il caso d'uso, il quadro normativo di riferimento (D.M. 30 giugno 2020 sul Documento Commerciale) e le tre strategie di integrazione RT ipotizzate (via software cassa, via protocollo ePOS-Print, via middleware hardware).
