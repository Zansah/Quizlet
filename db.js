/* ============================================
   QUIZLY — DATABASE LAYER (db.js)
   All persistence via localStorage.
   Schema versioning + migration support.
   ============================================ */

const DB = (() => {

  const SCHEMA_VERSION = 2;
  const KEYS = {
    VERSION:  'quizly_schema_version',
    SETS:     'quizly_sets',
    PROGRESS: 'quizly_progress',
    SESSIONS: 'quizly_sessions',
    META:     'quizly_meta',
    SCORES:   'quizly_scores',
  };

  /* ---- Internal helpers ---- */

  const pending = new Map();
  function storageWarning() {
    const el=typeof document!=='undefined'&&document.getElementById('storage-warning');
    if(el) el.classList.toggle('hidden',pending.size===0);
  }
  function read(key) {
    try {
      const raw = pending.has(key) ? pending.get(key) : localStorage.getItem(key);
      return raw != null ? JSON.parse(raw) : null;
    } catch (e) {
      console.warn('[DB] read error', key, e);
      return null;
    }
  }
  function write(key, value) {
    const raw=JSON.stringify(value);
    try {
      localStorage.setItem(key,raw);
      if(pending.delete(key)) storageWarning();
      return true;
    } catch (e) {
      // Keep the latest answer history usable in this tab even when storage is full,
      // unavailable, or temporarily blocked. Export backup includes these writes.
      pending.set(key,raw); storageWarning();
      return false;
    }
  }
  function remove(key) {
    try {localStorage.removeItem(key);pending.delete(key);storageWarning();return true}
    catch {pending.set(key,null);storageWarning();return false}
  }
  function exportData() {
    let data={};
    try {for(const key of Object.keys(localStorage))if(key.startsWith('quizly_'))data[key]=localStorage.getItem(key)}catch{}
    for(const [key,raw] of pending)if(raw===null)delete data[key];else data[key]=raw;
    return data;
  }
  const isRecord=x=>!!x&&typeof x==='object'&&!Array.isArray(x);
  const safeCount=x=>Number.isFinite(Number(x))?Math.max(0,Number(x)):0;

  function uuid() {
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
      const r = (Math.random() * 16) | 0;
      return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
    });
  }

  function now() {
    return new Date().toISOString();
  }

  function todayStr() {
    return new Date().toISOString().slice(0, 10);
  }

  /* ---- Schema init & migration ---- */

  function init() {
    const version = read(KEYS.VERSION);
    if (!version) {
      // Fresh install
      write(KEYS.VERSION, SCHEMA_VERSION);
      write(KEYS.SETS, {});
      write(KEYS.PROGRESS, {});
      write(KEYS.SESSIONS, []);
      write(KEYS.META, {
        createdAt: now(),
        streak: 0,
        bestStreak: 0,
        lastStudyDate: null,
        totalCardsStudied: 0,
      });
      _seedDemoData();
      return;
    }
    if (version < SCHEMA_VERSION) {
      _migrate(version);
    }
  }

  function _migrate(fromVersion) {
    // v1 -> v2: add description field to sets
    if (fromVersion < 2) {
      const sets = read(KEYS.SETS) || {};
      Object.values(sets).forEach(s => {
        if (s.description === undefined) s.description = '';
      });
      write(KEYS.SETS, sets);
    }
    write(KEYS.VERSION, SCHEMA_VERSION);
  }

  function _seedDemoData() {
    const demoSets = [
      {
        title: 'Biology — Cell Structure',
        subject: 'Biology',
        description: 'Core organelles and their functions.',
        cards: [
          { term: 'Mitochondria',         definition: 'Organelle that generates ATP through cellular respiration. Known as the powerhouse of the cell.' },
          { term: 'Nucleus',              definition: 'Control center of the cell; contains DNA and directs cellular activities.' },
          { term: 'Ribosome',             definition: 'Site of protein synthesis; reads mRNA and assembles amino acid chains.' },
          { term: 'Cell Membrane',        definition: 'Semi-permeable lipid bilayer that surrounds the cell and regulates what enters and exits.' },
          { term: 'Chloroplast',          definition: 'Organelle in plant cells where photosynthesis occurs; contains chlorophyll.' },
          { term: 'Endoplasmic Reticulum',definition: 'Network of membranes involved in protein (rough ER) and lipid (smooth ER) synthesis.' },
          { term: 'Golgi Apparatus',      definition: 'Packages and exports proteins and lipids produced by the ER; the cell\'s post office.' },
          { term: 'Lysosome',             definition: 'Contains digestive enzymes to break down waste materials and cellular debris.' },
        ]
      },
      {
        title: 'U.S. History — WWII',
        subject: 'History',
        description: 'Key events and terms from the World War II era.',
        cards: [
          { term: 'Pearl Harbor',      definition: 'December 7, 1941 surprise attack by Japan on the U.S. naval base; brought the U.S. into WWII.' },
          { term: 'D-Day',             definition: 'June 6, 1944 Allied invasion of Normandy, France; the largest seaborne invasion in history.' },
          { term: 'Manhattan Project', definition: 'Secret U.S.-led program to develop the first nuclear weapons during WWII.' },
          { term: 'Lend-Lease Act',    definition: '1941 law allowing the U.S. to supply Allied nations with war materials before entering the war.' },
          { term: 'VE Day',            definition: 'May 8, 1945 — Victory in Europe Day, marking the end of WWII in the European theater.' },
          { term: 'VJ Day',            definition: 'September 2, 1945 — Victory over Japan, marking the formal end of WWII.' },
        ]
      },
    ];
    demoSets.forEach(s => Sets.create(s.title, s.subject, s.description, s.cards));
  }

  /* ---- SETS CRUD ---- */

  const Sets = {
    all() {
      return read(KEYS.SETS) || {};
    },

    list() {
      const sets = this.all();
      return Object.values(sets).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    },

    get(id) {
      return (read(KEYS.SETS) || {})[id] || null;
    },

    create(title, subject, description, cards) {
      const sets = this.all();
      const id = uuid();
      const ts = now();
      const setObj = {
        id,
        title:       title.trim(),
        subject:     subject || 'General',
        description: (description || '').trim(),
        cards:       cards.map((c, i) => ({
          id:         uuid(),
          order:      i,
          term:       c.term.trim(),
          definition: c.definition.trim(),
          createdAt:  ts,
        })),
        createdAt: ts,
        updatedAt: ts,
      };
      sets[id] = setObj;
      write(KEYS.SETS, sets);
      return setObj;
    },

    update(id, title, subject, description, cards) {
      const sets = this.all();
      if (!sets[id]) return null;
      const ts = now();
      sets[id].title       = title.trim();
      sets[id].subject     = subject || 'General';
      sets[id].description = (description || '').trim();
      sets[id].updatedAt   = ts;
      // Merge existing card IDs where possible, assign new ones otherwise
      const oldCards = sets[id].cards;
      sets[id].cards = cards.map((c, i) => {
        const existing = oldCards.find(old => old.id === c.id);
        return {
          id:         existing ? existing.id : uuid(),
          order:      i,
          term:       c.term.trim(),
          definition: c.definition.trim(),
          createdAt:  existing ? existing.createdAt : ts,
        };
      });
      write(KEYS.SETS, sets);
      return sets[id];
    },

    delete(id) {
      const sets = this.all();
      if (!sets[id]) return false;
      delete sets[id];
      write(KEYS.SETS, sets);
      // Clean up progress for this set
      const progress = read(KEYS.PROGRESS) || {};
      delete progress[id];
      write(KEYS.PROGRESS, progress);
      const scores = read(KEYS.SCORES) || {};
      delete scores[id];
      write(KEYS.SCORES, scores);
      return true;
    },

    count() {
      return Object.keys(this.all()).length;
    },

    totalCards() {
      return Object.values(this.all()).reduce((acc, s) => acc + s.cards.length, 0);
    },
  };

  /* ---- PROGRESS ---- */
  // Progress schema per set:
  // { setId: { cardId: { correct, incorrect, lastSeen, mastered }, sessionAccuracy: [] } }

  const Progress = {
    forSet(setId) {
      const all = read(KEYS.PROGRESS);
      const raw=isRecord(all)&&isRecord(all[setId])?all[setId]:{};
      return {...raw,cards:isRecord(raw.cards)?raw.cards:{},sessionAccuracy:Array.isArray(raw.sessionAccuracy)?raw.sessionAccuracy:[]};
    },

    _save(setId, data) {
      const stored=read(KEYS.PROGRESS);
      const all=isRecord(stored)?stored:{};
      all[setId]=data;
      return write(KEYS.PROGRESS, all);
    },

    recordCard(setId, cardId, correct, options={}) {
      if (!setId || !cardId) return false;
      const p=this.forSet(setId);
      const previous=isRecord(p.cards[cardId])?p.cards[cardId]:{};
      const c={...previous,correct:safeCount(previous.correct),incorrect:safeCount(previous.incorrect)};
      if (correct) c.correct++; else c.incorrect++;
      c.lastSeen=now();
      const total=c.correct+c.incorrect;
      c.mastered=c.correct>=3&&c.correct/total>=0.8;
      // Update review scheduling in the same write as the answer, not by rereading
      // a potentially failed storage write. Invalid legacy interval values are safe.
      if (!correct || options.schedule!==false) {
        const interval=Math.min(30,safeCount(previous.interval));
        c.interval=correct?Math.min(30,interval?interval*2:1):0;
        c.nextReview=new Date(Date.now()+c.interval*86400000).toISOString();
      }
      p.cards[cardId]=c;
      const saved=this._save(setId,p);
      Meta.incrementCardsStudied();
      return saved;
    },

    recordSession(setId, correct, total) {
      if(!setId)return false;
      const p=this.forSet(setId);
      p.sessionAccuracy.push({date:todayStr(),correct,total,pct:total>0?Math.round(correct/total*100):0});
      if(p.sessionAccuracy.length>20)p.sessionAccuracy=p.sessionAccuracy.slice(-20);
      return this._save(setId,p);
    },

    masteryForSet(setId) {
      const set = Sets.get(setId);
      if (!set || set.cards.length === 0) return 0;
      const p = this.forSet(setId);
      if (!p.cards) return 0;
      const mastered = set.cards.filter(c => p.cards[c.id]?.mastered).length;
      return Math.round((mastered / set.cards.length) * 100);
    },

    accuracyForSet(setId) {
      const p = this.forSet(setId);
      if (!p.sessionAccuracy || p.sessionAccuracy.length === 0) return null;
      const last = p.sessionAccuracy.slice(-5);
      const avg = last.reduce((a, s) => a + s.pct, 0) / last.length;
      return Math.round(avg);
    },

    globalAccuracy() {
      const all = read(KEYS.PROGRESS) || {};
      let total = 0, count = 0;
      Object.values(isRecord(all)?all:{}).forEach(p => {
        if (p&&Array.isArray(p.sessionAccuracy)&&p.sessionAccuracy.length) {
          p.sessionAccuracy.slice(-5).forEach(s => { total += s.pct; count++; });
        }
      });
      return count > 0 ? Math.round(total / count) : null;
    },
  };

  /* ---- SESSIONS ---- */

  const Sessions = {
    all() {
      const data=read(KEYS.SESSIONS);return Array.isArray(data)?data:[];
    },

    log(setId, mode, correct, total, durationMs) {
      const sessions = this.all();
      sessions.push({
        id:         uuid(),
        setId,
        mode,
        correct,
        total,
        durationMs,
        date:       todayStr(),
        timestamp:  now(),
      });
      // Keep last 200 sessions
      if (sessions.length > 200) sessions.splice(0, sessions.length - 200);
      write(KEYS.SESSIONS, sessions);
    },

    count() {
      return this.all().length;
    },

    forSet(setId) {
      return this.all().filter(s => s.setId === setId);
    },
  };

  /* ---- META (streak, global stats) ---- */

  const Meta = {
    get() {
      const data=read(KEYS.META);return {streak:0,bestStreak:0,lastStudyDate:null,totalCardsStudied:0,...(isRecord(data)?data:{})};
    },

    _save(m) { write(KEYS.META, m); },

    incrementCardsStudied() {
      const m = this.get();
      m.totalCardsStudied = safeCount(m.totalCardsStudied) + 1;
      this._save(m);
    },

    addXp(n) {
      const m = this.get();
      m.totalXp = safeCount(m.totalXp) + n;
      this._save(m);
      return m.totalXp;
    },

    recordStudyDay() {
      const m = this.get();
      const today = todayStr();
      if (m.lastStudyDate === today) return; // already counted today
      const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
      if (m.lastStudyDate === yesterday) {
        m.streak = safeCount(m.streak) + 1;
      } else if (m.lastStudyDate !== today) {
        m.streak = 1;
      }
      m.bestStreak = Math.max(m.streak, safeCount(m.bestStreak));
      m.lastStudyDate = today;
      this._save(m);
    },
  };

  /* ---- SCORES (high scores for timed games) ---- */

  const Scores = {
    get(setId, mode) {
      const all = read(KEYS.SCORES) || {};
      return (all[setId] && all[setId][mode]) || 0;
    },

    // Saves the score if it beats the old best. Returns { best, isNew }.
    submit(setId, mode, score) {
      const all = read(KEYS.SCORES) || {};
      if (!all[setId]) all[setId] = {};
      const prev = all[setId][mode] || 0;
      const isNew = score > prev;
      if (isNew) {
        all[setId][mode] = score;
        write(KEYS.SCORES, all);
      }
      return { best: Math.max(prev, score), isNew };
    },
  };

  /* ---- Public API ---- */
  return { init, Sets, Progress, Sessions, Meta, Scores, _uuid: uuid, getValue:read, setValue:write, removeValue:remove, exportData };

})();
