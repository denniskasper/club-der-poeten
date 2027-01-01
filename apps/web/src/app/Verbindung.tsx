import { useVerbindung } from '@/server/verbindung';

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

/** Sagt am Start, warum gerade nichts Neues kommt. Was schon geladen ist, bleibt darunter stehen. */
export function Verbindungshinweis({ className }: { className: string }) {
  const getrennt = useVerbindung() === 'getrennt';
  const { titel, text } = navigator.onLine ? TEXTE.getrennt : TEXTE.offline;
  return (
    <div role="status">
      {getrennt && (
        <div className={`rounded-2xl bg-surface px-4 py-3 ${className}`}>
          <p className="font-semibold">{titel}</p>
          <p className="text-[15px] text-soft">{text}</p>
        </div>
      )}
    </div>
  );
}
