// modules/parser.js — utilità per estrarre JSON dalle risposte del modello

/**
 * Estrae un oggetto JSON da una risposta testuale del modello.
 * Gestisce risposte avvolte in code fence, testo precedente/seguente,
 * e tenta un fallback prendendo dal primo { all'ultimo }.
 */
export function extractJSON(raw) {
  if (!raw || typeof raw !== 'string') return null;

  // 1) prova diretta
  try { return JSON.parse(raw); } catch { /* continue */ }

  // 2) rimuovi code fences ```json ... ```
  const fenceMatch = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch) {
    try { return JSON.parse(fenceMatch[1].trim()); } catch { /* continue */ }
  }

  // 3) prendi dalla prima { all'ultima }
  const first = raw.indexOf('{');
  const last = raw.lastIndexOf('}');
  if (first !== -1 && last !== -1 && last > first) {
    const candidate = raw.slice(first, last + 1);
    try { return JSON.parse(candidate); } catch { /* continue */ }
  }

  return null;
}
