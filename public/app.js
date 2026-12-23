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

function renderLessonFileCards(container, lessons) {
  container.innerHTML = '';
  lessons.forEach((lesson) => {
    const items = lesson.items || [];
    const wordCount = items.filter((i) => i.type === 'entry').length;
    const audioCount = items.filter((i) => i.audioUrl).length;
    const card = document.createElement('a');
    card.href = `/lesson.html?id=${encodeURIComponent(lesson.slug)}`;
    card.className = 'card';
    card.style.display = 'flex';
    card.style.flexDirection = 'column';
    card.style.justifyContent = 'space-between';
    card.style.gap = '0.75rem';
    card.innerHTML = `
      <div>
        <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;margin-bottom:0.5rem;">
          <span class="badge nile">📄 Lesson File</span>
          <span class="badge">${wordCount} item${wordCount === 1 ? '' : 's'} · 🎙️ ${audioCount}</span>
        </div>
        <h3 style="font-size:1.3rem;">${escapeHtml(lesson.title)}</h3>
      </div>
      <div style="color:var(--terracotta);font-weight:700;font-size:0.92rem;">Open Lesson &amp; Recordings →</div>
    `;
    container.appendChild(card);
  });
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
  if (speakBtn) speakBtn.addEventListener('click', () => speakArabic(list[index].ar));
  const nextBtn = document.getElementById('wod-next');
  if (nextBtn) {
    nextBtn.addEventListener('click', () => {
      index = (index + 1) % list.length;
      renderWod();
    });
  }
})();

// ---------- LESSONS PAGE ----------
(function initLessons() {
  const grid = document.getElementById('lessons-grid');
  if (!grid || !window.YALLA_LESSONS) return;

  // 1. Load Published Lesson File Links targeting "lessons" or "both"
  const notionSection = document.getElementById('notion-lessons-section');
  const notionList = document.getElementById('notion-pages-list');
  if (notionSection && notionList) {
    fetch('/data/published-lessons.json', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : { lessons: [] }))
      .then((data) => {
        const matched = (data.lessons || []).filter(
          (l) => l.targetPage === 'lessons' || l.targetPage === 'both'
        );
        if (!matched.length) return;
        notionSection.style.display = 'block';
        renderLessonFileCards(notionList, matched);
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

// ---------- RECORDINGS PAGE (Lesson Files targeting "recordings" or "both") ----------
(function initRecordings() {
  const grid = document.getElementById('recordings-grid');
  if (!grid) return;

  const searchEl = document.getElementById('rec-search');
  const countEl = document.getElementById('rec-count');
  let allFiles = [];

  fetch('/data/published-lessons.json', { cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : { lessons: [] }))
    .then((data) => {
      allFiles = (data.lessons || []).filter(
        (l) => l.targetPage === 'recordings' || l.targetPage === 'both'
      );
      render();
    })
    .catch(() => {
      allFiles = [];
      render();
    });

  function render() {
    const q = (searchEl ? searchEl.value : '').trim().toLowerCase();
    const filtered = allFiles.filter(
      (l) => !q || (l.title || '').toLowerCase().includes(q)
    );
    if (countEl) {
      countEl.textContent = `${filtered.length} lesson file${filtered.length === 1 ? '' : 's'}`;
    }
    if (!filtered.length) {
      grid.innerHTML = `
        <div class="empty-state" style="grid-column:1/-1;">
          <h3 style="margin-bottom:0.5rem;">لسه مفيش ملفات دروس هنا — Lesson files coming soon!</h3>
          <p style="color:var(--ink-muted);max-width:52ch;margin:0 auto;">
            New Egyptian Arabic lesson files with voice recordings will appear here as clickable links.
          </p>
        </div>
      `;
      return;
    }
    renderLessonFileCards(grid, filtered);
  }

  if (searchEl) searchEl.addEventListener('input', render);
})();

// ---------- LESSON DETAIL PAGE (/lesson.html?id=...) ----------
(function initLessonDetail() {
  const container = document.getElementById('lesson-items-container');
  if (!container) return;

  const titleEl = document.getElementById('lesson-title');
  const metaEl = document.getElementById('lesson-meta');
  const params = new URLSearchParams(window.location.search);
  const id = params.get('id');

  fetch('/data/published-lessons.json', { cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : { lessons: [] }))
    .then((data) => {
      const lesson = (data.lessons || []).find((l) => l.slug === id || l.id === id);
      if (!lesson) {
        titleEl.textContent = 'Lesson not found';
        container.innerHTML = '<div class="empty-state">This lesson file could not be found.</div>';
        return;
      }

      document.title = `${lesson.title} | Yalla Masri`;
      titleEl.textContent = lesson.title;
      const items = lesson.items || [];
      const audioCount = items.filter((i) => i.audioUrl).length;
      metaEl.textContent = `${items.length} organized item${items.length === 1 ? '' : 's'} · ${audioCount} recorded note${audioCount === 1 ? '' : 's'}`;

      if (!items.length) {
        container.innerHTML = '<div class="empty-state">No entries in this lesson yet.</div>';
        return;
      }

      container.innerHTML = '';
      items.forEach((item) => {
        if (item.type === 'heading') {
          const h = document.createElement('h2');
          h.style.marginTop = '1rem';
          h.style.color = 'var(--terracotta)';
          h.textContent = item.text || item.en;
          container.appendChild(h);
          return;
        }
        if (item.type === 'note') {
          const n = document.createElement('div');
          n.className = 'phrase-note';
          n.textContent = item.text || item.en;
          container.appendChild(n);
          return;
        }

        const card = document.createElement('article');
        card.className = 'phrase-card';
        card.innerHTML = `
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:0.75rem;align-items:center;">
            <div class="phrase-en" style="font-weight:700;color:var(--ink);font-size:1.05rem;">${escapeHtml(item.en)}</div>
            <div class="phrase-ar ar" style="font-size:1.5rem;">${escapeHtml(item.ar)}</div>
            <div class="phrase-translit">${escapeHtml(item.translit)}</div>
          </div>
          ${(item.imageUrl || item.audioUrl) ? `
            <div style="display:flex;flex-direction:column;gap:0.75rem;margin-top:0.65rem;">
              ${item.imageUrl ? `
                <div>
                  <img src="${escapeHtml(item.imageUrl)}" alt="${escapeHtml(item.en || item.ar || 'Lesson image')}" style="max-width:100%;max-height:280px;border-radius:14px;border:1px solid var(--border);object-fit:cover;display:block;" />
                </div>
              ` : ''}
              ${item.audioUrl ? `
                <div class="audio-wrap">
                  <audio controls preload="metadata" src="${escapeHtml(item.audioUrl)}"></audio>
                  <div class="speed-controls">
                    <span>Recorded Note</span>
                    <div class="speed-btns">
                      <button type="button" class="speed-btn" data-rate="0.75">0.75x</button>
                      <button type="button" class="speed-btn active" data-rate="1">1x</button>
                      <button type="button" class="speed-btn" data-rate="1.25">1.25x</button>
                    </div>
                  </div>
                </div>
              ` : ''}
            </div>
          ` : ''}
        `;

        if (item.audioUrl) {
          const audioEl = card.querySelector('audio');
          card.querySelectorAll('.speed-btn').forEach((btn) => {
            btn.addEventListener('click', () => {
              audioEl.playbackRate = parseFloat(btn.dataset.rate);
              card.querySelectorAll('.speed-btn').forEach((b) => b.classList.remove('active'));
              btn.classList.add('active');
            });
          });
        }

        container.appendChild(card);
      });
    })
    .catch(() => {
      titleEl.textContent = 'Error loading lesson';
    });
})();
