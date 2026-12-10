// test/integration/ioClient.test.js
//
// Test di lib/ioClient.js contro un server App IO finto (nock): verificano che
// la richiesta rispetti il contratto delle API IO (URL, header, body), che gli
// errori vengano mappati bene e che i retry scattino solo nei casi sicuri.

const nock = require('nock');
const { caricaApp } = require('../helpers/loadApp');

const IO_BASE = 'http://io.test';
const IO_PATH = '/api/v1';
const CF = 'AAAAAA00A00A000A';
const CHIAVE_IO = 'chiave-io-di-test';

const messaggio = () => ({
  subject: 'Scontrino Elettronico - BAR TEST',
  markdown: 'Hai ricevuto un nuovo scontrino digitale da **BAR TEST**.\n\nTotale pagato: **€ 2.40**\n\n[Scarica il tuo scontrino](http://localhost/x)'
});

function caricaClientReale(envExtra = {}) {
  const ctx = caricaApp({
    IO_API_KEY: CHIAVE_IO,
    IO_API_BASE_URL: `${IO_BASE}${IO_PATH}`,
    ...envExtra
  });
  return ctx;
}

beforeAll(() => {
  nock.disableNetConnect();
  nock.enableNetConnect('127.0.0.1'); // supertest apre un server locale
});

afterAll(() => {
  nock.enableNetConnect();
});

afterEach(() => {
  expect(nock.pendingMocks()).toEqual([]); // ogni risposta finta prevista deve essere stata usata
  nock.cleanAll();
  jest.restoreAllMocks();
});

describe('inviaMessaggio — modalità reale', () => {
  test('chiama POST /messages con header di autenticazione e body nel formato delle API IO', async () => {
    const { ioClient, pulisci } = caricaClientReale();
    let corpoRicevuto;
    const scope = nock(IO_BASE, { reqheaders: { 'ocp-apim-subscription-key': CHIAVE_IO, 'content-type': /application\/json/ } })
      .post(`${IO_PATH}/messages`, body => { corpoRicevuto = body; return true; })
      .reply(201, { id: '01ABC' });

    const esito = await ioClient.inviaMessaggio(CF, messaggio());

    expect(esito).toEqual({ id: '01ABC', simulato: false, tentativi: 1 });
    expect(corpoRicevuto).toEqual({
      fiscal_code: CF,
      content: { subject: messaggio().subject, markdown: messaggio().markdown }
    });
    expect(scope.isDone()).toBe(true);
    pulisci();
  });

  test('inoltra due_date quando specificata', async () => {
    const { ioClient, pulisci } = caricaClientReale();
    let corpoRicevuto;
    nock(IO_BASE).post(`${IO_PATH}/messages`, body => { corpoRicevuto = body; return true; }).reply(201, { id: 'x' });
    await ioClient.inviaMessaggio(CF, { ...messaggio(), dueDate: '2026-12-31T10:00:00.000Z' });
    expect(corpoRicevuto.due_date).toBe('2026-12-31T10:00:00.000Z');
    pulisci();
  });

  test('non fa nessuna chiamata di rete se il contenuto non rispetta i limiti delle API IO', async () => {
    const { ioClient, pulisci } = caricaClientReale();
    // nessun nock definito: se partisse una richiesta, nock.disableNetConnect() la farebbe fallire
    await expect(ioClient.inviaMessaggio(CF, { subject: 'corto', markdown: messaggio().markdown }))
      .rejects.toMatchObject({ name: 'IOClientError', status: 400 });
    await expect(ioClient.inviaMessaggio(CF, { subject: messaggio().subject, markdown: 'troppo breve' }))
      .rejects.toMatchObject({ status: 400 });
    pulisci();
  });

  test('rifiuta un Codice Fiscale mancante', async () => {
    const { ioClient, pulisci } = caricaClientReale();
    await expect(ioClient.inviaMessaggio('', messaggio())).rejects.toMatchObject({ status: 400 });
    pulisci();
  });

  describe('mappatura degli errori (senza retry)', () => {
    test.each([
      [400, 'payload non valido'],
      [401, 'chiave non valida'],
      [403, 'cittadino non iscritto o non consenziente'],
      [404, 'non trovato'],
      [500, 'errore interno di App IO']
    ])('HTTP %i viene propagato con status e dettagli, con UNA sola richiesta', async (status, dettaglio) => {
      const { ioClient, pulisci } = caricaClientReale();
      const scope = nock(IO_BASE).post(`${IO_PATH}/messages`).once().reply(status, { detail: dettaglio });

      await expect(ioClient.inviaMessaggio(CF, messaggio())).rejects.toMatchObject({
        name: 'IOClientError',
        status,
        dettagli: { detail: dettaglio }
      });
      expect(scope.isDone()).toBe(true);
      pulisci();
    });

    test('un timeout NON viene ripetuto (esito ambiguo: rischierebbe un doppio invio) e diventa 504', async () => {
      const { ioClient, pulisci } = caricaClientReale();
      nock(IO_BASE).post(`${IO_PATH}/messages`).once().replyWithError({ code: 'ECONNABORTED', message: 'timeout of 10000ms exceeded' });

      await expect(ioClient.inviaMessaggio(CF, messaggio())).rejects.toMatchObject({ status: 504 });
      pulisci();
    });

    test('un errore di rete non riprovabile diventa 502', async () => {
      const { ioClient, pulisci } = caricaClientReale();
      nock(IO_BASE).post(`${IO_PATH}/messages`).once().replyWithError({ code: 'ECONNRESET', message: 'socket hang up' });

      await expect(ioClient.inviaMessaggio(CF, messaggio())).rejects.toMatchObject({ status: 502 });
      pulisci();
    });
  });

  describe('retry', () => {
    test('429 poi 201: riprova e ha successo al secondo tentativo', async () => {
      const { ioClient, pulisci } = caricaClientReale();
      nock(IO_BASE).post(`${IO_PATH}/messages`).reply(429, { detail: 'too many requests' });
      nock(IO_BASE).post(`${IO_PATH}/messages`).reply(201, { id: '01RETRY' });

      const esito = await ioClient.inviaMessaggio(CF, messaggio());
      expect(esito).toMatchObject({ id: '01RETRY', tentativi: 2 });
      pulisci();
    });

    test('503 due volte poi 201: ha successo al terzo tentativo (massimo predefinito: 2 retry)', async () => {
      const { ioClient, pulisci } = caricaClientReale();
      nock(IO_BASE).post(`${IO_PATH}/messages`).times(2).reply(503);
      nock(IO_BASE).post(`${IO_PATH}/messages`).reply(201, { id: '01OK' });

      const esito = await ioClient.inviaMessaggio(CF, messaggio());
      expect(esito).toMatchObject({ id: '01OK', tentativi: 3 });
      pulisci();
    });

    test('503 sempre: dopo i retry massimi si arrende e restituisce 503', async () => {
      const { ioClient, pulisci } = caricaClientReale();
      const scope = nock(IO_BASE).post(`${IO_PATH}/messages`).times(3).reply(503, { detail: 'down' });

      await expect(ioClient.inviaMessaggio(CF, messaggio())).rejects.toMatchObject({ status: 503 });
      expect(scope.isDone()).toBe(true); // 1 tentativo + 2 retry = 3 richieste
      pulisci();
    });

    test('errore di connessione (ECONNREFUSED) poi successo: riprova', async () => {
      const { ioClient, pulisci } = caricaClientReale();
      nock(IO_BASE).post(`${IO_PATH}/messages`).replyWithError({ code: 'ECONNREFUSED', message: 'connect ECONNREFUSED' });
      nock(IO_BASE).post(`${IO_PATH}/messages`).reply(201, { id: '01CONN' });

      const esito = await ioClient.inviaMessaggio(CF, messaggio());
      expect(esito).toMatchObject({ id: '01CONN', tentativi: 2 });
      pulisci();
    });

    test('rispetta l\'header Retry-After del 429', async () => {
      const { ioClient, pulisci } = caricaClientReale({ IO_RETRY_BASE_MS: '5000' });
      nock(IO_BASE).post(`${IO_PATH}/messages`).reply(429, {}, { 'Retry-After': '0' });
      nock(IO_BASE).post(`${IO_PATH}/messages`).reply(201, { id: '01RA' });

      const inizio = Date.now();
      const esito = await ioClient.inviaMessaggio(CF, messaggio());
      // senza Retry-After il primo ritardo sarebbe stato di 5 secondi
      expect(Date.now() - inizio).toBeLessThan(1000);
      expect(esito.tentativi).toBe(2);
      pulisci();
    });

    test('con IO_MAX_RETRIES=0 non riprova mai', async () => {
      const { ioClient, pulisci } = caricaClientReale({ IO_MAX_RETRIES: '0' });
      const scope = nock(IO_BASE).post(`${IO_PATH}/messages`).once().reply(503);

      await expect(ioClient.inviaMessaggio(CF, messaggio())).rejects.toMatchObject({ status: 503 });
      expect(scope.isDone()).toBe(true);
      pulisci();
    });
  });
});

describe('statoMessaggio — modalità reale', () => {
  test('chiama GET /messages/:cf/:id con la chiave e restituisce il corpo', async () => {
    const { ioClient, pulisci } = caricaClientReale();
    nock(IO_BASE, { reqheaders: { 'ocp-apim-subscription-key': CHIAVE_IO } })
      .get(`${IO_PATH}/messages/${CF}/01ABC`)
      .reply(200, { message: { id: '01ABC' }, notification: { email: 'SENT' } });

    const stato = await ioClient.statoMessaggio(CF, '01ABC');
    expect(stato.notification.email).toBe('SENT');
    pulisci();
  });

  test('propaga gli errori delle API IO', async () => {
    const { ioClient, pulisci } = caricaClientReale();
    nock(IO_BASE).get(`${IO_PATH}/messages/${CF}/zzz`).reply(404, { detail: 'not found' });

    await expect(ioClient.statoMessaggio(CF, 'zzz')).rejects.toMatchObject({ status: 404 });
    pulisci();
  });
});

describe('inviaMessaggio — modalità simulazione', () => {
  test('senza IO_API_KEY non fa chiamate di rete e segnala simulato: true', async () => {
    jest.spyOn(console, 'log').mockImplementation(() => {});
    const { ioClient, pulisci } = caricaApp(); // nessuna IO_API_KEY
    const esito = await ioClient.inviaMessaggio(CF, messaggio());
    expect(esito.simulato).toBe(true);
    expect(esito.id).toMatch(/^sim_/);
    expect(ioClient.MODALITA_REALE).toBe(false);
    pulisci();
  });

  test('nei log il Codice Fiscale è mascherato, ma il link al PDF resta visibile per la demo', async () => {
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    const { ioClient, pulisci } = caricaApp();
    await ioClient.inviaMessaggio('RSSMRA80A01H501U', messaggio());
    const loggato = log.mock.calls.map(c => c.join(' ')).join('\n');
    expect(loggato).not.toContain('RSSMRA80A01H501U');
    expect(loggato).toContain('RSS************U');
    expect(loggato).toContain('http://localhost/x');
    pulisci();
  });

  test('statoMessaggio non è disponibile in simulazione', async () => {
    const { ioClient, pulisci } = caricaApp();
    await expect(ioClient.statoMessaggio(CF, 'abc')).rejects.toMatchObject({ status: 400 });
    pulisci();
  });
});

describe('integrazione cassa → App IO (modalità reale)', () => {
  test('un\'emissione dalla cassa arriva ad App IO con il link firmato del PDF nel testo', async () => {
    const request = require('supertest');
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const ctx = caricaClientReale({ BASE_URL: 'https://scontrinio.example' });

    let corpoRicevuto;
    nock(IO_BASE).post(`${IO_PATH}/messages`, body => { corpoRicevuto = body; return true; }).reply(201, { id: '01E2E' });

    const res = await request(ctx.app).post('/api/cassa/emetti').set('X-API-Key', 'chiave-pos-di-test')
      .send({ codiceFiscale: CF, items: [{ name: 'Caffè', price: 1.2, qty: 2 }] });

    expect(res.status).toBe(200);
    expect(res.body.io).toMatchObject({ id: '01E2E', simulato: false });
    expect(corpoRicevuto.fiscal_code).toBe(CF);
    expect(corpoRicevuto.content.markdown).toContain(`https://scontrinio.example${res.body.pdfUrl}`);
    expect(corpoRicevuto.content.markdown).toContain('€ 2.40');
    ctx.pulisci();
  });

  test('se App IO rifiuta (403), la cassa riceve lo stesso status e un messaggio chiaro', async () => {
    const request = require('supertest');
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const ctx = caricaClientReale();

    nock(IO_BASE).post(`${IO_PATH}/messages`).reply(403, { detail: 'sender not allowed' });

    const res = await request(ctx.app).post('/api/cassa/emetti').set('X-API-Key', 'chiave-pos-di-test')
      .send({ codiceFiscale: CF, items: [{ name: 'Caffè', price: 1.2, qty: 1 }] });

    expect(res.status).toBe(403);
    expect(res.body.success).toBe(false);
    expect(res.body.error).toMatch(/App IO/);
    ctx.pulisci();
  });

  test('/api/io/status dichiara modalitaReale = true con la chiave configurata', async () => {
    const request = require('supertest');
    const ctx = caricaClientReale();
    const res = await request(ctx.app).get('/api/io/status').set('X-API-Key', 'chiave-pos-di-test');
    expect(res.body.modalitaReale).toBe(true);
    expect(res.body.baseUrl).toBe(`${IO_BASE}${IO_PATH}`);
    ctx.pulisci();
  });
});
