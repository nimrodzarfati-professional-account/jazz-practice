/**
 * CloudSyncService — Supabase-First Data Layer with Persistent Offline Mirror
 */
import * as Haptics from 'expo-haptics';
import { AppState, Platform } from 'react-native';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import {
  ActiveStandard,
  Exercise,
  PitchKey,
  SessionLogEntry,
  SessionPlan,
  UserSyncState,
} from '../types/models';
import {
  getAllVaultExercises,
  getActiveStandard,
  upsertLocalExerciseFromCloud,
  deleteLocalExerciseFromCloud,
  upsertLocalStandardFromCloud,
  replaceLocalCacheWithCloudData,
  clearPendingMutations,
  registerCloudSyncHandlers,
  registerMutationGuard,
  getAppSetting,
  setAppSetting,
  getPracticeLogs,
  upsertLocalPracticeLogsFromCloud,
  replaceLocalPracticeLogsFromCloud,
  deleteLocalPracticeLogFromCloud,
  getUserSyncState,
  upsertLocalUserStateFromCloud,
  getSessionPlan,
  upsertLocalSessionPlanFromCloud,
  forceSetLocalSessionPlanFromCloud,
} from '../db/repository';
import { KnowledgeNote } from '../types/knowledge';
import {
  getKnowledgeNotes,
  registerKnowledgeCloudHandlers,
  replaceLocalKnowledgeNotesFromCloud,
  upsertSingleKnowledgeNoteFromCloud,
  deleteLocalKnowledgeNoteFromCloud,
} from '../db/knowledgeRepository';
import {
  RepertoireStandard,
  StandardStyle,
  STANDARD_STYLES,
} from '../types/pokedex';
import {
  registerRepertoireCloudHandlers,
  getStoredRepertoireStandards,
  replaceLocalRepertoireFromCloud,
  upsertSingleRepertoireFromCloud,
  deleteLocalRepertoireFromCloud,
} from '../db/pokedexRepository';

export type SyncConnectionStatus = 'connected' | 'syncing' | 'offline';

interface CloudConfig {
  url: string;
  anonKey: string;
}

let supabaseInstance: SupabaseClient | null = null;
let currentConfig: CloudConfig | null = null;
let syncStatus: SyncConnectionStatus =
  Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.onLine === false
    ? 'offline'
    : 'syncing';
const statusListeners = new Set<(status: SyncConnectionStatus) => void>();
const offlineBlockedListeners = new Set<() => void>();
let activeRealtimeReconnect: (() => void) | null = null;
let offlinePollTimer: ReturnType<typeof setInterval> | null = null;

function ensureOfflineRecoveryPoller(): void {
  if (syncStatus === 'offline' && isCloudConfigured()) {
    if (!offlinePollTimer) {
      offlinePollTimer = setInterval(() => {
        if (
          Platform.OS === 'web' &&
          typeof navigator !== 'undefined' &&
          navigator.onLine === false
        ) {
          return;
        }
        if (syncStatus !== 'offline' || !isCloudConfigured()) {
          if (offlinePollTimer) {
            clearInterval(offlinePollTimer);
            offlinePollTimer = null;
          }
          return;
        }
        pullAllFromCloud().then((res) => {
          if (res.success) {
            activeRealtimeReconnect?.();
            notifyRealtimeListeners();
          }
        });
      }, 5000);
    }
  } else if (offlinePollTimer) {
    clearInterval(offlinePollTimer);
    offlinePollTimer = null;
  }
}

function setSyncStatus(next: SyncConnectionStatus): void {
  if (syncStatus !== next) {
    syncStatus = next;
    statusListeners.forEach((listener) => listener(syncStatus));
  }
  ensureOfflineRecoveryPoller();
}

export function getSyncStatus(): SyncConnectionStatus {
  return syncStatus;
}

export function canMutateOnline(): boolean {
  if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.onLine === false) {
    if (syncStatus !== 'offline') setSyncStatus('offline');
    return false;
  }
  if (!isCloudConfigured()) return false;
  return syncStatus === 'connected';
}

export function notifyOfflineWriteBlocked(): void {
  Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
  offlineBlockedListeners.forEach((fn) => {
    try {
      fn();
    } catch {}
  });
}

export function subscribeToOfflineBlocked(listener: () => void): () => void {
  offlineBlockedListeners.add(listener);
  return () => {
    offlineBlockedListeners.delete(listener);
  };
}

export function subscribeToSyncStatus(
  listener: (status: SyncConnectionStatus) => void
): () => void {
  statusListeners.add(listener);
  listener(syncStatus);
  return () => {
    statusListeners.delete(listener);
  };
}

function sanitizeCredential(value: string, isUrl: boolean = false): string {
  let cleaned = (value || '').trim().replace(/^["']+|["']+$/g, '').trim();
  if (isUrl) {
    cleaned = cleaned.replace(/\/+$/, '');
  }
  return cleaned;
}

/**
 * Returns true if the error is a PostgREST / Postgres schema, table, column, or RLS error
 * (meaning the server IS reachable and online, not offline).
 */
function isSchemaOrPolicyError(err: any): boolean {
  if (!err) return false;
  const code = String(err.code || '');
  const msg = String(err.message || err.details || '').toLowerCase();
  if (
    code.startsWith('PGRST') ||
    code === '42P01' ||
    code === '42703' ||
    code === '42501' ||
    code === '23505'
  ) {
    return true;
  }
  return (
    msg.includes('schema cache') ||
    msg.includes('does not exist') ||
    msg.includes('could not find the') ||
    msg.includes('row-level security') ||
    msg.includes('permission denied')
  );
}

export function getCloudConfig(): CloudConfig {
  if (currentConfig && currentConfig.url && currentConfig.anonKey) {
    return currentConfig;
  }

  const envUrl = sanitizeCredential(process.env.EXPO_PUBLIC_SUPABASE_URL || '', true);
  const envKey = sanitizeCredential(process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || '');

  if (envUrl && envKey) {
    currentConfig = { url: envUrl, anonKey: envKey };
    return currentConfig;
  }

  try {
    const savedUrl = sanitizeCredential(getAppSetting('supabase_url') || '', true);
    const savedKey = sanitizeCredential(getAppSetting('supabase_anon_key') || '');
    if (savedUrl && savedKey) {
      currentConfig = { url: savedUrl, anonKey: savedKey };
      return currentConfig;
    }
  } catch {
    // Ignore storage read errors
  }

  currentConfig = { url: '', anonKey: '' };
  return currentConfig;
}

export function saveCloudConfig(url: string, anonKey: string): void {
  const cleanUrl = sanitizeCredential(url, true);
  const cleanKey = sanitizeCredential(anonKey);
  currentConfig = { url: cleanUrl, anonKey: cleanKey };
  try {
    setAppSetting('supabase_url', cleanUrl);
    setAppSetting('supabase_anon_key', cleanKey);
  } catch {}
  supabaseInstance = null;
  if (activeRealtimeReconnect) {
    activeRealtimeReconnect();
  }
}

export function isCloudConfigured(): boolean {
  const cfg = getCloudConfig();
  return Boolean(cfg.url && cfg.anonKey);
}

export function getSupabaseClient(): SupabaseClient | null {
  if (supabaseInstance) return supabaseInstance;

  const cfg = getCloudConfig();
  if (!cfg.url || !cfg.anonKey) {
    setSyncStatus('offline');
    return null;
  }

  try {
    supabaseInstance = createClient(cfg.url, cfg.anonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
      },
      realtime: {
        params: {
          eventsPerSecond: 10,
        },
      },
    });
    return supabaseInstance;
  } catch (err) {
    console.warn('[CloudSync] Failed to initialize Supabase client:', err);
    supabaseInstance = null;
    setSyncStatus('offline');
    return null;
  }
}

// ==============================================================================
// Bidirectional Data Converters (App Domain <-> Supabase Postgres)
// ==============================================================================

export function exerciseToCloudRow(
  ex: Exercise,
  includeTenureColumns: boolean = true
): Record<string, any> {
  const baseRow: Record<string, any> = {
    id: ex.id,
    title: ex.title,
    description: ex.description || '',
    context: ex.context,
    category: ex.category,
    in_rotation: Boolean(ex.inRotation),
    duration_minutes: Number(ex.durationMinutes) || 15,
    intensity: Number(ex.intensity) || 3,
    base_priority: Number(ex.basePriority) || 5,
    current_bpm: Number(ex.currentBpm) || 120,
    is_key_based: Boolean(ex.isKeyBased),
    mastered_keys: ex.masteredKeys || [],
    uses_active_standard: Boolean(ex.usesActiveStandard),
    last_practiced_at: ex.lastPracticedAt || null,
    skipped_count: Number(ex.skippedCount) || 0,
    updated_at: new Date().toISOString(),
  };

  if (includeTenureColumns) {
    baseRow.rotation_changed_at = ex.rotationChangedAt || new Date().toISOString();
    baseRow.accumulated_in_rotation_ms = Number(ex.accumulatedInRotationMs) || 0;
    baseRow.accumulated_out_rotation_ms = Number(ex.accumulatedOutRotationMs) || 0;
    baseRow.is_homework = Boolean(ex.isHomework);
    baseRow.homework_started_at = ex.homeworkStartedAt || null;
  }

  return baseRow;
}

async function upsertExercisesWithFallback(
  client: SupabaseClient,
  exercises: Exercise[]
): Promise<{ error: any }> {
  const fullRows = exercises.map((ex) => exerciseToCloudRow(ex, true));
  const { error } = await client.from('exercises').upsert(fullRows);
  if (error && isSchemaOrPolicyError(error)) {
    const legacyRows = exercises.map((ex) => exerciseToCloudRow(ex, false));
    return await client.from('exercises').upsert(legacyRows);
  }
  return { error };
}

export function cloudRowToExercise(row: any): Exercise {
  let masteredKeys: PitchKey[] = [];
  if (Array.isArray(row.mastered_keys)) {
    masteredKeys = row.mastered_keys;
  } else if (typeof row.mastered_keys === 'string') {
    try {
      masteredKeys = JSON.parse(row.mastered_keys);
    } catch {
      masteredKeys = [];
    }
  }

  return {
    id: row.id,
    title: row.title,
    description: row.description || '',
    context: row.context,
    category: row.category,
    inRotation: Boolean(row.in_rotation),
    durationMinutes: Number(row.duration_minutes) || 15,
    intensity: Number(row.intensity) || 3,
    basePriority: Number(row.base_priority) || 5,
    currentBpm: Number(row.current_bpm) || 120,
    isKeyBased: Boolean(row.is_key_based),
    masteredKeys,
    usesActiveStandard: Boolean(row.uses_active_standard),
    lastPracticedAt: row.last_practiced_at || null,
    skippedCount: Number(row.skipped_count) || 0,
    rotationChangedAt: row.rotation_changed_at || new Date().toISOString(),
    accumulatedInRotationMs: Number(row.accumulated_in_rotation_ms) || 0,
    accumulatedOutRotationMs: Number(row.accumulated_out_rotation_ms) || 0,
    isHomework: Boolean(row.is_homework),
    homeworkStartedAt: row.homework_started_at || null,
  };
}

export function standardToCloudRow(std: ActiveStandard): Record<string, any> {
  return {
    id: std.id || 'std_1',
    title: std.title,
    default_key: std.defaultKey || 'Bb',
    started_at: std.startedAt || new Date().toISOString(),
    rotation_cycle_days: Number(std.rotationCycleDays) || 14,
    updated_at: new Date().toISOString(),
  };
}

export function cloudRowToStandard(row: any): ActiveStandard {
  return {
    id: row.id || 'std_1',
    title: row.title,
    defaultKey: (row.default_key as PitchKey) || 'Bb',
    startedAt: row.started_at || new Date().toISOString(),
    rotationCycleDays: Number(row.rotation_cycle_days) || 14,
  };
}

export function practiceLogToCloudRow(log: SessionLogEntry): Record<string, any> {
  return {
    id: log.id,
    exercise_id: log.exerciseId,
    exercise_title: log.exerciseTitle,
    standard_title: log.standardTitle || null,
    duration_minutes: log.durationMinutes,
    bpm_achieved: log.bpmAchieved,
    mastered_keys: log.masteredKeys || [],
    practiced_at: log.practicedAt,
  };
}

export function cloudRowToPracticeLog(row: any): SessionLogEntry {
  let masteredKeys: PitchKey[] = [];
  if (Array.isArray(row.mastered_keys)) {
    masteredKeys = row.mastered_keys;
  } else if (typeof row.mastered_keys === 'string') {
    try {
      masteredKeys = JSON.parse(row.mastered_keys);
    } catch {
      masteredKeys = [];
    }
  }

  return {
    id: row.id,
    exerciseId: row.exercise_id,
    exerciseTitle: row.exercise_title,
    standardTitle: row.standard_title || undefined,
    durationMinutes: Number(row.duration_minutes) || 15,
    bpmAchieved: Number(row.bpm_achieved) || 120,
    masteredKeys,
    practicedAt: row.practiced_at || new Date().toISOString(),
  };
}

export function userStateToCloudRow(state: UserSyncState): Record<string, any> {
  return {
    id: 'state_1',
    available_minutes: state.availableMinutes,
    intensity: state.intensity,
    context_filter: state.contextFilter,
    active_queue_ids: state.activeQueueIds || [],
    active_queue_index: state.activeQueueIndex || 0,
    metronome_feel: state.metronomeFeel || 'BACKBEAT_2_4',
    metronome_voice: state.metronomeVoice || 'PENDULUM',
    theme_mode: state.themeMode || 'default',
    updated_at: state.updatedAt || new Date().toISOString(),
  };
}

export function cloudRowToUserState(row: any): UserSyncState {
  return {
    id: row.id || 'state_1',
    availableMinutes: Number(row.available_minutes) || 30,
    intensity: Number(row.intensity) || 3,
    contextFilter: row.context_filter || 'ALL',
    activeQueueIds: Array.isArray(row.active_queue_ids) ? row.active_queue_ids : [],
    activeQueueIndex: Number(row.active_queue_index) || 0,
    metronomeFeel: row.metronome_feel || 'BACKBEAT_2_4',
    metronomeVoice: row.metronome_voice || 'PENDULUM',
    themeMode: row.theme_mode || 'default',
    updatedAt: row.updated_at || new Date().toISOString(),
  };
}

// One JSONB column keeps the Supabase schema stable as the plan type evolves.
export function sessionPlanToCloudRow(plan: SessionPlan): Record<string, any> {
  return {
    id: 'plan_1',
    body: plan,
    updated_at: plan.updatedAt,
  };
}

export function cloudRowToSessionPlan(row: any): SessionPlan | null {
  if (!row || !Array.isArray(row.body?.blocks)) return null;
  return row.body as SessionPlan;
}

export function knowledgeNoteToCloudRow(note: KnowledgeNote): Record<string, any> {
  return {
    id: note.id,
    title: note.title,
    slug: note.slug,
    content: note.content,
    category: note.category,
    tags: note.tags,
    pinned: Boolean(note.pinned),
    related_exercise_ids: note.relatedExerciseIds || [],
    created_at: note.createdAt,
    updated_at: note.updatedAt,
  };
}

export function cloudRowToKnowledgeNote(row: any): KnowledgeNote {
  return {
    id: row.id,
    title: row.title || '',
    slug: row.slug || '',
    content: row.content || '',
    category: row.category || 'THEORY',
    tags: Array.isArray(row.tags) ? row.tags : [],
    pinned: Boolean(row.pinned),
    relatedExerciseIds: Array.isArray(row.related_exercise_ids) ? row.related_exercise_ids : [],
    createdAt: row.created_at || new Date().toISOString(),
    updatedAt: row.updated_at || new Date().toISOString(),
  };
}

export function repertoireToCloudRow(std: RepertoireStandard) {
  return {
    id: std.id,
    title: std.title,
    default_key: std.defaultKey,
    known_keys: std.knownKeys,
    style: std.style,
    composer: std.composer,
    notes: std.notes,
    is_known: std.isKnown,
    is_custom: std.isCustom,
    updated_at: std.updatedAt || new Date().toISOString(),
  };
}

export function cloudRowToRepertoire(row: any): RepertoireStandard {
  const defaultKey = (row.default_key || 'C') as PitchKey;
  let knownKeys: PitchKey[] = [defaultKey];
  if (Array.isArray(row.known_keys) && row.known_keys.length > 0) {
    knownKeys = row.known_keys as PitchKey[];
  } else if (typeof row.known_keys === 'string') {
    try {
      const parsed = JSON.parse(row.known_keys);
      if (Array.isArray(parsed) && parsed.length > 0) knownKeys = parsed;
    } catch {
      // fallback to [defaultKey]
    }
  }

  const rawStyle = row.style || 'SWING';
  const style: StandardStyle = STANDARD_STYLES.includes(rawStyle)
    ? rawStyle
    : 'SWING';

  return {
    id: String(row.id),
    title: String(row.title || ''),
    composer: String(row.composer || ''),
    defaultKey,
    knownKeys,
    style,
    notes: String(row.notes || ''),
    isKnown: Boolean(row.is_known),
    isCustom: Boolean(row.is_custom),
    updatedAt: String(row.updated_at || new Date().toISOString()),
  };
}

// ==============================================================================
// Direct R/W Operations with Offline Outbox Queue Fallback
// ==============================================================================

export async function pushExerciseToCloud(exercise: Exercise): Promise<void> {
  const client = getSupabaseClient();
  if (!client) {
    setSyncStatus('offline');
    return;
  }

  try {
    const { error } = await upsertExercisesWithFallback(client, [exercise]);
    if (error) throw error;
    setSyncStatus('connected');
  } catch (err) {
    console.warn('[CloudSync] Failed pushExercise:', err);
    if (!isSchemaOrPolicyError(err)) {
      setSyncStatus('offline');
    }
  }
}

export async function pushDeleteExerciseToCloud(id: string): Promise<void> {
  const client = getSupabaseClient();
  if (!client) {
    setSyncStatus('offline');
    return;
  }

  try {
    const { error } = await client.from('exercises').delete().eq('id', id);
    if (error) throw error;
    setSyncStatus('connected');
  } catch (err) {
    console.warn('[CloudSync] Failed pushDeleteExercise:', err);
    if (!isSchemaOrPolicyError(err)) {
      setSyncStatus('offline');
    }
  }
}

export async function pushStandardToCloud(standard: ActiveStandard): Promise<void> {
  const client = getSupabaseClient();
  if (!client) {
    setSyncStatus('offline');
    return;
  }

  try {
    const row = standardToCloudRow(standard);
    const { error } = await client.from('active_standard').upsert(row);
    if (error) throw error;
    setSyncStatus('connected');
  } catch (err) {
    console.warn('[CloudSync] Failed pushStandard:', err);
    if (!isSchemaOrPolicyError(err)) {
      setSyncStatus('offline');
    }
  }
}

export async function pushPracticeLogToCloud(log: SessionLogEntry): Promise<void> {
  const client = getSupabaseClient();
  if (!client) {
    setSyncStatus('offline');
    return;
  }

  try {
    const { error } = await client.from('practice_logs').upsert(practiceLogToCloudRow(log));
    if (error) {
      if (isSchemaOrPolicyError(error)) return;
      throw error;
    }
    setSyncStatus('connected');
  } catch (err) {
    console.warn('[CloudSync] Failed pushPracticeLog:', err);
    if (!isSchemaOrPolicyError(err)) {
      setSyncStatus('offline');
    }
  }
}

export async function pushUserStateToCloud(state: UserSyncState): Promise<void> {
  const client = getSupabaseClient();
  if (!client) {
    setSyncStatus('offline');
    return;
  }

  try {
    const { error } = await client.from('user_sync_state').upsert(userStateToCloudRow(state));
    if (error) {
      if (isSchemaOrPolicyError(error)) return;
      throw error;
    }
    setSyncStatus('connected');
  } catch (err) {
    console.warn('[CloudSync] Failed pushUserState:', err);
    if (!isSchemaOrPolicyError(err)) {
      setSyncStatus('offline');
    }
  }
}

export async function pushSessionPlanToCloud(plan: SessionPlan): Promise<void> {
  const client = getSupabaseClient();
  if (!client) {
    setSyncStatus('offline');
    return;
  }

  try {
    const { error } = await client.from('session_plan').upsert(sessionPlanToCloudRow(plan));
    if (error) {
      if (isSchemaOrPolicyError(error)) return;
      throw error;
    }
    setSyncStatus('connected');
  } catch (err) {
    console.warn('[CloudSync] Failed pushSessionPlan:', err);
    if (!isSchemaOrPolicyError(err)) {
      setSyncStatus('offline');
    }
  }
}

export async function pushKnowledgeNoteToCloud(note: KnowledgeNote): Promise<void> {
  const client = getSupabaseClient();
  if (!client) {
    setSyncStatus('offline');
    return;
  }

  try {
    const { error } = await client
      .from('knowledge_notes')
      .upsert(knowledgeNoteToCloudRow(note));
    if (error) {
      if (isSchemaOrPolicyError(error)) return;
      throw error;
    }
    setSyncStatus('connected');
  } catch (err) {
    console.warn('[CloudSync] Failed pushKnowledgeNote:', err);
    if (!isSchemaOrPolicyError(err)) {
      setSyncStatus('offline');
    }
  }
}

export async function pushDeleteKnowledgeNoteToCloud(id: string): Promise<void> {
  const client = getSupabaseClient();
  if (!client) {
    setSyncStatus('offline');
    return;
  }

  try {
    const { error } = await client.from('knowledge_notes').delete().eq('id', id);
    if (error) {
      if (isSchemaOrPolicyError(error)) return;
      throw error;
    }
    setSyncStatus('connected');
  } catch (err) {
    console.warn('[CloudSync] Failed pushDeleteKnowledgeNote:', err);
    if (!isSchemaOrPolicyError(err)) {
      setSyncStatus('offline');
    }
  }
}

export async function pushRepertoireStandardToCloud(std: RepertoireStandard): Promise<void> {
  const client = getSupabaseClient();
  if (!client) {
    setSyncStatus('offline');
    return;
  }

  try {
    const { error } = await client
      .from('repertoire_standards')
      .upsert(repertoireToCloudRow(std), { onConflict: 'id' });
    if (error) {
      if (isSchemaOrPolicyError(error)) return;
      throw error;
    }
    setSyncStatus('connected');
  } catch (err) {
    console.warn('[CloudSync] Failed pushRepertoireStandard:', err);
    if (!isSchemaOrPolicyError(err)) {
      setSyncStatus('offline');
    }
  }
}

export async function pushDeleteRepertoireStandardFromCloud(id: string): Promise<void> {
  const client = getSupabaseClient();
  if (!client) {
    setSyncStatus('offline');
    return;
  }

  try {
    const { error } = await client.from('repertoire_standards').delete().eq('id', id);
    if (error) {
      if (isSchemaOrPolicyError(error)) return;
      throw error;
    }
    setSyncStatus('connected');
  } catch (err) {
    console.warn('[CloudSync] Failed pushDeleteRepertoireStandard:', err);
    if (!isSchemaOrPolicyError(err)) {
      setSyncStatus('offline');
    }
  }
}

const LAST_OVERRIDE_SETTING_KEY = 'shed_v2_last_known_override_at';
let forceAlignInFlight = false;

async function deleteIdsInChunks(
  client: SupabaseClient,
  table: string,
  ids: string[]
): Promise<{ error: any }> {
  for (let i = 0; i < ids.length; i += 100) {
    const chunk = ids.slice(i, i + 100);
    const { error } = await client.from(table).delete().in('id', chunk);
    if (error) return { error };
  }
  return { error: null };
}

async function upsertRowsInChunks(
  client: SupabaseClient,
  table: string,
  rows: Record<string, any>[],
  options?: { onConflict?: string }
): Promise<{ error: any }> {
  for (let i = 0; i < rows.length; i += 100) {
    const chunk = rows.slice(i, i + 100);
    const { error } = options?.onConflict
      ? await client.from(table).upsert(chunk, { onConflict: options.onConflict })
      : await client.from(table).upsert(chunk);
    if (error) return { error };
  }
  return { error: null };
}

/**
 * Primary synchronization entry point.
 * Whenever online, the remote Supabase DB is 100% the single source of truth for every table.
 */
export async function pullAllFromCloud(_options?: {
  forceReplaceLocal?: boolean;
}): Promise<{
  success: boolean;
  count: number;
  error?: string;
}> {
  if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.onLine === false) {
    setSyncStatus('offline');
    return {
      success: false,
      count: getAllVaultExercises().length,
      error: 'Offline mode: viewing read-only local cache.',
    };
  }

  const client = getSupabaseClient();
  if (!client) {
    setSyncStatus('offline');
    return {
      success: false,
      count: getAllVaultExercises().length,
      error: 'Offline mode: viewing read-only local cache.',
    };
  }

  try {
    setSyncStatus('syncing');

    // No offline mutations are permitted; clear any legacy outbox entries so local never overwrites DB
    clearPendingMutations();

    // 1. Fetch Active Standard from Supabase DB
    const { data: stdData, error: stdError } = await client
      .from('active_standard')
      .select('*')
      .limit(1);

    if (stdError && !isSchemaOrPolicyError(stdError)) {
      throw stdError;
    }

    const authoritativeStandard: ActiveStandard | null =
      !stdError && stdData && stdData.length > 0 ? cloudRowToStandard(stdData[0]) : null;

    // 2. Fetch All Exercises from Supabase DB
    const { data: exData, error: exError } = await client
      .from('exercises')
      .select('*');

    if (exError) {
      setSyncStatus('offline');
      return {
        success: false,
        count: getAllVaultExercises().length,
        error: exError.message,
      };
    }

    const remoteExercises = (exData || []).map(cloudRowToExercise);

    // Replace local cache strictly with authoritative DB snapshot
    replaceLocalCacheWithCloudData(authoritativeStandard, remoteExercises);

    // 3. Practice Logs — DB is source of truth
    try {
      const { data: logsData, error: logsError } = await client
        .from('practice_logs')
        .select('*')
        .order('practiced_at', { ascending: false })
        .limit(200);

      if (!logsError && Array.isArray(logsData)) {
        replaceLocalPracticeLogsFromCloud(logsData.map(cloudRowToPracticeLog));
      } else if (logsError && !isSchemaOrPolicyError(logsError)) {
        console.warn('[CloudSync] Practice logs sync notice:', logsError);
      }
    } catch (logErr) {
      console.warn('[CloudSync] Practice logs sync notice:', logErr);
    }

    // 4. User Sync State — DB is source of truth
    try {
      const { data: stateData, error: stateError } = await client
        .from('user_sync_state')
        .select('*')
        .eq('id', 'state_1')
        .limit(1);

      if (!stateError && stateData && stateData.length > 0) {
        upsertLocalUserStateFromCloud(cloudRowToUserState(stateData[0]));
      } else if (stateError && !isSchemaOrPolicyError(stateError)) {
        console.warn('[CloudSync] User sync state notice:', stateError);
      }
    } catch (stateErr) {
      console.warn('[CloudSync] User sync state notice:', stateErr);
    }

    // 5. Session Plan — DB is source of truth
    try {
      const { data: planData, error: planError } = await client
        .from('session_plan')
        .select('*')
        .eq('id', 'plan_1')
        .limit(1);

      if (!planError) {
        const remotePlan =
          planData && planData.length > 0 ? cloudRowToSessionPlan(planData[0]) : null;
        if (remotePlan?.lastOverrideAt) {
          setAppSetting(LAST_OVERRIDE_SETTING_KEY, remotePlan.lastOverrideAt);
        }
        forceSetLocalSessionPlanFromCloud(remotePlan);
      } else if (!isSchemaOrPolicyError(planError)) {
        console.warn('[CloudSync] Session plan sync notice:', planError);
      }
    } catch (planErr) {
      console.warn('[CloudSync] Session plan sync notice:', planErr);
    }

    // 6. Knowledge Notes — DB is source of truth
    try {
      const { data: notesData, error: notesError } = await client
        .from('knowledge_notes')
        .select('*');

      if (!notesError && Array.isArray(notesData)) {
        replaceLocalKnowledgeNotesFromCloud(notesData.map(cloudRowToKnowledgeNote));
      } else if (notesError && !isSchemaOrPolicyError(notesError)) {
        console.warn('[CloudSync] Knowledge notes sync notice:', notesError);
      }
    } catch (noteErr) {
      console.warn('[CloudSync] Knowledge notes sync notice:', noteErr);
    }

    // 7. Repertoire Standards — DB is source of truth
    try {
      const { data: repData, error: repError } = await client
        .from('repertoire_standards')
        .select('*');

      if (!repError && Array.isArray(repData)) {
        replaceLocalRepertoireFromCloud(repData.map(cloudRowToRepertoire));
      } else if (repError && !isSchemaOrPolicyError(repError)) {
        console.warn('[CloudSync] Repertoire standards sync notice:', repError);
      }
    } catch (repErr) {
      console.warn('[CloudSync] Repertoire standards sync notice:', repErr);
    }

    setSyncStatus('connected');
    return { success: true, count: remoteExercises.length };
  } catch (err: any) {
    setSyncStatus('offline');
    return {
      success: false,
      count: getAllVaultExercises().length,
      error: err?.message || 'Offline: viewing read-only local cache.',
    };
  }
}

/**
 * Forces Supabase to match this device's exact local state across every table
 * (deleting remote rows absent locally, upserting all local rows with fresh timestamps,
 * and broadcasting a force_override signal so all other devices/users immediately align).
 */
export async function overrideRemoteWithLocalTruth(activePlanSnapshot?: SessionPlan): Promise<{
  success: boolean;
  summary?: string;
  error?: string;
}> {
  const client = getSupabaseClient();
  if (!client) {
    setSyncStatus('offline');
    return {
      success: false,
      error: 'Cloud sync is not configured. Connect your Supabase URL & Anon Key first.',
    };
  }

  try {
    setSyncStatus('syncing');
    const nowIso = new Date().toISOString();

    // Clear our local pending outbox because we are writing the complete local state directly
    clearPendingMutations();

    // 1. Active Standard
    const localStandard = getActiveStandard();
    const { data: remoteStdRows, error: stdFetchErr } = await client
      .from('active_standard')
      .select('id');
    if (stdFetchErr) throw stdFetchErr;
    const staleStdIds = (remoteStdRows || [])
      .map((r: any) => String(r.id))
      .filter((id) => id !== (localStandard.id || 'std_1'));
    if (staleStdIds.length > 0) {
      await deleteIdsInChunks(client, 'active_standard', staleStdIds);
    }
    const { error: stdUpsertErr } = await client
      .from('active_standard')
      .upsert(standardToCloudRow(localStandard));
    if (stdUpsertErr) throw stdUpsertErr;

    // 2. Exercises
    const localExercises = getAllVaultExercises();
    const localExIds = new Set(localExercises.map((e) => e.id));
    const { data: remoteExRows, error: exFetchErr } = await client
      .from('exercises')
      .select('id');
    if (exFetchErr) throw exFetchErr;
    const exIdsToDelete = (remoteExRows || [])
      .map((r: any) => String(r.id))
      .filter((id) => !localExIds.has(id));
    if (exIdsToDelete.length > 0) {
      const { error: exDelErr } = await deleteIdsInChunks(client, 'exercises', exIdsToDelete);
      if (exDelErr) throw exDelErr;
    }
    for (let i = 0; i < localExercises.length; i += 100) {
      const chunk = localExercises.slice(i, i + 100);
      const { error: exUpsertErr } = await upsertExercisesWithFallback(client, chunk);
      if (exUpsertErr) throw exUpsertErr;
    }

    // 3. Practice Logs (optional table tolerant)
    const localLogs = getPracticeLogs();
    try {
      const localLogIds = new Set(localLogs.map((l) => l.id));
      const { data: remoteLogRows, error: logFetchErr } = await client
        .from('practice_logs')
        .select('id');
      if (!logFetchErr) {
        const logIdsToDelete = (remoteLogRows || [])
          .map((r: any) => String(r.id))
          .filter((id) => !localLogIds.has(id));
        if (logIdsToDelete.length > 0) {
          await deleteIdsInChunks(client, 'practice_logs', logIdsToDelete);
        }
        if (localLogs.length > 0) {
          await upsertRowsInChunks(
            client,
            'practice_logs',
            localLogs.map(practiceLogToCloudRow)
          );
        }
      } else if (!isSchemaOrPolicyError(logFetchErr)) {
        throw logFetchErr;
      }
    } catch (err) {
      if (!isSchemaOrPolicyError(err)) throw err;
    }

    // 4. User Sync State (optional table tolerant)
    const localUserState: UserSyncState = {
      ...getUserSyncState(),
      id: 'state_1',
      updatedAt: nowIso,
    };
    upsertLocalUserStateFromCloud(localUserState);
    try {
      const { error: stateErr } = await client
        .from('user_sync_state')
        .upsert(userStateToCloudRow(localUserState));
      if (stateErr && !isSchemaOrPolicyError(stateErr)) throw stateErr;
    } catch (err) {
      if (!isSchemaOrPolicyError(err)) throw err;
    }

    // 5. Knowledge Notes (optional table tolerant)
    const localNotes = getKnowledgeNotes().map((n) => ({
      ...n,
      updatedAt: n.updatedAt || nowIso,
    }));
    try {
      const localNoteIds = new Set(localNotes.map((n) => n.id));
      const { data: remoteNoteRows, error: noteFetchErr } = await client
        .from('knowledge_notes')
        .select('id');
      if (!noteFetchErr) {
        const noteIdsToDelete = (remoteNoteRows || [])
          .map((r: any) => String(r.id))
          .filter((id) => !localNoteIds.has(id));
        if (noteIdsToDelete.length > 0) {
          await deleteIdsInChunks(client, 'knowledge_notes', noteIdsToDelete);
        }
        if (localNotes.length > 0) {
          await upsertRowsInChunks(
            client,
            'knowledge_notes',
            localNotes.map(knowledgeNoteToCloudRow)
          );
        }
      } else if (!isSchemaOrPolicyError(noteFetchErr)) {
        throw noteFetchErr;
      }
    } catch (err) {
      if (!isSchemaOrPolicyError(err)) throw err;
    }

    // 6. Repertoire Standards (optional table tolerant)
    const localRep = getStoredRepertoireStandards().map((s) => ({
      ...s,
      updatedAt: nowIso,
    }));
    try {
      const localRepIds = new Set(localRep.map((s) => s.id));
      const { data: remoteRepRows, error: repFetchErr } = await client
        .from('repertoire_standards')
        .select('id');
      if (!repFetchErr) {
        const repIdsToDelete = (remoteRepRows || [])
          .map((r: any) => String(r.id))
          .filter((id) => !localRepIds.has(id));
        if (repIdsToDelete.length > 0) {
          await deleteIdsInChunks(client, 'repertoire_standards', repIdsToDelete);
        }
        if (localRep.length > 0) {
          await upsertRowsInChunks(
            client,
            'repertoire_standards',
            localRep.map(repertoireToCloudRow),
            { onConflict: 'id' }
          );
        }
      } else if (!isSchemaOrPolicyError(repFetchErr)) {
        throw repFetchErr;
      }
    } catch (err) {
      if (!isSchemaOrPolicyError(err)) throw err;
    }

    // 7. Session Plan — stamped last with `lastOverrideAt = nowIso` so any device seeing
    //    either the broadcast OR the session_plan postgres_changes event aligns after all
    //    other tables are already populated on Supabase.
    setAppSetting(LAST_OVERRIDE_SETTING_KEY, nowIso);
    const basePlan = getSessionPlan() ?? activePlanSnapshot ?? null;
    if (basePlan) {
      const stampedPlan: SessionPlan = {
        ...basePlan,
        updatedAt: nowIso,
        lastOverrideAt: nowIso,
      };
      forceSetLocalSessionPlanFromCloud(stampedPlan);
      try {
        const { error: planErr } = await client
          .from('session_plan')
          .upsert(sessionPlanToCloudRow(stampedPlan));
        if (planErr && !isSchemaOrPolicyError(planErr)) throw planErr;
      } catch (err) {
        if (!isSchemaOrPolicyError(err)) throw err;
      }
    }

    setAppSetting('cloud_bootstrapped_v2', 'true');
    setAppSetting('cloud_logs_bootstrapped_v1', 'true');
    setAppSetting('cloud_notes_bootstrapped_v1', 'true');
    setAppSetting('cloud_repertoire_bootstrapped_v1', 'true');

    // Broadcast force_override to all active realtime peers
    if (currentChannel) {
      try {
        await currentChannel.send({
          type: 'broadcast',
          event: 'force_override',
          payload: { overriddenAt: nowIso },
        });
      } catch {
        // Non-blocking: postgres_changes on session_plan also triggers peer alignment
      }
    }

    setSyncStatus('connected');
    notifyRealtimeListeners();

    const knownRepCount = localRep.filter((s) => s.isKnown).length;
    return {
      success: true,
      summary: `${localExercises.length} exercises, ${knownRepCount} known standards, ${localNotes.length} notes, ${localLogs.length} logs pushed as truth.`,
    };
  } catch (err: any) {
    console.warn('[CloudSync] overrideRemoteWithLocalTruth error:', err);
    if (!isSchemaOrPolicyError(err)) {
      setSyncStatus('offline');
    }
    return {
      success: false,
      error: err?.message || 'Failed to override remote data. Check your connection.',
    };
  }
}

// ==============================================================================
// Realtime Subscription + Automatic Connectivity Recovery (Multiplexed)
// ==============================================================================

const realtimeListeners = new Set<() => void>();
let currentChannel: ReturnType<SupabaseClient['channel']> | null = null;
let currentBoundClient: SupabaseClient | null = null;
let realtimeAppStateSub: { remove: () => void } | null = null;
let realtimeOnlineHandler: (() => void) | null = null;
let realtimeOfflineHandler: (() => void) | null = null;

function notifyRealtimeListeners(): void {
  realtimeListeners.forEach((listener) => {
    try {
      listener();
    } catch (err) {
      console.warn('[CloudSync] Realtime listener error:', err);
    }
  });
}

function triggerForceAlignFromPeer(overriddenAt?: string): void {
  if (overriddenAt) {
    const remoteMs = Date.parse(overriddenAt);
    const localIso = getAppSetting(LAST_OVERRIDE_SETTING_KEY) || '';
    const localMs = localIso ? Date.parse(localIso) : 0;
    if (!Number.isNaN(remoteMs) && !Number.isNaN(localMs) && remoteMs <= localMs) {
      return; // Already aligned to this override (or we are the sender)
    }
    setAppSetting(LAST_OVERRIDE_SETTING_KEY, overriddenAt);
  }
  if (forceAlignInFlight) return;
  forceAlignInFlight = true;
  pullAllFromCloud({ forceReplaceLocal: true })
    .then((res) => {
      if (res.success) notifyRealtimeListeners();
    })
    .finally(() => {
      forceAlignInFlight = false;
    });
}

function cleanupRealtimeChannel(): void {
  if (currentBoundClient && currentChannel) {
    try {
      currentBoundClient.removeChannel(currentChannel);
    } catch {}
  }
  currentChannel = null;
  currentBoundClient = null;
}

function bindRealtimeChannel(): void {
  cleanupRealtimeChannel();
  const client = getSupabaseClient();
  if (!client) return;

  currentBoundClient = client;
  currentChannel = client
    .channel('shed_realtime_sync', {
      config: {
        broadcast: { self: false },
      },
    })
    .on('broadcast', { event: 'force_override' }, (payload) => {
      const overriddenAt = payload?.payload?.overriddenAt;
      triggerForceAlignFromPeer(typeof overriddenAt === 'string' ? overriddenAt : undefined);
    })
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'exercises' },
      (payload) => {
        try {
          if (payload.eventType === 'DELETE') {
            const oldId = payload.old?.id;
            if (oldId) {
              deleteLocalExerciseFromCloud(String(oldId));
              notifyRealtimeListeners();
            }
          } else if (payload.eventType === 'INSERT' || payload.eventType === 'UPDATE') {
            const row = payload.new;
            if (row && row.id) {
              const ex = cloudRowToExercise(row);
              upsertLocalExerciseFromCloud(ex);
              notifyRealtimeListeners();
            }
          }
        } catch (err) {
          console.warn('[CloudSync] realtime exercise event error:', err);
        }
      }
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'active_standard' },
      (payload) => {
        try {
          if (payload.eventType === 'INSERT' || payload.eventType === 'UPDATE') {
            const row = payload.new;
            if (row && row.title) {
              const std = cloudRowToStandard(row);
              upsertLocalStandardFromCloud(std);
              notifyRealtimeListeners();
            }
          }
        } catch (err) {
          console.warn('[CloudSync] realtime standard event error:', err);
        }
      }
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'practice_logs' },
      (payload) => {
        try {
          if (payload.eventType === 'DELETE') {
            const oldId = payload.old?.id;
            if (oldId) {
              deleteLocalPracticeLogFromCloud(String(oldId));
              notifyRealtimeListeners();
            }
          } else if (payload.eventType === 'INSERT' || payload.eventType === 'UPDATE') {
            const row = payload.new;
            if (row && row.id) {
              const log = cloudRowToPracticeLog(row);
              upsertLocalPracticeLogsFromCloud([log]);
              notifyRealtimeListeners();
            }
          }
        } catch (err) {
          console.warn('[CloudSync] realtime practice_log event error:', err);
        }
      }
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'user_sync_state' },
      (payload) => {
        try {
          if (payload.eventType === 'INSERT' || payload.eventType === 'UPDATE') {
            const row = payload.new;
            if (row) {
              const state = cloudRowToUserState(row);
              upsertLocalUserStateFromCloud(state);
              notifyRealtimeListeners();
            }
          }
        } catch (err) {
          console.warn('[CloudSync] realtime user_sync_state event error:', err);
        }
      }
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'session_plan' },
      (payload) => {
        try {
          if (payload.eventType === 'DELETE') {
            forceSetLocalSessionPlanFromCloud(null);
            notifyRealtimeListeners();
          } else if (payload.eventType === 'INSERT' || payload.eventType === 'UPDATE') {
            const plan = cloudRowToSessionPlan(payload.new);
            if (plan?.lastOverrideAt) {
              const localKnownIso = getAppSetting(LAST_OVERRIDE_SETTING_KEY) || '';
              if (
                !localKnownIso ||
                Date.parse(plan.lastOverrideAt) > Date.parse(localKnownIso)
              ) {
                triggerForceAlignFromPeer(plan.lastOverrideAt);
                return;
              }
            }
            // Only refresh when the row was newer than ours; our own echo is ignored.
            if (plan && upsertLocalSessionPlanFromCloud(plan)) {
              notifyRealtimeListeners();
            }
          }
        } catch (err) {
          console.warn('[CloudSync] realtime session_plan event error:', err);
        }
      }
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'knowledge_notes' },
      (payload) => {
        try {
          if (payload.eventType === 'INSERT' || payload.eventType === 'UPDATE') {
            const note = cloudRowToKnowledgeNote(payload.new);
            if (note && upsertSingleKnowledgeNoteFromCloud(note)) {
              notifyRealtimeListeners();
            }
          } else if (payload.eventType === 'DELETE') {
            if (payload.old?.id) {
              deleteLocalKnowledgeNoteFromCloud(String(payload.old.id));
              notifyRealtimeListeners();
            }
          }
        } catch (err) {
          console.warn('[CloudSync] realtime knowledge_notes event error:', err);
        }
      }
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'repertoire_standards' },
      (payload) => {
        try {
          if (payload.eventType === 'INSERT' || payload.eventType === 'UPDATE') {
            const std = cloudRowToRepertoire(payload.new);
            if (std && upsertSingleRepertoireFromCloud(std)) {
              notifyRealtimeListeners();
            }
          } else if (payload.eventType === 'DELETE') {
            if (payload.old?.id) {
              deleteLocalRepertoireFromCloud(String(payload.old.id));
              notifyRealtimeListeners();
            }
          }
        } catch (err) {
          console.warn('[CloudSync] realtime repertoire_standards event error:', err);
        }
      }
    )
    .subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        setSyncStatus('connected');
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        // Verify connectivity immediately; if unreachable, pullAllFromCloud flips status to 'offline'
        pullAllFromCloud().then((res) => {
          if (res.success) notifyRealtimeListeners();
        });
      }
    });
}

export function subscribeToRealtimeChanges(onDataUpdated: () => void): () => void {
  realtimeListeners.add(onDataUpdated);

  if (realtimeListeners.size === 1) {
    activeRealtimeReconnect = bindRealtimeChannel;
    bindRealtimeChannel();

    if (!realtimeAppStateSub) {
      realtimeAppStateSub = AppState.addEventListener('change', (nextAppState) => {
        if (nextAppState === 'active') {
          pullAllFromCloud().then((res) => {
            if (res.success) {
              bindRealtimeChannel();
              notifyRealtimeListeners();
            }
          });
        }
      });
    }

    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      if (!realtimeOnlineHandler) {
        realtimeOnlineHandler = () => {
          pullAllFromCloud().then((res) => {
            if (res.success) {
              bindRealtimeChannel();
              notifyRealtimeListeners();
            }
          });
        };
        window.addEventListener('online', realtimeOnlineHandler);
      }
      if (!realtimeOfflineHandler) {
        realtimeOfflineHandler = () => {
          setSyncStatus('offline');
        };
        window.addEventListener('offline', realtimeOfflineHandler);
      }
    }
  }

  return () => {
    realtimeListeners.delete(onDataUpdated);
  };
}

// Enforce strict read-only offline mode: DB is the only source of truth when online,
// and no mutations are allowed while offline.
registerMutationGuard(canMutateOnline, notifyOfflineWriteBlocked);

// Automatically wire repository mutations to direct Supabase R/W operations
registerCloudSyncHandlers({
  pushExercise: (ex) => {
    pushExerciseToCloud(ex);
  },
  deleteExercise: (id) => {
    pushDeleteExerciseToCloud(id);
  },
  pushStandard: (std) => {
    pushStandardToCloud(std);
  },
  pushPracticeLog: (log) => {
    pushPracticeLogToCloud(log);
  },
  pushUserState: (state) => {
    pushUserStateToCloud(state);
  },
  pushSessionPlan: (plan) => {
    pushSessionPlanToCloud(plan);
  },
});

registerKnowledgeCloudHandlers({
  pushNote: (note) => {
    pushKnowledgeNoteToCloud(note);
  },
  deleteNote: (id) => {
    pushDeleteKnowledgeNoteToCloud(id);
  },
});

registerRepertoireCloudHandlers({
  pushStandard: (std) => {
    void pushRepertoireStandardToCloud(std);
  },
  deleteStandard: (id) => {
    void pushDeleteRepertoireStandardFromCloud(id);
  },
});
