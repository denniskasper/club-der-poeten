import { Link, useRouterState } from '@tanstack/react-router';
import { ChevronDown, ReceiptText } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { aufzaehlung, verlaufTagText } from '@cdp/regeln/datum';
import { ZAHLUNGSWEG_HOECHSTENS } from '@cdp/regeln/schnittstelle';
import { anteile, euroText, schulden, wegText, type Schuld } from '@cdp/regeln/geld';
import { stehtZu } from '@cdp/regeln/zahlungen';
import { loesche, useAusgaben } from '@/domain/ausgaben';
import { MITGLIEDER, mitglied, useMitglieder } from '@/domain/mitglieder';
import { begleiche, handle, useZahlungen } from '@/domain/zahlungen';
import type { Ausgabe, Termin, Zahlung, Zahlungsart } from '@cdp/regeln/typen';
import { useTermine } from '@/domain/termine';
import { useZugriff } from '@/server/schluessel';
import { SERVER_FEHLT } from '@/server/zugang';
import { Ausgabentitel, Bild, Fehler, feldStil, useSenden, Wahl } from './bausteine';
import { BelegBild } from './Beleg';
import { useHeute } from './heute';
import { useIch } from './ich';
import { Klaerung } from './Klaerung';

const summe = (liste: { betrag: number }[]) => liste.reduce((s, x) => s + x.betrag, 0);
const eintragen =
  'grid h-12 place-items-center rounded-full bg-accent font-semibold text-on-accent active:scale-[.98]';

export function Geld() {
  const { data: ausgaben, isError } = useAusgaben();
  // Ohne die Zahlungen stimmte keine Schuld.
  const { data: zahlungen, isError: ohneZahlungen } = useZahlungen();
  return (
    <div className="verlauf px-5 pb-10 lg:px-10 lg:pt-6 xl:px-14">
      <h1 className="flex h-14 items-center text-xl font-bold tracking-tight">Geld</h1>
      {ausgaben && zahlungen ? (
        <Uebersicht ausgaben={ausgaben} zahlungen={zahlungen} />
      ) : (
        (isError || ohneZahlungen) && <Fehlt />
      )}
    </div>
  );
}

const Fehlt = () => (
  <p role="alert" className="pt-5 text-[17px] text-soft">
    {SERVER_FEHLT}
  </p>
);

function Uebersicht({ ausgaben, zahlungen }: { ausgaben: Ausgabe[]; zahlungen: Zahlung[] }) {
  const ich = useIch();
  const { data: termine } = useTermine();
  // Kommt oder geht jemand, gilt „für alle“ für andere. Um Mitternacht wird aus „Heute“ „Gestern“.
  useMitglieder();
  useHeute();
  useAngetippte(zahlungen);
  const alle = schulden(ausgaben, zahlungen);
  const schulde = alle.filter((s) => s.von === ich);
  const bekomme = alle.filter((s) => s.an === ich);
  const andere = alle.filter((s) => s.von !== ich && s.an !== ich);
  const verlauf = [
    ...ausgaben.map((a) => ({ zeit: a.zeit, id: a.id, ausgabe: a, zahlung: undefined })),
    ...zahlungen.map((z) => ({ zeit: z.zeit, id: z.id, ausgabe: undefined, zahlung: z })),
  ]
    // Das Neueste zuerst, auch wenn zwei Ausgaben aus derselben Minute sind.
    .reverse()
    .sort((a, b) => b.zeit.localeCompare(a.zeit));

  return (
    <div className="lg:grid lg:grid-cols-2 lg:gap-x-10 xl:gap-x-16">
      <div>
        <div className="flex flex-wrap gap-x-10 gap-y-4 pt-5">
          {schulde.length > 0 && <Summe text="Du schuldest" betrag={summe(schulde)} />}
          {bekomme.length > 0 && <Summe text="Du bekommst" betrag={summe(bekomme)} akzent />}
          {schulde.length + bekomme.length === 0 && (
            <p className="text-4xl font-bold tracking-tight">Du bist mit allen quitt.</p>
          )}
        </div>

        {zahlungen
          .filter((z) => z.status && (z.von === ich || z.an === ich))
          .map((z) => (
            // Mit jeder Antwort beginnt der Kasten von vorn.
            <Klaerung key={`${z.id}-${z.status}-${z.ablehnungen}-${z.wiederAb}`} zahlung={z} />
          ))}

        <div className="mt-6 divide-y divide-line">
          {[...schulde, ...bekomme].map((s) => (
            <MeineSchuld
              key={`${s.von}-${s.an}`}
              schuld={s}
              wartet={zahlungen.find((z) => z.status && z.von === s.von && z.an === s.an)}
            />
          ))}
        </div>

        <Link to="/ausgabe" className={`mt-6 lg:w-fit lg:px-8 ${eintragen}`}>
          Ausgabe eintragen
        </Link>

        {andere.length > 0 && (
          <section className="mt-12">
            <h2 className="mb-3 text-2xl font-bold tracking-tight">Unter den anderen</h2>
            <ul className="space-y-2.5">
              {andere.map((s) => (
                <li key={`${s.von}-${s.an}`} className="flex justify-between gap-3">
                  <span>
                    {mitglied(s.von).name} schuldet {mitglied(s.an).name}
                  </span>
                  <span className="font-semibold tabular-nums">{euroText(s.betrag)}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
      <section className="mt-12 lg:mt-5" aria-labelledby="verlauf">
        <h2 id="verlauf" className="mb-1 text-2xl font-bold tracking-tight">
          Verlauf
        </h2>
        {verlauf.length === 0 && <p className="pt-2 text-soft">Noch keine Ausgaben.</p>}
        <div className="divide-y divide-line">
          {verlauf.map((v) =>
            v.ausgabe ? (
              <AusgabeZeile
                key={v.id}
                ausgabe={v.ausgabe}
                termin={termine?.find((t) => t.id === v.ausgabe.terminId)}
              />
            ) : (
              <ZahlungZeile key={v.id} zahlung={v.zahlung} />
            ),
          )}
        </div>
      </section>
    </div>
  );
}

/**
 * Führt zu der Zahlung, deren Push-Nachricht jemand angetippt hat, auch wenn sie erst danach lädt.
 * Der Router sucht sie nur ein einziges Mal, gleich nach dem Wechsel der Seite.
 */
function useAngetippte(zahlungen: Zahlung[]) {
  const { hash, state } = useRouterState({ select: (s) => s.location });
  const gezeigt = useRef<string>(undefined);
  useEffect(() => {
    if (!hash || gezeigt.current === state.__TSR_key) return;
    const kasten = document.getElementById(hash);
    if (!kasten) return;
    gezeigt.current = state.__TSR_key;
    kasten.scrollIntoView();
  }, [hash, state.__TSR_key, zahlungen]);
}

function Summe({ text, betrag, akzent }: { text: string; betrag: number; akzent?: boolean }) {
  return (
    <p>
      <span className="block text-soft">{text}</span>
      <span
        className={`block text-[34px] leading-tight font-bold tracking-[-0.03em] tabular-nums ${akzent ? 'text-accent' : ''}`}
      >
        {euroText(betrag)}
      </span>
    </p>
  );
}

/** Solange eine Zahlung auf ihre Bestätigung `wartet`, lässt sich keine zweite eintragen. */
function MeineSchuld({ schuld, wartet }: { schuld: Schuld; wartet?: Zahlung }) {
  const ich = useIch();
  const [offen, setOffen] = useState(false);
  // Sonst stünde das Formular nach der Klärung wieder da.
  if (wartet && offen) setOffen(false);
  const gegenueber = mitglied(schuld.von === ich ? schuld.an : schuld.von);
  const satz =
    schuld.von === ich ? `Du schuldest ${gegenueber.name}` : `${gegenueber.name} schuldet dir`;
  return (
    <div className="py-3">
      <div className="flex items-center gap-3">
        <Bild m={gegenueber} />
        <p className="min-w-0 flex-1 leading-snug">
          {satz}
          <span className="block font-semibold tabular-nums">{euroText(schuld.betrag)}</span>
        </p>
        {!offen && !wartet && (
          <button
            className="h-11 rounded-full bg-tint/12 px-4 text-[15px] font-semibold"
            aria-label={`${satz} ${euroText(schuld.betrag)}: als beglichen markieren`}
            onClick={() => setOffen(true)}
          >
            Beglichen
          </button>
        )}
      </div>
      {wartet?.status === 'offen' && schuld.von === ich && (
        <p className="mt-1 pl-12 text-[15px] text-soft">
          {euroText(wartet.betrag)} {wegText(wartet)} eingetragen.{' '}
          {gegenueber.ausgeschieden
            ? `${gegenueber.name} ist nicht mehr dabei und kann nicht mehr bestätigen.`
            : wartet.wiederAb
              ? `Bei ${gegenueber.name} ist das Geld noch nicht da.`
              : `${gegenueber.name} muss noch bestätigen.`}
        </p>
      )}
      {offen && !wartet && <Begleichen schuld={schuld} schliesse={() => setOffen(false)} />}
    </div>
  );
}

function Begleichen({ schuld, schliesse }: { schuld: Schuld; schliesse: () => void }) {
  const ich = useIch();
  const gegenueber = mitglied(schuld.von === ich ? schuld.an : schuld.von);
  const [art, setArt] = useState<Zahlungsart>();
  const [artText, setArtText] = useState('');
  // Ohne Schlüssel lässt sich nichts dazuschreiben, eintragen aber schon.
  const schluessel = useZugriff().data?.schluessel;
  const { laeuft, fehler, sende } = useSenden();
  /** Ein zweiter Versuch mit denselben Angaben ist dieselbe Zahlung. */
  const versuch = useRef<{ id: string; inhalt: string }>(undefined);

  async function eintragen() {
    if (!art) return;
    const { von, an, betrag } = schuld;
    const text = (art === 'anders' && schluessel && artText.trim()) || undefined;
    const zahlung = { von, an, betrag, art, artText: text };
    const inhalt = JSON.stringify(zahlung);
    if (versuch.current?.inhalt !== inhalt) versuch.current = { id: crypto.randomUUID(), inhalt };
    const { id } = versuch.current;
    if (await sende(() => begleiche(ich, { id, ...zahlung }))) schliesse();
  }

  return (
    <div data-entwurf className="mt-3 rounded-2xl bg-surface p-4">
      <p className="mb-3">
        {schuld.von === ich
          ? `Wie hast du ${gegenueber.name} die ${euroText(schuld.betrag)} gegeben?`
          : `Wie hat ${gegenueber.name} dir die ${euroText(schuld.betrag)} gegeben?`}
      </p>
      <Wahl
        name="Zahlungsart"
        className="h-11 text-[15px]"
        wert={art}
        waehle={setArt}
        optionen={[
          { wert: 'bar', text: 'Bar' },
          { wert: 'paypal', text: 'PayPal' },
          { wert: 'anders', text: 'Anders' },
        ]}
      />
      {art === 'anders' && schluessel && (
        <input
          value={artText}
          onChange={(e) => setArtText(e.target.value)}
          aria-label="Wie genau? (freiwillig)"
          placeholder="Zum Beispiel Überweisung"
          maxLength={ZAHLUNGSWEG_HOECHSTENS}
          className={`${feldStil} mt-2`}
        />
      )}
      {schuld.von === ich && (
        <p className="mt-3 text-[15px] text-soft">
          {gegenueber.ausgeschieden
            ? `${gegenueber.name} ist nicht mehr dabei und kann das nicht bestätigen. Deshalb ist die Schuld sofort beglichen.`
            : `Die Schuld verschwindet, sobald ${gegenueber.name} das bestätigt.`}
        </p>
      )}
      <div className="mt-4 flex gap-2">
        <button
          disabled={!art || laeuft}
          className="h-11 flex-1 rounded-full border border-accent font-semibold text-accent disabled:opacity-35"
          onClick={() => void eintragen()}
        >
          Als beglichen eintragen
        </button>
        <button className="h-11 px-4 font-semibold text-soft" onClick={schliesse}>
          Abbrechen
        </button>
      </div>
      {fehler && <Fehler className="mt-3">Die Zahlung ist nicht eingetragen. {fehler}</Fehler>}
    </div>
  );
}

function AusgabeZeile({ ausgabe: a, termin }: { ausgabe: Ausgabe; termin?: Termin }) {
  const ich = useIch();
  const [sicher, setSicher] = useState(false);
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState(false);
  /** Belege lädt die App erst, wenn jemand die Ausgabe aufklappt. */
  const [offen, setOffen] = useState(false);

  async function loeschen() {
    setLaeuft(true);
    setFehler(false);
    try {
      await loesche(a.id);
    } catch {
      setFehler(true);
    } finally {
      setLaeuft(false);
    }
  }

  const zahler = mitglied(a.bezahltVon).name;
  const andere = aufzaehlung(
    a.fuer.filter((id) => id !== a.bezahltVon).map((id) => mitglied(id).name),
  );
  const satz = MITGLIEDER.every((m) => m.ausgeschieden || a.fuer.includes(m.id))
    ? `${zahler} hat für alle bezahlt`
    : a.fuer.includes(a.bezahltVon)
      ? `${zahler} hat bezahlt, geteilt mit ${andere}`
      : `${zahler} hat für ${andere} bezahlt`;
  return (
    <details className="group" onToggle={(e) => setOffen(e.currentTarget.open)}>
      <summary className="flex cursor-pointer list-none items-start gap-3 py-3.5 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 flex-1">
          <span className="block font-semibold wrap-anywhere">
            <Ausgabentitel ausgabe={a} />
          </span>
          <span className="block text-[15px] text-soft">{satz}</span>
        </span>
        {a.beleg && (
          <ReceiptText size={18} className="mt-1 shrink-0 text-soft" aria-label="mit Beleg" />
        )}
        <span className="font-semibold tabular-nums">{euroText(a.betrag)}</span>
        <ChevronDown
          size={18}
          className="mt-1 shrink-0 text-soft transition-transform group-open:rotate-180"
        />
      </summary>
      <div className="pb-4">
        <ul className="space-y-2 rounded-2xl bg-surface p-4">
          {anteile(a).map((t) => (
            <li key={t.id} className="flex justify-between">
              <span>
                {mitglied(t.id).name}
                {t.id === a.bezahltVon && <span className="text-soft"> (hat bezahlt)</span>}
              </span>
              <span className="tabular-nums">{euroText(t.betrag)}</span>
            </li>
          ))}
        </ul>
        {offen && a.beleg && (
          <div className="mt-3">
            <BelegBild art="Beleg" beleg={a.beleg} />
          </div>
        )}
        <p className="mt-3 text-[15px] text-soft">
          Eingetragen von {mitglied(a.eingetragenVon).name}, {verlaufTagText(a.zeit)}
        </p>
        <div className="flex flex-wrap items-center gap-x-5">
          {termin && (
            <Link
              to="/termin/$id"
              params={{ id: termin.id }}
              className="flex h-11 items-center font-semibold text-accent"
            >
              {termin.titel}
            </Link>
          )}
          {a.eingetragenVon === ich && (
            <button
              disabled={laeuft}
              className={`h-11 font-semibold disabled:opacity-60 ${sicher ? 'text-ink' : 'text-soft'}`}
              onClick={() => (sicher ? void loeschen() : setSicher(true))}
            >
              {sicher ? 'Wirklich löschen' : 'Löschen'}
            </button>
          )}
        </div>
        {fehler && <Fehler>Die Ausgabe ist nicht gelöscht. {SERVER_FEHLT}</Fehler>}
      </div>
    </details>
  );
}

function ZahlungZeile({ zahlung: z }: { zahlung: Zahlung }) {
  const ich = useIch();
  const { laeuft, fehler, sende } = useSenden();
  const von = mitglied(z.von).name;
  const { name: an, ausgeschieden: anWeg } = mitglied(z.an);
  const allein = !!(anWeg ?? mitglied(z.von).ausgeschieden);
  const stand =
    z.status && anWeg
      ? `${an} ist nicht mehr dabei, noch nicht bestätigt`
      : z.status === 'offen'
        ? `${an} muss noch bestätigen`
        : z.status === 'ungeklaert'
          ? `Ungeklärt, laut ${an} nichts angekommen`
          : z.status === 'teilbetrag'
            ? `Ungeklärt, laut ${an} nur ${euroText(z.angekommen!)} angekommen`
            : z.eingetragen
              ? `Beglichen, eingetragen waren ${euroText(z.eingetragen)}`
              : // Vielleicht hat es nach dem Austritt das andere Mitglied eingetragen.
                anWeg
                ? 'Beglichen'
                : `Beglichen, bestätigt von ${an}`;
  // Offenes nimmt zurück, wer es eingetragen hat. Bestätigtes nur, wer bestätigt hat.
  // Ist die andere Person nicht mehr dabei, steht das Zurückziehen schon im Kasten oben.
  const darfZurueck = z.status
    ? z.status === 'offen' && !allein && stehtZu(z, ich, 'zurueckziehen')
    : stehtZu(z, ich, 'rueckgaengig', allein);
  return (
    <div className="flex items-start gap-3 py-3.5">
      <div className="min-w-0 flex-1">
        <p className="wrap-anywhere">
          {von} an {an} {wegText(z)}
        </p>
        <p className="text-[15px] text-soft">
          {stand}, {verlaufTagText(z.zeit)}
        </p>
        {darfZurueck && (
          <button
            disabled={laeuft}
            className="h-11 text-[15px] font-semibold text-accent disabled:opacity-60"
            onClick={() =>
              void sende(() =>
                handle(z.id, { aktion: z.status ? 'zurueckziehen' : 'rueckgaengig' }),
              )
            }
          >
            {z.status === 'offen' ? 'Zurückziehen' : 'Rückgängig machen'}
          </button>
        )}
        {fehler && <Fehler>Das hat nicht geklappt. {fehler}</Fehler>}
      </div>
      <span className={`mr-[30px] tabular-nums ${z.status ? 'text-soft' : ''}`}>
        {euroText(z.betrag)}
      </span>
    </div>
  );
}

/** Die Ausgaben eines Termins auf dessen Seite. */
export function TerminGeld({ termin }: { termin: Termin }) {
  const { data, isError } = useAusgaben();
  const ausgaben = (data ?? []).filter((a) => a.terminId === termin.id);
  return (
    <section className="mt-14">
      <h2 className="flex justify-between text-2xl font-bold tracking-tight">
        Geld
        {ausgaben.length > 0 && <span className="tabular-nums">{euroText(summe(ausgaben))}</span>}
      </h2>
      {!data && isError && <Fehlt />}
      <div className="divide-y divide-line">
        {ausgaben.map((a) => (
          <AusgabeZeile key={a.id} ausgabe={a} />
        ))}
      </div>
      <Link
        to="/ausgabe"
        search={{ termin: termin.id }}
        className="mt-1 flex h-11 w-fit items-center font-semibold text-accent"
      >
        Ausgabe eintragen
      </Link>
    </section>
  );
}
