// Lettura di un evento del calendario "Concerti" secondo la convenzione descritta in
// src/motore/concerti.ts. Senza effetti: la usano la build (concerti.ts) e i controlli dell'area
// Amministrazione, che passa gli eventi letti con le API di Google nella stessa forma di node-ical.
import type ical from 'node-ical';
import { esisteImmagine } from './coro';
import type { Brano, Concerto } from './tipi';
import type { Lingua } from './lingua';

const fuso = { timeZone: 'Europe/Rome' } as const;
export const giornoIso = (d: Date) => new Intl.DateTimeFormat('sv-SE', fuso).format(d);
const oraRoma = (d: Date) => new Intl.DateTimeFormat('sv-SE', { ...fuso, dateStyle: 'short', timeStyle: 'short' }).format(d).replace(' ', 'T');

const testo = (v: unknown) => (typeof v === 'string' ? v : ((v as { val?: string })?.val ?? '')).trim();

// Google mette HTML nella descrizione quando si usano grassetti, elenchi o link
function senzaHtml(s: string) {
  if (!/<[a-z][^>]*>/i.test(s)) return s;
  return s
    .replace(/<br\s*\/?>|<\/(p|div|li)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
}

const etichettaRiga = /^([\p{L}' ]{2,30}):\s*(.*)$/u;

function leggiDescrizione(descrizione: string, avviso: (m: string) => void) {
  const righe = senzaHtml(descrizione).split('\n').map((r) => r.trim()).filter(Boolean);
  const programma: Brano[] = [];
  const dati: Pick<Concerto, 'titoloHome' | 'programmaHome' | 'organizza' | 'ingresso' | 'foto' | 'locandina' | 'video' | 'altriVideo' | 'evidenza' | 'home' | 'en' | 'dataIncerta'> = {};
  const interpreti: NonNullable<Concerto['interpreti']> = [];
  for (const riga of righe) {
    // Le opere vengono prima di tutte le etichette, ognuna seguita dalle sue righe Organico, Brani,
    // Opera EN, Organico EN; la prima riga è sempre un'opera, anche con i due punti
    const inProgramma = !interpreti.length && !Object.keys(dati).length;
    const m = inProgramma && (!programma.length || riga.includes('·')) ? null : riga.match(etichettaRiga);
    if (!m) {
      if (!inProgramma) avviso(`riga senza etichetta ignorata: "${riga}"`);
      else {
        const [autore, opera] = riga.includes('·') ? riga.split('·').map((s) => s.trim()) : [undefined, riga];
        programma.push({ autore, opera });
      }
      continue;
    }
    const [, nome, valore] = m;
    const chiave = nome.trim().toLowerCase();
    const ultima = programma.at(-1);
    // Più righe "Video:": la prima è la registrazione del concerto, le altre si aggiungono
    if (chiave === 'video' && dati.video && valore) (dati.altriVideo ??= []).push(valore);
    else if (chiave === 'organizza' || chiave === 'ingresso' || chiave === 'video' || chiave === 'evidenza') dati[chiave] = valore || undefined;
    else if (/ en$/.test(chiave)) {
      // Traduzioni inglesi: "Opera EN" e "Organico EN" dell'opera appena sopra, "Evidenza EN",
      // "Ingresso EN"; "Titolo EN" (righe di prima, in fondo) vale per la prima opera
      const campo = chiave.slice(0, -3);
      if ((campo === 'opera' || campo === 'organico') && ultima) (ultima.en ??= {})[campo] = valore;
      else if (campo === 'titolo in home') (dati.en ??= {}).titoloHome = valore || undefined;
      else if (campo === 'programma in home') (dati.en ??= {}).programmaHome = valore || undefined;
      else if (campo === 'titolo' || campo === 'evidenza' || campo === 'ingresso') (dati.en ??= {})[campo] = valore;
      else avviso(`"${nome.trim()}" non riconosciuto: in inglese si scrivono Opera EN, Organico EN, Titolo in home EN, Programma in home EN, Evidenza EN, Ingresso EN`);
    } else if (chiave === 'titolo in home') dati.titoloHome = valore || undefined;
    else if (chiave === 'programma in home') dati.programmaHome = valore || undefined;
    else if (chiave === 'data') {
      if (/solo l.anno/i.test(valore)) dati.dataIncerta = true;
      else avviso(`"Data: ${valore}" non riconosciuto: si scrive "Data: solo l'anno"`);
    } else if (chiave === 'home') {
      if (/^(s[iì]|yes)$/i.test(valore)) dati.home = true;
      else if (/^no$/i.test(valore)) dati.home = false;
      else avviso(`"Home: ${valore}" non riconosciuto: si scrive "Home: sì" o "Home: no"`);
    }
    else if (chiave === 'foto' || chiave === 'locandina') {
      if (esisteImmagine(valore)) dati[chiave] = valore;
      else avviso(`${chiave} "${valore}" non trovata in coro/immagini`);
    } else if (chiave === 'brani' && ultima) ultima.parti = valore.split(',').map((s) => s.trim()).filter(Boolean);
    else if (chiave === 'organico' && ultima) ultima.organico = valore;
    else {
      // "Solisti: (soprano, contralto, tenore, basso)" → nome da annunciare, con la nota
      const [, nomeInterprete = '', nota] = valore.match(/^(.*?)\s*(?:\((.*)\))?$/) ?? [];
      interpreti.push({ ruolo: nome.trim(), nome: nomeInterprete || undefined, nota: nota || undefined });
    }
  }
  return { programma, dati, interpreti };
}

// Luogo scritto a mano: "Rignano Flaminio (RM), Chiesa di San Vincenzo".
// Luogo scelto da Google Maps: "Chiesa di San Vincenzo, Via Roma 1, 00068 Rignano Flaminio RM, Italia".
function leggiLuogo(luogo: string): Pick<Concerto, 'luogo' | 'sala' | 'indirizzo'> {
  const pezzi = luogo.split(',').map((s) => s.trim()).filter(Boolean);
  const conCap = pezzi.findIndex((p) => /^\d{5}\s/.test(p));
  if (conCap < 0) return { luogo: pezzi[0], sala: pezzi.slice(1).join(', ') || undefined };
  // "00068 Rignano Flaminio RM" → "Rignano Flaminio (RM)"; "00159 Roma RM" → "Roma"
  const citta = pezzi[conCap].replace(/^\d{5}\s+/, '').replace(/\s+([A-Z]{2})$/, ' ($1)').replace(/^Roma \(RM\)$/, 'Roma');
  const primo = pezzi[0];
  const eStrada = /^(via|viale|piazza|piazzale|largo|corso|vicolo|lungotevere|circonvallazione|borgo|contrada|località|loc\.)\b/i.test(primo);
  return { luogo: citta, sala: conCap > 0 && !eStrada ? primo : undefined, indirizzo: luogo };
}

// Immagini allegate all'evento, già scaricate da Drive in coro/immagini/drive/ (vedi
// scripts/scarica-allegati.mjs, che usa la stessa regola per il nome del file)
type Allegato = string | { params?: { FILENAME?: string; FMTTYPE?: string }; val?: string };
const estensioni: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/avif': 'avif' };

function leggiAllegati(e: ical.VEvent, dati: { foto?: string; locandina?: string }, avviso: (m: string) => void) {
  // Prima quelle con "copertina" nel nome: tra più foto allegate, è quella delle schede
  const elenco = [(e as { attach?: Allegato | Allegato[] }).attach ?? []].flat();
  const nomeDi = (a: Allegato) => (typeof a === 'string' ? '' : (a.params?.FILENAME ?? ''));
  elenco.sort((a, b) => Number(/copertina/i.test(nomeDi(b))) - Number(/copertina/i.test(nomeDi(a))));
  for (const a of elenco) {
    if (typeof a === 'string') continue;
    const id = a.val?.match(/drive\.google\.com\/(?:file\/d\/|open\?id=)([\w-]+)/)?.[1];
    const estensione = estensioni[a.params?.FMTTYPE ?? ''];
    if (!id || !estensione) continue;
    const nome = `drive/${id}.${estensione}`;
    if (!esisteImmagine(nome)) {
      avviso(`allegato "${a.params?.FILENAME}" non scaricato da Drive`);
      continue;
    }
    if (/locandina/i.test(a.params?.FILENAME ?? '')) dati.locandina ??= nome;
    else dati.foto ??= nome;
  }
}

// avvisa riceve i problemi dell'evento (righe ignorate, foto inesistenti…); senza, vanno a console
// La riga sotto il titolo nelle schede, nel riquadro della home, nella pagina del concerto e nell'area
// coristi (dal 2/12/2026): se il titolo è l'opera,
// l'autore; con un «Titolo in home», autore e opera se l'opera è una sola, altrimenti i compositori
// (al più tre cognomi, poi «e altri»). breve = solo il cognome dell'autore, per il riquadro della home.
// Il «Programma in home» scritto nel modulo del concerto vince sempre sul calcolo
export function sottoTitolo(c: Pick<Concerto, 'titolo' | 'autore' | 'titoloHome' | 'programmaHome' | 'programma'>, lingua: Lingua = 'it', breve = false) {
  if (c.programmaHome) return c.programmaHome;
  const cognome = (a?: string) => a?.split(/\s+/).at(-1);
  if (!c.titoloHome) return breve ? undefined : c.autore;
  const opere = c.programma ?? [{ autore: c.autore, opera: c.titolo }];
  if (opere.length === 1) return [breve ? cognome(opere[0].autore) : opere[0].autore, opere[0].opera].filter(Boolean).join(breve ? ', ' : ' · ');
  // «Tradizionale», «Anonimo», «AA. VV.» non sono compositori da elencare
  const autori = [...new Set(opere.map((o) => cognome(o.autore)).filter((a): a is string => Boolean(a) && !/^(tradizionale|anonimo|vv\.?)$/i.test(a!)))];
  if (!autori.length) return undefined;
  const altri = lingua === 'en' ? 'and others' : 'e altri';
  return `${lingua === 'en' ? 'Music by' : 'Musiche di'} ${autori.length > 3 ? `${autori.slice(0, 3).join(', ')} ${altri}` : autori.join(', ')}`;
}

// Per le aree riservate, che leggono il calendario con l'API di Google (src/area/dati.ts): opera,
// autore, rassegna e luogo breve di un evento, con le stesse regole del sito pubblico
export function sommario(titoloEvento: string, descrizione = '', luogo = '') {
  const { programma, dati } = leggiDescrizione(descrizione, () => {});
  const [principale] = programma;
  const l = leggiLuogo(luogo);
  const { titoloHome, programmaHome } = dati;
  return {
    // «Titolo del concerto» e «Programma in breve» del modulo, come nel sito pubblico; sotto il titolo
    // la riga del programma solo se c'è uno dei due (altrimenti il titolo è già autore e opera)
    titoloHome,
    sotto: titoloHome || programmaHome ? sottoTitolo({ titolo: principale?.opera || titoloEvento, autore: principale?.autore, titoloHome, programmaHome, programma }) : undefined,
    autore: principale?.autore,
    opera: principale?.opera || titoloEvento,
    rassegna: principale && titoloEvento !== principale.opera ? titoloEvento || undefined : undefined,
    luogoBreve: [l.luogo, l.sala].filter(Boolean).join(' · ') || undefined,
  };
}

export function daEvento(e: ical.VEvent, avvisa?: (m: string) => void): Concerto {
  const soloGiorno = (e.start as { dateOnly?: boolean }).dateOnly === true;
  const data = soloGiorno ? giornoIso(e.start) : oraRoma(e.start);
  const titoloEvento = testo(e.summary);
  const avviso = avvisa ?? ((m: string) => console.warn(`[calendario] ${data} ${titoloEvento}: ${m}`));
  const { programma, dati, interpreti } = leggiDescrizione(testo(e.description), avviso);
  leggiAllegati(e, dati, avviso);
  const [principale] = programma;
  if (principale?.en?.opera && programma.length === 1 && !principale.parti && !principale.organico) (dati.en ??= {}).titolo ??= principale.en.opera;
  return {
    data,
    autore: principale?.autore,
    titolo: principale?.opera || titoloEvento,
    // Senza rassegna il titolo dell'evento è l'opera stessa: non si ripete come rassegna
    rassegna: principale && titoloEvento !== principale.opera ? titoloEvento || undefined : undefined,
    ...leggiLuogo(testo(e.location)),
    ...dati,
    // Il programma dettagliato serve solo se c'è più di un'opera o qualche dettaglio in più;
    // altrimenti il titolo inglese dell'unica opera vale come titolo inglese del concerto
    programma: programma.length > 1 || principale?.parti || principale?.organico ? programma : undefined,
    interpreti: interpreti.length ? interpreti : undefined,
  };
}

export const semplifica = (s: string) =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// Identificativo per l'indirizzo della scheda: "2026-10-18-requiem-k-626"
export const slug = (c: Concerto) => `${c.data.slice(0, 10)}-${semplifica(c.titolo)}`;

// Stagione concertistica, da settembre ad agosto: "25/26"
export function stagione(c: Pick<Concerto, 'data'>, lingua: Lingua = 'it') {
  const anno = Number(c.data.slice(0, 4));
  const mese = c.data.length >= 7 ? Number(c.data.slice(5, 7)) : 9;
  const inizio = mese >= 9 ? anno : anno - 1;
  const due = (n: number) => String(n % 100).padStart(2, '0');
  return { sigla: `${due(inizio)}/${due(inizio + 1)}`, nome: `${lingua === 'en' ? 'Season' : 'Stagione'} ${inizio}/${String(inizio + 1).slice(2)}`, id: `s-${due(inizio)}${due(inizio + 1)}` };
}
