# Politica di sicurezza

ScontrinIO è un proof of concept e **non è pronto per la produzione**. I limiti noti sono elencati nel README, sezione "Sicurezza e limiti noti" (ad esempio la chiave della cassa visibile nel browser).

## Segnalare una vulnerabilità

Per favore **non aprire una issue pubblica** per problemi di sicurezza.

- Usa la funzione "Report a vulnerability" della scheda *Security* di questo repository GitHub (Private vulnerability reporting), oppure
- scrivi al maintainer: `[INSERISCI QUI LA TUA EMAIL]`

Indica cosa hai trovato, come riprodurlo e l'impatto che ritieni possibile. Si cerca di rispondere entro qualche giorno; trattandosi di un progetto volontario non ci sono garanzie di tempi.

## Cosa non committare mai

Chiavi API (`IO_API_KEY`, `POS_API_KEY`, `RT_API_KEY`), `RECEIPT_LINK_SECRET`, file `.env`, Codici Fiscali reali o PDF di scontrini reali.
