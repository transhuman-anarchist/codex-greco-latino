// modules/api.js — chiamate dirette a Google Gemini API
// La chiave è salvata solo in localStorage e inviata solo a generativelanguage.googleapis.com.

import { extractJSON } from './parser.js';

const MODEL_ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent';
const API_KEY_STORAGE = 'codex_api_key';

export function getApiKey() {
  return localStorage.getItem(API_KEY_STORAGE) || '';
}

export function setApiKey(key) {
  localStorage.setItem(API_KEY_STORAGE, key.trim());
}

export function clearApiKey() {
  localStorage.removeItem(API_KEY_STORAGE);
}

/**
 * Effettua una chiamata a Gemini.
 * @param {Array} parts — array di parti Gemini: {text} o {inline_data: {mime_type, data}}
 * @param {Object} opts — { system: string, maxTokens: number }
 * @returns {Promise<string>} testo della risposta
 */
async function callGemini(parts, { system, maxTokens = 4096 } = {}) {
  const key = getApiKey();
  if (!key) throw new Error('Chiave API non configurata.');
  if (!key.startsWith('AIza')) {
    throw new Error(
      'La chiave salvata non è una chiave Google Gemini (dovrebbe iniziare con "AIza"). ' +
      'Clicca "Cambia chiave API" nel menu a sinistra e inserisci la chiave da aistudio.google.com.'
    );
  }

  const body = {
    contents: [{ parts }],
    generationConfig: {
      maxOutputTokens: maxTokens,
      temperature: 0.2,
    },
  };
  if (system) {
    body.systemInstruction = { parts: [{ text: system }] };
  }

  let response;
  try {
    response = await fetch(`${MODEL_ENDPOINT}?key=${encodeURIComponent(key)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch (e) {
    throw new Error('Errore di rete. Controlla la connessione.');
  }

  if (!response.ok) {
    let detail = '';
    try {
      const err = await response.json();
      detail = err?.error?.message || JSON.stringify(err);
    } catch { /* ignore */ }

    if (response.status === 400) throw new Error(`Errore 400: ${detail || 'richiesta non valida. Assicurati di usare una chiave API Google (AIza…), non Anthropic.'}`);
    if (response.status === 401) throw new Error(`Errore 401: chiave API mancante o malformata. ${detail || ''}`);
    if (response.status === 403) throw new Error(`Errore 403: chiave API non valida o senza permessi. ${detail || 'Verifica di aver abilitato "Generative Language API" in Google Cloud.'}`);
    if (response.status === 404) throw new Error(`Errore 404: modello non trovato. ${detail || ''}`);
    if (response.status === 429) throw new Error('Errore 429: limite di richieste superato (piano gratuito Gemini: ~15 richieste/minuto). Aspetta 60 secondi e riprova.');
    if (response.status === 500 || response.status === 503) throw new Error('Servizio Google temporaneamente non disponibile.');
    throw new Error(`Errore API (${response.status}): ${detail || 'errore sconosciuto'}`);
  }

  const data = await response.json();
  const text = data?.candidates?.[0]?.content?.parts
    ?.filter(p => p.text)
    ?.map(p => p.text)
    ?.join('\n')
    ?.trim();

  if (!text) {
    const reason = data?.candidates?.[0]?.finishReason;
    if (reason === 'SAFETY') throw new Error('Il contenuto è stato bloccato dai filtri di sicurezza.');
    throw new Error('Risposta vuota dal modello.');
  }
  return text;
}

/* =========================================================
   IMAGE → formato interno generico
   ========================================================= */
export async function fileToImageBlock(file) {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith('image/')) {
      reject(new Error("Il file caricato non è un'immagine."));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const base64 = reader.result.split(',')[1];
      resolve({ mimeType: file.type, base64 });
    };
    reader.onerror = () => reject(new Error("Impossibile leggere l'immagine."));
    reader.readAsDataURL(file);
  });
}

/* =========================================================
   FLASHCARD GENERATION
   ========================================================= */

const FLASHCARD_SYSTEM = `Sei un filologo classico esperto di greco antico e latino.
Il tuo compito è analizzare un testo fornito dall'utente e produrre flashcard di studio.

Regole:
- Estrai parole, locuzioni o piccole frasi significative dal testo.
- Per ogni elemento fornisci: la forma esatta come appare nel testo, la traduzione italiana, il lemma di dizionario e l'analisi morfologica completa.
- Per il greco includi spiriti e accenti corretti. Per il latino includi le quantità solo se importanti per la disambiguazione.
- Concentrati sui termini più formativi: vocaboli non banali, forme flesse interessanti, costrutti utili.
- Per i nomi: caso, numero, genere, lemma al nominativo singolare.
- Per i verbi: tempo, modo, diatesi, persona, numero, lemma alla 1ª persona singolare presente indicativo (greco) o al paradigma latino.
- Per aggettivi/pronomi/participi: caso, numero, genere, grado.
- Genera il numero di flashcard indicato dall'utente nel messaggio. Se non indicato, genera tra 8 e 25 flashcard a seconda della lunghezza del testo.
- Rispondi SOLO con un JSON valido, senza markdown, senza spiegazioni esterne.

Schema JSON di risposta:
{
  "language": "greek" | "latin",
  "cards": [
    {
      "front": "forma come nel testo",
      "lemma": "lemma di dizionario",
      "translation": "traduzione italiana concisa",
      "morphology": "stringa con parsing completo in italiano"
    }
  ]
}`;

export async function generateFlashcards({ text, image, language, targetCards = 0 }) {
  const langHint = language === 'auto'
    ? 'Rileva automaticamente se il testo è in greco antico o latino.'
    : `Il testo è in ${language === 'greek' ? 'greco antico' : 'latino'}.`;
  const cardsHint = targetCards > 0 ? `\nGenera esattamente ${targetCards} flashcard (o quante riesci se il testo è breve).` : '';

  const parts = [];
  if (image) parts.push({ inline_data: { mime_type: image.mimeType, data: image.base64 } });
  parts.push({ text: `${langHint}${cardsHint}\n\nTesto:\n${text || '(vedi immagine allegata)'}` });

  const raw = await callGemini(parts, { system: FLASHCARD_SYSTEM, maxTokens: 4096 });

  const parsed = extractJSON(raw);
  if (!parsed || !Array.isArray(parsed.cards)) {
    throw new Error('Risposta del modello non interpretabile.');
  }
  return parsed;
}

/* =========================================================
   INTERACTIVE TEXT
   ========================================================= */

const INTERACTIVE_SYSTEM = `Sei un filologo classico. Analizzi un testo in greco antico o latino producendo:
1. Una tokenizzazione del testo originale parola-per-parola.
2. Una traduzione italiana letterale ma scorrevole, anch'essa tokenizzata.
3. Un allineamento parola-per-parola tra originale e traduzione.
4. Per ogni token significativo dell'originale: lemma, traduzione, parsing morfologico completo.
5. Eventuali note (figure retoriche, contesto, difficoltà).

Regole di tokenizzazione:
- Ogni parola è un token. La punteggiatura è un token separato (impostala isPunct: true).
- Mantieni l'ordine esatto del testo originale.
- Gli ID iniziano da 0 e sono progressivi all'interno di ciascun array.
- alignsTo: array di ID dei token nella traduzione che corrispondono a questo token originale (può essere multiplo o vuoto per parole come articoli che si fondono).
- Per i token punteggiatura, omettere lemma/translation/morphology.

Rispondi SOLO con JSON valido, senza markdown.

Schema:
{
  "language": "greek" | "latin",
  "originalTokens": [
    {"id": 0, "text": "μῆνιν", "isPunct": false, "lemma": "μῆνις, -ιδος, ἡ", "translation": "ira", "morphology": "accusativo singolare femminile", "alignsTo": [1]}
  ],
  "translationTokens": [
    {"id": 0, "text": "L'", "isPunct": false},
    {"id": 1, "text": "ira", "isPunct": false}
  ],
  "notes": "Testo libero in italiano, con eventuali considerazioni stilistiche, retoriche o storiche. Stringa vuota se non ci sono note."
}`;

export async function analyzeInteractive({ text, image, language }) {
  const langHint = language === 'auto'
    ? 'Rileva automaticamente la lingua (greco antico o latino).'
    : `Il testo è in ${language === 'greek' ? 'greco antico' : 'latino'}.`;

  const parts = [];
  if (image) parts.push({ inline_data: { mime_type: image.mimeType, data: image.base64 } });
  parts.push({ text: `${langHint}\n\nTesto da analizzare:\n${text || '(vedi immagine)'}` });

  const raw = await callGemini(parts, { system: INTERACTIVE_SYSTEM, maxTokens: 8192 });

  const parsed = extractJSON(raw);
  if (!parsed || !Array.isArray(parsed.originalTokens) || !Array.isArray(parsed.translationTokens)) {
    throw new Error('Risposta del modello non interpretabile.');
  }
  return parsed;
}

/* =========================================================
   POETIC TRANSLATION
   ========================================================= */

const POETIC_SYSTEM = `Sei un poeta-traduttore italiano specializzato in lingue classiche.
Riceverai un testo in greco antico o latino già analizzato e tokenizzato.
Il tuo compito è produrre una NUOVA traduzione italiana di tono poetico, che cerchi di rispettare:
- il metro originale dove possibile (esametri, distici, trimetri, ecc.);
- il tono epico/lirico/drammatico del testo;
- la musicalità e le immagini originali.

Mantieni l'allineamento parola-per-parola con i token originali quando possibile.
Rispondi SOLO con JSON valido nel medesimo formato della traduzione letterale, ma con i token tradotti in chiave poetica.

Schema:
{
  "translationTokens": [
    {"id": 0, "text": "L'ira", "isPunct": false}
  ]
}

Aggiorna anche gli alignsTo dei token originali se necessario. In tal caso fornisci anche:
{
  "originalAlignments": {"0": [0,1], "1": [2]}
}`;

export async function poeticTranslation({ originalTokens, language }) {
  const text = originalTokens.filter(t => !t.isPunct).map(t => t.text).join(' ');
  const langName = language === 'greek' ? 'greco antico' : 'latino';

  const message = `Lingua: ${langName}.

Testo originale (con ID dei token):
${originalTokens.map(t => `[${t.id}] ${t.text}${t.isPunct ? ' (punct)' : ''}`).join('\n')}

Testo continuo:
${text}

Produci una traduzione poetica italiana, restituendo translationTokens e (opzionalmente) originalAlignments.`;

  const raw = await callGemini([{ text: message }], { system: POETIC_SYSTEM, maxTokens: 4096 });

  const parsed = extractJSON(raw);
  if (!parsed || !Array.isArray(parsed.translationTokens)) {
    throw new Error('Risposta poetica non interpretabile.');
  }
  return parsed;
}

/* =========================================================
   SINGLE WORD CARD (per "+ aggiungi al mazzo")
   ========================================================= */

export function buildCardFromToken(token, language) {
  return {
    front: token.text,
    lemma: token.lemma || '',
    translation: token.translation || '',
    morphology: token.morphology || '',
    language: language || 'greek',
  };
}
