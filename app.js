/* ============================================
   QUIZLY — APPLICATION LAYER (app.js)
   Page controllers, routing, UI logic.
   ============================================ */

/* ============================================
   UTILITIES
   ============================================ */

const Utils = {
  shuffle(arr) {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  },

  pct(correct, total) {
    if (!total) return 0;
    return Math.round((correct / total) * 100);
  },

  grade(pct) {
    if (pct >= 90) return 'Excellent';
    if (pct >= 75) return 'Great job';
    if (pct >= 60) return 'Good effort';
    if (pct >= 40) return 'Keep practicing';
    return 'Needs work';
  },

  // Build multiple-choice options for a card from a set
  buildOptions(cards, correctCard, field, count = 4) {
    const correct = correctCard[field];
    const pool = [...new Set(cards.filter(c=>c.id!==correctCard.id).map(c=>c[field]))].filter(value=>value!==correct);
    const distractors = Utils.shuffle(pool).slice(0, count - 1);
    return Utils.shuffle([correct, ...distractors]);
  },

  formatDuration(ms) {
    if (ms < 60000) return Math.round(ms / 1000) + 's';
    return Math.round(ms / 60000) + 'm ' + Math.round((ms % 60000) / 1000) + 's';
  },

  // Lower-case, drop accents and punctuation, collapse spaces (works for any script)
  normalize(s) {
    return String(s ?? '')
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/&/g, ' and ')
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  },

  editDistance(a, b) {
    if (a === b) return 0;
    const m = a.length, n = b.length;
    if (!m) return n;
    if (!n) return m;
    let prev = Array.from({ length: n + 1 }, (_, j) => j);
    for (let i = 1; i <= m; i++) {
      const cur = [i];
      for (let j = 1; j <= n; j++) {
        cur[j] = Math.min(
          prev[j] + 1,
          cur[j - 1] + 1,
          prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
        );
      }
      prev = cur;
    }
    return prev[n];
  },

  // Forgiving answer check: 'exact' | 'close' (small typo) | 'wrong'
  checkTyped(input, answer) {
    const a = Utils.normalize(input);
    const b = Utils.normalize(answer);
    if (!a) return 'wrong';
    if (a === b) return 'exact';
    const allowed = b.length <= 4 ? 0 : b.length <= 9 ? 1 : 2;
    return allowed && Utils.editDistance(a, b) <= allowed ? 'close' : 'wrong';
  },
};

/* ============================================
   RETRY QUEUE
   Used by the games: a card you miss comes back a few
   cards later, and the game only ends once every card
   has been answered correctly.
   ============================================ */

class CardQueue {
  constructor(cards) {
    this.items      = Utils.shuffle(cards);
    this.total      = cards.length;
    this.missed     = new Set();
    this.missedList = [];
  }
  get current()  { return this.items[0]; }
  get left()     { return this.items.length; }
  get done()     { return this.items.length === 0; }
  get firstTry() { return this.total - this.missed.size; }

  pass() { this.items.shift(); }

  fail() {
    const c = this.items.shift();
    if (!c) return;
    if (!this.missed.has(c.id)) { this.missed.add(c.id); this.missedList.push(c); }
    this.items.splice(Math.min(this.items.length, 3), 0, c);
  }
}

/* ---- Shared game helpers ---- */

// Returns the active set, or sends the user back to Study Sets
function _studySet(minCards = 1) {
  const setId = App.activeSetId;
  if (!setId) { App.navigate('sets'); return null; }
  const set = DB.Sets.get(setId);
  if (!set || set.cards.length === 0) { App.navigate('sets'); return null; }
  if (set.cards.length < minCards) {
    Toast.show('This game needs at least ' + minCards + ' cards in the set.', 'error', 3200);
    App.navigate('sets');
    return null;
  }
  return set;
}

// Fills <prefix>-result-{title,sub,stats,extra,actions} and shows <prefix>-result
function _renderResult(prefix, { title, sub, stats = [], extra = '', actions = [] }) {
  const $ = id => document.getElementById(prefix + '-result' + id);
  $('-title').textContent = title;
  $('-sub').textContent   = sub;
  $('-stats').innerHTML   = stats.map(s =>
    `<div class="result-stat-card ${s.cls}"><span class="result-stat-val">${_esc(s.value)}</span>${_esc(s.label)}</div>`
  ).join('');
  $('-extra').innerHTML = extra;
  const box = $('-actions');
  box.innerHTML = '';
  actions.forEach(a => {
    const b = document.createElement('button');
    b.className = a.primary ? 'btn-primary' : 'btn-outline';
    b.textContent = a.label;
    b.addEventListener('click', a.onClick);
    box.appendChild(b);
  });
  document.getElementById(prefix + '-result').classList.remove('hidden');
}

function _missedList(label, cards) {
  if (!cards.length) return '';
  return `<div class="missed-box"><p class="missed-label">${_esc(label)}</p><ul class="missed-list">` +
    cards.map(c =>
      `<li><span class="missed-term">${_esc(c.term)}</span><span class="missed-def">${_esc(c.definition)}</span></li>`
    ).join('') + '</ul></div>';
}

// Progress bar + chips for the queue-based games (ids: <prefix>-progress-*, <prefix>-chip-*)
function _queueProgress(prefix, q) {
  const learned = q.total - q.left;
  document.getElementById(prefix + '-progress-fill').style.width = Utils.pct(learned, q.total) + '%';
  document.getElementById(prefix + '-progress-text').textContent = learned + ' / ' + q.total;
  document.getElementById(prefix + '-chip-ok').textContent   = learned + ' learned';
  document.getElementById(prefix + '-chip-miss').textContent = q.missed.size + ' missed';
  document.getElementById(prefix + '-chip-left').textContent = q.left + ' left';
}

// Log the session and show the end screen for a queue-based game
function _finishQueueGame(prefix, mode, setId, q, startMs, again) {
  const dur = Date.now() - startMs;
  DB.Progress.recordSession(setId, q.firstTry, q.total);
  DB.Sessions.log(setId, mode, q.firstTry, q.total, dur);
  const pct = Utils.pct(q.firstTry, q.total);
  _renderResult(prefix, {
    title: 'Every card learned',
    sub:   pct + '% right on the first try — ' + Utils.grade(pct) + ' — ' + Utils.formatDuration(dur),
    stats: [
      { value: q.firstTry,     label: 'Right first try', cls: 'correct' },
      { value: q.missed.size,  label: 'Needed a retry',  cls: q.missed.size ? 'wrong' : 'neutral' },
    ],
    extra:   _missedList('Needed a retry', q.missedList),
    actions: [
      { label: 'Play again', onClick: again },
      { label: 'Back to flashcards', primary: true, onClick: () => App.navigate('flashcards') },
    ],
  });
}

/* ============================================
   TOAST
   ============================================ */

const Toast = {
  _timer: null,
  show(msg, type = '', duration = 2400) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.className = 'toast' + (type ? ' ' + type : '');
    clearTimeout(this._timer);
    this._timer = setTimeout(() => { el.className = 'toast hidden'; }, duration);
  },
};

/* ============================================
   MODAL
   ============================================ */

const Modal = {
  close(id) {
    document.getElementById(id).classList.add('hidden');
  },
  open(id) {
    document.getElementById(id).classList.remove('hidden');
  },
};

/* ============================================
   APP ROUTER
   ============================================ */

const App = {
  currentPage: 'home',
  // The set being studied (shared across study pages)
  activeSetId: null,

  init() {
    DB.init();
    this._bindNav();
    this.navigate('home');
    this._updateStreak();
  },

  _bindNav() {
    document.querySelectorAll('.nav-item[data-page]').forEach(btn => {
      btn.addEventListener('click', () => {
        this.navigate(btn.dataset.page);
      });
    });
  },

  navigate(page, setId) {
    // Update active set if provided
    if (setId !== undefined) this.activeSetId = setId;

    // Stop timers, speech and stale overlays on the page we're leaving.
    this._leave(this.currentPage);
    Speech.cancel();
    document.querySelectorAll('.modal-overlay:not(.hidden)').forEach(m=>m.classList.add('hidden'));
    document.getElementById('ls-leave')?.classList.add('hidden');

    // Hide all pages
    document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
    document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));

    // Show target page
    const pageEl = document.getElementById('page-' + page);
    if (!pageEl) return;
    pageEl.classList.add('active');

    // Highlight nav
    const navEl = document.querySelector(`.nav-item[data-page="${page}"]`);
    if (navEl) navEl.classList.add('active');

    this.currentPage = page;
    document.getElementById('main').scrollTop = 0;

    // Init page
    switch (page) {
      case 'home':       HomePage.init();       break;
      case 'sets':       SetsPage.init();       break;
      case 'flashcards': FlashcardPage.init();  break;
      case 'learn':      LearnPage.init();      break;
      case 'quiz':       QuizPage.init();       break;
      case 'match':      MatchPage.init();      break;
      case 'lesson':     LessonPage.init();     break;
      case 'write':      WritePage.init();      break;
      case 'speed':      SpeedPage.init();      break;
      case 'hangman':    HangmanPage.init();    break;
      case 'tf':         TFPage.init();         break;
      case 'create':     CreatePage.init();     break;
      case 'stats':      StatsPage.init();      break;
    }
  },

  _leave(page) {
    if (page === 'speed') SpeedPage.stop();
    if (page === 'match') MatchPage.stop();
    if (page === 'tf')    TFPage.stop();
    if (page === 'lesson') LessonPage.saveAndStop();
  },

  _updateStreak() {
    const meta = DB.Meta.get();
    const streak = meta.streak || 0;
    document.getElementById('streak-count').textContent = streak;
  },

  // Navigate to study mode with a specific set
  studySet(setId, mode) {
    this.activeSetId = setId;
    this.navigate(mode, setId);
  },
};

/* ============================================
   HOME PAGE
   ============================================ */

const HomePage = {
  init() {
    const hour = new Date().getHours();
    const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
    document.getElementById('home-greeting').textContent = greeting;

    const sets    = DB.Sets.list();
    const meta    = DB.Meta.get();
    const acc     = DB.Progress.globalAccuracy();

    document.getElementById('stat-sets').textContent    = sets.length;
    document.getElementById('stat-studied').textContent = meta.totalCardsStudied || 0;
    document.getElementById('stat-accuracy').textContent = acc !== null ? acc + '%' : '-';
    document.getElementById('stat-streak').textContent  = (meta.streak || 0) + 'd';

    const list = document.getElementById('home-set-list');
    const empty = document.getElementById('home-empty');

    if (sets.length === 0) {
      list.innerHTML = '';
      empty.classList.remove('hidden');
      return;
    }

    empty.classList.add('hidden');
    list.innerHTML = '';
    sets.slice(0, 6).forEach(s => {
      list.appendChild(this._renderSetCard(s));
    });
  },

  _renderSetCard(s) {
    const mastery = DB.Progress.masteryForSet(s.id);
    const div = document.createElement('div');
    div.className = 'set-card';
    div.innerHTML = `
      <div class="set-card-body">
        <div class="set-card-title">${_esc(s.title)}</div>
        <div class="set-card-meta">
          <span class="set-subject-badge">${_esc(s.subject)}</span>
          <span>${s.cards.length} cards</span>
          ${s.description ? `<span>${_esc(s.description)}</span>` : ''}
        </div>
      </div>
      <div class="set-card-progress">
        <div class="set-card-progress-bar">
          <div class="set-card-progress-fill" style="width:${mastery}%"></div>
        </div>
        <div class="set-card-progress-label">${mastery}% mastered</div>
      </div>
      <div class="set-card-actions">
        <button class="study-btn" onclick="App.studySet('${s.id}','flashcards')">Study</button>
      </div>
    `;
    return div;
  },
};

/* ============================================
   SETS PAGE
   ============================================ */

const SetsPage = {
  _all: [],

  init() {
    this._all = DB.Sets.list();
    this._render(this._all);
  },

  filterSets(query) {
    const q = query.toLowerCase().trim();
    const filtered = q
      ? this._all.filter(s =>
          s.title.toLowerCase().includes(q) ||
          s.subject.toLowerCase().includes(q) ||
          (s.description || '').toLowerCase().includes(q)
        )
      : this._all;
    this._render(filtered);
  },

  _render(sets) {
    const list = document.getElementById('sets-list');
    list.innerHTML = '';
    if (sets.length === 0) {
      list.innerHTML = '<div class="empty-state"><p>No sets found.</p></div>';
      return;
    }
    sets.forEach(s => list.appendChild(this._card(s)));
  },

  _card(s) {
    const mastery = DB.Progress.masteryForSet(s.id);
    const acc     = DB.Progress.accuracyForSet(s.id);
    const div = document.createElement('div');
    div.className = 'set-card';
    div.innerHTML = `
      <div class="set-card-body">
        <div class="set-card-title">${_esc(s.title)}</div>
        <div class="set-card-meta">
          <span class="set-subject-badge">${_esc(s.subject)}</span>
          <span>${s.cards.length} cards</span>
          ${acc !== null ? `<span>Avg. ${acc}% accuracy</span>` : ''}
        </div>
      </div>
      <div class="set-card-progress">
        <div class="set-card-progress-bar">
          <div class="set-card-progress-fill" style="width:${mastery}%"></div>
        </div>
        <div class="set-card-progress-label">${mastery}% mastered</div>
      </div>
      <div class="set-card-actions">
        <button class="icon-btn" title="Export" onclick="ExportModal.open('${s.id}')">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="14" height="14"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
        </button>
        <button class="icon-btn" title="Edit" onclick="CreatePage.editSet('${s.id}')">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="14" height="14"><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
        </button>
        <button class="icon-btn danger" title="Delete" onclick="SetsPage.confirmDelete('${s.id}','${_esc(s.title)}')">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="14" height="14"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 011-1h4a1 1 0 011 1v2"/></svg>
        </button>
        <button class="study-btn" onclick="App.studySet('${s.id}','flashcards')">Study</button>
      </div>
    `;
    return div;
  },

  confirmDelete(id, title) {
    document.getElementById('modal-delete-body').textContent =
      `Delete "${title}"? This cannot be undone.`;
    const btn = document.getElementById('modal-delete-confirm');
    btn.onclick = () => {
      DB.Sets.delete(id);
      Modal.close('modal-delete');
      Toast.show('Set deleted.', 'error');
      this.init();
    };
    Modal.open('modal-delete');
  },
};

/* ============================================
   FLASHCARD PAGE
   Round 1 goes through every card. Cards marked
   "Still learning" come back in the next round, and
   rounds repeat until every card is marked "Got it".
   ============================================ */

const FlashcardPage = {
  _all:       [],     // every card in the set
  _cards:     [],     // the deck for the current round
  _marks:     {},     // cardId -> true (got it) / false (still learning), this round only
  _missed:    [],     // cards missed in the round that just ended
  _index:     0,
  _flipped:   false,
  _round:     1,
  _firstPass: null,
  _setId:     null,
  _startMs:   0,
  _studying:  false,

  init() {
    const setId = App.activeSetId;
    if (!setId) { App.navigate('sets'); return; }
    const set = DB.Sets.get(setId);
    if (!set || set.cards.length === 0) { App.navigate('sets'); return; }

    this._setId = setId;
    this._all   = [...set.cards];

    document.getElementById('fc-title').textContent = set.title;
    document.getElementById('fc-set-meta').textContent =
      set.subject + ' — ' + set.cards.length + ' cards';

    DB.Meta.recordStudyDay();
    this._begin();
  },

  isStudying() { return this._studying; },

  _begin() {
    this._round     = 1;
    this._cards     = [...this._all];
    this._marks     = {};
    this._missed    = [];
    this._index     = 0;
    this._firstPass = null;
    this._startMs   = Date.now();
    this._showStudy();
    this._render();
  },

  _showStudy() {
    this._studying = true;
    document.getElementById('fc-result').classList.add('hidden');
    document.getElementById('fc-study').classList.remove('hidden');
  },

  _render() {
    const card  = this._cards[this._index];
    const total = this._cards.length;
    document.getElementById('fc-term-text').textContent = card.term;
    document.getElementById('fc-def-text').textContent  = card.definition;
    document.getElementById('fc-inner').classList.remove('flipped');
    this._flipped = false;
    Speech.cancel();CardAudio.flash();

    const verdicts = Object.values(this._marks);
    const known    = verdicts.filter(v => v === true).length;
    const learning = verdicts.filter(v => v === false).length;

    document.getElementById('fc-progress-fill').style.width = Utils.pct(verdicts.length, total) + '%';
    document.getElementById('fc-progress-text').textContent = 'Card ' + (this._index + 1) + ' of ' + total;

    const knownOverall = this._all.length - total + known;
    document.getElementById('fc-known-text').textContent =
      'Known so far: ' + knownOverall + ' / ' + this._all.length;

    const badge = document.getElementById('fc-round');
    badge.textContent = this._round === 1
      ? 'Round 1 — all ' + total + ' cards'
      : 'Round ' + this._round + ' — reviewing ' + total + ' missed ' + (total === 1 ? 'card' : 'cards');
    badge.classList.toggle('review', this._round > 1);

    document.getElementById('fc-stat-correct').textContent = known + ' got it';
    document.getElementById('fc-stat-wrong').textContent   = learning + ' still learning';
  },

  flip() {
    if (!this._studying) return;
    this._flipped = !this._flipped;
    document.getElementById('fc-inner').classList.toggle('flipped', this._flipped);
    CardAudio.flash();
  },

  next() {
    if (this._studying && this._index < this._cards.length - 1) {
      this._index++;
      this._render();
    }
  },

  prev() {
    if (this._studying && this._index > 0) {
      this._index--;
      this._render();
    }
  },

  mark(knew) {
    if (!this._studying) return;
    const card = this._cards[this._index];
    if (this._marks[card.id] !== knew) {
      this._marks[card.id] = knew;
      DB.Progress.recordCard(this._setId, card.id, knew);
    }

    // Go to the next card in this round that has no verdict yet
    const n = this._cards.length;
    for (let step = 1; step <= n; step++) {
      const i = (this._index + step) % n;
      if (this._marks[this._cards[i].id] === undefined) {
        this._index = i;
        this._render();
        return;
      }
    }
    this._endRound();
  },

  shuffle() {
    if (!this._studying) return;
    this._cards = Utils.shuffle(this._cards);
    this._index = 0;
    this._render();
    Toast.show('Cards shuffled.');
  },

  restart() {
    this._begin();
  },

  _endRound() {
    const missed = this._cards.filter(c => this._marks[c.id] === false);
    const known  = this._cards.length - missed.length;
    this._studying = false;
    document.getElementById('fc-study').classList.add('hidden');

    // The first pass is the "real" score for the session log
    if (this._round === 1) {
      this._firstPass = { correct: known, total: this._cards.length };
      DB.Progress.recordSession(this._setId, known, this._cards.length);
      DB.Sessions.log(this._setId, 'flashcards', known, this._cards.length, Date.now() - this._startMs);
    }

    if (missed.length === 0) { this._showComplete(); return; }

    this._missed = missed;
    const n = missed.length;
    _renderResult('fc', {
      title: 'Round ' + this._round + ' complete',
      sub:   'You knew ' + known + ' of ' + this._cards.length + '. The ' + n + ' you missed ' +
             (n === 1 ? 'comes' : 'come') + ' back next.',
      stats: [
        { value: known, label: 'Got it',         cls: 'correct' },
        { value: n,     label: 'Still learning', cls: 'wrong' },
      ],
      extra:   _missedList('Coming back', missed),
      actions: [
        { label: 'Stop for now', onClick: () => App.navigate('sets') },
        { label: 'Review ' + n + (n === 1 ? ' missed card' : ' missed cards'), primary: true, onClick: () => this.nextRound() },
      ],
    });
  },

  nextRound() {
    this._round++;
    this._cards  = Utils.shuffle(this._missed);
    this._marks  = {};
    this._index  = 0;
    this._showStudy();
    this._render();
  },

  _showComplete() {
    const fp     = this._firstPass || { correct: this._all.length, total: this._all.length };
    const rounds = this._round;
    const dur    = Date.now() - this._startMs;
    _renderResult('fc', {
      title: 'You know every card',
      sub:   this._all.length + ' cards learned in ' + rounds + (rounds === 1 ? ' round' : ' rounds') +
             ' — ' + Utils.formatDuration(dur),
      stats: [
        { value: fp.correct + ' / ' + fp.total, label: 'Known on the first pass', cls: 'correct' },
        { value: rounds, label: rounds === 1 ? 'Round' : 'Rounds', cls: 'neutral' },
      ],
      actions: [
        { label: 'Study again', onClick: () => this._begin() },
        { label: 'Start a lesson', onClick: () => App.navigate('lesson') },
        { label: 'Speed Round', primary: true, onClick: () => App.navigate('speed') },
      ],
    });
  },
};

/* ============================================
   LEARN PAGE
   ============================================ */

/* Learn: fixed rounds, two-step recall, and resumable per-set sessions. */
const LearnPage = {
  _setId: null, _allCards: [], state: null,
  defaults: {direction:'term', mode:'mixed', scope:'all', forgiving:false},
  el(id) { return document.getElementById(id); },
  key(value) { return String(value ?? '').normalize('NFC').trim().toLowerCase().replace(/\s+/gu,' '); },
  // Code, math, and commands are case / punctuation sensitive.
  strict(value) { return /[=<>*\/\\|;{}()[\]`$#]|^\s*(sudo|chmod|grep|ls|cd|rm|cp|mv|git|apt|python)\s/i.test(value); },
  answerKey(value, strict=false) { return strict ? String(value).normalize('NFC').trim() : this.key(value); },
  get card() { return this.cardsById.get(this.state.queue[this.state.index]); },
  storageKey() { return 'quizly_learn_session_' + this._setId; },
  fingerprint(set) {
    // A content fingerprint also detects edits made within the same timestamp.
    const text=JSON.stringify([set.title,set.subject,set.description,set.cards.map(c=>[c.id,c.term,c.definition])]);
    let hash=2166136261;
    for(let i=0;i<text.length;i++) hash=Math.imul(hash^text.charCodeAt(i),16777619);
    return set.updatedAt+':'+text.length+':'+(hash>>>0).toString(16);
  },
  read() {
    try {
      const s = DB.getValue(this.storageKey());
      if (!s || s.version !== 1 || s.revision !== this.revision || !s.ids?.length || !s.ids.every(id=>this.cardsById.has(id)) || !s.queue?.length || !s.queue.every(id=>s.ids.includes(id)) || !s.config || !s.stage || !Array.isArray(s.missed) || !['question','round'].includes(s.phase) || s.index<0 || s.index>=s.queue.length) return null;
      return s;
    } catch { return null; }
  },
  persist() {
    if (!this.state || this.state.phase==='done') return;
    DB.setValue(this.storageKey(),this.state);
  },
  clear() { DB.removeValue(this.storageKey()); },
  init() {
    this.set=DB.Sets.get(App.activeSetId);
    if (!this.set?.cards.length) { Studio.reviewOnly=false; App.navigate('sets'); return; }
    this._setId=this.set.id;
    this._allCards=this.set.cards;
    this.revision=this.fingerprint(this.set);
    this.cardsById=new Map(this._allCards.map(c=>[c.id,c]));
    this._warned=false;
    this.el('learn-title').textContent=this.set.title;
    this.el('learn-sub').textContent=this.set.subject;
    const review=!!Studio.reviewOnly; Studio.reviewOnly=false;
    this.state=this.read();
    if (this.state) { this.showSession(); this.state.phase==='round'?this.renderRound():this.renderQuestion(); Toast.show('Resumed your saved Learn session.'); return; }
    this.clear();
    let pref={...this.defaults};
    pref={...pref,...(DB.getValue('quizly_learn_preferences')||{})};
    this.showSetup({...pref,scope:review?'due':'all'});
  },
  cardsFor(scope) {
    if (scope==='due') return Studio.due(this.set);
    if (scope==='starred') { const stars=Studio.stars(); return this._allCards.filter(c=>stars[c.id]); }
    return this._allCards;
  },
  showSetup(config=this.defaults) {
    this.el('learn-setup').classList.remove('hidden');
    this.el('learn-session').classList.add('hidden');
    this.el('learn-settings').classList.add('hidden');
    this.el('learn-finish-early').classList.add('hidden');
    this.el('learn-back').textContent='← Back to set';
    for (const key of ['direction','mode','scope']) this.el('learn-'+key).value=config[key];
    this.el('learn-forgiving').checked=!!config.forgiving;
    this.el('learn-scope').onchange=()=>this.updateScope();
    this.updateScope();
  },
  updateScope() {
    const n=this.cardsFor(this.el('learn-scope').value).length;
    this.el('learn-scope-count').textContent=n ? n+' '+(n===1?'card':'cards')+' in this session' : 'No cards in this selection. Choose another scope.';
    this.el('learn-start').disabled=!n;
  },
  configure() {
    if (this.state && this.state.phase!=='done' && !confirm('Start a new session with different settings? Your recorded answers will be kept, but this session will be replaced.')) return;
    const config=this.state?.config || this.defaults;
    this.state=null; this.clear(); this.showSetup(config);
  },
  start(ids=null, config=null) {
    config=config||{direction:this.el('learn-direction').value,mode:this.el('learn-mode').value,scope:this.el('learn-scope').value,forgiving:this.el('learn-forgiving').checked};
    const selected=ids ? this._allCards.filter(c=>ids.includes(c.id)) : this.cardsFor(config.scope);
    if (!selected.length) return Toast.show('No cards available for this session.');
    const progress=DB.Progress.forSet(this._setId).cards||{};
    const ordered=Utils.shuffle(selected).sort((a,b)=>((progress[b.id]?.incorrect||0)-(progress[b.id]?.correct||0))-((progress[a.id]?.incorrect||0)-(progress[a.id]?.correct||0)));
    const cardIds=ordered.map(c=>c.id);
    DB.setValue('quizly_learn_preferences',config);
    this.state={version:1,revision:this.revision,config,ids:cardIds,queue:cardIds.slice(),index:0,stage:Object.fromEntries(cardIds.map(id=>[id,0])),round:1,correct:0,wrong:0,missed:[],phase:'question',feedback:null,question:null,elapsed:0};
    this.showSession(); this.renderQuestion();
  },
  showSession() {
    this.el('learn-setup').classList.add('hidden'); this.el('learn-session').classList.remove('hidden'); this.el('learn-settings').classList.remove('hidden');
    this.el('learn-finish-early').classList.remove('hidden'); this.el('learn-back').textContent='← Save & exit';
  },
  showOnly(id) {
    for (const name of ['learn-card-wrap','learn-round-end','learn-result']) this.el(name).classList.toggle('hidden',name!==id);
  },
  get mastered() { return this.state.ids.filter(id=>this.state.stage[id]===2).length; },
  updateProgress() {
    const s=this.state, mastered=this.mastered, total=s.ids.length, pct=Utils.pct(mastered,total);
    this.el('learn-progress-text').textContent=mastered+' / '+total+' mastered';
    this.el('learn-round-label').textContent='Round '+s.round;
    this.el('learn-progress-fill').style.width=pct+'%';
    this.el('learn-progress-track').setAttribute('aria-valuenow',pct);
    this.el('lsc-correct').textContent=s.correct+' correct';
    this.el('lsc-wrong').textContent=s.wrong+' incorrect';
    this.el('lsc-remain').textContent=(total-mastered)+' left to master';
  },
  makeQuestion() {
    const s=this.state,c=this.card,field=s.config.direction,promptField=field==='term'?'definition':'term',prompt=c[promptField],answer=c[field];
    const strict=this.strict(prompt)||this.strict(answer);
    const key=x=>this.answerKey(x,strict);
    const valid=[...new Map(this._allCards.filter(x=>key(x[promptField])===key(prompt)).map(x=>[key(x[field]),x[field]])).values()];
    let type=s.config.mode==='written'||(s.config.mode==='mixed'&&s.stage[c.id]===1)?'written':'choice';
    // Never offer two valid answers as distractors; identical prompts can have several valid answers.
    const validKeys=new Set(valid.map(key));
    const pool=[...new Map(this._allCards.filter(x=>!validKeys.has(key(x[field]))).map(x=>[key(x[field]),x[field]])).values()];
    if (!pool.length) type='written';
    return {type,prompt,answer,valid,strict,options:type==='choice'?Utils.shuffle([answer,...Utils.shuffle(pool).slice(0,3)]):[]};
  },
  renderQuestion() {
    const s=this.state;
    s.question ||= this.makeQuestion();
    const q=s.question;
    this.showOnly('learn-card-wrap'); this.el('learn-finish-early').classList.remove('hidden'); this.updateProgress();
    this.el('learn-step-label').textContent=q.type==='choice'?'Multiple choice':'Written recall';
    this.el('learn-question-count').textContent='Question '+(s.index+1)+' of '+s.queue.length;
    this.el('learn-prompt-label').textContent=s.config.direction==='term'?'Definition':'Term';
    this.el('learn-question').textContent=q.prompt;
    Speech.cancel();CardAudio.mount('learn-question-audio',q.prompt,s.config.direction==='term'?'definition':'term',this.set);
    this.el('learn-answer-label').textContent=q.type==='choice'?'Choose the matching '+s.config.direction+'.':'Write the matching '+s.config.direction+'.';
    const box=this.el('learn-options'); box.replaceChildren(); box.classList.toggle('learn-choice-grid',q.type==='choice');
    if (q.type==='choice') q.options.forEach((v,i)=>{
      const b=document.createElement('button'); b.type='button'; b.className='quiz-option'; b.dataset.answer=v;
      const k=document.createElement('span'); k.className='opt-key'; k.textContent=i+1;
      const t=document.createElement('span'); t.className='learn-option-text'; t.textContent=v; b.append(k,t);
      b.addEventListener('click',()=>this.answer(v)); box.append(CardAudio.choice(b,v,s.config.direction,this.set));
    });
    else {
      const form=document.createElement('form'); form.className='learn-answer-form';
      form.innerHTML='<textarea id="learn-written" class="form-input" rows="2" placeholder="Type your answer…" aria-label="Your answer" required></textarea><button class="btn-primary" type="submit">Check answer</button>';
      form.onsubmit=e=>{e.preventDefault(); const v=form.querySelector('textarea').value; if(v.trim()) this.answer(v);};
      form.querySelector('textarea').onkeydown=e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();form.requestSubmit();}};
      box.append(form);
    }
    this.el('learn-key-hint').textContent=q.type==='choice'?'1–'+q.options.length+' to select':'Enter to check · Shift + Enter for a new line';
    if(s.feedback) this.renderFeedback(false);
    else {
      this.el('learn-feedback').className='quiz-feedback hidden';
      this.el('learn-next-btn').classList.add('hidden');
      this.el('learn-skip-btn').classList.remove('hidden');
      this._questionStart=Date.now();
      if(q.type==='written') this.el('learn-written').focus({preventScroll:true});
    }
    this.persist();
  },
  answer(value) {
    const s=this.state;
    if(!s || s.phase!=='question' || s.feedback) return;
    if(value!==null && !String(value).trim()) return;
    const q=s.question,c=this.card,key=x=>this.answerKey(x,q.strict);
    const exact=value!==null&&q.valid.some(a=>key(a)===key(value));
    const close=!exact&&value!==null&&q.type==='written'&&s.config.forgiving&&!q.strict&&q.valid.some(a=>Utils.checkTyped(value,a)!=='wrong');
    const ok=exact||close;
    if(ok) {
      s.correct++;
      s.stage[c.id]=(q.type==='choice'&&s.config.mode==='mixed')?1:2;
    } else {
      s.wrong++;
      if(!s.missed.includes(c.id)) s.missed.push(c.id);
    }
    s.elapsed+=Math.max(0,Date.now()-(this._questionStart||Date.now()));
    // Update the UI state before optional persistence. Recognition is not a
    // completed review; written recall advances the spaced interval.
    s.feedback={value,ok,close};
    DB.Progress.recordCard(this._setId,c.id,ok,{schedule:s.stage[c.id]===2});
    DB.Meta.recordStudyDay(); App._updateStreak();
    this.persist(); this.updateProgress(); this.renderFeedback(true);
  },
  renderFeedback(focus) {
    const s=this.state,q=s.question,f=s.feedback,key=x=>this.answerKey(x,q.strict);
    this.el('learn-options').querySelectorAll('button').forEach(b=>{
      if(b.classList.contains('speech-button'))return;
      b.disabled=true;
      if(b.classList.contains('quiz-option')) {
        const isRight=q.valid.some(a=>key(a)===key(b.dataset.answer));
        b.classList.add('disabled');
        if(isRight) b.classList.add('correct'); else if(f.value===b.dataset.answer) b.classList.add('wrong');
      }
    });
    const written=this.el('learn-written'); if(written) { written.value=f.value??''; written.disabled=true; }
    const fb=this.el('learn-feedback'); fb.className='quiz-feedback '+(f.ok?'correct':'wrong');
    fb.replaceChildren();
    const title=document.createElement('strong'); title.textContent=f.ok?(f.close?'Accepted — close match':'Correct!'):(f.value===null?'Keep practicing':'Not quite');
    const detail=document.createElement('div');
    detail.textContent=f.ok&&!f.close?(s.stage[this.card.id]===2?'Mastered for this session.':'Great — written recall is next.'):'Correct answer: '+q.answer;
    fb.append(title,detail,CardAudio.button(q.answer,s.config.direction,this.set));
    if(q.valid.length>1) { const alt=document.createElement('div'); alt.textContent='Also accepted: '+q.valid.filter(a=>key(a)!==key(q.answer)).join(' · '); fb.append(alt); }
    if(!f.ok) { const again=document.createElement('div'); again.textContent='This card will return next round.'; fb.append(again); }
    this.el('learn-skip-btn').classList.add('hidden');
    this.el('learn-key-hint').textContent='Enter to continue';
    const next=this.el('learn-next-btn'); next.disabled=false; next.textContent=s.index===s.queue.length-1?'See round results':'Continue'; next.classList.remove('hidden');
    if(focus) next.focus({preventScroll:true});
  },
  next() {
    const s=this.state;
    if(!s||s.phase!=='question'||!s.feedback) return;
    if(s.index+1<s.queue.length) { s.index++; s.feedback=null; s.question=null; this.renderQuestion(); }
    else if(this.mastered===s.ids.length) this.finish();
    else { s.phase='round'; this.persist(); this.renderRound(); }
  },
  renderRound() {
    this.showOnly('learn-round-end'); this.el('learn-finish-early').classList.add('hidden'); this.updateProgress();
    this.el('learn-round-title').textContent='Round '+this.state.round+' complete';
    this.el('learn-round-sub').textContent=(this.state.ids.length-this.mastered)+' cards still need practice. Continue when ready, or finish for now.';
  },
  nextRound() {
    const s=this.state;
    if(s.phase!=='round') return;
    s.queue=Utils.shuffle(s.ids.filter(id=>s.stage[id]!==2)); s.index=0; s.round++; s.feedback=null; s.question=null; s.phase='question'; this.renderQuestion();
  },
  finish() {
    const s=this.state;
    if(!s||s.phase==='done') return;
    const total=s.correct+s.wrong;
    s.phase='done';
    if(total) { DB.Progress.recordSession(this._setId,s.correct,total); DB.Sessions.log(this._setId,'learn',s.correct,total,s.elapsed); }
    this.clear(); this.showOnly('learn-result'); this.updateProgress();
    this.el('learn-finish-early').classList.add('hidden'); this.el('learn-back').textContent='← Back to set';
    this.el('learn-result-title').textContent=this.mastered===s.ids.length?'You mastered the session!':'Session finished';
    this.el('learn-result-sub').textContent=Utils.pct(s.correct,total)+'% answer accuracy · '+Utils.formatDuration(s.elapsed)+' active practice';
    this.el('learn-result-stats').innerHTML='<div class="result-stat-card correct"><span class="result-stat-val">'+this.mastered+'/'+s.ids.length+'</span>Mastered</div><div class="result-stat-card"><span class="result-stat-val">'+s.correct+'</span>Correct answers</div><div class="result-stat-card"><span class="result-stat-val">'+s.wrong+'</span>Missed answers</div>';
    const list=this.el('learn-review-list'); list.replaceChildren();
    const review=s.ids.filter(id=>s.missed.includes(id)||s.stage[id]!==2);
    if(review.length) {
      const head=document.createElement('h3');head.textContent='Cards to revisit'; list.append(head);
      const items=document.createElement('div'); items.className='learn-review-items';
      review.forEach(id=>{const c=this.cardsById.get(id),r=document.createElement('div');r.className='learn-review-row';const a=document.createElement('strong'),b=document.createElement('span');a.textContent=c.term;b.textContent=c.definition;r.append(a,b);items.append(r);});list.append(items);
    }
    this.el('learn-retry').classList.toggle('hidden',!review.length);
    this.el('learn-retry').textContent='Review '+review.length+' '+(review.length===1?'card':'cards');
  },
  finishEarly() { if(this.state?.phase!=='done'&&confirm('Finish this session now? Answer history will be saved, and unmastered cards will appear in the review list.'))this.finish(); },
  retry() { const s=this.state; this.start(s.ids.filter(id=>s.missed.includes(id)||s.stage[id]!==2),s.config); },
  restart() { this.configure(); },
  leave() { this.persist(); Studio.open(this._setId); }
};

/* ============================================
   QUIZ PAGE
   ============================================ */

const QuizPage = {
  _questions: [],
  _answers:   [],
  _index:     0,
  _setId:     null,
  _startMs:   0,
  _allCards:  [],

  init() {
    const setId = App.activeSetId;
    if (!setId) { App.navigate('sets'); return; }
    const set = DB.Sets.get(setId);
    if (!set || set.cards.length === 0) { App.navigate('sets'); return; }

    this._setId    = setId;
    this._allCards = set.cards;

    document.getElementById('quiz-title').textContent = set.title;
    document.getElementById('quiz-sub').textContent   = set.subject;
    document.getElementById('quiz-result').classList.add('hidden');
    document.getElementById('quiz-active-section').classList.remove('hidden');

    DB.Meta.recordStudyDay();
    this.restart();
  },

  restart() {
    const cards = Utils.shuffle(this._allCards).slice(0, Math.min(10, this._allCards.length));
    this._questions = cards.map(c => ({
      card:    c,
      prompt:  c.term,
      correct: c.definition,
      options: Utils.buildOptions(this._allCards, c, 'definition', Math.min(4, this._allCards.length)),
    }));
    this._answers = new Array(this._questions.length).fill(null);
    this._index   = 0;
    this._startMs = Date.now();

    document.getElementById('quiz-result').classList.add('hidden');
    document.getElementById('quiz-active-section').classList.remove('hidden');
    this._render();
  },

  _render() {
    const q     = this._questions[this._index];
    const total = this._questions.length;
    const pct   = Math.round(((this._index + 1) / total) * 100);
    const answered = this._answers[this._index];

    document.getElementById('quiz-progress-fill').style.width   = pct + '%';
    document.getElementById('quiz-progress-text').textContent   = (this._index + 1) + ' / ' + total;
    document.getElementById('quiz-q-label').textContent         = 'Question ' + (this._index + 1);
    document.getElementById('quiz-question').textContent        = q.prompt;
    Speech.cancel();CardAudio.mount('quiz-question-audio',q.prompt,'term',this._setId);

    const container = document.getElementById('quiz-options');
    container.innerHTML = '';
    const keys = ['A', 'B', 'C', 'D'];
    q.options.forEach((opt, i) => {
      const btn = document.createElement('button');
      btn.type='button'; btn.className = 'quiz-option' + (answered !== null ? ' disabled' : ''); btn.disabled=answered!==null;
      btn.innerHTML = `<span class="opt-key">${keys[i]}</span>${_esc(opt)}`;
      if (answered !== null) {
        if (opt === q.correct)               btn.classList.add('correct');
        else if (opt === answered && opt !== q.correct) btn.classList.add('wrong');
      }
      btn.addEventListener('click', () => this._select(opt));
      container.appendChild(CardAudio.choice(btn,opt,'definition',this._setId));
    });

    const fb = document.getElementById('quiz-feedback');
    if (answered !== null) {
      const isCorrect = answered === q.correct;
      fb.className = 'quiz-feedback ' + (isCorrect ? 'correct' : 'wrong');
      fb.textContent = isCorrect
        ? 'Correct!'
        : 'The correct answer was: ' + q.correct;
    } else {
      fb.className = 'quiz-feedback hidden';
      fb.textContent = '';
    }

    const nextBtn = document.getElementById('quiz-next-btn');
    nextBtn.textContent = this._index < total - 1 ? 'Next' : 'Finish';
  },

  _select(chosen) {
    if (this._answers[this._index] !== null) return;
    this._answers[this._index] = chosen;
    DB.Progress.recordCard(
      this._setId,
      this._questions[this._index].card.id,
      chosen === this._questions[this._index].correct
    );
    this._render();
  },

  next() {
    if (this._index < this._questions.length - 1) {
      this._index++;
      this._render();
    } else {
      this._finish();
    }
  },

  prev() {
    if (this._index > 0) {
      this._index--;
      this._render();
    }
  },

  _finish() {
    const dur     = Date.now() - this._startMs;
    const correct = this._answers.filter((a, i) => a === this._questions[i].correct).length;
    const total   = this._questions.length;
    const pct     = Utils.pct(correct, total);

    DB.Progress.recordSession(this._setId, correct, total);
    DB.Sessions.log(this._setId, 'quiz', correct, total, dur);

    document.getElementById('quiz-active-section').classList.add('hidden');
    document.getElementById('quiz-result').classList.remove('hidden');
    document.getElementById('quiz-result-title').textContent = 'Quiz Complete — ' + pct + '%';
    document.getElementById('quiz-result-sub').textContent   =
      Utils.grade(pct) + ' — ' + Utils.formatDuration(dur);

    const stats = document.getElementById('quiz-result-stats');
    stats.innerHTML = `
      <div class="result-stat-card correct">
        <span class="result-stat-val">${correct}</span>Correct
      </div>
      <div class="result-stat-card wrong">
        <span class="result-stat-val">${total - correct}</span>Incorrect
      </div>
    `;
  },
};

/* ============================================
   MATCH GAME PAGE
   ============================================ */

const MatchPage = {
  _selected:  null,
  _matched:   0,
  _total:     0,
  _timerInt:  null,
  _secs:      0,
  _started:   false,
  _tiles:     [],
  _setId:     null,

  init() {
    const setId = App.activeSetId;
    if (!setId) { App.navigate('sets'); return; }
    const set = DB.Sets.get(setId);
    if (!set || set.cards.length === 0) { App.navigate('sets'); return; }
    this._setId = setId;
    this._set   = set;
    DB.Meta.recordStudyDay();
    this._build();
  },

  _build() {
    clearInterval(this._timerInt);
    this._selected = null;
    this._matched  = 0;
    this._secs     = 0;
    this._started  = false;
    document.getElementById('match-timer-display').textContent = '0.0s';
    document.getElementById('match-result').classList.add('hidden');

    // Pick up to 6 pairs
    const cards = Utils.shuffle(this._set.cards).slice(0, 6);
    this._total = cards.length;

    const tiles = [];
    cards.forEach((c, i) => {
      tiles.push({ id: 'term-' + i,  pairId: 'def-' + i,  text: c.term,       type: 'term', cardId: c.id });
      tiles.push({ id: 'def-'  + i,  pairId: 'term-' + i, text: c.definition, type: 'def',  cardId: c.id });
    });
    this._tiles = Utils.shuffle(tiles);

    const grid = document.getElementById('match-grid');
    grid.innerHTML = '';
    this._tiles.forEach(t => {
      const div = document.createElement('button');
      div.type='button'; div.className = 'match-tile';
      div.id          = 'mt-' + t.id;
      div.textContent = t.text;
      div.dataset.id     = t.id;
      div.dataset.pairid = t.pairId;
      div.addEventListener('click', () => this._click(t.id, t.pairId, div));
      if(typeof window!=='undefined'&&window.matchMedia?.('(pointer: fine)').matches){
        div.draggable=true;
        div.addEventListener('dragstart',e=>{if(div.classList.contains('matched')){e.preventDefault();return}e.dataTransfer.setData('text/plain',t.id);this._startTimer()});
        div.addEventListener('dragover',e=>e.preventDefault());
        div.addEventListener('drop',e=>{e.preventDefault();const from=this._tiles.find(x=>x.id===e.dataTransfer.getData('text/plain'));if(!from||from.id===t.id)return;const el=document.getElementById('mt-'+from.id);if(!el||el.classList.contains('matched')||div.classList.contains('matched'))return;if(this._selected)this._selected.el.classList.remove('selected');this._selected=null;this._click(from.id,from.pairId,el);this._click(t.id,t.pairId,div)});
      }
      grid.appendChild(div);
    });
  },

  stop() { clearInterval(this._timerInt); },

  _startTimer() {
    if (this._started) return;
    this._started = true;
    this._timerInt = setInterval(() => {
      this._secs += 0.1;
      document.getElementById('match-timer-display').textContent = this._secs.toFixed(1) + 's';
    }, 100);
  },

  _click(id, pairId, el) {
    if (el.classList.contains('matched')) return;
    this._startTimer();

    if (this._selected === null) {
      this._selected = { id, pairId, el };
      el.classList.add('selected');
      return;
    }

    const prev = this._selected;
    this._selected = null;

    if (prev.id === id) {
      // Clicked same tile — deselect
      prev.el.classList.remove('selected');
      return;
    }

    if (prev.pairId === id) {
      // Match
      prev.el.classList.remove('selected');
      prev.el.classList.add('matched');
      el.classList.add('matched');
      this._matched++;
      DB.Progress.recordCard(this._setId, this._tiles.find(t => t.id === id)?.cardId, true);

      if (this._matched === this._total) {
        this._finish();
      }
    } else {
      // No match
      prev.el.classList.add('shake');
      el.classList.add('shake');
      prev.el.classList.remove('selected');
      setTimeout(() => {
        prev.el.classList.remove('shake');
        el.classList.remove('shake');
      }, 300);
    }
  },

  _finish() {
    clearInterval(this._timerInt);
    const time = this._secs.toFixed(1);
    DB.Sessions.log(this._setId, 'match', this._total, this._total, Math.round(this._secs * 1000));

    const result = document.getElementById('match-result');
    result.classList.remove('hidden');
    document.getElementById('match-result-sub').textContent =
      'Finished in ' + time + 's with ' + this._total + ' pairs matched.';
  },
};

/* ============================================
   WRITE PAGE
   Type the term for each definition. Forgiving about
   case, punctuation, accents and small typos. Missed
   cards come back until you get every one.
   ============================================ */

const WritePage = {
  _set: null, _q: null, _card: null, _state: 'ask', _startMs: 0,

  init() {
    const set = _studySet(1);
    if (!set) return;
    this._set = set;
    document.getElementById('write-title').textContent = set.title;
    document.getElementById('write-sub').textContent   = set.subject + ' — type the term that matches each definition';
    document.getElementById('write-input').onkeydown = e => {
      if (e.key === 'Enter' && !e.repeat) { e.preventDefault(); this._enter(); }
    };
    DB.Meta.recordStudyDay();
    this.restart();
  },

  restart() {
    this._q       = new CardQueue(this._set.cards);
    this._startMs = Date.now();
    document.getElementById('write-result').classList.add('hidden');
    document.getElementById('write-active').classList.remove('hidden');
    this._render();
  },

  _render() {
    const q = this._q, card = q.current;
    this._card  = card;
    this._state = 'ask';
    _queueProgress('write', q);

    document.getElementById('write-label').textContent =
      q.missed.has(card.id) ? 'Try again — type the term for:' : 'Type the term for:';
    document.getElementById('write-question').textContent = card.definition;
    Speech.cancel();CardAudio.mount('write-question-audio',card.definition,'definition',this._set);

    const input = document.getElementById('write-input');
    input.value = '';
    input.readOnly = false;
    input.className = 'form-input';
    document.getElementById('write-feedback').className = 'quiz-feedback hidden';
    document.getElementById('write-check').classList.remove('hidden');
    document.getElementById('write-skip').classList.remove('hidden');
    document.getElementById('write-override').classList.add('hidden');
    document.getElementById('write-next').classList.add('hidden');
    input.focus();
  },

  _enter() { if (this._state === 'ask') this.submit(); else this.next(); },

  submit() {
    if (this._state !== 'ask') return;
    const input = document.getElementById('write-input');
    if (!input.value.trim()) return;
    const res = Utils.checkTyped(input.value, this._card.term);
    this._settle(res !== 'wrong', res === 'close', false);
  },

  dontKnow() {
    if (this._state !== 'ask') return;
    this._settle(false, false, true);
  },

  _settle(ok, close, gaveUp) {
    this._state = ok ? 'right' : 'wrong';
    DB.Progress.recordCard(this._set.id, this._card.id, ok);

    const input = document.getElementById('write-input');
    input.readOnly = true;
    input.classList.add(ok ? 'correct' : 'wrong');

    const fb = document.getElementById('write-feedback');
    fb.className = 'quiz-feedback ' + (ok ? 'correct' : 'wrong');
    fb.textContent = ok
      ? (close ? 'Correct — mind the spelling: ' + this._card.term : 'Correct!')
      : 'The answer was: ' + this._card.term;
    fb.append(CardAudio.button(this._card.term,'term',this._set));

    document.getElementById('write-check').classList.add('hidden');
    document.getElementById('write-skip').classList.add('hidden');
    document.getElementById('write-override').classList.toggle('hidden', ok || gaveUp);
    document.getElementById('write-next').classList.remove('hidden');
  },

  // Typed a valid variant the checker didn't accept
  override() {
    if (this._state !== 'wrong') return;
    this._state = 'right';
    DB.Progress.recordCard(this._set.id, this._card.id, true);
    document.getElementById('write-input').className = 'form-input correct';
    const fb = document.getElementById('write-feedback');
    fb.className = 'quiz-feedback correct';
    fb.textContent = 'Marked as correct.';
    document.getElementById('write-override').classList.add('hidden');
  },

  next() {
    if (this._state !== 'right' && this._state !== 'wrong') return;
    if (this._state === 'right') this._q.pass(); else this._q.fail();
    if (this._q.done) {
      this._state = 'done';
      document.getElementById('write-active').classList.add('hidden');
      _finishQueueGame('write', 'write', this._set.id, this._q, this._startMs, () => this.restart());
    } else {
      this._render();
    }
  },
};

/* ============================================
   SPEED ROUND
   60 seconds of multiple choice. Streaks raise your
   multiplier, wrong answers cost 3 seconds. Best score
   is saved per set.
   ============================================ */

const SpeedPage = {
  DURATION: 60000,
  PENALTY:  3000,

  _set: null, _deck: [], _last: null, _card: null,
  _timer: null, _nextT: null, _running: false, _locked: false, _endAt: 0,
  _score: 0, _streak: 0, _bestStreak: 0, _right: 0, _total: 0, _missed: new Map(),

  init() {
    const set = _studySet(2);
    if (!set) return;
    this.stop();
    this._set = set;
    document.getElementById('speed-title').textContent = set.title;
    document.getElementById('speed-sub').textContent   = set.subject;
    const best = DB.Scores.get(set.id, 'speed');
    document.getElementById('speed-best').textContent  = best ? 'Your best on this set: ' + best + ' points' : 'No score yet — set the first one.';
    document.getElementById('speed-intro').classList.remove('hidden');
    document.getElementById('speed-play').classList.add('hidden');
    document.getElementById('speed-result').classList.add('hidden');
    DB.Meta.recordStudyDay();
  },

  stop() {
    clearInterval(this._timer);
    clearTimeout(this._nextT);
    this._timer = this._nextT = null;
    this._running = false;
  },

  start() {
    this.stop();
    this._deck = []; this._last = null;
    this._score = 0; this._streak = 0; this._bestStreak = 0;
    this._right = 0; this._total = 0; this._missed = new Map();
    document.getElementById('speed-intro').classList.add('hidden');
    document.getElementById('speed-result').classList.add('hidden');
    document.getElementById('speed-play').classList.remove('hidden');

    this._running = true;
    this._endAt   = Date.now() + this.DURATION;
    this._hud();
    this._tick();
    this._timer = setInterval(() => this._tick(), 100);
    this._nextQuestion();
  },

  _tick() {
    const left = Math.max(0, this._endAt - Date.now());
    const clock = document.getElementById('speed-clock');
    clock.textContent = (left / 1000).toFixed(1) + 's';
    clock.classList.toggle('low', left < 10000);
    document.getElementById('speed-bar').style.width = Utils.pct(left, this.DURATION) + '%';
    if (left <= 0) this._end();
  },

  _mult() { return Math.min(4, 1 + Math.floor(this._streak / 3)); },

  _hud() {
    document.getElementById('speed-score').textContent  = this._score + ' pts';
    document.getElementById('speed-streak').textContent = 'Streak ' + this._streak + ' · ×' + this._mult();
  },

  _draw() {
    if (!this._deck.length) {
      this._deck = Utils.shuffle(this._set.cards);
      if (this._deck.length > 1 && this._deck[0].id === this._last) this._deck.push(this._deck.shift());
    }
    return this._deck.shift();
  },

  _nextQuestion() {
    if (!this._running) return;
    const card = this._draw();
    this._card = card; this._last = card.id; this._locked = false;
    document.getElementById('speed-question').textContent = card.definition;
    Speech.cancel();CardAudio.mount('speed-question-audio',card.definition,'definition',this._set);

    const all  = this._set.cards;
    const opts = Utils.buildOptions(all, card, 'term', Math.min(4, all.length));
    const box  = document.getElementById('speed-options');
    box.innerHTML = '';
    const keys = ['A', 'B', 'C', 'D'];
    opts.forEach((opt, i) => {
      const btn = document.createElement('button');
      btn.type='button'; btn.className = 'quiz-option';
      btn.dataset.val = opt;
      btn.innerHTML = `<span class="opt-key">${keys[i]}</span>${_esc(opt)}`;
      btn.addEventListener('click', () => this._pick(opt));
      box.appendChild(CardAudio.choice(btn,opt,'term',this._set));
    });
  },

  _pick(opt) {
    if (!this._running || this._locked) return;
    this._locked = true;
    const card = this._card;
    const ok   = opt === card.term;
    this._total++;
    DB.Progress.recordCard(this._set.id, card.id, ok);

    document.querySelectorAll('#speed-options .quiz-option').forEach(b => {
      b.classList.add('disabled'); b.disabled=true;
      if (b.dataset.val === card.term) b.classList.add('correct');
      else if (b.dataset.val === opt)  b.classList.add('wrong');
    });

    if (ok) {
      this._right++;
      this._streak++;
      this._bestStreak = Math.max(this._bestStreak, this._streak);
      this._score += 10 * this._mult();
    } else {
      this._streak = 0;
      this._endAt -= this.PENALTY;
      this._missed.set(card.id, card);
    }
    this._hud();
    this._nextT = setTimeout(() => this._nextQuestion(), ok ? 220 : 800);
  },

  _end() {
    if (!this._running) return;
    this.stop();
    const set = this._set;
    const { best, isNew } = DB.Scores.submit(set.id, 'speed', this._score);
    if (this._total > 0) DB.Progress.recordSession(set.id, this._right, this._total);
    DB.Sessions.log(set.id, 'speed', this._right, this._total, this.DURATION);

    document.getElementById('speed-play').classList.add('hidden');
    const acc = Utils.pct(this._right, this._total);
    _renderResult('speed', {
      title: 'Time\u2019s up — ' + this._score + ' points',
      sub:   isNew && this._score > 0 ? 'New best for this set!' : 'Best on this set: ' + best + ' points',
      stats: [
        { value: this._right,             label: 'Correct',     cls: 'correct' },
        { value: this._total - this._right, label: 'Wrong',     cls: this._total - this._right ? 'wrong' : 'neutral' },
        { value: this._bestStreak,        label: 'Best streak', cls: 'neutral' },
        { value: acc + '%',               label: 'Accuracy',    cls: 'neutral' },
      ],
      extra:   _missedList('Worth another look', [...this._missed.values()]),
      actions: [
        { label: 'Play again', primary: true, onClick: () => this.start() },
        { label: 'Back to flashcards', onClick: () => App.navigate('flashcards') },
      ],
    });
  },
};

/* ============================================
   HANGMAN
   The definition is the clue; guess the term letter by
   letter. Six wrong guesses and you lose that card, but it
   comes back later. Terms without Latin letters are skipped.
   ============================================ */

const HangmanPage = {
  MAX: 6,
  _set: null, _eligible: [], _q: null, _card: null,
  _guessed: new Set(), _wrong: 0, _state: 'play', _startMs: 0,

  _base(ch)     { return ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); },
  _isLetter(ch) { return /^[a-z]$/.test(this._base(ch)); },
  _letters(term) {
    return [...new Set(Array.from(term).filter(c => this._isLetter(c)).map(c => this._base(c)))];
  },

  init() {
    const set = _studySet(1);
    if (!set) return;
    const eligible = set.cards.filter(c => this._letters(c.term).length > 0);
    if (!eligible.length) {
      Toast.show('Hangman needs terms that contain Latin letters.', 'error', 3200);
      App.navigate('sets');
      return;
    }
    this._set      = set;
    this._eligible = eligible;
    document.getElementById('hm-title').textContent = set.title;
    document.getElementById('hm-sub').textContent   = set.subject + ' — guess the term from its definition' +
      (eligible.length < set.cards.length ? ' (' + eligible.length + ' of ' + set.cards.length + ' terms playable)' : '');

    const keys = document.getElementById('hm-keys');
    keys.innerHTML = '';
    'abcdefghijklmnopqrstuvwxyz'.split('').forEach(l => {
      const b = document.createElement('button');
      b.className = 'hm-key';
      b.textContent = l.toUpperCase();
      b.dataset.letter = l;
      b.addEventListener('click', () => this.guess(l));
      keys.appendChild(b);
    });

    DB.Meta.recordStudyDay();
    this.restart();
  },

  restart() {
    this._q       = new CardQueue(this._eligible);
    this._startMs = Date.now();
    document.getElementById('hm-result').classList.add('hidden');
    document.getElementById('hm-active').classList.remove('hidden');
    this._round();
  },

  _round() {
    const q = this._q, card = q.current;
    this._card    = card;
    this._guessed = new Set();
    this._wrong   = 0;
    this._state   = 'play';
    _queueProgress('hm', q);

    document.getElementById('hm-label').textContent =
      q.missed.has(card.id) ? 'Try again — guess the term for:' : 'Guess the term for:';
    document.getElementById('hm-clue').textContent = card.definition;
    Speech.cancel();CardAudio.mount('hm-clue-audio',card.definition,'definition',this._set);
    document.getElementById('hm-feedback').className = 'quiz-feedback hidden';
    document.getElementById('hm-hint').classList.remove('hidden');
    document.getElementById('hm-giveup').classList.remove('hidden');
    document.getElementById('hm-next').classList.add('hidden');
    document.querySelectorAll('#hm-keys .hm-key').forEach(k => { k.className = 'hm-key'; k.disabled = false; });
    this._draw(false);
  },

  _draw(reveal) {
    const wrap = document.getElementById('hm-word');
    wrap.innerHTML = '';
    let word = null;
    Array.from(this._card.term).forEach(ch => {
      if (/\s/.test(ch)) { word = null; return; }
      if (!word) { word = document.createElement('div'); word.className = 'hm-w'; wrap.appendChild(word); }
      const slot = document.createElement('span');
      slot.className = 'hm-slot';
      if (!this._isLetter(ch)) {
        slot.textContent = ch;
        slot.classList.add('fixed');
      } else if (this._guessed.has(this._base(ch))) {
        slot.textContent = ch;
      } else if (reveal) {
        slot.textContent = ch;
        slot.classList.add('miss');
      }
      word.appendChild(slot);
    });

    document.querySelectorAll('#hm-svg .hm-part').forEach((p, i) => p.classList.toggle('show', i < this._wrong));
    const left = this.MAX - this._wrong;
    document.getElementById('hm-lives').textContent = left + (left === 1 ? ' life left' : ' lives left');
  },

  guess(letter) {
    if (this._state !== 'play' || this._guessed.has(letter)) return;
    this._guessed.add(letter);
    const hit = this._letters(this._card.term).includes(letter);
    const key = document.querySelector(`#hm-keys .hm-key[data-letter="${letter}"]`);
    if (key) { key.classList.add(hit ? 'hit' : 'miss'); key.disabled = true; }
    if (!hit) this._wrong++;
    this._draw(false);
    this._check();
  },

  hint() {
    if (this._state !== 'play' || this._wrong >= this.MAX - 1) return;
    const unseen = this._letters(this._card.term).filter(l => !this._guessed.has(l));
    if (!unseen.length) return;
    const letter = unseen[Math.floor(Math.random() * unseen.length)];
    this._guessed.add(letter);
    const key = document.querySelector(`#hm-keys .hm-key[data-letter="${letter}"]`);
    if (key) { key.classList.add('hit'); key.disabled = true; }
    this._wrong++;                       // a hint costs a life
    this._draw(false);
    this._check();
  },

  giveUp() { if (this._state === 'play') this._settle(false); },

  _check() {
    if (this._letters(this._card.term).every(l => this._guessed.has(l))) this._settle(true);
    else if (this._wrong >= this.MAX) this._settle(false);
  },

  _settle(won) {
    this._state = won ? 'won' : 'lost';
    DB.Progress.recordCard(this._set.id, this._card.id, won);
    this._draw(!won);
    document.querySelectorAll('#hm-keys .hm-key').forEach(k => { k.disabled = true; });
    const fb = document.getElementById('hm-feedback');
    fb.className = 'quiz-feedback ' + (won ? 'correct' : 'wrong');
    fb.textContent = won ? 'Solved!' : 'The answer was: ' + this._card.term;
    document.getElementById('hm-hint').classList.add('hidden');
    document.getElementById('hm-giveup').classList.add('hidden');
    document.getElementById('hm-next').classList.remove('hidden');
  },

  next() {
    if (this._state !== 'won' && this._state !== 'lost') return;
    if (this._state === 'won') this._q.pass(); else this._q.fail();
    if (this._q.done) {
      this._state = 'done';
      document.getElementById('hm-active').classList.add('hidden');
      _finishQueueGame('hm', 'hangman', this._set.id, this._q, this._startMs, () => this.restart());
    } else {
      this._round();
    }
  },
};

/* ============================================
   TRUE / FALSE
   A term and a definition: do they belong together?
   Missed cards come back until you get every one.
   ============================================ */

const TFPage = {
  _set: null, _q: null, _card: null, _isTrue: true, _state: 'ask', _startMs: 0, _t: null,

  init() {
    const set = _studySet(2);
    if (!set) return;
    this._set = set;
    document.getElementById('tf-title').textContent = set.title;
    document.getElementById('tf-sub').textContent   = set.subject + ' — decide if each definition matches its term';
    DB.Meta.recordStudyDay();
    this.restart();
  },

  stop() { clearTimeout(this._t); this._t = null; },

  restart() {
    this.stop();
    this._q       = new CardQueue(this._set.cards);
    this._startMs = Date.now();
    document.getElementById('tf-result').classList.add('hidden');
    document.getElementById('tf-active').classList.remove('hidden');
    this._render();
  },

  _render() {
    const q = this._q, card = q.current;
    this._card  = card;
    this._state = 'ask';
    _queueProgress('tf', q);

    // A false pairing borrows the definition of a different card
    const others = this._set.cards.filter(c => c.id !== card.id && c.definition !== card.definition);
    this._isTrue = !others.length || Math.random() < 0.5;
    const shown  = this._isTrue ? card.definition : others[Math.floor(Math.random() * others.length)].definition;

    document.getElementById('tf-term').textContent = card.term;
    document.getElementById('tf-def').textContent  = shown;
    Speech.cancel();CardAudio.mount('tf-term-audio',card.term,'term',this._set);CardAudio.mount('tf-def-audio',shown,'definition',this._set);
    ['tf-true', 'tf-false'].forEach(id => { const b = document.getElementById(id); b.className = 'tf-btn'; b.disabled = false; });
    document.getElementById('tf-feedback').className = 'quiz-feedback hidden';
    document.getElementById('tf-next').classList.add('hidden');
  },

  answer(guess) {
    if (this._state !== 'ask') return;
    const ok = guess === this._isTrue;
    this._state = ok ? 'right' : 'wrong';
    DB.Progress.recordCard(this._set.id, this._card.id, ok);

    const trueBtn = document.getElementById('tf-true'), falseBtn = document.getElementById('tf-false');
    trueBtn.disabled = falseBtn.disabled = true;
    (this._isTrue ? trueBtn : falseBtn).classList.add('correct');
    if (!ok) (guess ? trueBtn : falseBtn).classList.add('wrong');

    const fb = document.getElementById('tf-feedback');
    fb.className = 'quiz-feedback ' + (ok ? 'correct' : 'wrong');
    if (ok) {
      fb.textContent = 'Correct!';
      this._t = setTimeout(() => this.next(), 700);
    } else {
      fb.textContent = this._isTrue
        ? 'Not quite — that definition does match.'
        : 'Not quite — the real definition is: ' + this._card.definition;
      document.getElementById('tf-next').classList.remove('hidden');
    }
  },

  next() {
    if (this._state !== 'right' && this._state !== 'wrong') return;
    this.stop();
    if (this._state === 'right') this._q.pass(); else this._q.fail();
    if (this._q.done) {
      this._state = 'done';
      document.getElementById('tf-active').classList.add('hidden');
      _finishQueueGame('tf', 'truefalse', this._set.id, this._q, this._startMs, () => this.restart());
    } else {
      this._render();
    }
  },
};

/* ============================================
   SPEECH (optional)
   Uses the browser's built-in voices. Listening exercises
   only exist when a voice is installed for the language
   the person picks, so nothing is ever read in the wrong
   accent.
   ============================================ */

const Speech = {
  _voices: [],

  ok() {
    return typeof window !== 'undefined' && 'speechSynthesis' in window &&
           typeof window.SpeechSynthesisUtterance !== 'undefined';
  },

  load(cb) {
    if (!this.ok()) { cb([]); return; }
    const grab = () => { try{this._voices=window.speechSynthesis.getVoices()||[]}catch{this._voices=[]}return this._voices.length; };
    if (grab()) { cb(this._voices); return; }
    let done = false;
    const fin = () => { if (done) return; done = true; grab(); cb(this._voices); };
    try { window.speechSynthesis.addEventListener('voiceschanged', fin, { once: true }); } catch (e) { /* ignore */ }
    setTimeout(fin, 800);
  },

  // [{ tag, label }] for every language that has an installed voice
  languages() {
    let names = null;
    try { names = new Intl.DisplayNames(['en'], { type: 'language' }); } catch (e) { /* ignore */ }
    const seen = new Map();
    this._voices.forEach(v => {
      if (!v.lang || seen.has(v.lang)) return;
      let label = v.lang;
      try { label = (names && names.of(v.lang.replace('_', '-'))) || v.lang; } catch (e) { /* ignore */ }
      seen.set(v.lang, label);
    });
    return [...seen].map(([tag, label]) => ({ tag, label })).sort((a, b) => a.label.localeCompare(b.label));
  },

  voiceFor(tag) {
    if(!tag)return null;
    const normalize=t=>String(t||'').replace(/_/g,'-').toLowerCase();
    const target=normalize(tag),base=target.split('-')[0];
    const candidates=this._voices.filter(v=>normalize(v.lang).split('-')[0]===base);
    return candidates.find(v=>normalize(v.lang)===target&&v.localService)||
      candidates.find(v=>normalize(v.lang)===target)||candidates.find(v=>v.localService)||candidates[0]||null;
  },

  speak(text,tag,rate=1){this.sequence([{text,tag,rate}]);},

  sequence(parts){
    if(!this.ok()){Toast.show('Audio is unavailable in this browser. Try Safari or Chrome with speech voices installed.','error');return}
    this.cancel();const token=this._token;
    const synth=window.speechSynthesis;
    const list=parts.filter(p=>String(p.text||'').trim()&&p.tag);
    if(!list.length)return;
    const play=index=>{
      if(token!==this._token||index>=list.length)return;
      const part=list[index],voice=this.voiceFor(part.tag);
      if(!voice){Toast.show('No '+(part.tag.startsWith('fr')?'French':part.tag.startsWith('en')?'English':part.tag)+' voice is available. Enable that speech voice in your device settings.','error',4200);return}
      try{
        const u=new window.SpeechSynthesisUtterance(String(part.text));
        u.voice=voice;u.lang=voice.lang||part.tag;u.rate=part.rate||0.9;
        this._utterance=u;
        u.onend=()=>{if(token===this._token){this._utterance=null;play(index+1)}};
        u.onerror=e=>{if(token===this._token&&!['canceled','interrupted'].includes(e.error)){this._utterance=null;Toast.show('Could not play this voice. Check your device speech settings.','error')}};
        synth.speak(u);
      }catch{Toast.show('Could not play audio. Check your device speech settings.','error')}
    };
    try{this._voices=synth.getVoices()||[]}catch{}
    if(this._voices.length)play(0);else this.load(()=>play(0));
  },

  cancel() {
    this._token=(this._token||0)+1;this._utterance=null;
    try { if (this.ok()) window.speechSynthesis.cancel(); } catch (e) {}
  },
};

/* Card pronunciation: set-level language direction avoids mispronouncing shared
   spellings (chat, pain, date, etc.). Auto is educated inference, not a translator. */
const CardAudio = {
  icon:'<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4z"/><path d="M15 9a4 4 0 0 1 0 6M18 6a8 8 0 0 1 0 12"/></svg>',
  cache:new Map(),
  labels:{'fr-FR':'French (France)','en-US':'English (US)','auto':'Auto'},
  fr:new Set('bonjour salut bonsoir bonne merci oui non comment allez vous allez-vous ça ca bien mal très beaucoup demain hier aujourd’hui aujourd hui maintenant bienvenue bientôt pardon monsieur madame mademoiselle enchanté enchantée au revoir à avec sans pour dans chez nous vous ils elles je tu il elle un une des du de le la les est sont être avoir suis êtes avez peux peux-tu voudrais voulez veux quand quel quelle pourquoi où combien bon bonne soir matin journée nuit frère sœur croissant magasin restaurant eau pain rouge bleu vert blanc noir petit grand nouveau nouvelle anniversaire serviette limonade française français parle apprends apprendre manger boire heureux heure bonjour merci bonsoir salut adieux salutations'.split(/\s+/)),
  en:new Set('hello hi hey goodbye thanks thank please welcome yes no how what which who when where why are is am was were be being been the this that these those your you yours my mine our we they them he she it its i me a an and or but not very much good morning afternoon evening night day tomorrow yesterday today see later soon nice meet have has had want would could can should do does did for with without from into about there here english french speak learn family brother sister store water bread red blue green white black small big new birthday towel lemonade restaurant summer winter spring fall formal informal singular plural masculine feminine polite familiar'.split(/\s+/)),
  score(text){
    const words=String(text||'').toLowerCase().normalize('NFC').match(/[\p{L}]+(?:[-’'][\p{L}]+)*/gu)||[];
    let fr=0,en=0;
    for(const w of words){
      if(this.fr.has(w)&&!this.en.has(w))fr+=2;
      if(this.en.has(w)&&!this.fr.has(w))en+=2;
      if(/[àâçéèêëîïôùûüÿœæ]/u.test(w))fr+=3;
      if(/^(?:[jlmdnstc]|qu)['’]/u.test(w))fr+=2;
    }
    return {fr:Math.min(12,fr),en:Math.min(12,en)};
  },
  set(value){return typeof value==='object'&&value?value:DB.Sets.get(value||App.activeSetId)},
  inferred(value){
    const set=this.set(value);if(!set)return {term:'en-US',definition:'en-US'};
    const k=set.id+':'+set.updatedAt+':'+set.title;
    if(this.cache.has(k))return this.cache.get(k);
    const sums={term:0,definition:0};
    for(const c of set.cards)for(const f of ['term','definition']){const t=this.score(c[f]);sums[f]+=t.fr-t.en;}
    const title=this.score(set.title+' '+set.description);
    const hint=/\b(?:french|français|francais|française|salutations|adieux|vocabulaire)\b/i.test(set.title+' '+set.description)||title.fr-title.en>=3;
    let term=sums.term>0?'fr-FR':'en-US',definition=sums.definition>0?'fr-FR':'en-US';
    // In an explicitly French set, infer reverse direction if the definition side
    // is more French; otherwise the usual French term / English definition.
    if(hint&&term===definition&&term==='en-US'){
      if(sums.definition>sums.term)definition='fr-FR';else term='fr-FR';
    }
    if(sums.term===0&&sums.definition>0)term='en-US';
    if(sums.definition===0&&sums.term>0)definition='en-US';
    const result={term,definition};
    if(this.cache.size>80)this.cache.clear();this.cache.set(k,result);return result;
  },
  config(value){
    const set=this.set(value),all=DB.getValue('quizly_speech_languages')||{},c=all[set?.id]||{};
    return {term:this.labels[c.term]?c.term:'auto',definition:this.labels[c.definition]?c.definition:'auto'};
  },
  language(value,field,text){
    const set=this.set(value),c=this.config(set);
    if(c[field]&&c[field]!=='auto')return c[field];
    return this.inferred(set)[field]||'en-US';
  },
  label(tag){return this.labels[tag]||tag},
  parts(text,field,set){
    const tag=this.language(set,field,text);
    // Keep ambiguous vocabulary in the chosen column language, but speak common
    // English usage annotations with an English voice instead of a French accent.
    return String(text||'').split(/(\((?:formal|informal|singular|plural|masculine|feminine|polite|familiar)(?:[, /;]+(?:formal|informal|singular|plural|masculine|feminine|polite|familiar))*\))/gi)
      .filter(t=>t.trim()).map(t=>({text:t.trim(),tag:/^\((?:formal|informal|singular|plural|masculine|feminine|polite|familiar)\b/i.test(t)?'en-US':tag,rate:0.9}));
  },
  button(text,field,setValue,options={}){
    const set=this.set(setValue),b=document.createElement('button');
    b.type='button';b.className='speech-button'+(options.compact?' speech-compact':'');
    b.dataset.speechField=field;b.dataset.speechSet=set?.id||'';
    const paint=()=>{
      const lang=this.language(set,field,text);
      b.innerHTML=this.icon+'<span class="speech-lang">'+(lang==='fr-FR'?'FR':'EN')+'</span>';
      b.title='Listen — '+this.label(lang);
      b.setAttribute('aria-label','Listen to '+field+' in '+this.label(lang));
    };
    b._paintSpeech=paint;paint();
    b.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();Speech.sequence(this.parts(text,field,set));});
    return b;
  },
  mount(host,text,field,set,options={}){
    const el=typeof host==='string'?document.getElementById(host):host;
    if(el)el.replaceChildren(this.button(text,field,set,options));
  },
  choice(answer,text,field,set){
    const row=document.createElement('div');row.className='audio-choice-row';
    row.append(answer,this.button(text,field,set,{compact:true}));return row;
  },
  both(card,set){
    if(!card)return;
    Speech.sequence([...this.parts(card.term,'term',set),...this.parts(card.definition,'definition',set)]);
  },
  openSettings(){
    const set=this.set(App.activeSetId);if(!set)return;
    this.settingId=set.id;
    const c=this.config(set),auto=this.inferred(set);
    document.getElementById('speech-set-name').textContent=set.title;
    for(const f of ['term','definition']){
      const el=document.getElementById('speech-lang-'+f);
      el.innerHTML='<option value="auto">Auto ('+this.label(auto[f])+')</option><option value="fr-FR">French (France)</option><option value="en-US">English (US)</option>';
      el.value=c[f];
    }
    Modal.open('modal-speech');
  },
  saveSettings(){
    const id=this.settingId;if(!id)return;
    const all=DB.getValue('quizly_speech_languages')||{};
    all[id]={term:document.getElementById('speech-lang-term').value,definition:document.getElementById('speech-lang-definition').value};
    DB.setValue('quizly_speech_languages',all);Speech.cancel();
    document.querySelectorAll('.speech-button').forEach(b=>b._paintSpeech?.());
    Modal.close('modal-speech');Toast.show('Pronunciation languages updated.','success');
  },
  flash(){
    const c=FlashcardPage._cards[FlashcardPage._index];
    if(c)this.mount('fc-audio',FlashcardPage._flipped?c.definition:c.term,FlashcardPage._flipped?'definition':'term',FlashcardPage._setId);
  },
  detail(set,card){
    if(card)this.mount('detail-audio',Studio.flipped?card.definition:card.term,Studio.flipped?'definition':'term',set);
    document.querySelectorAll('#detail-content [data-audio-field]').forEach(el=>{
      const c=set.cards[Number(el.dataset.cardIndex)],f=el.dataset.audioField;
      if(c)this.mount(el,c[f],f,set,{compact:true});
    });
  }
};

/* ============================================
   LESSON PAGE
   A mixed lesson, one exercise at a time: multiple choice,
   fill in the blank, build the definition, match pairs,
   typing and (when a voice exists) listening. Five hearts,
   XP, and anything missed repeats before the lesson ends.
   No speaking exercises.
   ============================================ */

const LessonPage = {
  STOP: new Set(('the and that with from which their there this these those into such when where while also been ' +
    'have has for are was were its your they them than then onto over each other only used uses can may will ' +
    'about between during after before more most some any not but').split(' ')),

  _set: null, _lang: '', _queue: [], _ex: null, _total: 0, _done: 0,
  _xp: 0, _attempts: 0, _firstOk: 0, _mistakes: 0, _missed: new Map(), _startMs: 0,
  _sel: null, _built: [], _inputEl: null, _mSel: null, _playing: false, _audioT: null,

  /* ---------- setup ---------- */

  init() {
    const set = _studySet(1);
    if (!set) return;
    this.stop();
    this._set = set;
    document.getElementById('lesson-title').textContent = set.title;
    document.getElementById('lesson-sub').textContent   = set.subject + ' — ' + set.cards.length + ' cards';
    document.getElementById('lesson-intro').classList.remove('hidden');
    document.getElementById('lesson-play').classList.add('hidden');
    document.getElementById('lesson-result').classList.add('hidden');
    DB.Meta.recordStudyDay();
    Speech.load(() => { if (App.currentPage === 'lesson') this._fillLangs(); });
  },

  stop() {
    clearTimeout(this._audioT);
    this._audioT = null;
    this._playing = false;
    Speech.cancel();
  },

  // Save what was answered so far (XP + stats), then stop. Used for every way of leaving.
  saveAndStop() {
    if (this._playing && this._attempts > 0) {
      DB.Meta.addXp(this._xp);
      DB.Progress.recordSession(this._set.id, this._firstOk, this._attempts);
      DB.Sessions.log(this._set.id, 'lesson', this._firstOk, this._attempts, Date.now() - this._startMs);
      this._savedXp = this._xp;
    } else {
      this._savedXp = 0;
    }
    this.stop();
  },

  // Leave button, Escape key: confirm first if there is progress to lose
  leave() {
    if (!this._playing) { App.navigate('sets'); return; }
    if (this._attempts === 0) { this.confirmLeave(); return; }
    document.getElementById('ls-leave').classList.remove('hidden');
    document.getElementById('ls-leave-keep').focus();
  },

  keepGoing() {
    document.getElementById('ls-leave').classList.add('hidden');
  },

  isLeaveOpen() {
    return !document.getElementById('ls-leave').classList.contains('hidden');
  },

  confirmLeave() {
    document.getElementById('ls-leave').classList.add('hidden');
    this.saveAndStop();
    if (this._savedXp > 0) Toast.show('Lesson saved — +' + this._savedXp + ' XP', 'success');
    App.navigate('sets');
  },

  _pref(key, val) {
    try {
      if (val === undefined) return localStorage.getItem('quizly_lesson_' + key);
      localStorage.setItem('quizly_lesson_' + key, val);
    } catch (e) { /* storage unavailable */ }
    return null;
  },

  _fillLangs() {
    const sel   = document.getElementById('ls-lang');
    const note  = document.getElementById('ls-voice-note');
    const langs = Speech.languages();
    sel.innerHTML = '<option value="">Off</option>' +
      langs.map(l => `<option value="${_esc(l.tag)}">${_esc(l.label)}</option>`).join('');
    if (!langs.length) {
      sel.disabled = true;
      note.textContent = 'This browser has no speech voices installed, so listening exercises are switched off.';
      return;
    }
    sel.disabled = false;
    note.textContent = 'Pick the language your terms are written in to add listening exercises. Leave it Off to skip them.';
    const saved = this._pref('lang_'+this._set.id);
    const preferred=Speech.voiceFor(CardAudio.language(this._set,'term'));
    if(saved==='')sel.value='';else if(saved&&langs.some(l=>l.tag===saved))sel.value=saved;else if(preferred)sel.value=preferred.lang;
  },

  /* ---------- building the lesson ---------- */

  start() {
    this.stop();
    const set = this._set;
    const len = parseInt(document.getElementById('ls-length').value, 10) || 12;
    const lang = document.getElementById('ls-lang').value;
    this._pref('lang_'+this._set.id, lang);
    this._lang = lang && Speech.voiceFor(lang) ? lang : '';

    this._queue    = this._build(len);
    this._total    = this._queue.length;
    this._done     = 0;
    this._xp       = 0;
    this._attempts = 0;
    this._firstOk  = 0;
    this._mistakes = 0;
    this._missed   = new Map();
    this._startMs  = Date.now();
    this._playing  = true;

    document.getElementById('lesson-intro').classList.add('hidden');
    document.getElementById('lesson-result').classList.add('hidden');
    document.getElementById('lesson-play').classList.remove('hidden');
    this._render();
  },

  _clean(w)   { return w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''); },
  _okWord(w)  { return w.length >= 4 && !this.STOP.has(w.toLowerCase()); },
  _tokens(s)  { return s.trim().split(/\s+/).filter(Boolean); },
  _caseOf(w)  { return w === w.toUpperCase() && /\p{Lu}/u.test(w) ? 'U' : /^\p{Lu}/u.test(w) ? 'C' : 'L'; },

  _blankable(card) {
    const t = this._tokens(card.definition);
    return t.length >= 5 && t.some(x => this._okWord(this._clean(x)));
  },

  _buildable(card) {
    const n = this._tokens(card.definition).length;
    return n >= 4 && n <= 16;
  },

  _eligible(card) {
    const many = this._set.cards.length >= 2;
    const t = ['type'];
    if (many) t.push('mc_def2term', 'mc_term2def', 'mc_def2term');
    if (this._blankable(card)) t.push('blank', 'blank');
    if (this._buildable(card)) t.push('build');
    if (this._lang) t.push(many ? 'listen_pick' : 'listen_type', 'listen_type');
    return t;
  },

  _build(n) {
    const cards = this._set.cards;
    const p = DB.Progress.forSet(this._set.id);
    const weight = c => { const s = p.cards && p.cards[c.id]; return s ? s.incorrect - s.correct : 0; };
    // weakest cards first, ties in random order
    this._pool = Utils.shuffle(cards).sort((a, b) => weight(b) - weight(a));

    const withMatch = cards.length >= 3 && n >= 8;
    const slots = n - (withMatch ? 1 : 0);
    const out = [];
    let last = '';
    for (let i = 0; i < slots; i++) {
      const card = this._pool[i % this._pool.length];
      const opts = this._eligible(card);
      const fresh = opts.filter(t => t !== last);
      const type = (fresh.length ? fresh : opts)[Math.floor(Math.random() * (fresh.length || opts.length))];
      out.push(this._make(type, card));
      last = type;
    }
    if (withMatch) out.splice(Math.min(3, out.length), 0, this._make('match', this._pool[0]));
    return out;
  },

  _make(type, card) {
    const cards = this._set.cards;
    const ex = { type, card, state: 'ask', failed: false, counted: false };
    const optN = Math.min(4, cards.length);

    if (type === 'mc_def2term' || type === 'listen_pick') ex.options = Utils.buildOptions(cards, card, 'term', optN);
    if (type === 'mc_term2def') ex.options = Utils.buildOptions(cards, card, 'definition', optN);

    if (type === 'blank') {
      const tokens = this._tokens(card.definition);
      const idx = tokens.map((t, i) => this._okWord(this._clean(t)) ? i : -1).filter(i => i >= 0);
      const gap = idx[Math.floor(Math.random() * idx.length)];
      const raw = tokens[gap];
      ex.tokens = tokens;
      ex.gap    = gap;
      ex.pre    = raw.match(/^[^\p{L}\p{N}]*/u)[0];
      ex.post   = raw.match(/[^\p{L}\p{N}]*$/u)[0];
      ex.answer = this._clean(raw);
      const cls = this._caseOf(ex.answer);
      const seen = new Set([ex.answer.toLowerCase()]);
      const pool = [];
      cards.forEach(c => {
        if (c.id === card.id) return;
        this._tokens(c.definition).forEach(t => {
          const w = this._clean(t);
          if (this._okWord(w) && !seen.has(w.toLowerCase())) { seen.add(w.toLowerCase()); pool.push(w); }
        });
      });
      const same  = Utils.shuffle(pool.filter(w => this._caseOf(w) === cls));
      const other = Utils.shuffle(pool.filter(w => this._caseOf(w) !== cls));
      const dis   = [...same, ...other].slice(0, 3);
      if (dis.length >= 2) ex.options = Utils.shuffle([ex.answer, ...dis]);
      else ex.typed = true;
    }

    if (type === 'build') {
      const words = this._tokens(card.definition);
      const have  = new Set(words.map(w => w.toLowerCase()));
      const extra = [];
      Utils.shuffle(cards.filter(c => c.id !== card.id)).forEach(c => {
        Utils.shuffle(this._tokens(c.definition)).forEach(t => {
          if (extra.length < 2 && !have.has(t.toLowerCase()) && !extra.includes(t)) extra.push(t);
        });
      });
      ex.words = words;
      ex.chips = Utils.shuffle([...words, ...extra].map((text, id) => ({ id, text })));
    }

    if (type === 'match') {
      const pairs = this._pool.slice(0, Math.min(5, this._pool.length));
      ex.pairs = pairs;
      ex.left  = Utils.shuffle(pairs);
      ex.right = Utils.shuffle(pairs);
      ex.mm = 0;
    }
    return ex;
  },

  /* ---------- rendering ---------- */

  _el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  },

  _speakBtn(text) {
    const b = this._el('button', 'ls-speak');
    b.type = 'button';
    b.setAttribute('aria-label', 'Play audio');
    b.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="18" height="18"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.5 8.5a5 5 0 010 7M19 5a10 10 0 010 14"/></svg>';
    b.addEventListener('click', () => Speech.speak(text, this._lang));
    return b;
  },

  _prompt(label, text, speak) {
    const c = this._el('div', 'quiz-prompt-card');
    c.appendChild(this._el('p', 'quiz-prompt-label', label));
    c.appendChild(this._el('p', 'quiz-question', text));
    const field=label==='Definition'?'definition':'term';
    c.appendChild(CardAudio.button(text,field,this._set));
    return c;
  },

  _input(placeholder) {
    const i = this._el('input', 'form-input ls-input');
    i.type = 'text';
    i.placeholder = placeholder;
    i.autocomplete = 'off';
    i.autocapitalize = 'off';
    i.spellcheck = false;
    i.setAttribute('aria-label', 'Your answer');
    i.addEventListener('input', () => this._refresh());
    i.addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.repeat) { e.preventDefault(); this.primary(); }
      if (e.key === 'Escape') this.leave();
    });
    this._inputEl = i;
    return i;
  },

  _optionList(opts) {
    const box = this._el('div', 'ls-options');
    opts.forEach((o, i) => {
      const b = this._el('button', 'ls-opt');
      b.type = 'button';
      b.dataset.val = o;
      b.innerHTML = `<span class="opt-key">${i + 1}</span><span class="ls-opt-text">${_esc(o)}</span>`;
      b.addEventListener('click', () => this._choose(b, o));
      box.appendChild(b);
    });
    return box;
  },

  _choose(btn, val) {
    if (!this._ex || this._ex.state !== 'ask') return;
    this._sel = val;
    document.querySelectorAll('#ls-body .ls-opt, #ls-body .ls-chip.pick').forEach(b => b.classList.toggle('selected', b === btn));
    if (this._ex.type === 'blank') {
      const g = document.getElementById('ls-gap');
      if (g) { g.textContent = val; g.classList.add('filled'); }
    }
    this._refresh();
  },

  _render() {
    const ex = this._queue[0];
    this._ex = ex;
    ex.state = 'ask';
    this._sel = null; this._built = []; this._inputEl = null; this._mSel = null;
    clearTimeout(this._audioT);
    Speech.cancel();

    const bar = document.getElementById('ls-bar');
    bar.className = 'ls-bar';
    document.getElementById('ls-msg').innerHTML = '';
    const check = document.getElementById('ls-check');
    check.textContent = 'Check';
    check.disabled = true;
    document.getElementById('ls-skip').classList.toggle('hidden', ex.type === 'match');
    check.classList.toggle('hidden', ex.type === 'match');

    const body = document.getElementById('ls-body');
    body.innerHTML = '';
    const instr = {
      mc_def2term: 'Which term matches this definition?',
      mc_term2def: 'What does this term mean?',
      blank:       'Fill in the missing word',
      type:        'Type the term',
      build:       'Build the definition',
      match:       'Tap the matching pairs',
      listen_pick: 'Tap what you hear',
      listen_type: 'Type what you hear',
    }[ex.type];
    document.getElementById('ls-instr').textContent = instr;
    this['_r_' + ex.type](ex, body);

    this._hud();
    this._refresh();
  },

  _hud() {
    document.getElementById('ls-fill').style.width = Utils.pct(this._done, this._total) + '%';
    const h = document.getElementById('ls-hearts');
    h.innerHTML = '<span class="heart">♥</span><span class="inf">∞</span>';
    h.setAttribute('aria-label', 'Unlimited hearts');
  },

  _r_mc_def2term(ex, body) {
    body.appendChild(this._prompt('Definition', ex.card.definition));
    body.appendChild(this._optionList(ex.options));
  },

  _r_mc_term2def(ex, body) {
    body.appendChild(this._prompt('Term', ex.card.term, ex.card.term));
    body.appendChild(this._optionList(ex.options));
  },

  _r_listen_pick(ex, body) {
    const wrap = this._el('div', 'ls-listen');
    wrap.appendChild(this._speakBtn(ex.card.term));
    const slow = this._el('button', 'ls-speak slow');
    slow.type = 'button';
    slow.textContent = 'Slow';
    slow.addEventListener('click', () => Speech.speak(ex.card.term, this._lang, 0.6));
    wrap.appendChild(slow);
    body.appendChild(wrap);
    body.appendChild(this._optionList(ex.options));
    this._autoplay(ex);
  },

  _r_listen_type(ex, body) {
    const wrap = this._el('div', 'ls-listen');
    wrap.appendChild(this._speakBtn(ex.card.term));
    const slow = this._el('button', 'ls-speak slow');
    slow.type = 'button';
    slow.textContent = 'Slow';
    slow.addEventListener('click', () => Speech.speak(ex.card.term, this._lang, 0.6));
    wrap.appendChild(slow);
    body.appendChild(wrap);
    body.appendChild(this._input('Type what you hear'));
    this._inputEl.focus();
    this._autoplay(ex);
  },

  _autoplay(ex) {
    this._audioT = setTimeout(() => Speech.speak(ex.card.term, this._lang), 250);
  },

  _r_type(ex, body) {
    body.appendChild(this._prompt('Definition', ex.card.definition));
    body.appendChild(this._input('Type the term'));
    this._inputEl.focus();
  },

  _r_blank(ex, body) {
    body.appendChild(this._el('p', 'ls-context', 'Definition of ' + ex.card.term));
    const card = this._el('div', 'quiz-prompt-card ls-sentence');
    const p = this._el('p', 'quiz-question');
    ex.tokens.forEach((t, i) => {
      if (i > 0) p.appendChild(document.createTextNode(' '));
      if (i === ex.gap) {
        if (ex.pre) p.appendChild(document.createTextNode(ex.pre));
        const g = this._el('span', 'ls-gap', '');
        g.id = 'ls-gap';
        p.appendChild(g);
        if (ex.post) p.appendChild(document.createTextNode(ex.post));
      } else {
        p.appendChild(document.createTextNode(t));
      }
    });
    card.appendChild(p);
    body.appendChild(card);

    if (ex.typed) {
      body.appendChild(this._input('Type the missing word'));
      this._inputEl.focus();
    } else {
      const bank = this._el('div', 'ls-bank pick-bank');
      ex.options.forEach(o => {
        const b = this._el('button', 'ls-chip pick', o);
        b.type = 'button';
        b.dataset.val = o;
        b.addEventListener('click', () => this._choose(b, o));
        bank.appendChild(b);
      });
      body.appendChild(bank);
    }
  },

  _r_build(ex, body) {
    body.appendChild(this._prompt('Build the definition of', ex.card.term, ex.card.term));
    const line = this._el('div', 'ls-answer');
    line.id = 'ls-answer';
    const bank = this._el('div', 'ls-bank');
    bank.id = 'ls-bank';
    body.appendChild(line);
    body.appendChild(bank);
    this._drawBuild();
  },

  _drawBuild() {
    const ex = this._ex;
    const line = document.getElementById('ls-answer');
    const bank = document.getElementById('ls-bank');
    if (!line || !bank) return;
    line.innerHTML = ''; bank.innerHTML = '';
    this._built.forEach(id => {
      const c = ex.chips.find(x => x.id === id);
      const b = this._el('button', 'ls-chip', c.text);
      b.type = 'button';
      b.addEventListener('click', () => {
        if (ex.state !== 'ask') return;
        this._built = this._built.filter(x => x !== id);
        this._drawBuild(); this._refresh();
      });
      line.appendChild(b);
    });
    ex.chips.forEach(c => {
      if (this._built.includes(c.id)) return;
      const b = this._el('button', 'ls-chip', c.text);
      b.type = 'button';
      b.addEventListener('click', () => {
        if (ex.state !== 'ask') return;
        this._built.push(c.id);
        this._drawBuild(); this._refresh();
      });
      bank.appendChild(b);
    });
  },

  _r_match(ex, body) {
    ex.matched = 0;
    const grid = this._el('div', 'ls-match');
    const colL = this._el('div', 'ls-col');
    const colR = this._el('div', 'ls-col');
    const mk = (c, side, text) => {
      const b = this._el('button', 'ls-tile', text);
      b.type = 'button';
      b.dataset.id = c.id;
      b.dataset.side = side;
      b.addEventListener('click', () => this._tapTile(b));
      return b;
    };
    ex.left.forEach(c  => colL.appendChild(mk(c, 'l', c.term)));
    ex.right.forEach(c => colR.appendChild(mk(c, 'r', c.definition)));
    grid.appendChild(colL); grid.appendChild(colR);
    body.appendChild(grid);
  },

  _tapTile(btn) {
    const ex = this._ex;
    if (!ex || ex.state !== 'ask' || btn.classList.contains('matched')) return;
    const prev = this._mSel;
    if (!prev || prev.dataset.side === btn.dataset.side) {
      if (prev) prev.classList.remove('selected');
      if (prev === btn) { this._mSel = null; return; }
      this._mSel = btn;
      btn.classList.add('selected');
      return;
    }
    // one from each side
    this._mSel = null;
    prev.classList.remove('selected');
    if (prev.dataset.id === btn.dataset.id) {
      [prev, btn].forEach(b => b.classList.add('matched'));
      DB.Progress.recordCard(this._set.id, btn.dataset.id, true);
      ex.matched++;
      if (ex.matched === ex.pairs.length) {
        ex.failed = ex.mm > 0;       // mistakes cost no hearts here, but cost first-try credit
        this._settle(true, '');
      }
    } else {
      ex.mm++;
      const termTile = prev.dataset.side === 'l' ? prev : btn;
      DB.Progress.recordCard(this._set.id, termTile.dataset.id, false);
      [prev, btn].forEach(b => b.classList.add('shake'));
      setTimeout(() => [prev, btn].forEach(b => b.classList.remove('shake')), 320);
    }
  },

  /* ---------- checking ---------- */

  _isReady() {
    const ex = this._ex;
    if (!ex) return false;
    switch (ex.type) {
      case 'mc_def2term': case 'mc_term2def': case 'listen_pick': return this._sel !== null;
      case 'blank':       return ex.typed ? !!(this._inputEl && this._inputEl.value.trim()) : this._sel !== null;
      case 'type': case 'listen_type': return !!(this._inputEl && this._inputEl.value.trim());
      case 'build':       return this._built.length > 0;
      default:            return false;
    }
  },

  _refresh() {
    const check = document.getElementById('ls-check');
    if (this._ex && this._ex.state === 'ask') check.disabled = !this._isReady();
  },

  _evaluate() {
    const ex = this._ex, c = ex.card;
    switch (ex.type) {
      case 'mc_def2term': case 'listen_pick':
        return { ok: this._sel === c.term, answer: c.term };
      case 'mc_term2def':
        return { ok: this._sel === c.definition, answer: c.definition };
      case 'blank': {
        if (ex.typed) {
          const r = Utils.checkTyped(this._inputEl.value, ex.answer);
          return { ok: r !== 'wrong', close: r === 'close', answer: ex.answer };
        }
        return { ok: this._sel === ex.answer, answer: ex.answer };
      }
      case 'type': case 'listen_type': {
        const r = Utils.checkTyped(this._inputEl.value, c.term);
        return { ok: r !== 'wrong', close: r === 'close', answer: c.term };
      }
      case 'build': {
        const got = this._built.map(id => ex.chips.find(x => x.id === id).text).join(' ');
        return { ok: got === ex.words.join(' '), answer: ex.words.join(' ') };
      }
    }
    return { ok: false, answer: '' };
  },

  // Enter key / Check / Continue all land here
  primary() {
    if (!this._playing || !this._ex || this.isLeaveOpen()) return;
    if (this._ex.state === 'ask') {
      if (this._ex.type === 'match' || !this._isReady()) return;
      const r = this._evaluate();
      this._settle(r.ok, r.answer, r.close);
    } else {
      this._continue();
    }
  },

  dontKnow() {
    if (!this._playing || !this._ex || this._ex.state !== 'ask') return;
    this._settle(false, this._answerText(), false, true);
  },

  _answerText() {
    const ex = this._ex;
    switch (ex.type) {
      case 'mc_term2def': return ex.card.definition;
      case 'blank':       return ex.answer;
      case 'build':       return ex.words.join(' ');
      default:            return ex.card.term;
    }
  },

  _settle(ok, answer, close, gaveUp) {
    const ex = this._ex;
    ex.state = ok ? 'right' : 'wrong';
    const first = !ex.failed;

    // progress + counters
    if (ex.type !== 'match') DB.Progress.recordCard(this._set.id, ex.card.id, ok);
    if (!ex.counted) {
      ex.counted = true;
      this._attempts++;
      if (ok && first) this._firstOk++;
    }
    if (ok) {
      this._xp += first ? 10 : 5;
    } else {
      ex.failed = true;
      this._mistakes++;
      this._missed.set(ex.card.id, ex.card);
    }

    this._paint(ok, answer);

    const praise = ['Nice!', 'Great!', 'Exactly!', 'Correct!', 'Well done!'];
    const msg = document.getElementById('ls-msg');
    if (ok) {
      msg.innerHTML = `<strong>${_esc(praise[Math.floor(Math.random() * praise.length)])}</strong>` +
        (close ? `<span>Mind the spelling: ${_esc(answer)}</span>` : '');
    } else {
      msg.innerHTML = `<strong>${gaveUp ? 'No problem' : 'Not quite'}</strong>` +
        (answer ? `<span>Correct answer: ${_esc(answer)}</span>` : '') +
        `<span class="ls-again">You'll see this one again.</span>`;
    }
    document.getElementById('ls-bar').className = 'ls-bar ' + (ok ? 'right' : 'wrong');
    const check = document.getElementById('ls-check');
    check.classList.remove('hidden');
    check.textContent = 'Continue';
    check.disabled = false;
    document.getElementById('ls-skip').classList.add('hidden');
    this._hud();
  },

  _paint(ok, answer) {
    const ex = this._ex;
    const cls = ok ? 'correct' : 'wrong';
    document.querySelectorAll('#ls-body .ls-opt').forEach(b => {
      b.classList.add('locked');
      if (b.dataset.val === answer) b.classList.add('correct');
      else if (b.classList.contains('selected')) b.classList.add('wrong');
    });
    if (ex.type === 'blank') {
      const g = document.getElementById('ls-gap');
      if (g) { g.textContent = ex.answer; g.className = 'ls-gap filled ' + cls; }
      document.querySelectorAll('#ls-body .ls-chip.pick').forEach(b => {
        b.classList.add('locked');
        if (b.dataset.val === ex.answer) b.classList.add('correct');
        else if (b.classList.contains('selected')) b.classList.add('wrong');
      });
    }
    if (this._inputEl) { this._inputEl.readOnly = true; this._inputEl.classList.add(cls); }
    if (ex.type === 'build') {
      const line = document.getElementById('ls-answer');
      if (line) line.classList.add(cls);
      document.querySelectorAll('#ls-body .ls-chip').forEach(b => b.classList.add('locked'));
    }
  },

  _continue() {
    const ex = this._ex;
    if (ex.state === 'right') {
      this._done++;
      this._queue.shift();
    } else if (ex.state === 'wrong') {
      this._queue.shift();
      this._queue.push(ex);                 // missed exercises repeat at the end
    } else {
      return;
    }
    if (!this._queue.length) this._finish();
    else this._render();
  },

  _finish() {
    this._playing = false;
    Speech.cancel();
    const dur = Date.now() - this._startMs;
    const set = this._set;
    const bonus  = this._mistakes === 0 ? 10 : 0;
    const earned = this._xp + bonus;
    const total  = DB.Meta.addXp(earned);

    if (this._attempts > 0) DB.Progress.recordSession(set.id, this._firstOk, this._attempts);
    DB.Sessions.log(set.id, 'lesson', this._firstOk, this._attempts, dur);

    document.getElementById('lesson-play').classList.add('hidden');
    const acc = Utils.pct(this._firstOk, this._attempts);
    _renderResult('lesson', {
      title: 'Lesson complete',
      sub:   (bonus ? 'A perfect lesson — +10 bonus XP. ' : '') + 'Total XP: ' + total,
      stats: [
        { value: '+' + earned,             cls: 'correct', label: 'XP earned' },
        { value: acc + '%',                 cls: acc >= 70 ? 'correct' : 'wrong', label: 'Right first try' },
        { value: this._mistakes,            cls: this._mistakes ? 'wrong' : 'neutral', label: this._mistakes === 1 ? 'Mistake' : 'Mistakes' },
        { value: Utils.formatDuration(dur), cls: 'neutral', label: 'Time' },
      ],
      extra:   _missedList('Worth another look', [...this._missed.values()]),
      actions: [
        { label: 'Another lesson', primary: true, onClick: () => this.start() },
        { label: 'Back to flashcards', onClick: () => App.navigate('flashcards') },
      ],
    });
  },

  // number keys 1-4 pick an option
  keySelect(n) {
    if (!this._playing || !this._ex || this._ex.state !== 'ask') return;
    const els = document.querySelectorAll('#ls-body .ls-opt, #ls-body .ls-chip.pick');
    if (els[n - 1]) els[n - 1].click();
  },
};

/* ============================================
   CREATE / EDIT PAGE
   ============================================ */

const CreatePage = {
  _editId: null,
  _rowCount: 0,

  init() {
    this._editId   = null;
    this._rowCount = 0;
    document.getElementById('create-title').textContent   = 'Create Set';
    document.getElementById('edit-set-id').value          = '';
    document.getElementById('new-set-title').value        = '';
    document.getElementById('new-set-subject').value      = 'General';
    document.getElementById('new-set-desc').value         = '';
    document.getElementById('card-rows').innerHTML        = '';

    // Start with 4 blank rows
    this.addRow();
    this.addRow();
    this.addRow();
    this.addRow();
  },

  editSet(id) {
    const set = DB.Sets.get(id);
    if (!set) return;
    // Navigate first: navigate('create') runs init(), which clears the form
    App.navigate('create');
    this._editId   = id;
    this._rowCount = 0;

    document.getElementById('create-title').textContent  = 'Edit Set';
    document.getElementById('edit-set-id').value         = id;
    document.getElementById('new-set-title').value       = set.title;
    document.getElementById('new-set-subject').value     = set.subject;
    document.getElementById('new-set-desc').value        = set.description || '';
    document.getElementById('card-rows').innerHTML       = '';

    set.cards.forEach(c => this.addRow(c));
    if (set.cards.length < 2) this.addRow();
  },

  addRow(card = null) {
    this._rowCount++;
    const n   = this._rowCount;
    const row = document.createElement('div');
    row.className    = 'card-row';
    row.dataset.rowN = n;
    row.innerHTML = `
      <div class="card-row-header">
        <span class="card-row-num">Card ${n}</span>
        <button class="card-row-remove" type="button" title="Remove card" aria-label="Remove card" onclick="CreatePage.removeRow(this)">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="14" height="14"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
        </button>
      </div>
      <div class="card-inputs">
        <label class="editor-field"><span>Term</span><textarea class="card-textarea" placeholder="Enter term" data-field="term">${card ? _esc(card.term) : ''}</textarea></label>
        <label class="editor-field"><span>Definition</span><textarea class="card-textarea" placeholder="Enter definition" data-field="def">${card ? _esc(card.definition) : ''}</textarea></label>
      </div>
    `;
    const flags=document.createElement('div'); flags.className='editor-row-flags hidden'; flags.id='editor-flags-'+Date.now()+'-'+Math.random().toString(36).slice(2); row.append(flags);
    if (card?.id) row.dataset.cardId = card.id;
    document.getElementById('card-rows').appendChild(row);
    this._updateCount();
  },

  removeRow(btn) {
    const rows = document.querySelectorAll('#card-rows .card-row');
    if (rows.length <= 1) { Toast.show('A set needs at least one card.'); return; }
    btn.closest('.card-row').remove();
    this._updateCount();
  },

  // Re-label rows 1..n after bulk changes (import)
  renumber() {
    const rows = document.querySelectorAll('#card-rows .card-row');
    rows.forEach((row, i) => {
      row.dataset.rowN = i + 1;
      const label = row.querySelector('.card-row-num');
      if (label) label.textContent = 'Card ' + (i + 1);
    });
    this._rowCount = rows.length;
    this._updateCount();
  },

  _updateCount() {
    const n = document.querySelectorAll('#card-rows .card-row').length;
    document.getElementById('card-count-label').textContent = n + (n === 1 ? ' card' : ' cards');
  },

  _collectCards() {
    const rows = document.querySelectorAll('#card-rows .card-row');
    const cards = [];
    rows.forEach(row => {
      const term = row.querySelector('[data-field="term"]')?.value.trim();
      const def  = row.querySelector('[data-field="def"]')?.value.trim();
      if (term || def) {
        const obj = { term: term || '', definition: def || '' };
        if (row.dataset.cardId) obj.id = row.dataset.cardId;
        cards.push(obj);
      }
    });
    return cards;
  },

  save() {
    const title   = document.getElementById('new-set-title').value.trim();
    const subject = document.getElementById('new-set-subject').value;
    const desc    = document.getElementById('new-set-desc').value.trim();
    const cards   = this._collectCards();

    if (!title) { Toast.show('Please enter a title.', 'error'); return; }
    const audit = EditorAudit.scan();
    if (audit.incomplete.length) {
      Toast.show('Complete or remove unfinished cards before saving.', 'error');
      EditorAudit.jump(audit.incomplete[0]); return;
    }
    const valid = cards.filter(c => c.term && c.definition);
    if (valid.length === 0) {
      Toast.show('Add at least one complete card (term and definition).', 'error');
      return;
    }

    if (audit.exactRemove.length && !confirm('This set contains '+audit.exactRemove.length+' repeated identical card(s). Save with duplicates? Cancel to review or remove them.')) return;
    const editId = document.getElementById('edit-set-id').value;
    let set;
    if (editId) {
      if (!DB.Sets.get(editId)) { Toast.show('The original set no longer exists. Restore it or create a new set.', 'error'); return; }
      set = DB.Sets.update(editId, title, subject, desc, valid);
      Toast.show('Set updated.', 'success');
    } else {
      set = DB.Sets.create(title, subject, desc, valid);
      Toast.show('Set created.', 'success');
    }

    App.activeSetId = set.id;
    CardAudio.cache.clear();Studio.open(set.id);
  },

  cancel() {
    App.navigate(App.activeSetId ? 'sets' : 'home');
  },
};

/* ============================================
   STATS PAGE
   ============================================ */

const StatsPage = {
  init() {
    const sets    = DB.Sets.list();
    const meta    = DB.Meta.get();
    const total   = DB.Sets.totalCards();
    const sessions = DB.Sessions.count();

    document.getElementById('stats-sets').textContent         = sets.length;
    document.getElementById('stats-cards').textContent        = total;
    document.getElementById('stats-sessions').textContent     = sessions;
    document.getElementById('stats-best-streak').textContent  = (meta.bestStreak || 0) + 'd';

    const list = document.getElementById('stats-set-list');
    list.innerHTML = '';
    if (sets.length === 0) {
      list.innerHTML = '<div class="empty-state"><p>No data yet. Start studying to track progress.</p></div>';
      return;
    }

    sets.forEach(s => {
      const acc     = DB.Progress.accuracyForSet(s.id);
      const mastery = DB.Progress.masteryForSet(s.id);
      const sCount  = DB.Sessions.forSet(s.id).length;

      const fillClass = acc === null ? 'low' : acc >= 75 ? 'good' : acc >= 50 ? 'mid' : 'low';
      const fillPct   = acc !== null ? acc : 0;

      const row = document.createElement('div');
      row.className = 'stats-set-row';
      row.innerHTML = `
        <div class="stats-set-name">${_esc(s.title)}</div>
        <div class="stats-set-detail">${s.cards.length} cards &bull; ${sCount} sessions &bull; ${mastery}% mastered</div>
        <div class="accuracy-bar-wrap">
          <div class="accuracy-bar">
            <div class="accuracy-fill ${fillClass}" style="width:${fillPct}%"></div>
          </div>
          <div style="font-size:11px;color:var(--text-muted);margin-top:3px">
            ${acc !== null ? acc + '% accuracy' : 'No data'}
          </div>
        </div>
      `;
      list.appendChild(row);
    });
  },
};

/* ============================================
   EXPORT MODAL
   Quizlet-style text export: choose the separator between
   term/definition and between rows, preview, copy or download.
   ============================================ */

const ExportModal = {
  _set: null,

  TERM_SEPS: { tab: '\t', comma: ',' },
  ROW_SEPS:  { newline: '\n', semicolon: ';' },

  open(setId) {
    const set = DB.Sets.get(setId);
    if (!set) { Toast.show('Open a set first.', 'error'); return; }
    this._set = set;

    document.getElementById('export-subtitle').textContent = set.title;
    document.getElementById('export-count').textContent =
      set.cards.length + (set.cards.length === 1 ? ' card' : ' cards');

    // Reset to Quizlet's defaults: tab between term/definition, new line between rows
    this._setRadio('export-term-sep', 'tab');
    this._setRadio('export-row-sep', 'newline');
    document.getElementById('export-term-custom').value = '';
    document.getElementById('export-row-custom').value  = '';

    this.refresh();
    Modal.open('modal-export');
  },

  pickCustom(name) {
    this._setRadio(name, 'custom');
  },

  _setRadio(name, value) {
    const el = document.querySelector(`input[name="${name}"][value="${value}"]`);
    if (el) el.checked = true;
  },

  // Returns the chosen separator string, or null if "Custom" is picked but empty.
  _readSep(name, customId, map) {
    const choice = document.querySelector(`input[name="${name}"]:checked`).value;
    if (choice === 'custom') {
      // Allow typing \t and \n for tab / newline
      const raw = document.getElementById(customId).value
        .replace(/\\t/g, '\t')
        .replace(/\\n/g, '\n');
      return raw === '' ? null : raw;
    }
    return map[choice];
  },

  _seps() {
    const termSep = this._readSep('export-term-sep', 'export-term-custom', this.TERM_SEPS);
    const rowSep  = this._readSep('export-row-sep',  'export-row-custom',  this.ROW_SEPS);
    if (termSep === null || rowSep === null) return null;
    return { termSep, rowSep };
  },

  // Wrap a field in quotes (CSV-style) only when it would otherwise be ambiguous
  _field(text, termSep, rowSep) {
    const s = String(text ?? '');
    const needsQuotes = s.includes(termSep) || s.includes(rowSep) || /[\r\n]/.test(s);
    return needsQuotes ? '"' + s.replace(/"/g, '""') + '"' : s;
  },

  build() {
    if (!this._set) return null;
    const seps = this._seps();
    if (!seps) return null;
    const { termSep, rowSep } = seps;
    return this._set.cards
      .map(c => this._field(c.term, termSep, rowSep) + termSep + this._field(c.definition, termSep, rowSep))
      .join(rowSep);
  },

  refresh() {
    const out = this.build();
    const ok  = out !== null;
    const box = document.getElementById('export-preview');
    box.value       = ok ? out : '';
    box.placeholder = ok ? '' : 'Enter a custom separator to see the preview.';
    document.getElementById('export-copy-btn').disabled     = !ok;
    document.getElementById('export-download-btn').disabled = !ok;
  },

  async copy() {
    const text = this.build();
    if (text === null) return;
    let copied = false;
    try {
      await navigator.clipboard.writeText(text);
      copied = true;
    } catch (e) {
      // Fallback for insecure contexts / older browsers
      const box = document.getElementById('export-preview');
      box.focus();
      box.select();
      try { copied = document.execCommand('copy'); } catch (_) { copied = false; }
      box.setSelectionRange(0, 0);
    }
    if (copied) Toast.show('Copied ' + this._set.cards.length + ' cards to clipboard.', 'success');
    else        Toast.show('Copy failed. Select the preview text and copy it manually.', 'error', 3200);
  },

  download() {
    const text = this.build();
    const seps = this._seps();
    if (text === null || !seps) return;

    // Comma + new line is a real CSV, so save it as one
    const isCsv = seps.termSep === ',' && seps.rowSep === '\n';
    const ext   = isCsv ? 'csv' : 'txt';
    const base  = (this._set.title || 'quizly-set')
      .replace(/[\\/:*?"<>|]+/g, '')
      .trim() || 'quizly-set';

    // BOM lets Excel read non-ASCII characters in a CSV correctly
    const blob = new Blob(
      [(isCsv ? '\uFEFF' : '') + text],
      { type: (isCsv ? 'text/csv' : 'text/plain') + ';charset=utf-8' }
    );
    const url = URL.createObjectURL(blob);
    const a   = document.createElement('a');
    a.href = url;
    a.download = base + '.' + ext;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);

    Toast.show('Downloaded ' + base + '.' + ext, 'success');
  },
};

/* ============================================
   IMPORT MODAL
   Paste (or load) text, choose separators, preview, then load
   the cards into the Create / Edit form. Understands quoted
   fields, so anything Export produces round-trips cleanly.
   ============================================ */

const ImportModal = {
  _cards:    [],
  _fileBase: '',

  TERM_SEPS: { tab: '\t', comma: ',' },
  ROW_SEPS:  { newline: '\n', semicolon: ';' },

  open() {
    document.getElementById('import-text').value        = '';
    document.getElementById('import-file').value        = '';
    document.getElementById('import-term-custom').value = '';
    document.getElementById('import-row-custom').value  = '';
    this._setRadio('import-term-sep', 'auto');
    this._setRadio('import-row-sep',  'newline');
    this._setRadio('import-mode',     'append');
    this._fileBase = '';
    this.refresh();
    Modal.open('modal-import');
    document.getElementById('import-text').focus();
  },

  // From the Study Sets page: go to the create form first, then open the dialog
  openFromSets() {
    App.navigate('create');
    this.open();
  },

  pickCustom(name) { this._setRadio(name, 'custom'); },

  _setRadio(name, value) {
    const el = document.querySelector(`input[name="${name}"][value="${value}"]`);
    if (el) el.checked = true;
  },

  _checked(name) {
    return document.querySelector(`input[name="${name}"]:checked`).value;
  },

  // Tab wins if present anywhere, otherwise comma, otherwise tab
  detectTermSep(text) {
    if (text.includes('\t')) return { key: 'tab', sep: '\t' };
    if (text.includes(','))  return { key: 'comma', sep: ',' };
    return { key: 'tab', sep: '\t' };
  },

  _readSep(name, customId, map) {
    const choice = this._checked(name);
    if (choice === 'custom') {
      const raw = document.getElementById(customId).value
        .replace(/\\t/g, '\t')
        .replace(/\\n/g, '\n');
      return raw === '' ? null : raw;
    }
    return map[choice];
  },

  /**
   * Split text into cards.
   *  - Fields wrapped in "quotes" may contain separators and line breaks;
   *    "" inside quotes is a literal quote.
   *  - If a row has more than two fields (e.g. an unquoted comma inside a
   *    definition), the first field is the term and the rest is the definition.
   */
  parse(text, termSep, rowSep) {
    text = text.replace(/^\uFEFF/, '');
    if (rowSep === '\n') text = text.replace(/\r\n?/g, '\n');

    const rows = [];
    let row = [], field = '', quoted = false, inQuotes = false, i = 0;
    const endField = () => { row.push(field); field = ''; quoted = false; };
    const endRow   = () => { endField(); rows.push(row); row = []; };

    while (i < text.length) {
      const ch = text[i];
      if (inQuotes) {
        if (ch === '"') {
          if (text[i + 1] === '"') { field += '"'; i += 2; }
          else { inQuotes = false; i++; }
        } else { field += ch; i++; }
        continue;
      }
      if (ch === '"' && field === '' && !quoted) { inQuotes = true; quoted = true; i++; continue; }
      if (text.startsWith(termSep, i)) { endField(); i += termSep.length; continue; }
      if (text.startsWith(rowSep, i))  { endRow();   i += rowSep.length;  continue; }
      field += ch; i++;
    }
    endRow();

    const cards = [];
    let skipped = 0;
    rows.forEach(fields => {
      if (fields.every(f => f.trim() === '')) return; // blank line
      const term = fields[0].trim();
      const def  = fields.slice(1).join(termSep).trim();
      if (!term || !def) { skipped++; return; }
      cards.push({ term, definition: def });
    });
    return { cards, skipped };
  },

  refresh() {
    const text   = document.getElementById('import-text').value;
    const status = document.getElementById('import-status');
    const list   = document.getElementById('import-preview-list');
    const btn    = document.getElementById('import-apply-btn');
    const autoEl = document.getElementById('import-auto-label');

    // Auto-detect label
    const auto = this.detectTermSep(text);
    autoEl.textContent = text.trim() ? '(detected: ' + auto.key + ')' : '';

    // Replace warning only matters when editing an existing set
    const editing = !!document.getElementById('edit-set-id').value;
    document.getElementById('import-replace-hint').classList.toggle(
      'hidden', !(editing && this._checked('import-mode') === 'replace'));

    this._cards = [];
    list.innerHTML = '';
    btn.disabled = true;
    btn.textContent = 'Import';
    status.className = 'import-status';

    if (!text.trim()) { status.textContent = 'Nothing to import yet.'; return; }

    const termSep = this._checked('import-term-sep') === 'auto'
      ? auto.sep
      : this._readSep('import-term-sep', 'import-term-custom', this.TERM_SEPS);
    const rowSep = this._readSep('import-row-sep', 'import-row-custom', this.ROW_SEPS);

    if (termSep === null || rowSep === null) {
      status.className = 'import-status warn';
      status.textContent = 'Enter a custom separator.';
      return;
    }
    if (termSep === rowSep) {
      status.className = 'import-status bad';
      status.textContent = 'The two separators must be different.';
      return;
    }

    const { cards, skipped } = this.parse(text, termSep, rowSep);
    this._cards = cards;

    if (cards.length === 0) {
      status.className = 'import-status bad';
      status.textContent = 'No cards found. Check the separators.' +
        (skipped ? ' (' + skipped + ' row' + (skipped === 1 ? '' : 's') + ' had no definition.)' : '');
      return;
    }

    status.className = 'import-status ' + (skipped ? 'warn' : 'ok');
    const seenPairs=new Set(); let repeated=0; for(const c of cards){const key=EditorAudit.pair(EditorAudit.exact(c.term),EditorAudit.exact(c.definition)); if(seenPairs.has(key))repeated++;seenPairs.add(key)}
    status.textContent = cards.length + (cards.length === 1 ? ' card' : ' cards') + ' found' +
      (skipped ? ' — ' + skipped + ' row' + (skipped === 1 ? '' : 's') + ' skipped (missing term or definition)' : '') + (repeated ? ' · '+repeated+' repeated identical '+(repeated===1?'pair':'pairs')+'; review after import' : '');

    const SHOW = 5;
    cards.slice(0, SHOW).forEach(c => {
      const r = document.createElement('div');
      r.className = 'import-preview-row';
      r.innerHTML = `<span class="import-preview-term">${_esc(c.term)}</span>` +
                    `<span class="import-preview-def">${_esc(c.definition)}</span>`;
      list.appendChild(r);
    });
    if (cards.length > SHOW) {
      const more = document.createElement('div');
      more.className = 'import-preview-more';
      more.textContent = '+ ' + (cards.length - SHOW) + ' more';
      list.appendChild(more);
    }

    btn.disabled = false;
    btn.textContent = 'Import ' + cards.length + (cards.length === 1 ? ' card' : ' cards');
  },

  loadFile(input) {
    const file = input.files && input.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      document.getElementById('import-text').value = String(reader.result || '').replace(/^\uFEFF/, '');
      this._fileBase = file.name.replace(/\.[^.]+$/, '');
      this.refresh();
    };
    reader.onerror = () => Toast.show('Could not read that file.', 'error');
    reader.readAsText(file);
  },

  apply() {
    if (!this._cards.length) return;
    const replace = this._checked('import-mode') === 'replace';
    const rowsEl  = document.getElementById('card-rows');

    if (replace) {
      rowsEl.innerHTML = '';
    } else {
      // Drop untouched blank rows so imported cards sit right under existing ones
      rowsEl.querySelectorAll('.card-row').forEach(row => {
        const t = row.querySelector('[data-field="term"]').value.trim();
        const d = row.querySelector('[data-field="def"]').value.trim();
        if (!t && !d) row.remove();
      });
    }

    this._cards.forEach(c => CreatePage.addRow({ term: c.term, definition: c.definition }));
    CreatePage.renumber();

    // Use the file name as the title if the set doesn't have one yet
    const titleEl = document.getElementById('new-set-title');
    if (!titleEl.value.trim() && this._fileBase) titleEl.value = this._fileBase.slice(0, 80);

    const n = this._cards.length;
    EditorAudit.scan(); Polish.saveDraft();
    Modal.close('modal-import');
    Toast.show('Imported ' + n + (n === 1 ? ' card' : ' cards') + '. Review them, then save the set.', 'success', 3200);
    rowsEl.lastElementChild?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  },
};

/* ============================================
   GLOBAL HELPERS
   ============================================ */

// XSS-safe text insertion helper
function _esc(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Keyboard shortcuts
document.addEventListener('keydown', e => {
  const openModals = document.querySelectorAll('.modal-overlay:not(.hidden)');
  if (openModals.length) {
    if (e.key === 'Escape') openModals.forEach(m => m.classList.add('hidden'));
    return; // don't trigger study shortcuts behind a modal
  }

  const tag = e.target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing || e.repeat) return;

  const page  = App.currentPage;
  const onBtn = tag === 'BUTTON' || !!e.target.closest?.('button,[role=button]');
  if(onBtn&&(e.key==='Enter'||e.key===' '))return;
  const click = (sel, i) => { const els = document.querySelectorAll(sel); if (els[i]&&!els[i].disabled) {e.preventDefault();els[i].click();} };
  const num   = { '1': 0, '2': 1, '3': 2, '4': 3 };

  if (page === 'flashcards' && FlashcardPage.isStudying()) {
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') FlashcardPage.next();
    if (e.key === 'ArrowLeft'  || e.key === 'ArrowUp')   FlashcardPage.prev();
    if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); FlashcardPage.flip(); }
    if (e.key === '1') FlashcardPage.mark(true);
    if (e.key === '2') FlashcardPage.mark(false);
  }

  if (page === 'learn' && e.key==='Enter'&&!onBtn&&LearnPage.state?.feedback&&LearnPage.state.phase==='question'){e.preventDefault();LearnPage.next();return;}
  if (page === 'learn' && num[e.key] !== undefined) click('#learn-options .quiz-option', num[e.key]);
  if (page === 'quiz'  && num[e.key] !== undefined) click('#quiz-options .quiz-option',  num[e.key]);
  if (page === 'speed' && num[e.key] !== undefined) click('#speed-options .quiz-option', num[e.key]);

  if (page === 'lesson') {
    if (e.key === 'Escape') { if (LessonPage.isLeaveOpen()) LessonPage.keepGoing(); else LessonPage.leave(); return; }
    if (LessonPage.isLeaveOpen()) return;
    if (num[e.key] !== undefined) LessonPage.keySelect(num[e.key] + 1);
    if (e.key === 'Enter' && !e.repeat && !e.target.closest('#ls-bar, .ls-speak')) LessonPage.primary();
  }

  if (page === 'write' && e.key === 'Enter' && !onBtn && !e.repeat) WritePage._enter();

  if (page === 'hangman') {
    if (/^[a-z]$/i.test(e.key)) HangmanPage.guess(e.key.toLowerCase());
    if (e.key === 'Enter' && !onBtn && !e.repeat) HangmanPage.next();
  }

  if (page === 'tf') {
    const k = e.key.toLowerCase();
    if (k === 't' || k === '1') TFPage.answer(true);
    if (k === 'f' || k === '2') TFPage.answer(false);
    if (e.key === 'Enter' && !onBtn && !e.repeat) TFPage.next();
  }
});

/* ============================================
   BOOT
   ============================================ */
document.addEventListener('DOMContentLoaded', () => App.init());
