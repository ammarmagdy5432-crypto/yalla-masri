// Shared helper: Egyptian Arabic Speech Synthesis for quick phrase preview
function speakArabic(text) {
  if (!('speechSynthesis' in window)) {
    alert('Speech synthesis is not supported in this browser.');
    return;
  }
  window.speechSynthesis.cancel();
  const utter = new SpeechSynthesisUtterance(text);
  const voices = window.speechSynthesis.getVoices();
  const egVoice =
    voices.find((v) => v.lang.toLowerCase().includes('ar-eg')) ||
    voices.find((v) => v.lang.toLowerCase().startsWith('ar'));
  if (egVoice) utter.voice = egVoice;
  utter.lang = 'ar-EG';
  utter.rate = 0.92;
  window.speechSynthesis.speak(utter);
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// ---------- HOME PAGE: Word of the Day ----------
(function initHome() {
  const wodEl = document.getElementById('wod-container');
  if (!wodEl || !window.YALLA_LESSONS) return;

  const list = window.YALLA_LESSONS;
  let index = new Date().getDate() % list.length;

  function renderWod() {
    const item = list[index];
    document.getElementById('wod-ar').textContent = item.ar;
    document.getElementById('wod-translit').textContent = item.translit;
    document.getElementById('wod-meaning').textContent = item.en;
    document.getElementById('wod-note').textContent = item.note;
  }

  renderWod();
  const speakBtn = document.getElementById('wod-speak');
  if (speakBtn) {
    speakBtn.addEventListener('click', () => speakArabic(list[index].ar));
  }
  const nextBtn = document.getElementById('wod-next');
  if (nextBtn) {
    nextBtn.addEventListener('click', () => {
      index = (index + 1) % list.length;
      renderWod();
    });
  }
})();

// ---------- LESSONS PAGE (Notion Pages + Static Phrases + Quiz) ----------
(function initLessons() {
  const grid = document.getElementById('lessons-grid');
  if (!grid || !window.YALLA_LESSONS) return;

  // 1. Load Notion-synced pages if available
  const notionSection = document.getElementById('notion-lessons-section');
  const notionList = document.getElementById('notion-pages-list');
  if (notionSection && notionList) {
    fetch('/api/notion', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data && data.configured && Array.isArray(data.pages)) return data;
        return fetch('/data/notion-pages.json').then((r) => (r.ok ? r.json() : { pages: [] }));
      })
      .then((data) => {
        const pages = data.pages || [];
        if (!pages.length) return;
        notionSection.style.display = 'block';
        notionList.innerHTML = '';

        pages.forEach((page) => {
          const card = document.createElement('article');
          card.className = 'card';
          let blocksHtml = '';
          for (const b of page.blocks || []) {
            if (b.type === 'heading_1' || b.type === 'heading_2' || b.type === 'heading_3') {
              blocksHtml += `<h4 style="margin:0.8rem 0 0.3rem;color:var(--terracotta);">${escapeHtml(b.text)}</h4>`;
            } else if (b.type === 'paragraph') {
              blocksHtml += `<p style="margin:0.35rem 0;">${escapeHtml(b.text)}</p>`;
            } else if (b.type === 'bulleted_list_item' || b.type === 'numbered_list_item') {
              blocksHtml += `<div style="margin:0.25rem 0 0.25rem 0.8rem;">• ${escapeHtml(b.text)}</div>`;
            } else if (b.type === 'quote' || b.type === 'callout') {
              blocksHtml += `<div class="phrase-note" style="margin:0.45rem 0;">${escapeHtml(b.text)}</div>`;
            } else if (b.type === 'audio' && b.url) {
              blocksHtml += `
                <div class="audio-wrap" style="margin:0.6rem 0;">
                  ${b.caption ? `<div style="font-size:0.85rem;font-weight:700;">${escapeHtml(b.caption)}</div>` : ''}
                  <audio controls preload="metadata" src="${escapeHtml(b.url)}"></audio>
                </div>`;
            }
          }
          card.innerHTML = `
            <span class="badge nile" style="margin-bottom:0.5rem;">Notion Lesson</span>
            <h3 style="font-size:1.3rem;margin-bottom:0.5rem;">${escapeHtml(page.title)}</h3>
            <div>${blocksHtml || '<p style="color:var(--ink-muted);">No content yet.</p>'}</div>
          `;
          notionList.appendChild(card);
        });
      })
      .catch(() => {});
  }

  // 2. Built-in Interactive Phrases
  const lessons = window.YALLA_LESSONS;
  const chipsContainer = document.getElementById('lesson-chips');
  const searchInput = document.getElementById('lesson-search');
  const categories = ['All', ...new Set(lessons.map((l) => l.category))];
  let activeCategory = 'All';
  let query = '';

  function renderChips() {
    chipsContainer.innerHTML = '';
    categories.forEach((cat) => {
      const btn = document.createElement('button');
      btn.className = `chip ${cat === activeCategory ? 'active' : ''}`;
      btn.textContent = cat;
      btn.addEventListener('click', () => {
        activeCategory = cat;
        renderChips();
        renderCards();
      });
      chipsContainer.appendChild(btn);
    });
  }

  function renderCards() {
    const filtered = lessons.filter((item) => {
      const matchCat = activeCategory === 'All' || item.category === activeCategory;
      const q = query.trim().toLowerCase();
      const matchQ =
        !q ||
        item.ar.includes(q) ||
        item.translit.toLowerCase().includes(q) ||
        item.en.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q);
      return matchCat && matchQ;
    });

    if (!filtered.length) {
      grid.innerHTML = '<div class="empty-state">No phrases match your search.</div>';
      return;
    }

    grid.innerHTML = '';
    filtered.forEach((item) => {
      const card = document.createElement('article');
      card.className = 'phrase-card';
      card.innerHTML = `
        <div class="phrase-top">
          <span class="badge nile">${escapeHtml(item.category)}</span>
          <span class="badge">${escapeHtml(item.level)}</span>
        </div>
        <div class="phrase-ar ar">${escapeHtml(item.ar)}</div>
        <div class="phrase-translit">${escapeHtml(item.translit)}</div>
        <div class="phrase-en">${escapeHtml(item.en)}</div>
        <div class="phrase-note">${escapeHtml(item.note)}</div>
        <div style="margin-top:0.35rem;">
          <button class="btn btn-outline btn-sm speak-btn">🔊 Listen (TTS)</button>
        </div>
      `;
      card.querySelector('.speak-btn').addEventListener('click', () => speakArabic(item.ar));
      grid.appendChild(card);
    });
  }

  if (searchInput) {
    searchInput.addEventListener('input', (e) => {
      query = e.target.value;
      renderCards();
    });
  }

  renderChips();
  renderCards();

  // 3. Interactive Quiz
  const quizPrompt = document.getElementById('quiz-prompt');
  const quizOptions = document.getElementById('quiz-options');
  const quizFeedback = document.getElementById('quiz-feedback');
  const quizNext = document.getElementById('quiz-next');

  function loadQuizQuestion() {
    if (!quizPrompt) return;
    quizFeedback.textContent = '';
    const shuffled = [...lessons].sort(() => Math.random() - 0.5);
    const target = shuffled[0];
    const choices = shuffled.slice(0, 4).sort(() => Math.random() - 0.5);

    quizPrompt.innerHTML = `<span class="ar" style="font-size:1.7rem;display:block;">${escapeHtml(target.ar)}</span>
      <span style="color:var(--terracotta);font-weight:700;">${escapeHtml(target.translit)}</span>`;

    quizOptions.innerHTML = '';
    choices.forEach((choice) => {
      const btn = document.createElement('button');
      btn.className = 'quiz-opt';
      btn.textContent = choice.en;
      btn.addEventListener('click', () => {
        const all = quizOptions.querySelectorAll('.quiz-opt');
        all.forEach((b) => (b.disabled = true));
        if (choice.en === target.en) {
          btn.classList.add('correct');
          quizFeedback.textContent = 'ممتاز! (Momtaaz!) — Spot on!';
        } else {
          btn.classList.add('wrong');
          quizFeedback.textContent = `Not quite — it means: "${target.en}"`;
        }
      });
      quizOptions.appendChild(btn);
    });
  }

  if (quizNext) {
    quizNext.addEventListener('click', loadQuizQuestion);
    loadQuizQuestion();
  }
})();

// ---------- RECORDINGS PAGE (Read-Only Public Library for Vercel) ----------
(function initRecordings() {
  const grid = document.getElementById('recordings-grid');
  if (!grid) return;

  const chipsEl = document.getElementById('rec-chips');
  const searchEl = document.getElementById('rec-search');
  const countEl = document.getElementById('rec-count');

  let allRecordings = [];
  let activeCategory = 'All';
  let searchQuery = '';

  async function fetchRecordings() {
    try {
      const res = await fetch('/api/recordings', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.recordings) && data.recordings.length > 0) {
          allRecordings = data.recordings;
          renderChips();
          renderGrid();
          return;
        }
      }
    } catch {}
    try {
      const res = await fetch('/data/recordings.json', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        allRecordings = data.recordings || [];
      }
    } catch {
      allRecordings = [];
    }
    renderChips();
    renderGrid();
  }

  function renderChips() {
    const cats = ['All', ...new Set(allRecordings.map((r) => r.category || 'General'))];
    chipsEl.innerHTML = '';
    cats.forEach((cat) => {
      const btn = document.createElement('button');
      btn.className = `chip ${cat === activeCategory ? 'active' : ''}`;
      btn.textContent = cat;
      btn.addEventListener('click', () => {
        activeCategory = cat;
        renderChips();
        renderGrid();
      });
      chipsEl.appendChild(btn);
    });
  }

  function renderGrid() {
    const q = searchQuery.trim().toLowerCase();
    const filtered = allRecordings.filter((r) => {
      const matchCat = activeCategory === 'All' || (r.category || 'General') === activeCategory;
      const matchQ =
        !q ||
        (r.title || '').toLowerCase().includes(q) ||
        (r.arabic || '').includes(q) ||
        (r.transliteration || '').toLowerCase().includes(q) ||
        (r.meaning || '').toLowerCase().includes(q) ||
        (r.category || '').toLowerCase().includes(q);
      return matchCat && matchQ;
    });

    if (countEl) {
      countEl.textContent = `${filtered.length} recording${filtered.length === 1 ? '' : 's'}`;
    }

    if (!filtered.length) {
      grid.innerHTML = `
        <div class="empty-state" style="grid-column:1/-1;">
          <h3 style="margin-bottom:0.5rem;">لسه مفيش ريكوردات منشورة — Recordings coming soon!</h3>
          <p style="color:var(--ink-muted);max-width:52ch;margin:0 auto;">
            New Egyptian Arabic voice clips are being prepared and will appear here soon.
          </p>
        </div>
      `;
      return;
    }

    grid.innerHTML = '';
    filtered.forEach((rec) => {
      const card = document.createElement('article');
      card.className = 'recording-card';
      const dateStr = rec.addedAt ? new Date(rec.addedAt).toLocaleDateString() : '';

      card.innerHTML = `
        <div class="recording-header">
          <div>
            <span class="badge nile">${escapeHtml(rec.category || 'General')}</span>
            ${rec.level ? `<span class="badge">${escapeHtml(rec.level)}</span>` : ''}
          </div>
          <span style="font-size:0.78rem;color:var(--ink-muted);">${escapeHtml(dateStr)}</span>
        </div>
        <h3 style="font-size:1.15rem;">${escapeHtml(rec.title)}</h3>
        ${rec.arabic ? `<div class="phrase-ar ar" style="font-size:1.4rem;">${escapeHtml(rec.arabic)}</div>` : ''}
        ${rec.transliteration ? `<div class="phrase-translit">${escapeHtml(rec.transliteration)}</div>` : ''}
        ${rec.meaning ? `<div class="phrase-en">${escapeHtml(rec.meaning)}</div>` : ''}
        ${rec.notes ? `<div class="phrase-note">${escapeHtml(rec.notes)}</div>` : ''}
        <div class="audio-wrap">
          <audio controls preload="metadata" src="${escapeHtml(rec.url)}"></audio>
          <div class="speed-controls">
            <span>Speed</span>
            <div class="speed-btns">
              <button type="button" class="speed-btn" data-rate="0.75">0.75x</button>
              <button type="button" class="speed-btn active" data-rate="1">1x</button>
              <button type="button" class="speed-btn" data-rate="1.25">1.25x</button>
            </div>
          </div>
        </div>
      `;

      const audioEl = card.querySelector('audio');
      card.querySelectorAll('.speed-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          audioEl.playbackRate = parseFloat(btn.dataset.rate);
          card.querySelectorAll('.speed-btn').forEach((b) => b.classList.remove('active'));
          btn.classList.add('active');
        });
      });

      grid.appendChild(card);
    });
  }

  if (searchEl) {
    searchEl.addEventListener('input', (e) => {
      searchQuery = e.target.value;
      renderGrid();
    });
  }

  fetchRecordings();
})();
