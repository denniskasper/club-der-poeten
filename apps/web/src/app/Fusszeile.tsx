import { Heart } from 'lucide-react';

/**
 * Setzt `vite.config.ts` beim Bauen ein. So steht hier, was auf diesem Gerät läuft, auch wenn der
 * Server schon weiter ist. Leer, wenn nichts bekannt ist.
 */
declare const __VERSION__: string;

/** Die Version und ein Herz. Steht am Computer in der Seitenleiste, am Handy im Profil. */
export function Fusszeile({ className }: { className: string }) {
  return (
    <p className={`relative flex shrink-0 justify-between text-[13px] text-soft ${className}`}>
      {__VERSION__ && (
        <span>
          <span className="sr-only">Version </span>
          <span aria-hidden>v</span>
          {__VERSION__}
        </span>
      )}
      <span className="ml-auto">
        <span className="sr-only">mit Liebe gemacht</span>
        <span aria-hidden className="flex items-center gap-1">
          mit
          <Heart size={13} className="fill-current text-aufnahme" />
          gemacht
        </span>
      </span>
    </p>
  );
}
