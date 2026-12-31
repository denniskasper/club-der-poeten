import { createContext, useContext } from 'react';

/** Wer die App gerade bedient. Der `Einlass` setzt es nach der Anmeldung. */
export const IchKontext = createContext('');
export const useIch = () => useContext(IchKontext);
