import { useRouterState } from '@tanstack/react-router';
import { WifiOff } from 'lucide-react';
import { useNetz } from '@/server/verbindung';
import { TEXTE } from './Anfang';
import { SICHTBAR } from './bereiche';

/** Steht über jeder Seite, solange nichts Neues ankommen kann. */
export function Verbindungshinweis() {
  const netz = useNetz();
  const pfad = useRouterState({ select: (s) => s.location.pathname });
  // Dort sagt es noch die Überschrift, siehe `Anfang`.
  const zeigen = netz !== 'da' && (SICHTBAR.termine || pfad !== '/');
  return (
    <div role="status" className="shrink-0">
      {zeigen && (
        <p className="flex items-start gap-3 bg-surface px-5 py-2.5 text-[15px] leading-snug">
          <WifiOff size={18} className="mt-px shrink-0 text-soft" aria-hidden />
          <span>
            <span className="font-semibold">{TEXTE[netz].titel.replace(/\.$/, '')}.</span>{' '}
            <span className="text-soft">{TEXTE[netz].text}</span>
          </span>
        </p>
      )}
    </div>
  );
}
