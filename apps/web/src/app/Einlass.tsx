import type { Ich } from '@cdp/regeln/schnittstelle';
import { Outlet, useRouterState } from '@tanstack/react-router';
import { useEffect } from 'react';
import { useMitglieder } from '@/domain/mitglieder';
import { starteVerbindung } from '@/server/verbindung';
import { useAngemeldet } from '@/server/zugang';
import { TEXTE } from './Anfang';
import { IchKontext } from './ich';
import { Rahmen } from './Rahmen';
import { Tuer, Zugang } from './Zugang';

/** Zeigt die App nur, wenn jemand angemeldet ist. Einen Einladungslink kann jeder öffnen. */
export function Einlass() {
  const { data: ich, isError } = useAngemeldet();
  const eingeladen = useRouterState({ select: (s) => s.location.pathname === '/einladung' });
  if (ich === undefined) return <Warten getrennt={isError} />;
  if (eingeladen) return <Outlet />;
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
  if (!getrennt) return null;
  return (
    <Tuer titel={TEXTE.getrennt.titel}>
      <p className="text-soft">{TEXTE.getrennt.text}</p>
    </Tuer>
  );
}
