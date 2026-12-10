require('dotenv').config({ quiet: true });

const express = require('express');
const PDFDocument = require('pdfkit');
const fs = require('fs');
const path = require('path');
const xml2js = require('xml2js');
const rateLimit = require('express-rate-limit');
const { datiEsercente, impostazioniScontrino } = require('./config');
const ioClient = require('./lib/ioClient');
const { richiedeApiKey } = require('./lib/auth');
const receiptLinks = require('./lib/receiptLinks');
const validation = require('./lib/validation');
const { avviaPuliziaPeriodica } = require('./lib/cleanup');

const app = express();
app.use(express.json({ limit: '50kb' })); // limite dimensione payload JSON, difesa base anti-DoS

// --- Rate limiting: difesa di base contro flood e scanner automatici ---
// Nota: store in memoria del processo, va bene per un singolo processo/PoC;
// con più istanze in produzione andrebbe centralizzato (es. Redis).
// I massimi sono sovrascrivibili via .env (RATE_LIMIT_*): utile per demo/test
// di carico, e per i test automatici che emettono molti scontrini di fila.
function limiteDaEnv(nomeVariabile, valoreDefault) {
  const n = parseInt(process.env[nomeVariabile], 10);
  return Number.isInteger(n) && n > 0 ? n : valoreDefault;
}

const limiteGlobale = rateLimit({
  windowMs: 5 * 60 * 1000, // 5 minuti
  max: limiteDaEnv('RATE_LIMIT_GLOBALE_MAX', 300),
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'Troppe richieste da questo indirizzo IP, riprova tra qualche minuto' }
});
app.use(limiteGlobale);

// Limite più stretto sugli endpoint "costosi" (generano un PDF e chiamano
// le API App IO), applicato PRIMA del controllo della API key così da
// rallentare anche i tentativi di indovinare la chiave a forza bruta.
// Due istanze separate (non condivise) perché cassa e webhook RT sono due
// "client" diversi con pattern di traffico diversi: un flood sull'uno non
// deve consumare il budget dell'altro.
function creaLimiteEmissione() {
  return rateLimit({
    windowMs: 60 * 1000, // 1 minuto
    max: limiteDaEnv('RATE_LIMIT_EMISSIONE_MAX', 20),
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, error: 'Troppe emissioni di scontrini in poco tempo, riprova tra qualche secondo' }
  });
}
const limiteEmissioneCassa = creaLimiteEmissione();
const limiteEmissioneRT = creaLimiteEmissione();

const limiteDownloadPdf = rateLimit({
  windowMs: 60 * 1000,
  max: limiteDaEnv('RATE_LIMIT_DOWNLOAD_MAX', 60),
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'Troppi download in poco tempo, riprova tra qualche secondo' }
});

// Serve index.html iniettando la POS_API_KEY in una variabile globale JS,
// così lo script della cassa può autenticarsi verso /api/cassa/emetti senza
// che l'operatore debba configurare nulla. Va PRIMA di express.static, che
// altrimenti servirebbe index.html "as-is" senza l'iniezione.
app.get(['/', '/index.html'], (req, res) => {
  const html = fs.readFileSync(path.join(__dirname, 'public', 'index.html'), 'utf-8');
  const chiavePos = process.env.POS_API_KEY || '';
  const iniettato = html.replace('</head>', `<script>window.__POS_API_KEY__ = ${JSON.stringify(chiavePos)};</script>\n</head>`);
  res.type('html').send(iniettato);
});

app.use(express.static(path.join(__dirname, 'public'))); // asset statici (CSS/JS della cassa)

const PORT = process.env.PORT || 3000;
const BASE_URL = process.env.BASE_URL || `http://localhost:${PORT}`;

// I PDF NON stanno più in public/ (quindi non sono raggiungibili direttamente
// e in modo permanente): stanno in una cartella privata e vengono serviti
// solo tramite /receipts/:token, con link firmati e a scadenza (vedi
// lib/receiptLinks.js).
// RECEIPTS_DIR è sovrascrivibile via .env (utile per i test automatici, che
// non devono scrivere nella cartella vera del progetto).
const RECEIPTS_DIR = process.env.RECEIPTS_DIR
  ? path.resolve(process.env.RECEIPTS_DIR)
  : path.join(__dirname, 'private', 'receipts');
fs.mkdirSync(RECEIPTS_DIR, { recursive: true });

// --- 1. FUNZIONE PER GENERARE IL PDF DELLO SCONTRINO ---

// Contatore progressivo scontrini (in memoria, si azzera al riavvio del server)
let progressivoScontrino = 1000;

function drawDashedLine(doc, y, width) {
  doc.save();
  doc.dash(2, { space: 2 });
  doc.moveTo(20, y).lineTo(20 + width, y).strokeColor('#000000').lineWidth(0.7).stroke();
  doc.undash();
  doc.restore();
}

function drawFakeBarcode(doc, x, y, width, height, seed) {
  // Genera barre di larghezza pseudo-casuale (deterministica sul seed) per un effetto
  // visivo simile a un codice a barre reale, senza pretesa di essere scansionabile
  let cursor = x;
  let s = seed;
  const rand = () => {
    s = (s * 9301 + 49297) % 233280;
    return s / 233280;
  };
  while (cursor < x + width) {
    const barWidth = 0.6 + rand() * 2;
    if (rand() > 0.5) {
      doc.rect(cursor, y, barWidth, height).fill('#000000');
    }
    cursor += barWidth + 0.4;
  }
}

function generaScontrinoPDF(datiScontrino) {
  return new Promise((resolve, reject) => {
    const filename = `scontrino_${Date.now()}.pdf`;
    const filepath = path.join(RECEIPTS_DIR, filename);

    const pageWidth = 220;
    const contentWidth = pageWidth - 40; // margini 20 + 20

    const doc = new PDFDocument({ margin: 20, size: [pageWidth, 500], autoFirstPage: true });
    const stream = fs.createWriteStream(filepath);
    doc.pipe(stream);

    progressivoScontrino += 1;
    const numeroDocumento = datiScontrino.numeroProgressivo || progressivoScontrino;
    const dataFormattata = datiScontrino.data;

    // --- INTESTAZIONE ESERCENTE ---
    doc.font('Helvetica-Bold').fontSize(13).text(datiScontrino.esercente.toUpperCase(), { align: 'center' });
    doc.font('Helvetica').fontSize(7.5)
      .text(datiScontrino.indirizzo, { align: 'center' })
      .text(`P.IVA ${datiScontrino.partitaIva} - Tel. ${datiScontrino.telefono}`, { align: 'center' });

    doc.moveDown(0.6);
    drawDashedLine(doc, doc.y, contentWidth);
    doc.moveDown(0.6);

    doc.font('Helvetica-Bold').fontSize(9).text('DOCUMENTO COMMERCIALE', { align: 'center' });
    doc.font('Helvetica').fontSize(7.5).text('di vendita o prestazione', { align: 'center' });
    doc.moveDown(0.5);

    // --- DATI OPERAZIONE ---
    doc.font('Helvetica').fontSize(7.5);
    doc.text(`Data/Ora: ${dataFormattata}`);
    doc.text(`Doc. N. ${numeroDocumento}  -  Operatore: ${datiScontrino.operatore || impostazioniScontrino.operatoreDefault || '01'}`);
    doc.text(`Matricola RT: ${datiScontrino.idRegistratore}`);

    doc.moveDown(0.5);
    drawDashedLine(doc, doc.y, contentWidth);
    doc.moveDown(0.5);

    // --- INTESTAZIONE COLONNE ---
    const colDescX = 20;
    const colQtyX = 130;
    const colPrezzoX = 155;
    doc.font('Helvetica-Bold').fontSize(7.5);
    doc.text('DESCRIZIONE', colDescX, doc.y, { continued: false });
    doc.text('QT.', colQtyX, doc.y - 9.5);
    doc.text('IMPORTO', colPrezzoX, doc.y - 9.5, { width: contentWidth - (colPrezzoX - colDescX), align: 'right' });
    doc.moveDown(0.3);

    // --- RAGGRUPPAMENTO ARTICOLI PER QUANTITA' (e aliquota IVA) ---
    const raggruppati = {};
    datiScontrino.items.forEach(item => {
      const aliquota = item.aliquotaIva !== undefined && item.aliquotaIva !== null
        ? item.aliquotaIva
        : impostazioniScontrino.aliquotaIvaDefault;
      const key = `${item.nome}__${item.prezzo}__${aliquota}`;
      if (!raggruppati[key]) {
        raggruppati[key] = { nome: item.nome, prezzoUnitario: item.prezzo, aliquotaIva: aliquota, qty: 0 };
      }
      raggruppati[key].qty += 1;
    });

    let totale = 0;
    doc.font('Helvetica').fontSize(7.5);
    Object.values(raggruppati).forEach(item => {
      const importoRiga = item.prezzoUnitario * item.qty;
      totale += importoRiga;

      const yRow = doc.y;
      doc.text(item.nome, colDescX, yRow, { width: colQtyX - colDescX - 4 });
      const yAfterName = doc.y;
      doc.text(String(item.qty), colQtyX, yRow, { width: colPrezzoX - colQtyX - 4 });
      doc.text(`€ ${importoRiga.toFixed(2)}`, colPrezzoX, yRow, { width: contentWidth - (colPrezzoX - colDescX), align: 'right' });

      if (item.qty > 1) {
        doc.font('Helvetica').fontSize(6.5).fillColor('#555555')
          .text(`  (€ ${item.prezzoUnitario.toFixed(2)} x ${item.qty}, IVA ${item.aliquotaIva}%)`, colDescX, yAfterName)
          .fillColor('#000000').fontSize(7.5);
      } else {
        doc.font('Helvetica').fontSize(6.5).fillColor('#555555')
          .text(`  (IVA ${item.aliquotaIva}%)`, colDescX, yAfterName)
          .fillColor('#000000').fontSize(7.5);
      }
      doc.moveDown(0.15);
    });

    doc.moveDown(0.3);
    drawDashedLine(doc, doc.y, contentWidth);
    doc.moveDown(0.4);

    // --- RIEPILOGO IVA (una riga per ogni aliquota effettivamente usata) ---
    const riepilogoPerAliquota = {};
    Object.values(raggruppati).forEach(item => {
      const importoRiga = item.prezzoUnitario * item.qty;
      const aliquotaFrazione = item.aliquotaIva / 100;
      const imponibileRiga = aliquotaFrazione > 0 ? importoRiga / (1 + aliquotaFrazione) : importoRiga;
      const impostaRiga = importoRiga - imponibileRiga;
      if (!riepilogoPerAliquota[item.aliquotaIva]) {
        riepilogoPerAliquota[item.aliquotaIva] = { imponibile: 0, imposta: 0 };
      }
      riepilogoPerAliquota[item.aliquotaIva].imponibile += imponibileRiga;
      riepilogoPerAliquota[item.aliquotaIva].imposta += impostaRiga;
    });

    doc.font('Helvetica').fontSize(7.5);
    doc.text('Riepilogo IVA', colDescX, doc.y);
    Object.keys(riepilogoPerAliquota).sort((a, b) => a - b).forEach(aliquota => {
      const { imponibile, imposta } = riepilogoPerAliquota[aliquota];
      doc.text(`Imponibile (IVA ${aliquota}%)`, colDescX, doc.y, { continued: true, width: colPrezzoX - colDescX });
      doc.text(`€ ${imponibile.toFixed(2)}`, { align: 'right' });
      doc.text(`Imposta (IVA ${aliquota}%)`, colDescX, doc.y, { continued: true, width: colPrezzoX - colDescX });
      doc.text(`€ ${imposta.toFixed(2)}`, { align: 'right' });
    });

    doc.moveDown(0.4);
    drawDashedLine(doc, doc.y, contentWidth);
    doc.moveDown(0.4);

    // --- TOTALE ---
    doc.font('Helvetica-Bold').fontSize(11);
    doc.text('TOTALE', colDescX, doc.y, { continued: true, width: colPrezzoX - colDescX });
    doc.text(`€ ${totale.toFixed(2)}`, { align: 'right' });

    doc.moveDown(0.3);
    doc.font('Helvetica').fontSize(7.5);
    const metodoPagamento = datiScontrino.metodoPagamento || impostazioniScontrino.metodoPagamentoDefault;
    doc.text(`Pagamento: ${metodoPagamento}`, { align: 'left' });

    // --- CAMPI PERSONALIZZATI (etichetta/valore liberi, es. tavolo, note, riferimento ordine) ---
    if (Array.isArray(datiScontrino.campiPersonalizzati) && datiScontrino.campiPersonalizzati.length > 0) {
      doc.moveDown(0.4);
      drawDashedLine(doc, doc.y, contentWidth);
      doc.moveDown(0.4);
      doc.font('Helvetica').fontSize(7.5);
      datiScontrino.campiPersonalizzati.forEach(campo => {
        doc.text(`${campo.etichetta}: `, colDescX, doc.y, { continued: true });
        doc.font('Helvetica-Bold').text(campo.valore);
        doc.font('Helvetica');
      });
    }

    doc.moveDown(0.5);
    drawDashedLine(doc, doc.y, contentWidth);
    doc.moveDown(0.5);

    // --- NOTA LOTTERIA / VALIDITA' FISCALE ---
    doc.font('Helvetica').fontSize(6.5).fillColor('#333333')
      .text('Documento commerciale emesso ai sensi del D.M. 30/06/2020, valido ai fini fiscali e per la partecipazione alla Lotteria degli Scontrini se richiesto codice lotteria.', {
        align: 'center'
      })
      .fillColor('#000000');

    doc.moveDown(0.5);

    // --- CODICE A BARRE SIMULATO ---
    const barcodeHeight = 28;
    const barcodeY = doc.y;
    drawFakeBarcode(doc, 20, barcodeY, contentWidth, barcodeHeight, numeroDocumento);
    doc.y = barcodeY + barcodeHeight + 4; // i rect non avanzano doc.y automaticamente
    doc.font('Helvetica').fontSize(7)
      .text(`*${numeroDocumento}-${datiScontrino.idRegistratore}*`, 20, doc.y, { width: contentWidth, align: 'center' });

    doc.moveDown(0.6);
    drawDashedLine(doc, doc.y, contentWidth);
    doc.moveDown(0.5);

    doc.font('Helvetica-Oblique').fontSize(8).text('Grazie e arrivederci!', { align: 'center' });

    doc.end();
    stream.on('finish', () => resolve(filename));
    stream.on('error', reject);
  });
}


// Costruisce il testo markdown della notifica, garantendo il minimo di 80 caratteri
// richiesto dalle API App IO (vedi lib/ioClient.js) anche per scontrini brevi.
function costruisciMarkdownScontrino(esercente, totale, pdfUrlAssoluto) {
  return [
    `Hai ricevuto un nuovo scontrino digitale da **${esercente}**.`,
    ``,
    `Totale pagato: **€ ${totale.toFixed(2)}**`,
    ``,
    `Il documento commerciale è stato emesso ai sensi del D.M. 30/06/2020 ed ha piena validità fiscale.`,
    ``,
    `[Scarica il tuo scontrino in PDF](${pdfUrlAssoluto})`
  ].join('\n');
}

// Genera il file PDF e restituisce il link firmato a scadenza (/receipts/:token)
// pronto da inserire nella notifica App IO. Centralizza la logica usata sia
// dall'endpoint cassa sia dal webhook RT.
async function generaScontrinoELink(datiScontrino) {
  const filename = await generaScontrinoPDF(datiScontrino);
  const token = receiptLinks.generaLinkToken(filename);
  const pdfUrlRelativo = `/receipts/${token}`;
  return { pdfUrlRelativo, pdfUrlAssoluto: `${BASE_URL}${pdfUrlRelativo}` };
}

// --- 2. API DELLA CASSA (Riceve comando dall'interfaccia) ---
app.post('/api/cassa/emetti', limiteEmissioneCassa, richiedeApiKey('POS_API_KEY'), async (req, res) => {
  const { codiceFiscale, items, metodoPagamento, campiPersonalizzati, operatore } = req.body;

  if (!codiceFiscale) {
    return res.status(400).json({ success: false, error: 'Codice Fiscale mancante' });
  }
  if (!validation.validaCodiceFiscale(codiceFiscale)) {
    return res.status(400).json({ success: false, error: 'Codice Fiscale non valido (formato atteso: 16 caratteri alfanumerici)' });
  }
  const erroreCarrello = validation.validaItemsCassa(items);
  if (erroreCarrello) {
    return res.status(400).json({ success: false, error: erroreCarrello });
  }
  if (metodoPagamento !== undefined && !validation.validaMetodoPagamento(metodoPagamento)) {
    return res.status(400).json({ success: false, error: `Metodo di pagamento non valido (stringa non vuota, max ${validation.LIMITI.MAX_LUNGHEZZA_METODO_PAGAMENTO} caratteri)` });
  }
  const erroreCampi = validation.validaCampiPersonalizzati(campiPersonalizzati);
  if (erroreCampi) {
    return res.status(400).json({ success: false, error: erroreCampi });
  }

  // Converte gli articoli del carrello (name/price/qty/aliquotaIva) nel formato
  // atteso dal PDF (nome/prezzo/aliquotaIva), espandendo per quantità così ogni
  // riga del carrello genera una o più righe di scontrino
  const articoliScontrino = [];
  items.forEach(item => {
    const qty = item.qty && item.qty > 0 ? item.qty : 1;
    for (let i = 0; i < qty; i++) {
      articoliScontrino.push({ nome: item.name, prezzo: item.price, aliquotaIva: item.aliquotaIva });
    }
  });

  const totaleReale = articoliScontrino.reduce((sum, item) => sum + item.prezzo, 0);

  const datiScontrino = {
    ...datiEsercente,
    data: new Date().toLocaleString('it-IT'),
    items: articoliScontrino,
    metodoPagamento,
    campiPersonalizzati,
    operatore
  };

  try {
    // Genera fisicamente il file PDF e il link firmato a scadenza
    const { pdfUrlRelativo, pdfUrlAssoluto } = await generaScontrinoELink(datiScontrino);

    // Invia la notifica tramite le API App IO (reali o simulate, vedi lib/ioClient.js)
    const esitoIO = await ioClient.inviaMessaggio(codiceFiscale, {
      subject: `Scontrino Elettronico - ${datiScontrino.esercente}`,
      markdown: costruisciMarkdownScontrino(datiScontrino.esercente, totaleReale, pdfUrlAssoluto)
    });

    res.json({ success: true, pdfUrl: pdfUrlRelativo, totale: totaleReale, io: esitoIO });
  } catch (error) {
    console.error(error);
    if (error instanceof ioClient.IOClientError) {
      return res.status(error.status || 502).json({ success: false, error: error.message, dettagli: error.dettagli });
    }
    res.status(500).json({ success: false, error: error.message || 'Errore interno' });
  }
});


// --- 2bis. WEBHOOK DI CHIUSURA SCONTRINO DA REGISTRATORE TELEMATICO (RT) ---
//
// In produzione i dati dell'esercente NON arrivano da config.js: arrivano nel
// payload che l'RT (o il gestionale cassa collegato all'RT) invia a chiusura
// scontrino avvenuta. Questo endpoint simula quel webhook.
//
// Il Codice Fiscale del cliente non è noto all'RT: viene raccolto dal software
// di cassa al momento della vendita (es. tramite scansione Tessera Sanitaria)
// e incluso nello stesso payload di chiusura, come previsto nello scenario
// "Integrazione via Software Cassa" descritto nel README.
//
// Esempio di payload XML atteso (il formato reale varia da produttore a
// produttore - Epson, Custom, RCH, ecc. - questo è un formato di esempio):
//
// <ChiusuraScontrino>
//   <Esercente>
//     <RagioneSociale>BAR PASTICCERIA ROMA</RagioneSociale>
//     <Indirizzo>Via Roma, 12 - 00100 Roma (RM)</Indirizzo>
//     <PartitaIva>01234567890</PartitaIva>
//     <Telefono>06 1234567</Telefono>
//   </Esercente>
//   <Dispositivo>
//     <MatricolaRT>RT99AZ881234</MatricolaRT>
//   </Dispositivo>
//   <Documento>
//     <NumeroProgressivo>4521</NumeroProgressivo>
//     <DataOra>06/08/2026 10:15:00</DataOra>
//   </Documento>
//   <Cliente>
//     <CodiceFiscale>RSSMRA80A01H501U</CodiceFiscale>
//   </Cliente>
//   <Articoli>
//     <Articolo>
//       <Descrizione>Caffè Espresso</Descrizione>
//       <Quantita>2</Quantita>
//       <PrezzoUnitario>1.20</PrezzoUnitario>
//       <AliquotaIva>10</AliquotaIva>   <!-- opzionale, percentuale. Default: config.js -->
//     </Articolo>
//   </Articoli>
//   <MetodoPagamento>CARTA</MetodoPagamento>  <!-- opzionale. Default: config.js -->
//   <CampiPersonalizzati>                      <!-- opzionale, testo libero -->
//     <Campo><Etichetta>Tavolo</Etichetta><Valore>12</Valore></Campo>
//   </CampiPersonalizzati>
// </ChiusuraScontrino>

app.post('/api/rt/notifica-chiusura', limiteEmissioneRT, richiedeApiKey('RT_API_KEY'), express.text({ type: ['application/xml', 'text/xml'], limit: '100kb' }), async (req, res) => {
  try {
    const xmlBody = req.body;
    if (!xmlBody || typeof xmlBody !== 'string') {
      return res.status(400).json({ success: false, error: 'Payload XML mancante o Content-Type errato (attesi application/xml o text/xml)' });
    }

    // Un XML malformato è un errore del chiamante (400), non un guasto del server (500)
    let parsed;
    try {
      parsed = await xml2js.parseStringPromise(xmlBody, { explicitArray: false, trim: true });
    } catch (erroreParsing) {
      return res.status(400).json({ success: false, error: 'XML non valido: impossibile interpretare il payload' });
    }
    const chiusura = parsed && parsed.ChiusuraScontrino;
    if (!chiusura) {
      return res.status(400).json({ success: false, error: 'Struttura XML non riconosciuta: elemento root <ChiusuraScontrino> mancante' });
    }

    const esercenteXml = chiusura.Esercente;
    const dispositivoXml = chiusura.Dispositivo;
    const documentoXml = chiusura.Documento;
    const clienteXml = chiusura.Cliente;
    let articoliXml = chiusura.Articoli && chiusura.Articoli.Articolo;

    if (!esercenteXml || !dispositivoXml || !documentoXml || !clienteXml || !articoliXml) {
      return res.status(400).json({ success: false, error: 'Campi obbligatori mancanti nel payload (Esercente, Dispositivo, Documento, Cliente, Articoli)' });
    }

    // Se c'è un solo articolo, xml2js lo restituisce come oggetto singolo invece che array
    if (!Array.isArray(articoliXml)) {
      articoliXml = [articoliXml];
    }

    const codiceFiscale = clienteXml.CodiceFiscale;
    if (!codiceFiscale) {
      return res.status(400).json({ success: false, error: 'Codice Fiscale cliente mancante nel payload' });
    }
    if (!validation.validaCodiceFiscale(codiceFiscale)) {
      return res.status(400).json({ success: false, error: 'Codice Fiscale cliente non valido (formato atteso: 16 caratteri alfanumerici)' });
    }

    const erroreEsercente = validation.validaEsercenteRT(esercenteXml);
    if (erroreEsercente) {
      return res.status(400).json({ success: false, error: erroreEsercente });
    }
    if (articoliXml.length > validation.LIMITI.MAX_ARTICOLI_CARRELLO) {
      return res.status(400).json({ success: false, error: `Troppe righe articolo nel payload (massimo ${validation.LIMITI.MAX_ARTICOLI_CARRELLO})` });
    }
    for (const art of articoliXml) {
      const erroreArticolo = validation.validaArticoloRT(art);
      if (erroreArticolo) {
        return res.status(400).json({ success: false, error: erroreArticolo });
      }
    }

    // Campi opzionali: metodo di pagamento e campi personalizzati liberi.
    // xml2js restituisce <Campo> come array solo se ce n'è più di uno.
    const metodoPagamentoXml = chiusura.MetodoPagamento;
    if (metodoPagamentoXml !== undefined && !validation.validaMetodoPagamento(metodoPagamentoXml)) {
      return res.status(400).json({ success: false, error: `MetodoPagamento non valido (stringa non vuota, max ${validation.LIMITI.MAX_LUNGHEZZA_METODO_PAGAMENTO} caratteri)` });
    }

    let campiPersonalizzati;
    const campiXml = chiusura.CampiPersonalizzati && chiusura.CampiPersonalizzati.Campo;
    if (campiXml) {
      const listaCampi = Array.isArray(campiXml) ? campiXml : [campiXml];
      campiPersonalizzati = listaCampi.map(c => ({ etichetta: c.Etichetta, valore: c.Valore }));
      const erroreCampi = validation.validaCampiPersonalizzati(campiPersonalizzati);
      if (erroreCampi) {
        return res.status(400).json({ success: false, error: erroreCampi });
      }
    }

    // Espande gli articoli per quantità, stesso formato usato da generaScontrinoPDF
    const articoliScontrino = [];
    articoliXml.forEach(art => {
      const qty = parseInt(art.Quantita, 10);
      const prezzo = parseFloat(art.PrezzoUnitario);
      const aliquotaIva = art.AliquotaIva !== undefined ? parseFloat(art.AliquotaIva) : undefined;
      for (let i = 0; i < qty; i++) {
        articoliScontrino.push({ nome: art.Descrizione, prezzo, aliquotaIva });
      }
    });

    const totaleReale = articoliScontrino.reduce((sum, item) => sum + item.prezzo, 0);

    // I dati dell'esercente arrivano interamente dal payload RT, non da config.js
    const datiScontrino = {
      esercente: esercenteXml.RagioneSociale,
      indirizzo: esercenteXml.Indirizzo,
      partitaIva: esercenteXml.PartitaIva,
      telefono: esercenteXml.Telefono,
      idRegistratore: dispositivoXml.MatricolaRT,
      numeroProgressivo: documentoXml.NumeroProgressivo,
      data: documentoXml.DataOra || new Date().toLocaleString('it-IT'),
      items: articoliScontrino,
      metodoPagamento: metodoPagamentoXml,
      campiPersonalizzati
    };

    const { pdfUrlRelativo, pdfUrlAssoluto } = await generaScontrinoELink(datiScontrino);

    const esitoIO = await ioClient.inviaMessaggio(codiceFiscale, {
      subject: `Scontrino Elettronico - ${datiScontrino.esercente}`,
      markdown: costruisciMarkdownScontrino(datiScontrino.esercente, totaleReale, pdfUrlAssoluto)
    });

    res.json({ success: true, pdfUrl: pdfUrlRelativo, totale: totaleReale, numeroDocumento: datiScontrino.numeroProgressivo, io: esitoIO });
  } catch (error) {
    console.error('Errore elaborazione webhook RT:', error);
    if (error instanceof ioClient.IOClientError) {
      return res.status(error.status || 502).json({ success: false, error: error.message, dettagli: error.dettagli });
    }
    res.status(500).json({ success: false, error: error.message || 'Errore durante l\'elaborazione della notifica di chiusura' });
  }
});


// --- 2ter. DOWNLOAD DEL PDF TRAMITE LINK FIRMATO A SCADENZA ---
//
// Non c'è più un file statico raggiungibile direttamente: il PDF si scarica
// solo passando da qui, con un token che incorpora scadenza e firma HMAC
// (vedi lib/receiptLinks.js). Un link scaduto o manomesso viene rifiutato.
app.get('/receipts/:token', limiteDownloadPdf, (req, res) => {
  const risultato = receiptLinks.verificaLinkToken(req.params.token);

  if (!risultato.valido) {
    const status = risultato.scaduto ? 410 : 404;
    return res.status(status).json({ success: false, error: risultato.errore });
  }

  const filePath = path.join(RECEIPTS_DIR, risultato.filename);
  if (!fs.existsSync(filePath)) {
    return res.status(404).json({ success: false, error: 'File non trovato (potrebbe essere già stato rimosso dal server)' });
  }

  res.type('application/pdf');
  res.setHeader('Content-Disposition', 'inline; filename="scontrino.pdf"');
  fs.createReadStream(filePath).pipe(res);
});

// --- 3. DIAGNOSTICA: modalità di funzionamento dell'integrazione App IO ---
app.get('/api/io/status', richiedeApiKey('POS_API_KEY'), (req, res) => {
  res.json({
    modalitaReale: ioClient.MODALITA_REALE,
    baseUrl: ioClient.IO_API_BASE_URL,
    nota: ioClient.MODALITA_REALE
      ? 'Le notifiche vengono inviate realmente tramite le API App IO configurate in .env'
      : 'IO_API_KEY non configurata: le notifiche sono SIMULATE (loggate su console, nessuna chiamata esterna)'
  });
});

// Endpoint di comodo per interrogare lo stato di un messaggio già inviato
// (disponibile solo in modalità reale, con IO_API_KEY configurata)
app.get('/api/io/messaggi/:cf/:id', richiedeApiKey('POS_API_KEY'), async (req, res) => {
  try {
    const dati = await ioClient.statoMessaggio(req.params.cf, req.params.id);
    res.json(dati);
  } catch (error) {
    if (error instanceof ioClient.IOClientError) {
      return res.status(error.status || 502).json({ success: false, error: error.message, dettagli: error.dettagli });
    }
    res.status(500).json({ success: false, error: 'Errore interno' });
  }
});


// Avvio del server, solo se il file viene lanciato direttamente (npm start).
// Quando viene importato (es. dai test con supertest) esporta soltanto "app",
// senza aprire porte né avviare timer.
function avviaServer() {
  return app.listen(PORT, () => {
  console.log(`✅ Sistema POS e Server avviati!`);
  console.log(`👉 Apri il browser all'indirizzo: ${BASE_URL}`);
  console.log(
    ioClient.MODALITA_REALE
      ? `🔐 Integrazione App IO: modalità REALE (${ioClient.IO_API_BASE_URL})`
      : `🧪 Integrazione App IO: modalità SIMULAZIONE (nessuna IO_API_KEY in .env — imposta IO_API_KEY per usare la sandbox/produzione reale)`
  );
  if (!process.env.POS_API_KEY) {
    console.warn('⚠️  POS_API_KEY non impostata in .env: /api/cassa/emetti e gli endpoint di diagnostica risponderanno 500 (bloccati per sicurezza)');
  }
  if (!process.env.RT_API_KEY) {
    console.warn('⚠️  RT_API_KEY non impostata in .env: /api/rt/notifica-chiusura risponderà 500 (bloccato per sicurezza)');
  }
  if (!process.env.RECEIPT_LINK_SECRET) {
    console.warn('⚠️  RECEIPT_LINK_SECRET non impostata in .env: la generazione dei link ai PDF fallirà (500) finché non viene configurata');
  }

  // Pulizia periodica dei PDF scaduti: il file viene tenuto per la durata del
  // link + 1 ora di margine (RECEIPT_RETENTION_SECONDS per cambiarlo).
  const conservazioneSecondi = parseInt(process.env.RECEIPT_RETENTION_SECONDS, 10) > 0
    ? parseInt(process.env.RECEIPT_RETENTION_SECONDS, 10)
    : receiptLinks.TTL_SECONDS_DEFAULT + 3600;
  avviaPuliziaPeriodica(RECEIPTS_DIR, conservazioneSecondi);
  });
}

if (require.main === module) {
  avviaServer();
}

module.exports = app;