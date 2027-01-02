import type { Einladungsstand } from '@cdp/regeln/schnittstelle';
import { useState, type FormEvent, type ReactNode } from 'react';
import { Ablehnung } from '@/server/anfrage';
import { bestaetige, fordereCodeAn, SERVER_FEHLT } from '@/server/zugang';
import { beschriftung, Fehler, feldStil } from './bausteine';
import { InstallierenHinweis } from './Installieren';
import { QrAnmeldung } from './QrAnmeldung';

/** Alles, was man sieht, bevor man drin ist. */
export function Tuer({ titel, children }: { titel: string; children: ReactNode }) {
  return (
    <main className="flex h-dvh flex-col overflow-y-auto">
      <title>Club der Poeten</title>
      <div className="mx-auto w-full max-w-[27rem] px-5 pt-[max(3.5rem,14dvh)] pb-10 text-[17px]">
        <img src="/favicon.svg" alt="" className="size-18" />
        <h1 className="mt-7 mb-3 text-4xl font-bold tracking-tight text-balance">{titel}</h1>
        {children}
      </div>
    </main>
  );
}

interface Unterwegs {
  versuch: string;
  email: string;
  name: string;
}

// Beim Wechsel zur E-Mail wirft das Handy die Seite oft aus dem Speicher. Mit dem Tab ist es weg.
const MERKER = 'code-unterwegs';
const merke = (token: string, unterwegs?: Unterwegs) =>
  unterwegs
    ? sessionStorage.setItem(MERKER, JSON.stringify({ token, unterwegs }))
    : sessionStorage.removeItem(MERKER);
function gemerkt(token: string): Unterwegs | undefined {
  const stand = JSON.parse(sessionStorage.getItem(MERKER) ?? 'null');
  return stand?.token === token ? stand.unterwegs : undefined;
}

const FELDER: Record<string, string> = {
  name: 'Schreib deinen Namen dazu, höchstens 40 Zeichen.',
  email: 'Gib eine gültige E-Mail-Adresse ein.',
};

function fehlertext(fehler: unknown): string {
  if (!(fehler instanceof Ablehnung) || fehler.status >= 500) return SERVER_FEHLT;
  if (fehler.status === 429) return 'Das waren zu viele Codes. Versuche es in einer Stunde wieder.';
  if (fehler.status === 410) return 'Der Code gilt nicht mehr. Fordere einen neuen an.';
  return (
    FELDER[fehler.inhalt.felder?.[0] ?? ''] ?? 'Der Code stimmt nicht. Schau noch einmal nach.'
  );
}

/** Führt mit Adresse und Code hinein: mit Einladung zum Beitreten, sonst zum Anmelden. */
export function Zugang({
  einladung,
}: {
  einladung?: { token: string; giltNicht: (stand: Einladungsstand) => void; drin: () => void };
}) {
  const token = einladung?.token ?? '';
  const [unterwegs, setUnterwegs] = useState(() => gemerkt(token));
  const [name, setName] = useState(unterwegs?.name ?? '');
  const [email, setEmail] = useState(unterwegs?.email ?? '');
  const [code, setCode] = useState('');
  const [scannt, setScannt] = useState(false);
  const [laeuft, setLaeuft] = useState(false);
  const [meldung, setMeldung] = useState<{ art: 'alert' | 'status'; text: string }>();

  async function versuche(aktion: () => Promise<void>) {
    if (laeuft) return;
    setLaeuft(true);
    setMeldung(undefined);
    try {
      await aktion();
    } catch (fehler) {
      const stand = fehler instanceof Ablehnung ? fehler.inhalt.stand : undefined;
      if (stand && einladung) {
        merke(token);
        einladung.giltNicht(stand);
      } else setMeldung({ art: 'alert', text: fehlertext(fehler) });
    } finally {
      setLaeuft(false);
    }
  }

  const schicke = async () => {
    const { versuch } = await fordereCodeAn(email, einladung && { token, name });
    const neu = { versuch, email: email.trim(), name };
    merke(token, neu);
    setUnterwegs(neu);
    setCode('');
  };
  const loeseEin = async ({ versuch }: Unterwegs) => {
    await bestaetige(versuch, code);
    merke(token);
    einladung?.drin();
  };
  const beiAbsenden = (aktion: () => Promise<void>) => (e: FormEvent) => {
    e.preventDefault();
    void versuche(aktion);
  };

  const hinweis =
    meldung?.art === 'alert' ? (
      <Fehler>{meldung.text}</Fehler>
    ) : (
      <p role={meldung?.art} className="font-semibold empty:hidden">
        {meldung?.text}
      </p>
    );
  const knopf = (text: string) => (
    <button
      disabled={laeuft}
      className="h-13 w-full rounded-full bg-accent text-lg font-semibold text-on-accent active:scale-[.98] disabled:opacity-60"
    >
      {text}
    </button>
  );

  if (unterwegs)
    return (
      <Tuer titel="Gib den Code ein">
        <p className="wrap-anywhere text-soft">
          {einladung ? (
            <>
              Er kommt gleich per E-Mail an <b className="text-ink">{unterwegs.email}</b> und gilt
              zehn Minuten.
            </>
          ) : (
            <>
              Gehört <b className="text-ink">{unterwegs.email}</b> zu einem Mitglied, kommt er
              gleich per E-Mail. Er gilt zehn Minuten.
            </>
          )}{' '}
          Über denselben Internetanschluss schicken wir einer Adresse höchstens fünf Codes je
          Stunde. Kommt keiner mehr, versuche es über ein anderes Netz oder in einer Stunde wieder.
        </p>
        <form
          noValidate
          className="mt-8 space-y-6"
          onSubmit={beiAbsenden(() => loeseEin(unterwegs))}
        >
          <label className="block">
            <span className={beschriftung}>Code</span>
            <input
              autoFocus
              inputMode="numeric"
              autoComplete="one-time-code"
              placeholder="0000 0000"
              value={code}
              className="h-20 w-full min-w-0 rounded-2xl bg-tint/6 px-4 text-center text-[40px] font-bold tracking-[-0.02em] tabular-nums caret-accent outline-offset-0 placeholder:text-soft/40 focus-visible:outline-accent"
              onChange={(e) => {
                const ziffern = e.target.value.replaceAll(/\D/g, '').slice(0, 8);
                setCode(ziffern.replace(/^(\d{4})(?=\d)/, '$1 '));
              }}
            />
          </label>
          {hinweis}
          {knopf(einladung ? 'Beitreten' : 'Anmelden')}
        </form>
        <div className="mt-4 flex justify-between font-semibold text-accent">
          <button
            className="min-h-11"
            onClick={() =>
              void versuche(async () => {
                await schicke();
                setMeldung({ art: 'status', text: 'Neuer Code angefordert.' });
              })
            }
          >
            Neuen Code schicken
          </button>
          <button
            className="min-h-11"
            onClick={() => {
              merke(token);
              setUnterwegs(undefined);
              setMeldung(undefined);
            }}
          >
            Andere Adresse
          </button>
        </div>
      </Tuer>
    );

  if (scannt) return <QrAnmeldung zurueck={() => setScannt(false)} />;

  return (
    <Tuer titel={einladung ? 'Du bist eingeladen' : 'Club der Poeten'}>
      <p className="text-soft">
        {einladung
          ? 'Sag uns, wie du heißt. Deine Adresse bestätigst du mit einem Code, ein Passwort brauchst du nicht.'
          : 'Melde dich mit deiner E-Mail-Adresse an. Du bekommst einen Code, ein Passwort brauchst du nicht.'}
      </p>
      {/* Beitreten geht nur hier, denn die installierte App kennt den Einladungslink nicht. */}
      {!einladung && <InstallierenHinweis className="mt-6" />}
      <form noValidate className="mt-8 space-y-6" onSubmit={beiAbsenden(schicke)}>
        {einladung && (
          <label className="block">
            <span className={beschriftung}>Dein Name</span>
            <input
              className={feldStil}
              autoComplete="given-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
        )}
        <label className="block">
          <span className={beschriftung}>E-Mail-Adresse</span>
          <input
            type="email"
            autoComplete="email"
            className={feldStil}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </label>
        {hinweis}
        {knopf('Code schicken')}
      </form>
      {!einladung && (
        <>
          <button
            className="mt-3 h-13 w-full rounded-full bg-tint/12 text-lg font-semibold hover:bg-tint/20 active:scale-[.98]"
            onClick={() => setScannt(true)}
          >
            Mit QR-Code anmelden
          </button>
          <p className="mt-3 text-center text-[15px] text-soft">
            Geht, wenn du schon auf einem anderen Gerät angemeldet bist.
          </p>
        </>
      )}
      {!einladung && (
        <p className="mt-8 text-soft">
          Noch nicht dabei? Dann brauchst du einen Einladungslink von einem Mitglied.
        </p>
      )}
    </Tuer>
  );
}
