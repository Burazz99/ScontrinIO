// config.js
// Dati anagrafici e fiscali dell'esercente.
//
// In produzione questi valori NON vanno scritti qui a mano: questo file è pensato
// per essere sostituito da una delle seguenti fonti, a seconda dello scenario:
//
// 1) SINGOLO ESERCENTE (un solo punto vendita)
//    -> Sostituire i valori sotto con variabili d'ambiente lette da un file .env
//       (es. con il pacchetto "dotenv"), per evitare di committare dati reali nel
//       repository. Esempio:
//         esercente: process.env.ESERCENTE_RAGIONE_SOCIALE
//
// 2) MULTI-TENANT (più negozi/licenze sullo stesso backend)
//    -> Questi dati vanno letti da un database, associati all'account/licenza
//       che sta effettuando la chiamata (es. tramite un identificativo di
//       negozio passato nella richiesta o ricavato dal token di autenticazione).
//
// 3) INTEGRAZIONE CON REGISTRATORE TELEMATICO (RT) FISICO
//    -> Molti RT includono già questi dati (matricola, P.IVA) nel messaggio XML
//       di chiusura scontrino. In quel caso il backend leggerebbe i dati
//       direttamente da lì invece che da una configurazione statica.

const datiEsercente = {
  esercente: 'BAR PASTICCERIA ROMA',
  indirizzo: 'Via Roma, 12 - 00100 Roma (RM)',
  partitaIva: '01234567890',
  telefono: '06 1234567',
  idRegistratore: 'RT99AZ881234'
};

// Valori di default usati quando la cassa (o il webhook RT) non specifica
// esplicitamente un'aliquota IVA o un metodo di pagamento per uno scontrino/
// articolo. Personalizzabili senza toccare la logica di generazione del PDF.
const impostazioniScontrino = {
  aliquotaIvaDefault: 15, // percentuale, es. 15 = 15%. Aliquote italiane comuni: 4, 5, 10, 22
  metodoPagamentoDefault: 'CONTANTE',
  operatoreDefault: '01'
};

module.exports = { datiEsercente, impostazioniScontrino };
