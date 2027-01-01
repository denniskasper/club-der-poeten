import type { Fotoinhalt } from '@cdp/regeln/schnittstelle';
import { ImageIcon, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Bilddatei } from '@/foto';
import { useAdresse, useDatei } from '@/server/dateien';

/** Ob der Platz im Verlauf schon einmal in der Nähe des Sichtbaren war. Erst dann lohnt das Laden. */
export function useNah<T extends HTMLElement>() {
  const platz = useRef<T>(null);
  const [nah, setNah] = useState(false);
  useEffect(() => {
    const el = platz.current!;
    const beobachter = new IntersectionObserver(
      ([e]) => {
        if (!e?.isIntersecting) return;
        setNah(true);
        beobachter.disconnect();
      },
      { root: el.closest('.verlauf'), rootMargin: '800px 0px' },
    );
    beobachter.observe(el);
    return () => beobachter.disconnect();
  }, []);
  return [platz, nah] as const;
}

/**
 * Ein Foto im Verlauf. Sein Platz steht durch die Maße schon vor dem Laden fest, und geladen wird
 * erst, was in die Nähe des Sichtbaren kommt.
 */
export function Fotobild({ foto, name }: { foto: Fotoinhalt; name: string }) {
  const [platz, nah] = useNah<HTMLSpanElement>();
  const { data, isError, failureCount } = useDatei(foto.datei, nah);
  const adresse = useAdresse(data);

  // Sehr schmale oder breite Bilder bekommen Rand, sonst wären sie kaum zu treffen.
  const verhaeltnis = Math.min(3, Math.max(0.4, foto.breite / foto.hoehe));
  return (
    <span
      ref={platz}
      role="img"
      aria-label={name}
      className="relative grid max-w-full place-items-center overflow-hidden bg-tint/8"
      style={{
        aspectRatio: verhaeltnis,
        width: `max(12rem, min(${foto.breite}px, ${30 * verhaeltnis}rem))`,
      }}
    >
      {adresse ? (
        <img src={adresse} alt="" className="absolute inset-0 size-full object-contain" />
      ) : (
        <span className="grid justify-items-center gap-2 px-4 text-center text-[15px] text-soft">
          <ImageIcon size={24} aria-hidden />
          {isError
            ? 'Dieses Foto lässt sich nicht anzeigen'
            : failureCount > 0 && 'Das Foto lädt, sobald das Netz besser ist'}
        </span>
      )}
    </span>
  );
}

/** Das ausgewählte Foto über dem Textfeld. */
export function Vorschau({
  foto,
  sendet,
  entferne,
}: {
  foto: Bilddatei;
  sendet: boolean;
  entferne: () => void;
}) {
  const adresse = useAdresse(foto.blob);
  return (
    <div className="mb-2 flex items-center gap-3">
      <div className="relative shrink-0">
        <img
          src={adresse}
          alt="Ausgewähltes Foto"
          className={`h-24 max-w-60 min-w-12 rounded-md object-cover ${sendet ? 'opacity-50' : ''}`}
          style={{ aspectRatio: foto.breite / foto.hoehe }}
        />
        {!sendet && (
          <button
            type="button"
            className="absolute top-1 right-1 grid size-8 place-items-center rounded-full bg-black/70 text-white after:absolute after:-inset-1.5"
            aria-label="Foto entfernen"
            onClick={entferne}
          >
            <X size={16} />
          </button>
        )}
      </div>
      <p role="status" className="text-sm text-soft">
        {sendet && 'Foto wird gesendet …'}
      </p>
    </div>
  );
}
