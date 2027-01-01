import { Link, Navigate } from '@tanstack/react-router';
import { ChevronRight, EllipsisVertical, Share, SquarePlus } from 'lucide-react';
import type { ReactNode } from 'react';
import { GERAET, IN_DER_APP, merkeInstalliert, useInstallation } from './installation';
import { Tuer } from './Zugang';

const TITEL = 'Leg die App auf den Startbildschirm';

/** Führt zur Anleitung, solange die App auf diesem Handy nicht installiert ist. */
export function InstallierenHinweis({ className }: { className: string }) {
  const { installiert } = useInstallation();
  if (GERAET === 'computer' || installiert) return null;
  return (
    <Link
      to="/installieren"
      className={`flex min-h-16 items-center gap-3.5 rounded-2xl bg-eigene py-3 pr-3 pl-4 leading-snug font-semibold active:scale-[.98] ${className}`}
    >
      <img src="/favicon.svg" alt="" className="size-10 shrink-0" />
      <span className="flex-1">{TITEL}</span>
      <ChevronRight size={20} className="shrink-0 text-accent" />
    </Link>
  );
}

/** Ein Zeichen, wie es im Browser aussieht, damit man es dort wiederfindet. */
const zeichen = 'mx-0.5 inline-block size-[1.2em] align-[-0.2em] text-accent';

const SCHRITTE: Record<'apple' | 'android', ReactNode[]> = {
  apple: [
    <>
      Tippe in Safari auf „Teilen“ <Share aria-hidden className={zeichen} />. Fehlt das Zeichen,
      steckt es hinter den drei Punkten.
    </>,
    <>
      Scrolle nach unten und wähle „Zum Home-Bildschirm“{' '}
      <SquarePlus aria-hidden className={zeichen} />.
    </>,
    <>Tippe auf „Hinzufügen“.</>,
    <>Öffne „Club der Poeten“ vom Startbildschirm und melde dich dort an.</>,
  ],
  android: [
    <>
      Öffne im Browser das Menü mit den drei Punkten{' '}
      <EllipsisVertical aria-hidden className={zeichen} />.
    </>,
    <>Wähle „Zum Startbildschirm hinzufügen“ oder „App installieren“.</>,
    <>Bestätige mit „Installieren“.</>,
    <>Öffne „Club der Poeten“ vom Startbildschirm.</>,
  ],
};

const verweis = 'flex min-h-11 w-fit items-center font-semibold text-accent';

/** Die Anleitung passt zum Gerät. In der installierten App gibt es sie nicht. */
export function Installieren() {
  const { installiert, installiere } = useInstallation();
  if (IN_DER_APP) return <Navigate to="/" replace />;
  const zurueck = (
    <Link to="/" className={verweis}>
      Zurück
    </Link>
  );

  if (GERAET === 'computer')
    return (
      <Tuer titel={TITEL}>
        <p className="mb-6 text-soft">
          Öffne diese Adresse auf deinem Handy, dort steht, wie es geht. Am Computer benutzt du die
          App im Browser.
        </p>
        {zurueck}
      </Tuer>
    );

  if (installiert)
    return (
      <Tuer titel="Die App liegt auf deinem Startbildschirm">
        <p className="mb-6 text-soft">Öffne sie ab jetzt dort.</p>
        <button className={verweis} onClick={() => merkeInstalliert(false)}>
          Anleitung wieder zeigen
        </button>
        {zurueck}
      </Tuer>
    );

  return (
    <Tuer titel={TITEL}>
      <p className="text-soft">Dann öffnet sie sich wie jede andere App, ohne Browserleiste.</p>
      {installiere ? (
        <button
          className="mt-8 h-13 w-full rounded-full bg-accent text-lg font-semibold text-on-accent active:scale-[.98]"
          onClick={installiere}
        >
          App installieren
        </button>
      ) : (
        <ol className="mt-8 list-decimal space-y-4 pl-6 marker:font-semibold marker:text-soft">
          {SCHRITTE[GERAET].map((schritt, i) => (
            <li key={i} className="pl-1.5">
              {schritt}
            </li>
          ))}
        </ol>
      )}
      {GERAET === 'apple' && (
        <section className="mt-8 rounded-3xl bg-eigene p-5">
          <h2 className="font-bold">Melde dich in der App an, nicht hier</h2>
          <p className="mt-1.5">
            Safari und die App teilen ihren Speicher nicht. Bist du nur hier angemeldet, weiß die
            App nichts davon. Auch „Gerät hinzufügen“ gehört deshalb in die App auf dem
            Startbildschirm.
          </p>
        </section>
      )}
      <div className="mt-6">
        <button className={verweis} onClick={() => merkeInstalliert(true)}>
          Sie liegt schon dort
        </button>
        {zurueck}
      </div>
    </Tuer>
  );
}
