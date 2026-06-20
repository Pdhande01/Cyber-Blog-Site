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

    // Store config
    localStorage.setItem('fb_config', JSON.stringify({ apiKey, authDomain, projectId }));
    launchApp();
  } catch (e) {
    showToast('Firebase connection failed: ' + e.message, 'error');
  }
}
window.connectFirebase = connectFirebase;

// ─── Auto-connect from stored config ─────────────
async function tryAutoConnect() {
  const stored = localStorage.getItem('fb_config');
  if (!stored) return;

  try {
    const cfg = JSON.parse(stored);
    const { initializeApp, getFirestore } = window.__fbModules;
    const app = initializeApp(cfg);
    db = getFirestore(app);
    launchApp();
  } catch (e) {
    localStorage.removeItem('fb_config');
  }
}

// ─── Launch App ──────────────────────────────────
async function launchApp() {
  document.getElementById('setupOverlay').style.display = 'none';
  document.getElementById('app').style.display = 'block';
  await loadPosts();
  renderHome();
  renderHeatmap();

  // Theme
  if (localStorage.getItem('theme') === 'light') toggleTheme(true);
}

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
    // Might be first run — no posts yet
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
  document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
  document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));

  document.getElementById('view' + capitalize(name)).classList.add('active');

  const navMap = { home: 'navHome', posts: 'navPosts', stats: 'navStats' };
  if (navMap[name]) document.getElementById(navMap[name]).classList.add('active');

  if (name !== 'detail') lastView = name;

  if (name === 'home') renderHome();
  if (name === 'posts') renderAllPosts();
  if (name === 'stats') { renderStats(); renderHeatmap(); }
  if (name === 'write') {
    editingPostId = null;
    document.getElementById('editPostId').value = '';
    document.getElementById('editorTitle').textContent = '✍️ New Knowledge Entry';
    document.getElementById('editorSubtitle').textContent = "Document what you learned today — be detailed, future-you will thank you.";
    document.getElementById('deletePostBtn').style.display = 'none';
    document.getElementById('submitPostBtn').textContent = '💾 Save Post';
    clearForm();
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
  grid.innerHTML = recent.length ? recent.map(renderPostCard).join('') : emptyState('✍️', "No posts yet", "Start your learning journey — write your first entry!");
}

function renderStats() {
  const totalPosts = allPosts.length;
  const totalWords = allPosts.reduce((acc, p) => acc + wordCount(p.content || ''), 0);
  const cats = new Set(allPosts.map(p => p.category).filter(Boolean));
  const days = new Set(allPosts.map(p => dateStr(p.createdAt)).filter(Boolean));

  setText('statPosts', totalPosts.toLocaleString());
  setText('statWords', totalWords >= 1000 ? (totalWords / 1000).toFixed(1) + 'k' : totalWords.toString());
  setText('statCategories', cats.size.toString());
  setText('statDays', days.size.toString());
}

function renderStreak() {
  const days = allPosts.map(p => dateStr(p.createdAt)).filter(Boolean);
  const uniqueDays = [...new Set(days)].sort().reverse();

  let streak = 0;
  let check = todayStr();
  for (const d of uniqueDays) {
    if (d === check) { streak++; check = prevDay(check); }
    else break;
  }

  setText('streakCount', streak.toString());

  // Last 7 days dots
  const dots = document.getElementById('streakDots');
  dots.innerHTML = '';
  for (let i = 6; i >= 0; i--) {
    const d = dayOffset(-i);
    const active = uniqueDays.includes(d);
    const dot = document.createElement('div');
    dot.className = 'streak-dot' + (active ? ' active' : '');
    dot.title = d;
    dots.appendChild(dot);
  }
}

// ─── All Posts Render ─────────────────────────────
function renderAllPosts() {
  const grid = document.getElementById('allPostsGrid');
  const search = (document.getElementById('searchInput')?.value || '').toLowerCase();

  let posts = allPosts;
  if (activeCategory !== 'all') posts = posts.filter(p => p.category === activeCategory);
  if (search) posts = posts.filter(p =>
    (p.title || '').toLowerCase().includes(search) ||
    (p.content || '').toLowerCase().includes(search) ||
    (p.tags || []).some(t => t.toLowerCase().includes(search))
  );

  filteredPosts = posts;
  grid.innerHTML = posts.length ? posts.map(renderPostCard).join('') : emptyState('🔍', "No posts found", "Try a different search or category.");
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
function renderPostCard(post) {
  const catClass = categoryClass(post.category);
  const tagsHTML = (post.tags || []).slice(0, 4).map(t => `<span class="tag">#${t}</span>`).join('');
  const words = wordCount(post.content || '');
  const readMin = Math.max(1, Math.ceil(words / 200));
  const difficulty = post.difficulty || 'Intermediate';
  const diffIcon = { Beginner: '🟢', Intermediate: '🟡', Advanced: '🔴' }[difficulty] || '🟡';
  const dateDisplay = formatDate(post.createdAt);

  return `
  <div class="post-card" onclick="openPost('${post.id}')">
    <div class="post-card-header">
      <span class="post-category ${catClass}">${post.category || 'Other'}</span>
      <span class="post-date">${dateDisplay}</span>
    </div>
    <div class="post-title">${escHtml(post.title || '')}</div>
    ${post.takeaway ? `<div class="post-excerpt">💡 ${escHtml(post.takeaway)}</div>` : `<div class="post-excerpt">${escHtml(stripMd(post.content || '').slice(0, 160))}…</div>`}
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

// ─── Post Detail ──────────────────────────────────
function openPost(id) {
  const post = allPosts.find(p => p.id === id);
  if (!post) return;

  const catClass = categoryClass(post.category);
  const tagsHTML = (post.tags || []).map(t => `<span class="tag">#${t}</span>`).join('');
  const words = wordCount(post.content || '');
  const readMin = Math.max(1, Math.ceil(words / 200));

  document.getElementById('postDetailContent').innerHTML = `
    <div class="post-detail-meta">
      <span class="post-category ${catClass}">${post.category || 'Other'}</span>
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
    <div class="post-detail-actions">
      <button class="btn-primary" onclick="editPost('${post.id}')">✏️ Edit Post</button>
      <button class="btn-danger" onclick="confirmDelete('${post.id}')">🗑️ Delete</button>
    </div>
  `;

  showView('detail');
}
window.openPost = openPost;

function editPost(id) {
  const post = allPosts.find(p => p.id === id);
  if (!post) return;

  editingPostId = id;
  document.getElementById('editPostId').value = id;
  document.getElementById('postTitle').value = post.title || '';
  document.getElementById('postCategory').value = post.category || '';
  document.getElementById('postTags').value = (post.tags || []).join(', ');
  document.getElementById('postContent').value = post.content || '';
  document.getElementById('postTakeaway').value = post.takeaway || '';
  document.getElementById('postDifficulty').value = post.difficulty || 'Intermediate';
  document.getElementById('editorTitle').textContent = '✏️ Edit Entry';
  document.getElementById('editorSubtitle').textContent = 'Update your knowledge entry below.';
  document.getElementById('deletePostBtn').style.display = 'inline-flex';
  document.getElementById('submitPostBtn').textContent = '💾 Update Post';

  updatePreview(); updateCharCount();
  showView('write');
}
window.editPost = editPost;

// ─── Save Post ────────────────────────────────────
async function savePost(e) {
  e.preventDefault();
  const submitBtn = document.getElementById('submitPostBtn');
  submitBtn.disabled = true;
  submitBtn.textContent = '⏳ Saving…';

  const rawTags = document.getElementById('postTags').value;
  const tags = rawTags.split(',').map(t => t.trim().toLowerCase()).filter(Boolean);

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
      showToast('Post saved successfully!', 'success');
    }

    await loadPosts();
    clearForm();
    showView('home');
  } catch (err) {
    showToast('Error saving post: ' + err.message, 'error');
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = '💾 Save Post';
  }
}
window.savePost = savePost;

async function confirmDelete(id) {
  if (!confirm('Are you sure you want to delete this post? This cannot be undone.')) return;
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
window.confirmDelete = confirmDelete;

async function deleteCurrentPost() {
  const id = document.getElementById('editPostId').value;
  if (!id) return;
  await confirmDelete(id);
}
window.deleteCurrentPost = deleteCurrentPost;

function cancelEdit() { clearForm(); showView('home'); }
window.cancelEdit = cancelEdit;

function clearForm() {
  document.getElementById('postTitle').value = '';
  document.getElementById('postCategory').value = '';
  document.getElementById('postTags').value = '';
  document.getElementById('postContent').value = '';
  document.getElementById('postTakeaway').value = '';
  document.getElementById('postDifficulty').value = 'Intermediate';
  document.getElementById('editPostId').value = '';
  editingPostId = null;
  updatePreview(); updateCharCount();
  switchTab('write');
}

// ─── Editor Helpers ───────────────────────────────
function switchTab(tab) {
  document.getElementById('tabWrite').classList.toggle('active', tab === 'write');
  document.getElementById('tabPreview').classList.toggle('active', tab === 'preview');
  document.getElementById('postContent').style.display = tab === 'write' ? 'block' : 'none';
  const preview = document.getElementById('editorPreview');
  preview.classList.toggle('show', tab === 'preview');
  if (tab === 'preview') updatePreview();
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
  const ta = document.getElementById('postContent');
  const start = ta.selectionStart, end = ta.selectionEnd;
  const selected = ta.value.slice(start, end);
  ta.value = ta.value.slice(0, start) + before + selected + after + ta.value.slice(end);
  ta.selectionStart = start + before.length;
  ta.selectionEnd   = start + before.length + selected.length;
  ta.focus(); updatePreview(); updateCharCount();
}
window.insertMd = insertMd;

function insertMdPrefix(prefix) {
  const ta = document.getElementById('postContent');
  const start = ta.selectionStart;
  const lineStart = ta.value.lastIndexOf('\n', start - 1) + 1;
  ta.value = ta.value.slice(0, lineStart) + prefix + ta.value.slice(lineStart);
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

  grid.innerHTML = '';
  for (let i = 89; i >= 0; i--) {
    const d = dayOffset(-i);
    const count = dayCounts[d] || 0;
    const level = count === 0 ? 0 : count === 1 ? 1 : count === 2 ? 2 : count <= 4 ? 3 : 4;
    const cell = document.createElement('div');
    cell.className = `heatmap-cell level-${level}`;
    cell.title = `${d}: ${count} post${count !== 1 ? 's' : ''}`;
    grid.appendChild(cell);
  }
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

function renderStats2() {
  renderStats();
  renderCategoryBreakdown();
}

// Patch showView to also call renderStats2 for stats
const _origShowView = showView;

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
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([content], { type }));
  a.download = name; a.click();
}

// ─── Markdown Parser (lightweight) ───────────────
function parseMarkdown(md) {
  if (!md) return '';
  let html = escHtml(md);

  // Code blocks
  html = html.replace(/```(\w*)\n?([\s\S]*?)```/g, (_, lang, code) =>
    `<pre><code>${code.trim()}</code></pre>`);

  // Headings
  html = html.replace(/^### (.+)$/gm, '<h3>$1</h3>');
  html = html.replace(/^## (.+)$/gm, '<h2>$1</h2>');
  html = html.replace(/^# (.+)$/gm, '<h1>$1</h1>');

  // Bold, italic, inline code
  html = html.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/\*(.+?)\*/g, '<em>$1</em>');
  html = html.replace(/`([^`]+)`/g, '<code>$1</code>');

  // Blockquotes
  html = html.replace(/^&gt; (.+)$/gm, '<blockquote>$1</blockquote>');

  // Links
  html = html.replace(/\[(.+?)\]\((.+?)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');

  // HR
  html = html.replace(/^---$/gm, '<hr>');

  // Lists
  html = html.replace(/^\- (.+)$/gm, '<li>$1</li>');
  html = html.replace(/(<li>.*<\/li>)/gs, '<ul>$1</ul>');
  html = html.replace(/<\/ul>\s*<ul>/g, '');

  // Numbered lists
  html = html.replace(/^\d+\. (.+)$/gm, '<li>$1</li>');

  // Paragraphs (double newline → <p>)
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

function stripMd(s) {
  return s.replace(/```[\s\S]*?```/g, '').replace(/[#*`_\[\]()>!-]/g, '').replace(/\n/g, ' ').trim();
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
    'Network Security': 'cat-network',
    'Malware Analysis': 'cat-malware',
    'Web Security': 'cat-web',
    'Cryptography': 'cat-cryptography',
    'OSINT': 'cat-osint',
    'Digital Forensics': 'cat-forensics',
    'Tools & Setup': 'cat-tools',
    'CTF': 'cat-ctf',
    'Linux & OS': 'cat-linux',
    'Other': 'cat-other',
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

// Override showView to hook stats
const origShowView2 = window.showView;
window.showView = function(name) {
  origShowView2(name);
  if (name === 'stats') renderStats2();
};

// ─── Boot ─────────────────────────────────────────
window.addEventListener('load', () => {
  // Footer year
  const yr = document.getElementById('footerYear');
  if (yr) yr.textContent = '© ' + new Date().getFullYear();

  // Wait for Firebase module to load
  setTimeout(tryAutoConnect, 300);
});
