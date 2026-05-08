// modules/storage.js — persistenza locale + import/export JSON

const DECK_KEY = 'codex_deck_v1';

export function loadDeck() {
  try {
    const raw = localStorage.getItem(DECK_KEY);
    if (!raw) return null;
    const obj = JSON.parse(raw);
    if (!obj || !Array.isArray(obj.cards)) return null;
    return obj;
  } catch {
    return null;
  }
}

export function persistDeck(deck) {
  try {
    localStorage.setItem(DECK_KEY, JSON.stringify(deck));
    return true;
  } catch (e) {
    console.error('Persist failed', e);
    return false;
  }
}

/**
 * Esporta il mazzo come download JSON.
 */
export function exportDeck(deck) {
  const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 16);
  const filename = `codex-mazzo-${stamp}.json`;
  const json = JSON.stringify(deck, null, 2);
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);

  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);

  return filename;
}

/**
 * Importa un mazzo da un File caricato dall'utente.
 */
export function importDeck(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const obj = JSON.parse(reader.result);
        if (!obj || !Array.isArray(obj.cards)) {
          reject(new Error('Il file non sembra contenere un mazzo Codex valido.'));
          return;
        }
        // backfill campi mancanti
        obj.history = obj.history || [];
        obj.settings = obj.settings || { newPerDay: 20, reviewPerDay: 100, studyLanguage: 'both' };
        obj.version = obj.version || 1;
        resolve(obj);
      } catch (e) {
        reject(new Error('JSON non valido: ' + e.message));
      }
    };
    reader.onerror = () => reject(new Error('Impossibile leggere il file.'));
    reader.readAsText(file);
  });
}
