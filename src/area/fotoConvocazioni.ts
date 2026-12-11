// Foto della convocazione (dall'11/12/2026, richiesta di Mario): i redattori caricano, dal modulo della
// convocazione di un concerto, alcune immagini per i coristi (per esempio l'ingresso da cui entrare o
// la strada per arrivare), con una didascalia facoltativa. Stanno nella sottocartella «Convocazioni»
// della cartella Concerti del Drive condiviso (DRIVE_CARTELLA_CONCERTI; la crea il sito), una
// sottocartella per concerto «AAAA-MM-GG Titolo», scritte dall'account di servizio. Su ogni file, nelle
// proprietà (appProperties): convocazione = sì, evento (ID dell'evento del concerto), caricatoDa; la
// didascalia è la descrizione del file. Sono riservate ai coristi: non vanno mai sul sito pubblico (la
// build non legge questa cartella) e si aprono solo attraverso il sito (src/area/file.ts), nella pagina
// Concerti dell'area coristi, nell'ordine di caricamento.
import { DRIVE_CARTELLA_CONCERTI } from 'astro:env/server';
import { CARTELLA, cartellaIn, cestina, fileIn, fileInCartelle, leggiFile, rispondiCaricamento } from './drive';
import { google } from './servizio';
import { dimentica } from './file';
import { inDemo } from './demo';
import { oggi, piuGiorni } from './dati';
import { concertiInArrivo } from './convocazioni';

export const NOME_CARTELLA = 'Convocazioni';
export const configurato = () => Boolean(DRIVE_CARTELLA_CONCERTI);

export interface FotoConvocazione { id: string; didascalia: string; caricata: string }

// La cartella «Convocazioni»: per leggere basta cercarla (undefined se non c'è ancora), si crea al primo caricamento
let radice: string | undefined;
export async function radiceConvocazioni(crea = false): Promise<string | undefined> {
  if (radice || !configurato()) return radice;
  if (crea) return (radice = await cartellaIn(DRIVE_CARTELLA_CONCERTI!, NOME_CARTELLA));
  return (radice = (await fileIn(DRIVE_CARTELLA_CONCERTI!, true)).find((f) => f.mimeType === CARTELLA && f.name === NOME_CARTELLA)?.id);
}

// Le foto delle convocazioni, per ID dell'evento. Si leggono le cartelle dei concerti dell'ultimo anno
// in poi (dal nome): se un concerto cambia data, le foto restano legate all'evento dalla proprietà.
// Nella demo nessuna: sono informazioni riservate.
export async function fotoConvocazioni(): Promise<Map<string, FotoConvocazione[]>> {
  const perEvento = new Map<string, FotoConvocazione[]>();
  if (inDemo()) return perEvento;
  const dove = await radiceConvocazioni();
  if (!dove) return perEvento;
  const da = piuGiorni(oggi(), -366);
  const cartelle = (await fileIn(dove, true)).filter((c) => (c.name.match(/^\d{4}-\d{2}-\d{2}/)?.[0] ?? '9999') >= da);
  if (!cartelle.length) return perEvento;
  const file = [...(await fileInCartelle(cartelle.map((c) => c.id))).values()].flat();
  for (const f of file.filter((x) => x.mimeType.startsWith('image/') && x.appProperties?.convocazione === 'sì' && x.appProperties.evento)) {
    const ev = f.appProperties!.evento;
    if (!perEvento.has(ev)) perEvento.set(ev, []);
    perEvento.get(ev)!.push({ id: f.id, didascalia: f.description ?? '', caricata: f.createdTime });
  }
  for (const l of perEvento.values()) l.sort((a, b) => a.caricata.localeCompare(b.caricata));
  return perEvento;
}

// Il file deve essere una foto di una convocazione
async function controlla(id: string) {
  if (!/^[\w-]{10,}$/.test(id)) throw new Error('Foto non trovata.');
  const f = await leggiFile(id);
  if (f.appProperties?.convocazione !== 'sì' || !f.mimeType.startsWith('image/')) throw new Error('Non è una foto di una convocazione.');
  return f;
}

const pulita = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);

// Endpoint del caricamento a pezzi (/admin/convocazioni/foto): dati della pagina evento e didascalia
export const rispondiFotoConvocazione = (request: Request, email: string) =>
  rispondiCaricamento(request, async (d) => {
    if (!configurato()) throw new Error('Manca la cartella Concerti del Drive (DRIVE_CARTELLA_CONCERTI).');
    if (!/^image\/(jpeg|png|webp)$/.test(String(d.tipo))) throw new Error(`«${d.nome}» non è un’immagine JPEG, PNG o WebP.`);
    const e = (await concertiInArrivo()).find((x) => x.id === String(d.evento ?? ''));
    if (!e) throw new Error('Concerto non trovato nel calendario: ricarica la pagina.');
    const cartella = await cartellaIn((await radiceConvocazioni(true))!, `${e.data} ${e.titolo}`.slice(0, 120));
    const didascalia = pulita(d.didascalia);
    return { cartella, nome: d.nome, ...(didascalia ? { description: didascalia } : {}), appProperties: { convocazione: 'sì', evento: e.id, caricatoDa: email } };
  });

export async function cambiaDidascalia(id: string, didascalia: string) {
  await controlla(id);
  await google(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?supportsAllDrives=true&fields=id`, { method: 'PATCH', body: JSON.stringify({ description: pulita(didascalia) }) });
}

// Nel cestino del Drive condiviso (si recupera per 30 giorni)
export async function togliFotoConvocazione(id: string) {
  await controlla(id);
  await cestina(id);
  dimentica(id);
}
