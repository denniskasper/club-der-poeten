import type { Ich } from '@cdp/regeln/schnittstelle';
import { Outlet, useRouterState } from '@tanstack/react-router';
import { useEffect } from 'react';
import { useMitglieder } from '@/domain/mitglieder';
import { abfragen } from '@/server/anfrage';
import { starteVerbindung } from '@/server/verbindung';
import { useAngemeldet } from '@/server/zugang';
import { TEXTE } from './Anfang';
import { IchKontext } from './ich';
import { Rahmen } from './Rahmen';
import { Tuer, Zugang } from './Zugang';

/** Diese Seiten kann jeder öffnen. Sie zeigen nichts von der Gruppe. */
const OHNE_ANMELDUNG = ['/einladung', '/installieren'];

/** Zeigt die App nur, wenn jemand angemeldet ist. */
export function Einlass() {
  const { data: ich, isError } = useAngemeldet();
  const offen = useRouterState({ select: (s) => OHNE_ANMELDUNG.includes(s.location.pathname) });
  if (ich === undefined) return <Warten getrennt={isError} />;
  if (offen) return <Outlet />;
  return ich ? <Drinnen ich={ich} /> : <Zugang />;
}

function Drinnen({ ich }: { ich: Ich }) {
  useEffect(starteVerbindung, []);
  const { data: mitglieder, isError } = useMitglieder();
  if (!mitglieder) return <Warten getrennt={isError} />;
  return (
    <IchKontext value={ich.id}>
      <Rahmen />
    </IchKontext>
  );
}

function Warten({ getrennt }: { getrennt: boolean }) {
  useEffect(() => {
    const neu = () => void abfragen.invalidateQueries();
    addEventListener('online', neu);
    return () => removeEventListener('online', neu);
  }, []);
  if (!getrennt && navigator.onLine) return null;
  const { titel, text } = navigator.onLine ? TEXTE.getrennt : TEXTE.offline;
  return (
    <Tuer titel={titel}>
      <p className="text-soft">{text}</p>
    </Tuer>
  );
}
