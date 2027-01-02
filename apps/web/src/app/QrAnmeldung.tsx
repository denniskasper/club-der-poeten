import { useRef } from 'react';
import { meldeMitQrCodeAn, type Scheitern } from '@/server/geraetecode';
import { SERVER_FEHLT } from '@/server/zugang';
import { Kamera, schritte, SPEICHERN } from './Kamera';
import { Tuer } from './Zugang';

const TEXTE: Record<Scheitern, string> = {
  fremd:
    'Dieser Code gehört nicht zum „Club der Poeten“. Den richtigen findest du auf deinem anderen Gerät unter „Gerät hinzufügen“.',
  nurSchluessel:
    'Mit diesem Code kannst du dich nicht anmelden. Melde dich zuerst per E-Mail an und scanne ihn danach noch einmal.',
  ungueltig: 'Dieser Code gilt nicht mehr. Lass dir auf deinem anderen Gerät einen neuen zeigen.',
  zuOft:
    'Das waren zu viele Versuche. Melde dich per E-Mail an oder versuche es in einer Stunde wieder.',
  speicher: SPEICHERN,
  server: SERVER_FEHLT,
};

/** Meldet dieses Gerät mit dem Code eines anderen eigenen an. Danach zeigt `Einlass` die App. */
export function QrAnmeldung({ zurueck }: { zurueck: () => void }) {
  // Denselben Code lehnt der Server wieder ab, und jeder Versuch zählt.
  const abgelehnt = useRef(new Map<string, string>());
  const gefunden = async (code: string) => {
    const bekannt = abgelehnt.current.get(code);
    if (bekannt) return bekannt;
    const scheitern = await meldeMitQrCodeAn(code);
    if (!scheitern) return;
    if (scheitern === 'ungueltig' || scheitern === 'zuOft')
      abgelehnt.current.set(code, TEXTE[scheitern]);
    return TEXTE[scheitern];
  };
  return (
    <Tuer titel="Halte die Kamera auf den Code">
      <Kamera gefunden={gefunden} sonst="melde dich per E-Mail an" />
      <ol className={schritte}>
        <li>Nimm ein Gerät, auf dem du schon angemeldet bist.</li>
        <li>
          Öffne dort das Profil und tippe auf „Gerät hinzufügen“, dann auf „Mein neues Gerät“.
        </li>
        <li>Scanne den Code hier in der App, nicht mit der Kamera-App.</li>
      </ol>
      <button
        className="mt-4 flex min-h-11 items-center font-semibold text-accent"
        onClick={zurueck}
      >
        Mit E-Mail anmelden
      </button>
    </Tuer>
  );
}
