import type { Dateiverweis } from '@cdp/regeln/schnittstelle';
import { entschluessleDatei, verschluessleDatei } from '@cdp/regeln/verschluesselung';
import { queryOptions, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { schluesselspeicher } from '@/geraet/schluesselspeicher';
import { abfragen, Ablehnung, frageBytes, sende } from './anfrage';
import { aktuellerSchluessel } from './schluessel';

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

/**
 * Verschlüsselt die Datei und lädt sie hoch. Der Verweis gehört in den verschlüsselten Inhalt, und
 * dem Server nennt man `id` daneben, damit er sie mit ihm löscht. Mit derselben `id` lässt sich das
 * Hochladen wiederholen.
 */
export async function ladeHoch(id: string, inhalt: Blob): Promise<Dateiverweis> {
  const schluessel = aktuellerSchluessel();
  const klar = new Uint8Array(await inhalt.arrayBuffer());
  const geheim = await verschluessleDatei(schluessel, id, klar);
  await sende('PUT', `/dateien/${id}?version=${schluessel.version}`, geheim);
  const datei = { id, version: schluessel.version, typ: inhalt.type };
  // Was von diesem Gerät kommt, muss es nicht erst wieder laden.
  abfragen.setQueryData(abfrage(datei).queryKey, inhalt);
  return datei;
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
