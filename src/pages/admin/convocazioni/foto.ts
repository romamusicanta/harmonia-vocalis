// Foto della convocazione dal modulo dei redattori (src/area/fotoConvocazioni.ts): caricamento a pezzi
// o importazione dal Chorus Repository; con x-azione "didascalia" (id, didascalia) cambia la
// didascalia, con "togli" (id) la foto va nel cestino del Drive condiviso
import type { APIRoute } from 'astro';
import { cambiaDidascalia, rispondiFotoConvocazione, togliFotoConvocazione } from '../../../area/fotoConvocazioni';
import { spiegaTesto } from '../../../area/errori';

export const prerender = false;
export const POST: APIRoute = async ({ request, locals }) => {
  const azione = request.headers.get('x-azione');
  if (azione === 'togli' || azione === 'didascalia') {
    try {
      const d = await request.json();
      if (azione === 'togli') await togliFotoConvocazione(String(d.id ?? ''));
      else await cambiaDidascalia(String(d.id ?? ''), String(d.didascalia ?? ''));
      return Response.json({ ok: true });
    } catch (e) {
      return Response.json({ ok: false, errore: spiegaTesto(e) }, { status: 500 });
    }
  }
  return rispondiFotoConvocazione(request, locals.sessione!.email);
};
