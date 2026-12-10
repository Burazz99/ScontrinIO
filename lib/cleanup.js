// lib/cleanup.js
//
// Pulizia dei PDF degli scontrini. Il link firmato scade dopo
// RECEIPT_LINK_TTL_SECONDS, ma il file resterebbe comunque su disco: qui lo
// rimuoviamo quando è più vecchio della durata del link (più un piccolo
// margine), così non si accumulano per sempre documenti legati a un Codice
// Fiscale (minimizzazione dei dati, GDPR).

const fs = require('fs');
const path = require('path');

/**
 * Elimina i file .pdf della cartella più vecchi di maxAgeSeconds.
 * Ignora tutto ciò che non è un PDF (es. .gitkeep) e non scende nelle sottocartelle.
 *
 * @param {string} dir Cartella dei PDF
 * @param {number} maxAgeSeconds Età massima in secondi
 * @param {number} [adesso] Timestamp "corrente" in ms (iniettabile per i test)
 * @returns {{eliminati: string[], errori: {file: string, errore: string}[]}}
 */
function pulisciPdfScaduti(dir, maxAgeSeconds, adesso = Date.now()) {
  const risultato = { eliminati: [], errori: [] };

  let nomi;
  try {
    nomi = fs.readdirSync(dir);
  } catch (e) {
    risultato.errori.push({ file: dir, errore: e.message });
    return risultato;
  }

  for (const nome of nomi) {
    if (path.extname(nome).toLowerCase() !== '.pdf') continue;
    const percorso = path.join(dir, nome);
    try {
      const stat = fs.statSync(percorso);
      if (!stat.isFile()) continue;
      const etaSecondi = (adesso - stat.mtimeMs) / 1000;
      if (etaSecondi > maxAgeSeconds) {
        fs.unlinkSync(percorso);
        risultato.eliminati.push(nome);
      }
    } catch (e) {
      risultato.errori.push({ file: nome, errore: e.message });
    }
  }

  return risultato;
}

/**
 * Avvia la pulizia ora e poi a intervalli regolari. Il timer è "unref":
 * non impedisce al processo di terminare (importante per i test).
 *
 * @returns {NodeJS.Timeout} il timer, per poterlo fermare con clearInterval
 */
function avviaPuliziaPeriodica(dir, maxAgeSeconds, intervalloSecondi = 3600, log = console.log) {
  const esegui = () => {
    const { eliminati, errori } = pulisciPdfScaduti(dir, maxAgeSeconds);
    if (eliminati.length > 0) {
      log(`🧹 Pulizia PDF: rimossi ${eliminati.length} scontrini scaduti`);
    }
    if (errori.length > 0) {
      log(`⚠️  Pulizia PDF: ${errori.length} errori (es. ${errori[0].file}: ${errori[0].errore})`);
    }
  };
  esegui();
  const timer = setInterval(esegui, intervalloSecondi * 1000);
  timer.unref();
  return timer;
}

module.exports = { pulisciPdfScaduti, avviaPuliziaPeriodica };
