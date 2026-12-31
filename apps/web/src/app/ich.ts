import { createContext, useContext } from 'react';

/** Wer die App gerade bedient. Leer, bis es eine Anmeldung gibt. */
export const IchKontext = createContext('');
export const useIch = () => useContext(IchKontext);
