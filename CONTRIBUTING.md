# Contribuire a ScontrinIO

Grazie dell'interesse! ScontrinIO è un proof of concept open source: ogni contributo è benvenuto, dal fix di un refuso a un'integrazione completa.

## Come contribuire

1. Fai il **fork** del repository e crea un branch (`git checkout -b mia-modifica`).
2. `npm install`, poi `cp .env.example .env` e compila le chiavi (vedi README).
3. Fai la modifica **con i test**: `npm test` deve passare (la CI lo verifica su Node 20 e 22).
4. Apri una **Pull Request** descrivendo cosa cambia e perché.

Per modifiche grandi, apri prima una issue così ne discutiamo.

## Cosa serve di più

- **Esperienza con un Registratore Telematico reale** (Epson, Custom, RCH, Zucchetti...): oggi il webhook RT accetta un XML semplificato. Se lavori con uno di questi prodotti, usa il template issue "Integrazione RT" e dicci cosa invia davvero.
- **Autenticazione per operatore** al posto della chiave unica visibile nel browser.
- Esperienza con **App IO / PagoPA** e il percorso di accreditamento come partner tecnologico.
- Revisione di sicurezza e privacy (GDPR).

## Regole di stile

- Node.js, Express, nessun framework in più senza una buona ragione.
- Messaggi di errore e testi utente in italiano; il codice può essere in italiano o inglese, ma coerente col file.
- Mai committare chiavi o `.env`. Nei log il Codice Fiscale va sempre mascherato (`lib/privacy.js`).
- `POST /messages` di App IO non è idempotente: non aggiungere retry su timeout o 5xx generici.

## Licenza

Contribuendo accetti che il tuo contributo sia rilasciato con la licenza MIT del progetto.
