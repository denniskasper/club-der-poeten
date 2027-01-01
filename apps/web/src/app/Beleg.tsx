import { Camera, ImageIcon, Images, X } from 'lucide-react';
import { useRef, useState, type ChangeEvent } from 'react';
import type { Fotoinhalt } from '@cdp/regeln/schnittstelle';
import { FOTO_FEHLER, verkleinere, type Bilddatei } from '@/foto';
import { useAdresse, useDatei } from '@/server/dateien';
import { Fehler } from './bausteine';

type Art = 'Beleg' | 'Nachweis';

/** So breit bleibt auch ein langer Kassenzettel, sonst wäre seine Schrift nicht mehr lesbar. */
const LESBAR = 800;

export function BelegWahl({
  art = 'Beleg',
  beleg,
  setBeleg,
  setKommt,
}: {
  art?: Art;
  /** Gerade ausgewählt oder schon früher mitgeschickt. */
  beleg?: Bilddatei | Fotoinhalt;
  setBeleg: (beleg?: Bilddatei) => void;
  /** Sagt, ob gerade ein Bild verkleinert wird. Solange lässt sich nichts abschicken. */
  setKommt: (kommt: boolean) => void;
}) {
  const kamera = useRef<HTMLInputElement>(null);
  const galerie = useRef<HTMLInputElement>(null);
  const [fehler, setFehler] = useState('');
  const knopf = 'flex h-13 items-center justify-center gap-2.5 rounded-2xl bg-tint/5 font-semibold';

  async function uebernimm(e: ChangeEvent<HTMLInputElement>) {
    const gewaehlt = e.target.files?.[0];
    e.target.value = '';
    if (!gewaehlt) return;
    setKommt(true);
    try {
      setBeleg(await verkleinere(gewaehlt, LESBAR));
      setFehler('');
    } catch {
      setFehler(FOTO_FEHLER);
    } finally {
      setKommt(false);
    }
  }

  return (
    <div>
      <p className="mb-1.5 text-[15px] font-semibold">{art} (freiwillig)</p>
      {beleg ? (
        <div className="flex items-center gap-4">
          {'datei' in beleg ? (
            <BelegBild art={art} beleg={beleg} />
          ) : (
            <Vorschau art={art} bild={beleg} />
          )}
          <button
            type="button"
            className="h-11 font-semibold text-soft"
            onClick={() => setBeleg(undefined)}
          >
            {art} entfernen
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2 pointer-fine:grid-cols-1">
          <button
            type="button"
            className={`${knopf} pointer-fine:hidden`}
            onClick={() => kamera.current?.click()}
          >
            <Camera size={20} className="text-soft" />
            Kamera
          </button>
          <button type="button" className={knopf} onClick={() => galerie.current?.click()}>
            <Images size={20} className="text-soft" />
            <span className="pointer-fine:hidden">Galerie</span>
            <span className="hidden pointer-fine:inline">Bild auswählen</span>
          </button>
        </div>
      )}
      {/* Mit `capture` öffnet das Handy direkt die Kamera, ohne nur die Fotoauswahl. */}
      <input
        ref={kamera}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        onChange={uebernimm}
      />
      <input ref={galerie} type="file" accept="image/*" hidden onChange={uebernimm} />
      {fehler && <Fehler className="mt-2">{fehler}</Fehler>}
    </div>
  );
}

/** Lädt und entschlüsselt das Bild, sobald dieser Baustein steht. */
export function BelegBild({ art, beleg }: { art: Art; beleg: Fotoinhalt }) {
  const { data, isError, failureCount } = useDatei(beleg.datei);
  const { breite, hoehe } = beleg;
  if (data) return <Vorschau art={art} bild={{ blob: data, breite, hoehe }} />;
  return (
    <div className="flex items-center gap-4">
      <span className="grid h-28 w-21 shrink-0 place-items-center rounded-xl border border-line bg-tint/5 text-soft">
        <ImageIcon size={24} aria-hidden />
      </span>
      <p role="status" className="text-[15px] text-soft">
        {isError
          ? `Dieser ${art} lässt sich nicht anzeigen`
          : failureCount > 0
            ? `Der ${art} lädt, sobald das Netz besser ist`
            : `${art} wird geladen …`}
      </p>
    </div>
  );
}

/** Klein, und beim Antippen groß. */
function Vorschau({ art, bild: { blob, breite, hoehe } }: { art: Art; bild: Bilddatei }) {
  const gross = useRef<HTMLDialogElement>(null);
  const adresse = useAdresse(blob);
  return (
    <>
      <button
        type="button"
        aria-label={`${art} groß ansehen`}
        className="shrink-0 overflow-hidden rounded-xl border border-line"
        onClick={() => gross.current?.showModal()}
      >
        <img src={adresse} alt="" className="h-28 w-21 object-cover object-top" />
      </button>
      <dialog
        ref={gross}
        aria-label={art}
        className="m-0 h-dvh max-h-none w-screen max-w-none overflow-y-auto bg-black/90 backdrop:bg-black/60"
        onClick={() => gross.current?.close()}
      >
        <button
          type="button"
          aria-label="Schließen"
          className="fixed top-3 right-3 grid size-11 place-items-center rounded-full bg-black/70 text-white"
        >
          <X size={22} />
        </button>
        <div className="grid min-h-full place-items-center">
          <img
            src={adresse}
            alt={art}
            width={breite}
            height={hoehe}
            className="h-auto w-full max-w-2xl"
          />
        </div>
      </dialog>
    </>
  );
}
