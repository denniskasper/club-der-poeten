import { istKartenlink, nameAusLink } from '@cdp/regeln/ort';
import { TERMIN_HOECHSTENS, type GeaenderterTermin } from '@cdp/regeln/schnittstelle';
import type { Termin } from '@cdp/regeln/typen';
import { useState } from 'react';
import { beschriftung, feldStil } from './bausteine';

type Angaben = Pick<Termin, 'titel' | 'ort' | 'kartenlink' | 'notiz'>;
type Felder = Record<keyof Angaben, string>;
interface Eingaben {
  felder: Felder;
  aendere: (neu: Partial<Felder>) => void;
}

/**
 * Was man beim Anlegen und beim Ändern eines Termins einträgt, ohne das Datum. Was man nicht selbst
 * ändert, folgt dem aktuellen Stand.
 */
export function useAngaben(stand?: Angaben): Eingaben {
  const [eigene, setEigene] = useState<Partial<Felder>>({});
  const bisher: Felder = {
    titel: stand?.titel ?? '',
    ort: stand?.ort ?? '',
    kartenlink: stand?.kartenlink ?? '',
    notiz: stand?.notiz ?? '',
  };
  return {
    felder: { ...bisher, ...eigene },
    aendere: (neu) =>
      setEigene((alt) =>
        // Steht wieder da, was vorher da stand, ist es nicht mehr geändert.
        Object.fromEntries(
          Object.entries({ ...alt, ...neu }).filter(
            ([feld, wert]) => wert !== bisher[feld as keyof Felder],
          ),
        ),
      ),
  };
}

const anders = (neu?: string, bisher?: string) => (neu === bisher ? undefined : (neu ?? null));

/** Nur was sich geändert hat. Was jetzt leer ist, wird `null`. */
export const nurGeaendertes = (neu: Angaben, bisher: Angaben): GeaenderterTermin => ({
  titel: neu.titel === bisher.titel ? undefined : neu.titel,
  ort: anders(neu.ort, bisher.ort),
  kartenlink: anders(neu.kartenlink, bisher.kartenlink),
  notiz: anders(neu.notiz, bisher.notiz),
});

export const titelFehlt = ({ titel }: Felder) => !titel.trim() && 'Gib dem Termin einen Titel.';

/** Gibt die Angaben zurück oder sagt, was am Kartenlink nicht stimmt. */
export function pruefeAngaben({ titel, ort, kartenlink, notiz }: Felder): Angaben | string {
  const link = kartenlink.trim();
  if (link && !istKartenlink(link))
    return 'Füge als Kartenlink nur einen Link ein, der mit https:// beginnt.';
  if (link.length > TERMIN_HOECHSTENS.kartenlink)
    return 'Der Kartenlink ist zu lang. Kopiere ihn in Google Maps über „Teilen“.';
  return {
    titel: titel.trim(),
    ort: ort.trim() || undefined,
    kartenlink: link || undefined,
    notiz: notiz.trim() || undefined,
  };
}

export function Titelfeld({ felder, aendere, placeholder }: Eingaben & { placeholder?: string }) {
  return (
    <label className="block">
      <span className={beschriftung}>Titel</span>
      <input
        className={feldStil}
        value={felder.titel}
        maxLength={TERMIN_HOECHSTENS.titel}
        placeholder={placeholder}
        onChange={(e) => aendere({ titel: e.target.value })}
      />
    </label>
  );
}

/** Ort, Kartenlink und Notiz. */
export function WeitereFelder({ felder, aendere }: Eingaben) {
  return (
    <>
      <label className="block">
        <span className={beschriftung}>Ort (freiwillig)</span>
        <input
          className={feldStil}
          value={felder.ort}
          maxLength={TERMIN_HOECHSTENS.ort}
          onChange={(e) => aendere({ ort: e.target.value })}
        />
      </label>
      <label className="block">
        <span className={beschriftung}>Google-Maps-Link (freiwillig)</span>
        <input
          type="url"
          autoComplete="off"
          className={feldStil}
          value={felder.kartenlink}
          placeholder="https://maps.app.goo.gl/…"
          onChange={(e) => {
            const kartenlink = e.target.value;
            const name = !felder.ort.trim() && nameAusLink(kartenlink.trim());
            aendere({
              kartenlink,
              ...(name && { ort: name.slice(0, TERMIN_HOECHSTENS.ort) }),
            });
          }}
        />
      </label>
      <label className="block">
        <span className={beschriftung}>Notiz (freiwillig)</span>
        <textarea
          rows={3}
          className={`${feldStil} h-auto resize-none py-3`}
          value={felder.notiz}
          maxLength={TERMIN_HOECHSTENS.notiz}
          onChange={(e) => aendere({ notiz: e.target.value })}
        />
      </label>
    </>
  );
}
