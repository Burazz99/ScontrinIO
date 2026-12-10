// test/unit/cleanup.test.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pulisciPdfScaduti, avviaPuliziaPeriodica } = require('../../lib/cleanup');

const ORA = Date.now();
const secondiFa = (s) => new Date(ORA - s * 1000);

function creaFile(dir, nome, etaSecondi) {
  const percorso = path.join(dir, nome);
  fs.writeFileSync(percorso, 'contenuto');
  fs.utimesSync(percorso, secondiFa(etaSecondi), secondiFa(etaSecondi));
  return percorso;
}

describe('pulisciPdfScaduti', () => {
  let dir;

  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scontrinio-cleanup-')); });
  afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

  test('elimina i PDF più vecchi della soglia e conserva quelli recenti', () => {
    creaFile(dir, 'vecchio.pdf', 7200);
    creaFile(dir, 'recente.pdf', 60);

    const { eliminati, errori } = pulisciPdfScaduti(dir, 3600, ORA);

    expect(eliminati).toEqual(['vecchio.pdf']);
    expect(errori).toEqual([]);
    expect(fs.existsSync(path.join(dir, 'vecchio.pdf'))).toBe(false);
    expect(fs.existsSync(path.join(dir, 'recente.pdf'))).toBe(true);
  });

  test('non tocca i file che non sono PDF, nemmeno se vecchissimi (es. .gitkeep)', () => {
    creaFile(dir, '.gitkeep', 999999);
    creaFile(dir, 'note.txt', 999999);

    const { eliminati } = pulisciPdfScaduti(dir, 10, ORA);

    expect(eliminati).toEqual([]);
    expect(fs.readdirSync(dir).sort()).toEqual(['.gitkeep', 'note.txt']);
  });

  test('riconosce l\'estensione senza distinguere maiuscole/minuscole', () => {
    creaFile(dir, 'MAIUSCOLO.PDF', 7200);
    expect(pulisciPdfScaduti(dir, 3600, ORA).eliminati).toEqual(['MAIUSCOLO.PDF']);
  });

  test('non scende nelle sottocartelle e non elimina cartelle chiamate *.pdf', () => {
    const sotto = path.join(dir, 'cartella.pdf');
    fs.mkdirSync(sotto);
    fs.utimesSync(sotto, secondiFa(999999), secondiFa(999999));

    const { eliminati, errori } = pulisciPdfScaduti(dir, 10, ORA);

    expect(eliminati).toEqual([]);
    expect(errori).toEqual([]);
    expect(fs.existsSync(sotto)).toBe(true);
  });

  test('un file esattamente alla soglia viene conservato (si elimina solo oltre)', () => {
    creaFile(dir, 'alla-soglia.pdf', 3600);
    expect(pulisciPdfScaduti(dir, 3600, ORA).eliminati).toEqual([]);
  });

  test('una cartella inesistente non lancia errori ma li riporta', () => {
    const { eliminati, errori } = pulisciPdfScaduti(path.join(dir, 'non-esiste'), 10, ORA);
    expect(eliminati).toEqual([]);
    expect(errori).toHaveLength(1);
  });

  test('una cartella vuota non fa nulla', () => {
    expect(pulisciPdfScaduti(dir, 10, ORA)).toEqual({ eliminati: [], errori: [] });
  });
});

describe('avviaPuliziaPeriodica', () => {
  let dir;
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scontrinio-cleanup-')); });
  afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); jest.useRealTimers(); });

  test('esegue una pulizia subito all\'avvio e la ripete a ogni intervallo', () => {
    jest.useFakeTimers();
    const log = jest.fn();

    creaFile(dir, 'vecchio1.pdf', 999999);
    const timer = avviaPuliziaPeriodica(dir, 3600, 60, log);
    expect(fs.existsSync(path.join(dir, 'vecchio1.pdf'))).toBe(false); // pulizia immediata
    expect(log).toHaveBeenCalledWith(expect.stringContaining('rimossi 1'));

    creaFile(dir, 'vecchio2.pdf', 999999);
    jest.advanceTimersByTime(60 * 1000);
    expect(fs.existsSync(path.join(dir, 'vecchio2.pdf'))).toBe(false); // pulizia periodica

    clearInterval(timer);
  });

  test('il timer non impedisce al processo di terminare (unref)', () => {
    const timer = avviaPuliziaPeriodica(dir, 3600, 60, () => {});
    expect(timer.hasRef()).toBe(false);
    clearInterval(timer);
  });

  test('non scrive nulla nel log se non c\'è niente da pulire', () => {
    const log = jest.fn();
    const timer = avviaPuliziaPeriodica(dir, 3600, 60, log);
    expect(log).not.toHaveBeenCalled();
    clearInterval(timer);
  });
});
