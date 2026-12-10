// test/integration/server.test.js
//
// Test delle rotte Express con supertest, in modalità simulazione App IO
// (nessuna IO_API_KEY): non fanno chiamate di rete. I test che coinvolgono le
// chiamate HTTP verso App IO sono in ioClient.test.js (con nock).

const fs = require('fs');
const path = require('path');
const request = require('supertest');
const { caricaApp, CHIAVI_DI_TEST } = require('../helpers/loadApp');

const CF_TEST = 'AAAAAA00A00A000A';

const carrelloValido = () => ({
  codiceFiscale: CF_TEST,
  items: [{ name: 'Caffè Espresso', price: 1.2, qty: 2 }]
});

const xmlRT = (extra = {}) => `<ChiusuraScontrino>
  <Esercente>
    <RagioneSociale>${extra.ragioneSociale || 'BAR TEST'}</RagioneSociale>
    <Indirizzo>Via Test 1</Indirizzo>
    <PartitaIva>${extra.partitaIva || '12345678901'}</PartitaIva>
    <Telefono>0612345678</Telefono>
  </Esercente>
  <Dispositivo><MatricolaRT>RT000</MatricolaRT></Dispositivo>
  <Documento><NumeroProgressivo>7</NumeroProgressivo><DataOra>03/09/2026 09:30:00</DataOra></Documento>
  <Cliente><CodiceFiscale>${extra.codiceFiscale || CF_TEST}</CodiceFiscale></Cliente>
  <Articoli>
    <Articolo>
      <Descrizione>Caffè</Descrizione><Quantita>2</Quantita><PrezzoUnitario>1.20</PrezzoUnitario>
      ${extra.aliquotaIva ? `<AliquotaIva>${extra.aliquotaIva}</AliquotaIva>` : ''}
    </Articolo>
  </Articoli>
  ${extra.metodoPagamento ? `<MetodoPagamento>${extra.metodoPagamento}</MetodoPagamento>` : ''}
  ${extra.campi ? `<CampiPersonalizzati>${extra.campi}</CampiPersonalizzati>` : ''}
</ChiusuraScontrino>`;

// superagent non bufferizza di default i contenuti binari come application/pdf
const comeBuffer = (req) => req.buffer(true).parse((res, callback) => {
  const pezzi = [];
  res.on('data', p => pezzi.push(p));
  res.on('end', () => callback(null, Buffer.concat(pezzi)));
});

describe('rotte del server (modalità simulazione App IO)', () => {
  let ctx;

  beforeEach(() => {
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    ctx = caricaApp();
  });

  afterEach(() => {
    ctx.pulisci();
    jest.restoreAllMocks();
  });

  describe('GET / (interfaccia cassa)', () => {
    test('serve la pagina iniettando la POS_API_KEY e i controlli di personalizzazione', async () => {
      const res = await request(ctx.app).get('/');
      expect(res.status).toBe(200);
      expect(res.type).toMatch(/html/);
      expect(res.text).toContain(`window.__POS_API_KEY__ = "${CHIAVI_DI_TEST.POS_API_KEY}"`);
      expect(res.text).toContain('id="payment-method"');
      expect(res.text).toContain('id="custom-fields-list"');
    });

    test('non inietta mai la chiave RT né il segreto dei link', async () => {
      const res = await request(ctx.app).get('/');
      expect(res.text).not.toContain(CHIAVI_DI_TEST.RT_API_KEY);
      expect(res.text).not.toContain(CHIAVI_DI_TEST.RECEIPT_LINK_SECRET);
    });

    test('serve gli asset statici (script.js, style.css)', async () => {
      expect((await request(ctx.app).get('/script.js')).status).toBe(200);
      expect((await request(ctx.app).get('/style.css')).status).toBe(200);
    });

    test('non espone la cartella dei PDF né file fuori da public/', async () => {
      expect((await request(ctx.app).get('/receipts/')).status).toBe(404);
      expect((await request(ctx.app).get('/private/receipts/')).status).toBe(404);
      expect((await request(ctx.app).get('/server.js')).status).toBe(404);
      expect((await request(ctx.app).get('/.env')).status).toBe(404);
    });
  });

  describe('POST /api/cassa/emetti — autenticazione', () => {
    test('senza X-API-Key risponde 401', async () => {
      const res = await request(ctx.app).post('/api/cassa/emetti').send(carrelloValido());
      expect(res.status).toBe(401);
      expect(res.body.success).toBe(false);
    });

    test('con chiave errata risponde 401', async () => {
      const res = await request(ctx.app).post('/api/cassa/emetti').set('X-API-Key', 'sbagliata').send(carrelloValido());
      expect(res.status).toBe(401);
    });

    test('la chiave RT non vale sull\'endpoint cassa (chiavi isolate)', async () => {
      const res = await request(ctx.app).post('/api/cassa/emetti').set('X-API-Key', CHIAVI_DI_TEST.RT_API_KEY).send(carrelloValido());
      expect(res.status).toBe(401);
    });

    test('con POS_API_KEY non configurata l\'endpoint resta bloccato (500, fail-closed)', async () => {
      ctx.pulisci();
      ctx = caricaApp({ POS_API_KEY: undefined });
      const res = await request(ctx.app).post('/api/cassa/emetti').set('X-API-Key', 'qualsiasi').send(carrelloValido());
      expect(res.status).toBe(500);
      expect(res.body.error).toMatch(/POS_API_KEY/);
    });
  });

  describe('POST /api/cassa/emetti — emissione', () => {
    const emetti = (body) => request(ctx.app).post('/api/cassa/emetti').set('X-API-Key', CHIAVI_DI_TEST.POS_API_KEY).send(body);

    test('emette lo scontrino: 200, totale corretto, invio App IO simulato', async () => {
      const res = await emetti(carrelloValido());
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.totale).toBeCloseTo(2.4, 2);
      expect(res.body.io.simulato).toBe(true);
      expect(res.body.pdfUrl).toMatch(/^\/receipts\/[\w-]+\.[\w-]+$/);
    });

    test('il PDF generato è scaricabile dal link firmato e finisce nella cartella privata', async () => {
      const emissione = await emetti(carrelloValido());
      expect(fs.readdirSync(ctx.receiptsDir).filter(f => f.endsWith('.pdf'))).toHaveLength(1);

      const download = await comeBuffer(request(ctx.app).get(emissione.body.pdfUrl));
      expect(download.status).toBe(200);
      expect(download.headers['content-type']).toMatch(/application\/pdf/);
      expect(download.body.subarray(0, 4).toString()).toBe('%PDF');
    });

    test('il link contenuto nel messaggio App IO è lo stesso restituito alla cassa', async () => {
      const res = await emetti(carrelloValido());
      const loggato = console.log.mock.calls.map(c => c.join(' ')).join('\n');
      expect(loggato).toContain(res.body.pdfUrl);
    });

    test('somma correttamente più articoli, quantità e aliquote IVA diverse', async () => {
      const res = await emetti({
        codiceFiscale: CF_TEST,
        items: [
          { name: 'Caffè Espresso', price: 1.2, qty: 2, aliquotaIva: 10 },
          { name: 'Panino', price: 4.5, qty: 1, aliquotaIva: 10 },
          { name: 'Libro Ricette', price: 15, qty: 1, aliquotaIva: 4 },
          { name: 'Servizio Wifi', price: 2, qty: 1, aliquotaIva: 22 }
        ],
        metodoPagamento: 'CARTA DI CREDITO',
        operatore: 'Marco',
        campiPersonalizzati: [{ etichetta: 'Tavolo', valore: '12' }, { etichetta: 'Cameriere', valore: 'Marco' }]
      });
      expect(res.status).toBe(200);
      expect(res.body.totale).toBeCloseTo(23.9, 2);
    });

    test('uno scontrino "vecchio stile" senza campi di personalizzazione funziona ancora', async () => {
      const res = await emetti({ codiceFiscale: CF_TEST, items: [{ name: 'Caffè', price: 1.2 }] });
      expect(res.status).toBe(200);
      expect(res.body.totale).toBeCloseTo(1.2, 2);
    });

    test('ogni emissione produce un PDF e un link diversi', async () => {
      const a = await emetti(carrelloValido());
      const b = await emetti(carrelloValido());
      expect(a.body.pdfUrl).not.toBe(b.body.pdfUrl);
    });

    test('senza RECEIPT_LINK_SECRET l\'emissione fallisce in modo esplicito (500)', async () => {
      ctx.pulisci();
      ctx = caricaApp({ RECEIPT_LINK_SECRET: undefined });
      const res = await emetti(carrelloValido());
      expect(res.status).toBe(500);
      expect(res.body.error).toMatch(/RECEIPT_LINK_SECRET/);
    });

    test('il Codice Fiscale non compare in chiaro nei log', async () => {
      await emetti(carrelloValido());
      const tuttiILog = [...console.log.mock.calls, ...console.error.mock.calls, ...console.warn.mock.calls]
        .map(c => c.join(' ')).join('\n');
      expect(tuttiILog).not.toContain(CF_TEST);
    });
  });

  describe('POST /api/cassa/emetti — validazione input', () => {
    const emetti = (body) => request(ctx.app).post('/api/cassa/emetti').set('X-API-Key', CHIAVI_DI_TEST.POS_API_KEY).send(body);
    const conItems = (items, extra = {}) => ({ codiceFiscale: CF_TEST, items, ...extra });

    test.each([
      ['Codice Fiscale mancante', { items: [{ name: 'Caffè', price: 1, qty: 1 }] }, /Codice Fiscale mancante/],
      ['Codice Fiscale con formato errato', { codiceFiscale: 'CIAO123', items: [{ name: 'Caffè', price: 1, qty: 1 }] }, /Codice Fiscale non valido/],
      ['carrello vuoto', conItems([]), /Carrello/],
      ['carrello non array', conItems('non un array'), /Carrello/],
      ['nome articolo vuoto', conItems([{ name: '', price: 1, qty: 1 }]), /Nome articolo/],
      ['prezzo fuori range', conItems([{ name: 'Caffè', price: 999999, qty: 1 }]), /Prezzo/],
      ['prezzo negativo', conItems([{ name: 'Caffè', price: -3, qty: 1 }]), /Prezzo/],
      ['quantità negativa', conItems([{ name: 'Caffè', price: 1, qty: -5 }]), /Quantità/],
      ['quantità non intera', conItems([{ name: 'Caffè', price: 1, qty: 1.5 }]), /Quantità/],
      ['aliquota IVA fuori range', conItems([{ name: 'Caffè', price: 1, qty: 1, aliquotaIva: 150 }]), /Aliquota IVA/],
      ['metodo di pagamento vuoto', conItems([{ name: 'Caffè', price: 1, qty: 1 }], { metodoPagamento: '' }), /Metodo di pagamento/],
      ['campi personalizzati non array', conItems([{ name: 'Caffè', price: 1, qty: 1 }], { campiPersonalizzati: 'no' }), /campiPersonalizzati/],
      ['campo personalizzato con etichetta vuota', conItems([{ name: 'Caffè', price: 1, qty: 1 }], { campiPersonalizzati: [{ etichetta: '', valore: 'x' }] }), /Etichetta/]
    ])('rifiuta con 400: %s', async (_nome, body, messaggio) => {
      const res = await emetti(body);
      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
      expect(res.body.error).toMatch(messaggio);
    });

    test('rifiuta con 400 un carrello con troppi articoli', async () => {
      const items = Array.from({ length: 51 }, (_, i) => ({ name: `Articolo ${i}`, price: 1, qty: 1 }));
      const res = await emetti(conItems(items));
      expect(res.status).toBe(400);
    });

    test('non genera nessun PDF quando la validazione fallisce', async () => {
      await emetti(conItems([]));
      expect(fs.readdirSync(ctx.receiptsDir).filter(f => f.endsWith('.pdf'))).toHaveLength(0);
    });

    test('rifiuta con 413 un corpo JSON troppo grande', async () => {
      const enorme = { codiceFiscale: CF_TEST, items: [{ name: 'x'.repeat(60 * 1024), price: 1, qty: 1 }] };
      const res = await emetti(enorme);
      expect(res.status).toBe(413);
    });
  });

  describe('POST /api/rt/notifica-chiusura', () => {
    const inviaXml = (xml, chiave = CHIAVI_DI_TEST.RT_API_KEY, contentType = 'application/xml') => {
      const req = request(ctx.app).post('/api/rt/notifica-chiusura').set('Content-Type', contentType);
      if (chiave) req.set('X-API-Key', chiave);
      return req.send(xml);
    };

    test('senza X-API-Key risponde 401', async () => {
      expect((await inviaXml(xmlRT(), null)).status).toBe(401);
    });

    test('la chiave POS non vale sul webhook RT', async () => {
      expect((await inviaXml(xmlRT(), CHIAVI_DI_TEST.POS_API_KEY)).status).toBe(401);
    });

    test('con RT_API_KEY non configurata il webhook resta bloccato (500, fail-closed)', async () => {
      ctx.pulisci();
      ctx = caricaApp({ RT_API_KEY: undefined });
      expect((await inviaXml(xmlRT(), 'qualsiasi')).status).toBe(500);
    });

    test('payload valido: 200, PDF generato, numero documento letto dall\'XML', async () => {
      const res = await inviaXml(xmlRT());
      expect(res.status).toBe(200);
      expect(res.body.totale).toBeCloseTo(2.4, 2);
      expect(String(res.body.numeroDocumento)).toBe('7');
      expect(fs.readdirSync(ctx.receiptsDir).filter(f => f.endsWith('.pdf'))).toHaveLength(1);
    });

    test('accetta anche Content-Type text/xml', async () => {
      expect((await inviaXml(xmlRT(), CHIAVI_DI_TEST.RT_API_KEY, 'text/xml')).status).toBe(200);
    });

    test('supporta AliquotaIva, MetodoPagamento e CampiPersonalizzati opzionali', async () => {
      const campi = '<Campo><Etichetta>Tavolo</Etichetta><Valore>7</Valore></Campo><Campo><Etichetta>Note</Etichetta><Valore>Asporto</Valore></Campo>';
      const res = await inviaXml(xmlRT({ aliquotaIva: '10', metodoPagamento: 'BANCOMAT', campi }));
      expect(res.status).toBe(200);
    });

    test('supporta un solo campo personalizzato (xml2js non lo restituisce come array)', async () => {
      const campi = '<Campo><Etichetta>Tavolo</Etichetta><Valore>7</Valore></Campo>';
      expect((await inviaXml(xmlRT({ campi }))).status).toBe(200);
    });

    test.each([
      ['Partita IVA non valida', xmlRT({ partitaIva: '123' }), /Partita IVA/],
      ['Codice Fiscale non valido', xmlRT({ codiceFiscale: 'ABC' }), /Codice Fiscale/],
      ['AliquotaIva fuori range', xmlRT({ aliquotaIva: '500' }), /AliquotaIva/],
      ['MetodoPagamento troppo lungo', xmlRT({ metodoPagamento: 'x'.repeat(40) }), /MetodoPagamento/],
      ['root <ChiusuraScontrino> mancante', '<Altro><x>1</x></Altro>', /root/],
      ['campi obbligatori mancanti', '<ChiusuraScontrino><Esercente><RagioneSociale>X</RagioneSociale></Esercente></ChiusuraScontrino>', /obbligatori/]
    ])('rifiuta con 400: %s', async (_nome, xml, messaggio) => {
      const res = await inviaXml(xml);
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(messaggio);
    });

    test('rifiuta con 400 un XML malformato (non un errore 500 del server)', async () => {
      const res = await inviaXml('<ChiusuraScontrino><Esercente>');
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/XML non valido/);
    });

    test('rifiuta con 400 un Content-Type non XML', async () => {
      const res = await inviaXml('{"a":1}', CHIAVI_DI_TEST.RT_API_KEY, 'text/plain');
      expect(res.status).toBe(400);
    });
  });

  describe('GET /receipts/:token', () => {
    test('token inventato: 404', async () => {
      const res = await request(ctx.app).get('/receipts/token.inventato');
      expect(res.status).toBe(404);
    });

    test('token senza punto: 404', async () => {
      expect((await request(ctx.app).get('/receipts/nonuntoken')).status).toBe(404);
    });

    test('token con firma manomessa: 404', async () => {
      const emissione = await request(ctx.app).post('/api/cassa/emetti').set('X-API-Key', CHIAVI_DI_TEST.POS_API_KEY).send(carrelloValido());
      const manomesso = emissione.body.pdfUrl.replace(/\.[\w-]+$/, '.firmaFalsa');
      const res = await request(ctx.app).get(manomesso);
      expect(res.status).toBe(404);
    });

    test('link scaduto: 410 Gone', async () => {
      fs.writeFileSync(path.join(ctx.receiptsDir, 'scontrino_x.pdf'), '%PDF-finto');
      const scaduto = ctx.receiptLinks.generaLinkToken('scontrino_x.pdf', -10);
      const res = await request(ctx.app).get(`/receipts/${scaduto}`);
      expect(res.status).toBe(410);
    });

    test('link valido ma file già rimosso dal server: 404', async () => {
      const token = ctx.receiptLinks.generaLinkToken('non_esiste.pdf');
      const res = await request(ctx.app).get(`/receipts/${token}`);
      expect(res.status).toBe(404);
      expect(res.body.error).toMatch(/rimosso/);
    });

    test('link valido con un path traversal nel nome file: rifiutato, niente file fuori dalla cartella', async () => {
      const token = ctx.receiptLinks.generaLinkToken('../../../etc/passwd');
      const res = await request(ctx.app).get(`/receipts/${token}`);
      expect(res.status).toBe(404);
    });
  });

  describe('endpoint di diagnostica /api/io/*', () => {
    test('/api/io/status richiede la chiave POS', async () => {
      expect((await request(ctx.app).get('/api/io/status')).status).toBe(401);
    });

    test('/api/io/status in simulazione dichiara modalitaReale = false', async () => {
      const res = await request(ctx.app).get('/api/io/status').set('X-API-Key', CHIAVI_DI_TEST.POS_API_KEY);
      expect(res.status).toBe(200);
      expect(res.body.modalitaReale).toBe(false);
      expect(res.body.nota).toMatch(/SIMULATE/);
    });

    test('/api/io/messaggi/:cf/:id in simulazione risponde 400 (solo modalità reale)', async () => {
      const res = await request(ctx.app).get(`/api/io/messaggi/${CF_TEST}/abc`).set('X-API-Key', CHIAVI_DI_TEST.POS_API_KEY);
      expect(res.status).toBe(400);
    });

    test('/api/io/messaggi/:cf/:id richiede la chiave POS', async () => {
      expect((await request(ctx.app).get(`/api/io/messaggi/${CF_TEST}/abc`)).status).toBe(401);
    });
  });
});

describe('rate limiting', () => {
  let ctx;

  beforeEach(() => {
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    ctx.pulisci();
    jest.restoreAllMocks();
  });

  test('la cassa viene bloccata con 429 oltre il limite, e il budget del webhook RT resta separato', async () => {
    ctx = caricaApp({ RATE_LIMIT_EMISSIONE_MAX: '3' });
    const emetti = () => request(ctx.app).post('/api/cassa/emetti').set('X-API-Key', CHIAVI_DI_TEST.POS_API_KEY).send(carrelloValido());

    const codici = [];
    for (let i = 0; i < 5; i++) codici.push((await emetti()).status);
    expect(codici).toEqual([200, 200, 200, 429, 429]);

    const risposta429 = await emetti();
    expect(risposta429.body.success).toBe(false);
    expect(risposta429.headers['ratelimit-limit']).toBe('3');
    expect(Number(risposta429.headers['retry-after'])).toBeGreaterThan(0);

    // il webhook RT ha un budget indipendente: non deve essere stato consumato dalla cassa
    const rt = await request(ctx.app).post('/api/rt/notifica-chiusura')
      .set('Content-Type', 'application/xml').set('X-API-Key', CHIAVI_DI_TEST.RT_API_KEY).send(xmlRT());
    expect(rt.status).toBe(200);
  });

  test('il rate limit scatta anche con chiave sbagliata (rallenta il forzamento della chiave)', async () => {
    ctx = caricaApp({ RATE_LIMIT_EMISSIONE_MAX: '2' });
    const tenta = () => request(ctx.app).post('/api/cassa/emetti').set('X-API-Key', 'indovino').send(carrelloValido());
    expect((await tenta()).status).toBe(401);
    expect((await tenta()).status).toBe(401);
    expect((await tenta()).status).toBe(429);
  });

  test('il download dei PDF ha un suo limite', async () => {
    ctx = caricaApp({ RATE_LIMIT_DOWNLOAD_MAX: '2' });
    const scarica = () => request(ctx.app).get('/receipts/token.inventato');
    expect((await scarica()).status).toBe(404);
    expect((await scarica()).status).toBe(404);
    expect((await scarica()).status).toBe(429);
  });
});
