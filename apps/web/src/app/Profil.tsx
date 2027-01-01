import { Link } from '@tanstack/react-router';
import { ChevronRight, LifeBuoy, LogOut, Smartphone, UserPlus } from 'lucide-react';
import { useState } from 'react';
import { mitglied } from '@/domain/mitglieder';
import { useZugriff } from '@/server/schluessel';
import { meldeAb, SERVER_FEHLT, useAngemeldet } from '@/server/zugang';
import { Bild, Fehler, Kopf } from './bausteine';
import { SICHTBAR } from './bereiche';
import { useBreit } from './breit';
import { Fusszeile } from './Fusszeile';
import { useIch } from './ich';
import { PushZeile } from './Push';

export function Profil() {
  const m = mitglied(useIch());
  const breit = useBreit();
  const { data: ich } = useAngemeldet();
  const { data: zugriff } = useZugriff();
  const [fehler, setFehler] = useState('');
  const zeile = 'flex min-h-14 w-full items-center gap-3 text-left';
  return (
    <>
      <Kopf titel="Profil" />
      <div className="verlauf flex flex-col px-5 pt-3 pb-10 lg:pr-[calc(100%-32rem)] lg:pl-10 xl:pl-14">
        <div className="flex items-center gap-4">
          <Bild m={m} className="size-16 text-2xl" />
          <div className="min-w-0">
            <h1 className="text-3xl font-bold tracking-tight wrap-anywhere">{m.name}</h1>
            <p className="wrap-anywhere text-soft">{ich?.email}</p>
          </div>
        </div>
        <div className="mt-10 divide-y divide-line border-y border-line">
          <Link to="/einladen" className={zeile}>
            <UserPlus size={22} className="text-accent" />
            <span className="flex-1 font-semibold">Leute einladen</span>
            <ChevronRight size={20} className="text-soft" />
          </Link>
          {SICHTBAR.geraet && (
            <Link to="/geraet" className={zeile}>
              <Smartphone size={22} className="text-accent" />
              <span className="flex-1 font-semibold">
                {zugriff && !zugriff.schluessel ? 'Code scannen' : 'Gerät hinzufügen'}
              </span>
              <ChevronRight size={20} className="text-soft" />
            </Link>
          )}
          {SICHTBAR.geraet && (
            <Link to="/wiederherstellung" className={zeile}>
              <LifeBuoy size={22} className="text-accent" />
              <span className="flex-1 font-semibold">Wiederherstellungscode</span>
              <ChevronRight size={20} className="text-soft" />
            </Link>
          )}
          <PushZeile />
          <button
            className={zeile}
            onClick={() => void meldeAb().catch(() => setFehler(SERVER_FEHLT))}
          >
            <LogOut size={22} className="text-accent" />
            <span className="font-semibold">Abmelden</span>
          </button>
        </div>
        {fehler && <Fehler className="mt-4">{fehler}</Fehler>}
        {!breit && <Fusszeile className="mt-auto pt-10" />}
      </div>
    </>
  );
}
