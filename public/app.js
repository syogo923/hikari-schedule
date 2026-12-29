/* 光ポータル Ver3.6.1 Network Edition - 当番キャラクター実装 */
/* Ver3.0 RC: code cleanup phase */
// Ver3.0β4 - Safe Refactoring
// Ver3.0β3 - Safe Refactoring
/* 光ポータル Ver3.0β2 - Safe Refactoring
   - コメント整理
   - セクション整理
   - 動作変更なし
*/

// ==========================================
// 光ポータル Ver3.0β1 リファクタリング版
// 安全なリファクタリングのみ実施
// ==========================================

'use strict';

const PORTAL_VERSION = '4.1.2';

const API = {
  projects: '/api/projects',
  masters: '/api/masters',
  excel: '/api/excel-import',
  backup: '/api/backup-center',
  materials: '/api/materials'
};

const STORAGE_ACTOR_ID = 'hikariPortal.actorEmployeeId';
const STORAGE_MATERIALS = 'hikariPortal.materialMasters.v1';
const STORAGE_ASSIGNEE_PROGRESS = 'hikariPortal.assigneeProgress.v1';
const STORAGE_TRASH = 'hikariPortal.projectTrash.v1';
const STORAGE_PROJECT_LIFECYCLE = 'hikariPortal.projectLifecycle.v1';
const STORAGE_INTERNAL_SCHEDULES = 'hikariPortal.internalSchedules.v1';
const STORAGE_STICKY_NOTES = 'hikariPortal.stickyNotes.v1';
const SHARED_PORTAL_SHIP_NO = 'SYS.PORTAL';
const SHARED_PORTAL_CLIENT = '__HIKARI_PORTAL_SHARED_STATE__';
const SHARED_PORTAL_SPEC = 'HIKARI_PORTAL_SHARED_STATE_V1';
const STATUS_SHARED_SHIP_NO = 'SYS.PORTAL.STATUS';
const STATUS_SHARED_CLIENT = '__HIKARI_PORTAL_STATUS_STATE__';
const STATUS_SHARED_SPEC = 'HIKARI_PORTAL_STATUS_STATE_V1';
const MATERIAL_SHARED_SHIP_NO = 'SYS.PORTAL.MATERIAL';
const MATERIAL_SHARED_CLIENT = '__HIKARI_PORTAL_MATERIAL_STATE__';
const MATERIAL_SHARED_SPEC = 'HIKARI_PORTAL_MATERIAL_STATE_V1';
const POLL_INTERVAL = 10000;
const API_TIMEOUT_MS = 15000;
const API_GET_RETRY_COUNT = 1;
const SEARCH_DEBOUNCE_MS = 160;

const S = {
  projects: [],
  masters: { employees: [], clients: [], displayNames: [], products: [] },
  month: new Date(new Date().getFullYear(), new Date().getMonth(), 1),
  q: '',
  importItems: [],
  pendingDeleteId: '',
  selectedProjectIds: new Set(),
  actorEmployeeId: localStorage.getItem(STORAGE_ACTOR_ID) || '',
  revision: '',
  history: [],
  historyLoaded: false,
  pendingRemoteUpdate: false,
  pollTimer: null,
  materials: [],
  assigneeProgress: {},
  trash: [],
  projectLifecycle: {},
  internalSchedules: [],
  stickyNotes: {},
  dutyMasters: [],
  dutyOverrides: {},
  reminderTimer: null,
  calendarMonth: new Date(new Date().getFullYear(), new Date().getMonth(), 1),
  calendarQ: '',
  calendarEmployeeId: '',
  calendarStatusFilter: '',
  deadlineEmployeeId: '',
  deadlineStatusFilter: '',
  sharedPortalProjectId: '',
  statusSharedProjectId: '',
  materialSharedProjectId: '',
  autoSyncing: false,
  sharedWritePending: 0,
  lastAutoSyncAt: ''
};

// 共有データの書き込みを直列化し、同時保存による上書きを防ぐ。
let sharedPortalWriteQueue = Promise.resolve();

const $ = id => byId(id);
const fd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const esc = value => String(value ?? '').replace(/[&<>'"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[c]));
const jp = value => value ? new Intl.DateTimeFormat('ja-JP', { month: 'numeric', day: 'numeric', weekday: 'short' }).format(new Date(`${value}T00:00:00`)) : '—';
const jpDateTime = value => value ? new Intl.DateTimeFormat('ja-JP', { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(value)) : '—';

function toast(message) {
  const node = $('toast');
  if (!node) return;
  node.textContent = message;
  node.setAttribute('role', 'status');
  node.setAttribute('aria-live', 'polite');
  node.classList.add('show');
  clearTimeout(toast.timer);
  const duration = String(message || '').length > 36 ? 4200 : 2600;
  toast.timer = setTimeout(() => node.classList.remove('show'), duration);
}

function portalConfirm({
  title = '確認', message = '', detail = '', note = '',
  confirmText = '実行する', cancelText = 'キャンセル',
  tone = 'primary', icon = '✓'
} = {}) {
  const dialog = $('portalConfirmDialog');
  if (!dialog) return Promise.resolve(window.confirm(message || title));
  const titleNode = $('portalConfirmTitle');
  const messageNode = $('portalConfirmMessage');
  const detailNode = $('portalConfirmDetail');
  const noteNode = $('portalConfirmNote');
  const iconNode = $('portalConfirmIcon');
  const okButton = $('portalConfirmOk');
  const cancelButton = $('portalConfirmCancel');
  titleNode.textContent = title;
  messageNode.textContent = message;
  detailNode.textContent = detail;
  detailNode.hidden = !detail;
  noteNode.textContent = note;
  noteNode.hidden = !note;
  iconNode.textContent = icon;
  okButton.textContent = confirmText;
  cancelButton.textContent = cancelText;
  dialog.classList.toggle('is-danger', tone === 'danger');
  dialog.classList.toggle('is-warning', tone === 'warning');
  okButton.className = tone === 'danger' ? 'danger' : 'primary';
  return new Promise(resolve => {
    let settled = false;
    const finish = result => {
      if (settled) return;
      settled = true;
      okButton.removeEventListener('click', onOk);
      cancelButton.removeEventListener('click', onCancel);
      dialog.removeEventListener('cancel', onNativeCancel);
      dialog.removeEventListener('close', onClose);
      if (dialog.open) dialog.close();
      resolve(result);
    };
    const onOk = () => finish(true);
    const onCancel = () => finish(false);
    const onNativeCancel = event => { event.preventDefault(); finish(false); };
    const onClose = () => finish(false);
    okButton.addEventListener('click', onOk);
    cancelButton.addEventListener('click', onCancel);
    dialog.addEventListener('cancel', onNativeCancel);
    dialog.addEventListener('close', onClose);
    dialog.showModal();
    requestAnimationFrame(() => okButton.focus());
  });
}

// ==========================
// Danger Confirmation Helpers
// ==========================

// ===== Danger Confirm Helpers =====
// ===== Danger Confirm Helpers =====
// ===== Danger Confirm Helpers =====
// ===== Danger Confirm Helpers =====
// ===== Danger Confirm Helpers =====
function confirmDangerAction(options) {
  return portalConfirm({
    tone: 'danger',
    icon: '！',
    ...options
  });
}

/* ===== 共通ユーティリティ ===== */

// ===== 共通ユーティリティ =====

function byId(id){ return document.getElementById(id); }
function isNil(v){ return v===null || v===undefined; }

function safeTrim(v){ return isNil(v) ? '' : String(v).trim(); }
const API_EMPTY_TEXT = '\u200B';
function stripApiEmptyText(v){ return String(v ?? '').replace(/\u200B/g, ''); }
function apiTextOrEmptyPlaceholder(v){ return safeTrim(v) || API_EMPTY_TEXT; }
async function api(url, options = {}) {
  const method = options.method || 'GET';
  const maxAttempts = method === 'GET' ? API_GET_RETRY_COUNT + 1 : 1;
  let lastError = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), API_TIMEOUT_MS);

    try {
      const response = await fetch(url, {
        method,
        headers: options.body ? { 'content-type': 'application/json' } : undefined,
        body: options.body ? JSON.stringify(options.body) : undefined,
        cache: 'no-store',
        signal: controller.signal
      });

      let data = {};
      try { data = await response.json(); } catch {}

      if (!response.ok) {
        const error = new Error(data.error || `通信に失敗しました。（${response.status}）`);
        error.status = response.status;
        throw error;
      }
      return data;
    } catch (error) {
      lastError = error;
      const retryable =
        method === 'GET' &&
        attempt < maxAttempts &&
        (error.name === 'AbortError' || !error.status || error.status >= 500);

      if (!retryable) {
        if (error.name === 'AbortError') {
          throw new Error('通信がタイムアウトしました。もう一度お試しください。');
        }
        throw error;
      }
      await new Promise(resolve => setTimeout(resolve, 250 * attempt));
    } finally {
      clearTimeout(timeoutId);
    }
  }

  throw lastError || new Error('通信に失敗しました。');
}
// ===== Common Utility Helpers =====
const activeFormSubmissions = new WeakSet();
const recentSubmissionSignatures = new Map();

function formSubmitButton(form) {
  return form?.querySelector('button[type="submit"], input[type="submit"]') || null;
}

function beginFormSubmission(form, savingText = '保存中…') {
  if (!form || activeFormSubmissions.has(form)) return null;

  activeFormSubmissions.add(form);
  const button = formSubmitButton(form);
  const state = {
    button,
    disabled: button?.disabled ?? false,
    text: button
      ? (button.tagName === 'INPUT' ? button.value : button.textContent)
      : ''
  };

  if (button) {
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    if (button.tagName === 'INPUT') button.value = savingText;
    else button.textContent = savingText;
  }

  return state;
}

function endFormSubmission(form, state) {
  if (state?.button) {
    state.button.disabled = state.disabled;
    state.button.removeAttribute('aria-busy');
    if (state.button.tagName === 'INPUT') state.button.value = state.text;
    else state.button.textContent = state.text;
  }
  if (form) activeFormSubmissions.delete(form);
}

function isRecentDuplicateSubmission(key, windowMs = 3000) {
  const now = Date.now();
  const previous = recentSubmissionSignatures.get(key) || 0;

  for (const [storedKey, timestamp] of recentSubmissionSignatures.entries()) {
    if (now - timestamp > Math.max(windowMs, 10000)) {
      recentSubmissionSignatures.delete(storedKey);
    }
  }

  if (previous && now - previous < windowMs) return true;
  recentSubmissionSignatures.set(key, now);
  return false;
}


function debounce(fn, wait = SEARCH_DEBOUNCE_MS) {
  let timer = null;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), wait);
  };
}

function isBlank(v){ return safeTrim(v)===''; }
function isPresent(v){ return !isBlank(v); }
function coalesce(v, fallback){ return isNil(v) ? fallback : v; }


function isScheduleMemoSharedProject(project) {
  return project?.shipNo === SHARED_PORTAL_SHIP_NO &&
    (project?.client === SHARED_PORTAL_CLIENT || project?.spec === SHARED_PORTAL_SPEC);
}

function isStatusSharedProject(project) {
  return project?.shipNo === STATUS_SHARED_SHIP_NO &&
    (project?.client === STATUS_SHARED_CLIENT || project?.spec === STATUS_SHARED_SPEC);
}


function isMaterialSharedProject(project) {
  return project?.shipNo === MATERIAL_SHARED_SHIP_NO &&
    (
      project?.client === MATERIAL_SHARED_CLIENT ||
      project?.spec === MATERIAL_SHARED_SPEC
    );
}

function isSharedPortalProject(project) {
  return isScheduleMemoSharedProject(project) ||
    isStatusSharedProject(project) ||
    isMaterialSharedProject(project);
}

function parseSharedPortalState(project) {
  if (!project) return null;
  try {
    const parsed = JSON.parse(String(project.notes || '{}'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}


function applySharedPortalState(project) {
  const state = parseSharedPortalState(project);
  if (!state) return false;
  S.sharedPortalProjectId = project.id || '';
  applySharedPortalStateObject(state);
  return true;
}


function parseStatusSharedState(project) {
  if (!project) return null;
  try {
    const parsed = JSON.parse(String(project.notes || '{}'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function normalizeStatusSharedState(state = {}) {
  return {
    version: 1,
    updatedAt: safeTrim(state.updatedAt),
    assigneeProgress:
      state.assigneeProgress &&
      typeof state.assigneeProgress === 'object' &&
      !Array.isArray(state.assigneeProgress)
        ? Object.fromEntries(
            Object.entries(state.assigneeProgress).map(([projectId, value]) => [
              projectId,
              { ...(value || {}) }
            ])
          )
        : {},
    projectLifecycle:
      state.projectLifecycle &&
      typeof state.projectLifecycle === 'object' &&
      !Array.isArray(state.projectLifecycle)
        ? Object.fromEntries(
            Object.entries(state.projectLifecycle).map(([projectId, value]) => [
              projectId,
              { ...(value || {}) }
            ])
          )
        : {}
  };
}

function applyStatusSharedState(project) {
  const state = normalizeStatusSharedState(parseStatusSharedState(project) || {});
  S.statusSharedProjectId = project?.id || '';

  S.assigneeProgress = state.assigneeProgress;
  S.projectLifecycle = state.projectLifecycle;
  saveAssigneeProgress();
  saveProjectLifecycle();
  return true;
}

function statusSharedStateBody(state = {}) {
  const employeeId = sharedPortalEmployeeId();
  if (!employeeId) throw new Error('共有保存には社員マスタが1名以上必要です。');

  const normalized = normalizeStatusSharedState(state);
  const payload = {
    version: 1,
    updatedAt: new Date().toISOString(),
    assigneeProgress: normalized.assigneeProgress,
    projectLifecycle: normalized.projectLifecycle
  };

  return {
    id: S.statusSharedProjectId || '',
    shipNo: STATUS_SHARED_SHIP_NO,
    displayName: '進捗・ステータス共有設定',
    productName: '進捗共有データ',
    client: STATUS_SHARED_CLIENT,
    employeeIds: [employeeId],
    employeeId,
    dueDate: '2099-12-31',
    notes: JSON.stringify(payload),
    quantity: 0,
    spec: STATUS_SHARED_SPEC,
    completed: false,
    ...actorPayload()
  };
}

async function fetchLatestStatusSharedProject() {
  const data = await api(API.projects);
  const projects = Array.isArray(data.projects) ? data.projects : [];
  const statusProject = projects.find(isStatusSharedProject) || null;
  if (statusProject?.id) S.statusSharedProjectId = String(statusProject.id);
  return {
    statusProject,
    revision: data.revision ?? data.updatedAt ?? '',
    projects
  };
}

async function writeStatusSharedState(state, existingProject = null) {
  const result = await api(API.projects, {
    method: existingProject ? 'PUT' : 'POST',
    body: statusSharedStateBody(state)
  });

  const createdId = result?.project?.id || result?.item?.id || result?.id || '';
  if (!existingProject && createdId) S.statusSharedProjectId = String(createdId);
  return result;
}

async function ensureScheduleMemoRecordPreserved(snapshot) {
  const latest = await api(API.projects);
  const scheduleProject = (latest.projects || []).find(isScheduleMemoSharedProject) || null;
  const current = normalizedSharedPortalState(parseSharedPortalState(scheduleProject) || {});

  if (scheduleProject && JSON.stringify(current) === JSON.stringify(normalizedSharedPortalState(snapshot))) {
    S.sharedPortalProjectId = String(scheduleProject.id || '');
    return true;
  }

  S.sharedPortalProjectId = scheduleProject?.id ? String(scheduleProject.id) : '';
  await api(API.projects, {
    method: scheduleProject ? 'PUT' : 'POST',
    body: sharedPortalStateBody(snapshot)
  });

  const verified = await api(API.projects);
  const verifiedProject = (verified.projects || []).find(isScheduleMemoSharedProject) || null;
  const verifiedState = normalizedSharedPortalState(parseSharedPortalState(verifiedProject) || {});
  if (!verifiedProject || JSON.stringify(verifiedState) !== JSON.stringify(normalizedSharedPortalState(snapshot))) {
    throw new Error('社内予定・メモの共有レコードを保護できませんでした。');
  }
  S.sharedPortalProjectId = String(verifiedProject.id || '');
  return true;
}

async function ensureStatusRecordPreserved(snapshot) {
  const latest = await api(API.projects);
  const statusProject = (latest.projects || []).find(isStatusSharedProject) || null;
  const current = normalizeStatusSharedState(parseStatusSharedState(statusProject) || {});
  const expected = normalizeStatusSharedState(snapshot);

  if (statusProject && JSON.stringify(current) === JSON.stringify(expected)) {
    S.statusSharedProjectId = String(statusProject.id || '');
    return true;
  }

  S.statusSharedProjectId = statusProject?.id ? String(statusProject.id) : '';
  await writeStatusSharedState(expected, statusProject);

  const verified = await api(API.projects);
  const verifiedProject = (verified.projects || []).find(isStatusSharedProject) || null;
  const verifiedState = normalizeStatusSharedState(parseStatusSharedState(verifiedProject) || {});
  if (!verifiedProject || JSON.stringify(verifiedState) !== JSON.stringify(expected)) {
    throw new Error('進捗・ステータス共有レコードを保護できませんでした。');
  }
  S.statusSharedProjectId = String(verifiedProject.id || '');
  return true;
}

function sharedPortalEmployeeId() {
  if (S.actorEmployeeId && employee(S.actorEmployeeId)?.active !== false) return S.actorEmployeeId;
  return ordered('employees').find(item => item.active !== false)?.id || '';
}



function sharedPortalStateBody(sharedState = {}) {
  const employeeId = sharedPortalEmployeeId();
  if (!employeeId) throw new Error('共有保存には社員マスタが1名以上必要です。');

  const state = {
    version: 3,
    updatedAt: new Date().toISOString(),
    internalSchedules: Array.isArray(sharedState.internalSchedules)
      ? sharedState.internalSchedules
      : [],
    stickyNotes:
      sharedState.stickyNotes &&
      typeof sharedState.stickyNotes === 'object' &&
      !Array.isArray(sharedState.stickyNotes)
        ? sharedState.stickyNotes
        : {},
    dutyMasters: Array.isArray(sharedState.dutyMasters)
      ? sharedState.dutyMasters.map(normalizeDutyMaster)
      : [],
    dutyOverrides:
      sharedState.dutyOverrides &&
      typeof sharedState.dutyOverrides === 'object' &&
      !Array.isArray(sharedState.dutyOverrides)
        ? { ...sharedState.dutyOverrides }
        : {}
  };

  return {
    id: S.sharedPortalProjectId || '',
    shipNo: SHARED_PORTAL_SHIP_NO,
    displayName: 'ポータル共有設定',
    productName: '共有データ',
    client: SHARED_PORTAL_CLIENT,
    employeeIds: [employeeId],
    employeeId,
    dueDate: '2099-12-31',
    notes: JSON.stringify(state),
    quantity: 0,
    spec: SHARED_PORTAL_SPEC,
    completed: false,
    ...actorPayload()
  };
}

function hasLocalSharedPortalState() {
  return S.internalSchedules.length > 0 ||
    Object.keys(S.stickyNotes).length > 0 ||
    S.dutyMasters.length > 0 ||
    Object.keys(S.dutyOverrides).length > 0 ||
    Object.keys(S.assigneeProgress).length > 0 ||
    Object.keys(S.projectLifecycle).length > 0;
}



function sharedPortalStateSnapshot() {
  return {
    internalSchedules: S.internalSchedules.map(item => ({ ...item, dates: [...(item.dates || [])] })),
    stickyNotes: { ...S.stickyNotes },
    dutyMasters: S.dutyMasters.map(normalizeDutyMaster),
    dutyOverrides: { ...S.dutyOverrides },
    assigneeProgress: Object.fromEntries(
      Object.entries(S.assigneeProgress).map(([projectId, progress]) => [projectId, { ...(progress || {}) }])
    ),
    projectLifecycle: Object.fromEntries(
      Object.entries(S.projectLifecycle).map(([projectId, lifecycle]) => [projectId, { ...(lifecycle || {}) }])
    )
  };
}


function normalizedSharedPortalState(state = {}) {
  return {
    internalSchedules: Array.isArray(state.internalSchedules)
      ? state.internalSchedules.map(normalizeInternalSchedule)
      : [],
    stickyNotes:
      state.stickyNotes &&
      typeof state.stickyNotes === 'object' &&
      !Array.isArray(state.stickyNotes)
        ? { ...state.stickyNotes }
        : {},
    dutyMasters: Array.isArray(state.dutyMasters)
      ? state.dutyMasters.map(normalizeDutyMaster)
      : [],
    dutyOverrides:
      state.dutyOverrides &&
      typeof state.dutyOverrides === 'object' &&
      !Array.isArray(state.dutyOverrides)
        ? { ...state.dutyOverrides }
        : {},
    assigneeProgress: {},
    projectLifecycle: {}
  };
}


function applySharedPortalStateObject(state = {}) {
  const normalized = normalizedSharedPortalState(state);

  // 共有管理レコードは社内予定と日付メモだけを反映する。
  // 担当者進捗・製作完了・納品完了は各案件本体へ保存する。
  S.internalSchedules = normalized.internalSchedules;
  S.stickyNotes = normalized.stickyNotes;
  S.dutyMasters = normalized.dutyMasters;
  S.dutyOverrides = normalized.dutyOverrides;

  localStorage.setItem(STORAGE_INTERNAL_SCHEDULES, JSON.stringify(S.internalSchedules));
  localStorage.setItem(STORAGE_STICKY_NOTES, JSON.stringify(S.stickyNotes));
}

async function fetchLatestSharedPortalProject() {
  const data = await api(API.projects);
  const projects = Array.isArray(data.projects) ? data.projects : [];
  const sharedProject = projects.find(isSharedPortalProject) || null;
  if (sharedProject?.id) S.sharedPortalProjectId = String(sharedProject.id);
  return { sharedProject, revision: data.revision ?? data.updatedAt ?? '' };
}



function queueSharedPortalWrite(task) {
  const run = sharedPortalWriteQueue
    .catch(() => undefined)
    .then(async () => {
      S.sharedWritePending += 1;
      updateSyncStatus('保存中…', 'saving');
      try {
        const value = await task();
        updateSyncStatus('保存済み', 'ready');
        return value;
      } catch (error) {
        updateSyncStatus('通信エラー', 'error');
        throw error;
      } finally {
        S.sharedWritePending = Math.max(0, S.sharedWritePending - 1);
        if (S.sharedWritePending === 0 && !$('syncStatus')?.classList.contains('is-error')) {
          setTimeout(() => updateSyncStatus('更新', 'ready'), 900);
        }
      }
    });
  sharedPortalWriteQueue = run.catch(() => undefined);
  return run;
}





async function persistSharedPortalMutation(mutator) {
  return queueSharedPortalWrite(async () => {
    let lastError = null;

    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        const allBefore = await api(API.projects);
        const sharedProject =
          (allBefore.projects || []).find(isScheduleMemoSharedProject) ||
          null;

        if (sharedProject?.id) {
          S.sharedPortalProjectId = String(sharedProject.id);
        }

        const merged = normalizedSharedPortalState(
          parseSharedPortalState(sharedProject) || {}
        );
        await mutator(merged);

        const result = await api(API.projects, {
          method: sharedProject ? 'PUT' : 'POST',
          body: sharedPortalStateBody(merged)
        });

        const confirmedData = await api(API.projects);
        const confirmedProject =
          (confirmedData.projects || []).find(isScheduleMemoSharedProject) ||
          null;

        if (!confirmedProject) {
          throw new Error('社内予定・メモ共有レコードを確認できませんでした。');
        }

        const confirmedState = normalizedSharedPortalState(
          parseSharedPortalState(confirmedProject) || {}
        );
        const expectedState = normalizedSharedPortalState(merged);

        if (JSON.stringify(confirmedState) !== JSON.stringify(expectedState)) {
          if (attempt < 3) continue;
          throw new Error(
            'ほかのPCと同時更新されたため、保存を再確認できませんでした。'
          );
        }

        S.sharedPortalProjectId = String(confirmedProject.id || '');
        applySharedPortalStateObject(confirmedState);
        S.revision = String(
          confirmedData.revision ??
          confirmedData.updatedAt ??
          result?.revision ??
          result?.updatedAt ??
          S.revision ??
          ''
        );
        return true;
      } catch (error) {
        lastError = error;
        if (attempt < 3) {
          await new Promise(resolve =>
            setTimeout(resolve, 180 * attempt)
          );
          continue;
        }
      }
    }

    throw lastError || new Error('共有データを保存できませんでした。');
  });
}

async function upsertSharedInternalSchedule(schedule) {
  const normalized = normalizeInternalSchedule(schedule);
  return persistSharedPortalMutation(state => {
    const index = state.internalSchedules.findIndex(item => item.id === normalized.id);
    if (index >= 0) state.internalSchedules[index] = normalized;
    else state.internalSchedules.push(normalized);
  });
}

async function deleteSharedInternalSchedule(scheduleId) {
  return persistSharedPortalMutation(state => {
    state.internalSchedules = state.internalSchedules.filter(item => item.id !== scheduleId);
  });
}

async function saveSharedStickyNote(date, text) {
  return persistSharedPortalMutation(state => {
    const value = safeTrim(text);
    if (value) state.stickyNotes[date] = value;
    else delete state.stickyNotes[date];
  });
}



async function saveSharedProjectRecord(projectId) {
  return persistSharedProjectState(projectId);
}

function localPortalBackupPayload() {
  return {
    format: 'hikari-portal-local-backup',
    version: 1,
    exportedAt: new Date().toISOString(),
    sourceActor: employeeName(S.actorEmployeeId),
    internalSchedules: S.internalSchedules.map(item => ({ ...normalizeInternalSchedule(item) })),
    stickyNotes: { ...S.stickyNotes },
    assigneeProgress: Object.fromEntries(
      Object.entries(S.assigneeProgress).map(([id, value]) => [id, { ...(value || {}) }])
    ),
    projectLifecycle: Object.fromEntries(
      Object.entries(S.projectLifecycle).map(([id, value]) => [id, { ...(value || {}) }])
    )
  };
}

function downloadJsonFile(filename, data) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportLocalPortalData() {
  const actor = safeTrim(employeeName(S.actorEmployeeId)).replace(/[\\/:*?"<>|]/g, '_') || 'PC';
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  downloadJsonFile(`光ポータル旧データ_${actor}_${stamp}.json`, localPortalBackupPayload());
  toast('このPCの旧データを書き出しました');
}

function mergeLifecycleValue(current = {}, incoming = {}) {
  const rank = { in_progress: 0, production_complete: 1, delivered: 2 };
  return (rank[incoming.status] ?? 0) > (rank[current.status] ?? 0)
    ? { ...incoming }
    : { ...current };
}

function mergePortalBackupIntoState(state, backup = {}) {
  const schedules = Array.isArray(backup.internalSchedules) ? backup.internalSchedules : [];
  schedules.map(normalizeInternalSchedule).forEach(schedule => {
    const index = state.internalSchedules.findIndex(item => item.id === schedule.id);
    if (index < 0) state.internalSchedules.push(schedule);
    else {
      const current = state.internalSchedules[index];
      state.internalSchedules[index] = {
        ...current,
        ...schedule,
        dates: [...new Set([...(current.dates || []), ...(schedule.dates || [])])].sort()
      };
    }
  });

  const notes = backup.stickyNotes && typeof backup.stickyNotes === 'object' ? backup.stickyNotes : {};
  Object.entries(notes).forEach(([date, value]) => {
    const incoming = safeTrim(value);
    if (!incoming) return;
    const current = safeTrim(state.stickyNotes[date]);
    if (!current) state.stickyNotes[date] = incoming;
    else if (current !== incoming) state.stickyNotes[date] = [...new Set([current, incoming])].join(' ／ ');
  });

  const progress = backup.assigneeProgress && typeof backup.assigneeProgress === 'object' ? backup.assigneeProgress : {};
  Object.entries(progress).forEach(([projectId, values]) => {
    const current = state.assigneeProgress[projectId] || {};
    state.assigneeProgress[projectId] = { ...current };
    Object.entries(values || {}).forEach(([employeeId, completed]) => {
      state.assigneeProgress[projectId][employeeId] = current[employeeId] === true || completed === true;
    });
  });

  const lifecycle = backup.projectLifecycle && typeof backup.projectLifecycle === 'object' ? backup.projectLifecycle : {};
  Object.entries(lifecycle).forEach(([projectId, value]) => {
    state.projectLifecycle[projectId] = mergeLifecycleValue(state.projectLifecycle[projectId] || {}, value || {});
  });
}

async function importAndMergePortalBackups(files) {
  const list = [...files];
  if (!list.length) return toast('結合するJSONファイルを選択してください。');

  const backups = [];
  for (const file of list) {
    let parsed;
    try {
      parsed = JSON.parse(await file.text());
    } catch {
      throw new Error(`${file.name} を読み込めませんでした。`);
    }
    if (!parsed || typeof parsed !== 'object') throw new Error(`${file.name} の形式が正しくありません。`);
    backups.push(parsed);
  }

  await persistSharedPortalMutation(state => {
    backups.forEach(backup => mergePortalBackupIntoState(state, backup));
  });

  renderSchedule();
  renderCalendar();
  renderDeadlines();
  renderInternalScheduleList();
  toast(`${backups.length}台分のデータを共有へ結合しました`);
}


async function persistSharedPortalPatch(patch = {}) {
  return persistSharedPortalMutation(state => {
    if (Object.prototype.hasOwnProperty.call(patch, 'internalSchedules')) {
      state.internalSchedules = patch.internalSchedules.map(normalizeInternalSchedule);
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'stickyNotes')) {
      state.stickyNotes = { ...(patch.stickyNotes || {}) };
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'dutyMasters')) {
      state.dutyMasters = (patch.dutyMasters || []).map(normalizeDutyMaster);
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'dutyOverrides')) {
      state.dutyOverrides = { ...(patch.dutyOverrides || {}) };
    }

    // 担当者進捗と案件ステータスは案件本体へ保存する。
  });
}

async function persistSharedPortalState() {
  return persistSharedPortalPatch({
    internalSchedules: S.internalSchedules,
    stickyNotes: S.stickyNotes,
    dutyMasters: S.dutyMasters,
    dutyOverrides: S.dutyOverrides,
    assigneeProgress: S.assigneeProgress,
    projectLifecycle: S.projectLifecycle
  });
}

function loadInternalTools() {
  try {
    const schedules = JSON.parse(localStorage.getItem(STORAGE_INTERNAL_SCHEDULES) || '[]');
    S.internalSchedules = Array.isArray(schedules) ? schedules : [];
  } catch { S.internalSchedules = []; }
  try {
    const notes = JSON.parse(localStorage.getItem(STORAGE_STICKY_NOTES) || '{}');
    S.stickyNotes = notes && typeof notes === 'object' && !Array.isArray(notes) ? notes : {};
  } catch { S.stickyNotes = {}; }
}


async function saveInternalSchedules(changedSchedule = null) {
  localStorage.setItem(STORAGE_INTERNAL_SCHEDULES, JSON.stringify(S.internalSchedules));
  if (changedSchedule) await upsertSharedInternalSchedule(changedSchedule);
  else await persistSharedPortalPatch({ internalSchedules: S.internalSchedules });
  renderSchedule();
  renderCalendar();
  renderInternalScheduleList();
  renderHomeInternalReminder();
}


async function saveStickyNotes(changedDate = '') {
  localStorage.setItem(STORAGE_STICKY_NOTES, JSON.stringify(S.stickyNotes));
  if (changedDate) await saveSharedStickyNote(changedDate, S.stickyNotes[changedDate] || '');
  else await persistSharedPortalPatch({ stickyNotes: S.stickyNotes });
  renderSchedule();
}


const DUTY_WEEKDAY_LABELS = ['日', '月', '火', '水', '木', '金', '土'];

function normalizeDutyMaster(item = {}) {
  const employeeIds = [...new Set(
    (Array.isArray(item.employeeIds) ? item.employeeIds : [])
      .map(String)
      .filter(Boolean)
  )];
  return {
    id: String(item.id || `duty-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`),
    name: safeTrim(item.name),
    scheduleType: item.scheduleType === 'date' ? 'date' : 'weekly',
    weekday: Math.min(6, Math.max(0, Number(item.weekday ?? 5))),
    specifiedDates: [...new Set(
      (Array.isArray(item.specifiedDates) ? item.specifiedDates : [item.specifiedDate])
        .map(String)
        .filter(value => /^\d{4}-\d{2}-\d{2}$/.test(value))
    )].sort(),
    employeeIds,
    anchorWeek: item.anchorWeek || weekStartDate(new Date()),
    active: item.active !== false
  };
}

function localDateAtMidnight(value = new Date()) {
  const date = value instanceof Date ? new Date(value) : new Date(`${value}T00:00:00`);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function weekStartDate(value = new Date()) {
  const date = localDateAtMidnight(value);
  const offset = (date.getDay() + 6) % 7;
  date.setDate(date.getDate() - offset);
  return fd(date);
}

function addDateDays(value, days) {
  const date = localDateAtMidnight(value);
  date.setDate(date.getDate() + Number(days || 0));
  return fd(date);
}

function dutyWeekKey(dutyId, date = new Date()) {
  return `${dutyId}:${weekStartDate(date)}`;
}

function dutyOverrideKey(duty, date = new Date()) {
  const referenceDate = fd(localDateAtMidnight(date));
  if (duty.scheduleType === 'date') return `${duty.id}:date:${referenceDate}`;
  return dutyWeekKey(duty.id, date);
}

function dutyReferenceDate(duty, date = new Date()) {
  return localDateAtMidnight(date);
}

function activeDutyEmployees(duty) {
  return duty.employeeIds.filter(id => employee(id)?.active !== false);
}

function dutyOccurrenceDate(duty, date = new Date()) {
  if (duty.scheduleType === 'date') return fd(localDateAtMidnight(date));
  const monday = localDateAtMidnight(weekStartDate(date));
  const weekdayOffset = duty.weekday === 0 ? 6 : duty.weekday - 1;
  monday.setDate(monday.getDate() + weekdayOffset);
  return fd(monday);
}

function dutyOccurrencesForCurrentWeek(duty, date = new Date()) {
  if (duty.scheduleType !== 'date') return [dutyOccurrenceDate(duty, date)];
  const today = fd(date);
  const weekStart = weekStartDate(date);
  const weekEnd = addDateDays(weekStart, 6);
  return duty.specifiedDates.filter(value => value >= today && value >= weekStart && value <= weekEnd);
}

function regularDutyEmployeeId(duty, date = new Date()) {
  const employees = activeDutyEmployees(duty);
  if (!employees.length) return '';
  const referenceDate = dutyReferenceDate(duty, date);
  const current = localDateAtMidnight(weekStartDate(referenceDate));
  const anchor = localDateAtMidnight(duty.anchorWeek || weekStartDate(date));
  const weeks = Math.floor((current - anchor) / 604800000);
  const index = ((weeks % employees.length) + employees.length) % employees.length;
  return employees[index] || '';
}

function assignedDutyEmployeeId(duty, date = new Date()) {
  const override = S.dutyOverrides[dutyOverrideKey(duty, date)];
  if (override && employee(override)?.active !== false) return override;
  return regularDutyEmployeeId(duty, date);
}

function dutyHasOverride(duty, date = new Date()) {
  return Boolean(S.dutyOverrides[dutyOverrideKey(duty, date)]);
}

function internalReminderItemHtml(item, date, groupLabel) {
  const now = new Date();
  const isToday = date === fd(now);
  let tone = '';
  let timing = '';
  if (isToday && item.time) {
    const start = new Date(`${date}T${item.time}:00`);
    const diff = start.getTime() - now.getTime();
    if (diff >= 0 && diff <= 60 * 60 * 1000) {
      tone = ' is-soon';
      timing = diff < 60 * 1000 ? 'まもなく' : `あと${Math.max(1, Math.ceil(diff / 60000))}分`;
    } else if (diff < 0) {
      tone = ' is-past';
      timing = '時刻経過';
    }
  }
  const timeHtml = item.time
    ? `<span class="home-reminder-time">${esc(item.time)}</span>`
    : '';
  return `<button type="button" class="home-reminder-item${item.time ? ' has-time' : ''}${tone}" data-open-internal-schedule data-internal-id="${esc(item.id)}">
    <span class="home-reminder-day">${esc(groupLabel)}</span>
    ${timeHtml}
    <strong>${esc(item.title)}</strong>
    ${timing ? `<small>${esc(timing)}</small>` : ''}
  </button>`;
}

function renderHomeInternalReminder() {
  const host = $('homeInternalReminder');
  if (!host) return;
  const today = fd(new Date());
  const tomorrow = addDateDays(today, 1);
  const todayItems = internalSchedulesForDate(today)
    .sort((a,b) => String(a.time || '99:99').localeCompare(String(b.time || '99:99')));
  const tomorrowItems = internalSchedulesForDate(tomorrow)
    .sort((a,b) => String(a.time || '99:99').localeCompare(String(b.time || '99:99')));

  const html = [
    ...todayItems.map(item => internalReminderItemHtml(item, today, '今日')),
    ...tomorrowItems.map(item => internalReminderItemHtml(item, tomorrow, '明日'))
  ];

  host.innerHTML = html.length
    ? html.join('')
    : '<div class="home-assist-empty">今日・明日の社内予定はありません。</div>';
}

function renderHomeDutySummary() {
  const host = $('homeDutySummary');
  if (!host) return;
  const duties = S.dutyMasters.map(normalizeDutyMaster).filter(item => item.active && item.name);
  const rows = duties.flatMap(duty => dutyOccurrencesForCurrentWeek(duty).map(occurrence => ({ duty, occurrence })));
  if (!rows.length) {
    host.innerHTML = '<div class="home-assist-empty">今週の当番はありません。<button type="button" class="inline-link" data-open-duty-master>当番マスターを設定</button></div>';
    return;
  }
  rows.sort((a, b) => a.occurrence.localeCompare(b.occurrence) || a.duty.name.localeCompare(b.duty.name));
  host.innerHTML = rows.map(({ duty, occurrence }, index) => {
    const referenceDate = localDateAtMidnight(occurrence);
    const employeeId = assignedDutyEmployeeId(duty, referenceDate);
    const name = employeeId ? employeeName(employeeId) : '対象職員未設定';
    const changed = dutyHasOverride(duty, referenceDate);
    const scheduleLabel = duty.scheduleType === 'date'
      ? `日付指定・${jp(occurrence)}`
      : `毎週${DUTY_WEEKDAY_LABELS[duty.weekday]}曜日・${jp(occurrence)}`;
    const mascotHtml = index === 0 ? `<div class="duty-cat-mascot" aria-hidden="true">
      <img src="/assets/duty-cat.svg?v=3.7" alt="" width="64" height="96">
      <span class="duty-cat-sparkle duty-cat-sparkle-one"></span>
      <span class="duty-cat-sparkle duty-cat-sparkle-two"></span>
      <span class="duty-cat-sparkle duty-cat-sparkle-three"></span>
      <span class="duty-cat-sparkle duty-cat-sparkle-four"></span>
      <span class="duty-cat-sparkle duty-cat-sparkle-five"></span>
      <span class="duty-cat-sparkle duty-cat-sparkle-six"></span>
    </div>` : '';
    return `<div class="home-duty-row${index === 0 ? ' has-duty-cat' : ''}">
      <div class="home-duty-copy">
        <span class="home-duty-date">${esc(scheduleLabel)}</span>
        <strong>${esc(duty.name)}</strong>
        <span class="home-duty-person">担当：${esc(name)}</span>
        <button type="button" class="inline-link duty-change-link" data-duty-change="${esc(duty.id)}" data-duty-date="${esc(occurrence)}">担当変更</button>
        ${changed ? `<small class="duty-override-note">※${duty.scheduleType === 'date' ? '今回' : '今週'}のみ変更中</small>` : ''}
      </div>
      ${mascotHtml}
    </div>`;
  }).join('');
}

function renderHomeAssist() {
  renderHomeInternalReminder();
  renderHomeDutySummary();
}

function renderDutyEmployeeChoices(selectedIds = []) {
  const host = $('dutyEmployeeChoices');
  if (!host) return;
  const selected = [...selectedIds];
  const all = ordered('employees').filter(item => item.active !== false);
  const rows = [
    ...selected.map(id => all.find(item => item.id === id)).filter(Boolean),
    ...all.filter(item => !selected.includes(item.id))
  ];
  host.innerHTML = rows.map((item, index) => {
    const checked = selected.includes(item.id);
    return `<div class="duty-employee-choice ${checked ? 'is-selected' : ''}" data-duty-employee-row="${esc(item.id)}">
      <label><input type="checkbox" value="${esc(item.id)}" ${checked ? 'checked' : ''}><span>${esc(item.name)}</span></label>
      <div class="duty-order-actions">
        <button type="button" data-duty-employee-move="up" data-employee-id="${esc(item.id)}" ${!checked || index === 0 ? 'disabled' : ''} aria-label="${esc(item.name)}を上へ">↑</button>
        <button type="button" data-duty-employee-move="down" data-employee-id="${esc(item.id)}" ${!checked ? 'disabled' : ''} aria-label="${esc(item.name)}を下へ">↓</button>
      </div>
    </div>`;
  }).join('') || '<div class="notice">職員マスタを先に登録してください。</div>';
}

function selectedDutyEmployeeIds() {
  return [...document.querySelectorAll('#dutyEmployeeChoices input[type="checkbox"]:checked')]
    .map(input => input.value);
}

function getDutyMasterDates() {
  try {
    const values = JSON.parse($('dutyMasterDates')?.value || '[]');
    return [...new Set(Array.isArray(values) ? values.filter(value => /^\d{4}-\d{2}-\d{2}$/.test(value)) : [])].sort();
  } catch { return []; }
}

function setDutyMasterDates(dates = []) {
  const values = [...new Set(dates.filter(value => /^\d{4}-\d{2}-\d{2}$/.test(value)))].sort();
  if ($('dutyMasterDates')) $('dutyMasterDates').value = JSON.stringify(values);
  const host = $('dutyMasterDateList');
  if (!host) return;
  host.innerHTML = values.length
    ? values.map(date => `<span class="duty-date-chip"><span>${esc(jp(date))}</span><button type="button" data-remove-duty-date="${esc(date)}" aria-label="${esc(jp(date))}を削除">×</button></span>`).join('')
    : '<span class="duty-date-empty">日付はまだ追加されていません。</span>';
}

function updateDutyScheduleFields() {
  const scheduleType = document.querySelector('input[name="dutyScheduleType"]:checked')?.value || 'weekly';
  const isDate = scheduleType === 'date';
  $('dutyWeekdayField').hidden = isDate;
  $('dutyDateField').hidden = !isDate;
  $('dutyMasterDate').required = false;
}

function openDutyMaster(id = '') {
  const source = S.dutyMasters.find(item => item.id === id);
  const duty = source ? normalizeDutyMaster(source) : null;
  $('dutyMasterForm')?.reset();
  $('dutyMasterId').value = duty?.id || '';
  $('dutyMasterName').value = duty?.name || '';
  const scheduleType = duty?.scheduleType || 'weekly';
  document.querySelector(`input[name="dutyScheduleType"][value="${scheduleType}"]`).checked = true;
  $('dutyMasterWeekday').value = String(duty?.weekday ?? 5);
  $('dutyMasterDate').value = fd(new Date());
  setDutyMasterDates(duty?.specifiedDates || []);
  updateDutyScheduleFields();
  $('dutyMasterHeading').textContent = duty ? '当番を編集' : '当番を追加';
  renderDutyEmployeeChoices(duty?.employeeIds || []);
  $('dutyMasterDialog').showModal();
}

function openDutyOverride(dutyId, occurrenceDate = '') {
  const duty = S.dutyMasters.find(item => item.id === dutyId);
  if (!duty) return;
  const employees = activeDutyEmployees(duty);
  const referenceDate = dutyReferenceDate(duty, occurrenceDate || new Date());
  const regularId = regularDutyEmployeeId(duty, referenceDate);
  const currentId = assignedDutyEmployeeId(duty, referenceDate);
  $('dutyOverrideDutyId').value = duty.id;
  $('dutyOverrideDate').value = fd(referenceDate);
  $('dutyOverrideHeading').textContent = `${duty.name}：${duty.scheduleType === 'date' ? '今回' : '今週'}だけ担当変更`;
  $('dutyOverrideCurrent').textContent = `通常担当：${regularId ? employeeName(regularId) : '未設定'}`;
  $('dutyOverrideEmployee').innerHTML = employees
    .map(id => `<option value="${esc(id)}">${esc(employeeName(id))}</option>`)
    .join('');
  $('dutyOverrideEmployee').value = currentId || regularId || employees[0] || '';
  $('clearDutyOverride').hidden = !dutyHasOverride(duty, referenceDate);
  $('dutyOverrideDialog').showModal();
}

function renderDutyMasters() {
  const host = $('dutyMasterList');
  if (!host) return;
  const duties = S.dutyMasters.map(normalizeDutyMaster);
  host.innerHTML = duties.length ? duties.map(duty => {
    const members = activeDutyEmployees(duty).map(employeeName).join(' → ') || '対象職員未設定';
    return `<article class="duty-master-item ${duty.active ? '' : 'is-inactive'}">
      <div>
        <strong>${esc(duty.name || '名称未設定')}</strong>
        <span>${duty.scheduleType === 'date' ? `日付指定：${duty.specifiedDates.length ? duty.specifiedDates.map(jp).map(esc).join('・') : '未設定'}` : `毎週${DUTY_WEEKDAY_LABELS[duty.weekday]}曜日`}</span>
        <small>${esc(members)}</small>
      </div>
      <div class="duty-master-actions">
        <button type="button" class="secondary" data-edit-duty="${esc(duty.id)}">編集</button>
        <button type="button" class="secondary" data-toggle-duty="${esc(duty.id)}">${duty.active ? '非表示' : '表示'}</button>
        <button type="button" class="danger" data-delete-duty="${esc(duty.id)}">削除</button>
      </div>
    </article>`;
  }).join('') : '<div class="notice">当番はまだ登録されていません。</div>';
}

async function saveDutySharedState() {
  await persistSharedPortalPatch({
    dutyMasters: S.dutyMasters,
    dutyOverrides: S.dutyOverrides
  });
  renderDutyMasters();
  renderHomeDutySummary();
}

function normalizeInternalSchedule(item = {}) {
  // 旧版の「毎週」予定は、読み込み時に単発扱いへは変換せず一覧に残す。
  // 編集・新規登録時は monthly / yearly / once のみを使用する。
  return {
    id: item.id || `internal-${Date.now()}`,
    title: safeTrim(item.title),
    type: ['monthly', 'yearly', 'once'].includes(item.type) ? item.type : 'once',
    day: Number(item.day || 1),
    month: Number(item.month || 1),
    date: item.date || '',
    dates: [...new Set((Array.isArray(item.dates) ? item.dates : [item.date]).filter(Boolean))].sort(),
    time: item.time || '',
    note: safeTrim(item.note)
  };
}

function internalSchedulesForDate(date) {
  const target = new Date(`${date}T00:00:00`);
  if (Number.isNaN(target.getTime())) return [];
  return S.internalSchedules.map(normalizeInternalSchedule).filter(item => {
    if (item.type === 'once') return item.dates.includes(date);
    if (item.type === 'yearly') {
      return Number(item.month) === target.getMonth() + 1 && Number(item.day) === target.getDate();
    }
    return Number(item.day) === target.getDate();
  });
}

function internalScheduleTypeLabel(item) {
  if (item.type === 'once') return item.dates.length ? item.dates.map(jp).join('・') : '日付未設定';
  if (item.type === 'yearly') return `毎年${Number(item.month) || 1}月${Number(item.day) || 1}日`;
  return `毎月${Number(item.day) || 1}日`;
}

function internalScheduleHtml(date) {
  const items = internalSchedulesForDate(date);
  if (!items.length) return '<button type="button" class="internal-empty" data-open-internal-schedule>＋</button>';
  return items.map(item => `<button type="button" class="internal-event" data-open-internal-schedule data-internal-id="${esc(item.id)}"><small>${esc(item.time || '')}${item.type !== 'once' ? ` ${esc(internalScheduleTypeLabel(item))}` : ''}</small><strong>${esc(item.title)}</strong>${item.note ? `<span>${esc(item.note)}</span>` : ''}</button>`).join('');
}

function stickyNoteCellHtml(date) {
  const text = safeTrim(S.stickyNotes[date]);
  const label = text ? `メモあり：${text}` : 'メモを入力';
  return `<button type="button" class="date-memo-button ${text ? 'has-note' : ''}" data-sticky-date="${esc(date)}" title="${esc(label)}" aria-label="${esc(label)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 4.5h11A2.5 2.5 0 0 1 20 7v8a2.5 2.5 0 0 1-2.5 2.5H13l-4.2 3v-3H6.5A2.5 2.5 0 0 1 4 15V7a2.5 2.5 0 0 1 2.5-2.5Z"/><path d="M8 9h8M8 12h6"/></svg><span class="sr-only">${esc(label)}</span></button>`;
}

function getInternalScheduleDates() {
  try {
    const values = JSON.parse($('internalScheduleDates')?.value || '[]');
    return [...new Set(Array.isArray(values) ? values.filter(Boolean) : [])].sort();
  } catch { return []; }
}

function setInternalScheduleDates(dates = []) {
  const values = [...new Set(dates.filter(Boolean))].sort();
  if ($('internalScheduleDates')) $('internalScheduleDates').value = JSON.stringify(values);
  const host = $('internalScheduleDateList');
  if (!host) return;
  host.innerHTML = values.length
    ? values.map(date => `<span class="internal-date-chip"><span>${esc(jp(date))}</span><button type="button" data-remove-internal-date="${esc(date)}" aria-label="${esc(jp(date))}を削除">×</button></span>`).join('')
    : '<span class="internal-date-empty">日付はまだ追加されていません。</span>';
}

function renderInternalScheduleList() {
  const host = $('internalScheduleList');
  if (!host) return;
  const items = S.internalSchedules.map(normalizeInternalSchedule).sort((a,b) => String(a.date || '').localeCompare(String(b.date || '')) || Number(a.day)-Number(b.day) || String(a.time||'').localeCompare(String(b.time||'')));
  host.innerHTML = items.length ? items.map(item => `<article class="internal-schedule-row"><div><strong>${esc(item.title)}</strong><span>${esc(internalScheduleTypeLabel(item))}${item.time ? ` ${esc(item.time)}` : ''}</span>${item.note ? `<small>${esc(item.note)}</small>` : ''}</div><div><button type="button" class="secondary" data-edit-internal="${esc(item.id)}">編集</button><button type="button" class="danger" data-delete-internal="${esc(item.id)}">削除</button></div></article>`).join('') : '<div class="notice">社内予定はまだ登録されていません。</div>';
}

function resetInternalScheduleForm() {
  $('internalScheduleForm')?.reset();
  $('internalScheduleId').value = '';
  $('internalScheduleType').value = 'monthly';
  $('internalScheduleDay').value = '1';
  $('internalScheduleDate').value = '';
  setInternalScheduleDates([]);
  if ($('deleteEditingInternalSchedule')) {
    $('deleteEditingInternalSchedule').hidden = true;
    $('deleteEditingInternalSchedule').dataset.deleteInternal = '';
  }
  updateInternalScheduleTypeUi();
}

function updateInternalScheduleTypeUi() {
  const type = $('internalScheduleType')?.value || 'monthly';
  if ($('internalDayLabel')) $('internalDayLabel').hidden = type !== 'monthly';
  if ($('internalDateLabel')) $('internalDateLabel').hidden = type !== 'once';
}

function openInternalSchedule(id = '') {
  resetInternalScheduleForm();
  const source = S.internalSchedules.find(x => x.id === id);
  const item = source ? normalizeInternalSchedule(source) : null;
  if (item) {
    $('internalScheduleId').value = item.id;
    $('internalScheduleTitle').value = item.title || '';
    $('internalScheduleType').value = item.type === 'once' ? 'once' : 'monthly';
    $('internalScheduleDay').value = String(item.day || 1);
    $('internalScheduleDate').value = '';
    setInternalScheduleDates(item.dates);
    $('internalScheduleTime').value = item.time || '';
    $('internalScheduleNote').value = item.note || '';
    if ($('deleteEditingInternalSchedule')) {
      $('deleteEditingInternalSchedule').hidden = false;
      $('deleteEditingInternalSchedule').dataset.deleteInternal = item.id;
    }
    updateInternalScheduleTypeUi();
  }
  renderInternalScheduleList();
  $('internalScheduleDialog').showModal();
}

function openStickyNote(date) {
  $('stickyNoteDate').value = date;
  $('stickyNoteTitle').textContent = `${jp(date)}のメモ`;
  $('stickyNoteText').value = S.stickyNotes[date] || '';
  $('stickyNoteDialog').showModal();
  requestAnimationFrame(() => $('stickyNoteText').focus());
}

function clientInitial(client) {
  const text = safeTrim(client);
  return text ? Array.from(text)[0] : '';
}

function calendarProjectBadge(group) {
  const project = group.representative;
  const status = groupLifecycleStatus(group);
  const initial = clientInitial(project.client);
  return `<button type="button" class="calendar-project status-${esc(status)}" data-group-detail="${esc(project.id)}" title="${esc(project.client || '')} ${esc(project.shipNo)} ${esc(project.displayName || '')}">${initial ? `<span class="calendar-client-initial" aria-label="得意先 ${esc(project.client)}">${esc(initial)}</span>` : ''}<strong>${esc(project.shipNo || '—')}</strong>${project.displayName ? `<span class="calendar-project-name">${esc(project.displayName)}</span>` : ''}</button>`;
}

function calendarInternalScheduleBadge(item) {
  return `<button type="button" class="calendar-internal-event" data-open-internal-schedule data-internal-id="${esc(item.id)}" title="${esc(internalScheduleTypeLabel(item))} ${esc(item.title)}"><span class="calendar-internal-mark">社</span><strong>${esc(item.time || '')}</strong><span>${esc(item.title)}</span></button>`;
}


function groupIsOverdue(group) {
  if (groupLifecycleStatus(group) === 'delivered') return false;
  const today = fd(new Date());
  return group.dueDates.some(date => date && date < today);
}

function groupMatchesStatusFilter(group, filter) {
  if (!filter) return true;
  if (filter === 'overdue') return groupIsOverdue(group);
  if (filter === 'no_due') return group.dueDates.length === 0;
  return groupLifecycleStatus(group) === filter;
}

function fillEmployeeFilter(selectId, selectedId = '') {
  const select = $(selectId);
  if (!select) return;
  select.innerHTML = '<option value="">全担当者</option>' +
    ordered('employees')
      .filter(item => item.active !== false)
      .map(item => `<option value="${esc(item.id)}">${esc(item.name)}</option>`)
      .join('');
  select.value = selectedId;
}



function nthMonday(year, monthIndex, nth) {
  const first = new Date(year, monthIndex, 1);
  const offset = (8 - first.getDay()) % 7;
  return 1 + offset + (nth - 1) * 7;
}

function vernalEquinoxDay(year) {
  if (year < 1980 || year > 2099) return 20;
  return Math.floor(20.8431 + 0.242194 * (year - 1980) - Math.floor((year - 1980) / 4));
}

function autumnEquinoxDay(year) {
  if (year < 1980 || year > 2099) return 23;
  return Math.floor(23.2488 + 0.242194 * (year - 1980) - Math.floor((year - 1980) / 4));
}

function japaneseHolidayMap(year) {
  const map = new Map();
  const add = (month, day, name) => map.set(fd(new Date(year, month - 1, day)), name);

  add(1, 1, '元日');
  add(1, nthMonday(year, 0, 2), '成人の日');
  add(2, 11, '建国記念の日');
  if (year >= 2020) add(2, 23, '天皇誕生日');
  add(3, vernalEquinoxDay(year), '春分の日');
  add(4, 29, '昭和の日');
  add(5, 3, '憲法記念日');
  add(5, 4, 'みどりの日');
  add(5, 5, 'こどもの日');

  if (year === 2020) {
    add(7, 23, '海の日'); add(7, 24, 'スポーツの日'); add(8, 10, '山の日');
  } else if (year === 2021) {
    add(7, 22, '海の日'); add(7, 23, 'スポーツの日'); add(8, 8, '山の日');
  } else {
    add(7, nthMonday(year, 6, 3), '海の日');
    add(8, 11, '山の日');
    add(10, nthMonday(year, 9, 2), 'スポーツの日');
  }

  add(9, nthMonday(year, 8, 3), '敬老の日');
  add(9, autumnEquinoxDay(year), '秋分の日');
  add(11, 3, '文化の日');
  add(11, 23, '勤労感謝の日');

  if (year <= 2018) add(12, 23, '天皇誕生日');

  // 国民の休日：祝日に挟まれた平日。
  for (let month = 0; month < 12; month += 1) {
    const days = new Date(year, month + 1, 0).getDate();
    for (let day = 2; day < days; day += 1) {
      const current = fd(new Date(year, month, day));
      if (map.has(current)) continue;
      const prev = fd(new Date(year, month, day - 1));
      const next = fd(new Date(year, month, day + 1));
      if (map.has(prev) && map.has(next)) map.set(current, '国民の休日');
    }
  }

  // 振替休日：日曜の祝日の次の非祝日。
  [...map.entries()].forEach(([date]) => {
    const d = new Date(`${date}T00:00:00`);
    if (d.getDay() !== 0) return;
    let cursor = new Date(d);
    do {
      cursor.setDate(cursor.getDate() + 1);
    } while (map.has(fd(cursor)));
    map.set(fd(cursor), '振替休日');
  });

  return map;
}

const HOLIDAY_CACHE = new Map();
function japaneseHolidayName(date) {
  const d = typeof date === 'string' ? new Date(`${date}T00:00:00`) : date;
  const year = d.getFullYear();
  if (!HOLIDAY_CACHE.has(year)) HOLIDAY_CACHE.set(year, japaneseHolidayMap(year));
  return HOLIDAY_CACHE.get(year).get(fd(d)) || '';
}

function calendarDayClass(dateObject) {
  const date = fd(dateObject);
  const holiday = japaneseHolidayName(date);
  const day = dateObject.getDay();
  return [
    day === 6 ? 'is-saturday' : '',
    day === 0 ? 'is-sunday' : '',
    holiday ? 'is-holiday' : ''
  ].filter(Boolean).join(' ');
}

function filteredCalendarGroups() {
  const q = safeTrim(S.calendarQ).toLowerCase();
  return groupProjects(S.projects).filter(group => {
    const project = group.representative;
    const text = [project.shipNo, project.displayName, project.client, groupEmployeeNames(group)].join(' ').toLowerCase();
    return (!q || text.includes(q)) &&
      (!S.calendarEmployeeId || group.employeeIds.includes(S.calendarEmployeeId)) &&
      groupMatchesStatusFilter(group, S.calendarStatusFilter);
  });
}

function calendarItemsForDate(date, groups = filteredCalendarGroups()) {
  const q = safeTrim(S.calendarQ).toLowerCase();
  const internalItems = internalSchedulesForDate(date).filter(item => {
    if (!q) return true;
    return [item.title, item.note, item.time, internalScheduleTypeLabel(item)].join(' ').toLowerCase().includes(q);
  });
  const projectItems = groups.filter(group => group.dueDates.includes(date));
  return {
    internalItems,
    projectItems,
    html: [
      ...internalItems.map(calendarInternalScheduleBadge),
      ...projectItems.map(calendarProjectBadge)
    ]
  };
}

function openCalendarDayDetail(date) {
  const dialog = $('calendarDayDetailDialog');
  const list = $('calendarDayDetailList');
  if (!dialog || !list) return;
  const items = calendarItemsForDate(date);
  $('calendarDayDetailTitle').textContent = `${jp(date)}の予定 ${items.html.length}件`;
  list.innerHTML = items.html.length
    ? items.html.join('')
    : '<div class="notice">この日の予定はありません。</div>';
  dialog.showModal();
}

function renderCalendar() {
  const host = $('monthlyCalendar');
  if (!host) return;

  const year = S.calendarMonth.getFullYear();
  const month = S.calendarMonth.getMonth();
  $('calendarMonth').textContent = `${year}年${month + 1}月`;

  fillEmployeeFilter('calendarEmployeeFilter', S.calendarEmployeeId);
  if ($('calendarStatusFilter')) $('calendarStatusFilter').value = S.calendarStatusFilter;

  const q = safeTrim(S.calendarQ).toLowerCase();
  const groups = filteredCalendarGroups();

  if ($('calendarResultCount')) $('calendarResultCount').textContent = `${groups.length}案件`;

  const byDate = new Map();
  groups.forEach(group => {
    group.dueDates.forEach(date => {
      if (!byDate.has(date)) byDate.set(date, []);
      byDate.get(date).push(group);
    });
  });

  const firstDay = new Date(year, month, 1).getDay();
  const days = new Date(year, month + 1, 0).getDate();
  const prevDays = new Date(year, month, 0).getDate();
  const cells = [];

  for (let i = 0; i < 42; i += 1) {
    let dateObject;
    let otherMonth = false;

    if (i < firstDay) {
      dateObject = new Date(year, month - 1, prevDays - firstDay + i + 1);
      otherMonth = true;
    } else if (i >= firstDay + days) {
      dateObject = new Date(year, month + 1, i - firstDay - days + 1);
      otherMonth = true;
    } else {
      dateObject = new Date(year, month, i - firstDay + 1);
    }

    const date = fd(dateObject);
    const calendarData = calendarItemsForDate(date, groups);
    const calendarItems = calendarData.html;
    const holidayName = japaneseHolidayName(date);
    const dayClass = calendarDayClass(dateObject);

    cells.push(
      `<div class="calendar-day ${otherMonth ? 'other-month' : ''} ${date === fd(new Date()) ? 'today' : ''} ${dayClass}" data-calendar-date="${esc(date)}">
        <div class="calendar-day-number"><span>${dateObject.getDate()}</span>${holidayName ? `<small class="holiday-label" title="${esc(holidayName)}">${esc(holidayName)}</small>` : ''}</div>
        <div class="calendar-day-projects">
          ${calendarItems.slice(0, 5).join('')}
          ${calendarItems.length > 5 ? `<button type="button" class="calendar-more" data-calendar-more="${esc(date)}">ほか${calendarItems.length - 5}件を見る</button>` : ''}
        </div>
      </div>`
    );
  }

  host.innerHTML =
    '<div class="calendar-weekdays">' +
    ['日', '月', '火', '水', '木', '金', '土'].map((day,index) => `<div class="${index===0?'is-sunday':index===6?'is-saturday':''}">${day}</div>`).join('') +
    '</div><div class="calendar-grid">' +
    cells.join('') +
    '</div>';
}

function normalizeShipNo(value) {
  // 案件番号は形式を固定せず、入力された内容をそのまま保存する。
  // 例: S.2830 / 2830 / A-001 / 任意の管理番号
  return safeTrim(value || '');
}

function noop(){}

function ordered(type) {
  return [...(S.masters[type] || [])].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
}

function employee(id) {
  return S.masters.employees.find(item => item.id === id);
}

function employeeName(id) {
  return employee(id)?.name || '未設定';
}

function projectEmployeeIds(project) {
  const ids = Array.isArray(project.employeeIds) ? project.employeeIds.filter(Boolean) : [];
  if (!ids.length && project.employeeId) ids.push(project.employeeId);
  return [...new Set(ids)];
}

function employeeNames(project) {
  const names = projectEmployeeIds(project).map(employeeName);
  return names.length ? names.join('・') : '未設定';
}

function loadAssigneeProgress() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_ASSIGNEE_PROGRESS) || '{}');
    S.assigneeProgress = saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
  } catch {
    S.assigneeProgress = {};
  }
}

function saveAssigneeProgress() {
  localStorage.setItem(STORAGE_ASSIGNEE_PROGRESS, JSON.stringify(S.assigneeProgress));
}

function loadProjectLifecycle() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_PROJECT_LIFECYCLE) || '{}');
    S.projectLifecycle = saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
  } catch {
    S.projectLifecycle = {};
  }
}

function saveProjectLifecycle() {
  localStorage.setItem(STORAGE_PROJECT_LIFECYCLE, JSON.stringify(S.projectLifecycle));
}

function projectLifecycle(project) {
  const remote = project.portalState?.lifecycle || project.lifecycle;
  const local = S.projectLifecycle[project.id];
  const saved = local && typeof local === 'object' ? local : remote;
  const status = saved?.status === 'delivered'
    ? 'delivered'
    : saved?.status === 'production_complete'
      ? 'production_complete'
      : 'in_progress';
  return {
    status,
    productionCompletedAt: saved?.productionCompletedAt || '',
    productionCompletedBy: saved?.productionCompletedBy || '',
    deliveredAt: saved?.deliveredAt || '',
    deliveredBy: saved?.deliveredBy || ''
  };
}

function lifecycleLabel(status) {
  if (status === 'delivered') return '納品完了';
  if (status === 'production_complete') return '製作完了';
  return '製作中';
}

function lifecycleBadgeHtml(project, compact = false) {
  const lifecycle = projectLifecycle(project);
  return `<span class="project-status status-${esc(lifecycle.status)} ${compact ? 'is-compact' : ''}">${esc(lifecycleLabel(lifecycle.status))}</span>`;
}

function sharedProjectBody(project) {
  const employeeIds = projectEmployeeIds(project);
  const assigneeProgress = projectAssigneeProgress(project);
  const lifecycle = projectLifecycle(project);
  return {
    id: project.id,
    shipNo: project.shipNo || '',
    displayName: project.displayName || '',
    productName: project.productName || '',
    client: project.client || '',
    employeeIds,
    employeeId: employeeIds[0] || '',
    dueDate: project.dueDate || '',
    notes: project.notes || '',
    quantity: project.quantity || 0,
    spec: project.spec || '',
    completed: Boolean(project.completed),
    assigneeProgress,
    lifecycle,
    portalState: { assigneeProgress, lifecycle },
    ...actorPayload()
  };
}



function emergencyProjectSnapshot(projects = []) {
  const snapshot = projects
    .filter(project => !isSharedPortalProject(project))
    .map(project => ({ ...project, employeeIds: projectEmployeeIds(project) }));

  localStorage.setItem('hikari_portal_emergency_project_snapshot', JSON.stringify({
    createdAt: new Date().toISOString(),
    projects: snapshot
  }));

  return snapshot;
}

async function restoreMissingProjects(missingProjects = []) {
  for (const project of missingProjects) {
    try {
      await api(API.projects, {
        method: 'POST',
        body: {
          ...sharedProjectBody(project),
          id: '',
          ...actorPayload()
        }
      });
    } catch {
      // 後続の再取得で復旧状況を確認する。
    }
  }
}



function sharedScheduleMemoSnapshot(sharedProject = null) {
  const parsed = parseSharedPortalState(sharedProject) || {};
  return {
    internalSchedules: Array.isArray(parsed.internalSchedules)
      ? parsed.internalSchedules.map(normalizeInternalSchedule)
      : S.internalSchedules.map(normalizeInternalSchedule),
    stickyNotes:
      parsed.stickyNotes &&
      typeof parsed.stickyNotes === 'object' &&
      !Array.isArray(parsed.stickyNotes)
        ? { ...parsed.stickyNotes }
        : { ...S.stickyNotes }
  };
}

function sharedScheduleMemoEqual(left = {}, right = {}) {
  const a = {
    internalSchedules: Array.isArray(left.internalSchedules)
      ? left.internalSchedules.map(normalizeInternalSchedule)
      : [],
    stickyNotes: left.stickyNotes && typeof left.stickyNotes === 'object'
      ? left.stickyNotes
      : {}
  };
  const b = {
    internalSchedules: Array.isArray(right.internalSchedules)
      ? right.internalSchedules.map(normalizeInternalSchedule)
      : [],
    stickyNotes: right.stickyNotes && typeof right.stickyNotes === 'object'
      ? right.stickyNotes
      : {}
  };
  return JSON.stringify(a) === JSON.stringify(b);
}


async function ensureSharedScheduleMemoPreserved(snapshot, currentProjects = []) {
  return ensureScheduleMemoRecordPreserved(snapshot);
}




async function persistSharedProjectState(projectId) {
  return queueSharedPortalWrite(async () => {
    const latestData = await api(API.projects);
    const allProjects = Array.isArray(latestData.projects)
      ? latestData.projects
      : [];
    const latestProject = allProjects.find(
      item => !isSharedPortalProject(item) && item.id === projectId
    );

    if (!latestProject) {
      throw new Error('更新対象の案件がサーバー上に見つかりません。');
    }

    const localProject =
      S.projects.find(item => item.id === projectId) ||
      latestProject;
    const progress = { ...projectAssigneeProgress(localProject) };
    const lifecycle = { ...projectLifecycle(localProject) };

    // projects.mjs Ver2で保存できる案件拡張項目として、
    // 対象案件1件だけへ進捗とステータスを保存する。
    const body = {
      ...latestProject,
      assigneeProgress: progress,
      lifecycle,
      portalState: {
        ...(latestProject.portalState || {}),
        assigneeProgress: progress,
        lifecycle
      },
      ...actorPayload()
    };

    await api(API.projects, {
      method: 'PUT',
      body
    });

    const confirmedData = await api(API.projects);
    const confirmedProject = (confirmedData.projects || []).find(
      item => !isSharedPortalProject(item) && item.id === projectId
    );

    if (!confirmedProject) {
      throw new Error('更新後の案件を確認できませんでした。');
    }

    const confirmedProgress =
      confirmedProject.portalState?.assigneeProgress ||
      confirmedProject.assigneeProgress ||
      {};
    const confirmedLifecycle =
      confirmedProject.portalState?.lifecycle ||
      confirmedProject.lifecycle ||
      {};

    if (
      JSON.stringify(confirmedProgress) !== JSON.stringify(progress) ||
      JSON.stringify(confirmedLifecycle) !== JSON.stringify(lifecycle)
    ) {
      throw new Error(
        'ステータスの保存結果を確認できませんでした。projects.mjs Ver2のデプロイ状態を確認してください。'
      );
    }

    S.assigneeProgress[projectId] = { ...confirmedProgress };
    S.projectLifecycle[projectId] = { ...confirmedLifecycle };
    saveAssigneeProgress();
    saveProjectLifecycle();

    const localIndex = S.projects.findIndex(item => item.id === projectId);
    if (localIndex >= 0) {
      S.projects[localIndex] = {
        ...S.projects[localIndex],
        assigneeProgress: { ...confirmedProgress },
        lifecycle: { ...confirmedLifecycle },
        portalState: {
          ...(S.projects[localIndex].portalState || {}),
          assigneeProgress: { ...confirmedProgress },
          lifecycle: { ...confirmedLifecycle }
        }
      };
    }

    S.revision = String(
      confirmedData.revision ??
      confirmedData.updatedAt ??
      latestData.revision ??
      S.revision ??
      ''
    );

    return true;
  });
}

async function setProjectLifecycle(projectId, status) {
  const project = S.projects.find(item => item.id === projectId);
  if (!project) return false;

  const previousLifecycle = S.projectLifecycle[projectId]
    ? { ...S.projectLifecycle[projectId] }
    : null;
  const now = new Date().toISOString();
  const actor = employeeName(S.actorEmployeeId);
  const current = projectLifecycle(project);

  if (status === 'production_complete') {
    const summary = assigneeProgressSummary(project);
    if (!summary.total || summary.completed !== summary.total) {
      toast('担当者全員を完了にしてから製作完了にしてください。');
      return false;
    }
    S.projectLifecycle[projectId] = {
      ...current,
      status: 'production_complete',
      productionCompletedAt: now,
      productionCompletedBy: actor,
      deliveredAt: '',
      deliveredBy: ''
    };
  } else if (status === 'delivered') {
    if (current.status !== 'production_complete') {
      toast('先に製作完了にしてください。');
      return false;
    }
    S.projectLifecycle[projectId] = {
      ...current,
      status: 'delivered',
      deliveredAt: now,
      deliveredBy: actor
    };
  } else {
    S.projectLifecycle[projectId] = {
      status: 'in_progress',
      productionCompletedAt: '',
      productionCompletedBy: '',
      deliveredAt: '',
      deliveredBy: ''
    };
  }

  saveProjectLifecycle();
  try {
    await persistSharedProjectState(projectId);
  } catch (error) {
    if (previousLifecycle) S.projectLifecycle[projectId] = previousLifecycle;
    else delete S.projectLifecycle[projectId];
    saveProjectLifecycle();
    renderSchedule();
    renderDeadlines();
    toast(`共有保存に失敗しました：${error.message}`);
    return false;
  }

  renderSchedule();
  renderDeadlines();
  return true;
}

function loadTrash() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_TRASH) || '[]');
    S.trash = Array.isArray(saved) ? saved.filter(item => item && item.trashId && item.project) : [];
  } catch {
    S.trash = [];
  }
}

function saveTrash() {
  localStorage.setItem(STORAGE_TRASH, JSON.stringify(S.trash));
  updateTrashCount();
}

function updateTrashCount() {
  const count = S.trash.length;
  const badge = $('trashCount');
  if (badge) {
    badge.textContent = String(count);
    badge.hidden = count === 0;
  }
}

function trashProjectPayload(project) {
  return {
    shipNo: project.shipNo || '',
    displayName: project.displayName || '',
    productName: project.productName || '',
    client: project.client || '',
    employeeIds: projectEmployeeIds(project),
    employeeId: projectEmployeeIds(project)[0] || '',
    dueDate: project.dueDate || '',
    notes: project.notes || '',
    quantity: project.quantity || 0,
    spec: project.spec || '',
    completed: Boolean(project.completed)
  };
}

function createTrashEntry(project, deletedAt = new Date().toISOString()) {
  return {
    trashId: `trash-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    deletedAt,
    deletedBy: employeeName(S.actorEmployeeId),
    originalProjectId: project.id,
    project: trashProjectPayload(project),
    assigneeProgress: projectAssigneeProgress(project),
    lifecycle: projectLifecycle(project)
  };
}

function addProjectsToTrash(projects) {
  const entries = projects.map(project => createTrashEntry(project));
  const replacingIds = new Set(entries.map(entry => entry.originalProjectId));
  S.trash = [...entries, ...S.trash.filter(item => !replacingIds.has(item.originalProjectId))];
  saveTrash();
  return entries;
}

function addProjectToTrash(project) {
  return addProjectsToTrash([project])[0];
}

function removeTrashEntry(trashId) {
  S.trash = S.trash.filter(item => item.trashId !== trashId);
  saveTrash();
}

function findRestoredProject(entry, beforeIds) {
  const direct = S.projects.find(project => !beforeIds.has(project.id) &&
    project.shipNo === entry.project.shipNo &&
    project.displayName === entry.project.displayName &&
    project.productName === entry.project.productName &&
    project.dueDate === entry.project.dueDate);
  return direct || S.projects.find(project => !beforeIds.has(project.id));
}

async function moveProjectToTrash(project) {
  const snapshot = { ...project };
  await api(`${API.projects}?id=${encodeURIComponent(project.id)}`, { method: 'DELETE', body: actorPayload() });
  addProjectToTrash(snapshot);
  delete S.assigneeProgress[project.id];
  delete S.projectLifecycle[project.id];
  saveAssigneeProgress();
  saveProjectLifecycle();
  return true;
}

async function runWithConcurrency(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor++;
      try {
        results[index] = { status: 'fulfilled', value: await worker(items[index], index) };
      } catch (reason) {
        results[index] = { status: 'rejected', reason };
      }
    }
  });
  await Promise.all(runners);
  return results;
}

async function restoreTrashEntry(trashId) {
  const entry = S.trash.find(item => item.trashId === trashId);
  if (!entry) return toast('ごみ箱の案件が見つかりません。');

  // 復元後にサーバー側で確定したIDを取得するため、一覧を再取得する。
  // 存在しない並び替え関数には依存せず、従来の安定した復元処理を使用する。
  const beforeIds = new Set(S.projects.map(project => project.id));
  await api(API.projects, {
    method: 'POST',
    body: { ...entry.project, ...actorPayload() }
  });
  await load();

  const restored = findRestoredProject(entry, beforeIds);
  if (restored && entry.assigneeProgress) {
    S.assigneeProgress[restored.id] = Object.fromEntries(
      projectEmployeeIds(restored).map(id => [id, entry.assigneeProgress[id] === true])
    );
    saveAssigneeProgress();
  }
  if (restored && entry.lifecycle) {
    S.projectLifecycle[restored.id] = { ...entry.lifecycle };
    saveProjectLifecycle();
  }

  removeTrashEntry(trashId);
  renderTrash();
  toast('案件を復元しました');
}

/* ===== ごみ箱関連 ===== */

async function permanentlyDeleteTrashEntry(trashId) {
  const entry = S.trash.find(item => item.trashId === trashId);
  if (!entry) return;
  const label = `${entry.project.shipNo || ''} ${entry.project.displayName || ''}`.trim() || 'この案件';
  const approved = await confirmDangerAction({
    title: '案件を完全に削除しますか？',
    message: 'ごみ箱から完全に削除すると、元に戻せません。',
    detail: label,
    note: '必要な案件でないことを確認してから実行してください。',
    confirmText: '完全に削除'
  });
  if (!approved) return;
  removeTrashEntry(trashId);
  renderTrash();
  toast('ごみ箱から完全に削除しました');
}

async function emptyTrash() {
  if (!S.trash.length) return;
  const approved = await confirmDangerAction({
    title: 'ごみ箱を空にしますか？',
    message: `ごみ箱にある${S.trash.length}件をすべて完全に削除します。`,
    note: 'この操作は元に戻せません。',
    confirmText: 'すべて完全に削除'
  });
  if (!approved) return;
  S.trash = [];
  saveTrash();
  renderTrash();
  toast('ごみ箱を空にしました');
}

function projectAssigneeProgress(project) {
  const remote = project.portalState?.assigneeProgress || project.assigneeProgress;
  const local = S.assigneeProgress[project.id];
  const saved = local && typeof local === 'object' ? local : remote;
  const current = saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
  return Object.fromEntries(projectEmployeeIds(project).map(id => [id, current[id] === true]));
}

function assigneeProgressSummary(project) {
  const progress = projectAssigneeProgress(project);
  const total = Object.keys(progress).length;
  const completed = Object.values(progress).filter(Boolean).length;
  return { progress, total, completed };
}


async function setAssigneeComplete(projectId, employeeId, completed) {
  const project = S.projects.find(item => item.id === projectId);
  if (!project || !projectEmployeeIds(project).includes(employeeId)) return false;

  const previousProgress = S.assigneeProgress[projectId]
    ? { ...S.assigneeProgress[projectId] }
    : null;
  const previousLifecycle = S.projectLifecycle[projectId]
    ? { ...S.projectLifecycle[projectId] }
    : null;

  const progress = projectAssigneeProgress(project);
  progress[employeeId] = Boolean(completed);
  S.assigneeProgress[projectId] = progress;
  saveAssigneeProgress();

  const summary = assigneeProgressSummary(project);
  const lifecycle = projectLifecycle(project);

  try {
    if (summary.total > 0 && summary.completed === summary.total && lifecycle.status === 'in_progress') {
      const saved = await setProjectLifecycle(projectId, 'production_complete');
      if (!saved) throw new Error('製作完了の共有保存に失敗しました。');
    } else if (!completed && lifecycle.status !== 'in_progress') {
      const saved = await setProjectLifecycle(projectId, 'in_progress');
      if (!saved) throw new Error('製作中への変更を共有保存できませんでした。');
    } else {
      await persistSharedProjectState(projectId);
    }
  } catch (error) {
    if (previousProgress) S.assigneeProgress[projectId] = previousProgress;
    else delete S.assigneeProgress[projectId];
    if (previousLifecycle) S.projectLifecycle[projectId] = previousLifecycle;
    else delete S.projectLifecycle[projectId];
    saveAssigneeProgress();
    saveProjectLifecycle();
    toast(`担当者進捗の共有保存に失敗しました：${error.message}`);
    return false;
  }

  return true;
}

function assigneeProgressHtml(project, effect = '') {
  const { progress, total, completed } = assigneeProgressSummary(project);
  if (!total) return '<p class="muted">担当者が設定されていません。</p>';
  return `<section class="assignee-progress ${esc(effect)}" aria-labelledby="assigneeProgressHeading">
    <div class="assignee-progress-heading">
      <h3 id="assigneeProgressHeading">担当者ごとの完了</h3>
      <strong>${completed} / ${total} 完了</strong>
    </div>
    <div class="assignee-progress-list">
      ${projectEmployeeIds(project).map(id => `<label class="assignee-progress-item ${progress[id] ? 'is-complete' : ''}" style="${employeeColorStyle(id)}">
        <input type="checkbox" data-assignee-complete data-project-id="${esc(project.id)}" value="${esc(id)}" ${progress[id] ? 'checked' : ''}>
        <span class="assignee-progress-check" aria-hidden="true"></span>
        <span class="assignee-progress-name">${esc(employeeName(id))}</span>
        <small>${progress[id] ? '完了' : '未完了'}</small>
      </label>`).join('')}
    </div>
    <p class="assignee-progress-note">チェック状態は共有保存され、ほかのPCにも更新時に反映されます。</p>
  </section>`;
}

function lifecycleDetailHtml(project, effect = '') {
  const lifecycle = projectLifecycle(project);
  const productionMeta = lifecycle.productionCompletedAt
    ? `<small>製作完了：${esc(jpDateTime(lifecycle.productionCompletedAt))}${lifecycle.productionCompletedBy ? ` ／ ${esc(lifecycle.productionCompletedBy)}` : ''}</small>`
    : '';
  const deliveryMeta = lifecycle.deliveredAt
    ? `<small>納品完了：${esc(jpDateTime(lifecycle.deliveredAt))}${lifecycle.deliveredBy ? ` ／ ${esc(lifecycle.deliveredBy)}` : ''}</small>`
    : '';

  let actions = '';
  if (lifecycle.status === 'production_complete') {
    actions = `<button type="button" class="delivery-complete-button" data-lifecycle="delivered" data-project-id="${esc(project.id)}">納品完了にする</button>`;
  } else if (lifecycle.status === 'delivered') {
    actions = `<button type="button" class="secondary" data-lifecycle="production_complete" data-project-id="${esc(project.id)}">納品完了を取り消す</button>`;
  }

  const productionDone = lifecycle.status === 'production_complete' || lifecycle.status === 'delivered';
  const delivered = lifecycle.status === 'delivered';

  return `<section class="project-lifecycle ${esc(effect)}">
    <div class="project-lifecycle-heading">
      <div><h3>案件ステータス</h3><p>担当者全員の完了で製作完了へ自動更新され、納品完了のみここで操作します。</p></div>
      ${lifecycleBadgeHtml(project)}
    </div>
    <div class="project-lifecycle-steps status-${esc(lifecycle.status)}" aria-label="案件の進捗">
      <span class="is-done">受注</span><i></i>
      <span class="${lifecycle.status === 'in_progress' ? 'is-current' : 'is-done'}">製作中</span><i></i>
      <span class="${productionDone ? (delivered ? 'is-done' : 'is-done is-current') : ''}">製作完了</span><i></i>
      <span class="${delivered ? 'is-done is-current' : ''}">納品完了</span>
    </div>
    <div class="project-lifecycle-meta">${productionMeta}${deliveryMeta}</div>
    ${lifecycle.status === 'in_progress' ? '<p class="project-lifecycle-note">最後の担当者が完了すると、自動で「製作完了」に切り替わります。</p>' : ''}
    ${actions ? `<div class="project-lifecycle-actions">${actions}</div>` : ''}
    <p class="project-lifecycle-storage-note">ステータスは共有保存され、ほかのPCにも反映されます。</p>
  </section>`;
}

function actorPayload() {
  const item = employee(S.actorEmployeeId);
  return {
    actorId: S.actorEmployeeId,
    actorEmployeeId: S.actorEmployeeId,
    actorName: item?.name || ''
  };
}

function employeeColorStyle(id) {
  const index = Math.max(0, ordered('employees').findIndex(item => item.id === id));
  const hues = [215, 145, 28, 275, 350, 185, 52, 245];
  const hue = hues[index % hues.length];
  return `--employee-hue:${hue};`;
}

function ensureActorUi() {
  if (!$('actorDialog')) {
    document.body.insertAdjacentHTML('beforeend', `
      <dialog id="actorDialog" class="actor-dialog">
        <form id="actorForm">
          <header>
            <div>
              <h2>光ポータルへようこそ</h2>
              <p class="muted">最初に、あなたのお名前を選択してください。</p>
            </div>
          </header>
          <fieldset class="employee-fieldset">
            <legend>あなたのお名前</legend>
            <div id="actorChoices" class="employee-choices"></div>
            <p id="actorError" class="error"></p>
          </fieldset>
          <footer>
            <button type="submit" class="primary">開始する</button>
          </footer>
        </form>
      </dialog>
      <dialog id="actorSettingsDialog" class="actor-dialog">
        <form id="actorSettingsForm">
          <header>
            <div>
              <h2>利用者設定</h2>
              <p class="muted">更新履歴に記録する名前を変更できます。</p>
            </div>
            <button type="button" data-close aria-label="閉じる">×</button>
          </header>
          <fieldset class="employee-fieldset">
            <legend>現在操作している人</legend>
            <div id="actorSettingsChoices" class="employee-choices"></div>
            <p id="actorSettingsError" class="error"></p>
          </fieldset>
          <footer>
            <button type="button" class="secondary" data-close>キャンセル</button>
            <button type="submit" class="primary">変更する</button>
          </footer>
        </form>
      </dialog>
    `);
  }

  const oldSelector = document.querySelector('.actor-selector');
  if (oldSelector) oldSelector.remove();

  updateActorStatus();
}

function renderActorChoices(containerId, selectedId = '') {
  const container = $(containerId);
  if (!container) return;
  const employees = ordered('employees').filter(item => item.active !== false);
  container.innerHTML = employees.map(item => `
    <label class="employee-choice" style="${employeeColorStyle(item.id)}">
      <input type="radio" name="${containerId}" value="${esc(item.id)}" ${item.id === selectedId ? 'checked' : ''}>
      <span>${esc(item.name)}</span>
    </label>
  `).join('') || '<p class="notice">社員マスタが登録されていません。</p>';
}

function validateStoredActor() {
  if (S.actorEmployeeId && employee(S.actorEmployeeId)?.active !== false) return true;
  S.actorEmployeeId = '';
  localStorage.removeItem(STORAGE_ACTOR_ID);
  return false;
}

function requestActorIfNeeded() {
  if (validateStoredActor()) return;
  renderActorChoices('actorChoices');
  const dialog = $('actorDialog');
  if (dialog && !dialog.open) dialog.showModal();
}

function updateActorStatus() {
  const status = $('currentActorStatus');
  if (!status) return;
  const item = employee(S.actorEmployeeId);
  status.textContent = item ? `利用者：${item.name}` : '利用者：未設定';
  status.style.cssText = item ? employeeColorStyle(item.id) : '';
}

function setActor(id) {
  S.actorEmployeeId = id;
  localStorage.setItem(STORAGE_ACTOR_ID, id);
  updateActorStatus();
}

function fillDatalist(type) {
  return ordered(type).filter(item => item.active !== false).map(item => `<option value="${esc(item.name)}"></option>`).join('');
}

function optionHtml(type, blank = '選択してください') {
  return `<option value="">${esc(blank)}</option>` + ordered(type).filter(item => item.active !== false).map(item => `<option value="${esc(item.id)}">${esc(item.name)}</option>`).join('');
}

function renderEmployeeCheckboxes(containerId, selectedIds = []) {
  const container = $(containerId);
  if (!container) return;
  const selected = new Set(selectedIds);
  container.innerHTML = ordered('employees').filter(item => item.active !== false).map(item => `
    <label class="employee-choice" style="${employeeColorStyle(item.id)}">
      <input type="checkbox" value="${esc(item.id)}" ${selected.has(item.id) ? 'checked' : ''}>
      <span>${esc(item.name)}</span>
    </label>
  `).join('');
}

function checkedValues(containerId) {
  return [...document.querySelectorAll(`#${containerId} input[type="checkbox"]:checked`)].map(input => input.value);
}

function fillSelects() {
  if ($('displayNameList')) $('displayNameList').innerHTML = fillDatalist('displayNames');
  if ($('clientList')) $('clientList').innerHTML = fillDatalist('clients');
  if ($('importEmployee')) $('importEmployee').innerHTML = optionHtml('employees', '担当者を選択');
  renderEmployeeCheckboxes('employeeChoices');
  renderEmployeeCheckboxes('importEmployeeChoices');
  const commonDropdownHost = $('importEmployeeDropdownHost');
  if (commonDropdownHost) commonDropdownHost.innerHTML = employeeMultiDropdownHtml('importEmployeeDropdown', []);
  renderActorChoices('actorChoices', S.actorEmployeeId);
  renderActorChoices('actorSettingsChoices', S.actorEmployeeId);
  if ($('historyActorFilter')) {
    const current = $('historyActorFilter').value;
    $('historyActorFilter').innerHTML = '<option value="">すべて</option>' +
      ordered('employees').map(item => `<option value="${esc(item.name)}">${esc(item.name)}</option>`).join('');
    $('historyActorFilter').value = [...$('historyActorFilter').options].some(option => option.value === current) ? current : '';
  }
  if ($('employeeChoicesField')) $('employeeChoicesField').hidden = false;
  if ($('legacyImportEmployeeLabel')) $('legacyImportEmployeeLabel').hidden = true;
  if ($('importEmployeeChoicesField')) $('importEmployeeChoicesField').hidden = true;
}

function filtered() {
  const q = S.q.trim().toLowerCase();
  return S.projects.filter(project => !q || [
    project.shipNo, project.displayName, project.client,
    project.spec, project.notes, employeeNames(project)
  ].join(' ').toLowerCase().includes(q));
}

function projectGroupKey(project) {
  return JSON.stringify([
    String(project.shipNo || '').trim(),
    String(project.displayName || '').trim(),
    String(project.client || '').trim()
  ]);
}

function groupProjects(projects = filtered()) {
  const map = new Map();
  projects.forEach(project => {
    const key = projectGroupKey(project);
    if (!map.has(key)) map.set(key, { key, projects: [] });
    map.get(key).projects.push(project);
  });
  return [...map.values()].map(group => {
    group.projects.sort((a, b) => String(a.dueDate).localeCompare(String(b.dueDate)));
    group.representative = group.projects[0];
    group.employeeIds = [...new Set(group.projects.flatMap(projectEmployeeIds))];
    group.dueDates = [...new Set(group.projects.map(project => project.dueDate).filter(Boolean))].sort();
    return group;
  });
}

function projectGroup(projectOrId) {
  const project = typeof projectOrId === 'string' ? S.projects.find(item => item.id === projectOrId) : projectOrId;
  if (!project) return null;
  const key = projectGroupKey(project);
  return groupProjects(S.projects).find(group => group.key === key) || null;
}

function groupLifecycleStatus(group) {
  const statuses = group.projects.map(project => projectLifecycle(project).status);
  if (statuses.length && statuses.every(status => status === 'delivered')) return 'delivered';
  if (statuses.length && statuses.every(status => status === 'production_complete' || status === 'delivered')) return 'production_complete';
  return 'in_progress';
}

function groupLifecycleBadgeHtml(group, compact = false) {
  const status = groupLifecycleStatus(group);
  return `<span class="project-status status-${esc(status)} ${compact ? 'is-compact' : ''}">${esc(lifecycleLabel(status))}</span>`;
}

function groupDueLabel(group) {
  if (!group.dueDates.length) return '納期未設定';
  if (group.dueDates.length === 1) return jp(group.dueDates[0]);
  return `${jp(group.dueDates[0])}〜${jp(group.dueDates[group.dueDates.length - 1])}`;
}

function groupEmployeeNames(group) {
  return group.employeeIds.map(employeeName).filter(Boolean).join('・') || '未設定';
}

function groupCard(group, employeeId) {
  const project = group.representative;
  const status = groupLifecycleStatus(group);
  return `<button class="job group-job lifecycle-${esc(status)}" style="${employeeColorStyle(employeeId)}" data-group-detail="${esc(project.id)}"><span class="job-topline"><b>${esc(project.shipNo || '—')}</b>${groupLifecycleBadgeHtml(group, true)}</span><span>${esc(project.displayName || '—')}</span><small>${group.projects.length}明細${group.dueDates.length > 1 ? ` ／ ${esc(groupDueLabel(group))}` : ''}</small></button>`;
}

function renderSchedule() {
  const year = S.month.getFullYear();
  const month = S.month.getMonth();
  if ($('month')) $('month').textContent = `${year}年${month + 1}月`;
  const employees = ordered('employees').filter(item => item.active !== false);
  if ($('emptyEmployees')) $('emptyEmployees').textContent = employees.length ? '' : '社員マスタを登録すると、職員別スケジュールが表示されます。';
  const days = new Date(year, month + 1, 0).getDate();
  const groups = groupProjects(filtered());
  let html = '<thead><tr><th class="date-col">日付</th><th class="date-memo-col" aria-label="日付メモ"></th><th class="internal-col">社内スケジュール</th>' + employees.map(item => `<th style="${employeeColorStyle(item.id)}">${esc(item.name)}</th>`).join('') + '</tr></thead><tbody>';
  for (let day = 1; day <= days; day++) {
    const dateObject = new Date(year, month, day);
    const date = fd(dateObject);
    const holidayName = japaneseHolidayName(date);
    const dayClass = calendarDayClass(dateObject);
    html += `<tr data-schedule-date="${esc(date)}" class="${dayClass}"><th>${esc(jp(date))}${holidayName ? `<small class="schedule-holiday-label">${esc(holidayName)}</small>` : ''}</th><td class="date-memo-cell">${stickyNoteCellHtml(date)}</td><td class="internal-schedule-cell">${internalScheduleHtml(date)}</td>` + employees.map(item => {
      const cards = groups.filter(group => group.dueDates[0] === date && group.employeeIds.includes(item.id)).map(group => groupCard(group, item.id)).join('');
      return `<td>${cards}</td>`;
    }).join('') + `</tr>`;
  }
  html += '</tbody>';
  if ($('scheduleTable')) $('scheduleTable').innerHTML = html;
}

function scrollScheduleToToday({ behavior = 'auto' } = {}) {
  const wrap = document.querySelector('.schedule-wrap');
  const table = $('scheduleTable');
  if (!wrap || !table) return;
  const now = new Date();
  if (S.month.getFullYear() !== now.getFullYear() || S.month.getMonth() !== now.getMonth()) { wrap.scrollTop = 0; return; }
  const row = table.querySelector(`[data-schedule-date="${fd(now)}"]`);
  if (!row) return;
  const head = table.querySelector('thead');
  const target = Math.max(0, row.offsetTop - (head?.offsetHeight || 0));
  wrap.scrollTo({ top: target, behavior });
}


function renderDeadlines() {
  const statusOrder = { in_progress: 0, production_complete: 1, delivered: 2 };

  fillEmployeeFilter('deadlineEmployeeFilter', S.deadlineEmployeeId);
  if ($('deadlineStatusFilter')) $('deadlineStatusFilter').value = S.deadlineStatusFilter;

  const groups = groupProjects(filtered())
    .filter(group =>
      (!S.deadlineEmployeeId || group.employeeIds.includes(S.deadlineEmployeeId)) &&
      groupMatchesStatusFilter(group, S.deadlineStatusFilter)
    )
    .sort((a, b) =>
      statusOrder[groupLifecycleStatus(a)] - statusOrder[groupLifecycleStatus(b)] ||
      String(a.dueDates[0] || '').localeCompare(String(b.dueDates[0] || ''))
    );

  if ($('deadlineResultCount')) $('deadlineResultCount').textContent = `${groups.length}案件`;

  const selectedGroups = groups.filter(group =>
    group.projects.every(project => S.selectedProjectIds.has(project.id))
  );
  const count = selectedGroups.length;

  const toolbar = `<div class="deadline-selection-toolbar">
    <button type="button" id="selectVisible" class="secondary">表示中をすべて選択</button>
    <button type="button" id="clearProjectSelection" class="secondary">選択をすべて解除</button>
    <strong id="selectedProjectCount">${count}案件選択中</strong>
    <button type="button" id="bulkDeleteProjects" class="danger" ${count ? '' : 'disabled'}>
      選択した${count}案件をごみ箱へ
    </button>
  </div>`;

  const items = groups.length
    ? groups.map(group => {
        const project = group.representative;
        const checked = group.projects.every(item => S.selectedProjectIds.has(item.id));
        const more = group.projects.length > 2 ? `ほか${group.projects.length - 2}件` : '';
        const summary = group.projects.reduce(
          (acc, item) => {
            const progress = assigneeProgressSummary(item);
            acc.completed += progress.completed;
            acc.total += progress.total;
            return acc;
          },
          { completed: 0, total: 0 }
        );
        const overdue = groupIsOverdue(group);

        return `<article class="deadline grouped-deadline deadline-one-line lifecycle-${esc(groupLifecycleStatus(group))} ${overdue ? 'is-overdue' : ''}">
          <input type="checkbox" class="project-select" data-select-group="${esc(project.id)}" ${checked ? 'checked' : ''} aria-label="${esc(project.shipNo)}を選択">
          <time>${esc(groupDueLabel(group))}</time>
          ${overdue ? '<span class="overdue-badge">納期超過</span>' : groupLifecycleBadgeHtml(group, true)}
          <button type="button" data-group-detail="${esc(project.id)}" class="deadline-main-link">
            <strong>${esc(project.shipNo || '—')}</strong>
            <span>${esc(project.displayName || '—')}</span>
          </button>
          <span class="deadline-inline-meta">
            ${group.projects.length}明細${more ? ` ／ ${esc(more)}` : ''} ／ ${esc(groupEmployeeNames(group))}
            ${summary.total ? ` ／ 担当完了 ${summary.completed}/${summary.total}` : ''}
          </span>
          <button type="button" class="secondary" data-group-detail="${esc(project.id)}">詳細</button>
          <button type="button" class="danger ghost-danger" data-group-delete="${esc(project.id)}">ごみ箱へ</button>
        </article>`;
      }).join('')
    : '<div class="notice">条件に一致する案件はありません。</div>';

  if ($('deadlineList')) $('deadlineList').innerHTML = toolbar + items;
}

function renderTrash() {
  const host = $('trashList');
  if (!host) return;
  updateTrashCount();
  if (!S.trash.length) {
    host.innerHTML = '<div class="notice trash-empty"><strong>ごみ箱は空です。</strong><span>削除した案件はここから復元できます。</span></div>';
    const emptyButton = $('emptyTrash');
    if (emptyButton) emptyButton.disabled = true;
    return;
  }
  const emptyButton = $('emptyTrash');
  if (emptyButton) emptyButton.disabled = false;
  host.innerHTML = S.trash.map(entry => {
    const project = entry.project;
    const names = projectEmployeeIds(project).map(employeeName).join('・') || '未設定';
    return `<article class="trash-item">
      <div class="trash-item-main">
        <div class="trash-item-title"><strong>${esc(project.shipNo || '—')} ${esc(project.displayName || '')}</strong></div>
        <dl>
          <div><dt>納期</dt><dd>${esc(jp(project.dueDate))}</dd></div>
          <div><dt>担当者</dt><dd>${esc(names)}</dd></div>
          <div><dt>状態</dt><dd>${entry.lifecycle ? esc(lifecycleLabel(entry.lifecycle.status)) : '製作中'}</dd></div>
          <div><dt>削除日時</dt><dd>${esc(jpDateTime(entry.deletedAt))}</dd></div>
          <div><dt>削除した人</dt><dd>${esc(entry.deletedBy || '未設定')}</dd></div>
        </dl>
      </div>
      <div class="trash-item-actions">
        <button type="button" class="primary" data-trash-restore="${esc(entry.trashId)}">復元</button>
        <button type="button" class="danger" data-trash-delete="${esc(entry.trashId)}">完全削除</button>
      </div>
    </article>`;
  }).join('');
}

const masterLabels = { clients: '得意先', displayNames: '部門', employees: '職員' };
const masterOrder = ['clients', 'displayNames', 'employees'];
function masterCardHtml(type) {
  const content = `<form data-master="${type}"><input placeholder="${masterLabels[type]}名"><button class="primary">追加</button></form><div>${ordered(type).map((item, index, array) => `<div class="master-item ${item.active === false ? 'inactive' : ''}"><span>${esc(item.name)}</span><div class="master-actions"><button type="button" data-move="up" data-id="${esc(item.id)}" data-type="${type}" ${index === 0 ? 'disabled' : ''}>↑</button><button type="button" data-move="down" data-id="${esc(item.id)}" data-type="${type}" ${index === array.length - 1 ? 'disabled' : ''}>↓</button><button type="button" data-medit="${esc(item.id)}" data-type="${type}">変更</button><button type="button" data-mtoggle="${esc(item.id)}" data-type="${type}">${item.active === false ? '表示' : '非表示'}</button><button type="button" data-mdelete="${esc(item.id)}" data-type="${type}">削除</button></div></div>`).join('') || '<p class="muted">登録なし</p>'}</div>`;
  if (type === 'employees') return `<details class="master-card master-card-collapsible"><summary><span>職員マスタ</span><small>ほぼ固定のため通常は非表示</small></summary><div class="master-card-body">${content}</div></details>`;
  return `<section class="master-card"><h3>${masterLabels[type]}マスタ</h3>${content}</section>`;
}
function renderMasters() {
  if (!$('masterGrid')) return;
  $('masterGrid').innerHTML = masterOrder.map(masterCardHtml).join('');
}

function render() {
  renderSchedule();
  renderDeadlines();
  renderMasters();
  renderTrash();
  renderCalendar();
  renderInternalScheduleList();
  renderHomeAssist();
  renderDutyMasters();
  fillSelects();
}

async function load({ silent = false } = {}) {
  try {
    const [projectData, masterData, materialData] = await Promise.all([
      api(API.projects),
      api(API.masters),
      api(API.materials).catch(() => ({ initialized: false, materials: [] }))
    ]);

    // 共有レコード作成時に社員マスタを参照できるよう、最初にマスタを確定する。
    S.masters = masterData.masters || S.masters;

    const allProjects = projectData.projects || [];
    const sharedPortalProject = allProjects.find(isScheduleMemoSharedProject) || null;
    const statusSharedProject = allProjects.find(isStatusSharedProject) || null;
    const materialSharedProject = allProjects.find(isMaterialSharedProject) || null;

    S.sharedPortalProjectId = sharedPortalProject?.id || '';
    S.statusSharedProjectId = statusSharedProject?.id || '';
    S.materialSharedProjectId = materialSharedProject?.id || '';

    S.projects = allProjects
      .filter(project => !isSharedPortalProject(project))
      .map(project => ({
        ...project,
        displayName: stripApiEmptyText(project.displayName),
        productName: stripApiEmptyText(project.productName),
        employeeIds: projectEmployeeIds(project)
      }));

    // 社内予定とメモは専用共有レコードから読み込む。
    if (sharedPortalProject) {
      applySharedPortalState(sharedPortalProject);
    }

    // 材料マスタは専用API（Netlify Blobs）を正本として全PC共有する。
    // 初回のみ旧SYS.PORTAL.MATERIALまたは旧ローカルデータから自動移行する。
    if (materialData?.initialized) {
      S.materials = Array.isArray(materialData.materials)
        ? materialData.materials.map(normalizeMaterial)
        : [];
      localStorage.setItem(STORAGE_MATERIALS, JSON.stringify(S.materials));
      renderMaterialMaster();
    } else {
      let migrationMaterials = [];
      if (materialSharedProject) {
        const legacy = normalizeMaterialSharedState(
          parseMaterialSharedState(materialSharedProject) || {}
        );
        migrationMaterials = legacy.materials;
      } else if (Array.isArray(S.materials)) {
        migrationMaterials = S.materials.map(normalizeMaterial);
      }

      if (migrationMaterials.length) {
        const migrated = await api(API.materials, {
          method: 'PUT',
          body: { schemaVersion: 2, materials: migrationMaterials }
        });
        S.materials = Array.isArray(migrated.materials)
          ? migrated.materials.map(normalizeMaterial)
          : migrationMaterials;
        localStorage.setItem(STORAGE_MATERIALS, JSON.stringify(S.materials));
        renderMaterialMaster();
      }
    }

    // RC5では進捗・ステータスを各案件本体から読み込む。
    // RC4以前のSYS.PORTAL.STATUSは移行用の予備データとしてのみ参照する。
    const legacyStatusState = statusSharedProject
      ? normalizeStatusSharedState(
          parseStatusSharedState(statusSharedProject) || {}
        )
      : { assigneeProgress: {}, projectLifecycle: {} };

    const nextProgress = {};
    const nextLifecycle = {};

    S.projects.forEach(project => {
      const projectProgress =
        project.portalState?.assigneeProgress ||
        project.assigneeProgress;
      const projectLifecycleValue =
        project.portalState?.lifecycle ||
        project.lifecycle;

      const fallbackProgress =
        legacyStatusState.assigneeProgress?.[project.id];
      const fallbackLifecycle =
        legacyStatusState.projectLifecycle?.[project.id];

      if (
        projectProgress &&
        typeof projectProgress === 'object' &&
        !Array.isArray(projectProgress)
      ) {
        nextProgress[project.id] = { ...projectProgress };
      } else if (fallbackProgress) {
        nextProgress[project.id] = { ...fallbackProgress };
      }

      if (
        projectLifecycleValue &&
        typeof projectLifecycleValue === 'object' &&
        !Array.isArray(projectLifecycleValue)
      ) {
        nextLifecycle[project.id] = { ...projectLifecycleValue };
      } else if (fallbackLifecycle) {
        nextLifecycle[project.id] = { ...fallbackLifecycle };
      }
    });

    // 同期時に取得したサーバー値で、このPCのローカル状態を置き換える。
    // 操作中は従来どおりローカル優先のため、担当者チェックの即時反映を壊さない。
    S.assigneeProgress = nextProgress;
    S.projectLifecycle = nextLifecycle;

    // 詳細画面・一覧・月間表示が同じ同期値を参照できるよう、
    // 案件オブジェクトにも読み込んだ進捗とステータスを反映する。
    S.projects = S.projects.map(project => {
      const progress = nextProgress[project.id];
      const lifecycle = nextLifecycle[project.id];

      return {
        ...project,
        ...(progress ? { assigneeProgress: { ...progress } } : {}),
        ...(lifecycle ? { lifecycle: { ...lifecycle } } : {}),
        portalState: {
          ...(project.portalState || {}),
          ...(progress ? { assigneeProgress: { ...progress } } : {}),
          ...(lifecycle ? { lifecycle: { ...lifecycle } } : {})
        }
      };
    });

    saveAssigneeProgress();
    saveProjectLifecycle();
    S.revision = String(projectData.revision ?? projectData.updatedAt ?? S.revision ?? '');
    render();
    requestAnimationFrame(() => scrollScheduleToToday());
    updateActorStatus();
    requestActorIfNeeded();
    const lastUpdated = $('lastUpdated');
    const now = new Date();
    S.lastAutoSyncAt = now.toISOString();
    if (lastUpdated) lastUpdated.textContent = `最終更新：${new Intl.DateTimeFormat('ja-JP', { hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(now)}`;
    renderSyncDetail();
  } catch (error) {
    // 共有データに問題があっても、取得済みのローカルデータで画面を描画する。
    try { render(); } catch {}
    if (!silent) toast(error.message);
  }
}

function openGroupDetail(id) {
  const group = projectGroup(id);
  if (!group) return toast('案件が見つかりません。');
  const project = group.representative;
  const lineItems = group.projects.map((item, index) => `
    <article class="group-detail-line lifecycle-${esc(projectLifecycle(item).status)}">
      <div class="group-detail-line-number">${index + 1}</div>
      <div class="group-detail-line-main">
        <div class="group-detail-line-heading"><h3>明細 ${index + 1}</h3>${lifecycleBadgeHtml(item, true)}</div>
        <dl>
          <div><dt>数量</dt><dd>${item.quantity ? esc(item.quantity) : '—'}</dd></div>
          <div><dt>納期</dt><dd>${esc(jp(item.dueDate))}</dd></div>
          <div><dt>担当者</dt><dd>${esc(employeeNames(item))}</dd></div>
          <div><dt>仕様</dt><dd>${esc(item.spec || '—')}</dd></div>
        </dl>
      </div>
      <div class="group-detail-line-actions">
        <button type="button" class="secondary" data-detail="${esc(item.id)}">明細詳細</button>
        <button type="button" class="secondary" data-copy-project="${esc(item.id)}">コピー</button><button type="button" class="secondary" data-detail-edit="${esc(item.id)}">編集</button>
        <button type="button" class="danger ghost-danger" data-request-delete="${esc(item.id)}">ごみ箱へ</button>
      </div>
    </article>`).join('');
  $('detailBody').innerHTML = `<header><div><p class="dialog-eyebrow">案件単位表示</p><h2>${esc(project.shipNo || '—')} ${esc(project.displayName || '—')}</h2></div><button type="button" data-close>×</button></header>
    <section class="group-detail-summary">
      <dl><div><dt>得意先</dt><dd>${esc(project.client || '—')}</dd></div><div><dt>明細数</dt><dd>${group.projects.length}件</dd></div><div><dt>納期</dt><dd>${esc(groupDueLabel(group))}</dd></div><div><dt>担当者</dt><dd>${esc(groupEmployeeNames(group))}</dd></div></dl>
      ${groupLifecycleBadgeHtml(group)}
    </section>
    <section class="group-detail-lines"><div class="group-detail-section-heading"><h3>製作明細</h3><span>${group.projects.length}件</span></div>${lineItems}</section>
    <footer class="detail-actions"><button type="button" class="secondary" data-close>閉じる</button></footer>`;
  $('detailDialog').showModal();
}

function openDetail(id, effect = '') {
  const project = S.projects.find(item => item.id === id);
  if (!project) return toast('案件が見つかりません。');
  const group = projectGroup(project);
  const backButton = group && group.projects.length > 1 ? `<button type="button" class="detail-back-button" data-group-detail="${esc(project.id)}">← 案件明細一覧へ</button>` : '';
  $('detailBody').innerHTML = `<header><div>${backButton}<h2>明細詳細</h2></div><button type="button" data-close>×</button></header><dl><dt>番船</dt><dd>${esc(project.shipNo || '—')}</dd><dt>表示名</dt><dd>${esc(project.displayName || '—')}</dd><dt>数量</dt><dd>${project.quantity ? esc(project.quantity) : '—'}</dd><dt>仕様</dt><dd>${esc(project.spec || '—')}</dd><dt>担当者</dt><dd>${esc(employeeNames(project))}</dd><dt>得意先</dt><dd>${esc(project.client || '—')}</dd><dt>納期</dt><dd>${esc(jp(project.dueDate))}</dd><dt>メモ</dt><dd>${esc(project.notes || '—')}</dd></dl>${assigneeProgressHtml(project, effect === 'progress-updated' ? effect : '')}${lifecycleDetailHtml(project, effect)}<footer class="detail-actions"><button type="button" class="secondary" data-close>閉じる</button><div><button type="button" class="secondary" data-copy-project="${esc(project.id)}">コピー</button><button type="button" class="secondary" data-detail-edit="${esc(project.id)}">編集</button><button type="button" class="danger" data-request-delete="${esc(project.id)}">ごみ箱へ</button></div></footer>`;
  $('detailDialog').showModal();
}

function openProject(id = '') {
  const project = S.projects.find(item => item.id === id);
  $('projectId').value = project?.id || '';
  $('shipNo').value = project?.shipNo || '';
  $('displayName').value = project?.displayName || '';
  $('client').value = project?.client || '';
  $('dueDate').value = project?.dueDate || '';
  $('notes').value = project?.notes || '';
  $('projectHeading').textContent = project ? '案件を編集' : '案件を追加';
  $('projectError').textContent = '';
  $('employeeChoiceError').textContent = '';
  renderEmployeeCheckboxes('employeeChoices', project ? projectEmployeeIds(project) : []);
  $('projectDialog').showModal();
  setTimeout(() => { const input = $('shipNo'); input.focus(); input.setSelectionRange(input.value.length, input.value.length); }, 0);
}

function requestDelete(id) {
  const project = S.projects.find(item => item.id === id);
  if (!project) return toast('案件が見つかりません。');
  S.pendingDeleteId = id;
  $('deleteTarget').textContent = `${project.shipNo || ''} ${project.displayName || ''}`.trim();
  if ($('detailDialog').open) $('detailDialog').close();
  $('deleteDialog').showModal();
}

async function confirmDelete() {
  if (!S.pendingDeleteId) return;
  const project = S.projects.find(item => item.id === S.pendingDeleteId);
  if (!project) return toast('案件が見つかりません。');
  try {
    await moveProjectToTrash(project);
    S.selectedProjectIds.delete(S.pendingDeleteId);
    S.pendingDeleteId = '';
    $('deleteDialog').close();
    await load();
    toast('案件をごみ箱へ移動しました');
  } catch (error) { toast(error.message); }
}

function openImport() {
  if (!ordered('employees').some(item => item.active !== false)) return toast('先に社員マスタを登録してください。');
  $('importForm').reset();
  $('importShipNo').value = '';
  $('importDueDate').value = fd(new Date());
  $('importStep1').hidden = false;
  $('importStep2').hidden = true;
  $('importReadError').textContent = '';
  $('importError').textContent = '';
  S.importItems = [];
  renderEmployeeCheckboxes('importEmployeeChoices');
  const commonDropdownHost = $('importEmployeeDropdownHost');
  if (commonDropdownHost) commonDropdownHost.innerHTML = employeeMultiDropdownHtml('importEmployeeDropdown', []);
  $('importDialog').showModal();
}

function fileBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(new Error('ファイルを読み込めませんでした。'));
    reader.readAsDataURL(file);
  });
}

function findMasahiroId() {
  const normalized = value => String(value || '').replace(/[\s　]/g, '').toLowerCase();
  return ordered('employees').find(item => ['マサヒーロー', 'まさひーろー', 'masahiro'].includes(normalized(item.name)))?.id || '';
}

function normalizeImportText(value) {
  return String(value || '').normalize('NFKC').replace(/[\s　]+/g, '');
}

function isEtching(item) {
  return /エッチング|腐食/i.test(normalizeImportText([item.productName, item.productName2, item.spec, item.remarks].filter(Boolean).join(' ')));
}

function isImportableItem(item) {
  const product = normalizeImportText([item.productName, item.productName2].filter(Boolean).join(' '));
  const quantity = Number(item.quantity);
  if (!product || /^【.*】$/.test(product)) return false;
  if (/見積総合計金額|見積外消費税|総合計|消費税|追加価格|注意事項/.test(product)) return false;
  if (Number.isFinite(quantity) && quantity <= 0) return false;
  return true;
}

function employeeMultiDropdownHtml(containerId, selectedIds = [], autoEtching = false) {
  const selected = new Set(selectedIds);
  const employees = ordered('employees').filter(item => item.active !== false);
  const selectedNames = employees.filter(item => selected.has(item.id)).map(item => item.name);
  const label = selectedNames.length ? selectedNames.join('・') : '担当者を選択';
  const choices = employees.map(item => `
    <label class="employee-choice" style="${employeeColorStyle(item.id)}">
      <input type="checkbox" value="${esc(item.id)}" ${selected.has(item.id) ? 'checked' : ''}>
      <span>${esc(item.name)}</span>
    </label>
  `).join('');
  return `<details class="employee-multi-dropdown ${autoEtching ? 'auto-etching' : ''}" id="${esc(containerId)}">
    <summary><span class="employee-multi-label">${esc(label)}</span><span class="employee-multi-count">${selectedNames.length ? `（${selectedNames.length}名）` : ''}</span></summary>
    <div class="employee-multi-panel">${choices}<button type="button" class="secondary employee-multi-close">閉じる</button></div>
  </details>`;
}

function updateEmployeeMultiLabel(details) {
  if (!details) return;
  const ids = [...details.querySelectorAll('input[type="checkbox"]:checked')].map(input => input.value);
  const names = ids.map(employeeName);
  const label = details.querySelector('.employee-multi-label');
  const count = details.querySelector('.employee-multi-count');
  if (label) label.textContent = names.length ? names.join('・') : '担当者を選択';
  if (count) count.textContent = names.length ? `（${names.length}名）` : '';
}

function setEmployeeMultiValues(details, selectedIds = []) {
  if (!details) return;
  const selected = new Set(selectedIds);
  details.querySelectorAll('input[type="checkbox"]').forEach(input => { input.checked = selected.has(input.value); });
  updateEmployeeMultiLabel(details);
}

function rowEmployeeSelect(index, selectedIds = [], autoEtching = false) {
  return `<div class="import-assignee-select-wrap ${autoEtching ? 'auto-etching' : ''}" data-import-employees="${index}">
    ${employeeMultiDropdownHtml(`importEmployeeDropdown-${index}`, selectedIds, autoEtching)}
  </div>`;
}

function renderImportRows() {
  const masahiroId = findMasahiroId();
  let hasAutoAssign = false;
  $('importRows').innerHTML = S.importItems.map((item, index) => {
    const autoEtching = isEtching(item) && Boolean(masahiroId);
    const selectedIds = autoEtching ? [masahiroId] : [];
    if (selectedIds.length) hasAutoAssign = true;
    return `<tr data-import-row="${index}" data-import-product="${esc(item.productName || '')}"><td><input type="checkbox" class="import-select" ${item.selected !== false ? 'checked' : ''}></td><td><input class="import-quantity" type="number" min="0" step="1" value="${esc(item.quantity || '')}"></td><td><textarea class="import-spec" rows="2">${esc([item.spec, item.remarks].filter(Boolean).join(' ／ '))}</textarea></td><td>${rowEmployeeSelect(index, selectedIds, autoEtching)}</td><td><input class="import-date" type="date" value="${esc($('importDueDate').value)}"></td></tr>`;
  }).join('');
  if ($('etchingAutoAssignNotice')) $('etchingAutoAssignNotice').hidden = !hasAutoAssign;
  updateImportCount();
}

function updateImportCount() {
  if ($('importCount')) $('importCount').textContent = `${document.querySelectorAll('.import-select:checked').length}件を登録予定`;
}

function historyAction(item) {
  return item.action || item.type || item.event || '';
}

function historyActorId(item) {
  return item.actorEmployeeId || item.actorId || item.employeeId || '';
}

function historyActorName(item) {
  return safeTrim(item.actorName || '') || employeeName(historyActorId(item)) || '光ポータル';
}

function historyProject(item) {
  return item.project || item.after || item.before || item.data || {};
}

const historyLabels = {
  create: '案件追加',
  add: '案件追加',
  update: '案件編集',
  edit: '案件編集',
  complete: '完了',
  reopen: '完了解除',
  toggle: '完了状態変更',
  delete: '案件削除'
};

function historyEmployeeNamesFromIds(value) {
  const ids = Array.isArray(value) ? value : value ? [value] : [];
  if (!ids.length) return '—';
  return ids.map(id => employeeName(id)).join('・');
}

function historyProgressText(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return '—';
  const entries = Object.entries(value);
  if (!entries.length) return '未完了';
  const complete = entries.filter(([,state]) => Boolean(state?.completed ?? state === true)).length;
  return `${complete}/${entries.length}名完了`;
}

function historyLifecycleText(value) {
  let status = value;

  // Older records can contain nested lifecycle objects.
  // Resolve them safely instead of rendering "[object Object]".
  for (let depth = 0; depth < 4 && status && typeof status === 'object'; depth += 1) {
    status = status.status ?? status.lifecycle ?? status.value ?? '';
  }

  if (status === 'delivered') return '納品完了';
  if (status === 'production_complete') return '製作完了';
  if (status === 'in_progress') return '製作中';
  if (status === true) return '完了';
  if (status === false) return '未完了';
  return status ? String(status) : '—';
}

function historyValueText(field, value) {
  if (value === null || value === undefined || value === '') return '—';
  if (field === 'employeeIds' || field === 'employeeId') return historyEmployeeNamesFromIds(value);
  if (field === 'dueDate') return /^\d{4}-\d{2}-\d{2}$/.test(String(value)) ? jp(String(value)) : String(value);
  if (field === 'completed') return value ? '完了' : '未完了';
  if (field === 'assigneeProgress') return historyProgressText(value);
  if (field === 'lifecycle') return historyLifecycleText(value);
  if (field === 'portalState') {
    const progress = historyProgressText(value?.assigneeProgress);
    const lifecycle = historyLifecycleText(value?.lifecycle);
    return `${lifecycle}・${progress}`;
  }
  if (Array.isArray(value)) return value.map(v => {
    if (v && typeof v === 'object') return JSON.stringify(v);
    return String(v);
  }).join('・') || '—';
  if (typeof value === 'object') {
    // Avoid unreadable "[object Object]" in legacy history records.
    if ('status' in value || 'lifecycle' in value) return historyLifecycleText(value);
    try {
      return JSON.stringify(value);
    } catch {
      return '詳細データ';
    }
  }
  return String(value);
}

function normalizedHistoryChanges(item) {
  const changes = Array.isArray(item.changes) ? item.changes : [];
  // portalState は担当者進捗・案件ステータスと内容が重複するため、
  // 個別変更が記録されている場合は一覧・詳細から除外する。
  const hasProgress = changes.some(change => change.field === 'assigneeProgress');
  const hasLifecycle = changes.some(change => change.field === 'lifecycle');
  return changes.filter(change => change.field !== 'portalState' || (!hasProgress && !hasLifecycle));
}

function historyChangeSummary(item, maxItems = 3) {
  const changes = normalizedHistoryChanges(item);
  if (!changes.length) {
    const action = historyAction(item);
    if (action === 'create' || action === 'add') return '案件を登録しました';
    if (action === 'delete') return '案件を削除しました';
    return safeTrim(item.summary || '') || '変更内容の詳細記録はありません';
  }
  const rows = changes.slice(0, maxItems).map(change => {
    const before = historyValueText(change.field, change.before);
    const after = historyValueText(change.field, change.after);
    return `${change.label || change.field}：${before} → ${after}`;
  });
  if (changes.length > maxItems) rows.push(`ほか${changes.length - maxItems}項目`);
  return rows.join(' ／ ');
}

function historyDateMatches(item, filter) {
  if (!filter) return true;
  const raw = item.createdAt || item.updatedAt || item.timestamp;
  const date = raw ? new Date(raw) : null;
  if (!date || Number.isNaN(date.getTime())) return false;
  const now = new Date();
  if (filter === 'today') {
    return date.getFullYear() === now.getFullYear() &&
      date.getMonth() === now.getMonth() &&
      date.getDate() === now.getDate();
  }
  const days = filter === 'week' ? 7 : filter === 'month' ? 30 : 0;
  if (!days) return true;
  return now.getTime() - date.getTime() <= days * 86400000;
}

function fillHistoryActorFilter() {
  const select = $('historyActorFilter');
  if (!select) return;
  const current = select.value;
  const names = [...new Set(
    S.history.map(historyActorName).map(safeTrim).filter(Boolean)
  )].sort((a,b) => a.localeCompare(b, 'ja'));
  select.innerHTML = '<option value="">すべて</option>' +
    names.map(name => `<option value="${esc(name)}">${esc(name)}</option>`).join('');
  select.value = names.includes(current) ? current : '';
}

function historyCardChangesHtml(item, maxItems = 3) {
  const changes = normalizedHistoryChanges(item);

  if (!changes.length) {
    return `<div class="history-card-empty">${esc(historyChangeSummary(item))}</div>`;
  }

  const visible = changes.slice(0, maxItems);
  const rows = visible.map(change => {
    const before = historyValueText(change.field, change.before);
    const after = historyValueText(change.field, change.after);
    return `<div class="history-card-change">
      <span class="history-card-label">${esc(change.label || change.field)}</span>
      <span class="history-card-before">${esc(before)}</span>
      <i aria-hidden="true">→</i>
      <span class="history-card-after">${esc(after)}</span>
    </div>`;
  }).join('');

  const more = changes.length > maxItems
    ? `<div class="history-card-more">＋ ほか${changes.length - maxItems}項目</div>`
    : '';

  return rows + more;
}

function renderHistory() {
  if (!$('historyList')) return;
  const actionFilter = $('historyActionFilter')?.value || '';
  const actorFilter = $('historyActorFilter')?.value || '';
  const dateFilter = $('historyDateFilter')?.value || '';
  const query = ($('historySearch')?.value || '').trim().toLowerCase();

  const list = S.history.filter(item => {
    const action = historyAction(item);
    const project = historyProject(item);
    if (isSharedPortalProject(project)) return false;
    const changesText = normalizedHistoryChanges(item)
      .flatMap(change => [
        change.label,
        historyValueText(change.field, change.before),
        historyValueText(change.field, change.after)
      ])
      .join(' ');
    const text = [
      project.shipNo,
      project.displayName,
      project.productName,
      project.client,
      item.summary,
      historyActorName(item),
      changesText
    ].join(' ').toLowerCase();

    return (!actionFilter || action === actionFilter) &&
      (!actorFilter || historyActorName(item) === actorFilter) &&
      historyDateMatches(item, dateFilter) &&
      (!query || text.includes(query));
  });

  if ($('historyResultCount')) $('historyResultCount').textContent = `${list.length}件`;
  if ($('historyEmpty')) $('historyEmpty').hidden = list.length !== 0;

  $('historyList').innerHTML = list.map(item => {
    const project = historyProject(item);
    const actorId = historyActorId(item);
    const action = historyAction(item);
    const shipNo = project.shipNo || item.shipNo || '—';
    const displayName = project.displayName || item.displayName || '';
    return `<article class="history-item history-audit-card" style="${employeeColorStyle(actorId)}">
      <button type="button" data-history-id="${esc(item.id || '')}">
        <div class="history-card-top">
          <div class="history-meta">
            <time>${esc(jpDateTime(item.createdAt || item.updatedAt || item.timestamp))}</time>
            <span class="history-actor">${esc(historyActorName(item))}</span>
          </div>
          <strong class="history-action-badge">${esc(historyLabels[action] || action || '更新')}</strong>
        </div>
        <div class="history-card-title">
          <strong>${esc(shipNo)}</strong>
          ${displayName ? `<span>${esc(displayName)}</span>` : ''}
        </div>
        <div class="history-card-changes">
          ${historyCardChangesHtml(item)}
        </div>
        <span class="history-card-detail-link">詳細を見る</span>
      </button>
    </article>`;
  }).join('');
}

async function loadHistory() {
  if (!$('historyList')) return;
  $('historyLoading').hidden = false;
  $('historyError').textContent = '';
  try {
    const data = await api(`${API.projects}?history=1&limit=500`);
    S.history = data.history || data.items || [];
    S.historyLoaded = true;
    fillHistoryActorFilter();
    renderHistory();
  } catch (error) {
    $('historyError').textContent = error.message;
  } finally {
    $('historyLoading').hidden = true;
  }
}

function historySnapshotTable(data) {
  if (!data) return '<p class="muted">記録なし</p>';
  return `<dl>
    <dt>案件番号</dt><dd>${esc(data.shipNo || '—')}</dd>
    <dt>表示名</dt><dd>${esc(data.displayName || '—')}</dd>
    <dt>製品名</dt><dd>${esc(data.productName || '—')}</dd>
    <dt>得意先</dt><dd>${esc(data.client || '—')}</dd>
    <dt>担当者</dt><dd>${esc(historyEmployeeNamesFromIds(data.employeeIds || data.employeeId))}</dd>
    <dt>納期</dt><dd>${esc(data.dueDate ? jp(data.dueDate) : '—')}</dd>
    <dt>数量</dt><dd>${esc(data.quantity ?? '—')}</dd>
    <dt>仕様・備考</dt><dd>${esc(data.spec || '—')}</dd>
    <dt>メモ</dt><dd>${esc(data.notes || '—')}</dd>
    <dt>担当者進捗</dt><dd>${esc(historyProgressText(data.assigneeProgress))}</dd>
    <dt>案件ステータス</dt><dd>${esc(historyLifecycleText(data.lifecycle))}</dd>
  </dl>`;
}

function historyChangesHtml(item) {
  const changes = normalizedHistoryChanges(item);
  if (!changes.length) {
    return `<div class="history-no-changes">${esc(historyChangeSummary(item))}</div>`;
  }
  return `<div class="history-change-list">${changes.map(change => `
    <article class="history-change-row">
      <strong>${esc(change.label || change.field)}</strong>
      <div><span class="history-before">${esc(historyValueText(change.field, change.before))}</span><i aria-hidden="true">→</i><span class="history-after">${esc(historyValueText(change.field, change.after))}</span></div>
    </article>
  `).join('')}</div>`;
}

function openHistoryDetailById(id) {
  const item = S.history.find(entry => String(entry.id || '') === String(id || ''));
  if (!item) return toast('更新履歴が見つかりません。');
  const before = item.before || null;
  const after = item.after || item.project || null;
  const project = historyProject(item);
  $('historyDetailBody').innerHTML = `
    <header>
      <div>
        <p class="dialog-eyebrow">CHANGE AUDIT LOG</p>
        <h2>${esc(project.shipNo || item.shipNo || '—')} ${esc(project.displayName || item.displayName || '')}</h2>
      </div>
      <button type="button" data-close>×</button>
    </header>
    <div class="history-detail-meta">
      <strong>${esc(historyLabels[historyAction(item)] || historyAction(item) || '更新')}</strong>
      <span>${esc(jpDateTime(item.createdAt || item.updatedAt || item.timestamp))}</span>
      <span>操作者：${esc(historyActorName(item))}</span>
    </div>
    <section class="history-change-section">
      <h3>変更された項目</h3>
      ${historyChangesHtml(item)}
    </section>
    <details class="history-snapshot-details">
      <summary>変更前・変更後の全データを確認</summary>
      <div class="history-compare">
        <section><h3>変更前</h3>${historySnapshotTable(before)}</section>
        <section><h3>変更後</h3>${historySnapshotTable(after)}</section>
      </div>
    </details>
    <footer><button type="button" class="secondary" data-close>閉じる</button></footer>`;
  $('historyDetailDialog').showModal();
}

// 後方互換：旧コードからindex指定されても正しい履歴を開ける。
function openHistoryDetail(index) {
  const item = S.history[index];
  if (item) openHistoryDetailById(item.id);
}


function formatSyncDateTime(value) {
  if (!value) return '—';
  try {
    return new Intl.DateTimeFormat('ja-JP', {
      month: 'numeric',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    }).format(new Date(value));
  } catch {
    return '—';
  }
}

function syncStateDetails() {
  const status = $('syncStatus');
  if (status?.classList.contains('is-error') || !navigator.onLine) {
    return { state: 'error', label: '通信エラー', message: 'ネットワーク接続またはサーバーへの接続を確認してください。' };
  }
  if (status?.classList.contains('is-saving')) {
    return { state: 'saving', label: '保存中…', message: '変更内容を共有データへ保存しています。' };
  }
  if (status?.classList.contains('is-syncing')) {
    return { state: 'syncing', label: '同期中…', message: 'ほかのPCの最新データを取得しています。' };
  }
  if (status?.classList.contains('is-waiting')) {
    return { state: 'waiting', label: '更新待ち', message: '入力中のため、自動同期を一時停止しています。' };
  }
  return { state: 'ready', label: '同期済み', message: 'すべてのPCで共有できる状態です。' };
}

function renderSyncDetail() {
  const detail = syncStateDetails();
  const dot = $('syncDetailDot');
  if (dot) dot.className = `sync-detail-dot is-${detail.state}`;
  if ($('syncDetailState')) $('syncDetailState').textContent = detail.label;
  if ($('syncDetailMessage')) $('syncDetailMessage').textContent = detail.message;
  if ($('syncDetailOnline')) $('syncDetailOnline').textContent = navigator.onLine ? 'オンライン' : 'オフライン';
  if ($('syncDetailLastSync')) $('syncDetailLastSync').textContent = formatSyncDateTime(S.lastAutoSyncAt);
  if ($('syncDetailSchedules')) $('syncDetailSchedules').textContent = `${S.internalSchedules.length}件`;
  if ($('syncDetailNotes')) $('syncDetailNotes').textContent = `${Object.keys(S.stickyNotes).length}件`;
  if ($('syncDetailProgress')) $('syncDetailProgress').textContent = `${Object.keys(S.assigneeProgress).length}案件`;
  if ($('syncDetailLifecycle')) $('syncDetailLifecycle').textContent = `${Object.keys(S.projectLifecycle).length}案件`;
}

function openSyncDetail() {
  renderSyncDetail();
  const dialog = $('syncDetailDialog');
  if (dialog && !dialog.open) dialog.showModal();
}

function updateNetworkStatus() {
  if (navigator.onLine) {
    if ($('syncStatus')?.classList.contains('is-error')) updateSyncStatus('更新', 'ready');
  } else {
    updateSyncStatus('通信エラー', 'error');
  }
  renderSyncDetail();
}

function hasOpenEditingDialog() {
  return Boolean(document.querySelector('dialog[open]'));
}

function isEditingFieldActive() {
  const active = document.activeElement;
  if (!active) return false;
  return active.matches('input, textarea, select, [contenteditable="true"]');
}

function canAutoSyncNow() {
  return !document.hidden &&
    !S.autoSyncing &&
    S.sharedWritePending === 0 &&
    !hasOpenEditingDialog() &&
    !isEditingFieldActive();
}


function showRemoteUpdateNotice() {
  S.pendingRemoteUpdate = true;
  const notice = $('updateNotice');
  if (notice) notice.hidden = false;
  updateSyncStatus('更新待ち', 'waiting');
}


function hideRemoteUpdateNotice() {
  S.pendingRemoteUpdate = false;
  const notice = $('updateNotice');
  if (notice) notice.hidden = true;
  updateSyncStatus('更新', 'ready');
}



function updateSyncStatus(message, state = 'ready') {
  const label = $('refreshLabel');
  if (label) label.textContent = message;

  const status = $('syncStatus');
  const statusText = $('syncStatusText');
  if (!status || !statusText) return;

  status.className = `sync-status is-${state}`;

  const mascotScene = $('portalMascotScene');
  if (mascotScene) {
    mascotScene.className = `portal-mascot-scene is-${state}`;
    const reaction = mascotScene.querySelector('.rudy-reaction');
    if (reaction) {
      reaction.textContent = ({
        ready: '♪',
        saving: '…',
        syncing: '!',
        waiting: '☕',
        error: '?'
      })[state] || '♪';
    }

    const mascotVector = mascotScene.querySelector('.rudykun-vector');
    if (mascotVector) {
      mascotVector.classList.remove(
        'is-riding',
        'is-syncing',
        'is-paused',
        'is-error'
      );

      if (state === 'syncing') {
        mascotVector.classList.add('is-riding', 'is-syncing');
      } else if (state === 'saving' || state === 'waiting') {
        mascotVector.classList.add('is-paused');
      } else if (state === 'error') {
        mascotVector.classList.add('is-error', 'is-paused');
      } else {
        mascotVector.classList.add('is-riding');
      }
    }
  }
  const labels = {
    ready: '同期済み',
    saving: '保存中…',
    syncing: '他PCを同期中…',
    waiting: '更新待ち',
    error: '通信エラー'
  };
  statusText.textContent = labels[state] || message || '同期済み';
  renderSyncDetail();
}


async function autoSyncRemoteChanges() {
  if (!canAutoSyncNow()) {
    showRemoteUpdateNotice();
    return false;
  }

  S.autoSyncing = true;
  updateSyncStatus('同期中…', 'syncing');
  try {
    await load({ silent: true });
    hideRemoteUpdateNotice();
    S.lastAutoSyncAt = new Date().toISOString();
    updateSyncStatus('自動同期済み', 'ready');
    setTimeout(() => {
      if (!S.autoSyncing) updateSyncStatus('更新', 'ready');
    }, 1400);
    return true;
  } catch {
    showRemoteUpdateNotice();
    updateSyncStatus('通信エラー', 'error');
    return false;
  } finally {
    S.autoSyncing = false;
  }
}



async function pollRevision() {
  if (document.hidden || S.autoSyncing) return;
  if (!navigator.onLine) {
    updateSyncStatus('通信エラー', 'error');
    return;
  }

  try {
    const data = await api(`${API.projects}?mode=status`);
    const revision = String(data.revision ?? data.updatedAt ?? data.status?.revision ?? '');

    if (!S.revision) {
      S.revision = revision;
      updateSyncStatus('更新', 'ready');
      return;
    }

    if (!revision || revision === S.revision) {
      if (!$('syncStatus')?.classList.contains('is-saving')) {
        updateSyncStatus('更新', 'ready');
      }
      return;
    }

    if (canAutoSyncNow()) {
      await autoSyncRemoteChanges();
    } else {
      showRemoteUpdateNotice();
    }
  } catch {
    updateSyncStatus('通信エラー', 'error');
  }
}


function startPolling() {
  clearInterval(S.pollTimer);
  S.pollTimer = setInterval(pollRevision, POLL_INTERVAL);

  if (!startPolling.visibilityBound) {
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) pollRevision();
    });
    window.addEventListener('focus', () => pollRevision());
    window.addEventListener('pagehide', () => {
      clearInterval(S.pollTimer);
      S.pollTimer = null;
    });
    window.addEventListener('pageshow', () => {
      if (!S.pollTimer) {
        S.pollTimer = setInterval(pollRevision, POLL_INTERVAL);
        pollRevision();
      }
    });
    startPolling.visibilityBound = true;
  }
}

async function bulkDeleteSelectedProjects() {
  const ids = [...S.selectedProjectIds];
  if (!ids.length) return toast('削除する案件を選択してください。');
  if ($('bulkDeleteTarget')) $('bulkDeleteTarget').textContent = `${ids.length}件の案件`;
  if ($('bulkDeleteDialog')) $('bulkDeleteDialog').showModal();
}

async function confirmBulkDelete() {
  const ids = [...S.selectedProjectIds];
  if (!ids.length) return;

  // 削除前の案件データを保持し、API成功後にそのままごみ箱へ登録する。
  const targetMap = new Map(S.projects.map(project => [project.id, project]));
  const targets = ids.map(id => targetMap.get(id)).filter(Boolean);
  if (!targets.length) return toast('削除対象が見つかりません。');

  const confirmButton = $('confirmBulkDelete');
  const originalLabel = confirmButton?.textContent || 'ごみ箱へ移動';
  if (confirmButton) {
    confirmButton.disabled = true;
    confirmButton.textContent = `${targets.length}件を一括移動中…`;
  }

  try {
    // Phase2.2 高速化:
    // projects.mjsが受け付ける ?ids=ID1,ID2... を使い、DELETE通信を1回に集約する。
    // 削除後の全件再取得（load）は行わず、APIが返すdeletedIdsで画面状態を更新する。
    const params = new URLSearchParams({
      ids: targets.map(project => project.id).join(','),
      actorName: employeeName(S.actorEmployeeId)
    });

    const result = await api(`${API.projects}?${params.toString()}`, {
      method: 'DELETE'
    });

    const deletedIds = new Set(
      Array.isArray(result.deletedIds) ? result.deletedIds.map(String) : []
    );

    if (!deletedIds.size) {
      throw new Error('削除結果を確認できませんでした。');
    }

    const moved = targets.filter(project => deletedIds.has(String(project.id)));
    const failed = targets.filter(project => !deletedIds.has(String(project.id)));

    // サーバーの削除結果だけをローカル状態へ反映する。
    S.projects = S.projects.filter(project => !deletedIds.has(String(project.id)));
    addProjectsToTrash(moved);

    for (const project of moved) {
      delete S.assigneeProgress[project.id];
      delete S.projectLifecycle[project.id];
    }
    saveAssigneeProgress();
    saveProjectLifecycle();

    S.revision = String(result.revision ?? result.updatedAt ?? S.revision ?? '');
    S.selectedProjectIds.clear();
    $('bulkDeleteDialog').close();
    render();

    toast(failed.length
      ? `${moved.length}件をごみ箱へ移動しました（${failed.length}件は対象外でした）`
      : `${moved.length}件を一括でごみ箱へ移動しました`);
  } catch (error) {
    toast(error.message);
  } finally {
    if (confirmButton) {
      confirmButton.disabled = false;
      confirmButton.textContent = originalLabel;
    }
  }
}

function switchView(view) {
  document.querySelectorAll('.nav,.view').forEach(node => node.classList.remove('active'));
  document.querySelector(`[data-view="${view}"]`)?.classList.add('active');
  $(`${view}View`)?.classList.add('active');
  if (view === 'history' && !S.historyLoaded) loadHistory();
  if (view === 'home') requestAnimationFrame(() => scrollScheduleToToday());
  if (view === 'calendar') renderCalendar();
  window.HikariEstimate?.navigate(view === 'estimate');
}

function bindFixedEvents() {
  bindBackupCenterEvents();
  $('projectForm').onsubmit = async event => {
    event.preventDefault();
    $('projectError').textContent = '';
    $('employeeChoiceError').textContent = '';
    const employeeIds = checkedValues('employeeChoices');
    const id = $('projectId').value;
    const existing = S.projects.find(item => item.id === id);
    const body = { id, shipNo: normalizeShipNo($('shipNo').value), displayName: apiTextOrEmptyPlaceholder($('displayName').value), productName: apiTextOrEmptyPlaceholder(existing?.productName || ''), client: safeTrim($('client').value), employeeIds, employeeId: employeeIds[0] || '', dueDate: $('dueDate').value || '', notes: safeTrim($('notes').value), quantity: existing?.quantity || 0, spec: existing?.spec || '', assigneeProgress: existing ? projectAssigneeProgress(existing) : {}, lifecycle: existing ? projectLifecycle(existing) : { status: 'in_progress' }, portalState: existing ? { assigneeProgress: projectAssigneeProgress(existing), lifecycle: projectLifecycle(existing) } : { assigneeProgress: {}, lifecycle: { status: 'in_progress' } }, ...actorPayload() };
    try {
      await api(API.projects, { method: id ? 'PUT' : 'POST', body });
      $('projectDialog').close();
      await load();
      toast(id ? '更新しました' : '登録しました');
    } catch (error) { $('projectError').textContent = error.message; }
  };

  $('readExcel').onclick = async () => {
    const file = $('excelFile').files[0];
    $('importReadError').textContent = '';
    if (!file) { $('importReadError').textContent = 'Excelファイルを選択してください。'; return; }
    try {
      const data = await api(API.excel, { method: 'POST', body: { base64: await fileBase64(file) } });
      S.importItems = (data.items || []).filter(isImportableItem);
      $('importClient').value = data.client || '';
      $('importDisplayName').value = data.displayName || '';
      $('importShipNo').value = '';
      $('importDueDate').value = fd(new Date());
      $('importStep1').hidden = true;
      $('importStep2').hidden = false;
      renderImportRows();
    } catch (error) { $('importReadError').textContent = error.message; }
  };

  $('applyImportCommon').onclick = () => {
    const commonDropdown = $('importEmployeeDropdown');
    const employeeIds = commonDropdown ? [...commonDropdown.querySelectorAll('input[type="checkbox"]:checked')].map(input => input.value) : [];
    const date = $('importDueDate').value;
    document.querySelectorAll('[data-import-employees] .employee-multi-dropdown').forEach(details => setEmployeeMultiValues(details, employeeIds));
    document.querySelectorAll('.import-date').forEach(input => { if (date) input.value = date; });
  };

  $('backImport').onclick = () => { $('importStep1').hidden = false; $('importStep2').hidden = true; };
  $('importRows').onchange = event => {
    const details = event.target.closest('.employee-multi-dropdown');
    if (details) updateEmployeeMultiLabel(details);
    updateImportCount();
  };

  document.addEventListener('change', event => {
    const details = event.target.closest('.employee-multi-dropdown');
    if (details) updateEmployeeMultiLabel(details);
  });
  document.addEventListener('click', event => {
    const close = event.target.closest('.employee-multi-close');
    if (close) close.closest('details').open = false;
  });

  $('importForm').onsubmit = async event => {
    event.preventDefault();
    if ($('importStep2').hidden) return;
    const rows = [...document.querySelectorAll('[data-import-row]')].filter(row => row.querySelector('.import-select').checked);
    const common = { shipNo: normalizeShipNo($('importShipNo').value), displayName: apiTextOrEmptyPlaceholder($('importDisplayName').value), client: $('importClient').value.trim() };
    const projects = rows.map(row => {
      const ids = [...row.querySelectorAll('.employee-multi-dropdown input[type="checkbox"]:checked')].map(input => input.value);
      const employeeId = ids[0] || '';
      return { ...common, productName: apiTextOrEmptyPlaceholder(row.dataset.importProduct || ''), quantity: Number(row.querySelector('.import-quantity').value) || 0, spec: row.querySelector('.import-spec').value.trim(), notes: '', employeeIds: ids, employeeId, dueDate: row.querySelector('.import-date').value };
    });
    if (!projects.length) { $('importError').textContent = '登録する明細を選択してください。'; return; }
    $('importError').textContent = '';
    try {
      await api(API.projects, { method: 'POST', body: { projects, ...actorPayload() } });
      $('importDialog').close();
      await load();
      toast(`${projects.length}件を登録しました`);
    } catch (error) { $('importError').textContent = error.message; }
  };

  $('actorForm').onsubmit = event => {
    event.preventDefault();
    const id = document.querySelector('#actorChoices input:checked')?.value || '';
    if (!id) { $('actorError').textContent = 'お名前を選択してください。'; return; }
    setActor(id);
    $('actorDialog').close();
    toast(`${employeeName(id)}さんで開始します`);
  };

  $('actorSettingsForm').onsubmit = event => {
    event.preventDefault();
    const id = document.querySelector('#actorSettingsChoices input:checked')?.value || '';
    if (!id) { $('actorSettingsError').textContent = 'お名前を選択してください。'; return; }
    setActor(id);
    $('actorSettingsDialog').close();
    toast(`利用者を${employeeName(id)}さんに変更しました`);
  };

  $('refresh').onclick = async () => {
    const button = $('refresh');
    const label = $('refreshLabel');
    if (button?.disabled) return;
    button.disabled = true;
    button.classList.add('is-loading');
    if (label) label.textContent = '更新中…';
    try {
      await load();
      button.classList.remove('is-loading');
      button.classList.add('is-success');
      if (label) label.textContent = '更新しました';
      toast('最新のデータに更新しました');
      setTimeout(() => {
        button.classList.remove('is-success');
        if (label) label.textContent = '更新';
      }, 1400);
    } finally {
      button.disabled = false;
      button.classList.remove('is-loading');
    }
  };
  $('syncStatus').onclick = openSyncDetail;
  $('syncNow').onclick = async () => {
    const button = $('syncNow');
    const original = button.textContent;
    button.disabled = true;
    button.textContent = '同期中…';
    try {
      await load();
      hideRemoteUpdateNotice();
      updateSyncStatus('同期済み', 'ready');
      renderSyncDetail();
      toast('最新の共有データに同期しました');
    } catch (error) {
      updateSyncStatus('通信エラー', 'error');
      toast(error.message);
    } finally {
      button.disabled = false;
      button.textContent = original;
    }
  };
  $('openSharedDataManagement').onclick = () => {
    $('syncDetailDialog').close();
    switchView('masters');
    requestAnimationFrame(() => document.querySelector('.portal-data-management')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  };
  window.addEventListener('online', updateNetworkStatus);
  window.addEventListener('offline', updateNetworkStatus);

  $('search').oninput = debounce(event => {
    S.q = event.target.value;
    renderSchedule();
    renderDeadlines();
  });
  $('prev').onclick = () => { S.month = new Date(S.month.getFullYear(), S.month.getMonth() - 1, 1); renderSchedule(); requestAnimationFrame(() => scrollScheduleToToday()); };
  $('next').onclick = () => { S.month = new Date(S.month.getFullYear(), S.month.getMonth() + 1, 1); renderSchedule(); requestAnimationFrame(() => scrollScheduleToToday()); };
  $('refreshHistory').onclick = loadHistory;
  $('historyActionFilter').onchange = renderHistory;
  $('historyActorFilter').onchange = renderHistory;
  if ($('historyDateFilter')) $('historyDateFilter').onchange = renderHistory;
  $('historySearch').oninput = renderHistory;
  $('applyUpdate').onclick = async () => {
    hideRemoteUpdateNotice();
    await load();
    toast('最新のデータに更新しました');
  };
  $('dismissUpdate').onclick = () => {
    hideRemoteUpdateNotice();
  };
  $('manageInternalSchedule').onclick = () => openInternalSchedule();
  // Mac/Safari compatibility: the date field is only a temporary picker.
  // Actual selected dates are kept in internalScheduleDates, so native form
  // validation must not block the Save submit event when the date picker is
  // in a transient/partial editing state.
  if ($('internalScheduleForm')) $('internalScheduleForm').noValidate = true;
  $('resetInternalSchedule').onclick = resetInternalScheduleForm;
  $('internalScheduleType').onchange = updateInternalScheduleTypeUi;
  $('addInternalScheduleDate').onclick = () => {
    const date = $('internalScheduleDate').value;
    if (!date) return toast('追加する日付を選択してください。');
    setInternalScheduleDates([...getInternalScheduleDates(), date]);
    $('internalScheduleDate').value = '';
  };
  $('internalScheduleDateList').onclick = event => {
    const button = event.target.closest('[data-remove-internal-date]');
    if (!button) return;
    setInternalScheduleDates(getInternalScheduleDates().filter(date => date !== button.dataset.removeInternalDate));
  };
  $('internalScheduleForm').onsubmit = async event => {
    event.preventDefault();

    const form = event.currentTarget;
    const submitState = beginFormSubmission(form, '保存中…');
    if (!submitState) {
      toast('保存処理中です。しばらくお待ちください。');
      return;
    }

    try {
      const type = $('internalScheduleType').value === 'once' ? 'once' : 'monthly';
      const dates = type === 'once' ? getInternalScheduleDates() : [];
      const editingId = $('internalScheduleId').value;
      const item = normalizeInternalSchedule({
        id: editingId || `internal-${Date.now()}-${crypto.randomUUID?.() || Math.random().toString(36).slice(2)}`,
        title: safeTrim($('internalScheduleTitle').value),
        type,
        day: type === 'monthly' ? Number($('internalScheduleDay').value) || 1 : 1,
        month: 1,
        date: dates[0] || '',
        dates,
        time: $('internalScheduleTime').value,
        note: safeTrim($('internalScheduleNote').value)
      });

      if (!item.title) {
        toast('予定名を入力してください。');
        return;
      }
      if (type === 'once' && !item.dates.length) {
        toast('日付を1つ以上追加してください。');
        return;
      }

      const duplicateKey = JSON.stringify({
        action: editingId ? 'edit' : 'create',
        title: item.title,
        type: item.type,
        day: item.day,
        dates: item.dates,
        time: item.time,
        note: item.note
      });

      if (!editingId && isRecentDuplicateSubmission(duplicateKey, 3000)) {
        toast('同じ内容の予定を保存中、または保存済みです。');
        return;
      }

      // 画面内にも完全一致する新規予定がある場合は二重登録しない。
      const sameScheduleExists = !editingId && S.internalSchedules.some(existing => {
        const normalized = normalizeInternalSchedule(existing);
        return normalized.title === item.title &&
          normalized.type === item.type &&
          normalized.day === item.day &&
          JSON.stringify(normalized.dates || []) === JSON.stringify(item.dates || []) &&
          normalized.time === item.time &&
          normalized.note === item.note;
      });

      if (sameScheduleExists) {
        toast('同じ内容の社内予定がすでに登録されています。');
        return;
      }

      const index = S.internalSchedules.findIndex(x => x.id === item.id);
      const previousSchedules = S.internalSchedules.map(schedule => ({
        ...schedule,
        dates: [...(schedule.dates || [])]
      }));

      if (index >= 0) S.internalSchedules[index] = item;
      else S.internalSchedules.push(item);

      try {
        await saveInternalSchedules(item);
        renderCalendar();
        resetInternalScheduleForm();
        toast(index >= 0 ? '社内予定を更新しました' : '社内予定を登録しました');
      } catch (error) {
        S.internalSchedules = previousSchedules;
        localStorage.setItem(
          STORAGE_INTERNAL_SCHEDULES,
          JSON.stringify(S.internalSchedules)
        );
        renderSchedule();
        renderCalendar();
        renderInternalScheduleList();
        toast(error.message);
      }
    } finally {
      endFormSubmission(form, submitState);
    }
  };
  $('stickyNoteForm').onsubmit = async event => {
    event.preventDefault();
    const date = $('stickyNoteDate').value;
    const text = safeTrim($('stickyNoteText').value);
    const previousNotes = { ...S.stickyNotes };
    if (text) S.stickyNotes[date] = text; else delete S.stickyNotes[date];
    try {
      await saveStickyNotes(date);
      $('stickyNoteDialog').close();
      toast(text ? 'メモを保存しました' : 'メモを消しました');
    } catch (error) {
      S.stickyNotes = previousNotes;
      localStorage.setItem(STORAGE_STICKY_NOTES, JSON.stringify(S.stickyNotes));
      renderSchedule();
      toast(error.message);
    }
  };
  $('clearStickyNote').onclick = () => { $('stickyNoteText').value=''; $('stickyNoteForm').requestSubmit(); };
  $('calendarPrev').onclick = () => { S.calendarMonth=new Date(S.calendarMonth.getFullYear(),S.calendarMonth.getMonth()-1,1); renderCalendar(); };
  $('calendarNext').onclick = () => { S.calendarMonth=new Date(S.calendarMonth.getFullYear(),S.calendarMonth.getMonth()+1,1); renderCalendar(); };
  $('calendarSearch').oninput = debounce(event => {
    S.calendarQ = event.target.value;
    renderCalendar();
  });
  $('calendarEmployeeFilter').onchange = event => {
    S.calendarEmployeeId = event.target.value;
    renderCalendar();
  };
  $('calendarStatusFilter').onchange = event => {
    S.calendarStatusFilter = event.target.value;
    renderCalendar();
  };
  $('deadlineEmployeeFilter').onchange = event => {
    S.deadlineEmployeeId = event.target.value;
    renderDeadlines();
  };
  $('deadlineStatusFilter').onchange = event => {
    S.deadlineStatusFilter = event.target.value;
    renderDeadlines();
  };
  $('clearDeadlineFilters').onclick = () => {
    S.deadlineEmployeeId = '';
    S.deadlineStatusFilter = '';
    renderDeadlines();
  };

  if ($('exportLocalPortalData')) $('exportLocalPortalData').onclick = exportLocalPortalData;
  if ($('mergePortalBackups')) {
    $('mergePortalBackups').onclick = async () => {
      const input = $('portalBackupFiles');
      const button = $('mergePortalBackups');
      const original = button.textContent;
      button.disabled = true;
      button.textContent = '共有へ結合中…';
      try {
        await importAndMergePortalBackups(input?.files || []);
        if (input) input.value = '';
      } catch (error) {
        toast(error.message);
      } finally {
        button.disabled = false;
        button.textContent = original;
      }
    };
  }
}

function bindDelegatedEvents() {
  document.body.addEventListener('change', async event => {
    const dutyCheckbox = event.target.closest('#dutyEmployeeChoices input[type="checkbox"]');
    if (dutyCheckbox) {
      renderDutyEmployeeChoices(selectedDutyEmployeeIds());
      return;
    }

    const progressCheckbox = event.target.closest('[data-assignee-complete]');
    if (progressCheckbox) {
      const projectId = progressCheckbox.dataset.projectId;
      const employeeId = progressCheckbox.value;
      const project = S.projects.find(item => item.id === projectId);
      const beforeStatus = project ? projectLifecycle(project).status : 'in_progress';
      if (await setAssigneeComplete(projectId, employeeId, progressCheckbox.checked)) {
        const afterStatus = project ? projectLifecycle(project).status : beforeStatus;
        const effect = beforeStatus !== afterStatus && afterStatus === 'production_complete'
          ? 'celebrate-production'
          : 'progress-updated';
        openDetail(projectId, effect);
        toast(beforeStatus !== afterStatus && afterStatus === 'production_complete'
          ? '担当者全員が完了し、製作完了になりました'
          : progressCheckbox.checked
            ? `${employeeName(employeeId)}さんを完了にしました`
            : `${employeeName(employeeId)}さんを未完了に戻しました`);
      }
      return;
    }

    const groupCheckbox = event.target.closest('[data-select-group]');
    if (groupCheckbox) {
      const group = projectGroup(groupCheckbox.dataset.selectGroup);
      if (group) group.projects.forEach(project => groupCheckbox.checked ? S.selectedProjectIds.add(project.id) : S.selectedProjectIds.delete(project.id));
      renderDeadlines();
      return;
    }
    const checkbox = event.target.closest('[data-select-project]');
    if (!checkbox) return;
    checkbox.checked ? S.selectedProjectIds.add(checkbox.dataset.selectProject) : S.selectedProjectIds.delete(checkbox.dataset.selectProject);
    renderDeadlines();
  });

  document.body.addEventListener('change', event => {
    if (event.target.matches('input[name="dutyScheduleType"]')) updateDutyScheduleFields();
  });

  document.body.addEventListener('submit', async event => {
    if (event.target.id === 'dutyMasterForm') {
      event.preventDefault();
      const id = $('dutyMasterId').value;
      const employeeIds = selectedDutyEmployeeIds();
      if (!employeeIds.length) return toast('対象職員を1名以上選択してください。');
      const existing = S.dutyMasters.find(item => item.id === id);
      const duty = normalizeDutyMaster({
        id: id || `duty-${Date.now()}-${Math.random().toString(36).slice(2,8)}`,
        name: $('dutyMasterName').value,
        scheduleType: document.querySelector('input[name="dutyScheduleType"]:checked')?.value || 'weekly',
        weekday: Number($('dutyMasterWeekday').value),
        specifiedDates: getDutyMasterDates(),
        employeeIds,
        anchorWeek: existing?.anchorWeek || weekStartDate(new Date()),
        active: existing?.active !== false
      });
      if (!duty.name) return toast('当番名を入力してください。');
      if (duty.scheduleType === 'date' && !duty.specifiedDates.length) return toast('実施日を1日以上追加してください。');
      const before = S.dutyMasters.map(normalizeDutyMaster);
      const index = S.dutyMasters.findIndex(item => item.id === duty.id);
      if (index >= 0) S.dutyMasters[index] = duty;
      else S.dutyMasters.push(duty);
      try {
        await saveDutySharedState();
        $('dutyMasterDialog').close();
        toast(index >= 0 ? '当番を更新しました' : '当番を追加しました');
      } catch (error) {
        S.dutyMasters = before;
        renderDutyMasters();
        renderHomeDutySummary();
        toast(error.message);
      }
      return;
    }

    if (event.target.id === 'dutyOverrideForm') {
      event.preventDefault();
      const dutyId = $('dutyOverrideDutyId').value;
      const employeeId = $('dutyOverrideEmployee').value;
      const duty = S.dutyMasters.find(item => item.id === dutyId);
      if (!duty || !employeeId) return;
      const occurrenceDate = $('dutyOverrideDate').value;
      const key = dutyOverrideKey(duty, dutyReferenceDate(duty, occurrenceDate));
      const before = { ...S.dutyOverrides };
      S.dutyOverrides[key] = employeeId;
      try {
        await saveDutySharedState();
        $('dutyOverrideDialog').close();
        toast(duty.scheduleType === 'date' ? '指定日の担当を変更しました' : '今週の担当を変更しました');
      } catch (error) {
        S.dutyOverrides = before;
        renderHomeDutySummary();
        toast(error.message);
      }
      return;
    }

    const form = event.target.closest('[data-master]');
    if (!form) return;
    event.preventDefault();
    const input = form.querySelector('input');
    try { await api(API.masters, { method: 'POST', body: { type: form.dataset.master, name: input.value } }); input.value = ''; await load(); } catch (error) { toast(error.message); }
  });

  document.body.addEventListener('click', async event => {
    const button = event.target.closest('button');
    if (!button) return;
    try {
      if (button.dataset.view) switchView(button.dataset.view);
      else if (button.id === 'openDutyMasterFromHome' || button.id === 'addDutyMaster' || button.dataset.openDutyMaster !== undefined) {
        switchView('masters');
        requestAnimationFrame(() => $('dutyMasterSection')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
        if (button.id === 'addDutyMaster') openDutyMaster();
      }
      else if (button.dataset.editDuty) openDutyMaster(button.dataset.editDuty);
      else if (button.dataset.dutyChange) openDutyOverride(button.dataset.dutyChange, button.dataset.dutyDate || '');
      else if (button.id === 'addDutyMasterDate') {
        const date = $('dutyMasterDate').value;
        if (!date) return toast('追加する日付を選択してください。');
        setDutyMasterDates([...getDutyMasterDates(), date]);
      }
      else if (button.dataset.removeDutyDate) {
        setDutyMasterDates(getDutyMasterDates().filter(date => date !== button.dataset.removeDutyDate));
      }
      else if (button.dataset.dutyEmployeeMove) {
        const ids = selectedDutyEmployeeIds();
        const employeeId = button.dataset.employeeId;
        const index = ids.indexOf(employeeId);
        const target = button.dataset.dutyEmployeeMove === 'up' ? index - 1 : index + 1;
        if (index >= 0 && target >= 0 && target < ids.length) {
          [ids[index], ids[target]] = [ids[target], ids[index]];
          renderDutyEmployeeChoices(ids);
        }
      }
      else if (button.dataset.toggleDuty) {
        const duty = S.dutyMasters.find(item => item.id === button.dataset.toggleDuty);
        if (duty) {
          duty.active = duty.active === false;
          try { await saveDutySharedState(); toast(duty.active ? '当番を表示しました' : '当番を非表示にしました'); }
          catch (error) { duty.active = !duty.active; renderDutyMasters(); renderHomeDutySummary(); toast(error.message); }
        }
      }
      else if (button.dataset.deleteDuty) {
        const duty = S.dutyMasters.find(item => item.id === button.dataset.deleteDuty);
        const approved = await confirmDangerAction({ title: '当番を削除しますか？', message: '当番マスターから削除します。', detail: duty?.name || '', confirmText: '削除する' });
        if (approved && duty) {
          const beforeMasters = S.dutyMasters.map(normalizeDutyMaster);
          const beforeOverrides = { ...S.dutyOverrides };
          S.dutyMasters = S.dutyMasters.filter(item => item.id !== duty.id);
          Object.keys(S.dutyOverrides).forEach(key => { if (key.startsWith(`${duty.id}:`)) delete S.dutyOverrides[key]; });
          try { await saveDutySharedState(); toast('当番を削除しました'); }
          catch (error) { S.dutyMasters = beforeMasters; S.dutyOverrides = beforeOverrides; renderDutyMasters(); renderHomeDutySummary(); toast(error.message); }
        }
      }
      else if (button.id === 'clearDutyOverride') {
        const dutyId = $('dutyOverrideDutyId').value;
        const duty = S.dutyMasters.find(item => item.id === dutyId);
        if (!duty) return;
        const key = dutyOverrideKey(duty, dutyReferenceDate(duty, $('dutyOverrideDate').value));
        const before = { ...S.dutyOverrides };
        delete S.dutyOverrides[key];
        try { await saveDutySharedState(); $('dutyOverrideDialog').close(); toast('通常担当に戻しました'); }
        catch (error) { S.dutyOverrides = before; renderHomeDutySummary(); toast(error.message); }
      }
      else if (button.id === 'actorSettingsButton' || button.id === 'currentActorStatus') {
        renderActorChoices('actorSettingsChoices', S.actorEmployeeId);
        $('actorSettingsError').textContent = '';
        $('actorSettingsDialog').showModal();
      }
      else if (button.id === 'addProject' || button.dataset.add !== undefined) openProject();
      else if (button.dataset.stickyDate) openStickyNote(button.dataset.stickyDate);
      else if (button.dataset.calendarMore) openCalendarDayDetail(button.dataset.calendarMore);
      else if (button.dataset.openInternalSchedule !== undefined) openInternalSchedule(button.dataset.internalId || '');
      else if (button.dataset.editInternal) openInternalSchedule(button.dataset.editInternal);
      else if (button.dataset.deleteInternal) {
        const item=S.internalSchedules.find(x=>x.id===button.dataset.deleteInternal);
        const approved=await confirmDangerAction({title:'社内予定を削除しますか？',message:'登録済みの社内予定から削除します。',detail:item?.title||'',confirmText:'削除する'});
        if (approved) {
          const previousSchedules = S.internalSchedules.map(schedule => ({ ...schedule }));
          const deletedId = button.dataset.deleteInternal;
          S.internalSchedules = S.internalSchedules.filter(x => x.id !== deletedId);
          try {
            localStorage.setItem(STORAGE_INTERNAL_SCHEDULES, JSON.stringify(S.internalSchedules));
            await deleteSharedInternalSchedule(deletedId);
            renderSchedule();
            renderCalendar();
            renderInternalScheduleList();
            if (button.id === 'deleteEditingInternalSchedule') {
              $('internalScheduleDialog')?.close();
              resetInternalScheduleForm();
            }
            toast('社内予定を削除しました');
          } catch (error) {
            S.internalSchedules = previousSchedules;
            localStorage.setItem(STORAGE_INTERNAL_SCHEDULES, JSON.stringify(S.internalSchedules));
            renderSchedule();
            renderCalendar();
            renderInternalScheduleList();
            toast(error.message);
          }
        }
      }
      else if (button.dataset.copyProject) {
        const source=S.projects.find(x=>x.id===button.dataset.copyProject);
        if(source){ $('detailDialog')?.close(); openProject(); $('shipNo').value=source.shipNo||''; $('displayName').value=source.displayName||''; $('client').value=source.client||''; $('dueDate').value=source.dueDate||''; $('notes').value=source.notes||''; renderEmployeeCheckboxes('employeeChoices',projectEmployeeIds(source)); toast('案件内容をコピーしました。納期などを確認して登録してください。'); }
      }
      else if (button.id === 'importExcel') openImport();
      else if (button.dataset.close !== undefined) button.closest('dialog')?.close();
      else if (button.dataset.edit) openProject(button.dataset.edit);
      else if (button.dataset.groupDetail) openGroupDetail(button.dataset.groupDetail);
      else if (button.dataset.groupDelete) {
        const group = projectGroup(button.dataset.groupDelete);
        if (group) {
          S.selectedProjectIds.clear();
          group.projects.forEach(project => S.selectedProjectIds.add(project.id));
          await bulkDeleteSelectedProjects();
        }
      }
      else if (button.dataset.detail) openDetail(button.dataset.detail);
      else if (button.dataset.detailEdit) { $('detailDialog').close(); openProject(button.dataset.detailEdit); }
      else if (button.dataset.requestDelete) requestDelete(button.dataset.requestDelete);
      else if (button.dataset.delete) requestDelete(button.dataset.delete);
      else if (button.id === 'confirmDelete') await confirmDelete();
      else if (button.id === 'selectVisible') { filtered().forEach(project => S.selectedProjectIds.add(project.id)); renderDeadlines(); }
      else if (button.id === 'clearProjectSelection') { S.selectedProjectIds.clear(); renderDeadlines(); }
      else if (button.id === 'bulkDeleteProjects') await bulkDeleteSelectedProjects();
      else if (button.id === 'confirmBulkDelete') await confirmBulkDelete();
      else if (button.dataset.trashRestore) await restoreTrashEntry(button.dataset.trashRestore);
      else if (button.dataset.trashDelete) await permanentlyDeleteTrashEntry(button.dataset.trashDelete);
      else if (button.id === 'emptyTrash') await emptyTrash();
      else if (button.dataset.lifecycle) {
        const projectId = button.dataset.projectId;
        const targetStatus = button.dataset.lifecycle;
        const project = S.projects.find(item => item.id === projectId);
        const label = `${project?.shipNo || ''} ${project?.displayName || ''}`.trim();
        const settings = targetStatus === 'delivered'
          ? { title: '納品完了にしますか？', message: 'この案件を納品済みとして記録します。', detail: label, note: '納品完了はあとから取り消せます。', confirmText: '納品完了にする', tone: 'primary', icon: '✓' }
          : { title: `${lifecycleLabel(targetStatus)}に変更しますか？`, message: '案件ステータスを変更します。', detail: label, note: '変更後も必要に応じて戻せます。', confirmText: '変更する', tone: 'warning', icon: '↶' };
        const approved = await portalConfirm(settings);
        if (approved && await setProjectLifecycle(projectId, targetStatus)) {
          openDetail(projectId, targetStatus === 'delivered' ? 'celebrate-delivery' : 'status-updated');
          toast(`${lifecycleLabel(targetStatus)}に変更しました`);
        }
      }
      else if (button.dataset.toggle) { await api(API.projects, { method: 'PUT', body: { id: button.dataset.toggle, action: 'toggle', ...actorPayload() } }); await load(); }
      else if (button.id === 'openMaterialEditor') openMaterialEditor();
      else if (button.id === 'materialDirectoryPrev') {
        materialDirectoryPage = Math.max(0, materialDirectoryPage - 1);
        renderMaterialMaster();
      }
      else if (button.id === 'materialDirectoryNext') {
        materialDirectoryPage += 1;
        renderMaterialMaster();
      }
      else if (button.dataset.materialUse) {
        applyMaterial(button.dataset.materialUse);
        switchView('calculator');
        switchCalculatorTab('area');
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
      else if (button.hasAttribute('data-material-estimate')) { switchView('estimate'); window.scrollTo({ top: 0, behavior: 'smooth' }); }
      else if (button.dataset.materialHistory) openMaterialHistory(button.dataset.materialHistory);
      else if (button.dataset.materialFavorite) {
        await toggleMaterialFavorite(button.dataset.materialFavorite);
      }
      else if (button.dataset.materialEdit) {
        button.closest('details')?.removeAttribute('open');
        openMaterialEditor(button.dataset.materialEdit);
      }
      else if (button.dataset.materialDelete) {
        button.closest('details')?.removeAttribute('open');
        const item = S.materials.find(x => x.id === button.dataset.materialDelete);
        const approved = await confirmDangerAction({ title: '材料を削除しますか？', message: '登録した材料マスタから削除します。', detail: item?.name || '', confirmText: '削除する' });
        if (approved && item) {
          const previousMaterials = S.materials.map(material => normalizeMaterial(material));
          S.materials = S.materials.filter(x => x.id !== item.id);
          try {
            await saveMaterials();
            toast('材料を全PCから削除しました');
          } catch (error) {
            S.materials = previousMaterials;
            localStorage.setItem(STORAGE_MATERIALS, JSON.stringify(S.materials));
            renderMaterialMaster();
            toast(`材料マスタの共有削除に失敗しました：${error.message}`);
          }
        }
      }
      else if (button.dataset.historyId !== undefined) openHistoryDetailById(button.dataset.historyId);
      else if (button.dataset.historyIndex !== undefined) openHistoryDetail(Number(button.dataset.historyIndex));
      else if (button.dataset.medit) { const item = S.masters[button.dataset.type].find(x => x.id === button.dataset.medit); const newName = prompt('新しい名称を入力してください。', item?.name || ''); if (newName !== null && newName.trim()) { await api(API.masters, { method: 'PUT', body: { type: button.dataset.type, id: button.dataset.medit, name: newName.trim() } }); await load(); } }
      else if (button.dataset.mtoggle) { const item = S.masters[button.dataset.type].find(x => x.id === button.dataset.mtoggle); await api(API.masters, { method: 'PUT', body: { type: button.dataset.type, id: button.dataset.mtoggle, active: item?.active === false } }); await load(); }
      else if (button.dataset.move) { await api(API.masters, { method: 'PUT', body: { type: button.dataset.type, id: button.dataset.id, action: 'move', direction: button.dataset.move } }); await load(); }
      else if (button.dataset.mdelete) {
        const item = S.masters[button.dataset.type]?.find(x => x.id === button.dataset.mdelete);
        const approved = await confirmDangerAction({ title: 'マスタ項目を削除しますか？', message: 'この項目をマスタから削除します。', detail: item?.name || '', note: '使用中の項目は削除できない場合があります。', confirmText: '削除する' });
        if (approved) { await api(`${API.masters}?id=${encodeURIComponent(button.dataset.mdelete)}`, { method: 'DELETE', body: { type: button.dataset.type } }); await load(); }
      }
    } catch (error) { toast(error.message); }
  });
}


function todayIsoDate() {
  return fd(new Date());
}

// Legacy materials are boards. The price basis is recorded with each history entry
// so a price from a different roll length / pack size cannot be silently reused.
const MATERIAL_KINDS = { board:'板材', roll:'ロール材', piece:'個数材' };
function materialKind(item) {
  return Object.hasOwn(MATERIAL_KINDS, item?.materialKind) ? item.materialKind : 'board';
}
function materialBasis(item) {
  const kind = materialKind(item);
  if (kind === 'roll') return ['roll', Number(item.rollWidth)||0, Number(item.rollLength)||0].join('|');
  if (kind === 'piece') return ['piece', Number(item.packQuantity)||1].join('|');
  return 'board';
}
function materialBasisLabel(basis) {
  const [kind, a, b] = String(basis || 'board').split('|');
  if (kind === 'roll') return '/巻（幅' + a + 'mm × ' + b + 'm）';
  if (kind === 'piece') return '/購入単位（' + a + '個入り）';
  return '/枚';
}
function materialDimensionsText(item) {
  const kind = materialKind(item);
  if (kind === 'roll') return `幅 ${item.rollWidth || '—'}mm × ${item.rollLength || '—'}m`;
  if (kind === 'piece') return `${item.packQuantity || 1}個入り`;
  return `${item.height ?? '—'}${item.heightUnit || 'mm'} × ${item.width ?? '—'}${item.widthUnit || 'mm'}`;
}
function materialUnitPriceText(item) {
  const kind = materialKind(item);
  if (kind === 'roll' && Number(item.rollLength)>0) return yen(Number(item.price)/Number(item.rollLength), 4) + '/m';
  if (kind === 'piece' && Number(item.packQuantity)>0) return yen(Number(item.price)/Number(item.packQuantity), 4) + '/個';
  return '';
}
function normalizeMaterialHistoryEntry(entry = {}, defaultBasis = 'board') {
  return {
    effectiveDate: safeTrim(entry.effectiveDate) || todayIsoDate(),
    price: Number(entry.price) || 0,
    supplier: safeTrim(entry.supplier),
    reason: safeTrim(entry.reason),
    recordedAt: safeTrim(entry.recordedAt) || new Date().toISOString(),
    recordedBy: safeTrim(entry.recordedBy),
    priceBasis: safeTrim(entry.priceBasis) || defaultBasis
  };
}

function normalizeMaterial(item = {}) {
  const kind = materialKind(item);
  const rollWidth = kind === 'roll' && Number.isFinite(Number(item.rollWidth)) && Number(item.rollWidth)>0 ? Number(item.rollWidth) : null;
  const rollLength = kind === 'roll' && Number.isFinite(Number(item.rollLength)) && Number(item.rollLength)>0 ? Number(item.rollLength) : null;
  const packQuantity = kind === 'piece' && Number.isSafeInteger(Number(item.packQuantity)) && Number(item.packQuantity)>0 ? Number(item.packQuantity) : 1;
  const basis = materialBasis({materialKind:kind, rollWidth, rollLength, packQuantity});
  const history = Array.isArray(item.priceHistory)
    ? item.priceHistory.map(entry => normalizeMaterialHistoryEntry(entry, basis))
    : [];
  const currentDate = safeTrim(item.effectiveDate) || todayIsoDate();
  const currentPrice = Number(item.price) || 0;

  if (!history.some(entry => entry.priceBasis === basis)) {
    history.push(normalizeMaterialHistoryEntry({
      effectiveDate: currentDate,
      price: currentPrice,
      supplier: item.supplier,
      reason: item.changeReason || '既存価格',
      recordedAt: item.updatedAt || new Date().toISOString(),
      priceBasis: basis
    }));
  }

  history.sort((a, b) =>
    String(a.effectiveDate).localeCompare(String(b.effectiveDate)) ||
    String(a.recordedAt).localeCompare(String(b.recordedAt))
  );

  const latest = history.filter(entry => entry.priceBasis === basis).at(-1);
  const thickness = item.thickness === null || item.thickness === undefined || item.thickness === ''
    ? null : Number(item.thickness);

  return {
    ...item,
    materialKind:kind, rollWidth, rollLength, packQuantity,
    thickness: Number.isFinite(thickness) && thickness > 0 ? thickness : null,
    color: safeTrim(item.color),
    colorHex: /^#[0-9a-f]{6}$/i.test(String(item.colorHex || '')) ? String(item.colorHex).toLowerCase() : '',
    category: safeTrim(item.category),
    favorite: item.favorite === true,
    price: Number(latest?.price ?? currentPrice),
    effectiveDate: latest?.effectiveDate || currentDate,
    supplier: safeTrim(latest?.supplier || item.supplier),
    changeReason: safeTrim(latest?.reason || item.changeReason),
    priceHistory: history
  };
}

function materialPriceAt(item, targetDate = '') {
  const material = normalizeMaterial(item);
  const date = safeTrim(targetDate) || todayIsoDate();
  const comparable = material.priceHistory.filter(entry => entry.priceBasis === materialBasis(material));
  const applicable = comparable
    .filter(entry => entry.effectiveDate <= date)
    .sort((a, b) =>
      String(a.effectiveDate).localeCompare(String(b.effectiveDate)) ||
      String(a.recordedAt).localeCompare(String(b.recordedAt))
    );
  return applicable.length ? applicable[applicable.length - 1] : comparable[0];
}

function openMaterialHistory(id) {
  const item = S.materials.find(material => material.id === id);
  if (!item) return;
  const material = normalizeMaterial(item);
  $('materialHistoryTitle').textContent = `${material.name} の価格履歴`;
  $('materialHistoryList').innerHTML = [...material.priceHistory]
    .sort((a, b) => String(b.effectiveDate).localeCompare(String(a.effectiveDate)))
    .map(entry => `<article class="material-history-entry">
      <div class="material-history-date">${esc(entry.effectiveDate)}</div>
      <div class="material-history-main">
        <strong>${yen(Number(entry.price), 2)} <small>${esc(materialBasisLabel(entry.priceBasis))}</small></strong>
        <p>${entry.supplier ? `仕入先：${esc(entry.supplier)}` : '仕入先：—'}</p>
        <p>${entry.reason ? `理由：${esc(entry.reason)}` : '理由：—'}</p>
      </div>
    </article>`).join('') || '<div class="notice">価格履歴はありません。</div>';
  $('materialHistoryDialog').showModal();
}

function updateMaterialPriceFromSelection() {
  const id = $('areaMaterialSelect')?.value || '';
  const item = S.materials.find(material => material.id === id);
  if (!item || materialKind(item) !== 'board') return;
  const targetDate = $('materialPriceDate')?.value || todayIsoDate();
  const entry = materialPriceAt(item, targetDate);
  $('materialPrice').value = entry?.price ?? '';
  if ($('materialPriceSource')) {
    $('materialPriceSource').textContent =
      `${entry?.effectiveDate || '—'}改定価格${entry?.supplier ? ` ／ ${entry.supplier}` : ''}を使用しています。`;
  }
}


function parseMaterialSharedState(project) {
  if (!project) return null;
  try {
    const parsed = JSON.parse(String(project.notes || '{}'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed
      : null;
  } catch {
    return null;
  }
}

function normalizeMaterialSharedState(state = {}) {
  return {
    version: 1,
    updatedAt: safeTrim(state.updatedAt),
    materials: Array.isArray(state.materials)
      ? state.materials.map(normalizeMaterial)
      : []
  };
}

function applyMaterialSharedState(project) {
  const state = normalizeMaterialSharedState(
    parseMaterialSharedState(project) || {}
  );
  S.materialSharedProjectId = project?.id || '';
  S.materials = state.materials;
  localStorage.setItem(STORAGE_MATERIALS, JSON.stringify(S.materials));
  renderMaterialMaster();
  return true;
}

function materialSharedStateBody(state = {}) {
  const employeeId = sharedPortalEmployeeId();
  if (!employeeId) {
    throw new Error('材料マスタの共有保存には社員マスタが1名以上必要です。');
  }

  const normalized = normalizeMaterialSharedState(state);
  const payload = {
    version: 1,
    updatedAt: new Date().toISOString(),
    materials: normalized.materials
  };

  return {
    id: S.materialSharedProjectId || '',
    shipNo: MATERIAL_SHARED_SHIP_NO,
    displayName: '材料マスタ共有設定',
    productName: '材料・価格履歴共有データ',
    client: MATERIAL_SHARED_CLIENT,
    employeeIds: [employeeId],
    employeeId,
    dueDate: '2099-12-31',
    notes: JSON.stringify(payload),
    quantity: 0,
    spec: MATERIAL_SHARED_SPEC,
    completed: false,
    ...actorPayload()
  };
}

async function persistMaterialSharedState(materials = S.materials) {
  return queueSharedPortalWrite(async () => {
    const before = await api(API.projects);
    const sharedProject =
      (before.projects || []).find(isMaterialSharedProject) || null;

    if (sharedProject?.id) {
      S.materialSharedProjectId = String(sharedProject.id);
    }

    const state = {
      version: 1,
      updatedAt: new Date().toISOString(),
      materials: materials.map(normalizeMaterial)
    };

    const result = await api(API.projects, {
      method: sharedProject ? 'PUT' : 'POST',
      body: materialSharedStateBody(state)
    });

    const confirmed = await api(API.projects);
    const confirmedProject =
      (confirmed.projects || []).find(isMaterialSharedProject) || null;

    if (!confirmedProject) {
      throw new Error('材料マスタ共有データを確認できませんでした。');
    }

    const confirmedState = normalizeMaterialSharedState(
      parseMaterialSharedState(confirmedProject) || {}
    );
    const expected = normalizeMaterialSharedState(state);

    if (JSON.stringify(confirmedState.materials) !== JSON.stringify(expected.materials)) {
      throw new Error('材料マスタの共有保存結果を確認できませんでした。');
    }

    S.materialSharedProjectId = String(confirmedProject.id || '');
    S.materials = confirmedState.materials;
    localStorage.setItem(STORAGE_MATERIALS, JSON.stringify(S.materials));
    renderMaterialMaster();

    S.revision = String(
      confirmed.revision ??
      confirmed.updatedAt ??
      result?.revision ??
      result?.updatedAt ??
      S.revision ??
      ''
    );
    return true;
  });
}

function loadMaterials() {
  try { S.materials = JSON.parse(localStorage.getItem(STORAGE_MATERIALS) || '[]'); }
  catch { S.materials = []; }
  if (!Array.isArray(S.materials)) S.materials = [];
  S.materials = S.materials.map(normalizeMaterial);
}


async function saveMaterials() {
  const materials = S.materials.map(normalizeMaterial);
  // ローカルはオフライン時の表示用キャッシュ。正本は共有API。
  localStorage.setItem(STORAGE_MATERIALS, JSON.stringify(materials));
  renderMaterialMaster();

  const result = await api(API.materials, {
    method: 'PUT',
    body: { schemaVersion: 2, materials }
  });

  S.materials = Array.isArray(result.materials)
    ? result.materials.map(normalizeMaterial)
    : materials;
  localStorage.setItem(STORAGE_MATERIALS, JSON.stringify(S.materials));
  renderMaterialMaster();
  return true;
}

function toMm(value, unit) {
  const factors = { mm: 1, cm: 10, m: 1000 };
  return Number(value) * (factors[unit] || 1);
}

function yen(value, decimals = 2) {
  if (!Number.isFinite(value)) return '—';
  return `${value.toLocaleString('ja-JP', { maximumFractionDigits: decimals })} 円`;
}

function areaText(mm2) {
  if (!Number.isFinite(mm2)) return '—';
  return `${mm2.toLocaleString('ja-JP', { maximumFractionDigits: 2 })} mm² ／ ${(mm2 / 1000000).toLocaleString('ja-JP', { maximumFractionDigits: 6 })} m²`;
}

const MATERIAL_DIRECTORY_PAGE_SIZE = 20;
let materialDirectoryPage = 0;
let materialFavoriteSaving = false;

const MATERIAL_CATEGORY_SUGGESTIONS = [
  'アクリル', '塩ビ', '真鍮', 'アルミ', 'ステンレス',
  'ターポリン・シート', 'その他の樹脂', 'その他'
];

function materialCategory(item) {
  const saved = safeTrim(item.category);
  if (saved) return saved;
  const name = safeTrim(item.name).toLowerCase();
  if (/アクリル|ｱｸﾘﾙ|\bpmma\b/.test(name)) return 'アクリル';
  if (/塩ビ|塩化ビニル|\bpvc\b/.test(name)) return '塩ビ';
  if (/真鍮|しんちゅう|黄銅|brass/.test(name)) return '真鍮';
  if (/ステンレス|\bsus\b/.test(name)) return 'ステンレス';
  if (/アルミ|アルミニウム|aluminum|aluminium/.test(name)) return 'アルミ';
  if (/ターポリン|ポリン|シート|フィルム|メディア/.test(name)) return 'ターポリン・シート';
  if (/ポリカ|pet|abs|樹脂/.test(name)) return 'その他の樹脂';
  return 'その他';
}

function materialThickness(item) {
  if (Number.isFinite(Number(item.thickness)) && Number(item.thickness) > 0) {
    return Number(item.thickness);
  }
  // Older entries often express thickness only in the material name (e.g. 3t 塩ビ).
  // Display this as a convenience without silently rewriting the shared record.
  const match = safeTrim(item.name).match(/(\d+(?:\.\d+)?)\s*[tｔ](?![a-zA-Z])/i);
  return match ? Number(match[1]) : null;
}

function materialColorLabel(item) {
  const specified = safeTrim(item.color);
  if (specified) return specified;
  const name = safeTrim(item.name);
  const paren = name.match(/[（(]([^（）()]{1,16})[）)]/);
  if (paren) {
    const label = safeTrim(paren[1]);
    if (/^(?:透明|クリア|乳半|乳白|白|黒|赤|青|緑|黄|グレー|灰|銀|金|シルバー|ゴールド)(?:色)?$/.test(label)) return label;
  }
  if (/透明|クリア/.test(name)) return '透明';
  if (/乳半|乳白/.test(name)) return '乳白';
  return '';
}

function materialColorPreset(label) {
  const name = safeTrim(label).toLowerCase();
  if (/透明|クリア/.test(name)) return '#ffffff';
  if (/乳半|乳白/.test(name)) return '#f4f5e8';
  if (/白|ホワイト|white/.test(name)) return '#ffffff';
  if (/黒|ブラック|black/.test(name)) return '#26303b';
  if (/赤|レッド|red/.test(name)) return '#de5252';
  if (/青|ブルー|blue/.test(name)) return '#427bd6';
  if (/緑|グリーン|green/.test(name)) return '#42966f';
  if (/黄|イエロー|yellow/.test(name)) return '#eac647';
  if (/灰|グレー|グレイ|gray|grey/.test(name)) return '#a3acb8';
  if (/銀|シルバー|silver/.test(name)) return '#c8cfd7';
  if (/金|ゴールド|gold/.test(name)) return '#d6a94d';
  return '#94a3b8';
}

function materialColorSwatchHtml(item, className = '') {
  const color = materialColorLabel(item);
  const hex = /^#[0-9a-f]{6}$/i.test(String(item.colorHex || ''))
    ? item.colorHex : materialColorPreset(color);
  const transparency = /透明|クリア/.test(color);
  return `<span class="material-color-swatch ${transparency ? 'is-transparent' : ''} ${className}" style="--material-color:${esc(hex)}" title="${esc(color || '色未設定')}" aria-hidden="true"></span>`;
}

function updateMaterialColorPreview({ fromPicker = false, preservePicker = false } = {}) {
  const input = $('materialMasterColor');
  const picker = $('materialMasterColorPicker');
  const swatch = $('materialMasterColorSwatch');
  const label = $('materialMasterColorPreviewText');
  if (!input || !picker || !swatch || !label) return;
  if (fromPicker && !safeTrim(input.value)) input.value = '指定色';
  if (!fromPicker && !preservePicker) picker.value = materialColorPreset(input.value);
  const color = safeTrim(input.value);
  swatch.style.setProperty('--material-color', picker.value);
  swatch.classList.toggle('is-transparent', /透明|クリア/.test(color));
  label.textContent = color ? `${color}（見本）` : '色を指定すると見本を表示します';
}

function updateMaterialKindEditor() {
  const kind = $('materialMasterKind').value;
  for (const [key, id] of [['board','materialBoardFields'],['roll','materialRollFields'],['piece','materialPieceFields']]) {
    const group = $(id);
    group.hidden = key !== kind;
    group.querySelectorAll('input,select').forEach(el => { el.disabled = key !== kind; });
  }
  $('materialMasterPriceLabel').textContent = kind==='roll' ? '購入価格（円／巻）' : kind==='piece' ? '購入価格（円／購入単位）' : '価格（円／枚）';
  updateMaterialUnitPreview();
}
function updateMaterialUnitPreview() {
  const priceField = $('materialMasterPrice');
  const price = Number(priceField.value);
  const kind = $('materialMasterKind').value;
  const preview = $('materialUnitPricePreview');
  const divisor = kind==='roll' ? Number($('materialMasterRollLength').value) : Number($('materialMasterPackQuantity').value);
  const valid = kind!=='board' && priceField.value!=='' && Number.isFinite(price) && price>=0 && divisor>0 && Number.isFinite(divisor);
  preview.hidden = !valid;
  preview.textContent = valid ? '換算原価：' + yen(price/divisor,4) + (kind==='roll'?'/m':'/個') : '';
}
function resetMaterialEditor() {
  const form = $('materialMasterForm');
  if (!form) return;
  form.reset();
  $('materialMasterId').value = '';
  $('materialMasterCategory').value = '';
  $('materialMasterEffectiveDate').value = todayIsoDate();
  if ($('materialEditorTitle')) $('materialEditorTitle').textContent = '材料を登録';
  updateMaterialColorPreview();
  updateMaterialKindEditor();
}

function openMaterialEditor(id = '') {
  const dialog = $('materialEditorDialog');
  if (!dialog) return;
  resetMaterialEditor();
  if (id) {
    const raw = S.materials.find(item => item.id === id);
    if (!raw) return;
    const item = normalizeMaterial(raw);
    $('materialMasterId').value = item.id;
    $('materialMasterName').value = item.name;
    $('materialMasterCategory').value = item.category || '';
    $('materialMasterKind').value = materialKind(item);
    $('materialMasterRollWidth').value = item.rollWidth ?? '';
    $('materialMasterRollLength').value = item.rollLength ?? '';
    $('materialMasterPackQuantity').value = item.packQuantity || 1;
    $('materialMasterHeight').value = item.height;
    $('materialMasterHeightUnit').value = item.heightUnit;
    $('materialMasterWidth').value = item.width;
    $('materialMasterWidthUnit').value = item.widthUnit;
    $('materialMasterThickness').value = materialThickness(item) ?? '';
    $('materialMasterColor').value = item.color || materialColorLabel(item) || (item.colorHex ? '指定色' : '');
    $('materialMasterColorPicker').value = item.colorHex || materialColorPreset($('materialMasterColor').value);
    $('materialMasterPrice').value = item.price;
    $('materialMasterEffectiveDate').value = item.effectiveDate || todayIsoDate();
    $('materialMasterSupplier').value = item.supplier || '';
    $('materialMasterChangeReason').value = '';
    $('materialEditorTitle').textContent = '材料を編集';
    // Keep a stored custom hex when editing, even if it differs from the color-name preset.
    updateMaterialColorPreview({ preservePicker: true });
    updateMaterialKindEditor();
  }
  if (!dialog.open) dialog.showModal();
  $('materialMasterName')?.focus();
}

async function toggleMaterialFavorite(id) {
  if (materialFavoriteSaving) return;
  const item = S.materials.find(material => material.id === id);
  if (!item) return;
  materialFavoriteSaving = true;
  const previous = item.favorite === true;
  item.favorite = !previous;
  renderMaterialMaster();
  try {
    await saveMaterials();
    toast(item.favorite ? 'お気に入りへ追加しました（全PC共有）' : 'お気に入りを解除しました（全PC共有）');
  } catch (error) {
    item.favorite = previous;
    localStorage.setItem(STORAGE_MATERIALS, JSON.stringify(S.materials));
    renderMaterialMaster();
    toast(`お気に入りの保存に失敗しました：${error.message}`);
  } finally {
    materialFavoriteSaving = false;
  }
}

function materialLastUpdated(item) {
  return Date.parse(item.updatedAt || item.priceHistory.at(-1)?.recordedAt || item.effectiveDate || '') || 0;
}

function materialPickerOptionLabel(item) {
  const name = safeTrim(item.name) || '名称未設定';
  const thickness = Number(item.thickness) > 0 ? `${item.thickness}mm` : '厚み未登録';
  const color = materialColorLabel(item) || '色未登録';
  return materialKind(item)==='board' ? `${name} ｜ ${thickness}・${color}` : `${name} ｜ ${MATERIAL_KINDS[materialKind(item)]}・${materialDimensionsText(item)}・${thickness}・${color}`;
}

function renderAreaSelectedMaterialInfo() {
  const info = $('areaSelectedMaterialInfo');
  const select = $('areaMaterialSelect');
  if (!info || !select) return;

  const item = S.materials.find(material => String(material.id) === select.value);
  if (!item) {
    info.hidden = true;
    return;
  }

  const color = materialColorLabel(item);
  const thickness = Number(item.thickness) > 0 ? `${item.thickness} mm` : '未登録';
  const hasThickness = Number(item.thickness) > 0;
  const hasColor = Boolean(color);
  const name = $('areaSelectedMaterialName');
  const thicknessNode = $('areaSelectedMaterialThickness');
  const colorNode = $('areaSelectedMaterialColor');
  const notice = $('areaSelectedMaterialNotice');
  const edit = $('areaSelectedMaterialEdit');

  if (name) name.textContent = safeTrim(item.name) || '名称未設定';
  if (thicknessNode) {
    thicknessNode.textContent = thickness;
    thicknessNode.classList.toggle('is-missing', !hasThickness);
  }
  if (colorNode) {
    colorNode.innerHTML = hasColor
      ? `${materialColorSwatchHtml(item, 'area-selected-material-swatch')}<strong>${esc(color)}</strong>`
      : `<span class="area-selected-material-swatch-unknown" aria-hidden="true">?</span><strong class="is-missing">未登録</strong>`;
  }
  if (edit) edit.dataset.materialEdit = String(item.id);

  if (notice) {
    const missing = [!hasThickness ? '厚み' : '', !hasColor ? '色' : ''].filter(Boolean);
    notice.hidden = missing.length === 0;
    notice.textContent = missing.length
      ? `${missing.join('・')}が未登録です。「材料情報を編集」から登録できます。`
      : '';
  }

  info.hidden = false;
}

function renderMaterialMaster() {
  const select = $('areaMaterialSelect');
  if (select) {
    const current = select.value;
    select.innerHTML = '<option value="">選択しない</option>' +
      S.materials.filter(item => materialKind(item)==='board').map(item => `<option value="${esc(item.id)}">${esc(materialPickerOptionLabel(item))}</option>`).join('');
    select.value = S.materials.some(item => String(item.id) === current && materialKind(item)==='board') ? current : '';
    if (current && !select.value && S.materials.some(item => String(item.id)===current && materialKind(item)!=='board')) {
      for (const id of ['materialHeight','materialWidth','materialPrice']) $(id).value='';
      for (const id of ['areaCostResult','areaCostCeil','materialAreaResult','productAreaResult','areaRatioResult']) $(id).textContent='—';
      $('materialPriceSource').textContent='ロール材・個数材は見積計算で使用できます。';
    }
    renderAreaSelectedMaterialInfo();
  }

  const list = $('materialMasterList');
  if (!list) return;

  const categories = [...new Set(S.materials.map(materialCategory))]
    .sort((a, b) => {
      const ai = MATERIAL_CATEGORY_SUGGESTIONS.indexOf(a);
      const bi = MATERIAL_CATEGORY_SUGGESTIONS.indexOf(b);
      return (ai < 0 ? 999 : ai) - (bi < 0 ? 999 : bi) || a.localeCompare(b, 'ja');
    });
  const categorySelect = $('materialDirectoryCategory');
  const activeCategory = categorySelect?.value || '';
  if (categorySelect) {
    categorySelect.innerHTML = '<option value="">すべての種類</option>' +
      categories.map(category => `<option value="${esc(category)}">${esc(category)}</option>`).join('');
    categorySelect.value = categories.includes(activeCategory) ? activeCategory : '';
  }

  const query = safeTrim($('materialDirectorySearch')?.value).toLowerCase();
  const words = query.split(/\s+/).filter(Boolean);
  const category = categorySelect?.value || '';
  const favoritesOnly = $('materialDirectoryFavoritesOnly')?.checked || false;
  const order = $('materialDirectorySort')?.value || 'favorites';
  const sorted = S.materials.map(normalizeMaterial).filter(item => {
    if (category && materialCategory(item) !== category) return false;
    if (favoritesOnly && !item.favorite) return false;
    const searchTarget = [
      item.name, item.category, materialCategory(item), item.supplier, MATERIAL_KINDS[materialKind(item)], materialDimensionsText(item),
      item.height, item.width, item.heightUnit, item.widthUnit,
      materialThickness(item) === null ? '' : `${materialThickness(item)}t ${materialThickness(item)}mm`,
      item.color, materialColorLabel(item), item.price, item.effectiveDate
    ].join(' ').toLowerCase();
    return words.every(word => searchTarget.includes(word));
  });

  const compareNames = (a,b) => String(a.name || '').localeCompare(String(b.name || ''), 'ja', {numeric:true});
  sorted.sort((a,b) => {
    if (order === 'priceAsc') return Number(a.price) - Number(b.price) || compareNames(a,b);
    if (order === 'priceDesc') return Number(b.price) - Number(a.price) || compareNames(a,b);
    if (order === 'updated') return materialLastUpdated(b) - materialLastUpdated(a) || compareNames(a,b);
    if (order === 'favorites') return Number(b.favorite) - Number(a.favorite) || compareNames(a,b);
    return compareNames(a,b);
  });

  const total = sorted.length;
  const pages = Math.max(1, Math.ceil(total / MATERIAL_DIRECTORY_PAGE_SIZE));
  materialDirectoryPage = Math.min(Math.max(0, materialDirectoryPage), pages - 1);
  const start = materialDirectoryPage * MATERIAL_DIRECTORY_PAGE_SIZE;
  const visible = sorted.slice(start, start + MATERIAL_DIRECTORY_PAGE_SIZE);
  if ($('materialDirectoryCount')) $('materialDirectoryCount').textContent = `${total}件`;
  if ($('materialDirectoryRange')) $('materialDirectoryRange').textContent =
    total ? `（全${S.materials.length}件中、${start + 1}〜${start + visible.length}件を表示）` : `（全${S.materials.length}件）`;
  if ($('materialDirectoryPageInfo')) $('materialDirectoryPageInfo').textContent = total ? `${materialDirectoryPage + 1} / ${pages}ページ` : '';
  if ($('materialDirectoryPrev')) $('materialDirectoryPrev').disabled = materialDirectoryPage === 0;
  if ($('materialDirectoryNext')) $('materialDirectoryNext').disabled = materialDirectoryPage >= pages - 1;

  list.innerHTML = total ? visible.map(item => {
    const category = materialCategory(item);
    const color = materialColorLabel(item);
    const knownThickness = materialThickness(item);
    const thickness = knownThickness === null ? '厚み未指定' : `厚み ${esc(knownThickness)}mm`;
    const kind = materialKind(item);
    const dims = esc(materialDimensionsText(item));
    const unitPrice = materialUnitPriceText(item);
    return `<article class="material-directory-row">
      <div class="material-directory-primary">
        <button type="button" class="material-favorite-toggle ${item.favorite ? 'is-favorite' : ''}" data-material-favorite="${esc(item.id)}" aria-label="${item.favorite ? 'お気に入りを解除' : 'お気に入りに追加'}：${esc(item.name)}" title="${item.favorite ? 'お気に入りを解除' : 'お気に入りに追加'}" aria-pressed="${item.favorite === true}">★</button>
        ${materialColorSwatchHtml(item)}
        <div class="material-directory-name">
          <strong>${esc(item.name)}</strong>
          <div class="material-directory-tags"><span class="material-category-tag">${esc(category)}</span><span class="material-kind-tag">${MATERIAL_KINDS[kind]}</span><span>${thickness}</span>${color ? `<span>色：${esc(color)}</span>` : '<span>色未指定</span>'}</div>
        </div>
      </div>
      <div class="material-directory-cell"><span class="material-mobile-label">寸法</span><span>${dims}</span></div>
      <div class="material-directory-cell material-directory-price"><span class="material-mobile-label">価格・改定日</span><strong>${yen(Number(item.price),2)}<span class="material-price-unit">/${kind==='roll'?'巻':kind==='piece'?'購入単位':'枚'}</span></strong>${unitPrice?`<small class="material-unit-rate">${esc(unitPrice)}</small>`:''}<small>${esc(item.effectiveDate || '—')} 改定</small></div>
      <div class="material-directory-cell"><span class="material-mobile-label">仕入先</span><span>${esc(item.supplier || '—')}</span></div>
      <div class="material-directory-actions">
        ${kind==='board'?`<button type="button" class="secondary" data-material-use="${esc(item.id)}">計算に使う</button>`:`<button type="button" class="secondary" data-material-estimate title="見積の材料マスタから選択できます">見積へ</button>`}
        <button type="button" class="secondary" data-material-history="${esc(item.id)}">価格履歴 ${item.priceHistory.length}件</button>
        <details class="material-row-menu"><summary aria-label="編集・削除などの操作">···</summary>
          <div class="material-row-menu-content">
            <button type="button" data-material-edit="${esc(item.id)}">編集</button>
            <button type="button" class="danger" data-material-delete="${esc(item.id)}">削除</button>
          </div>
        </details>
      </div>
    </article>`;
  }).join('') : '<div class="material-directory-empty">該当する材料がありません。検索条件を変更するか、「材料を登録」から追加してください。</div>';
}

function applyMaterial(id) {
  const rawItem = S.materials.find(x => x.id === id);
  if (!rawItem) return;
  const item = normalizeMaterial(rawItem);
  if (materialKind(item) !== 'board') return;
  $('areaMaterialSelect').value = item.id;
  $('materialHeight').value = item.height;
  $('materialHeightUnit').value = item.heightUnit;
  $('materialWidth').value = item.width;
  $('materialWidthUnit').value = item.widthUnit;
  if (!$('materialPriceDate').value) $('materialPriceDate').value = todayIsoDate();
  updateMaterialPriceFromSelection();
  renderAreaSelectedMaterialInfo();
}

function switchCalculatorTab(tab) {
  document.querySelectorAll('.calculator-tab').forEach(node => node.classList.toggle('active', node.dataset.calcTab === tab));
  document.querySelectorAll('.calculator-panel').forEach(node => node.classList.remove('active'));
  $(`calc${tab[0].toUpperCase()}${tab.slice(1)}Panel`)?.classList.add('active');
}

function bindCalculatorEvents() {
  document.querySelectorAll('[data-calc-tab]').forEach(button => button.onclick = () => switchCalculatorTab(button.dataset.calcTab));
  $('areaMaterialSelect').onchange = event => {
    if (event.target.value) {
      applyMaterial(event.target.value);
    } else {
      renderAreaSelectedMaterialInfo();
      if ($('materialPriceSource')) {
        $('materialPriceSource').textContent = '材料マスタを選ぶと、指定した価格改定日時点の価格を自動入力します。';
      }
    }
  };
  $('materialPriceDate').onchange = updateMaterialPriceFromSelection;
  $('areaCalculatorForm').onsubmit = event => {
    event.preventDefault();
    const mh = toMm($('materialHeight').value, $('materialHeightUnit').value);
    const mw = toMm($('materialWidth').value, $('materialWidthUnit').value);
    const ph = toMm($('productHeight').value, $('productHeightUnit').value);
    const pw = toMm($('productWidth').value, $('productWidthUnit').value);
    const price = Number($('materialPrice').value);
    const ma = mh * mw, pa = ph * pw;
    if (!(ma > 0) || !(pa > 0) || !(price >= 0)) return toast('寸法と材料価格を正しく入力してください。');
    const ratio = pa / ma, cost = price * ratio;
    $('areaCostResult').textContent = yen(cost);
    $('areaCostCeil').textContent = yen(Math.ceil(cost), 0);
    $('materialAreaResult').textContent = areaText(ma);
    $('productAreaResult').textContent = areaText(pa);
    $('areaRatioResult').textContent = `${(ratio * 100).toLocaleString('ja-JP', { maximumFractionDigits: 4 })} %`;
  };
  $('clearAreaCalculator').onclick = () => {
    $('areaCalculatorForm').reset();
    renderAreaSelectedMaterialInfo();
    if ($('materialPriceSource')) {
      $('materialPriceSource').textContent = '材料マスタを選ぶと、指定した価格改定日時点の価格を自動入力します。';
    }
    ['areaCostResult','areaCostCeil','materialAreaResult','productAreaResult','areaRatioResult'].forEach(id => $(id).textContent='—');
  };
  $('yieldCalculatorForm').onsubmit = event => {
    event.preventDefault(); const price=Number($('yieldMaterialPrice').value), count=Number($('yieldCount').value);
    if (!(price >= 0) || !(count > 0)) return toast('材料価格と取り数を正しく入力してください。');
    const cost=price/count; $('yieldCostResult').textContent=yen(cost); $('yieldCostCeil').textContent=yen(Math.ceil(cost),0); $('yieldFormulaResult').textContent=`${price.toLocaleString()} ÷ ${count.toLocaleString()}`;
  };
  $('materialMasterForm').onsubmit = async event => {
    event.preventDefault();
    const id = $('materialMasterId').value || `mat-${Date.now()}`;
    const index = S.materials.findIndex(item => item.id === id);
    const previous = index >= 0 ? normalizeMaterial(S.materials[index]) : null;
    const price = Number($('materialMasterPrice').value);
    const kind = $('materialMasterKind').value;
    const rollWidth = kind==='roll' ? Number($('materialMasterRollWidth').value) : null;
    const rollLength = kind==='roll' ? Number($('materialMasterRollLength').value) : null;
    const packQuantity = kind==='piece' ? Number($('materialMasterPackQuantity').value) : 1;
    const basis = materialBasis({materialKind:kind, rollWidth, rollLength, packQuantity});
    const effectiveDate = $('materialMasterEffectiveDate').value;
    const supplier = safeTrim($('materialMasterSupplier').value);
    const reason = safeTrim($('materialMasterChangeReason').value);
    const thicknessRaw = safeTrim($('materialMasterThickness').value);
    const thickness = thicknessRaw ? Number(thicknessRaw) : null;
    const color = safeTrim($('materialMasterColor').value);
    const colorHex = color ? $('materialMasterColorPicker').value : '';

    if (thicknessRaw && !(thickness > 0)) return toast('厚みは0より大きい数値を入力してください。');

    if (!safeTrim($('materialMasterName').value) ||
        !Object.hasOwn(MATERIAL_KINDS,kind) ||
        (kind==='board' && (!(Number($('materialMasterHeight').value)>0) || !(Number($('materialMasterWidth').value)>0))) ||
        (kind==='roll' && (!(rollWidth>0) || !(rollLength>0) || !Number.isFinite(rollWidth) || !Number.isFinite(rollLength))) ||
        (kind==='piece' && (!Number.isSafeInteger(packQuantity) || packQuantity<1)) ||
        $('materialMasterPrice').value==='' || !Number.isFinite(price) || price<0 || !effectiveDate) {
      return toast('材料情報と価格改定日を正しく入力してください。');
    }

    const basisChanged = previous && materialBasis(previous)!==basis;
    if (basisChanged && !window.confirm('材料区分または購入単位が変更されています。新しい購入単位の価格を確認してください。以前の価格履歴は保持します。保存しますか？')) return;
    const history = previous ? [...previous.priceHistory] : [];
    const latest = history.filter(entry => entry.priceBasis===basis).at(-1);
    if (basisChanged || !latest || Number(latest.price) !== price || latest.effectiveDate !== effectiveDate ||
        safeTrim(latest.supplier) !== supplier) {
      history.push(normalizeMaterialHistoryEntry({
        effectiveDate, price, supplier, priceBasis:basis,
        reason: reason || (basisChanged ? '購入単位変更' : previous ? '価格改定' : '新規登録'),
        recordedAt: new Date().toISOString(),
        recordedBy: employeeName(S.actorEmployeeId)
      }));
    }

    const item = normalizeMaterial({
      id,
      name: safeTrim($('materialMasterName').value),
      materialKind:kind, rollWidth, rollLength, packQuantity,
      height: kind==='board'?Number($('materialMasterHeight').value):kind==='roll'?rollLength:0,
      heightUnit: kind==='board'?$('materialMasterHeightUnit').value:kind==='roll'?'m':'mm',
      width: kind==='board'?Number($('materialMasterWidth').value):kind==='roll'?rollWidth:0,
      widthUnit: kind==='board'?$('materialMasterWidthUnit').value:'mm',
      thickness,
      color,
      colorHex,
      category: safeTrim($('materialMasterCategory').value),
      favorite: previous?.favorite === true,
      updatedAt: new Date().toISOString(),
      price, effectiveDate, supplier, changeReason: reason, priceHistory: history
    });

    const previousMaterials = S.materials.map(material => normalizeMaterial(material));
    if (index >= 0) S.materials[index] = item; else S.materials.push(item);

    try {
      await saveMaterials();
      $('materialEditorDialog')?.close();
      resetMaterialEditor();
      toast(index >= 0
        ? '材料と価格履歴を全PCへ更新しました'
        : '材料を全PCへ登録しました');
    } catch (error) {
      S.materials = previousMaterials;
      localStorage.setItem(STORAGE_MATERIALS, JSON.stringify(S.materials));
      renderMaterialMaster();
      toast(`材料マスタの共有保存に失敗しました：${error.message}`);
    }
  };
  $('materialMasterKind').addEventListener('change', updateMaterialKindEditor);
  for(const id of ['materialMasterPrice','materialMasterRollLength','materialMasterPackQuantity']) $(id).addEventListener('input', updateMaterialUnitPreview);
  updateMaterialKindEditor();
  $('cancelMaterialEdit').onclick = () => $('materialEditorDialog')?.close();
  $('materialEditorDialog')?.addEventListener('close', resetMaterialEditor);
  $('materialMasterColor').addEventListener('input', () => updateMaterialColorPreview());
  $('materialMasterColorPicker').addEventListener('input', () => updateMaterialColorPreview({ fromPicker: true }));
  for (const id of ['materialDirectorySearch','materialDirectoryCategory','materialDirectorySort','materialDirectoryFavoritesOnly']) {
    const field = $(id);
    if (!field) continue;
    field.addEventListener(id === 'materialDirectorySearch' ? 'input' : 'change', () => {
      materialDirectoryPage = 0;
      renderMaterialMaster();
    });
  }
  if (!$('materialPriceDate').value) $('materialPriceDate').value = todayIsoDate();
  if (!$('materialMasterEffectiveDate').value) $('materialMasterEffectiveDate').value = todayIsoDate();
}


function applyPortalVersion() {
  const shortVersion = `Ver${PORTAL_VERSION}`;
  const fullTitle = `光ポータル ${shortVersion} Network Edition`;

  document.title = fullTitle;

  document.querySelectorAll('[data-portal-version]').forEach(node => {
    node.textContent = shortVersion;
  });

  document.querySelectorAll('[data-portal-full-version]').forEach(node => {
    node.textContent = fullTitle;
  });
}

async function init() {
  applyPortalVersion();
  ensureActorUi();
  loadMaterials();
  loadAssigneeProgress();
  loadTrash();
  loadProjectLifecycle();
  loadInternalTools();
  renderMaterialMaster();
  bindCalculatorEvents();
  window.HikariEstimate?.init({
    materials: () => S.materials.map(normalizeMaterial),
    clients: () => S.masters.clients || [],
    materialPriceAt,
    materialLabel: materialPickerOptionLabel,
    toMm,
    today: todayIsoDate
  });
  bindFixedEvents();
  bindDelegatedEvents();
  if ('serviceWorker' in navigator) window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
  await load();
  startPolling();
  clearInterval(S.reminderTimer);
  S.reminderTimer = setInterval(renderHomeInternalReminder, 60000);
}



/* Ver4.0 Backup Center */
const BACKUP_LAST_AT_KEY = 'hikariPortal.backupLastAt.v1';
const BACKUP_LAST_NAME_KEY = 'hikariPortal.backupLastName.v1';
function backupStamp(date = new Date()) { const p=n=>String(n).padStart(2,'0'); return `${date.getFullYear()}-${p(date.getMonth()+1)}-${p(date.getDate())}_${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`; }
function downloadJson(data, filename) { const blob=new Blob([JSON.stringify(data,null,2)],{type:'application/json;charset=utf-8'}); const url=URL.createObjectURL(blob); const a=document.createElement('a'); a.href=url; a.download=filename; document.body.appendChild(a); a.click(); a.remove(); setTimeout(()=>URL.revokeObjectURL(url),1000); }
function renderBackupStatus(){ const at=localStorage.getItem(BACKUP_LAST_AT_KEY), name=localStorage.getItem(BACKUP_LAST_NAME_KEY); if($('backupLastAt')) $('backupLastAt').textContent=at?new Date(at).toLocaleString('ja-JP'):'このPCではまだありません'; if($('backupLastName')) $('backupLastName').textContent=name||'バックアップはこのPCへ保存されます'; }
async function getBackupBundle(){ const bundle = await api(API.backup); return { ...bundle, portalVersion: PORTAL_VERSION }; }
async function readBackupFile(file){ if(!file) throw new Error('ファイルを選択してください。'); let parsed; try{parsed=JSON.parse(await file.text());}catch{throw new Error('バックアップファイルを読み取れませんでした。');} if(!parsed||parsed.format!=='hikari-portal-backup'||!parsed.data) throw new Error('光ポータルのバックアップファイルではありません。'); return parsed; }
function exportScopedBundle(bundle,scope){ if(scope==='all') return bundle; const keys={projects:['projects','projectHistory','projectState'],masters:['masters'],schedules:['schedules'],deadlines:['deadlines'],materials:['materials']}[scope]||[]; return {...bundle,exportScope:scope,data:Object.fromEntries(keys.filter(k=>Object.prototype.hasOwnProperty.call(bundle.data,k)).map(k=>[k,bundle.data[k]]))}; }
function bindBackupCenterEvents(){
  renderBackupStatus();
  if($('backupNow')) $('backupNow').onclick=async()=>{ const b=$('backupNow'), original=b.textContent; try{b.disabled=true;b.textContent='バックアップ作成中…';const bundle=await getBackupBundle();const name=`光ポータル_完全バックアップ_${backupStamp()}.json`;downloadJson(bundle,name);localStorage.setItem(BACKUP_LAST_AT_KEY,bundle.createdAt||new Date().toISOString());localStorage.setItem(BACKUP_LAST_NAME_KEY,name);renderBackupStatus();toast('共有データ全体をバックアップしました');}catch(e){toast(e.message);}finally{b.disabled=false;b.textContent=original;} };
  if($('restoreBackup')) $('restoreBackup').onclick=()=>$('restoreBackupFile').click();
  if($('restoreBackupFile')) $('restoreBackupFile').onchange=async e=>{try{const backup=await readBackupFile(e.target.files[0]);if(!confirm('共有データ全体をこのバックアップの状態へ復元します。\n現在のデータは上書きされます。続けますか？'))return;await api(API.backup,{method:'POST',body:{action:'restore',backup}});toast('復元しました。最新データを読み込みます');await load();}catch(err){toast(err.message);}finally{e.target.value='';}};
  if($('exportBackup')) $('exportBackup').onclick=async()=>{try{const scope=$('exportBackupScope').value,bundle=exportScopedBundle(await getBackupBundle(),scope);const label={all:'全データ',projects:'案件',masters:'マスタ',schedules:'社内予定',deadlines:'納期',materials:'材料マスタ'}[scope]||'データ';downloadJson(bundle,`光ポータル_${label}_エクスポート_${backupStamp()}.json`);toast(`${label}をエクスポートしました`);}catch(e){toast(e.message);}};
  if($('importBackup')) $('importBackup').onclick=()=>$('importBackupFile').click();
  if($('importBackupFile')) $('importBackupFile').onchange=async e=>{try{const backup=await readBackupFile(e.target.files[0]);if(!confirm('選択したデータを光ポータルへインポートします。該当する共有データは上書きされます。続けますか？'))return;await api(API.backup,{method:'POST',body:{action:'import',backup}});toast('インポートしました');await load();}catch(err){toast(err.message);}finally{e.target.value='';}};
  if($('toggleReleaseHistory')) $('toggleReleaseHistory').onclick=()=>{const panel=$('releaseHistoryPanel'),btn=$('toggleReleaseHistory');const open=panel.hidden;panel.hidden=!open;btn.setAttribute('aria-expanded',String(open));btn.textContent=open?'リリース履歴を閉じる':'リリース履歴を表示';};
}


// Start after Ver4.0 modules are initialized.
init();
