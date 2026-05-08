// modules/flashcard.js — algoritmo SM-2 e gestione mazzo

const DAY_MS = 86_400_000;

export function todayISO() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.toISOString().slice(0, 10);
}

function startOfTodayMs() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function genId() {
  return 'c_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
}

/**
 * Crea una nuova carta nel formato richiesto.
 */
export function createCard({ front, lemma = '', translation, morphology = '', language = 'greek', source = '' }) {
  return {
    id: genId(),
    front,
    lemma,
    translation,
    morphology,
    language,
    source,
    createdAt: Date.now(),
    // SM-2 state
    easiness: 2.5,
    interval: 0,         // giorni
    repetitions: 0,
    dueDate: todayISO(), // disponibile da subito come "nuova"
    lastReviewedAt: null,
  };
}

/**
 * Aggiorna una carta in base alla qualità della risposta:
 *   q = 0 (sbagliato) | 3 (difficile) | 5 (facile)
 * Implementazione SM-2 classica.
 */
export function reviewCard(card, quality) {
  const updated = { ...card };

  if (quality < 3) {
    // Sbagliato → riprende da capo, ripeti oggi
    updated.repetitions = 0;
    updated.interval = 0;
  } else {
    if (updated.repetitions === 0) {
      updated.interval = 1;
    } else if (updated.repetitions === 1) {
      updated.interval = 6;
    } else {
      updated.interval = Math.round(updated.interval * updated.easiness);
    }
    updated.repetitions += 1;
  }

  // Aggiorna easiness factor con la formula SM-2:
  // EF' = EF + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02))
  const ef = updated.easiness + (0.1 - (5 - quality) * (0.08 + (5 - quality) * 0.02));
  updated.easiness = Math.max(1.3, +ef.toFixed(3));

  const next = new Date(startOfTodayMs() + updated.interval * DAY_MS);
  updated.dueDate = next.toISOString().slice(0, 10);
  updated.lastReviewedAt = Date.now();
  return updated;
}

/**
 * Restituisce le carte "in coda" oggi, rispettando i limiti giornalieri,
 * e separando "nuove" da "in revisione".
 */
export function getDueQueue(deck) {
  const today = todayISO();
  const cards = deck.cards || [];
  const settings = deck.settings || {};
  const langFilter = settings.studyLanguage || 'both';

  const filterByLang = (c) =>
    langFilter === 'both' ||
    (c.language || 'greek') === langFilter ||
    (langFilter === 'greek' && c.language === 'greek') ||
    (langFilter === 'latin' && c.language === 'latin');

  const eligible = cards.filter(filterByLang);

  const newCards = eligible.filter(c => c.repetitions === 0 && c.dueDate <= today);
  const reviewCards = eligible.filter(c => c.repetitions > 0 && c.dueDate <= today);

  // Conta quante carte nuove e quante revisioni sono già state fatte oggi
  const reviewedToday = countReviewedToday(deck.history || []);
  const limitNew = settings.newPerDay ?? 20;
  const limitReview = settings.reviewPerDay ?? 100;

  const remainingNew = Math.max(0, limitNew - reviewedToday.new);
  const remainingReview = Math.max(0, limitReview - reviewedToday.review);

  // Mescola leggermente: prima alcune nuove, poi revisioni intercalate
  const queue = [
    ...reviewCards.slice(0, remainingReview),
    ...newCards.slice(0, remainingNew),
  ];

  // Ordina per dueDate (più vecchie prima), poi shuffle blando per varietà
  queue.sort((a, b) => (a.dueDate < b.dueDate ? -1 : 1));

  return queue;
}

/**
 * Conta quante revisioni sono state fatte oggi, divise per nuove vs revisioni.
 */
export function countReviewedToday(history) {
  const today = todayISO();
  let n = 0, r = 0;
  for (const h of history) {
    if (h.date !== today) continue;
    if (h.wasNew) n++; else r++;
  }
  return { new: n, review: r, total: n + r };
}

/**
 * Restituisce statistiche generali del mazzo.
 */
export function deckStats(deck) {
  const today = todayISO();
  const cards = deck.cards || [];
  const due = cards.filter(c => c.dueDate <= today).length;
  const total = cards.length;
  const learned = cards.filter(c => c.repetitions > 0).length;
  const newCount = total - learned;
  const reviewedToday = countReviewedToday(deck.history || []).total;
  return { due, total, learned, new: newCount, doneToday: reviewedToday };
}

/**
 * Aggiunge la registrazione di una revisione alla cronologia.
 */
export function recordReview(history, card, wasNew, quality) {
  history.push({
    cardId: card.id,
    date: todayISO(),
    timestamp: Date.now(),
    wasNew,
    quality,
  });
  // Mantieni la cronologia entro limiti ragionevoli (ultimi 5000 record)
  if (history.length > 5000) history.splice(0, history.length - 5000);
}

/**
 * Mazzo vuoto di default.
 */
export function emptyDeck() {
  return {
    version: 1,
    createdAt: Date.now(),
    cards: [],
    history: [],
    settings: {
      newPerDay: 20,
      reviewPerDay: 100,
      studyLanguage: 'both',
    },
  };
}
