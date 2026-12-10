# ScontrinIO — One-pager per sviluppatori

**Progetto open source. Nessun compenso previsto: è una proposta di collaborazione, non un incarico.**

## Il problema

In Italia si stampano ogni anno oltre 30 miliardi di scontrini su carta termica — non riciclabile per via del bisfenolo, con un costo operativo ricorrente per ogni esercente (carta, manutenzione stampanti). Dal D.M. 30 giugno 2020 il Documento Commerciale ha piena validità legale anche in formato digitale, ma non esiste un modo semplice e già "pronto in tasca" per consegnarlo al cliente.

## L'idea

Usare **App IO** — l'app che milioni di cittadini italiani hanno già installata per PagoPA, avvisi e altri servizi pubblici — come canale di consegna. Il cliente in cassa dà solo il Codice Fiscale (anche letto dalla Tessera Sanitaria), il sistema genera il PDF fiscale e lo notifica su App IO con un link. Nessuna nuova app da installare, nessun account da creare.

## Cosa esiste oggi (non solo un mockup)

Un PoC funzionante in Node/Express, con parti che di solito in un PoC restano "da fare dopo" già implementate e testate:

- **UI cassa** completa (carrello, categorie), conforme alle linee guida Designers Italia
- **Generazione PDF** fiscale realistica (pdfkit)
- **Integrazione reale con le API App IO** (`POST /messages`, sandbox PagoPA) — non un mock: chiama davvero l'endpoint ufficiale, con fallback automatico in modalità simulazione se non hai una subscription key
- **Autenticazione** via API key su tutte le rotte sensibili, chiavi separate per cassa e webhook RT
- **Link ai PDF firmati e a scadenza** (HMAC, niente file pubblici permanenti)
- **Rate limiting** e **validazione input** (Codice Fiscale, Partita IVA, carrello) su tutti gli endpoint
- **155 test automatici** (Jest): validazione, link firmati, route HTTP (supertest) e client App IO (nock)
- Documentazione tecnica completa in `HANDOFF.md` (architettura, come avviare tutto, cosa è stato deciso e perché)

## Cosa manca (onestamente)

Il pezzo che manca davvero è l'unico che non si può risolvere scrivendo altro codice in astratto: **il formato XML reale del webhook di chiusura scontrino**, che dipende da quale Registratore Telematico si sceglie di integrare (Epson ePOS-Print, Custom, RCH, Zucchetti...). Oggi quel payload è un formato di esempio inventato. Oltre a questo: nessun database (va bene per un pilota su un solo punto vendita, non per multi-tenant), nessuna pulizia automatica dei vecchi PDF.

## Perché potrebbe interessarti

- Stack semplice e leggibile (Node/Express, niente framework esotici), facile da estendere
- La parte "difficile e noiosa" (sicurezza di base, integrazione API reale, test) è già fatta — si parte da una base solida, non da zero
- Mercato potenziale ampio (bar, ristoranti, retail di piccole dimensioni) e allineato a normative già in vigore, non ipotetiche
- Terreno per imparare/applicare integrazioni con PagoPA/App IO, utili anche fuori da questo progetto specifico

## Prova tu stesso in 5 minuti

```bash
npm install
cp .env.example .env   # genera POS_API_KEY, RT_API_KEY, RECEIPT_LINK_SECRET con:
                        # node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
npm start
npm test                # 155 test automatici
```
Apri `http://localhost:3000`, emetti uno scontrino, guarda il PDF scaricarsi tramite link firmato. Tutti i dettagli in `README.md` e `HANDOFF.md`.

## Cosa propongo

Una collaborazione da sviluppatore a sviluppatore, senza aspettative di compenso: se l'idea ti interessa, ne discutiamo insieme e vediamo come portarla avanti — a partire, probabilmente, dalla scelta di un vero Registratore Telematico con cui integrarsi.
