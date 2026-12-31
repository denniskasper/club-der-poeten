import { Camera, Images, X } from 'lucide-react';
import { useRef, useState, type ChangeEvent } from 'react';
import type { Foto } from '@cdp/regeln/typen';
import { FOTO_FEHLER, liesFoto } from '@/foto';

/** Größer als Fotos im Chat, damit auch Kleingedrucktes lesbar bleibt. */
const MAXIMAL = 1600;

export function BelegWahl({
  art = 'Beleg',
  beleg,
  setBeleg,
}: {
  art?: 'Beleg' | 'Nachweis';
  beleg?: Foto;
  setBeleg: (beleg?: Foto) => void;
}) {
  const kamera = useRef<HTMLInputElement>(null);
  const galerie = useRef<HTMLInputElement>(null);
  const [fehler, setFehler] = useState('');
  const knopf = 'flex h-13 items-center justify-center gap-2.5 rounded-2xl bg-tint/5 font-semibold';

  async function uebernimm(e: ChangeEvent<HTMLInputElement>) {
    const gewaehlt = e.target.files?.[0];
    e.target.value = '';
    if (!gewaehlt) return;
    try {
      setBeleg(await liesFoto(gewaehlt, art, MAXIMAL));
      setFehler('');
    } catch {
      setFehler(FOTO_FEHLER);
    }
  }

  return (
    <div>
      <p className="mb-1.5 text-[15px] font-semibold">{art} (freiwillig)</p>
      {beleg ? (
        <div className="flex items-center gap-4">
          <BelegBild beleg={beleg} />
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
      {fehler && (
        <p role="alert" className="mt-2 text-[15px] font-semibold">
          {fehler}
        </p>
      )}
    </div>
  );
}

/** Kleine Vorschau, die sich beim Antippen groß öffnet. */
export function BelegBild({ beleg }: { beleg: Foto }) {
  const gross = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button
        type="button"
        aria-label={`${beleg.alt} groß ansehen`}
        className="shrink-0 overflow-hidden rounded-xl border border-line"
        onClick={() => gross.current?.showModal()}
      >
        <img src={beleg.src} alt="" className="h-28 w-21 object-cover object-top" />
      </button>
      <dialog
        ref={gross}
        aria-label={beleg.alt}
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
            src={beleg.src}
            alt={beleg.alt}
            width={beleg.breite}
            height={beleg.hoehe}
            className="h-auto w-full max-w-2xl"
          />
        </div>
      </dialog>
    </>
  );
}
