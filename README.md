# 🧾 ScontrinIO — Dematerializzazione dello Scontrino Fiscale via App IO

**ScontrinIO** è un sistema integrato B2C ideato per eliminare la stampa dello scontrino su carta termica, consentendo l'invio istantaneo del **Documento Commerciale Digitale** direttamente sull'**App IO** del cittadino tramite il suo **Codice Fiscale** (o scansione della Tessera Sanitaria / QR Code).

<!-- Badge CI: sostituisci UTENTE/REPO con i tuoi e rimuovi questo commento
[![CI](https://github.com/UTENTE/REPO/actions/workflows/ci.yml/badge.svg)](https://github.com/UTENTE/REPO/actions/workflows/ci.yml)
-->

## 📸 Anteprima

| Interfaccia cassa | Documento commerciale (PDF) |
|---|---|
| ![Interfaccia cassa](docs/screenshots/cassa.png) | ![PDF scontrino](docs/screenshots/scontrino.png) |

---

## 🌟 Caratteristiche Principali

- **UI POS Conforme Designers Italia & PagoPA:** Interfaccia touch-friendly per l'operatore di cassa con palette *Blu Italia (#0066CC)* e font *Titillium Web*.
- **Integrazione API App IO:** Invio automatico della notifica push con riepilogo Markdown e pulsante per scaricare il PDF fiscale ufficiale.
- **Generatore PDF Fiscale Intelligente:** Rendering dinamico in formato A4 / scontrino del Documento Commerciale (ai sensi del D.M. 30 giugno 2020) con QR Code di verifica.
- **Privacy & GDPR Compliant:** Meccanismo di accesso sicuro al PDF tramite link tokenizzato a tempo (`time_to_live`), garantendo il rispetto della riservatezza dei dati di spesa.
- **Interoperabilità RT (Registratori Telematici):** predisposto per comunicare con i registratori di cassa fisici e gestionali (Epson ePOS, Custom XML, Zucchetti, Passepartout).

---

## 🏗️ Architettura del Progetto

```text
├── public/
│   ├── index.html          # Interfaccia Web POS (Designers Italia / PagoPA CSS)
│   ├── app.js              # Logica Client POS (Gestione carrello e chiamate API)
│   └── style.css           # Styling conforme con Bootstrap Italia & Titillium Web
├── server.js               # Express REST Server, PDFKit & Integrazione API App IO
├── package.json            # Dipendenze Node.js (express, pdfkit, dotenv, ecc.)
├── ScontrinIO_Proposta_Tecnica.pdf # Documento di Progetto & Studio di Fattibilità
└── README.md               # Documentazione di progetto
```

---

## ⚙️ Requisiti e Installazione

### Requisiti
- **Node.js**: >= 20.x
- **API Key Sandbox App IO**: Ottenibile tramite la [Developer Portal PagoPA](https://developer.pagopa.it/)

### Installazione
1. Clona la repository:
   ```bash
   git clone https://github.com/username/scontrinio.git
   cd scontrinio
   ```
2. Installa le dipendenze:
   ```bash
   npm install
   ```
3. Configura le variabili d'ambiente copiando il template:
   ```bash
   cp .env.example .env
   ```
   Genera due chiavi API distinte (una per la cassa, una per il webhook RT) con:
   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```
   e impostale in `.env` insieme al resto:
   ```env
   PORT=3000
   BASE_URL=http://localhost:3000
   IO_API_KEY=tuo_api_key_sandbox_app_io
   IO_API_BASE_URL=https://api.io.pagopa.it/api/v1
   POS_API_KEY=<chiave generata 1>
   RT_API_KEY=<chiave generata 2>
   RECEIPT_LINK_SECRET=<chiave generata 3>
   RECEIPT_LINK_TTL_SECONDS=86400
   ```
   Altre variabili opzionali (rate limit, retry verso App IO, pulizia PDF) sono documentate in `.env.example`.

   `POS_API_KEY`, `RT_API_KEY` e `RECEIPT_LINK_SECRET` sono obbligatorie: senza `IO_API_KEY` il server parte comunque in modalità simulazione, ma senza le altre tre gli endpoint corrispondenti restano bloccati (500) per sicurezza.
4. Avvia il server di sviluppo:
   ```bash
   npm start
   ```
5. Apri il browser all'indirizzo `http://localhost:3000`. `GET /api/io/status` indica in quale modalità sta girando il server.

---

## 🔌 Integrazione con i Registratori Telematici (RT)

Per implementare ScontrinIO sui registratori di cassa esistenti, si possono adottare tre strategie:

### 1. Integrazione via Software Cassa (Consigliato)
Se il punto cassa utilizza un PC o un Tablet con gestionale (es. Passepartout, Zucchetti, RCH):
- Al momento della chiusura conto, il gestionale intercetta la selezione "ScontrinIO".
- Invia il comando all'RT omologato con il flag `stampa_cartacea = false`.
- Invia la richiesta HTTP `POST /api/send-receipt` al server ScontrinIO con il Codice Fiscale del cliente.

### 2. Integrazione via Protocollo ePOS-Print (Epson / Custom)
- L'RT invia la notifica XML di avvenuta fiscalizzazione tramite webhook.
- ScontrinIO cattura l'XML di chiusura e genera il PDF notificandolo su App IO.

### 3. Middleware Hardware (Dongle / Bridge IoT)
- Per casse stand-alone senza PC, un dispositivo IoT (es. Raspberry Pi o micro-controller) collegato via Ethernet alla cassa intercetta la porta di stampa e reindirizza la transazione al cloud ScontrinIO.

---

## 🧪 Testare le API senza scrivere curl a mano

Nella cartella `test/` trovi tutti gli scenari già pronti (emissione, autenticazione, validazione, webhook RT, link ai PDF, diagnostica):
- `test/scontrinio.http` — apribile in VS Code con l'estensione gratuita **REST Client**: apri il file, clicca "Send Request" sopra ogni blocco
- `test/ScontrinIO.postman_collection.json` — importabile in **Postman** (File → Import)

In entrambi i casi, aggiorna le variabili in cima (`posApiKey`, `rtApiKey`) con le chiavi che hai messo nel tuo `.env`.

C'è anche una suite di **155 test automatici** (Jest, supertest, nock) che copre validazione, link firmati, tutte le rotte HTTP, il client App IO (retry inclusi), la pulizia dei PDF e il mascheramento del Codice Fiscale nei log:
```bash
npm test
```

---

## 🔒 Sicurezza e limiti noti

Questo è un **proof of concept**: non usarlo in produzione così com'è.

- **La chiave della cassa (`POS_API_KEY`) è visibile nel browser**: il server la inietta in `index.html`, quindi chiunque apra la pagina può leggerla. Per un uso reale servono login e autenticazione per operatore, con la UI dietro rete protetta o VPN.
- **Formato XML dei Registratori Telematici**: il webhook `/api/rt/notifica-chiusura` accetta un XML semplificato, non il tracciato di un produttore reale (Epson, Custom, RCH, Zucchetti...). L'adattamento dipende dal modello scelto.
- **Retry verso App IO**: si riprova solo su 429, 503 ed errori di connessione. Timeout e altri 5xx non vengono ritentati di proposito, perché `POST /messages` non è idempotente e si rischierebbe di notificare due volte lo stesso scontrino.
- **Privacy**: i Codici Fiscali nei log sono mascherati e i PDF scaduti vengono cancellati periodicamente.
- Per segnalare una vulnerabilità vedi [SECURITY.md](SECURITY.md).

---

## 🤝 Contribuire

Leggi [CONTRIBUTING.md](CONTRIBUTING.md). L'aiuto più prezioso: esperienza con un Registratore Telematico reale.

---

## 📜 Normativa e Riferimenti Legali

- **D.M. 30 Giugno 2020:** Garanzia di validità del Documento Commerciale in formato elettronico privo di stampa cartacea.
- **GDPR (UE 2016/679):** Minimizzazione dei dati e crittografia dei link di download.
- **Linee Guida PagoPA:** Conformità della messaggistica push su App IO.

---

## 📄 Licenza

Distribuito sotto licenza MIT. Vedi `LICENSE` per maggiori dettagli.
