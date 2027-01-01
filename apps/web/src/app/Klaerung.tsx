import { Link } from '@tanstack/react-router';
import { useState, type ReactNode } from 'react';
import { uhrzeit, verlaufTagText } from '@cdp/regeln/datum';
import { euroText, liesBetrag, wegText } from '@cdp/regeln/geld';
import { mitglied } from '@/domain/mitglieder';
import { frageNochEinmal, handle, stelleInDenChat, useZahlungen } from '@/domain/zahlungen';
import type { Bilddatei } from '@/foto';
import { useZugriff } from '@/server/schluessel';
import type { NeueAktion } from '@cdp/regeln/schnittstelle';
import { gehtJetzt } from '@cdp/regeln/zahlungen';
import type { Zahlung } from '@cdp/regeln/typen';
import { Bild, Fehler, feldStil, useSenden } from './bausteine';
import { BelegBild, BelegWahl } from './Beleg';
import { useJetzt } from './heute';
import { useIch } from './ich';

const haupt =
  'h-11 flex-auto whitespace-nowrap rounded-full bg-accent px-4 text-[15px] font-semibold text-on-accent active:scale-[.98] disabled:opacity-35';
const neben =
  'h-11 flex-auto whitespace-nowrap rounded-full bg-tint/12 px-4 text-[15px] font-semibold disabled:opacity-35';
const leise = 'h-11 text-[15px] font-semibold text-soft disabled:opacity-35';

/** Alles zu einer Zahlung, solange sich die beiden noch nicht einig sind. */
export function Klaerung({ zahlung: z }: { zahlung: Zahlung }) {
  const ich = useIch();
  const jetzt = useJetzt();
  /** Der Empfänger will doch schon vor der nächsten Nachfrage antworten. */
  const [dochJetzt, setDochJetzt] = useState(false);
  const empfaenger = z.an === ich;
  if (mitglied(empfaenger ? z.von : z.an).ausgeschieden) return <Allein z={z} />;
  // Wartet nur die Bestätigung, reicht dem Zahler der Hinweis bei der Schuld.
  if (z.status === 'offen' && !empfaenger) return null;
  if (z.status === 'offen')
    return z.wiederAb && z.wiederAb > jetzt && !dochJetzt ? (
      <Spaeter z={z} andereAntwort={() => setDochJetzt(true)} />
    ) : (
      <Frage z={z} spaeter={() => setDochJetzt(false)} />
    );
  return empfaenger ? <WartetAufZahler z={z} /> : <Widerspruch z={z} />;
}

/** Was eins der beiden Mitglieder antwortet. */
function useHandeln(z: Zahlung) {
  const { laeuft, fehler, sende } = useSenden();
  return { laeuft, fehler, tu: (aktion: NeueAktion) => sende(() => handle(z.id, aktion)) };
}

function Kasten({
  z,
  ruhig,
  text,
  fehler,
  children,
}: {
  z: Zahlung;
  ruhig?: boolean;
  text: ReactNode;
  fehler: string;
  children: ReactNode;
}) {
  const andere = mitglied(z.an === useIch() ? z.von : z.an);
  return (
    <section
      id={z.id}
      className={`mt-6 rounded-2xl p-4 ${ruhig ? 'bg-surface' : 'bg-eigene'}`}
      aria-label={`Zahlung ${z.an === andere.id ? 'an' : 'von'} ${andere.name}`}
    >
      <div className="mb-4 flex gap-3">
        <Bild m={andere} />
        <div className="min-w-0 flex-1 self-center leading-snug wrap-anywhere">{text}</div>
      </div>
      {children}
      {fehler && <Fehler className="mt-3">Deine Antwort ist nicht angekommen. {fehler}</Fehler>}
    </section>
  );
}

/** Das Bild, oder wenigstens, dass es eins gibt. */
function Nachweis({ z, className }: { z: Zahlung; className?: string }) {
  if (z.nachweis)
    return (
      <div className={className}>
        <BelegBild art="Nachweis" beleg={z.nachweis} />
      </div>
    );
  if (!z.nachweisUnlesbar) return null;
  return (
    <p className={`text-[15px] text-soft ${className ?? ''}`}>
      Dieses Gerät kann den Nachweis nicht lesen
    </p>
  );
}

/** Die andere Person hat die Gruppe verlassen und kann nicht mehr antworten. */
function Allein({ z }: { z: Zahlung }) {
  const { laeuft, fehler, tu } = useHandeln(z);
  const empfaenger = z.an === useIch();
  const andere = mitglied(empfaenger ? z.von : z.an).name;
  return (
    <Kasten
      z={z}
      fehler={fehler}
      text={
        <>
          {empfaenger ? `${andere} hat dir` : `Du hast ${andere}`} laut Eintrag{' '}
          <strong className="font-semibold">{euroText(z.betrag)}</strong> {wegText(z)} gegeben.
          {z.status === 'teilbetrag' &&
            ` Angekommen sind laut ${empfaenger ? 'dir' : andere} nur ${euroText(z.angekommen!)}.`}
          {z.status === 'ungeklaert' &&
            ` Laut ${empfaenger ? 'dir' : andere} ist nichts angekommen.`}
          <span className="block text-[15px]">
            {andere} ist nicht mehr dabei. Du kannst die Zahlung selbst bestätigen oder
            zurückziehen.
          </span>
        </>
      }
    >
      <Nachweis z={z} className="mb-4" />
      <div className="flex flex-wrap gap-2">
        {z.status === 'teilbetrag' && !empfaenger && (
          <button
            disabled={laeuft}
            className={haupt}
            onClick={() => void tu({ aktion: 'zustimmen', betrag: z.angekommen! })}
          >
            {euroText(z.angekommen!)} bestätigen
          </button>
        )}
        <button
          disabled={laeuft}
          className={z.status === 'teilbetrag' && !empfaenger ? neben : haupt}
          onClick={() => void tu({ aktion: 'bestaetigen' })}
        >
          {z.status === 'teilbetrag' ? `${euroText(z.betrag)} bestätigen` : 'Ja, bestätigen'}
        </button>
        <button
          disabled={laeuft}
          className={neben}
          onClick={() => void tu({ aktion: 'zurueckziehen' })}
        >
          Zurückziehen
        </button>
      </div>
      {z.imChat && <StehtImChat />}
    </Kasten>
  );
}

/** Der Empfänger sagt, ob und wie viel angekommen ist. */
function Frage({ z, spaeter }: { z: Zahlung; spaeter: () => void }) {
  const { laeuft, fehler: misslungen, tu } = useHandeln(z);
  const von = mitglied(z.von).name;
  const [schritt, setSchritt] = useState<'ja' | 'nein' | 'betrag'>('ja');
  const [eingabe, setEingabe] = useState('');
  const [fehler, setFehler] = useState('');

  function meldeBetrag() {
    const betrag = liesBetrag(eingabe);
    if (!betrag) return setFehler('Gib einen Betrag ein, zum Beispiel 48,50.');
    if (betrag >= z.betrag)
      return setFehler(`Eingetragen sind ${euroText(z.betrag)}. Gib einen kleineren Betrag ein.`);
    setFehler('');
    void tu({ aktion: 'teilbetrag', betrag });
  }

  return (
    <Kasten
      z={z}
      fehler={misslungen}
      text={
        <>
          {von} hat dir laut Eintrag <strong className="font-semibold">{euroText(z.betrag)}</strong>{' '}
          {wegText(z)} gegeben. {z.ablehnungen ? 'Schau bitte noch einmal nach: ' : ''}Ist das Geld
          da?
        </>
      }
    >
      <Nachweis z={z} className="mb-4" />
      {schritt === 'ja' && (
        <div className="flex flex-wrap gap-2">
          <button
            disabled={laeuft}
            className={haupt}
            onClick={() => void tu({ aktion: 'bestaetigen' })}
          >
            Ja, bestätigen
          </button>
          <button className={neben} onClick={() => setSchritt('nein')}>
            Nein
          </button>
        </div>
      )}
      {schritt === 'nein' && (
        <div className="grid gap-2" role="group" aria-label="Was ist los?">
          <button
            disabled={laeuft}
            className={neben}
            onClick={() =>
              void tu({ aktion: 'nochNichtDa' }).then((geklappt) => geklappt && spaeter())
            }
          >
            Noch nicht da, frag in 2 Tagen
          </button>
          <button className={neben} onClick={() => setSchritt('betrag')}>
            Betrag stimmt nicht
          </button>
          <button
            disabled={laeuft}
            className={neben}
            onClick={() => void tu({ aktion: 'nichtsBekommen' })}
          >
            Nichts bekommen
          </button>
          <button className={leise} onClick={() => setSchritt('ja')}>
            Zurück zur Frage
          </button>
        </div>
      )}
      {schritt === 'betrag' && (
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            meldeBetrag();
          }}
        >
          <label className="block">
            <span className="mb-1.5 block text-[15px] font-semibold">
              Wie viel Euro sind angekommen?
            </span>
            <input
              autoFocus
              inputMode="decimal"
              className={feldStil}
              value={eingabe}
              placeholder="0,00"
              onChange={(e) => setEingabe(e.target.value)}
            />
          </label>
          {fehler && <Fehler className="mt-2">{fehler}</Fehler>}
          <div className="mt-4 flex flex-wrap gap-2">
            <button disabled={laeuft} className={haupt}>
              {von} fragen
            </button>
            <button type="button" className={neben} onClick={() => setSchritt('nein')}>
              Abbrechen
            </button>
          </div>
        </form>
      )}
    </Kasten>
  );
}

function Spaeter({ z, andereAntwort }: { z: Zahlung; andereAntwort: () => void }) {
  const { laeuft, fehler, tu } = useHandeln(z);
  return (
    <Kasten
      z={z}
      fehler={fehler}
      ruhig
      text={
        <>
          {euroText(z.betrag)} von {mitglied(z.von).name} sind noch nicht da.
          <span className="block text-[15px] text-soft">
            Nächste Nachfrage: {verlaufTagText(z.wiederAb!)}, {uhrzeit(z.wiederAb!)}
          </span>
        </>
      }
    >
      <div className="flex flex-wrap gap-2">
        <button
          disabled={laeuft}
          className={neben}
          onClick={() => void tu({ aktion: 'bestaetigen' })}
        >
          Jetzt angekommen
        </button>
        <button className={neben} onClick={andereAntwort}>
          Andere Antwort
        </button>
      </div>
    </Kasten>
  );
}

/** Der Empfänger hat widersprochen und kann es sich noch anders überlegen. */
function WartetAufZahler({ z }: { z: Zahlung }) {
  const von = mitglied(z.von).name;
  const { laeuft, fehler, tu } = useHandeln(z);
  return (
    <Kasten
      z={z}
      fehler={fehler}
      ruhig
      text={
        <>
          {z.status === 'teilbetrag'
            ? `Von den ${euroText(z.betrag)} von ${von} sind bei dir nur ${euroText(z.angekommen!)} angekommen.`
            : `Du hast die ${euroText(z.betrag)} von ${von} nicht bekommen.`}
          <span className="block text-[15px] text-soft">Jetzt muss {von} antworten.</span>
        </>
      }
    >
      <button
        disabled={laeuft}
        className={`${neben} w-full`}
        onClick={() => void tu({ aktion: 'bestaetigen' })}
      >
        Doch alles angekommen
      </button>
      <InDenChat z={z} />
    </Kasten>
  );
}

/** Der Zahler stimmt zu, legt nach oder zieht zurück. */
function Widerspruch({ z }: { z: Zahlung }) {
  const an = mitglied(z.an).name;
  const teil = z.status === 'teilbetrag';
  const [fragt, setFragt] = useState(false);
  /** `undefined` heißt: wie bisher. `null`: ohne Bild. */
  const [nachweis, setNachweis] = useState<Bilddatei | null>();
  const [nachweisKommt, setNachweisKommt] = useState(false);
  // Ohne Schlüssel lässt sich kein Bild verschlüsseln, fragen aber schon. Ist noch nicht klar, ob er
  // fehlt, geht die Frage nicht ungefragt ohne Nachweis hinaus.
  const zugriff = useZugriff().data;
  const ohneSchluessel = zugriff && !zugriff.schluessel;
  const [sicher, setSicher] = useState(false);
  const { laeuft, fehler, sende } = useSenden();
  const tu = (aktion: NeueAktion) => sende(() => handle(z.id, aktion));
  const frageErneut = () => void sende(() => frageNochEinmal(z, nachweis));
  return (
    <Kasten
      z={z}
      fehler={fehler}
      text={
        teil ? (
          <>
            Laut {an} sind von deinen {euroText(z.betrag)} nur{' '}
            <strong className="font-semibold">{euroText(z.angekommen!)}</strong> angekommen.
            <span className="block text-[15px]">
              Stimmst du zu, zählt dieser Betrag. Der Rest bleibt als Schuld stehen.
            </span>
          </>
        ) : (
          <>
            {an} hat die <strong className="font-semibold">{euroText(z.betrag)}</strong>{' '}
            {wegText(z)} {(z.ablehnungen ?? 0) > 1 ? 'weiterhin nicht' : 'nicht'} bekommen.
          </>
        )
      }
    >
      {fragt ? (
        <div data-entwurf className="space-y-4">
          <BelegWahl
            art="Nachweis"
            beleg={nachweis === undefined ? z.nachweis : (nachweis ?? undefined)}
            setBeleg={(neu) => setNachweis(neu ?? null)}
            setKommt={setNachweisKommt}
          />
          {z.imChat && (
            <p className="text-[15px]">
              Die Zahlung steht im Chat. Einen Nachweis sehen dort alle.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button disabled={laeuft || nachweisKommt} className={haupt} onClick={frageErneut}>
              {an} fragen
            </button>
            <button className={neben} onClick={() => setFragt(false)}>
              Abbrechen
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          {teil && (
            <button
              disabled={laeuft}
              className={haupt}
              onClick={() => void tu({ aktion: 'zustimmen', betrag: z.angekommen! })}
            >
              Ja, zustimmen
            </button>
          )}
          <button
            disabled={laeuft}
            className={teil ? neben : haupt}
            onClick={() => (ohneSchluessel ? frageErneut() : setFragt(true))}
          >
            {teil ? 'Nein, widersprechen' : 'Noch einmal fragen'}
          </button>
        </div>
      )}
      <InDenChat z={z} />
      {!fragt && (
        <button
          disabled={laeuft}
          className={`${leise} mt-1 block ${sicher ? 'text-ink' : ''}`}
          onClick={() => (sicher ? void tu({ aktion: 'zurueckziehen' }) : setSicher(true))}
        >
          {sicher ? 'Wirklich zurückziehen' : 'Zahlung zurückziehen'}
        </button>
      )}
    </Kasten>
  );
}

const StehtImChat = () => (
  <Link to="/chat" className="mt-1 flex h-11 w-fit items-center font-semibold text-accent">
    Steht im Chat
  </Link>
);

/** Erst nach dem zweiten Nein, und nur wenn es jemand von beiden will. */
function InDenChat({ z }: { z: Zahlung }) {
  const [sicher, setSicher] = useState(false);
  const { laeuft, fehler, sende } = useSenden();
  if (z.imChat) return <StehtImChat />;
  if (!gehtJetzt(z, 'inDenChat')) return null;
  if (!sicher)
    return (
      <button className="mt-1 block h-11 font-semibold text-accent" onClick={() => setSicher(true)}>
        In den Chat stellen
      </button>
    );
  return (
    <div className="mt-4 border-t border-ink/10 pt-4">
      <p className="mb-3">
        Alle sehen dann Betrag und Datum
        {(z.nachweis || z.nachweisUnlesbar) && ' und das Bild vom Nachweis'}.
      </p>
      <div className="flex flex-wrap gap-2">
        <button
          disabled={laeuft}
          className={haupt}
          onClick={() => void sende(() => stelleInDenChat(z.id))}
        >
          Für alle sichtbar machen
        </button>
        <button className={neben} onClick={() => setSicher(false)}>
          Abbrechen
        </button>
      </div>
      {fehler && <Fehler className="mt-3">Die Zahlung steht nicht im Chat. {fehler}</Fehler>}
    </div>
  );
}

/** Die Karte im Chat zeigt immer den aktuellen Stand. */
export function KlaerungKarte({ zahlungId, von }: { zahlungId: string; von: string }) {
  const ich = useIch();
  const z = useZahlungen().data?.find((x) => x.id === zahlungId);
  if (!z) return <p className="text-center text-[15px] text-soft">Zahlung zurückgezogen</p>;
  const zahler = mitglied(z.von).name;
  const { name: an, ausgeschieden: anWeg } = mitglied(z.an);
  // Ist der Empfänger nicht mehr dabei, hat vielleicht der Zahler selbst bestätigt.
  const stand = !z.status
    ? `Geklärt: ${euroText(z.betrag)} sind ${anWeg ? 'beglichen' : 'angekommen'}.`
    : z.status === 'teilbetrag'
      ? `Laut ${an} sind nur ${euroText(z.angekommen!)} angekommen.`
      : z.status === 'ungeklaert'
        ? `Laut ${an} ist nichts angekommen.`
        : anWeg
          ? `${an} ist nicht mehr dabei, noch nicht bestätigt.`
          : z.wiederAb
            ? `Bei ${an} ist das Geld noch nicht da.`
            : `${an} schaut noch einmal nach.`;
  return (
    <section className="space-y-4 rounded-3xl border border-line p-5">
      <div>
        <p className="text-[15px] text-soft">
          {von === ich ? 'Du bittest' : `${mitglied(von).name} bittet`} um eure Hilfe
        </p>
        <p className="mt-0.5 text-2xl font-bold tracking-tight">
          {zahler} an {an}, {euroText(z.eingetragen ?? z.betrag)}
        </p>
        <p className="text-soft">
          Eingetragen {wegText(z)}, {verlaufTagText(z.zeit)}
        </p>
      </div>
      <Nachweis z={z} />
      <p className="font-semibold">{stand}</p>
      {z.status && (z.von === ich || z.an === ich) && (
        <Link to="/geld" className="flex h-11 w-fit items-center font-semibold text-accent">
          Unter Geld klären
        </Link>
      )}
    </section>
  );
}
