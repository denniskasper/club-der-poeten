import { useVerbindung } from '@/server/verbindung';
import { Profilbild } from './bausteine';
import { InstallierenHinweis } from './Installieren';

export const TEXTE = {
  wartet: { titel: 'Verbinde mit dem Server …', text: '' },
  offen: { titel: 'Der Server ist erreichbar.', text: 'Termine, Chat und Geld kommen noch dazu.' },
  getrennt: {
    titel: 'Der Server ist nicht erreichbar.',
    text: 'Die App verbindet sich von selbst wieder.',
  },
  offline: {
    titel: 'Du bist offline',
    text: 'Sobald du wieder Netz hast, verbindet sich die App von selbst.',
  },
};

/** Steht am Start, bis die Termine mit dem Server verbunden sind. */
export function Anfang() {
  const { titel, text } = TEXTE[useVerbindung()];
  return (
    <div className="verlauf px-5 pb-10 lg:px-10 lg:pt-8 xl:px-14">
      <header className="flex h-16 items-center justify-between lg:hidden">
        <p className="font-bold">Club der Poeten</p>
        <Profilbild />
      </header>
      <div className="space-y-3 pt-6" role="status">
        <h1 className="text-4xl font-bold tracking-tight text-balance">{titel}</h1>
        <p className="text-[17px] text-soft">{text}</p>
      </div>
      <InstallierenHinweis className="mt-8" />
    </div>
  );
}
