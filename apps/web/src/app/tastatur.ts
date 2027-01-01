import { useEffect, useState } from 'react';

/** Kleinere Sprünge macht die offene Tastatur selbst, etwa beim Wechsel zu den Emojis. */
const ZUGEKLAPPT = 120;

/**
 * Ob am Handy gerade jemand schreibt. Schon mit dem Fokus, nicht erst mit der Tastatur: Android
 * zeigt unter der verkleinerten App kurz noch ihr voriges Bild, samt allem, was dort stand.
 */
export function useTastatur() {
  const [offen, setOffen] = useState(false);
  useEffect(() => {
    const sicht = window.visualViewport;
    if (!sicht || !matchMedia('(pointer: coarse)').matches) return;
    let hoehe = sicht.height;
    let warten: ReturnType<typeof setTimeout>;
    const schreibt = (e: Event) => {
      if (!(e.target instanceof HTMLTextAreaElement)) return;
      clearTimeout(warten);
      setOffen(true);
    };
    // Sonst rückt „Senden“ noch während des Tippens darauf unter dem Finger weg.
    const verlaesst = () => {
      clearTimeout(warten);
      warten = setTimeout(() => setOffen(false), 300);
    };
    // Die Zurück-Taste schließt die Tastatur, das Textfeld behält den Fokus.
    const aendert = () => {
      if (sicht.height > hoehe + ZUGEKLAPPT) setOffen(false);
      hoehe = sicht.height;
    };
    document.addEventListener('focusin', schreibt);
    document.addEventListener('click', schreibt);
    document.addEventListener('focusout', verlaesst);
    sicht.addEventListener('resize', aendert);
    return () => {
      clearTimeout(warten);
      document.removeEventListener('focusin', schreibt);
      document.removeEventListener('click', schreibt);
      document.removeEventListener('focusout', verlaesst);
      sicht.removeEventListener('resize', aendert);
    };
  }, []);
  return offen;
}
