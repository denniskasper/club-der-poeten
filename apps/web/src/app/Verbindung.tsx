import { WifiOff } from 'lucide-react';
import { useNetz } from '@/server/verbindung';

export const TEXTE = {
  getrennt: {
    titel: 'Der Server ist nicht erreichbar.',
    text: 'Die App verbindet sich von selbst wieder.',
  },
  offline: {
    titel: 'Du bist offline',
    text: 'Sobald du wieder Netz hast, verbindet sich die App von selbst.',
  },
};

/** Steht über jeder Seite, solange nichts Neues ankommen kann. */
export function Verbindungshinweis() {
  const netz = useNetz();
  return (
    <div role="status" className="shrink-0">
      {netz !== 'da' && (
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
