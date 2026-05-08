// app.js — controller principale

import {
  getApiKey, setApiKey, clearApiKey,
  generateFlashcards, analyzeInteractive, poeticTranslation,
  fileToImageBlock, buildCardFromToken,
} from './modules/api.js';

import {
  createCard, reviewCard, getDueQueue, deckStats,
  recordReview, emptyDeck, todayISO,
} from './modules/flashcard.js';

import {
  loadDeck, persistDeck, exportDeck, importDeck,
} from './modules/storage.js';

/* =========================================================
   STATE
   ========================================================= */
const state = {
  deck: null,
  view: 'flashcards',
  fcTab: 'study',
  studyQueue: [],
  currentCard: null,
  currentWasNew: false,
  cardRevealed: false,

  pendingPreview: null,   // { language, cards: [...] } prima di accettare

  interactive: null,      // { language, originalTokens, translationTokens, notes }
  interactivePoetic: null,
  interactiveMode: 'literal', // 'literal' | 'poetic'
  selectedTokenId: null,

  hasUnsavedChanges: false,
  lastExportedAt: null,
};

/* =========================================================
   DOM HELPERS
   ========================================================= */
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);

function showToast(message, kind = 'ok', timeout = 2400) {
  const el = $('#toast');
  el.textContent = message;
  el.classList.remove('error', 'hidden');
  if (kind === 'error') el.classList.add('error');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.add('hidden'), timeout);
}

function showLoader(text) {
  $('#loader-text').textContent = text || 'Sto interrogando il codex...';
  $('#loader').classList.remove('hidden');
}
function hideLoader() {
  $('#loader').classList.add('hidden');
}

function escapeHtml(s) {
  return String(s || '').replace(/[&<>"']/g, c => ({
    '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
  }[c]));
}

function langClass(language) {
  return language === 'latin' ? 'lang-latin' : 'lang-greek';
}

/* =========================================================
   INIT
   ========================================================= */
function init() {
  // Carica mazzo da localStorage o usa vuoto
  state.deck = loadDeck() || emptyDeck();

  // Mostra setup se manca chiave
  if (!getApiKey()) {
    $('#setup-overlay').classList.remove('hidden');
    $('#api-key-input').focus();
  } else {
    $('#app').classList.remove('hidden');
  }

  bindGlobalEvents();
  bindSetup();
  bindNavigation();
  bindFlashcardTabs();
  bindStudy();
  bindCreate();
  bindBrowse();
  bindInteractive();
  bindSettings();
  bindStorageButtons();

  refreshAll();
}

function refreshAll() {
  loadSettingsForm();
  refreshStats();
  refreshStudyView();
  refreshBrowse();
}

/* =========================================================
   SETUP API KEY
   ========================================================= */
function bindSetup() {
  $('#save-api-key').addEventListener('click', () => {
    const v = $('#api-key-input').value.trim();
    if (!v) {
      showToast('Inserisci una chiave API.', 'error');
      return;
    }
    if (v.length < 20) {
      showToast('La chiave non sembra valida (troppo corta).', 'error');
      return;
    }
    setApiKey(v);
    $('#setup-overlay').classList.add('hidden');
    $('#app').classList.remove('hidden');
    showToast('Chiave salvata. Buono studio.');
  });

  $('#api-key-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') $('#save-api-key').click();
  });

  $('#reset-api').addEventListener('click', () => {
    if (!confirm('Vuoi rimuovere la chiave API salvata e tornare alla schermata di configurazione?')) return;
    clearApiKey();
    $('#api-key-input').value = '';
    $('#app').classList.add('hidden');
    $('#setup-overlay').classList.remove('hidden');
    $('#api-key-input').focus();
  });
}

/* =========================================================
   NAVIGATION
   ========================================================= */
function bindNavigation() {
  $$('.nav-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const v = btn.dataset.view;
      state.view = v;
      $$('.nav-btn').forEach(b => b.classList.toggle('active', b === btn));
      $$('.view').forEach(view => view.classList.toggle('active', view.dataset.view === v));
      hidePopup();
    });
  });
}

/* =========================================================
   FLASHCARD TABS
   ========================================================= */
function bindFlashcardTabs() {
  $$('.fc-tabs .tab').forEach(tab => {
    tab.addEventListener('click', () => {
      const t = tab.dataset.tab;
      state.fcTab = t;
      $$('.fc-tabs .tab').forEach(b => b.classList.toggle('active', b === tab));
      $$('.tab-panel').forEach(panel => panel.classList.toggle('active', panel.dataset.tab === t));
      if (t === 'study') refreshStudyView();
      if (t === 'browse') refreshBrowse();
    });
  });
}

/* =========================================================
   STATS
   ========================================================= */
function refreshStats() {
  const s = deckStats(state.deck);
  $('#stat-due').textContent = s.due;
  $('#stat-done').textContent = s.doneToday;
  $('#stat-total').textContent = s.total;
}

/* =========================================================
   STUDY
   ========================================================= */
function bindStudy() {
  $('#reveal-btn').addEventListener('click', () => {
    state.cardRevealed = true;
    $('#card-back').classList.remove('hidden');
    $('#reveal-btn').classList.add('hidden');
  });

  $$('.btn-rate').forEach(btn => {
    btn.addEventListener('click', () => {
      if (!state.currentCard || !state.cardRevealed) return;
      const q = parseInt(btn.dataset.quality, 10);
      handleRating(q);
    });
  });

  // Tastiera: spazio per rivelare, 1/2/3 per valutare
  document.addEventListener('keydown', (e) => {
    if (state.view !== 'flashcards' || state.fcTab !== 'study') return;
    if (e.target.matches('input, textarea, select')) return;
    if (!state.currentCard) return;

    if (!state.cardRevealed && (e.code === 'Space' || e.key === 'Enter')) {
      e.preventDefault();
      $('#reveal-btn').click();
    } else if (state.cardRevealed) {
      if (e.key === '1') { e.preventDefault(); handleRating(0); }
      else if (e.key === '2') { e.preventDefault(); handleRating(3); }
      else if (e.key === '3') { e.preventDefault(); handleRating(5); }
    }
  });
}

function refreshStudyView() {
  state.studyQueue = getDueQueue(state.deck);
  if (state.studyQueue.length === 0) {
    state.currentCard = null;
    $('#study-empty').classList.remove('hidden');
    $('#study-card').classList.add('hidden');
    return;
  }
  $('#study-empty').classList.add('hidden');
  $('#study-card').classList.remove('hidden');
  showCard(state.studyQueue[0]);
}

function showCard(card) {
  state.currentCard = card;
  state.currentWasNew = (card.repetitions === 0);
  state.cardRevealed = false;

  $('#card-lang').textContent = card.language === 'latin' ? 'Latino' : 'Greco antico';

  const frontEl = $('#card-front-text');
  frontEl.textContent = card.front;
  frontEl.className = 'card-text ' + langClass(card.language);

  $('#card-translation').textContent = card.translation || '—';
  $('#card-morph').innerHTML = (card.lemma ? `<strong>${escapeHtml(card.lemma)}</strong> · ` : '') +
                               escapeHtml(card.morphology || '');

  $('#card-back').classList.add('hidden');
  $('#reveal-btn').classList.remove('hidden');
}

function handleRating(quality) {
  const card = state.currentCard;
  if (!card) return;

  const updated = reviewCard(card, quality);
  // Sostituisci nella deck.cards
  const i = state.deck.cards.findIndex(c => c.id === card.id);
  if (i >= 0) state.deck.cards[i] = updated;
  recordReview(state.deck.history, updated, state.currentWasNew, quality);

  markChanged();
  refreshStats();
  refreshStudyView();
}

/* =========================================================
   CREATE
   ========================================================= */
let pendingImage = null; // immagine selezionata (image block) per la generazione

// Spezza un testo lungo in parti di max `size` caratteri, tagliando a fine parola
function chunkText(text, size = 2500) {
  if (text.length <= size) return [text];
  const chunks = [];
  let rest = text;
  while (rest.length > size) {
    let cut = rest.lastIndexOf('\n\n', size);
    if (cut < 300) cut = rest.lastIndexOf('\n', size);
    if (cut < 300) cut = rest.lastIndexOf(' ', size);
    if (cut < 300) cut = size;
    chunks.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest.length > 0) chunks.push(rest);
  return chunks;
}

function bindCreate() {
  $('#image-input').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      pendingImage = await fileToImageBlock(file);
      showToast('Immagine pronta: ' + file.name);
    } catch (err) {
      pendingImage = null;
      showToast(err.message, 'error');
    }
  });

  $('#generate-cards').addEventListener('click', async () => {
    const text = $('#create-text').value.trim();
    if (!text && !pendingImage) {
      showToast('Inserisci un testo o carica una foto.', 'error');
      return;
    }
    const language = $('#create-lang').value;
    const targetCards = parseInt($('#create-target').value, 10) || 0;

    // Suddivisione automatica per testi lunghi (solo testo, non foto)
    const chunks = text ? chunkText(text) : [''];
    const allCards = [];
    let detectedLanguage = language === 'auto' ? 'greek' : language;

    try {
      for (let i = 0; i < chunks.length; i++) {
        const label = chunks.length > 1
          ? `Sto generando le flashcard (parte ${i + 1} di ${chunks.length})...`
          : 'Sto generando le flashcard...';
        showLoader(label);

        const perChunk = targetCards > 0
          ? Math.max(5, Math.round(targetCards / chunks.length))
          : 0;

        const result = await generateFlashcards({
          text: chunks[i],
          image: i === 0 ? pendingImage : null,
          language: i === 0 ? language : detectedLanguage,
          targetCards: perChunk,
        });

        if (i === 0 && result.language) detectedLanguage = result.language;
        allCards.push(...result.cards);

        // pausa tra chunk per non superare il rate limit del piano gratuito
        if (i < chunks.length - 1) await new Promise(r => setTimeout(r, 2000));
      }

      state.pendingPreview = { language: detectedLanguage, cards: allCards };
      renderPreview();
    } catch (e) {
      showToast(e.message, 'error', 8000);
    } finally {
      hideLoader();
    }
  });
}

function renderPreview() {
  const p = state.pendingPreview;
  const wrap = $('#create-preview');
  if (!p || !p.cards || p.cards.length === 0) {
    wrap.classList.add('hidden');
    return;
  }
  const langCls = langClass(p.language);
  const rows = p.cards.map((c, i) => `
    <div class="preview-card">
      <div>
        <div class="preview-front ${langCls}">${escapeHtml(c.front)}</div>
        ${c.lemma ? `<div class="muted small">${escapeHtml(c.lemma)}</div>` : ''}
      </div>
      <div class="preview-back">
        ${escapeHtml(c.translation)}
        <span class="morph">${escapeHtml(c.morphology || '')}</span>
      </div>
    </div>
  `).join('');

  wrap.innerHTML = `
    <h3 class="ornate-small">Anteprima — ${p.cards.length} carte</h3>
    ${rows}
    <div class="preview-actions">
      <button class="btn btn-ghost" id="preview-discard">Scarta</button>
      <button class="btn btn-primary" id="preview-accept">Aggiungi al mazzo</button>
    </div>
  `;
  wrap.classList.remove('hidden');

  $('#preview-accept').addEventListener('click', acceptPreview);
  $('#preview-discard').addEventListener('click', () => {
    state.pendingPreview = null;
    pendingImage = null;
    $('#image-input').value = '';
    wrap.classList.add('hidden');
  });
}

function acceptPreview() {
  const p = state.pendingPreview;
  if (!p) return;
  let added = 0;
  for (const c of p.cards) {
    if (!c.front || !c.translation) continue;
    state.deck.cards.push(createCard({
      front: c.front,
      lemma: c.lemma || '',
      translation: c.translation,
      morphology: c.morphology || '',
      language: p.language,
      source: $('#create-text').value.slice(0, 200),
    }));
    added++;
  }
  state.pendingPreview = null;
  pendingImage = null;
  $('#create-preview').classList.add('hidden');
  $('#create-text').value = '';
  $('#image-input').value = '';
  markChanged();
  refreshAll();
  showToast(`${added} carte aggiunte al mazzo.`);
  // sposta su Studia
  document.querySelector('.tab[data-tab="study"]').click();
}

/* =========================================================
   BROWSE
   ========================================================= */
function bindBrowse() {
  $('#browse-search').addEventListener('input', refreshBrowse);
  $('#browse-filter').addEventListener('change', refreshBrowse);
}

function refreshBrowse() {
  const q = $('#browse-search').value.trim().toLowerCase();
  const filter = $('#browse-filter').value;
  const today = todayISO();

  let cards = state.deck.cards.slice();
  if (filter === 'due') cards = cards.filter(c => c.dueDate <= today);
  else if (filter === 'new') cards = cards.filter(c => c.repetitions === 0);
  else if (filter === 'learned') cards = cards.filter(c => c.repetitions > 0);

  if (q) {
    cards = cards.filter(c =>
      (c.front || '').toLowerCase().includes(q) ||
      (c.translation || '').toLowerCase().includes(q) ||
      (c.lemma || '').toLowerCase().includes(q)
    );
  }

  cards.sort((a, b) => b.createdAt - a.createdAt);

  const list = $('#browse-list');
  if (cards.length === 0) {
    list.innerHTML = `<div class="empty-state" style="border:none;background:transparent;padding:2rem">
      <p class="muted">Nessuna carta trovata.</p></div>`;
    return;
  }

  list.innerHTML = cards.map(c => `
    <div class="browse-row" data-id="${c.id}">
      <div>
        <div class="browse-front ${langClass(c.language)}">${escapeHtml(c.front)}</div>
        ${c.lemma ? `<div class="muted small">${escapeHtml(c.lemma)}</div>` : ''}
      </div>
      <div class="browse-back">
        ${escapeHtml(c.translation || '')}
        <div class="muted small">${escapeHtml(c.morphology || '')}</div>
      </div>
      <div class="browse-meta">
        ${c.repetitions === 0 ? 'nuova' : `rev. ${c.repetitions}`}<br>
        <span class="muted">due ${c.dueDate}</span>
      </div>
      <button class="browse-delete" title="Elimina" data-del="${c.id}">×</button>
    </div>
  `).join('');

  list.querySelectorAll('[data-del]').forEach(b => {
    b.addEventListener('click', () => {
      const id = b.dataset.del;
      if (!confirm('Eliminare questa carta?')) return;
      state.deck.cards = state.deck.cards.filter(c => c.id !== id);
      markChanged();
      refreshAll();
    });
  });
}

/* =========================================================
   INTERACTIVE TEXT
   ========================================================= */
let pendingIntImage = null;

function bindInteractive() {
  $('#int-image-input').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      pendingIntImage = await fileToImageBlock(file);
      showToast('Immagine pronta: ' + file.name);
    } catch (err) {
      pendingIntImage = null;
      showToast(err.message, 'error');
    }
  });

  $('#int-analyze').addEventListener('click', async () => {
    const text = $('#int-text').value.trim();
    if (!text && !pendingIntImage) {
      showToast('Inserisci un testo o carica una foto.', 'error');
      return;
    }
    const language = $('#int-lang').value;

    showLoader('Sto analizzando il testo...');
    try {
      const result = await analyzeInteractive({ text, image: pendingIntImage, language });
      state.interactive = {
        language: result.language || (language === 'auto' ? 'greek' : language),
        originalTokens: result.originalTokens,
        translationTokens: result.translationTokens,
        notes: result.notes || '',
      };
      state.interactivePoetic = null;
      state.interactiveMode = 'literal';
      renderInteractive();
    } catch (e) {
      showToast(e.message, 'error', 5000);
    } finally {
      hideLoader();
    }
  });

  $('#int-new').addEventListener('click', () => {
    state.interactive = null;
    state.interactivePoetic = null;
    pendingIntImage = null;
    $('#int-text').value = '';
    $('#int-image-input').value = '';
    $('#interactive-result').classList.add('hidden');
    $('#interactive-input').classList.remove('hidden');
    hidePopup();
  });

  $('#poetic-mode').addEventListener('click', async () => {
    if (!state.interactive) return;
    if (state.interactivePoetic) {
      // già caricata, switch
      state.interactiveMode = 'poetic';
      renderInteractive();
      return;
    }
    showLoader('Sto rielaborando in chiave poetica...');
    try {
      const result = await poeticTranslation({
        originalTokens: state.interactive.originalTokens,
        language: state.interactive.language,
      });
      // applica eventuale realignment
      const newOriginalTokens = state.interactive.originalTokens.map(t => {
        if (result.originalAlignments && result.originalAlignments[t.id]) {
          return { ...t, alignsTo: result.originalAlignments[t.id] };
        }
        return t;
      });
      state.interactivePoetic = {
        translationTokens: result.translationTokens,
        originalTokens: newOriginalTokens,
      };
      state.interactiveMode = 'poetic';
      renderInteractive();
    } catch (e) {
      showToast(e.message, 'error', 5000);
    } finally {
      hideLoader();
    }
  });

  $('#prose-mode').addEventListener('click', () => {
    state.interactiveMode = 'literal';
    renderInteractive();
  });

  $('#popup-close').addEventListener('click', hidePopup);

  // Click fuori dal popup → chiudi
  document.addEventListener('click', (e) => {
    const popup = $('#word-popup');
    if (popup.classList.contains('hidden')) return;
    if (popup.contains(e.target)) return;
    if (e.target.closest('.tok')) return;
    hidePopup();
  });
}

function renderTokenSequence(tokens, kind) {
  // kind: 'orig' (data-id) | 'trans' (data-trans-id)
  // Concatena i token: di norma con uno spazio davanti, ma niente spazio prima della punteggiatura
  // né dopo apostrofi/parentesi aperte.
  const noLeadSpace = /^[.,;:!?·)»\]]/;
  const noTrailSpace = /[(«\[]$|['’]$/;
  let html = '';
  let prevText = '';
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    const text = t.text || '';
    let sep = '';
    if (i > 0) {
      if (t.isPunct && noLeadSpace.test(text)) sep = '';
      else if (noTrailSpace.test(prevText)) sep = '';
      else sep = ' ';
    }
    if (t.isPunct) {
      html += sep + `<span class="tok punct">${escapeHtml(text)}</span>`;
    } else {
      const dataAttr = kind === 'orig' ? `data-id="${t.id}"` : `data-trans-id="${t.id}"`;
      html += sep + `<span class="tok ${kind}" ${dataAttr}>${escapeHtml(text)}</span>`;
    }
    prevText = text;
  }
  return html;
}

function renderInteractive() {
  const data = state.interactive;
  if (!data) return;

  $('#interactive-input').classList.add('hidden');
  $('#interactive-result').classList.remove('hidden');

  const langCls = langClass(data.language);
  const originalEl = $('#int-original');
  originalEl.className = 'int-text-pane original ' + langCls;

  // Quale set di originalTokens usare?
  const originalTokens = (state.interactiveMode === 'poetic' && state.interactivePoetic?.originalTokens)
    ? state.interactivePoetic.originalTokens
    : data.originalTokens;

  const translationTokens = state.interactiveMode === 'poetic'
    ? (state.interactivePoetic?.translationTokens || data.translationTokens)
    : data.translationTokens;

  // Render original (niente spazio prima della punteggiatura)
  originalEl.innerHTML = renderTokenSequence(originalTokens, 'orig');

  // Render translation
  const transEl = $('#int-translation');
  transEl.className = 'int-text-pane translation' + (state.interactiveMode === 'poetic' ? ' poetic' : '');
  transEl.innerHTML = renderTokenSequence(translationTokens, 'trans');

  $('#translation-title').textContent = state.interactiveMode === 'poetic' ? 'Traduzione poetica' : 'Traduzione';
  $('#poetic-mode').classList.toggle('hidden', state.interactiveMode === 'poetic');
  $('#prose-mode').classList.toggle('hidden', state.interactiveMode !== 'poetic');

  // Notes
  if (data.notes && data.notes.trim()) {
    $('#int-notes').innerHTML = data.notes
      .split(/\n\n+/).map(p => `<p>${escapeHtml(p)}</p>`).join('');
    $('#int-notes-wrap').classList.remove('hidden');
  } else {
    $('#int-notes-wrap').classList.add('hidden');
  }

  // Click handlers
  originalEl.querySelectorAll('.tok.orig').forEach(el => {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      const id = parseInt(el.dataset.id, 10);
      onTokenClicked(id, el);
    });
  });
}

function onTokenClicked(tokenId, el) {
  const data = state.interactive;
  const originalTokens = (state.interactiveMode === 'poetic' && state.interactivePoetic?.originalTokens)
    ? state.interactivePoetic.originalTokens
    : data.originalTokens;

  const tok = originalTokens.find(t => t.id === tokenId);
  if (!tok) return;

  state.selectedTokenId = tokenId;

  // Highlight
  $$('.tok').forEach(e => e.classList.remove('highlight'));
  el.classList.add('highlight');

  const aligns = tok.alignsTo || [];
  $$('.tok.trans').forEach(e => {
    const id = parseInt(e.dataset.transId, 10);
    if (aligns.includes(id)) e.classList.add('highlight');
  });

  // Popup
  showPopup(tok, el);
}

function showPopup(tok, anchor) {
  const popup = $('#word-popup');
  const langCls = langClass(state.interactive.language);

  $('#popup-word').textContent = tok.text;
  $('#popup-word').className = 'popup-word ' + langCls;
  $('#popup-translation').textContent = tok.translation || '—';
  $('#popup-morph').innerHTML = (tok.lemma ? `<strong>${escapeHtml(tok.lemma)}</strong><br>` : '') +
                                 escapeHtml(tok.morphology || '');

  popup.classList.remove('hidden');

  // posiziona vicino al token
  const rect = anchor.getBoundingClientRect();
  const popupRect = popup.getBoundingClientRect();
  let top = rect.bottom + 8;
  let left = rect.left;
  if (left + popupRect.width > window.innerWidth - 16) {
    left = window.innerWidth - popupRect.width - 16;
  }
  if (top + popupRect.height > window.innerHeight - 16) {
    top = rect.top - popupRect.height - 8;
  }
  popup.style.top = `${Math.max(8, top)}px`;
  popup.style.left = `${Math.max(8, left)}px`;

  // bind add card
  const btn = $('#popup-add-card');
  btn.onclick = () => {
    const cardData = buildCardFromToken(tok, state.interactive.language);
    if (!cardData.front || !cardData.translation) {
      showToast('Token senza traduzione: impossibile creare la carta.', 'error');
      return;
    }
    state.deck.cards.push(createCard(cardData));
    markChanged();
    refreshStats();
    showToast('Carta aggiunta al mazzo.');
    btn.disabled = true;
    btn.textContent = '✓ Aggiunta';
    setTimeout(() => {
      btn.disabled = false;
      btn.textContent = '+ Aggiungi al mazzo';
    }, 1400);
  };
}

function hidePopup() {
  $('#word-popup').classList.add('hidden');
  $$('.tok.highlight').forEach(e => e.classList.remove('highlight'));
  state.selectedTokenId = null;
}

/* =========================================================
   SETTINGS
   ========================================================= */
function bindSettings() {
  ['set-new-per-day', 'set-rev-per-day', 'set-language'].forEach(id => {
    document.getElementById(id).addEventListener('change', saveSettingsFromForm);
  });

  $('#reset-deck').addEventListener('click', () => {
    if (!confirm('Eliminare tutte le carte e la cronologia? Operazione non reversibile.\n\nConsiglio: salva il mazzo prima.')) return;
    if (!confirm('Sei davvero sicuro? Ultima conferma.')) return;
    state.deck = emptyDeck();
    markChanged();
    refreshAll();
    showToast('Mazzo azzerato.');
  });
}

function loadSettingsForm() {
  const s = state.deck.settings;
  $('#set-new-per-day').value = s.newPerDay;
  $('#set-rev-per-day').value = s.reviewPerDay;
  $('#set-language').value = s.studyLanguage;
}

function saveSettingsFromForm() {
  const s = state.deck.settings;
  s.newPerDay = Math.max(0, parseInt($('#set-new-per-day').value, 10) || 0);
  s.reviewPerDay = Math.max(0, parseInt($('#set-rev-per-day').value, 10) || 0);
  s.studyLanguage = $('#set-language').value;
  markChanged();
  refreshStats();
  refreshStudyView();
  showToast('Impostazioni aggiornate.');
}

/* =========================================================
   STORAGE BUTTONS + BEFOREUNLOAD
   ========================================================= */
function bindStorageButtons() {
  $('#manual-save').addEventListener('click', () => {
    const fname = exportDeck(state.deck);
    state.lastExportedAt = Date.now();
    state.hasUnsavedChanges = false;
    showToast('Mazzo scaricato: ' + fname);
  });

  $('#manual-load').addEventListener('click', () => {
    $('#load-file-input').click();
  });

  $('#load-file-input').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const loaded = await importDeck(file);
      if (state.deck.cards.length > 0 && !confirm(`Sostituire il mazzo corrente con quello caricato? (${loaded.cards.length} carte)`)) {
        return;
      }
      state.deck = loaded;
      persistDeck(state.deck);
      state.hasUnsavedChanges = false;
      refreshAll();
      showToast('Mazzo caricato.');
    } catch (err) {
      showToast(err.message, 'error', 4000);
    } finally {
      e.target.value = '';
    }
  });

  // beforeunload: avverte se ci sono modifiche non esportate
  window.addEventListener('beforeunload', (e) => {
    if (state.hasUnsavedChanges && state.deck.cards.length > 0) {
      e.preventDefault();
      e.returnValue = 'Hai modifiche non salvate nel mazzo. Vuoi davvero uscire?';
      return e.returnValue;
    }
  });
}

function markChanged() {
  state.hasUnsavedChanges = true;
  persistDeck(state.deck); // autosave su localStorage
}

function bindGlobalEvents() {
  // Pulsante Reset API gestito in bindSetup
}

/* =========================================================
   GO
   ========================================================= */
document.addEventListener('DOMContentLoaded', init);
