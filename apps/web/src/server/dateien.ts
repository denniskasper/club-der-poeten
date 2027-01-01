import type { Dateiverweis, Fotoinhalt } from '@cdp/regeln/schnittstelle';
import {
  entschluessleDatei,
  verschluessleDatei,
  type Gruppenschluessel,
} from '@cdp/regeln/verschluesselung';
import { queryOptions, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import type { Bilddatei } from '@/foto';
import { schluesselspeicher } from '@/geraet/schluesselspeicher';
import { abfragen, Ablehnung, frageBytes, sende, zeitgrenze } from './anfrage';

/** Dieses Gerät hat den Schlüssel nicht, oder die Datei ist verändert. */
class Unlesbar extends Error {}

/** Hochgeladenes ändert sich nie. Entschlüsselt liegt es nur im Arbeitsspeicher. */
const abfrage = (datei: Dateiverweis) =>
  queryOptions({
    queryKey: ['dateien', datei.id],
    queryFn: async () => {
      const schluessel = (await schluesselspeicher.alle()).find((s) => s.version === datei.version);
      if (!schluessel) throw new Unlesbar();
      const geheim = await frageBytes(`/dateien/${datei.id}`);
      const klar = await entschluessleDatei(schluessel, datei.id, geheim).catch(() => {
        throw new Unlesbar();
      });
      return new Blob([klar], { type: datei.typ });
    },
    staleTime: 'static',
    // Fehlt nur das Netz oder startet der Server neu, kommt sie irgendwann doch.
    retry: (_, fehler) =>
      !(fehler instanceof Unlesbar || (fehler instanceof Ablehnung && fehler.status < 500)),
  });

/** Eine Datei, wie sie zum Server geht. */
export interface Paket {
  datei: Dateiverweis;
  geheim: Uint8Array<ArrayBuffer>;
}

/**
 * Verschlüsselt die Datei. Der Verweis gehört in den verschlüsselten Inhalt, und dem Server nennt man
 * `id` daneben, damit er sie mit ihm löscht. Datei und Inhalt brauchen denselben Schlüssel, deshalb
 * gehören `packe`, `ladeHoch` und das Senden des Inhalts in dasselbe `mitSchluessel`.
 */
export async function packe(
  schluessel: Gruppenschluessel,
  id: string,
  inhalt: Blob,
): Promise<Paket> {
  const klar = new Uint8Array(await inhalt.arrayBuffer());
  const geheim = await verschluessleDatei(schluessel, id, klar);
  return { datei: { id, version: schluessel.version, typ: inhalt.type }, geheim };
}

/** Ein Bild samt den Maßen, die neben dem Verweis im verschlüsselten Inhalt stehen. */
export async function packeBild(
  schluessel: Gruppenschluessel,
  id: string,
  { blob, breite, hoehe }: Bilddatei,
) {
  const paket = await packe(schluessel, id, blob);
  const foto: Fotoinhalt = { datei: paket.datei, breite, hoehe };
  return { paket, foto };
}

/** Mit derselben `id` lässt sich das Hochladen wiederholen. */
export async function ladeHoch({ datei, geheim }: Paket, inhalt: Blob) {
  const pfad = `/dateien/${datei.id}?version=${datei.version}`;
  await sende('PUT', pfad, geheim, { signal: zeitgrenze(geheim.length) });
  // Was von diesem Gerät kommt, muss es nicht erst wieder laden.
  abfragen.setQueryData(abfrage(datei).queryKey, inhalt);
}

/** Lädt und entschlüsselt die Datei, sobald `an` gilt. */
export const useDatei = (datei: Dateiverweis, an = true) =>
  useQuery({ ...abfrage(datei), enabled: an });

/** Nach dem Löschen für alle bleibt sie auch nicht im Speicher dieses Geräts. */
export const vergissDatei = (id: string) => abfragen.removeQueries({ queryKey: ['dateien', id] });

/** Eine Adresse für `src`, solange der Baustein steht. */
export function useAdresse(inhalt: Blob | undefined): string | undefined {
  const [adresse, setAdresse] = useState<string>();
  useEffect(() => {
    if (!inhalt) return;
    const neu = URL.createObjectURL(inhalt);
    setAdresse(neu);
    return () => {
      setAdresse(undefined);
      URL.revokeObjectURL(neu);
    };
  }, [inhalt]);
  return adresse;
}
