// Foto dei concerti (dal 5/10/2026): le caricano tutti i coristi dalla pagina Foto della loro area,
// nella cartella "Foto dei concerti" del Drive condiviso (DRIVE_CARTELLA_FOTO_CONCERTI), una
// sottocartella per concerto ("AAAA-MM-GG Titolo"), con l'account di servizio. Chi ha caricato, il
// concerto e la visibilità stanno nelle proprietà del file su Drive (appProperties: caricatoDa,
// evento, data, visibilita), niente foglio. Visibilità, ognuna comprende quella prima: "coristi" (di
// base: la vedono subito tutti i coristi), "pubblica" (anche i visitatori, nella pagina del concerto),
// "home" (anche nella raccolta "Dai nostri concerti" della home: le più belle, scelte una per una);
// più "nascosta" (solo i redattori). Pubblica e home valgono dopo la pubblicazione:
// scripts/scarica-allegati.mjs le scarica alla build. Le decidono i redattori (Amministrazione → Foto
// dei concerti); ogni corista può togliere le sue.
import { DRIVE_CARTELLA_FOTO_CONCERTI } from 'astro:env/server';
import { CARTELLA, cartellaIn, cestina, fileIn, fileInCartelle, leggiFile, rispondiCaricamento } from './drive';
import { concertiTra, coristiVeri, nomeBreve, nomeEvento, oggi, personaVista } from './dati';
import { inDemo } from './demo';
import { archivio } from '../motore/concerti';
import { google, normalizza } from './servizio';
import { dimentica } from './file';

export const configurato = () => Boolean(DRIVE_CARTELLA_FOTO_CONCERTI);
export type Visibilita = 'coristi' | 'pubblica' | 'home' | 'nascosta';
export const VISIBILITA: Visibilita[] = ['nascosta', 'coristi', 'pubblica', 'home'];
// Sul sito pubblico: nella pagina del concerto (e, per home, anche nella home)
export const sulSito = (v: Visibilita) => v === 'pubblica' || v === 'home';
export { LIMITE_CAROSELLO } from '../motore/coro';

export interface FotoConcerto {
  id: string;
  data: string;            // del concerto
  evento?: string;
  caricatoDa: string;      // email
  chi: string;             // "Giulia R." (dalla scheda Coristi), o l'email
  visibilita: Visibilita;
  caricata: string;        // quando (ISO)
  larghezza?: number;      // in pixel, se Drive la conosce
  altezza?: number;
  byte?: number;
  md5?: string;            // per riconoscere i file identici
  copertina?: boolean;     // la copertina del concerto, scelta dai redattori (dal 13/10/2026)
  decisa?: boolean;        // un redattore ne ha già scelto la visibilità (proprietà decisaDa)
  ordineHome?: number;     // posizione nel carosello della home, scelta dai redattori (dal 13/10/2026)
}

// Un concerto a cui si possono legare le foto: uno recente del calendario (id dell'evento) o uno
// dell'archivio del sito pubblico (id "archivio-AAAA-MM-GG")
export interface ConcertoScelta { id: string; data: string; titolo: string }
export interface ConcertoConFoto { data: string; titolo: string; evento?: ConcertoScelta; foto: FotoConcerto[] }

// Il coro è nato alla fine del 2019: nessun concerto prima
const INIZIO_CORO = '2019-01-01';
// I concerti per cui si possono caricare foto, il più recente prima: quelli già fatti (anche oggi)
// del calendario, compresi quelli non pubblici e vecchi (dal 28/10/2026, prima solo dell'ultimo anno:
// i concerti del 2019, fuori dal sito, non comparivano ai coristi), e tutti quelli dell'archivio del sito
// pubblico con una data precisa (calendario "Concerti"), anche i più vecchi. Con veri, anche in
// modalità demo i titoli veri (per l'elenco tenuto in cache, leggiFoto)
export async function concertiPerFoto(veri = false): Promise<ConcertoScelta[]> {
  const recenti = (await concertiTra(INIZIO_CORO, oggi(), veri).catch(() => []))
    .map((e) => ({ id: e.id, data: e.data, titolo: nomeEvento(e) }));
  const giorni = new Set(recenti.map((c) => c.data));
  const vecchi = archivio
    .filter((c) => !c.dataIncerta && /^\d{4}-\d{2}-\d{2}/.test(c.data) && c.data.slice(0, 10) <= oggi() && !giorni.has(c.data.slice(0, 10)))
    .map((c) => ({ id: `archivio-${c.data.slice(0, 10)}`, data: c.data.slice(0, 10), titolo: c.titoloHome || [c.autore?.split(/\s+/).at(-1), c.titolo].filter(Boolean).join(' · ') }));
  return [...recenti, ...vecchi].sort((a, b) => b.data.localeCompare(a.data));
}

// Tutte le foto, per concerto, il più recente prima. Senza "tutte", solo quelle che vedono i coristi.
// L'elenco si tiene un minuto (la Bacheca lo chiede a ogni apertura); dopo un cambio si rilegge
let inCache: { elenco: ConcertoConFoto[]; letto: number } | undefined;
const svuota = () => { inCache = undefined; };
export async function fotoDeiConcerti(tutte = false): Promise<ConcertoConFoto[]> {
  if (!configurato()) return [];
  if (!inCache || Date.now() - inCache.letto > 60 * 1000) inCache = { elenco: await leggiFoto(), letto: Date.now() };
  // Modalità demo (src/area/demo.ts): solo le foto già pubbliche, con chi le ha caricate inventato
  // (e il titolo generico dei concerti non pubblici, come in eventi())
  if (inDemo()) {
    const visti = new Map((await concertiPerFoto()).map((c) => [c.id, c]));
    return (await Promise.all(inCache.elenco.map(async (g) => ({
      ...g,
      ...(g.evento && visti.has(g.evento.id) ? { evento: visti.get(g.evento.id), titolo: visti.get(g.evento.id)!.titolo } : {}),
      foto: await Promise.all(g.foto.filter((f) => sulSito(f.visibilita)).map(async (f) => {
        const p = await personaVista(f.caricatoDa);
        return { ...f, caricatoDa: p.email, chi: p.chi };
      })),
    })))).filter((g) => g.foto.length);
  }
  return tutte ? inCache.elenco : inCache.elenco.map((g) => ({ ...g, foto: g.foto.filter((f) => f.visibilita !== 'nascosta') })).filter((g) => g.foto.length);
}

// Le ultime foto caricate che vedono i coristi (Bacheca), la più recente prima
export const ultimeFoto = async (quante = 6) =>
  (await fotoDeiConcerti()).flatMap((g) => g.foto.map((f) => ({ ...f, titolo: g.titolo }))).sort((a, b) => b.caricata.localeCompare(a.caricata)).slice(0, quante);

// Chi non è nella scheda Coristi (un redattore, un account di prova): «nome.cognome@…» → «Nome C.»
const nomeDaEmail = (email: string) => {
  const [nome = '', ...resto] = email.split('@')[0].split(/[._-]+/).filter(Boolean);
  const cognome = resto.at(-1) ?? '';
  return nome ? `${nome.charAt(0).toUpperCase()}${nome.slice(1)}${cognome ? ` ${cognome.charAt(0).toUpperCase()}.` : ''}` : email || 'Redazione';
};

// Tutte le foto da Drive, anche nascoste, per concerto
async function leggiFoto(): Promise<ConcertoConFoto[]> {
  const [cartelle, elenco, concerti] = await Promise.all([fileIn(DRIVE_CARTELLA_FOTO_CONCERTI!, true), coristiVeri().catch(() => []), concertiPerFoto(true).catch(() => [] as ConcertoScelta[])]);
  const scelte = cartelle.filter((c) => /^\d{4}-\d{2}-\d{2}/.test(c.name));
  const perCartella = await fileInCartelle(scelte.map((c) => c.id));
  const dentro = scelte.map((c) => ({ c, file: perCartella.get(c.id) ?? [] }));
  const perConcerto = new Map<string, ConcertoConFoto>();
  for (const { c, file } of dentro) {
    for (const f of file.filter((x) => x.mimeType !== CARTELLA && x.mimeType.startsWith('image/'))) {
      const p = f.appProperties ?? {};
      const visibilita = (VISIBILITA.find((v) => v === p.visibilita) ?? 'coristi') as Visibilita;
      const data = p.data ?? c.name.slice(0, 10);
      const evento = concerti.find((e) => e.id === p.evento) ?? concerti.find((e) => e.data === data);
      const k = `${data}|${evento?.id ?? c.name}`;
      if (!perConcerto.has(k)) perConcerto.set(k, { data, titolo: evento?.titolo ?? (c.name.slice(11) || 'Concerto'), evento, foto: [] });
      const email = p.caricatoDa ?? '';
      const cc = elenco.find((x) => x.email === normalizza(email) || (x.emailPersonale && normalizza(x.emailPersonale) === normalizza(email)));
      perConcerto.get(k)!.foto.push({ id: f.id, data, evento: evento?.id, caricatoDa: email, chi: cc ? nomeBreve(cc) : nomeDaEmail(email), visibilita, caricata: f.createdTime, larghezza: f.imageMediaMetadata?.width, altezza: f.imageMediaMetadata?.height, byte: f.size ? Number(f.size) : undefined, md5: f.md5Checksum, copertina: p.copertina === 'sì', decisa: Boolean(p.decisaDa), ordineHome: p.ordineHome ? Number(p.ordineHome) : undefined });
    }
  }
  return [...perConcerto.values()].sort((a, b) => b.data.localeCompare(a.data));
}

// Caricamento da un corista (/area/foto/carica): solo immagini, per un concerto già fatto. I redattori
// (dal modulo del concerto) passano anche cerca, che trova un concerto non ancora nell'elenco: per
// esempio uno vecchio appena creato, che entra nell'archivio del sito solo dopo la pubblicazione
export const rispondiFotoCorista = (request: Request, email: string, cerca?: (id: string) => Promise<ConcertoScelta | undefined>) => rispondiCaricamento(request, async (d) => {
  if (!configurato()) throw new Error('manca la variabile DRIVE_CARTELLA_FOTO_CONCERTI sul server');
  // Il tipo, o almeno l'estensione: alcuni browser non dicono il tipo delle foto HEIC dell'iPhone
  if (!/^image\/(jpeg|png|webp|avif|heic|heif)$/.test(String(d.tipo)) && !/\.(jpe?g|png|webp|avif|heic|heif)$/i.test(d.nome)) throw new Error(`«${d.nome}» non è una foto (JPEG, PNG, WebP, HEIC).`);
  // Senza tipo, dall'estensione: su Drive la foto deve risultare un'immagine
  if (!/^image\//.test(String(d.tipo))) {
    const est = d.nome.toLowerCase().match(/\.([a-z]+)$/)?.[1] ?? '';
    d.tipo = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', avif: 'image/avif', heic: 'image/heic', heif: 'image/heif' }[est] ?? 'image/jpeg';
  }
  const concerto = (await concertiPerFoto()).find((e) => e.id === String(d.evento)) ?? (await cerca?.(String(d.evento)));
  if (!concerto || concerto.data > oggi()) throw new Error('Concerto non trovato: si caricano le foto dei concerti già fatti.');
  const cartella = await cartellaIn(DRIVE_CARTELLA_FOTO_CONCERTI!, `${concerto.data} ${concerto.titolo}`.slice(0, 120));
  return { cartella, nome: d.nome, appProperties: { caricatoDa: email, evento: concerto.id, data: concerto.data, visibilita: 'coristi' } };
}, async () => svuota());

// La foto deve stare in una sottocartella della cartella Foto dei concerti
async function controlla(id: string) {
  const f = await leggiFile(id);
  const cartella = f.parents?.[0] && (await leggiFile(f.parents[0]));
  if (!cartella?.parents?.includes(DRIVE_CARTELLA_FOTO_CONCERTI!)) throw new Error('Non è una foto dei concerti.');
  return f;
}

// Un corista toglie una sua foto, ma non se è già sul sito pubblico (Sito o Home: lì decidono i redattori);
// i redattori qualunque (cestino del Drive condiviso, si recupera per 30 giorni)
export async function togliFoto(id: string, email: string, redattore = false) {
  const f = await controlla(id);
  if (!redattore && normalizza(f.appProperties?.caricatoDa ?? '') !== normalizza(email)) throw new Error('Puoi togliere solo le foto che hai caricato tu.');
  if (!redattore && sulSito((f.appProperties?.visibilita ?? 'coristi') as Visibilita)) throw new Error('Questa foto è sul sito pubblico: per toglierla scrivi ai redattori.');
  await cestina(id);
  dimentica(id);
  svuota();
}

const proprieta = (id: string, appProperties: Record<string, string | null>) =>
  google(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?supportsAllDrives=true&fields=id`, { method: 'PATCH', body: JSON.stringify({ appProperties }) });

// I redattori decidono chi la vede. Una foto che esce dal sito pubblico non è più la copertina
// (su Drive una proprietà si toglie scrivendola null)
export async function cambiaVisibilita(id: string, visibilita: Visibilita, email: string) {
  if (!VISIBILITA.includes(visibilita)) throw new Error('Visibilità non valida.');
  await controlla(id);
  await proprieta(id, { visibilita, decisaDa: email, ...(sulSito(visibilita) ? {} : { copertina: null }), ...(visibilita === 'home' ? {} : { ordineHome: null }) });
  dimentica(id);
  svuota();
}

// La copertina del concerto (dal 13/10/2026): una sola per concerto, cioè per cartella; nelle schede del
// sito, nell'album della pagina Foto e per prima nella galleria. La copertina è sempre sul sito: una foto
// solo per i coristi o nascosta diventa «Sito». Risponde con la visibilità che ha ora
export async function scegliCopertina(id: string, si: boolean, email: string): Promise<Visibilita> {
  const f = await controlla(id);
  const prima = (VISIBILITA.find((v) => v === f.appProperties?.visibilita) ?? 'coristi') as Visibilita;
  if (!si) {
    await proprieta(id, { copertina: null });
    svuota();
    return prima;
  }
  const altre = (await fileIn(f.parents![0])).filter((x) => x.id !== id && x.appProperties?.copertina === 'sì');
  await Promise.all(altre.map((x) => proprieta(x.id, { copertina: null })));
  const visibilita = sulSito(prima) ? prima : 'pubblica';
  await proprieta(id, { copertina: 'sì', visibilita, decisaDa: email });
  dimentica(id);
  svuota();
  return visibilita;
}

// Le foto «Home» nell'ordine del carosello: prima quelle messe in ordine dai redattori, poi le altre
// (le ultime messe «Home»), dal concerto più recente. Le stesse regole di fotoInHome in src/motore/coro.ts
export async function fotoDelCarosello() {
  return (await fotoDeiConcerti(true))
    .flatMap((g) => g.foto.filter((f) => f.visibilita === 'home').map((f) => ({ ...f, titolo: g.titolo })))
    .sort((a, b) => (a.ordineHome ?? Infinity) - (b.ordineHome ?? Infinity) || b.data.localeCompare(a.data) || b.caricata.localeCompare(a.caricata));
}

// I redattori riordinano il carosello: ids = tutte le foto «Home» nel nuovo ordine. Si riscrive solo la
// posizione di quelle che cambiano
export async function ordinaCarosello(ids: string[]) {
  const attuali = new Map((await fotoDelCarosello()).map((f) => [f.id, f]));
  if (ids.some((id) => !attuali.has(id))) throw new Error('Una delle foto non è più «Home»: ricarica la pagina.');
  const cambiate = ids.map((id, i) => ({ id, ordine: i + 1 })).filter(({ id, ordine }) => attuali.get(id)!.ordineHome !== ordine);
  for (let i = 0; i < cambiate.length; i += 5) {
    await Promise.all(cambiate.slice(i, i + 5).map(({ id, ordine }) => proprieta(id, { ordineHome: String(ordine) })));
  }
  svuota();
}
