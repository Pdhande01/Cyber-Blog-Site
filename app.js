/* ═══════════════════════════════════════════════
   CyberLog — App Logic
   Firebase Firestore + Markdown + Export + UI
   ═══════════════════════════════════════════════ */

// ─── State ────────────────────────────────────────
let db = null;
let allPosts = [];
let filteredPosts = [];
let activeCategory = 'all';
let lastView = 'home';
let editingPostId = null;
let isLightMode = false;
let bookmarks = JSON.parse(localStorage.getItem('bookmarks') || '[]');
let autoSaveTimer = null;
let deleteTargetId = null;
let isAdmin = false;

// ─── Firebase Connect ─────────────────────────────
async function connectFirebase() {
  const apiKey      = document.getElementById('cfgApiKey').value.trim();
  const authDomain  = document.getElementById('cfgAuthDomain').value.trim();
  const projectId   = document.getElementById('cfgProjectId').value.trim();

  if (!apiKey || !authDomain || !projectId) {
    showToast('Please fill in all Firebase config fields.', 'error'); return;
  }

  try {
    const { initializeApp, getFirestore } = window.__fbModules;
    const app = initializeApp({ apiKey, authDomain, projectId });
    db = getFirestore(app);

    localStorage.setItem('fb_config', JSON.stringify({ apiKey, authDomain, projectId }));
    isAdmin = true;
    launchApp();
  } catch (e) {
    showToast('Firebase connection failed: ' + e.message, 'error');
  }
}
window.connectFirebase = connectFirebase;

// ─── Auto-connect from stored config or fallback ──
const DEFAULT_FB_CONFIG = {
  apiKey: "AIzaSyAzjjrtSFL5pUOAgWyiBfy9HOIc9ajOxu0",
  authDomain: "blog-site-26051.firebaseapp.com",
  projectId: "blog-site-26051"
};

async function tryAutoConnect() {
  let cfg = null;
  const stored = localStorage.getItem('fb_config');
  if (stored) {
    try {
      cfg = JSON.parse(stored);
    } catch (e) {
      localStorage.removeItem('fb_config');
    }
  }

  // Fallback to owner's database configuration if none is stored locally
  if (!cfg) {
    cfg = DEFAULT_FB_CONFIG;
    isAdmin = false;
  } else {
    isAdmin = true;
  }

  try {
    const { initializeApp, getFirestore } = window.__fbModules;
    const app = initializeApp(cfg);
    db = getFirestore(app);
    launchApp();
  } catch (e) {
    console.error("Firebase connection failed:", e);
  }
}

// ─── Launch App ──────────────────────────────────
async function launchApp() {
  document.getElementById('setupOverlay').style.display = 'none';
  document.getElementById('app').style.display = 'block';
  updateAdminUI();
  await loadPosts();
  renderHome();
  renderHeatmap();
  startTypewriter();
  restoreDraftIfAny();

  if (localStorage.getItem('theme') === 'light') toggleTheme(true);
}

function updateAdminUI() {
  const navNewPostBtn = document.getElementById('navNewPost');
  const mobileNavNewPostBtn = document.getElementById('mobileNavNewPost');
  
  if (navNewPostBtn) {
    navNewPostBtn.style.display = isAdmin ? 'inline-flex' : 'none';
  }
  if (mobileNavNewPostBtn) {
    mobileNavNewPostBtn.style.display = isAdmin ? 'block' : 'none';
  }
}

function showAdminLogin() {
  document.getElementById('setupOverlay').style.display = 'flex';
}
window.showAdminLogin = showAdminLogin;

function hideAdminLogin() {
  document.getElementById('setupOverlay').style.display = 'none';
}
window.hideAdminLogin = hideAdminLogin;

// ─── Firestore CRUD ──────────────────────────────
async function loadPosts() {
  if (!db) return;
  const { collection, getDocs, query, orderBy } = window.__fbModules;
  try {
    const q = query(collection(db, 'posts'), orderBy('createdAt', 'desc'));
    const snap = await getDocs(q);
    allPosts = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    filteredPosts = [...allPosts];
  } catch (e) {
    allPosts = [];
    filteredPosts = [];
  }
}

async function createPost(data) {
  const { collection, addDoc, serverTimestamp } = window.__fbModules;
  const ref = await addDoc(collection(db, 'posts'), {
    ...data,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  return ref.id;
}

async function updatePost(id, data) {
  const { doc, updateDoc, serverTimestamp } = window.__fbModules;
  await updateDoc(doc(db, 'posts', id), { ...data, updatedAt: serverTimestamp() });
}

async function deletePost(id) {
  const { doc, deleteDoc } = window.__fbModules;
  await deleteDoc(doc(db, 'posts', id));
}

// ─── View Router ─────────────────────────────────
function showView(name) {
  if (name === 'write' && !isAdmin) {
    showToast('Admin access required to write posts', 'error');
    return;
  }

  document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
  document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));

  document.getElementById('view' + capitalize(name)).classList.add('active');

  const navMap = { home: 'navHome', posts: 'navPosts', stats: 'navStats', stegano: 'navStegano' };
  if (navMap[name]) document.getElementById(navMap[name]).classList.add('active');

  if (name !== 'detail') lastView = name;

  if (name === 'home')  { renderHome(); }
  if (name === 'posts') { renderAllPosts(); }
  if (name === 'stats') { renderStats(); renderHeatmap(); renderCategoryBreakdown(); }
  if (name === 'write') {
    editingPostId = null;
    document.getElementById('editPostId').value = '';
    document.getElementById('editorTitle').textContent = '✍️ New Knowledge Entry';
    document.getElementById('editorSubtitle').textContent = "Document what you learned today — be detailed, future-you will thank you.";
    document.getElementById('deletePostBtn').style.display = 'none';
    document.getElementById('submitPostBtn').textContent = '💾 Save Post';
    clearForm();
    initAutoSave();
  }
}
window.showView = showView;

function goBack() { showView(lastView || 'home'); }
window.goBack = goBack;

function capitalize(s) { return s.charAt(0).toUpperCase() + s.slice(1); }

// ─── Home Render ─────────────────────────────────
function renderHome() {
  renderStats();
  renderStreak();
  const grid = document.getElementById('homePostsGrid');
  const recent = allPosts.slice(0, 6);
  grid.innerHTML = recent.length
    ? recent.map(renderPostCard).join('')
    : emptyState('✍️', "No posts yet", "Start your learning journey — write your first entry!");
}

function renderStats() {
  const totalPosts  = allPosts.length;
  const totalWords  = allPosts.reduce((acc, p) => acc + wordCount(p.content || ''), 0);
  const cats        = new Set(allPosts.map(p => p.category).filter(Boolean));
  const days        = new Set(allPosts.map(p => dateStr(p.createdAt)).filter(Boolean));

  setText('statPosts',      totalPosts.toLocaleString());
  setText('statWords',      totalWords >= 1000 ? (totalWords / 1000).toFixed(1) + 'k' : totalWords.toString());
  setText('statCategories', cats.size.toString());
  setText('statDays',       days.size.toString());
}

// ─── Enhanced Streak with Motivational Messages ───
function renderStreak() {
  const days       = allPosts.map(p => dateStr(p.createdAt)).filter(Boolean);
  const uniqueDays = [...new Set(days)].sort().reverse();

  let streak = 0;
  let check  = todayStr();
  for (const d of uniqueDays) {
    if (d === check) { streak++; check = prevDay(check); }
    else break;
  }

  setText('streakCount', streak.toString());

  // Motivational message based on streak
  const messages = {
    0: "Start today — day 1 awaits! 💪",
    1: "You started! Keep going tomorrow 🌱",
    2: "2 days in — momentum building! 🔥",
    3: "3-day streak — forming a habit! 🚀",
    7: "Full week streak — incredible! 🏆",
  };
  let msg = "Keep it going!";
  if (streak === 0) msg = messages[0];
  else if (streak === 1) msg = messages[1];
  else if (streak === 2) msg = messages[2];
  else if (streak === 3) msg = messages[3];
  else if (streak >= 7 && streak < 14) msg = messages[7];
  else if (streak >= 14) msg = `${streak}-day mega streak — you're a machine! 🤖`;
  else msg = `${streak}-day streak — keep pushing! 🔥`;

  setText('streakLabel', msg);

  // Last 7 days dots
  const dots = document.getElementById('streakDots');
  dots.innerHTML = '';
  for (let i = 6; i >= 0; i--) {
    const d      = dayOffset(-i);
    const active = uniqueDays.includes(d);
    const dot    = document.createElement('div');
    dot.className = 'streak-dot' + (active ? ' active' : '');
    dot.title     = d;
    dots.appendChild(dot);
  }
}

// ─── All Posts Render ─────────────────────────────
function renderAllPosts() {
  const grid   = document.getElementById('allPostsGrid');
  const search = (document.getElementById('searchInput')?.value || '').toLowerCase().trim();
  const sort   = document.getElementById('sortSelect')?.value || 'newest';

  let posts = [...allPosts];

  // Bookmark filter
  if (activeCategory === 'bookmarks') {
    posts = posts.filter(p => bookmarks.includes(p.id));
  } else if (activeCategory !== 'all') {
    posts = posts.filter(p => p.category === activeCategory);
  }

  // Search filter
  if (search) {
    posts = posts.filter(p =>
      (p.title   || '').toLowerCase().includes(search) ||
      (p.content || '').toLowerCase().includes(search) ||
      (p.tags    || []).some(t => t.toLowerCase().includes(search))
    );
  }

  // Sort
  if (sort === 'oldest') {
    posts = posts.slice().reverse();
  } else if (sort === 'words') {
    posts = posts.slice().sort((a, b) => wordCount(b.content || '') - wordCount(a.content || ''));
  } else if (sort === 'az') {
    posts = posts.slice().sort((a, b) => (a.title || '').localeCompare(b.title || ''));
  }
  // newest is already default order from Firestore

  filteredPosts = posts;
  grid.innerHTML = posts.length
    ? posts.map(p => renderPostCard(p, search)).join('')
    : emptyState('🔍', "No posts found", "Try a different search or category.");
}
window.filterPosts = () => renderAllPosts();

function setCategory(el, cat) {
  document.querySelectorAll('.chip').forEach(c => c.classList.remove('active'));
  el.classList.add('active');
  activeCategory = cat;
  renderAllPosts();
}
window.setCategory = setCategory;

// ─── Post Card Template ───────────────────────────
function renderPostCard(post, highlightTerm = '') {
  const catClass   = categoryClass(post.category);
  const tagsHTML   = (post.tags || []).slice(0, 4).map(t => `<span class="tag">#${t}</span>`).join('');
  const words      = wordCount(post.content || '');
  const readMin    = Math.max(1, Math.ceil(words / 200));
  const difficulty = post.difficulty || 'Intermediate';
  const diffIcon   = { Beginner: '🟢', Intermediate: '🟡', Advanced: '🔴' }[difficulty] || '🟡';
  const dateDisplay = formatDate(post.createdAt);
  const maxWords    = allPosts.reduce((m, p) => Math.max(m, wordCount(p.content || '')), 1);
  const progressPct = Math.min(100, Math.round((words / maxWords) * 100));
  const isBookmarked = bookmarks.includes(post.id);

  // Excerpt with optional search highlight
  let excerpt = post.takeaway
    ? '💡 ' + escHtml(post.takeaway)
    : escHtml(stripMd(post.content || '').slice(0, 160)) + '…';
  if (highlightTerm && highlightTerm.length > 1) {
    const re = new RegExp(`(${escRegex(highlightTerm)})`, 'gi');
    excerpt = excerpt.replace(re, '<mark class="search-highlight">$1</mark>');
  }

  return `
  <div class="post-card" onclick="openPost('${post.id}')">
    <div class="post-progress-bar" style="width:${progressPct}%"></div>
    <div class="post-card-header">
      <span class="post-category ${catClass}">${post.category || 'Other'}</span>
      <div style="display:flex;align-items:center;gap:6px;">
        <button class="bookmark-btn ${isBookmarked ? 'bookmarked' : ''}" title="${isBookmarked ? 'Remove bookmark' : 'Bookmark'}"
          onclick="event.stopPropagation();toggleBookmark('${post.id}',this)">🔖</button>
        <span class="post-date">${dateDisplay}</span>
      </div>
    </div>
    <div class="post-title">${escHtml(post.title || '')}</div>
    <div class="post-excerpt">${excerpt}</div>
    ${tagsHTML ? `<div class="post-tags">${tagsHTML}</div>` : ''}
    <div class="post-card-footer">
      <div class="post-meta">
        <span>${diffIcon} ${difficulty}</span>
        <span>⏱ ${readMin} min read</span>
        <span>📝 ${words} words</span>
      </div>
      <button class="btn-read" onclick="event.stopPropagation();openPost('${post.id}')">Read →</button>
    </div>
  </div>`;
}

// ─── Bookmark System ──────────────────────────────
function toggleBookmark(id, btn) {
  const idx = bookmarks.indexOf(id);
  if (idx === -1) {
    bookmarks.push(id);
    btn.classList.add('bookmarked');
    showToast('Bookmarked! 🔖', 'success');
  } else {
    bookmarks.splice(idx, 1);
    btn.classList.remove('bookmarked');
    showToast('Bookmark removed', 'info');
  }
  localStorage.setItem('bookmarks', JSON.stringify(bookmarks));
}
window.toggleBookmark = toggleBookmark;

// ─── Post Detail ──────────────────────────────────
function openPost(id) {
  const post = allPosts.find(p => p.id === id);
  if (!post) return;

  const catClass   = categoryClass(post.category);
  const tagsHTML   = (post.tags || []).map(t => `<span class="tag">#${t}</span>`).join('');
  const words      = wordCount(post.content || '');
  const readMin    = Math.max(1, Math.ceil(words / 200));
  const isBookmarked = bookmarks.includes(id);

  const adminActions = isAdmin
    ? `<div class="post-detail-actions">
        <button class="btn-primary" onclick="editPost('${post.id}')">✏️ Edit Post</button>
        <button class="btn-danger" onclick="openDeleteModal('${post.id}')">🗑️ Delete</button>
      </div>`
    : '';

  document.getElementById('postDetailContent').innerHTML = `
    <div class="post-detail-meta">
      <span class="post-category ${catClass}">${post.category || 'Other'}</span>
      <button class="bookmark-btn ${isBookmarked ? 'bookmarked' : ''}" title="Bookmark" style="opacity:1;font-size:1.1rem;"
        onclick="toggleBookmarkDetail('${id}',this)">🔖</button>
    </div>
    <h1 class="post-detail-title">${escHtml(post.title || '')}</h1>
    <div class="post-detail-info">
      <span>📅 ${formatDate(post.createdAt)}</span>
      <span>⏱ ${readMin} min read</span>
      <span>📝 ${words} words</span>
      <span>${difficultyBadge(post.difficulty)}</span>
    </div>
    ${post.takeaway ? `<div style="background:rgba(0,212,255,0.06);border:1px solid rgba(0,212,255,0.2);border-radius:12px;padding:16px 20px;margin-bottom:28px;color:var(--text-secondary);font-size:0.9rem;"><strong style="color:var(--accent-1);">💡 Key Takeaway:</strong> ${escHtml(post.takeaway)}</div>` : ''}
    <div class="post-detail-content">${parseMarkdown(post.content || '')}</div>
    ${tagsHTML ? `<div class="post-tags" style="margin-top:32px;">${tagsHTML}</div>` : ''}
    ${adminActions}
  `;

  showView('detail');
  // Inject copy buttons into code blocks
  injectCopyButtons();
}
window.openPost = openPost;

function toggleBookmarkDetail(id, btn) {
  toggleBookmark(id, btn);
  // Refresh home/all posts if visible
}
window.toggleBookmarkDetail = toggleBookmarkDetail;

// ─── Copy Code Buttons ────────────────────────────
function injectCopyButtons() {
  const pres = document.querySelectorAll('.post-detail-content pre');
  pres.forEach(pre => {
    if (pre.querySelector('.code-copy-btn')) return; // already added
    const btn = document.createElement('button');
    btn.className = 'code-copy-btn';
    btn.textContent = 'Copy';
    btn.onclick = () => {
      const code = pre.querySelector('code')?.innerText || pre.innerText;
      navigator.clipboard.writeText(code).then(() => {
        btn.textContent = '✅ Copied!';
        btn.classList.add('copied');
        setTimeout(() => { btn.textContent = 'Copy'; btn.classList.remove('copied'); }, 2000);
      });
    };
    pre.appendChild(btn);
  });
}

function editPost(id) {
  const post = allPosts.find(p => p.id === id);
  if (!post) return;

  editingPostId = id;
  document.getElementById('editPostId').value = id;
  document.getElementById('postTitle').value       = post.title || '';
  document.getElementById('postCategory').value    = post.category || '';
  document.getElementById('postTags').value        = (post.tags || []).join(', ');
  document.getElementById('postContent').value     = post.content || '';
  document.getElementById('postTakeaway').value    = post.takeaway || '';
  document.getElementById('postDifficulty').value  = post.difficulty || 'Intermediate';
  document.getElementById('editorTitle').textContent    = '✏️ Edit Entry';
  document.getElementById('editorSubtitle').textContent = 'Update your knowledge entry below.';
  document.getElementById('deletePostBtn').style.display = 'inline-flex';
  document.getElementById('submitPostBtn').textContent  = '💾 Update Post';

  updatePreview(); updateCharCount();
  showView('write');
  initAutoSave();
}
window.editPost = editPost;

// ─── Save Post ────────────────────────────────────
async function savePost(e) {
  e.preventDefault();
  const submitBtn   = document.getElementById('submitPostBtn');
  submitBtn.disabled  = true;
  submitBtn.textContent = '⏳ Saving…';

  const rawTags = document.getElementById('postTags').value;
  const tags    = rawTags.split(',').map(t => t.trim().toLowerCase()).filter(Boolean);

  const data = {
    title:      document.getElementById('postTitle').value.trim(),
    category:   document.getElementById('postCategory').value,
    tags,
    content:    document.getElementById('postContent').value.trim(),
    takeaway:   document.getElementById('postTakeaway').value.trim(),
    difficulty: document.getElementById('postDifficulty').value,
  };

  try {
    const pid = document.getElementById('editPostId').value;
    if (pid) {
      await updatePost(pid, data);
      showToast('Post updated successfully!', 'success');
    } else {
      await createPost(data);
      showToast('Post saved! 🎉', 'success');
    }

    clearDraft();
    clearAutoSave();
    await loadPosts();
    clearForm();
    showView('home');
  } catch (err) {
    showToast('Error saving post: ' + err.message, 'error');
  } finally {
    submitBtn.disabled    = false;
    submitBtn.textContent = '💾 Save Post';
  }
}
window.savePost = savePost;

// ─── Custom Delete Modal ──────────────────────────
function openDeleteModal(id) {
  deleteTargetId = id;
  document.getElementById('deleteModal').classList.add('open');
  document.getElementById('confirmDeleteBtn').onclick = async () => {
    await performDelete(deleteTargetId);
    closeDeleteModal();
  };
}
window.openDeleteModal = openDeleteModal;

function closeDeleteModal() {
  document.getElementById('deleteModal').classList.remove('open');
  deleteTargetId = null;
}
window.closeDeleteModal = closeDeleteModal;

async function performDelete(id) {
  if (!id) return;
  try {
    await deletePost(id);
    allPosts = allPosts.filter(p => p.id !== id);
    showToast('Post deleted.', 'info');
    showView('home');
    renderHome();
  } catch (e) {
    showToast('Error deleting post.', 'error');
  }
}

// Keep old confirmDelete for backward compatibility (edit page delete button)
async function confirmDelete(id) {
  openDeleteModal(id);
}
window.confirmDelete = confirmDelete;

async function deleteCurrentPost() {
  const id = document.getElementById('editPostId').value;
  if (!id) return;
  openDeleteModal(id);
}
window.deleteCurrentPost = deleteCurrentPost;

function cancelEdit() { clearDraft(); clearAutoSave(); clearForm(); showView('home'); }
window.cancelEdit = cancelEdit;

function clearForm() {
  document.getElementById('postTitle').value      = '';
  document.getElementById('postCategory').value   = '';
  document.getElementById('postTags').value       = '';
  document.getElementById('postContent').value    = '';
  document.getElementById('postTakeaway').value   = '';
  document.getElementById('postDifficulty').value = 'Intermediate';
  document.getElementById('editPostId').value     = '';
  editingPostId = null;
  updatePreview(); updateCharCount();
  switchTab('write');
}

// ─── Auto-Save Draft ──────────────────────────────
function initAutoSave() {
  clearAutoSave();
  autoSaveTimer = setInterval(saveDraft, 10000); // every 10s
}

function clearAutoSave() {
  if (autoSaveTimer) { clearInterval(autoSaveTimer); autoSaveTimer = null; }
}

function saveDraft() {
  const content = document.getElementById('postContent')?.value;
  if (!content || !content.trim()) return;
  const draft = {
    title:      document.getElementById('postTitle')?.value || '',
    category:   document.getElementById('postCategory')?.value || '',
    tags:       document.getElementById('postTags')?.value || '',
    content,
    takeaway:   document.getElementById('postTakeaway')?.value || '',
    difficulty: document.getElementById('postDifficulty')?.value || 'Intermediate',
    editingId:  editingPostId || '',
    savedAt:    Date.now(),
  };
  localStorage.setItem('draft_post', JSON.stringify(draft));
  flashAutosave();
}

function clearDraft() {
  localStorage.removeItem('draft_post');
}

function restoreDraftIfAny() {
  const raw = localStorage.getItem('draft_post');
  if (!raw) return;
  try {
    const draft = JSON.parse(raw);
    const ageMinutes = (Date.now() - (draft.savedAt || 0)) / 60000;
    if (ageMinutes > 1440) { clearDraft(); return; } // ignore if >24h old
    // Quietly pre-fill — user will see it when they open Write view
    window.__pendingDraft = draft;
  } catch (e) { clearDraft(); }
}

function applyPendingDraft() {
  if (!window.__pendingDraft) return;
  const draft = window.__pendingDraft;
  window.__pendingDraft = null;
  document.getElementById('postTitle').value      = draft.title || '';
  document.getElementById('postCategory').value   = draft.category || '';
  document.getElementById('postTags').value       = draft.tags || '';
  document.getElementById('postContent').value    = draft.content || '';
  document.getElementById('postTakeaway').value   = draft.takeaway || '';
  document.getElementById('postDifficulty').value = draft.difficulty || 'Intermediate';
  updatePreview(); updateCharCount();
  showToast('📝 Draft restored from last session', 'info');
}

function flashAutosave() {
  const el = document.getElementById('autosaveIndicator');
  if (!el) return;
  el.classList.add('show');
  setTimeout(() => el.classList.remove('show'), 2000);
}

// ─── Ctrl+S to Save ───────────────────────────────
document.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.key === 's') {
    const writeView = document.getElementById('viewWrite');
    if (writeView?.classList.contains('active')) {
      e.preventDefault();
      document.querySelector('.editor-form')?.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
    }
  }
});

// ─── Editor Helpers ───────────────────────────────
function switchTab(tab) {
  document.getElementById('tabWrite').classList.toggle('active', tab === 'write');
  document.getElementById('tabPreview').classList.toggle('active', tab === 'preview');
  document.getElementById('postContent').style.display   = tab === 'write'   ? 'block' : 'none';
  const preview = document.getElementById('editorPreview');
  preview.classList.toggle('show', tab === 'preview');
  if (tab === 'preview') updatePreview();

  // Apply pending draft when write view becomes active
  if (tab === 'write') applyPendingDraft();
}
window.switchTab = switchTab;

function updatePreview() {
  const content = document.getElementById('postContent').value;
  document.getElementById('editorPreview').innerHTML = parseMarkdown(content);
}

function updateCharCount() {
  const val = document.getElementById('postContent').value;
  document.getElementById('charCounter').textContent = `${val.length} chars · ${wordCount(val)} words`;
}
window.updateCharCount = updateCharCount;

function insertMd(before, after) {
  const ta    = document.getElementById('postContent');
  const start = ta.selectionStart, end = ta.selectionEnd;
  const selected = ta.value.slice(start, end);
  ta.value = ta.value.slice(0, start) + before + selected + after + ta.value.slice(end);
  ta.selectionStart = start + before.length;
  ta.selectionEnd   = start + before.length + selected.length;
  ta.focus(); updatePreview(); updateCharCount();
}
window.insertMd = insertMd;

function insertMdPrefix(prefix) {
  const ta        = document.getElementById('postContent');
  const start     = ta.selectionStart;
  const lineStart = ta.value.lastIndexOf('\n', start - 1) + 1;
  ta.value        = ta.value.slice(0, lineStart) + prefix + ta.value.slice(lineStart);
  ta.selectionStart = ta.selectionEnd = lineStart + prefix.length;
  ta.focus(); updatePreview(); updateCharCount();
}
window.insertMdPrefix = insertMdPrefix;

// ─── Stats View ───────────────────────────────────
function renderHeatmap() {
  const grid = document.getElementById('heatmapGrid');
  if (!grid) return;

  const dayCounts = {};
  allPosts.forEach(p => {
    const d = dateStr(p.createdAt);
    if (d) dayCounts[d] = (dayCounts[d] || 0) + 1;
  });

  // Build month labels
  const monthLabels = [];
  let lastMonth = '';
  const days90 = [];
  for (let i = 89; i >= 0; i--) {
    const d     = dayOffset(-i);
    const month = new Date(d).toLocaleString('en', { month: 'short' });
    days90.push({ date: d, month });
    if (month !== lastMonth) { monthLabels.push({ month, idx: 89 - i }); lastMonth = month; }
  }

  // Render month labels row
  let monthHtml = '<div class="heatmap-months">';
  let lastIdx = 0;
  monthLabels.forEach(({ month, idx }) => {
    const gap = idx - lastIdx;
    monthHtml += `<div class="heatmap-month-label" style="margin-left:${gap * 18}px">${month}</div>`;
    lastIdx = idx;
  });
  monthHtml += '</div>';

  // Render cells
  let cellsHtml = '<div class="heatmap-grid" id="heatmapCells">';
  days90.forEach(({ date }) => {
    const count = dayCounts[date] || 0;
    const level = count === 0 ? 0 : count === 1 ? 1 : count === 2 ? 2 : count <= 4 ? 3 : 4;
    cellsHtml += `<div class="heatmap-cell level-${level}" title="${date}: ${count} post${count !== 1 ? 's' : ''}"></div>`;
  });
  cellsHtml += '</div>';

  // Legend
  const legendHtml = `
    <div class="heatmap-legend">
      <span>Less</span>
      <div class="heatmap-legend-cell" style="background:var(--bg-secondary)"></div>
      <div class="heatmap-legend-cell" style="background:rgba(0,212,255,0.2)"></div>
      <div class="heatmap-legend-cell" style="background:rgba(0,212,255,0.5)"></div>
      <div class="heatmap-legend-cell" style="background:rgba(0,212,255,0.8)"></div>
      <div class="heatmap-legend-cell" style="background:var(--accent-1);box-shadow:0 0 6px var(--accent-1)"></div>
      <span>More</span>
    </div>`;

  grid.innerHTML = monthHtml + cellsHtml + legendHtml;
}

function renderCategoryBreakdown() {
  const counts = {};
  allPosts.forEach(p => { if (p.category) counts[p.category] = (counts[p.category] || 0) + 1; });
  const container = document.getElementById('categoryBreakdown');
  if (!container) return;

  const entries = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  if (!entries.length) { container.innerHTML = '<p style="color:var(--text-muted);">No posts yet.</p>'; return; }

  container.innerHTML = entries.map(([cat, count]) => `
    <div class="stat-card" style="text-align:left;display:flex;align-items:center;justify-content:space-between;gap:12px;">
      <div>
        <span class="post-category ${categoryClass(cat)}">${cat}</span>
        <div style="margin-top:12px;color:var(--text-secondary);font-size:0.85rem;">${count} post${count !== 1 ? 's' : ''}</div>
      </div>
      <div style="font-size:2rem;font-weight:800;background:var(--grad-main);-webkit-background-clip:text;-webkit-text-fill-color:transparent;background-clip:text;">${count}</div>
    </div>
  `).join('');
}

// ─── Typewriter Effect ────────────────────────────
function startTypewriter() {
  const el     = document.getElementById('typewriterText');
  const cursor = document.getElementById('typewriterCursor');
  if (!el) return;

  const phrases = ['You Conquer Daily', 'Every Day Counts', 'Skills Compound', 'You Level Up'];
  let phraseIdx = 0, charIdx = 0, deleting = false;

  function tick() {
    const phrase = phrases[phraseIdx];
    if (!deleting) {
      el.textContent = phrase.slice(0, charIdx + 1);
      charIdx++;
      if (charIdx === phrase.length) {
        deleting = true;
        setTimeout(tick, 2200); // pause before deleting
        return;
      }
      setTimeout(tick, 80);
    } else {
      el.textContent = phrase.slice(0, charIdx - 1);
      charIdx--;
      if (charIdx === 0) {
        deleting   = false;
        phraseIdx  = (phraseIdx + 1) % phrases.length;
        setTimeout(tick, 400);
        return;
      }
      setTimeout(tick, 45);
    }
  }
  tick();
}

// ─── Mobile Nav Toggle ────────────────────────────
function toggleMobileNav() {
  const btn     = document.getElementById('hamburgerBtn');
  const overlay = document.getElementById('mobileNavOverlay');
  const drawer  = document.getElementById('mobileNavDrawer');
  const isOpen  = drawer.classList.contains('open');

  if (isOpen) {
    drawer.classList.remove('open');
    overlay.classList.remove('open');
    btn.classList.remove('open');
    document.body.style.overflow = '';
  } else {
    drawer.classList.add('open');
    overlay.classList.add('open');
    btn.classList.add('open');
    document.body.style.overflow = 'hidden';
  }
}
window.toggleMobileNav = toggleMobileNav;

// ─── Theme Toggle ─────────────────────────────────
function toggleTheme(forceLight = null) {
  if (forceLight === true) { isLightMode = true; }
  else { isLightMode = !isLightMode; }

  document.body.classList.toggle('light', isLightMode);
  document.getElementById('themeToggle').textContent = isLightMode ? '☀️' : '🌙';
  localStorage.setItem('theme', isLightMode ? 'light' : 'dark');
}
window.toggleTheme = toggleTheme;

// ─── Export ───────────────────────────────────────
function toggleExportMenu() {
  document.getElementById('exportMenu').classList.toggle('open');
}
window.toggleExportMenu = toggleExportMenu;

document.addEventListener('click', e => {
  if (!e.target.closest('.dropdown-wrap')) {
    document.getElementById('exportMenu')?.classList.remove('open');
  }
  // Close delete modal on overlay click
  if (e.target.id === 'deleteModal') closeDeleteModal();
});

function exportJSON() {
  const data = allPosts.map(p => ({
    title: p.title, category: p.category, tags: p.tags,
    content: p.content, takeaway: p.takeaway, difficulty: p.difficulty,
    createdAt: dateStr(p.createdAt)
  }));
  downloadFile('cyberlog-posts.json', JSON.stringify(data, null, 2), 'application/json');
  showToast('Exported as JSON!', 'success');
  toggleExportMenu();
}
window.exportJSON = exportJSON;

function exportMarkdown() {
  const md = allPosts.map(p => {
    const tags = (p.tags || []).map(t => `#${t}`).join(' ');
    return `# ${p.title}\n\n**Category:** ${p.category}  \n**Date:** ${dateStr(p.createdAt)}  \n**Tags:** ${tags}\n\n${p.takeaway ? `> 💡 ${p.takeaway}\n\n` : ''}${p.content}\n\n---\n`;
  }).join('\n');
  downloadFile('cyberlog-posts.md', md, 'text/markdown');
  showToast('Exported as Markdown!', 'success');
  toggleExportMenu();
}
window.exportMarkdown = exportMarkdown;

function downloadFile(name, content, type) {
  const a  = document.createElement('a');
  a.href   = URL.createObjectURL(new Blob([content], { type }));
  a.download = name; a.click();
}

// ─── Markdown Parser (lightweight) ───────────────
function parseMarkdown(md) {
  if (!md) return '';
  let html = escHtml(md);

  html = html.replace(/```(\w*)\n?([\s\S]*?)```/g, (_, lang, code) =>
    `<pre><code>${code.trim()}</code></pre>`);

  html = html.replace(/^### (.+)$/gm, '<h3>$1</h3>');
  html = html.replace(/^## (.+)$/gm,  '<h2>$1</h2>');
  html = html.replace(/^# (.+)$/gm,   '<h1>$1</h1>');

  html = html.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/\*(.+?)\*/g,     '<em>$1</em>');
  html = html.replace(/`([^`]+)`/g,     '<code>$1</code>');

  html = html.replace(/^&gt; (.+)$/gm, '<blockquote>$1</blockquote>');
  html = html.replace(/\[(.+?)\]\((.+?)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  html = html.replace(/^---$/gm, '<hr>');
  html = html.replace(/^\- (.+)$/gm, '<li>$1</li>');
  html = html.replace(/(<li>.*<\/li>)/gs, '<ul>$1</ul>');
  html = html.replace(/<\/ul>\s*<ul>/g, '');
  html = html.replace(/^\d+\. (.+)$/gm, '<li>$1</li>');

  html = html.split(/\n{2,}/).map(block => {
    block = block.trim();
    if (!block) return '';
    if (/^<(h[1-6]|ul|ol|li|pre|blockquote|hr)/.test(block)) return block;
    return `<p>${block.replace(/\n/g, '<br>')}</p>`;
  }).join('\n');

  return html;
}

// ─── Utility ─────────────────────────────────────
function escHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function escRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function stripMd(s) {
  return s.replace(/```[\s\S]*?```/g, '').replace(/[#*`_\[\]()\-!>]/g, '').replace(/\n/g, ' ').trim();
}

function wordCount(s) {
  return s.trim().split(/\s+/).filter(Boolean).length;
}

function dateStr(ts) {
  if (!ts) return '';
  const d = ts.toDate ? ts.toDate() : new Date(ts);
  return d.toISOString().slice(0, 10);
}

function todayStr() {
  return new Date().toISOString().slice(0, 10);
}

function dayOffset(n) {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return d.toISOString().slice(0, 10);
}

function prevDay(dateStr) {
  const d = new Date(dateStr);
  d.setDate(d.getDate() - 1);
  return d.toISOString().slice(0, 10);
}

function formatDate(ts) {
  if (!ts) return '';
  const d = ts.toDate ? ts.toDate() : new Date(ts);
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

function setText(id, val) {
  const el = document.getElementById(id);
  if (el) el.textContent = val;
}

function emptyState(icon, title, msg) {
  return `<div class="empty-state" style="grid-column:1/-1;">
    <div class="empty-icon">${icon}</div>
    <h3>${title}</h3>
    <p>${msg}</p>
  </div>`;
}

function categoryClass(cat) {
  const map = {
    'Network Security':  'cat-network',
    'Malware Analysis':  'cat-malware',
    'Web Security':      'cat-web',
    'Cryptography':      'cat-cryptography',
    'OSINT':             'cat-osint',
    'Digital Forensics': 'cat-forensics',
    'Tools & Setup':     'cat-tools',
    'CTF':               'cat-ctf',
    'Linux & OS':        'cat-linux',
    'Other':             'cat-other',
  };
  return map[cat] || 'cat-other';
}

function difficultyBadge(d) {
  const icons = { Beginner: '🟢', Intermediate: '🟡', Advanced: '🔴' };
  return `${icons[d] || '🟡'} ${d || 'Intermediate'}`;
}

// ─── Toast ────────────────────────────────────────
function showToast(msg, type = 'info') {
  const icons = { success: '✅', error: '❌', info: 'ℹ️' };
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.innerHTML = `<span class="toast-icon">${icons[type]}</span><span>${msg}</span>`;
  document.getElementById('toastContainer').appendChild(toast);
  setTimeout(() => toast.remove(), 3500);
}

// ─── Steganography Sandbox ─────────────────────────
let steganoEncodeFile = null;
let steganoDecodeFile = null;
let steganoEncodeImgData = null;
let steganoDecodeImgData = null;

function switchSteganoTab(tab) {
  document.getElementById('tabSteganoEncode').classList.toggle('active', tab === 'encode');
  document.getElementById('tabSteganoDecode').classList.toggle('active', tab === 'decode');
  document.getElementById('panelSteganoEncode').style.display = tab === 'encode' ? 'block' : 'none';
  document.getElementById('panelSteganoDecode').style.display = tab === 'decode' ? 'block' : 'none';
}
window.switchSteganoTab = switchSteganoTab;

function encodeLSB(imageData, text) {
  const data = imageData.data;
  const encoder = new TextEncoder();
  const textBytes = encoder.encode(text);
  
  const bits = [];
  for (let i = 0; i <= textBytes.length; i++) {
    const byte = (i === textBytes.length) ? 0 : textBytes[i];
    for (let bitShift = 7; bitShift >= 0; bitShift--) {
      bits.push((byte >> bitShift) & 1);
    }
  }

  if (bits.length > (data.length / 4) * 3) {
    throw new Error('Image is too small to contain this message!');
  }

  let bitIdx = 0;
  for (let i = 0; i < data.length; i += 4) {
    for (let channel = 0; channel < 3; channel++) {
      if (bitIdx < bits.length) {
        data[i + channel] = (data[i + channel] & 0xFE) | bits[bitIdx];
        bitIdx++;
      } else {
        break;
      }
    }
    if (bitIdx >= bits.length) break;
  }
}

function decodeLSB(imageData) {
  const data = imageData.data;
  const bytes = [];
  let currentByte = 0;
  let bitCount = 0;

  for (let i = 0; i < data.length; i += 4) {
    for (let channel = 0; channel < 3; channel++) {
      const bit = data[i + channel] & 1;
      currentByte = (currentByte << 1) | bit;
      bitCount++;

      if (bitCount === 8) {
        if (currentByte === 0) {
          return new TextDecoder().decode(new Uint8Array(bytes));
        }
        bytes.push(currentByte);
        currentByte = 0;
        bitCount = 0;
      }
    }
  }
  
  try {
    return new TextDecoder().decode(new Uint8Array(bytes));
  } catch (e) {
    return "Error: Could not decode message. The image might not contain a hidden message or it might be corrupted.";
  }
}

function initSteganoDragAndDrop() {
  const encodeZone = document.getElementById('steganoEncodeDropzone');
  const decodeZone = document.getElementById('steganoDecodeDropzone');

  if (encodeZone) {
    ['dragenter', 'dragover'].forEach(eventName => {
      encodeZone.addEventListener(eventName, (e) => {
        e.preventDefault();
        encodeZone.classList.add('drag-over');
      }, false);
    });

    ['dragleave', 'drop'].forEach(eventName => {
      encodeZone.addEventListener(eventName, (e) => {
        e.preventDefault();
        encodeZone.classList.remove('drag-over');
      }, false);
    });

    encodeZone.addEventListener('drop', (e) => {
      const dt = e.dataTransfer;
      const files = dt.files;
      if (files.length) handleSteganoEncodeFile(files[0]);
    }, false);
  }

  if (decodeZone) {
    ['dragenter', 'dragover'].forEach(eventName => {
      decodeZone.addEventListener(eventName, (e) => {
        e.preventDefault();
        decodeZone.classList.add('drag-over');
      }, false);
    });

    ['dragleave', 'drop'].forEach(eventName => {
      decodeZone.addEventListener(eventName, (e) => {
        e.preventDefault();
        decodeZone.classList.remove('drag-over');
      }, false);
    });

    decodeZone.addEventListener('drop', (e) => {
      const dt = e.dataTransfer;
      const files = dt.files;
      if (files.length) handleSteganoDecodeFile(files[0]);
    }, false);
  }
}

function handleSteganoEncodeFile(file) {
  if (!file) return;
  if (!file.type.startsWith('image/')) {
    showToast('Please upload an image file.', 'error');
    return;
  }

  steganoEncodeFile = file;
  
  document.getElementById('steganoEncodeFileName').textContent = file.name;
  document.getElementById('steganoEncodeFileSize').textContent = formatBytes(file.size);

  const reader = new FileReader();
  reader.onload = function(e) {
    const img = new Image();
    img.onload = function() {
      const capBytes = Math.floor((img.width * img.height * 3) / 8) - 1;
      
      document.getElementById('steganoEncodeDimensions').textContent = `${img.width} × ${img.height} px`;
      document.getElementById('steganoEncodeCapacity').textContent = `Max Capacity: ${capBytes.toLocaleString()} chars`;
      
      document.getElementById('steganoEncodePreviewImg').src = e.target.result;
      document.getElementById('steganoEncodePreviewContainer').style.display = 'block';
      
      steganoEncodeImgData = { img, capBytes };
      updateSteganoMessageLen();
    };
    img.src = e.target.result;
  };
  reader.readAsDataURL(file);
}
window.handleSteganoEncodeFile = handleSteganoEncodeFile;

function clearSteganoEncode() {
  steganoEncodeFile = null;
  steganoEncodeImgData = null;
  document.getElementById('steganoEncodeInput').value = '';
  document.getElementById('steganoEncodePreviewContainer').style.display = 'none';
  document.getElementById('steganoEncodePreviewImg').src = '';
  updateSteganoMessageLen();
}
window.clearSteganoEncode = clearSteganoEncode;

function updateSteganoMessageLen() {
  const msg = document.getElementById('steganoSecretMessage').value;
  const len = new TextEncoder().encode(msg).length;
  document.getElementById('steganoMessageLen').textContent = `${len} bytes / chars`;

  const status = document.getElementById('steganoCapacityStatus');
  if (steganoEncodeImgData) {
    const cap = steganoEncodeImgData.capBytes;
    if (len > cap) {
      status.textContent = '⚠️ Message is too long!';
      status.style.color = 'var(--accent-danger)';
    } else {
      status.textContent = `${cap - len} bytes remaining`;
      status.style.color = 'var(--text-muted)';
    }
  } else {
    status.textContent = 'Upload an image to see capacity';
    status.style.color = 'var(--text-muted)';
  }
}
window.updateSteganoMessageLen = updateSteganoMessageLen;

async function processSteganoEncode() {
  if (!steganoEncodeFile || !steganoEncodeImgData) {
    showToast('Please upload a carrier image first.', 'error');
    return;
  }

  const secretMessage = document.getElementById('steganoSecretMessage').value.trim();
  if (!secretMessage) {
    showToast('Please enter a secret message to hide.', 'error');
    return;
  }

  const msgBytes = new TextEncoder().encode(secretMessage).length;
  if (msgBytes > steganoEncodeImgData.capBytes) {
    showToast('The secret message is too long for the selected image.', 'error');
    return;
  }

  showToast('Encoding message...', 'info');

  setTimeout(() => {
    try {
      const { img } = steganoEncodeImgData;
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0);
      
      const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      encodeLSB(imgData, secretMessage);
      ctx.putImageData(imgData, 0, 0);

      const dataUrl = canvas.toDataURL('image/png');
      const filename = steganoEncodeFile.name.replace(/\.[^/.]+$/, "") + '_encoded.png';
      
      const a = document.createElement('a');
      a.href = dataUrl;
      a.download = filename;
      a.click();

      showToast('Encoded PNG downloaded successfully! 🔐', 'success');
    } catch (err) {
      showToast('Error during encoding: ' + err.message, 'error');
    }
  }, 100);
}
window.processSteganoEncode = processSteganoEncode;

function handleSteganoDecodeFile(file) {
  if (!file) return;
  if (file.type !== 'image/png' && !file.name.endsWith('.png')) {
    showToast('Please upload a lossless PNG image. JPEGs compress pixels and destroy the hidden data.', 'error');
    return;
  }

  steganoDecodeFile = file;

  document.getElementById('steganoDecodeFileName').textContent = file.name;
  document.getElementById('steganoDecodeFileSize').textContent = formatBytes(file.size);

  const reader = new FileReader();
  reader.onload = function(e) {
    const img = new Image();
    img.onload = function() {
      document.getElementById('steganoDecodeDimensions').textContent = `${img.width} × ${img.height} px`;
      document.getElementById('steganoDecodePreviewImg').src = e.target.result;
      document.getElementById('steganoDecodePreviewContainer').style.display = 'block';
      
      steganoDecodeImgData = { img };
    };
    img.src = e.target.result;
  };
  reader.readAsDataURL(file);
}
window.handleSteganoDecodeFile = handleSteganoDecodeFile;

function clearSteganoDecode() {
  steganoDecodeFile = null;
  steganoDecodeImgData = null;
  document.getElementById('steganoDecodeInput').value = '';
  document.getElementById('steganoDecodePreviewContainer').style.display = 'none';
  document.getElementById('steganoDecodePreviewImg').src = '';
  document.getElementById('steganoDecodedOutput').value = '';
}
window.clearSteganoDecode = clearSteganoDecode;

async function processSteganoDecode() {
  if (!steganoDecodeFile || !steganoDecodeImgData) {
    showToast('Please upload an encoded PNG image first.', 'error');
    return;
  }

  showToast('Extracting hidden message...', 'info');

  setTimeout(() => {
    try {
      const { img } = steganoDecodeImgData;
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;

      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0);

      const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const decodedText = decodeLSB(imgData);

      const outputArea = document.getElementById('steganoDecodedOutput');
      if (decodedText && decodedText.trim()) {
        outputArea.value = decodedText;
        showToast('Secret message extracted! 🔎', 'success');
      } else {
        outputArea.value = 'No hidden message detected, or message could not be decoded. Make sure you upload an uncompressed, original encoded PNG.';
        showToast('No secret message found.', 'info');
      }
    } catch (err) {
      showToast('Error during decoding: ' + err.message, 'error');
    }
  }, 100);
}
window.processSteganoDecode = processSteganoDecode;

function copySteganoDecoded() {
  const text = document.getElementById('steganoDecodedOutput').value;
  if (!text) {
    showToast('Nothing to copy.', 'error');
    return;
  }

  navigator.clipboard.writeText(text).then(() => {
    showToast('Copied to clipboard!', 'success');
  }).catch(() => {
    showToast('Failed to copy text.', 'error');
  });
}
window.copySteganoDecoded = copySteganoDecoded;

function formatBytes(bytes) {
  if (bytes === 0) return '0 Bytes';
  const k = 1024;
  const sizes = ['Bytes', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
}

// ─── Boot ─────────────────────────────────────────
window.addEventListener('load', () => {
  const yr = document.getElementById('footerYear');
  if (yr) yr.textContent = '© ' + new Date().getFullYear();

  initSteganoDragAndDrop();

  setTimeout(tryAutoConnect, 300);
});
