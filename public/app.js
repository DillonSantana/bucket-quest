(() => {
  'use strict';

  const TOKEN_KEY = 'bucketquest.token';
  const TIPS_KEY = 'bucketquest.dismissedTips';
  const CATEGORY_LABELS = {
    travel: '✈️ Travel', food: '🍜 Food', outdoors: '🏔️ Outdoors',
    culture: '🎭 Culture', event: '🎟️ Event', other: '✨ Other',
  };
  const THEME_LABELS = { travel: 'Trips', events: 'Events', mixed: 'Mixed' };

  // Escort's tips. Each one is short, says what to do next, and can be dismissed.
  const TIPS = {
    'auth-login': 'Hi, I’m Escort. I’ll point out the next step as you go.',
    'auth-register': 'Friends find you by username, so pick one they will recognise.',
    'lists-start': 'No lists yet. Make one, then send the invite code to your group.',
    'lists-past': 'Lists you mark as past stay here, so the memories are not lost.',
    'list-first-idea': 'Add the first idea. Everyone in the group can vote and comment on it.',
    'list-invite': 'Send the invite code to friends. Free lists hold up to 5 people.',
    'list-ai': 'Stuck? Tap Get ideas for suggestions that fit this group.',
    'travel-add': 'Pick a list above, then tap Add to list on any flight or hotel.',
    'events-start': 'Add an event you already know about, or ask for ideas and add the ones you like.',
    'trips-codes': 'Use airport codes, like JFK for New York or LIS for Lisbon. Results are sample data until a flight provider is connected.',
    'profile-friends': 'Friends see the lists you share with them. Add someone by username.',
  };

  const state = {
    token: readToken(),
    user: null,
    ai: null,
    filter: 'all',
    openItems: new Set(),
    aiOpen: false,
    aiResults: [],
    aiRequest: '',
    eventIdeas: [],
    pickedListId: null,
  };

  const app = document.getElementById('app');
  const session = document.getElementById('session');

  // ---------- small utilities ----------

  function readToken() {
    try { return localStorage.getItem(TOKEN_KEY); } catch { return null; }
  }
  function writeToken(value) {
    state.token = value;
    try {
      if (value) localStorage.setItem(TOKEN_KEY, value);
      else localStorage.removeItem(TOKEN_KEY);
    } catch { /* private mode: session still works until reload */ }
  }

  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));

  let toastTimer;
  function toast(message, isError = false) {
    const el = document.getElementById('toast');
    el.textContent = message;
    el.className = `toast show${isError ? ' error' : ''}`;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.className = 'toast'; }, 3200);
  }

  function go(hash) {
    if (location.hash === hash) route();
    else location.hash = hash;
  }

  async function api(method, url, body) {
    const headers = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (state.token) headers.Authorization = `Bearer ${state.token}`;
    const res = await fetch(url, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && state.token && !url.startsWith('/api/auth/')) {
      signedOut();
      throw new Error('Your session has ended. Sign in again to carry on.');
    }
    if (!res.ok) throw new Error(data.error || `Something went wrong (${res.status}). Try again.`);
    return data;
  }

  // ---------- Escort and tips ----------

  const ESCORT_SVG = `
    <svg class="escort-avatar" viewBox="0 0 64 64" aria-hidden="true" focusable="false">
      <path d="M32 3C20.4 3 11 12.5 11 24.2 11 40 32 61 32 61s21-21 21-36.8C53 12.5 43.6 3 32 3z" fill="#e8a628"/>
      <circle cx="32" cy="24" r="12.5" fill="#fbfbf8"/>
      <circle cx="27.6" cy="23" r="2.2" fill="#14213d"/>
      <circle cx="36.4" cy="23" r="2.2" fill="#14213d"/>
      <path d="M27 28.6c3 3 7 3 10 0" stroke="#14213d" stroke-width="2.1" fill="none" stroke-linecap="round"/>
    </svg>`;

  function readDismissed() {
    try { return JSON.parse(localStorage.getItem(TIPS_KEY) || '[]'); } catch { return []; }
  }
  function dismissTip(id) {
    try {
      const list = readDismissed();
      if (!list.includes(id)) list.push(id);
      localStorage.setItem(TIPS_KEY, JSON.stringify(list));
    } catch { /* storage unavailable: the tip simply returns next visit */ }
  }
  function resetTips() {
    try { localStorage.removeItem(TIPS_KEY); } catch { /* nothing to reset */ }
  }
  const tipVisible = (id) => !readDismissed().includes(id);

  // Screens announce their tip by calling escort(id). Escort itself is the floating avatar below.
  function escort(id) {
    state.escortTip = id || null;
    return '';
  }

  // ---------- Escort: a floating avatar that bounces around the screen ----------

  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const pet = document.createElement('div');
  pet.id = 'escort';
  pet.className = 'escort-pet';
  pet.innerHTML = `
    <button class="escort-face" type="button" aria-label="Escort: show the tip for this screen" aria-expanded="false">${ESCORT_SVG}</button>
    <div class="escort-bubble" role="note" hidden>
      <span class="escort-name">Escort</span>
      <p></p>
      <button class="escort-dismiss" type="button" data-escort-dismiss>Got it</button>
    </div>`;
  document.body.appendChild(pet);
  const petFace = pet.querySelector('.escort-face');
  const petBubble = pet.querySelector('.escort-bubble');
  const petText = petBubble.querySelector('p');
  const pos = { x: 0, y: 0, vx: 70, vy: 52 };
  let petPaused = false;
  let petTipOpenedFor = null;
  let petOpenedUntil = 0;
  let petBubbleOpen = false;

  function placePetStart() {
    pos.x = Math.max(12, innerWidth - 110);
    pos.y = Math.max(80, innerHeight - 170);
  }
  placePetStart();

  function setBubble(open) {
    petBubbleOpen = open;
    petBubble.hidden = !open;
    petFace.setAttribute('aria-expanded', String(open));
    petPaused = open || petHover;
  }
  let petHover = false;

  // Refresh Escort's text for the current screen. A new tip opens the bubble once, briefly.
  function syncEscort() {
    const id = state.escortTip;
    const hasTip = Boolean(id && TIPS[id] && tipVisible(id));
    if (hasTip) {
      petText.textContent = TIPS[id];
      if (petTipOpenedFor !== id) {
        petTipOpenedFor = id;
        setBubble(true);
        petOpenedUntil = performance.now() + 9000;
      }
    } else {
      petText.textContent = id ? 'Got it. I will be back when there is something new to point out.'
        : 'Nothing to add on this screen. Click me any time for help.';
      if (!petBubbleOpen) petTipOpenedFor = null;
    }
    pet.querySelector('.escort-dismiss').hidden = !hasTip;
  }

  petFace.addEventListener('click', () => {
    const id = state.escortTip;
    if (id) petTipOpenedFor = id;
    setBubble(!petBubbleOpen);
    petOpenedUntil = petBubbleOpen ? performance.now() + 12000 : 0;
    if (!petBubbleOpen) petOpenedUntil = 0;
    syncEscort();
  });
  petBubble.addEventListener('click', (e) => {
    if (!e.target.closest('[data-escort-dismiss]')) return;
    dismissTip(state.escortTip);
    setBubble(false);
    syncEscort();
    route();
  });
  // Hover pauses Escort. The wrapper ignores pointers, so listen on the avatar and the bubble.
  let hoverCount = 0;
  const hoverOn = () => { hoverCount += 1; petHover = true; petPaused = true; };
  const hoverOff = () => { hoverCount = Math.max(0, hoverCount - 1); petHover = hoverCount > 0; petPaused = petBubbleOpen || petHover; };
  petFace.addEventListener('pointerenter', hoverOn);
  petFace.addEventListener('pointerleave', hoverOff);
  petBubble.addEventListener('pointerenter', hoverOn);
  petBubble.addEventListener('pointerleave', hoverOff);

  let petSquash = 0;
  function bounce(axis) {
    petSquash = performance.now();
    if (axis === 'x') pos.vx = -pos.vx; else pos.vy = -pos.vy;
    pet.classList.remove('squash');
    void pet.offsetWidth;
    pet.classList.add('squash');
  }

  let petLast = performance.now();
  function petStep(now) {
    const dt = Math.min(0.05, (now - petLast) / 1000);
    petLast = now;
    if (petBubbleOpen && petOpenedUntil && now > petOpenedUntil) setBubble(false);

    const w = pet.offsetWidth || 64;
    const h = pet.offsetHeight || 64;
    const minY = 64;
    const maxX = innerWidth - w - 8;
    const maxY = innerHeight - h - 8;
    if (!petPaused && !reduceMotion) {
      pos.x += pos.vx * dt;
      pos.y += pos.vy * dt;
      if (pos.x < 8) { pos.x = 8; bounce('x'); }
      if (pos.x > maxX) { pos.x = Math.max(8, maxX); bounce('x'); }
      if (pos.y < minY) { pos.y = minY; bounce('y'); }
      if (pos.y > maxY) { pos.y = Math.max(minY, maxY); bounce('y'); }
    }
    // A small hop on top of the travel, so it reads as bouncing rather than sliding.
    const hop = reduceMotion || petPaused ? 0 : Math.abs(Math.sin(now / 260)) * -8;
    pet.style.transform = `translate(${pos.x.toFixed(1)}px, ${(pos.y + hop).toFixed(1)}px)`;
    pet.classList.toggle('flip', pos.x > innerWidth / 2);
    pet.classList.toggle('hidden', !state.token && !state.user && !state.escortTip);
    requestAnimationFrame(petStep);
  }
  requestAnimationFrame(petStep);
  window.addEventListener('resize', () => {
    pos.x = Math.min(pos.x, innerWidth - 72);
    pos.y = Math.min(pos.y, innerHeight - 72);
  });

  // ---------- flight loader: shown while the model is thinking ----------

  const LOADER_LINES = ['Checking the map', 'Asking the local model', 'Packing a few good ideas', 'Almost landed'];
  let loaderTimer = null;

  function flightLoader(text = LOADER_LINES[0], compact = false) {
    return `
      <div class="flight-loader${compact ? ' compact' : ''}" role="status" aria-live="polite">
        <div class="sky" aria-hidden="true">
          <span class="cloud c1"></span><span class="cloud c2"></span><span class="cloud c3"></span>
          <div class="flight-path">
            <div class="plane-wrap">
              <span class="trail"></span>
              <svg class="plane" viewBox="0 0 64 40" focusable="false">
                <path d="M2 20 L25 16 L23 4 L30 3 L38 16 L57 14 Q63 14 63 20 Q63 26 57 26 L38 24 L30 37 L23 36 L25 24 L2 20 Z" fill="currentColor"/>
              </svg>
            </div>
          </div>
        </div>
        <p class="loader-line"><span>${esc(text)}</span><span class="dots" aria-hidden="true"></span></p>
      </div>`;
  }

  // Puts the loader in a target box and cycles its status line until the result arrives.
  function showLoader(targetId, compact = false) {
    stopLoader();
    const box = document.getElementById(targetId);
    if (!box) return;
    box.innerHTML = flightLoader(LOADER_LINES[0], compact);
    if (compact) return;
    let i = 0;
    loaderTimer = setInterval(() => {
      i = (i + 1) % LOADER_LINES.length;
      const line = box.querySelector('.loader-line span');
      if (line) line.textContent = LOADER_LINES[i];
    }, 2400);
  }

  function stopLoader() {
    if (loaderTimer) clearInterval(loaderTimer);
    loaderTimer = null;
  }

  function clearLoaders() {
    stopLoader();
    document.querySelectorAll('.flight-loader').forEach((el) => el.remove());
  }

  // ---------- layout helpers ----------

  function pageHead(title, lede, actions = '') {
    return `
      <header class="page-head">
        <div>
          <h1>${esc(title)}</h1>
          ${lede ? `<p class="lede">${esc(lede)}</p>` : ''}
        </div>
        ${actions ? `<div class="page-actions">${actions}</div>` : ''}
      </header>`;
  }

  function panel(title, hint, body, { tone = '', id = '' } = {}) {
    return `
      <section class="panel ${tone}" ${id ? `id="${id}"` : ''}>
        <div class="panel-head">
          <h2>${esc(title)}</h2>
          ${hint ? `<p class="hint">${esc(hint)}</p>` : ''}
        </div>
        <div class="panel-body">${body}</div>
      </section>`;
  }

  // ---------- session + header ----------

  function renderSession() {
    if (!state.user) { session.innerHTML = ''; return; }
    session.innerHTML = `
      <span class="hello">Hi, ${esc(state.user.displayName)}</span>
      <button class="btn small on-dark" type="button" data-act="sign-out">Sign out</button>`;
  }

  function signedOut() {
    writeToken(null);
    state.user = null;
    renderSession();
    go('#/login');
  }

  async function signOut() {
    try { await api('POST', '/api/auth/logout', {}); } catch { /* already gone */ }
    setSignedOut(true);
    signedOut();
  }

  // ---------- auth screen ----------

  function renderAuth(mode = 'login') {
    const isLogin = mode === 'login';
    app.innerHTML = `
      ${escort(isLogin ? 'auth-login' : 'auth-register')}
      <section class="panel auth">
        <div class="panel-body">
          <h1>${isLogin ? 'Welcome back' : 'Create your account'}</h1>
          <p class="lede">Plan trips and events with friends, one shared list at a time.</p>
          <form id="auth-form" class="stack" data-mode="${mode}">
            ${isLogin ? '' : `
              <label>Display name
                <input name="displayName" maxlength="40" placeholder="For example, Sam">
              </label>`}
            <label>Username
              <input name="username" required minlength="3" maxlength="30"
                     pattern="[A-Za-z0-9_]+" autocomplete="username"
                     placeholder="Letters, numbers or _">
            </label>
            <label>Password
              <input name="password" type="password" required minlength="8"
                     autocomplete="${isLogin ? 'current-password' : 'new-password'}"
                     placeholder="At least 8 characters">
            </label>
            <button class="btn primary block" type="submit">${isLogin ? 'Sign in' : 'Create account'}</button>
          </form>
          <p class="center muted">
            ${isLogin
              ? 'New here? <a href="#" data-switch="register">Create an account</a>'
              : 'Already have an account? <a href="#" data-switch="login">Sign in</a>'}
          </p>
        </div>
      </section>`;
  }

  // ---------- lists ----------

  function listCard(list) {
    const pct = list.itemCount ? Math.round((list.doneCount / list.itemCount) * 100) : 0;
    return `
      <a class="list-card ${list.archived ? 'is-past' : 'is-current'}" href="#/lists/${list.id}">
        <div class="list-card-top">
          <span class="chip">${esc(THEME_LABELS[list.theme] || 'Mixed')}</span>
          ${list.isOwner ? '<span class="muted small">You own it</span>' : ''}
        </div>
        <h3>${esc(list.name)}</h3>
        <p class="muted">${esc(list.description || 'No description yet')}</p>
        <div class="progress" role="img" aria-label="${pct}% done"><span style="width:${pct}%"></span></div>
        <div class="stats">
          <span>${list.doneCount} of ${list.itemCount} done</span>
          <span>${list.memberCount} ${list.memberCount === 1 ? 'person' : 'people'}</span>
        </div>
      </a>`;
  }

  async function renderLists() {
    app.innerHTML = '<div class="loading">Loading your lists…</div>';
    const lists = await api('GET', '/api/lists');
    const current = lists.filter((l) => !l.archived);
    const past = lists.filter((l) => l.archived);

    const emptyBlock = `
      <div class="empty">
        <p><b>Nothing planned yet.</b></p>
        <p>Start a list, then share the invite code with your group.</p>
      </div>`;
    const lists_ = lists.length
      ? [
        current.length
          ? panel('Current', `${current.length} in progress`, `<div class="grid">${current.map(listCard).join('')}</div>`)
          : '',
        past.length
          ? panel('Past', 'Archived trips and events', `<div class="compact">${past.map((l) => `
              <a class="compact-row" href="#/lists/${l.id}">
                <span>${esc(l.name)}</span>
                <span class="muted small">${l.doneCount} of ${l.itemCount} done</span>
              </a>`).join('')}</div>`)
          : '',
      ].join('')
      : emptyBlock;

    const tip = !lists.length ? 'lists-start' : past.length ? 'lists-past' : '';

    app.innerHTML = `
      ${pageHead('Your lists', 'Trips and events your group is planning.',
        '<button class="btn primary" type="button" data-act="toggle-new-list">New list</button>')}
      ${escort(tip)}

      <div id="new-list-form-wrap" class="hidden">
        ${panel('Start a new list', 'Give it a name. You can add ideas and invite friends next.', `
          <form id="new-list-form" class="form-grid">
            <label class="wide">List name
              <input name="name" required maxlength="80" placeholder="For example, Summer 2027 in Europe">
            </label>
            <label>Type
              <select name="theme">
                <option value="travel">Trips</option>
                <option value="events">Events</option>
                <option value="mixed" selected>Mixed</option>
              </select>
            </label>
            <label class="wide">Description (optional)
              <input name="description" maxlength="500" placeholder="What is this list for?">
            </label>
            <div class="wide row">
              <button class="btn primary" type="submit">Create list</button>
            </div>
          </form>`)}
      </div>

      ${panel('Join with an invite code', 'Ask a friend for their list code.', `
        <form id="join-form" class="row">
          <div class="grow">
            <label>Invite code
              <input name="code" maxlength="12" placeholder="For example, 7F3A9C21" autocomplete="off">
            </label>
          </div>
          <button class="btn" type="submit">Join list</button>
        </form>`)}

      ${lists_}
    `;
  }

  // ---------- list detail ----------

  function aiPill(ai) {
    if (!ai || !ai.online) {
      return '<span class="ai-pill" title="Start Ollama with: ollama serve">AI assistant offline</span>';
    }
    if (!ai.modelReady) {
      return `<span class="ai-pill warn" title="Run: ollama pull ${esc(ai.model)}">Model not installed</span>`;
    }
    return `<span class="ai-pill ok">AI assistant ready · ${esc(ai.model)}</span>`;
  }

  function itemCard(item, list, me) {
    const canDelete = item.createdBy === me.id || list.isOwner;
    const commentsOpen = state.openItems.has(item.id);
    return `
      <li class="item ${item.done ? 'done' : ''}" data-id="${item.id}" data-done="${item.done ? 1 : 0}">
        <button class="check" type="button" data-act="toggle-done"
                aria-label="${item.done ? 'Mark as not done' : 'Mark as done'}">${item.done ? '✓' : ''}</button>
        <div class="item-body">
          <div class="item-title">${esc(item.title)}</div>
          <div class="meta">
            <span class="chip">${esc(CATEGORY_LABELS[item.category] || item.category)}</span>
            ${item.location ? `<span>📍 ${esc(item.location)}</span>` : ''}
            ${item.targetDate ? `<span>📅 ${esc(item.targetDate)}</span>` : ''}
            <span>added by ${esc(item.createdByName)}</span>
          </div>
          ${item.notes ? `<p class="notes">${esc(item.notes)}</p>` : ''}
          <div class="item-actions">
            <button class="btn small ${item.votedByMe ? 'active' : ''}" type="button" data-act="vote"
                    aria-pressed="${item.votedByMe}">👍 ${item.votes}</button>
            <button class="btn small ghost" type="button" data-act="toggle-comments">
              💬 ${item.comments.length}</button>
            <button class="btn small ghost" type="button" data-act="tips">✨ Tips</button>
            ${canDelete ? '<button class="btn small ghost danger" type="button" data-act="delete-item">Delete</button>' : ''}
          </div>
          <div class="tips-slot"></div>
          ${commentsOpen ? commentsPanel(item) : ''}
        </div>
      </li>`;
  }

  function commentsPanel(item) {
    return `
      <div class="comments">
        ${item.comments.length
          ? item.comments.map((c) => `<p class="comment"><b>${esc(c.author)}:</b> ${esc(c.body)}</p>`).join('')
          : '<p class="muted small">No comments yet. Say why you want to go.</p>'}
        <form class="comment-form" data-form="comment" data-id="${item.id}">
          <input name="body" maxlength="500" placeholder="Add a comment" required aria-label="Comment">
          <button class="btn small" type="submit">Post</button>
        </form>
      </div>`;
  }

  function aiPanelHtml(list) {
    if (!state.aiOpen) return '';
    const results = state.aiResults.length
      ? `<div class="suggestions">
           ${state.aiResults.map((s, i) => `
             <div class="suggestion">
               <span class="chip accent">${esc(CATEGORY_LABELS[s.category] || s.category)}</span>
               <b>${esc(s.title)}</b>
               <span class="muted small">${esc(s.location)}</span>
               <p>${esc(s.why)}</p>
               <button class="btn small" type="button" data-act="add-suggestion" data-index="${i}">Add to list</button>
             </div>`).join('')}
         </div>`
      : '';
    return panel('Idea helper',
      'Suggestions come from the AI assistant. Check prices and opening times before you book.',
      `<form id="ai-form" class="row">
         <div class="grow">
           <label>What are you after? (optional)
             <input name="request" maxlength="300" value="${esc(state.aiRequest)}"
                    placeholder="For example, cheap weekend trips within 3 hours of home">
           </label>
         </div>
         <button class="btn primary" type="submit">Generate ideas</button>
       </form>
       <div id="ai-results">${results}</div>`, { tone: 'panel-ai' });
  }

  async function renderList(id) {
    app.innerHTML = '<div class="loading">Loading list…</div>';
    const [list, ai, photos] = await Promise.all([
      api('GET', `/api/lists/${id}`),
      api('GET', '/api/ai/status').catch(() => ({ online: false })),
      api('GET', `/api/lists/${id}/photos`).catch(() => []),
    ]);
    state.ai = ai;

    const total = list.items.length;
    const doneCount = list.items.filter((i) => i.done).length;
    const pct = total ? Math.round((doneCount / total) * 100) : 0;
    const shown = list.items.filter((i) => (
      state.filter === 'all' ? true : state.filter === 'done' ? i.done : !i.done
    ));
    const filterBtn = (key, label) => `
      <button class="btn small ${state.filter === key ? 'active' : ''}" type="button"
              data-act="filter" data-filter="${key}">${label}</button>`;

    let tip = '';
    if (!total) tip = 'list-first-idea';
    else if (list.members.length === 1) tip = 'list-invite';
    else if (total < 3) tip = 'list-ai';

    app.innerHTML = `
      <a href="#/lists" class="back">← All lists</a>
      ${pageHead(list.name, list.description || 'No description yet.')}
      ${escort(tip)}

      ${panel('Overview', '', `
        <div class="list-head">
          <div class="stack-tight">
            <span class="chip">${esc(THEME_LABELS[list.theme] || 'Mixed')}</span>
            <div class="members" aria-label="Members">
              ${list.members.map((m) => `<span class="member">${esc(m.displayName)}${m.isOwner ? ' · owner' : ''}</span>`).join('')}
            </div>
          </div>
          <div class="invite-box">
            <div class="muted small">Invite code</div>
            <div class="row">
              <span class="invite">${esc(list.inviteCode)}</span>
              <button class="btn small" type="button" data-act="copy-code">Copy</button>
            </div>
          </div>
        </div>
        <div class="progress-block">
          ${total && total <= 24
            ? `<div class="route-track" role="img" aria-label="${doneCount} of ${total} ideas done">${list.items.map((i) => `<b class="${i.done ? 'on' : ''}"></b>`).join('')}</div>`
            : `<div class="progress" role="img" aria-label="${pct}% done"><span style="width:${pct}%"></span></div>`}
          <div class="row between small">
            <span class="muted">${doneCount} of ${total} done</span>
            ${aiPill(ai)}
          </div>
        </div>`, { tone: 'panel-overview' })}

      <div class="action-bar">
        <div class="row">
          <button class="btn primary" type="button" data-act="toggle-item-form">Add an idea</button>
          <button class="btn accent" type="button" data-act="toggle-ai">Get ideas</button>
        </div>
        <div class="row">
          <button class="btn small ghost" type="button" data-act="toggle-archive">${list.archived ? 'Move to current' : 'Mark as past'}</button>
          ${list.isOwner ? '<button class="btn small ghost danger" type="button" data-act="delete-list">Delete list</button>' : ''}
        </div>
      </div>

      ${aiPanelHtml(list)}

      <div id="item-form-wrap" class="hidden">
        ${panel('Add an idea', 'Only the title is required.', `
          <form id="item-form" class="form-grid">
            <label class="wide">What do you want to do?
              <input name="title" required maxlength="120" placeholder="For example, see the northern lights">
            </label>
            <label>Where
              <input name="location" maxlength="120" placeholder="City, venue or region">
            </label>
            <label>Category
              <select name="category">
                ${Object.entries(CATEGORY_LABELS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}
              </select>
            </label>
            <label>Target date (optional)
              <input name="targetDate" type="date">
            </label>
            <label class="wide">Notes
              <textarea name="notes" maxlength="1000" placeholder="Budget, must-sees, who is in"></textarea>
            </label>
            <div class="wide row">
              <button class="btn primary" type="submit">Add to list</button>
            </div>
          </form>`)}
      </div>

      ${panel('Invite a friend', 'Free lists hold up to 5 people. Larger groups need a paid membership.', `
        <form id="invite-form" class="row">
          <div class="grow">
            <label>Friend's username
              <input name="username" required maxlength="30" placeholder="For example, sam_travels">
            </label>
          </div>
          <button class="btn" type="submit">Add to list</button>
        </form>`, { tone: 'panel-invite' })}

      ${panel(`Photo album (${photos.length})`, 'Shared with everyone on this list', `
        <div class="row between">
          <span class="muted small">JPEG, PNG or WebP, up to 6 MB</span>
          <label class="btn small file-btn">Add photo
            <input id="photo-input" type="file" accept="image/jpeg,image/png,image/webp" hidden>
          </label>
        </div>
        ${photos.length
          ? `<div class="photo-grid">${photos.map((p) => `
               <figure class="photo" data-id="${p.id}">
                 <img alt="${esc(p.caption || 'Album photo')}" data-photo-id="${p.id}" loading="lazy">
                 <figcaption>${esc(p.caption || '')}<span class="muted"> · ${esc(p.uploadedByName)}</span></figcaption>
                 ${p.uploadedBy === state.user.id || list.isOwner ? '<button class="btn small ghost danger" type="button" data-act="remove-photo">Remove</button>' : ''}
               </figure>`).join('')}</div>`
          : '<div class="empty"><p>No photos yet. Add a memory from this trip.</p></div>'}`)}

      ${panel(`Ideas (${shown.length})`, '', `
        <div class="filters">
          ${filterBtn('all', 'All')}${filterBtn('todo', 'To do')}${filterBtn('done', 'Done')}
        </div>
        ${shown.length
          ? `<ul class="items">${shown.map((i) => itemCard(i, list, state.user)).join('')}</ul>`
          : `<div class="empty"><p>Nothing here yet. Add an idea, or tap <b>Get ideas</b> for suggestions.</p></div>`}`, { id: 'ideas' })}`;
  }

  // ---------- tab bar ----------

  const tabbar = document.getElementById('tabbar');
  function setActiveTab(name) {
    tabbar.classList.toggle('hidden', !state.token);
    tabbar.querySelectorAll('a').forEach((a) => {
      const on = a.dataset.tab === name;
      a.classList.toggle('active', on);
      if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
  }

  // ---------- trips (research) ----------

  const money = (amount, currency) => (
    amount === null || amount === undefined || Number.isNaN(Number(amount))
      ? '—'
      : new Intl.NumberFormat(undefined, { style: 'currency', currency: currency || 'USD', maximumFractionDigits: 0 })
        .format(Number(amount))
  );

  function sourceBadges(sources) {
    return sources.map((s) => {
      if (s.status === 'error') return `<span class="src error">${esc(s.provider)} unavailable</span>`;
      const label = s.mode === 'sample' ? 'Sample data' : 'Live';
      return `<span class="src ${s.mode === 'sample' ? 'sample' : 'live'}">${esc(label)} · ${esc(s.kind)}${s.cached ? ' · cached' : ''}</span>`;
    }).join('');
  }

  // Shared list picker: travel and events both add to whichever list is chosen.
  function listPicker(lists, id) {
    if (!lists.length) {
      return `<div class="empty"><p>Create a list first, then add items to it here.</p>
              <p><a href="#/lists">Go to your lists</a></p></div>`;
    }
    const chosen = lists.some((l) => String(l.id) === String(state.pickedListId))
      ? String(state.pickedListId) : String(lists[0].id);
    return `
      <label>Add to which list?
        <select id="${id}" name="listId">
          ${lists.map((l) => `<option value="${l.id}" ${String(l.id) === chosen ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}
        </select>
      </label>`;
  }

  function travelResults(r, hasLists) {
    const addBtn = (kind, i) => (hasLists
      ? `<button class="btn small" type="button" data-act="add-travel" data-kind="${kind}" data-index="${i}">Add to list</button>`
      : '');
    const flights = r.flights.length
      ? r.flights.map((f, i) => `
          <div class="result-row">
            <div><b>${esc(f.airline)}</b>
              <div class="sub">${esc(f.route)} · ${f.stops ? `${f.stops} stop${f.stops > 1 ? 's' : ''}` : 'Nonstop'}${f.departs ? ` · ${esc(String(f.departs).replace('T', ' '))}` : ''}</div>
            </div>
            <div class="row-actions"><span class="price">${esc(money(f.price, f.currency))}</span>${addBtn('flight', i)}</div>
          </div>`).join('')
      : '<div class="result-row sub">No flights came back for these dates.</div>';
    const hotels = r.hotels.length
      ? r.hotels.map((h, i) => `
          <div class="result-row">
            <div><b>${esc(h.name)}</b>
              <div class="sub">${h.rating ? `★ ${esc(h.rating)} · ` : ''}${h.nights ? `${h.nights} night${h.nights > 1 ? 's' : ''}` : 'Stay'}</div>
            </div>
            <div class="row-actions"><span class="price">${esc(money(h.totalPrice ?? h.pricePerNight, h.currency))}</span>${addBtn('hotel', i)}</div>
          </div>`).join('')
      : '<div class="result-row sub">No hotels came back for this city.</div>';
    const analysis = r.aiError
      ? `<div class="ios-row"><span class="muted">${esc(r.aiError)}</span></div>`
      : `<div class="ios-row block">
           <p>${esc(r.analysis.summary)}</p>
           ${r.analysis.highlights.length ? `<ul class="highlights">${r.analysis.highlights.map((h) => `<li>${esc(h)}</li>`).join('')}</ul>` : ''}
         </div>`;
    return `
      <div class="row source-row">${sourceBadges(r.sources)}</div>
      ${panel('AI summary', 'Written from the results below. It does not search the web.', `<div class="ios-group">${analysis}</div>`)}
      ${panel('Flights', 'Tap Add to list to keep one.', `<div class="ios-group boarding">${flights}</div>`)}
      ${panel('Hotels', '', `<div class="ios-group">${hotels}</div>`)}`;
  }

  async function renderTravel() {
    const [lists, form] = await Promise.all([api('GET', '/api/lists'), Promise.resolve(state.tripForm || {})]);
    const hasLists = lists.length > 0;
    app.innerHTML = `
      ${pageHead('Travel', 'Compare flights and stays, then add the ones you like to a list.')}
      ${escort(state.trip ? 'travel-add' : 'trips-codes')}
      ${panel('Search a trip', 'Dates and codes are all you need.', `
        <form id="trip-form">
          <div class="form-grid">
            <label>From (airport code)
              <input name="origin" required maxlength="3" placeholder="JFK" value="${esc(form.origin || '')}" class="upper">
            </label>
            <label>To (airport or city code)
              <input name="destination" required maxlength="3" placeholder="LIS" value="${esc(form.destination || '')}" class="upper">
            </label>
            <label>Depart
              <input name="departDate" type="date" required value="${esc(form.departDate || '')}">
            </label>
            <label>Return (optional)
              <input name="returnDate" type="date" value="${esc(form.returnDate || '')}">
            </label>
            <label>Travellers
              <input name="guests" type="number" min="1" max="9" value="${esc(form.guests || 1)}">
            </label>
          </div>
          <div class="row top-gap">
            <button class="btn primary block" type="submit">Search trip</button>
          </div>
        </form>`)}
      ${panel('Your list', 'Choose where results go when you tap Add to list.', `<div id="travel-picker">${listPicker(lists, 'target-list')}</div>`, { id: 'travel-picker-panel' })}
      <div id="trip-results">${state.trip ? travelResults(state.trip, hasLists) : ''}</div>`;
  }

  async function renderEvents() {
    const lists = await api('GET', '/api/lists');
    const hasLists = lists.length > 0;
    const ideas = state.eventIdeas.length
      ? `<div class="suggestions">${state.eventIdeas.map((s, i) => `
          <div class="suggestion poster">
            <span class="poster-band" aria-hidden="true"></span>
            <span class="chip accent">Event</span>
            <b>${esc(s.title)}</b>
            <span class="muted small">${esc(s.location)}</span>
            <p>${esc(s.why)}</p>
            ${hasLists ? `<button class="btn small" type="button" data-act="add-event-idea" data-index="${i}">Add to list</button>` : ''}
          </div>`).join('')}</div>`
      : '';
    app.innerHTML = `
      ${pageHead('Events', 'Concerts, festivals, matches and shows. Add them to a list your group shares.')}
      ${escort('events-start')}
      ${hasLists ? '' : panel('Create a list first', '', `<p class="muted">Events go into a list, so start one first.</p><p><a href="#/lists">Go to your lists</a></p>`)}
      ${panel('Add an event', 'Something you already know about.', hasLists ? `
        <form id="event-form" class="form-grid">
          <label class="wide">Event name
            <input name="title" required maxlength="120" placeholder="For example, Glastonbury 2027">
          </label>
          <label>Where
            <input name="location" maxlength="120" placeholder="City or venue">
          </label>
          <label>Date (optional)
            <input name="targetDate" type="date">
          </label>
          <label class="wide">Notes
            <textarea name="notes" maxlength="1000" placeholder="Tickets, who is going, what to book"></textarea>
          </label>
          ${listPicker(lists, 'event-list')}
          <div class="wide row">
            <button class="btn primary" type="submit">Add event</button>
          </div>
        </form>` : '<p class="muted">Nothing to add to yet.</p>')}
      ${panel('Get event ideas', 'The AI assistant suggests events that fit the list. Check dates and prices before you buy.', hasLists ? `
        <form id="event-ai-form" class="form-grid">
          <label class="wide">What kind of events? (optional)
            <input name="request" maxlength="300" placeholder="For example, live music or outdoor festivals this summer">
          </label>
          ${listPicker(lists, 'event-ai-list')}
          <div class="wide row">
            <button class="btn accent" type="submit">Get event ideas</button>
          </div>
        </form>
        <div id="event-ideas">${ideas}</div>` : '<p class="muted">Create a list to get ideas.</p>')}`;
  }

  async function renderProfile() {
    const [providers, ai, social] = await Promise.all([
      api('GET', '/api/travel/providers').catch(() => []),
      api('GET', '/api/ai/status').catch(() => ({ online: false })),
      api('GET', '/api/friends').catch(() => ({ friends: [], incoming: [], outgoing: [] })),
    ]);
    const personLink = (p) => `<a class="ios-row link-row" href="#/people/${p.id}"><span>${esc(p.displayName)}</span><span class="muted">@${esc(p.username)} ›</span></a>`;
    const aiText = !ai.online ? 'Offline' : ai.modelReady ? `Ready · ${ai.model}` : `Model "${ai.model}" not installed`;
    const hasTips = Object.keys(TIPS).some((k) => !tipVisible(k));
    app.innerHTML = `
      ${pageHead('Profile', 'Your account, friends and settings.')}
      ${escort('profile-friends')}

      ${panel('Account', '', `
        <div class="ios-group">
          <div class="ios-row"><span>Name</span><span class="muted">${esc(state.user.displayName)}</span></div>
          <div class="ios-row"><span>Username</span><span class="muted">@${esc(state.user.username)}</span></div>
        </div>`)}

      ${panel('Friends', 'Friends can see the lists you share with them.', `
        <div class="ios-group">
          <form id="add-friend-form" class="ios-row form-row">
            <input name="username" required maxlength="30" placeholder="Friend's username" aria-label="Friend's username">
            <button class="btn small" type="submit">Send request</button>
          </form>
          ${social.incoming.map((p) => `<div class="ios-row"><span>${esc(p.displayName)} wants to connect</span><button class="btn small primary" type="button" data-act="accept-friend" data-id="${p.id}">Accept</button></div>`).join('')}
          ${social.outgoing.map((p) => `<div class="ios-row"><span>${esc(p.displayName)}</span><span class="muted">Request sent</span></div>`).join('')}
          ${social.friends.length
            ? social.friends.map(personLink).join('')
            : '<div class="ios-row"><span class="muted">No friends yet. Send a request by username.</span></div>'}
        </div>`)}

      ${panel('AI assistant', 'Runs on your own machine, so there is no token cost.', `
        <div class="ios-group"><div class="ios-row"><span>Ollama</span><span class="muted">${esc(aiText)}</span></div></div>`)}

      ${panel('Travel data', '', `
        <div class="ios-group">
          ${providers.length
            ? providers.map((p) => `<div class="ios-row"><span>${esc(p.name)}</span><span class="muted">${p.mode === 'sample' ? 'Sample data' : 'Live'} · ${esc(p.kinds.join(', '))}</span></div>`).join('')
            : '<div class="ios-row"><span class="muted">No providers connected</span></div>'}
        </div>`)}

      ${panel('Help', '', `
        <div class="ios-group">
          <div class="ios-row">
            <span>${hasTips ? 'Some tips are hidden.' : 'All tips are showing.'}</span>
            <button class="btn small" type="button" data-act="reset-tips">Show tips again</button>
          </div>
        </div>`)}

      ${panel('Session', '', `
        <div class="ios-group"><div class="ios-row ios-row-action"><button class="ios-action" type="button" data-act="sign-out">Sign out</button></div></div>`)}`;
  }

  // ---------- people (friend profiles) ----------

  async function renderPerson(id) {
    const p = await api('GET', `/api/users/${id}`);
    const lists_ = (rows) => rows.length
      ? rows.map((l) => `<a class="ios-row link-row" href="#/lists/${l.id}"><span>${esc(l.name)}</span><span class="chip">${esc(THEME_LABELS[l.theme] || 'Mixed')}</span></a>`).join('')
      : '<div class="ios-row"><span class="muted">None shared with you yet</span></div>';
    app.innerHTML = `
      <a href="#/profile" class="back">← Profile</a>
      ${pageHead(p.displayName, `@${p.username}`)}
      ${p.isFriend
        ? `${panel('Current bucket lists', '', `<div class="ios-group">${lists_(p.current)}</div>`)}
           ${panel('Past bucket lists', '', `<div class="ios-group">${lists_(p.past)}</div>`)}`
        : panel('Not friends yet', 'Send a friend request to see the lists you share.', '<p class="muted">Nothing is shown until you are friends.</p>')}`;
  }

  // Photos need the bearer token, so fetch them and show blob URLs.
  async function loadPhotoImages(root) {
    const imgs = root.querySelectorAll('img[data-photo-id]');
    await Promise.all([...imgs].map(async (img) => {
      try {
        const res = await fetch(`/api/photos/${img.dataset.photoId}/file`, {
          headers: { Authorization: `Bearer ${state.token}` },
        });
        if (!res.ok) throw new Error(String(res.status));
        img.src = URL.createObjectURL(await res.blob());
      } catch {
        img.alt = 'Photo unavailable';
      }
    }));
  }

  // ---------- router ----------

  const SIGNED_OUT_KEY = 'bucketquest.signedOut';
  function wasSignedOut() {
    try { return sessionStorage.getItem(SIGNED_OUT_KEY) === '1'; } catch { return false; }
  }
  function setSignedOut(value) {
    try {
      if (value) sessionStorage.setItem(SIGNED_OUT_KEY, '1');
      else sessionStorage.removeItem(SIGNED_OUT_KEY);
    } catch { /* storage unavailable: fine */ }
  }

  async function routeScreen() {
    renderSession();
    // Demo auto sign-in: skipped after an explicit sign-out until the tab is closed.
    if (!state.token && !wasSignedOut()) {
      try {
        const demo = await api('POST', '/api/auth/auto', {});
        writeToken(demo.token);
        state.user = demo.user;
        renderSession();
      } catch { /* auto sign-in disabled: show the login screen */ }
    }
    if (!state.token) return renderAuth('login');
    if (!state.user) {
      try {
        state.user = await api('GET', '/api/me');
        renderSession();
      } catch {
        return signedOut();
      }
    }
    const hash = location.hash.replace(/^#/, '') || '/lists';
    const detail = hash.match(/^\/lists\/(\d+)$/);
    const person = hash.match(/^\/people\/(\d+)$/);
    const tab = (hash.startsWith('/travel') || hash.startsWith('/trips')) ? 'travel'
      : hash.startsWith('/events') ? 'events'
      : (hash.startsWith('/profile') || person) ? 'profile' : 'lists';
    setActiveTab(tab);
    if (person) {
      try { return await renderPerson(Number(person[1])); } catch (err) {
        app.innerHTML = `<div class="panel"><div class="panel-body"><p>${esc(err.message)}</p></div></div>`;
        return;
      }
    }
    try {
      if (detail) {
        if (state.lastListId !== detail[1]) { state.filter = 'all'; state.aiResults = []; state.aiOpen = false; }
        state.lastListId = detail[1];
        await renderList(Number(detail[1]));
        return loadPhotoImages(app);
      }
      if (tab === 'travel') return await renderTravel();
      if (tab === 'events') return await renderEvents();
      if (tab === 'profile') return await renderProfile();
      return await renderLists();
    } catch (err) {
      app.innerHTML = `<div class="panel"><div class="panel-body"><p>${esc(err.message)}</p><p><a href="#/lists">Back to your lists</a></p></div></div>`;
    }
  }

  async function route() {
    clearLoaders();
    state.escortTip = null;
    await routeScreen();
    syncEscort();
  }

  // ---------- events ----------

  app.addEventListener('click', async (e) => {
    const switchLink = e.target.closest('[data-switch]');
    if (switchLink) {
      e.preventDefault();
      return renderAuth(switchLink.dataset.switch);
    }
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    const itemEl = btn.closest('[data-id]');
    const itemId = itemEl ? Number(itemEl.dataset.id) : null;
    const listId = state.lastListId;
    try {
      switch (act) {
        case 'dismiss-tip':
          dismissTip(btn.dataset.tip);
          return route();
        case 'reset-tips':
          resetTips();
          toast('Tips are back');
          return route();
        case 'toggle-new-list':
          document.getElementById('new-list-form-wrap').classList.toggle('hidden');
          return;
        case 'toggle-item-form':
          document.getElementById('item-form-wrap').classList.toggle('hidden');
          return;
        case 'toggle-done':
          await api('PATCH', `/api/items/${itemId}`, { done: itemEl.dataset.done !== '1' });
          return route();
        case 'vote':
          await api('POST', `/api/items/${itemId}/vote`);
          return route();
        case 'toggle-comments':
          if (state.openItems.has(itemId)) state.openItems.delete(itemId);
          else state.openItems.add(itemId);
          return route();
        case 'tips': {
          const slot = itemEl.querySelector('.tips-slot');
          slot.innerHTML = flightLoader('Reading the notes', true);
          btn.disabled = true;
          try {
            const tips = await api('POST', `/api/items/${itemId}/ai/tips`);
            slot.innerHTML = `
              <div class="tips">
                <b>${esc(tips.summary || 'Tips')}</b>
                ${tips.tips.length ? `<ul>${tips.tips.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}
                ${tips.bestTime ? `<p><b>Best time:</b> ${esc(tips.bestTime)}</p>` : ''}
                ${tips.budgetHint ? `<p><b>Budget:</b> ${esc(tips.budgetHint)}</p>` : ''}
                <p class="disclaimer">AI-generated. Check before you book.</p>
              </div>`;
          } catch (err) {
            slot.innerHTML = `<p class="muted small">${esc(err.message)}</p>`;
          } finally {
            btn.disabled = false;
          }
          return;
        }
        case 'delete-item':
          if (!confirm('Delete this idea for everyone in the list?')) return;
          await api('DELETE', `/api/items/${itemId}`);
          toast('Idea deleted');
          return route();
        case 'delete-list':
          if (!confirm('Delete this list and all its ideas? This cannot be undone.')) return;
          await api('DELETE', `/api/lists/${listId}`);
          toast('List deleted');
          return go('#/lists');
        case 'copy-code': {
          const code = app.querySelector('.invite')?.textContent || '';
          try {
            await navigator.clipboard.writeText(code);
            toast('Invite code copied');
          } catch {
            toast(`Your code is ${code}`);
          }
          return;
        }
        case 'filter':
          state.filter = btn.dataset.filter;
          return route();
        case 'toggle-ai':
          state.aiOpen = !state.aiOpen;
          return route();
        case 'add-suggestion': {
          const s = state.aiResults[Number(btn.dataset.index)];
          if (!s) return;
          await api('POST', `/api/lists/${listId}/items`, {
            title: s.title, location: s.location, category: s.category, notes: s.why,
          });
          state.aiResults.splice(Number(btn.dataset.index), 1);
          toast('Added to your list');
          return route();
        }
        case 'add-travel': {
          const r = btn.dataset.kind === 'flight'
            ? state.trip.flights[Number(btn.dataset.index)]
            : state.trip.hotels[Number(btn.dataset.index)];
          const listId = document.getElementById('target-list')?.value;
          if (!r || !listId) return toast('Choose a list first', true);
          const q = state.trip.query;
          const isFlight = btn.dataset.kind === 'flight';
          const note = isFlight
            ? `${money(r.price, r.currency)}${r.stops ? `, ${r.stops} stop${r.stops > 1 ? 's' : ''}` : ', nonstop'}`
            : `${money(r.totalPrice ?? r.pricePerNight, r.currency)} total`;
          await api('POST', `/api/lists/${listId}/items`, {
            title: isFlight ? `${r.airline} flight, ${r.route}` : r.name,
            location: q.destination,
            category: 'travel',
            targetDate: q.departDate,
            notes: `${note}${r.mode === 'sample' ? ' (sample price)' : ''}`,
          });
          state.pickedListId = listId;
          toast('Added to your list');
          return;
        }
        case 'add-event-idea': {
          const s = state.eventIdeas[Number(btn.dataset.index)];
          const listId = document.getElementById('event-ai-list')?.value;
          if (!s || !listId) return toast('Choose a list first', true);
          await api('POST', `/api/lists/${listId}/items`, {
            title: s.title, location: s.location, category: 'event', notes: s.why,
          });
          state.pickedListId = listId;
          state.eventIdeas.splice(Number(btn.dataset.index), 1);
          toast('Added to your list');
          return route();
        }
        case 'sign-out':
          return signOut();
        case 'accept-friend':
          await api('POST', `/api/friends/${btn.dataset.id}/accept`, {});
          toast('Friend added');
          return route();
        case 'toggle-archive': {
          const list = await api('GET', `/api/lists/${listId}`);
          await api('PATCH', `/api/lists/${listId}`, { archived: !list.archived });
          toast(list.archived ? 'Moved to current' : 'Moved to past');
          return route();
        }
        case 'remove-photo': {
          const photoId = btn.closest('[data-id]').dataset.id;
          if (!confirm('Remove this photo from the album?')) return;
          await api('DELETE', `/api/photos/${photoId}`);
          toast('Photo removed');
          return route();
        }
        default:
          return;
      }
    } catch (err) {
      toast(err.message, true);
    }
  });

  app.addEventListener('submit', async (e) => {
    const form = e.target;
    e.preventDefault();
    const data = Object.fromEntries(new FormData(form).entries());
    const listId = state.lastListId;
    const submit = form.querySelector('[type="submit"]');
    if (submit) submit.disabled = true;
    try {
      if (form.id === 'auth-form') {
        const mode = form.dataset.mode;
        const payload = mode === 'login'
          ? { username: data.username, password: data.password }
          : { username: data.username, password: data.password, displayName: data.displayName };
        const result = await api('POST', `/api/auth/${mode}`, payload);
        writeToken(result.token);
        state.user = result.user;
        setSignedOut(false);
        toast(mode === 'login' ? `Welcome back, ${result.user.displayName}` : 'Account created');
        return go('#/lists');
      }
      if (form.id === 'new-list-form') {
        const result = await api('POST', '/api/lists', data);
        toast('List created. Share the invite code with friends.');
        return go(`#/lists/${result.id}`);
      }
      if (form.id === 'join-form') {
        const result = await api('POST', '/api/lists/join', { code: data.code });
        toast('You joined the list');
        return go(`#/lists/${result.id}`);
      }
      if (form.id === 'item-form') {
        await api('POST', `/api/lists/${listId}/items`, data);
        toast('Idea added');
        return route();
      }
      if (form.id === 'ai-form') {
        state.aiRequest = data.request || '';
        showLoader('ai-results');
        const result = await api('POST', `/api/lists/${listId}/ai/suggestions`, { request: state.aiRequest });
        state.aiResults = result.suggestions;
        if (!state.aiResults.length) toast('The assistant had no ideas this time. Try a different request.', true);
        return route();
      }
      if (form.id === 'add-friend-form') {
        const result = await api('POST', '/api/friends', { username: data.username });
        toast(result.status === 'accepted' ? 'You are now friends' : 'Friend request sent');
        return route();
      }
      if (form.id === 'invite-form') {
        await api('POST', `/api/lists/${listId}/members`, { username: data.username });
        toast('Friend added to the list');
        return route();
      }
      if (form.id === 'event-form') {
        state.pickedListId = data.listId;
        await api('POST', `/api/lists/${data.listId}/items`, {
          title: data.title, location: data.location, category: 'event',
          targetDate: data.targetDate, notes: data.notes,
        });
        toast('Event added to your list');
        return route();
      }
      if (form.id === 'event-ai-form') {
        state.pickedListId = data.listId;
        const request = (data.request || '').trim();
        showLoader('event-ideas');
        const result = await api('POST', `/api/lists/${data.listId}/ai/suggestions`, {
          request: request ? `Events: ${request}` : 'Events: concerts, festivals, matches and shows',
        });
        state.eventIdeas = result.suggestions;
        if (!state.eventIdeas.length) toast('No event ideas this time. Try a different request.', true);
        return route();
      }
      if (form.id === 'trip-form') {
        state.tripForm = data;
        const payload = { ...data, guests: Number(data.guests) || 1, returnDate: data.returnDate || '' };
        showLoader('trip-results');
        const result = await api('POST', '/api/research', payload);
        state.trip = result;
        return route();
      }
      if (form.dataset.form === 'comment') {
        await api('POST', `/api/items/${form.dataset.id}/comments`, { body: data.body });
        return route();
      }
    } catch (err) {
      toast(err.message, true);
    } finally {
      clearLoaders();
      if (submit) submit.disabled = false;
    }
  });

  app.addEventListener('change', async (e) => {
    if (e.target.id !== 'photo-input') return;
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 6 * 1024 * 1024) return toast('Photos must be 6 MB or smaller', true);
    try {
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error('Could not read that file'));
        reader.readAsDataURL(file);
      });
      await api('POST', `/api/lists/${state.lastListId}/photos`, { dataUrl });
      toast('Photo added to the album');
      route();
    } catch (err) {
      toast(err.message, true);
    }
  });

  session.addEventListener('click', (e) => {
    if (e.target.closest('[data-act="sign-out"]')) signOut();
  });

  window.addEventListener('hashchange', route);
  route();
})();
