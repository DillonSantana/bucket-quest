(() => {
  'use strict';

  const TOKEN_KEY = 'bucketquest.token';
  const CATEGORY_LABELS = {
    travel: '✈️ Travel', food: '🍜 Food', outdoors: '🏔️ Outdoors',
    culture: '🎭 Culture', event: '🎟️ Event', other: '✨ Other',
  };
  const THEME_LABELS = { travel: 'Trips', events: 'Events', mixed: 'Mixed' };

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
    category: 'all',
    celebrateId: null,
    editingItemId: null,
    pickedListId: null,
  };

  const app = document.getElementById('app');
  const rail = document.getElementById('rail');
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
  // Sounds for messages: errors buzz, celebrations chime, saves ding, everything else taps.
  function soundFor(message, isError) {
    if (isError) return 'boop';
    if (/created|joined|now friends|accepted|\+\d+ XP/i.test(message)) return 'chime';
    if (/photo/i.test(message)) return 'shutter';
    if (/added|event|moved|saved|copied/i.test(message)) return 'ding';
    return 'tap';
  }

  function toast(message, isError = false) {
    if (window.Sfx) Sfx.play(soundFor(message, isError));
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

  // ---------- flight loader: shown while the model is thinking ----------

  const LOADER_LINES = ['Checking the options', 'Asking the local model', 'Packing a few good ideas', 'Almost landed'];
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
    if (window.Sfx) Sfx.play('whoosh');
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

  // ---------- idea pictures ----------

  // Pictures come after the list has rendered, so the page never waits for them.
  async function loadPictures(listId) {
    let data;
    try {
      data = await api('GET', `/api/lists/${listId}/pictures`);
    } catch {
      return; // pictures are optional: the ideas still show without them
    }
    for (const p of data.pictures) {
      const img = document.querySelector(`img[data-thumb-for="${p.itemId}"]`);
      if (img) { img.src = p.url; img.alt = p.title; img.hidden = false; }
    }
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
      <button class="btn small on-dark" type="button" data-act="start-tour">Guided tour</button>
      <button class="btn small on-dark" type="button" data-act="toggle-sound" aria-pressed="${window.Sfx && !Sfx.isMuted()}">${window.Sfx && Sfx.isMuted() ? 'Sound off' : 'Sound on'}</button>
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

  function streakStrip(s, who = null) {
    const words = s.streak === 1 ? 'month' : 'months';
    const note = who
      ? (s.streak === 0
        ? `${who} has not finished an idea in a month yet.`
        : `${who} finished ideas ${s.streak} ${words} in a row.`)
      : (s.streak === 0
        ? 'Finish one idea this month to start a streak.'
        : s.currentActive
          ? 'Nice. Finish one more idea before the month ends to keep it going.'
          : 'Finish one idea this month to keep your streak going.');
    return `
      <section class="streak" aria-label="${who ? `${esc(who)}'s` : 'Your'} monthly streak">
        <div class="streak-head">
          <p class="streak-count"><b>${s.streak}</b> ${words} in a row</p>
          <p class="muted small">${note}</p>
        </div>
        <ol class="streak-months">
          ${s.recent.map((m) => `<li class="${m.active ? 'on' : ''}" title="${esc(m.label)}${m.active ? ': ideas done' : ''}"><span>${esc(m.label)}</span></li>`).join('')}
        </ol>
      </section>`;
  }

  function listCard(list) {
    const pct = list.itemCount ? Math.round((list.doneCount / list.itemCount) * 100) : 0;
    return `
      <a class="list-card ${list.archived ? 'is-past' : 'is-current'}" href="#/lists/${list.id}">
        <div class="list-card-top">
          <span class="chip">${esc(THEME_LABELS[list.theme] || 'Mixed')}</span>
          <span class="level" title="${list.xp} XP in total">Level ${list.level}</span>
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
    const [lists, streak] = await Promise.all([
      api('GET', '/api/lists'),
      api('GET', '/api/me/streak').catch(() => null),
    ]);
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
      ${streak ? streakStrip(streak) : ''}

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

  function editForm(item) {
    return `
      <form id="edit-item-form" class="form-grid" data-id="${item.id}">
        <label class="wide">Idea
          <input name="title" required maxlength="120" value="${esc(item.title)}">
        </label>
        <label>Where
          <input name="location" maxlength="120" value="${esc(item.location)}">
        </label>
        <label>Category
          <select name="category">
            ${Object.entries(CATEGORY_LABELS).map(([k, v]) => `<option value="${k}" ${k === item.category ? 'selected' : ''}>${v}</option>`).join('')}
          </select>
        </label>
        <label>Target date
          <input name="targetDate" type="date" value="${esc(item.targetDate || '')}">
        </label>
        <label class="wide">Notes
          <textarea name="notes" maxlength="1000">${esc(item.notes)}</textarea>
        </label>
        <div class="wide row">
          <button class="btn primary" type="submit">Save changes</button>
          <button class="btn ghost" type="button" data-act="cancel-edit">Cancel</button>
        </div>
      </form>`;
  }

  function itemCard(item, list, me) {
    const canDelete = item.createdBy === me.id || list.isOwner;
    const canEdit = item.createdBy === me.id || list.isOwner;
    const commentsOpen = state.openItems.has(item.id);
    if (state.editingItemId === item.id) {
      return `
      <li class="item editing" data-id="${item.id}" data-done="${item.done ? 1 : 0}">
        <span></span>
        <div class="item-body">${editForm(item)}</div>
      </li>`;
    }
    return `
      <li class="item ${item.done ? 'done' : ''} ${state.celebrateId === item.id ? 'celebrate' : ''}" data-id="${item.id}" data-done="${item.done ? 1 : 0}">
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
            ${canEdit ? '<button class="btn small ghost" type="button" data-act="edit-item">Edit</button>' : ''}
            ${canDelete ? '<button class="btn small ghost danger" type="button" data-act="delete-item">Delete</button>' : ''}
          </div>
          <div class="tips-slot"></div>
          ${commentsOpen ? commentsPanel(item) : ''}
        </div>
        <img class="thumb" data-thumb-for="${item.id}" alt="" hidden>
      </li>`;
  }

  function commentsPanel(item) {
    return `
      <div class="comments">
        ${item.comments.length
          ? item.comments.map((c) => `
              <p class="comment">
                <b>${esc(c.author)}:</b> ${esc(c.body)}
                ${c.userId === state.user.id || state.lastIsOwner ? `<button class="link-btn danger" type="button" data-act="delete-comment" data-id="${c.id}">Delete</button>` : ''}
              </p>`).join('')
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
      (state.filter === 'all' ? true : state.filter === 'done' ? i.done : !i.done)
      && (state.category === 'all' || i.category === state.category)
    ));
    state.lastIsOwner = list.isOwner;
    const categoryChip = (key, label) => `
      <button class="btn small ${state.category === key ? 'active' : ''}" type="button"
              data-act="category-filter" data-category="${key}">${label}</button>`;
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

      ${panel('Overview', '', `
        <div class="list-head">
          <div class="stack-tight">
            <span class="chip">${esc(THEME_LABELS[list.theme] || 'Mixed')}</span>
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
            <span class="muted">${doneCount} of ${total} done · Level ${list.level}, ${list.xpIntoLevel} of ${list.xpPerLevel} XP</span>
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

      ${panel(`Members (${list.members.length})`, 'Who is in this list, and what each person has added.', `
        <ul class="member-list">
          ${list.members.map((m) => `
            <li class="member-row">
              <a class="member-link" href="#/people/${m.id}">
                <span class="avatar" aria-hidden="true">${esc((m.displayName || '?').charAt(0).toUpperCase())}</span>
                <span class="who">
                  <b>${esc(m.displayName)}</b>
                  ${m.isOwner ? '<span class="tag">Owner</span>' : ''}${m.isMe ? '<span class="tag">You</span>' : ''}
                  <span class="sub small">@${esc(m.username)}</span>
                </span>
              </a>
              <span class="contrib">
                <span><b>${m.ideas}</b> idea${m.ideas === 1 ? '' : 's'}</span>
                <span><b>${m.ideasDone}</b> done</span>
                <span><b>${m.votes}</b> vote${m.votes === 1 ? '' : 's'}</span>
                <span><b>${m.comments}</b> comment${m.comments === 1 ? '' : 's'}</span>
              </span>
              ${m.isMe && !m.isOwner ? '<button class="btn small ghost danger" type="button" data-act="leave-list">Leave list</button>' : ''}
              ${list.isOwner && !m.isOwner && !m.isMe ? `<button class="btn small ghost danger" type="button" data-act="remove-member" data-id="${m.id}">Remove</button>` : ''}
            </li>`).join('')}
        </ul>`)}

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
        <div class="filters category-filters">
          ${categoryChip('all', 'Any type')}${Object.entries(CATEGORY_LABELS).map(([k, v]) => categoryChip(k, v)).join('')}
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

  const fmtDuration = (minutes) => {
    const m = Number(minutes);
    if (!Number.isFinite(m) || m <= 0) return 'Duration not given';
    return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
  };
  const fmtWhen = (iso) => (iso ? String(iso).replace('T', ' at ') : 'Time not given');

  function sourceBadges(sources) {
    return sources.map((s) => {
      if (s.status === 'error') return `<span class="src error">${esc(s.provider)} unavailable</span>`;
      const label = s.mode === 'sample' ? 'Demo data' : 'Live';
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
          <div class="result-row flight-row">
            <div class="flight-main">
              <div class="flight-head"><b>${esc(f.airline)}</b>${f.flightNumber ? `<span class="code">${esc(f.flightNumber)}</span>` : ''}<span class="sub">${esc(f.cabin || 'Economy')}</span></div>
              <div class="sub">${esc(fmtWhen(f.departs))} · ${esc(fmtDuration(f.durationMinutes))} · ${f.stops ? `${f.stops} stop${f.stops > 1 ? 's' : ''}` : 'Nonstop'}</div>
              ${f.from ? `<div class="place"><span class="place-tag">From</span><span><b>${esc(f.from.name)}</b>${f.from.address ? `<span class="sub"> · ${esc(f.from.address)}</span>` : ''}</span></div>` : ''}
              ${f.to ? `<div class="place"><span class="place-tag">To</span><span><b>${esc(f.to.name)}</b>${f.to.address ? `<span class="sub"> · ${esc(f.to.address)}</span>` : ''}</span></div>` : ''}
              ${f.baggage ? `<div class="sub small">Baggage: ${esc(f.baggage)}</div>` : ''}
            </div>
            <div class="row-actions"><span class="price">${esc(money(f.price, f.currency))}</span>${addBtn('flight', i)}</div>
          </div>`).join('')
      : '<div class="result-row sub">No flights came back for these dates.</div>';
    const hotels = r.hotels.length
      ? r.hotels.map((h, i) => `
          <div class="result-row hotel-row">
            <div class="flight-main">
              <div class="flight-head"><b>${esc(h.name)}</b>${h.rating ? `<span class="code">★ ${esc(h.rating)}</span>` : ''}</div>
              ${h.address ? `<div class="sub">${esc(h.address)}${h.neighborhood ? ` · ${esc(h.neighborhood)}` : ''}${h.distanceKm !== undefined ? ` · ${esc(h.distanceKm)} km from centre` : ''}</div>` : ''}
              <div class="sub small">${h.checkIn ? `Check-in ${esc(h.checkIn)}` : ''}${h.checkOut ? ` · Check-out ${esc(h.checkOut)}` : ''}${h.nights ? ` · ${h.nights} night${h.nights > 1 ? 's' : ''}` : ''}</div>
              ${h.amenities && h.amenities.length ? `<div class="amenities">${h.amenities.map((a) => `<span>${esc(a)}</span>`).join('')}</div>` : ''}
            </div>
            <div class="row-actions price-stack">
              <span class="price">${esc(money(h.pricePerNight, h.currency))}<span class="per"> / night</span></span>
              <span class="sub small">${esc(money(h.totalPrice, h.currency))} total</span>
              ${addBtn('hotel', i)}
            </div>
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
      ${panel('Search a trip', 'Pick two cities and some dates.', `
        <form id="trip-form">
          <div class="form-grid">
            <label>Leaving from
              <input name="origin" required maxlength="60" placeholder="For example, New York" value="${esc(form.origin || '')}" autocomplete="off">
            </label>
            <label>Going to
              <input name="destination" required maxlength="60" placeholder="For example, Lisbon" value="${esc(form.destination || '')}" autocomplete="off">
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

  // ---------- friends ----------

  async function renderFriends() {
    const social = await api('GET', '/api/friends').catch(() => ({ friends: [], incoming: [], outgoing: [] }));
    const streakLabel = (n) => (n === 0 ? 'No streak yet' : `${n}-month streak`);
    const personLink = (p) => `<a class="ios-row link-row" href="#/people/${p.id}"><span>${esc(p.displayName)}</span><span class="muted">${p.streak !== undefined ? `${streakLabel(p.streak)} · ` : ''}@${esc(p.username)} ›</span></a>`;
    const hasRequests = social.incoming.length || social.outgoing.length;
    app.innerHTML = `
      ${pageHead('Friends', 'See who is in your groups, and what they have planned.')}

      ${panel('Add a friend', 'Send a request by username. They need to accept it before you can share lists.', `
        <form id="add-friend-form" class="row">
          <div class="grow">
            <label>Friend's username
              <input name="username" required maxlength="30" placeholder="For example, jordan_lee">
            </label>
          </div>
          <button class="btn primary" type="submit">Send request</button>
        </form>`)}

      ${hasRequests ? panel('Requests', '', `
        <div class="ios-group">
          ${social.incoming.map((p) => `<div class="ios-row"><span><b>${esc(p.displayName)}</b> wants to connect</span><button class="btn small primary" type="button" data-act="accept-friend" data-id="${p.id}">Accept</button></div>`).join('')}
          ${social.outgoing.map((p) => `<div class="ios-row"><span>${esc(p.displayName)}</span><span class="muted">Request sent</span></div>`).join('')}
        </div>`) : ''}

      ${panel(`Friends (${social.friends.length})`, 'Open a friend to see the lists you share.', `
        <div class="ios-group">
          ${social.friends.length
            ? social.friends.map(personLink).join('')
            : '<div class="ios-row"><span class="muted">No friends yet. Send a request by username.</span></div>'}
        </div>`)}`;
  }

  // ---------- profile ----------

  async function renderProfile() {
    const me = await api('GET', `/api/users/${state.user.id}`).catch(() => ({ current: [], past: [] }));
    const listRow = (l) => `<a class="ios-row link-row" href="#/lists/${l.id}"><span>${esc(l.name)}</span><span class="chip">${esc(THEME_LABELS[l.theme] || 'Mixed')}</span></a>`;
    const listGroup = (rows, empty) => `<div class="ios-group">${rows.length ? rows.map(listRow).join('') : `<div class="ios-row"><span class="muted">${empty}</span></div>`}</div>`;
    app.innerHTML = `
      ${pageHead('Profile', 'Your account, your bucket lists and settings.')}

      ${panel('Account', '', `
        <div class="ios-group">
          <div class="ios-row"><span>Name</span><span class="muted">${esc(state.user.displayName)}</span></div>
          <div class="ios-row"><span>Username</span><span class="muted">@${esc(state.user.username)}</span></div>
        </div>`)}

      ${panel(`Current bucket lists (${me.current.length})`, 'Lists you are still planning.', listGroup(me.current, 'No current lists. Start one from Lists.'))}

      ${panel(`Past bucket lists (${me.past.length})`, 'Archived trips and events.', listGroup(me.past, 'No past lists yet. Mark a list as past to keep it here.'))}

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
      <a href="#/friends" class="back">← Friends</a>
      ${pageHead(p.displayName, `@${p.username}`)}
      ${p.isFriend && !p.isMe ? `<p><button class="btn small ghost danger" type="button" data-act="remove-friend" data-id="${p.id}">Remove friend</button></p>` : ''}
      ${p.isFriend && p.streak ? streakStrip(p.streak, p.displayName.split(' ')[0]) : ''}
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

  const TOUR = [
    { hash: '#/lists', selector: '.list-card', h1: 'Your lists',
      title: 'Your lists', text: 'Each trip or event lives in a list. Current lists come first, and past ones sit below.' },
    { openFirstList: true, selector: '.item-title',
      title: 'Ideas', text: 'Tick an idea off to finish it. Its ball flies into your bottle on the right.' },
    { selector: '[data-act="toggle-ai"]',
      title: 'Get ideas', text: 'Ask the AI assistant for suggestions. It runs on your own computer, so there is no token cost.' },
    { selector: '.member-row',
      title: 'Who is in the list', text: 'Each person shows what they have added, voted for and commented on.' },
    { hash: '#/travel', selector: '#trip-form', h1: 'Travel',
      title: 'Travel', text: 'Search two cities and some dates. The flights and hotels here are demo data made up by the AI.' },
    { hash: '#/events', selector: '#event-form', h1: 'Events',
      title: 'Events', text: 'Add an event you already know about, or ask for event ideas and add them to a list.' },
    { hash: '#/friends', selector: '.link-row', h1: 'Friends',
      title: 'Friends', text: 'See your friends and their monthly streaks. You only see the lists you share with them.' },
    { hash: '#/lists', selector: '#rail', h1: null,
      title: 'Your yearly goal', text: 'Set a goal for the year. Each idea you finish adds a ball to the bottle.' },
    { hash: '#/profile', selector: '.panel-head h2', h1: 'Profile',
      title: 'Your profile', text: 'Your current and past bucket lists, and your account, are on this page.' },
  ];

  // ---------- guided walkthrough (for demos) ----------

  let tourIndex = -1;
  let tourTarget = null;
  let tourBusy = false;
  const tourEl = document.createElement('div');
  tourEl.id = 'tour';
  tourEl.className = 'tour hidden';
  tourEl.innerHTML = `
    <div class="tour-spot" aria-hidden="true"></div>
    <section class="tour-card" role="dialog" aria-modal="false" aria-labelledby="tour-title" aria-live="polite">
      <p class="tour-count"></p>
      <h2 id="tour-title"></h2>
      <p class="tour-text"></p>
      <div class="tour-actions">
        <button type="button" class="btn small ghost" data-tour="skip">Skip tour</button>
        <span class="tour-spacer"></span>
        <button type="button" class="btn small" data-tour="back">Back</button>
        <button type="button" class="btn small primary" data-tour="next">Next</button>
      </div>
    </section>`;
  document.body.appendChild(tourEl);
  const tourSpot = tourEl.querySelector('.tour-spot');
  const tourCard = tourEl.querySelector('.tour-card');

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const reduceTourMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const waitFor = async (test, ms = 5000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const found = test();
      if (found) return found;
      await sleep(80);
    }
    return null;
  };

  // Spotlight: a padded box around the target.
  function placeSpot(r) {
    const pad = 8;
    tourSpot.style.left = `${r.left - pad}px`;
    tourSpot.style.top = `${r.top - pad}px`;
    tourSpot.style.width = `${r.width + pad * 2}px`;
    tourSpot.style.height = `${r.height + pad * 2}px`;
  }

  // Card: beside the target when there is room (right, left, below, above), aligned to it,
  // and never over it. Falls back to the bottom corner when nothing fits.
  function placeCard(r) {
    const gap = 18;
    const margin = 12;
    const W = tourCard.offsetWidth;
    const H = tourCard.offsetHeight;
    const vw = innerWidth;
    const vh = innerHeight;
    const midY = r.top + r.height / 2 - H / 2;
    const midX = r.left + r.width / 2 - W / 2;
    const options = [
      { left: r.right + gap, top: midY },
      { left: r.left - gap - W, top: midY },
      { left: midX, top: r.bottom + gap },
      { left: midX, top: r.top - gap - H },
    ];
    const fits = (o) => o.left >= margin && o.left + W <= vw - margin
      && o.top >= margin && o.top + H <= vh - margin;
    const pick = options.find(fits) || { left: vw - W - 24, top: vh - H - 24 };
    tourCard.style.left = `${Math.max(margin, Math.min(pick.left, vw - W - margin))}px`;
    tourCard.style.top = `${Math.max(margin, Math.min(pick.top, vh - H - margin))}px`;
  }

  function placeTour(instant = false) {
    if (!tourTarget || tourIndex < 0) return;
    const r = tourTarget.getBoundingClientRect();
    if (instant) tourEl.classList.add('instant');
    placeSpot(r);
    placeCard(r);
    if (instant) requestAnimationFrame(() => requestAnimationFrame(() => tourEl.classList.remove('instant')));
  }

  // Keep the spotlight and card on the target while the page scrolls or the window resizes.
  let trackFrame = 0;
  const trackTour = () => {
    cancelAnimationFrame(trackFrame);
    trackFrame = requestAnimationFrame(() => placeTour(true));
  };
  window.addEventListener('scroll', () => { if (tourIndex >= 0) trackTour(); }, { capture: true, passive: true });
  window.addEventListener('resize', () => { if (tourIndex >= 0) trackTour(); });

  // Text changes fade out and back in, so the card never snaps to new words.
  async function setCardText(step, i) {
    const swap = !tourEl.classList.contains('hidden') && !reduceTourMotion();
    if (swap) {
      tourCard.classList.add('swap');
      await sleep(170);
    }
    tourEl.querySelector('.tour-count').textContent = `Step ${i + 1} of ${TOUR.length}`;
    tourEl.querySelector('#tour-title').textContent = step.title;
    tourEl.querySelector('.tour-text').textContent = step.text;
    tourEl.querySelector('[data-tour="back"]').disabled = i === 0;
    tourEl.querySelector('[data-tour="next"]').textContent = i === TOUR.length - 1 ? 'Finish' : 'Next';
    tourCard.classList.remove('swap');
  }

  async function showTourStep(i) {
    if (tourBusy) return;
    if (i >= TOUR.length) return endTour();
    if (i < 0) i = 0;
    tourBusy = true;
    try {
      const step = TOUR[i];
      if (step.openFirstList) {
        if (!location.hash.startsWith('#/lists/')) {
          const first = document.querySelector('.list-card');
          if (first) first.click();
        }
      } else if (step.hash && location.hash !== step.hash) {
        location.hash = step.hash;
      }

      const target = await waitFor(() => {
        const el = document.querySelector(step.selector);
        const headingOk = !step.h1 || document.querySelector('#app h1')?.textContent.includes(step.h1);
        return el && headingOk && el.getBoundingClientRect().width > 0 ? el : null;
      });
      if (!target) {
        // This step cannot be shown here (for example, the goal panel on a narrow window).
        tourBusy = false;
        return showTourStep(i + 1);
      }

      const wasOpen = !tourEl.classList.contains('hidden');
      tourIndex = i;
      tourTarget = target;

      // Bring the target into view smoothly, then place the spotlight and card on it.
      const rect = target.getBoundingClientRect();
      const inView = rect.top >= 80 && rect.bottom <= innerHeight - 20;
      if (!inView) {
        target.scrollIntoView({ block: 'center', behavior: reduceTourMotion() ? 'auto' : 'smooth' });
        await sleep(reduceTourMotion() ? 0 : 420);
      }

      if (!wasOpen) {
        tourEl.classList.remove('hidden');
        placeTour(true);
      }
      await setCardText(step, i);
      placeTour();
      tourCard.querySelector('[data-tour="next"]').focus({ preventScroll: true });
    } finally {
      tourBusy = false;
    }
  }

  function startTour() {
    showTourStep(0);
  }

  function endTour() {
    tourEl.classList.add('hidden');
    tourIndex = -1;
    tourTarget = null;
  }

  tourEl.addEventListener('click', (e) => {
    const action = e.target.closest('[data-tour]')?.dataset.tour;
    if (action === 'next') showTourStep(tourIndex + 1);
    if (action === 'back' && tourIndex > 0) showTourStep(tourIndex - 1);
    if (action === 'skip') endTour();
  });
  document.addEventListener('keydown', (e) => {
    if (tourIndex < 0) return;
    if (e.key === 'Escape') endTour();
    if (e.key === 'ArrowRight') showTourStep(tourIndex + 1);
    if (e.key === 'ArrowLeft' && tourIndex > 0) showTourStep(tourIndex - 1);
  });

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
      : hash.startsWith('/friends') ? 'friends'
      : hash.startsWith('/events') ? 'events'
      : person ? 'friends'
      : hash.startsWith('/profile') ? 'profile' : 'lists';
    setActiveTab(tab);
    state.tab = tab;
    if (person) {
      try { return await renderPerson(Number(person[1])); } catch (err) {
        app.innerHTML = `<div class="panel"><div class="panel-body"><p>${esc(err.message)}</p></div></div>`;
        return;
      }
    }
    try {
      if (detail) {
        if (state.lastListId !== detail[1]) { state.filter = 'all'; state.category = 'all'; state.editingItemId = null; state.aiResults = []; state.aiOpen = false; }
        state.lastListId = detail[1];
        await renderList(Number(detail[1]));
        loadPictures(Number(detail[1]));
        return loadPhotoImages(app);
      }
      if (tab === 'travel') return await renderTravel();
      if (tab === 'events') return await renderEvents();
      if (tab === 'friends') return await renderFriends();
      if (tab === 'profile') return await renderProfile();
      return await renderLists();
    } catch (err) {
      app.innerHTML = `<div class="panel"><div class="panel-body"><p>${esc(err.message)}</p><p><a href="#/lists">Back to your lists</a></p></div></div>`;
    }
  }

  // ---------- yearly goal and bottle (right-hand panel) ----------

  // ---------- the jar: balls roll and bump inside the glass, and cannot get out ----------

  const jar = { balls: [], last: 0, started: false };
  const BALL_R = 13;
  const GRAVITY = 1500;      // px per second squared
  const WALL_BOUNCE = 0.3;
  const BALL_BOUNCE = 0.25;
  const TOP_RADIUS = 34;     // must match the glass corners in styles.css
  const BOTTOM_RADIUS = 70;

  const reduceMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Push velocity away from a surface. (nx, ny) is the normal pointing into the jar.
  function bounceOff(b, nx, ny, e) {
    const vn = b.vx * nx + b.vy * ny;
    if (vn < 0) {
      b.vx -= (1 + e) * vn * nx;
      b.vy -= (1 + e) * vn * ny;
    }
  }

  // Keep a ball inside the glass: straight walls, a flat base and rounded corners.
  function keepInside(b, W, H) {
    const r = BALL_R;
    const corners = [
      { cx: TOP_RADIUS, cy: TOP_RADIUS, rad: TOP_RADIUS, on: b.x < TOP_RADIUS && b.y < TOP_RADIUS },
      { cx: W - TOP_RADIUS, cy: TOP_RADIUS, rad: TOP_RADIUS, on: b.x > W - TOP_RADIUS && b.y < TOP_RADIUS },
      { cx: BOTTOM_RADIUS, cy: H - BOTTOM_RADIUS, rad: BOTTOM_RADIUS, on: b.x < BOTTOM_RADIUS && b.y > H - BOTTOM_RADIUS },
      { cx: W - BOTTOM_RADIUS, cy: H - BOTTOM_RADIUS, rad: BOTTOM_RADIUS, on: b.x > W - BOTTOM_RADIUS && b.y > H - BOTTOM_RADIUS },
    ];
    for (const c of corners) {
      if (!c.on) continue;
      const dx = b.x - c.cx;
      const dy = b.y - c.cy;
      const d = Math.hypot(dx, dy) || 1;
      const limit = c.rad - r;
      if (d > limit) {
        const nx = dx / d;
        const ny = dy / d;
        b.x = c.cx + nx * limit;
        b.y = c.cy + ny * limit;
        bounceOff(b, -nx, -ny, WALL_BOUNCE);
      }
    }
    if (b.x < r) { b.x = r; bounceOff(b, 1, 0, WALL_BOUNCE); }
    if (b.x > W - r) { b.x = W - r; bounceOff(b, -1, 0, WALL_BOUNCE); }
    if (b.y < r) { b.y = r; bounceOff(b, 0, 1, WALL_BOUNCE); }
    if (b.y > H - r) {
      b.y = H - r;
      bounceOff(b, 0, -1, WALL_BOUNCE);
      b.vx *= 0.96; // friction on the base, so balls settle
    }
  }

  function jarStep(dt, W, H) {
    const live = jar.balls.filter((b) => b.el && !b.frozen);
    for (const b of live) {
      b.vy += GRAVITY * dt;
      b.vx *= 0.999;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      keepInside(b, W, H);
    }
    // Balls push each other apart and exchange momentum.
    for (let pass = 0; pass < 2; pass += 1) {
      for (let i = 0; i < live.length; i += 1) {
        for (let j = i + 1; j < live.length; j += 1) {
          const a = live[i];
          const c = live[j];
          const dx = c.x - a.x;
          const dy = c.y - a.y;
          const d = Math.hypot(dx, dy);
          const min = BALL_R * 2;
          if (d >= min || d === 0) continue;
          const nx = dx / d;
          const ny = dy / d;
          const overlap = (min - d) / 2;
          a.x -= nx * overlap; a.y -= ny * overlap;
          c.x += nx * overlap; c.y += ny * overlap;
          const rv = (c.vx - a.vx) * nx + (c.vy - a.vy) * ny;
          if (rv < 0) {
            const impulse = -(1 + BALL_BOUNCE) * rv / 2;
            a.vx -= impulse * nx; a.vy -= impulse * ny;
            c.vx += impulse * nx; c.vy += impulse * ny;
          }
        }
      }
      for (const b of live) keepInside(b, W, H);
    }
  }

  function paintBall(b) {
    if (!b.el) return;
    b.el.style.transform = `translate(${(b.x - BALL_R).toFixed(1)}px, ${(b.y - BALL_R).toFixed(1)}px)`;
  }

  function jarFrame(now) {
    const dt = Math.min(1 / 30, Math.max(0, (now - jar.last) / 1000 || 0));
    jar.last = now;
    const body = jar.body;
    if (body && body.isConnected && dt > 0) {
      const W = body.clientWidth;
      const H = body.clientHeight;
      if (W && H) {
        const steps = 3;
        for (let s = 0; s < steps; s += 1) jarStep(dt / steps, W, H);
        for (const b of jar.balls) paintBall(b);
      }
    }
    requestAnimationFrame(jarFrame);
  }

  // Put the balls in the jar. Existing balls keep their place; new ones enter at the neck.
  function jarMount(body, count, withIncoming) {
    jar.body = body;
    const W = body.clientWidth || 156;
    const H = body.clientHeight || 246;
    const container = body.querySelector('.balls') || (() => {
      const el = document.createElement('div');
      el.className = 'balls';
      body.appendChild(el);
      return el;
    })();
    container.innerHTML = '';

    jar.balls.length = Math.min(jar.balls.length, count);
    while (jar.balls.length < count) {
      const fresh = jar.balls.length === count - 1 && withIncoming;
      jar.balls.push({
        x: W / 2 + (Math.random() - 0.5) * 24,
        y: BALL_R + 6,
        vx: (Math.random() - 0.5) * 30,
        vy: 0,
        frozen: fresh,
        el: null,
      });
    }

    if (reduceMotion()) {
      // No motion: stack the balls neatly along the base.
      const perRow = Math.max(1, Math.floor((W - 8) / (BALL_R * 2 + 2)));
      jar.balls.forEach((b, i) => {
        const col = i % perRow;
        const row = Math.floor(i / perRow);
        b.x = BALL_R + 4 + col * (BALL_R * 2 + 2) + (row % 2 ? 0 : 0);
        b.y = H - BALL_R - 2 - row * (BALL_R * 2 - 4);
        b.vx = 0; b.vy = 0;
      });
    }

    for (const b of jar.balls) {
      const el = document.createElement('i');
      el.className = `ball b${jar.balls.indexOf(b) % 4}${b.frozen ? ' incoming' : ''}`;
      container.appendChild(el);
      b.el = el;
      paintBall(b);
    }

    if (!jar.started) {
      jar.started = true;
      jar.last = performance.now();
      requestAnimationFrame(jarFrame);
    }
  }

  // The new ball has landed: let it drop in, and jostle the others.
  function jarLand() {
    const fresh = jar.balls.find((b) => b.frozen);
    if (fresh) {
      fresh.frozen = false;
      if (fresh.el) fresh.el.classList.remove('incoming');
      fresh.vy = 160;
    }
    if (!reduceMotion()) {
      for (const b of jar.balls) {
        if (b.frozen) continue;
        b.vx += (Math.random() - 0.5) * 140;
        b.vy -= 40 + Math.random() * 60;
      }
    }
  }

  // A finished idea's ball leaves its tick, arcs across the screen, and drops into the bottle.
  function flyToBottle(from) {
    const bottle = rail.querySelector('.bottle');
    const body = rail.querySelector('.bottle-body');
    const incoming = rail.querySelector('.ball.incoming');
    if (!bottle || !body || rail.classList.contains('hidden')) return;

    const landed = () => {
      jarLand();
      bottle.classList.add('land');
      setTimeout(() => bottle.classList.remove('land'), 650);
    };

    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce || !incoming || !from || !incoming.animate) {
      landed();
      return;
    }

    const size = 26;
    const target = incoming.getBoundingClientRect();
    const x0 = from.left + from.width / 2 - size / 2;
    const y0 = from.top + from.height / 2 - size / 2;
    const x1 = target.left + target.width / 2 - size / 2;
    const y1 = target.top + target.height / 2 - size / 2;
    // A quadratic curve that rises above both ends, so the ball arcs rather than sliding.
    const cx = (x0 + x1) / 2;
    const cy = Math.min(y0, y1) - Math.max(140, Math.abs(x1 - x0) * 0.35);

    const frames = [];
    const steps = 28;
    for (let i = 0; i <= steps; i += 1) {
      const t = i / steps;
      const x = (1 - t) * (1 - t) * x0 + 2 * (1 - t) * t * cx + t * t * x1;
      const y = (1 - t) * (1 - t) * y0 + 2 * (1 - t) * t * cy + t * t * y1;
      const scale = 1 + 0.3 * Math.sin(Math.PI * t);
      frames.push({ transform: `translate(${x}px, ${y}px) rotate(${t * 900}deg) scale(${scale})` });
    }

    const ghost = document.createElement('i');
    ghost.className = 'ball flyer';
    ghost.style.setProperty('--c', getComputedStyle(incoming).getPropertyValue('--c') || 'var(--saffron)');
    document.body.appendChild(ghost);
    const flight = ghost.animate(frames, { duration: 1000, easing: 'linear', fill: 'forwards' });
    flight.finished.then(() => {
      ghost.remove();
      landed();
    }).catch(() => { ghost.remove(); landed(); });
  }

  const BALL_LIMIT = 60;

  function bottleHtml(done, target, year, incoming = false) {
    const shown = Math.min(done, BALL_LIMIT);
    const extra = done - shown;
    // The balls themselves are drawn and moved by the jar simulation (see jarMount).
    const balls = '';
    const headline = target
      ? `${done} of ${target} ideas done`
      : `Set your ${year} goal`;
    const message = target
      ? (done >= target ? 'Goal reached. Set a bigger one for next year.' : `${target - done} more to go.`)
      : 'Finish an idea and it drops into the bottle.';
    return `
      <div class="rail-card">
        <p class="rail-year muted small">${year}</p>
        <h2 class="rail-goal">${esc(headline)}</h2>
        <form id="goal-form" class="goal-form">
          <label>Ideas to finish this year
            <input name="target" type="number" min="1" max="500" step="1" placeholder="For example, 20" value="${target || ''}">
          </label>
          <button class="btn small primary" type="submit">Save goal</button>
        </form>
        <div class="bottle" role="img" aria-label="${done} ideas finished${target ? ` out of ${target}` : ''}">
          <span class="bottle-neck" aria-hidden="true"><span class="cork"></span></span>
          <div class="bottle-body" aria-hidden="true"><div class="balls">${balls}</div></div>
        </div>
        <p class="rail-note muted small">${esc(message)}${extra > 0 ? ` Plus ${extra} more not drawn.` : ''}</p>
      </div>`;
  }

  async function renderRail(tab) {
    if (!state.token || !state.user || tab === 'friends') {
      rail.classList.add('hidden');
      rail.innerHTML = '';
      return;
    }
    const goal = await api('GET', '/api/me/goal').catch(() => null);
    if (!goal) { rail.classList.add('hidden'); return; }
    rail.innerHTML = bottleHtml(goal.done, goal.target, goal.year, Boolean(state.flyFrom));
    const showing = Math.min(goal.done, BALL_LIMIT);
    jarMount(rail.querySelector('.bottle-body'), showing, Boolean(state.flyFrom) && goal.done <= BALL_LIMIT);
    rail.classList.remove('hidden');
  }

  async function route() {
    clearLoaders();
    await routeScreen();
    await renderRail(state.tab);
    if (state.flyFrom) {
      const from = state.flyFrom;
      state.flyFrom = null;
      flyToBottle(from);
    }
    // Play the pop once: clear the marker so later re-renders stay still.
    state.celebrateId = null;
    // Remove the class once the pop has finished, so it plays fully and does not replay on later renders.
    setTimeout(() => {
      document.querySelectorAll('.item.celebrate').forEach((el) => el.classList.remove('celebrate'));
    }, 700);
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
        case 'toggle-new-list':
          document.getElementById('new-list-form-wrap').classList.toggle('hidden');
          return;
        case 'toggle-item-form':
          document.getElementById('item-form-wrap').classList.toggle('hidden');
          return;
        case 'toggle-done': {
          const finishing = itemEl.dataset.done !== '1';
          if (finishing) {
            state.celebrateId = itemId;
            state.flyFrom = btn.getBoundingClientRect();
          } else if (window.Sfx) {
            Sfx.play('tick');
          }
          const updated = await api('PATCH', `/api/items/${itemId}`, { done: finishing });
          if (finishing) toast(`Done! +10 XP for ${updated.title}`);
          return route();
        }
        case 'vote':
          if (window.Sfx) Sfx.play('pop');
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
            ? [money(r.price, r.currency), fmtDuration(r.durationMinutes), r.stops ? `${r.stops} stop(s)` : 'nonstop',
               r.from ? `from ${r.from.name}` : '', r.to ? `to ${r.to.name}` : ''].filter(Boolean).join(' · ')
            : [`${money(r.pricePerNight, r.currency)} / night`, `${money(r.totalPrice, r.currency)} total`,
               r.address ? r.address : ''].filter(Boolean).join(' · ');
          await api('POST', `/api/lists/${listId}/items`, {
            title: isFlight ? `${r.airline} flight, ${r.route}` : r.name,
            location: q.destination,
            category: 'travel',
            targetDate: q.departDate,
            notes: `${note}${r.mode === 'sample' ? ' (demo price)' : ''}`,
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
        case 'toggle-sound':
          if (window.Sfx) Sfx.toggle();
          renderSession();
          return;
        case 'edit-item':
          state.editingItemId = itemId;
          return route();
        case 'cancel-edit':
          state.editingItemId = null;
          return route();
        case 'category-filter':
          state.category = btn.dataset.category;
          return route();
        case 'delete-comment':
          if (!confirm('Delete this comment?')) return;
          await api('DELETE', `/api/comments/${btn.dataset.id}`);
          toast('Comment deleted');
          return route();
        case 'leave-list':
          if (!confirm('Leave this list? You can only rejoin with its invite code.')) return;
          await api('DELETE', `/api/lists/${listId}/members/me`);
          toast('You left the list');
          return go('#/lists');
        case 'remove-member':
          if (!confirm('Remove this person from the list?')) return;
          await api('DELETE', `/api/lists/${listId}/members/${btn.dataset.id}`);
          toast('Member removed');
          return route();
        case 'remove-friend':
          if (!confirm('Remove this friend? Lists you share stay as they are.')) return;
          await api('DELETE', `/api/friends/${btn.dataset.id}`);
          toast('Friend removed');
          return go('#/friends');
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
      if (form.id === 'edit-item-form') {
        await api('PATCH', `/api/items/${form.dataset.id}`, {
          title: data.title, location: data.location, category: data.category,
          targetDate: data.targetDate || null, notes: data.notes,
        });
        state.editingItemId = null;
        toast('Idea saved');
        return route();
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
    if (e.target.closest('[data-act="sign-out"]')) return signOut();
    if (e.target.closest('[data-act="start-tour"]')) return startTour();
    if (e.target.closest('[data-act="toggle-sound"]')) {
      if (window.Sfx) Sfx.toggle();
      renderSession();
    }
  });

  // The goal form lives in the right-hand panel, outside the main content.
  rail.addEventListener('submit', async (e) => {
    if (e.target.id !== 'goal-form') return;
    e.preventDefault();
    const raw = new FormData(e.target).get('target');
    const submit = e.target.querySelector('[type="submit"]');
    if (submit) submit.disabled = true;
    try {
      await api('PUT', '/api/me/goal', { target: raw === '' || raw === null ? null : Number(raw) });
      toast(raw === '' ? 'Goal cleared' : `Goal saved: ${raw} ideas this year`);
      await route();
    } catch (err) {
      toast(err.message, true);
    } finally {
      if (submit) submit.disabled = false;
    }
  });

  window.addEventListener('hashchange', route);
  route();
})();
