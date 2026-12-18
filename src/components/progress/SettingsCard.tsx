import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import * as Haptics from 'expo-haptics';
import { useTheme } from '../../theme/ThemeContext';
import { useSession } from '../../session/SessionContext';
import {
  isCloudConfigured,
  overrideRemoteWithLocalTruth,
  pullAllFromCloud,
  subscribeToSyncStatus,
  SyncConnectionStatus,
} from '../../services/CloudSyncService';
import { getPracticeLogs } from '../../db/repository';
import { getKnowledgeNotes } from '../../db/knowledgeRepository';
import { getPokedexStats } from '../../db/pokedexRepository';
import { CreamBlock } from '../CreamBlock';
import { SectionHeader } from '../SectionHeader';
import { StampToggle } from '../StampToggle';
import { StampButton } from '../StampButton';
import { StampBadge } from '../StampBadge';
import { StampModal } from '../StampModal';
import { Callout } from '../Callout';
import { CloudModal } from './CloudModal';

function syncLabel(status: SyncConnectionStatus): string {
  if (status === 'connected') return 'SYNC • CLOUD';
  if (status === 'syncing' && isCloudConfigured()) return 'SYNC • CONNECTING';
  return 'SYNC • DEVICE ONLY';
}

export const SettingsCard: React.FC = () => {
  const { colors, typography, mode, toggleTheme } = useTheme();
  const { exercises, plan, reloadFromDb } = useSession();
  const [status, setStatus] = useState<SyncConnectionStatus>('syncing');
  const [cloudOpen, setCloudOpen] = useState(false);
  const [confirmOverrideOpen, setConfirmOverrideOpen] = useState(false);
  const [isWorking, setIsWorking] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: 'week' | 'warn'; title: string; body: string } | null>(null);

  useEffect(() => subscribeToSyncStatus(setStatus), []);

  const configured = isCloudConfigured();

  const localCounts = confirmOverrideOpen
    ? {
        exercises: exercises.length,
        standards: getPokedexStats().knownCount,
        notes: getKnowledgeNotes().length,
        logs: getPracticeLogs().length,
      }
    : null;

  const handlePullNow = async () => {
    if (isWorking) return;
    setIsWorking(true);
    setFeedback(null);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    const res = await pullAllFromCloud();
    setIsWorking(false);
    if (res.success) {
      reloadFromDb();
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setFeedback({
        tone: 'week',
        title: 'SYNCED WITH CLOUD',
        body: 'Pulled latest changes from cloud.',
      });
    } else {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      setFeedback({
        tone: 'warn',
        title: 'SYNC FAILED',
        body: res.error || 'Could not reach Supabase.',
      });
    }
  };

  const handleConfirmOverride = async () => {
    if (isWorking) return;
    setConfirmOverrideOpen(false);
    setIsWorking(true);
    setFeedback(null);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);

    const res = await overrideRemoteWithLocalTruth(plan);
    setIsWorking(false);

    if (res.success) {
      reloadFromDb();
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setFeedback({
        tone: 'week',
        title: '✓ REMOTE ALIGNED TO THIS DEVICE',
        body: res.summary || 'All other connected devices have been aligned to this source of truth.',
      });
    } else {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      setFeedback({
        tone: 'warn',
        title: 'OVERRIDE FAILED',
        body: res.error || 'Could not override remote database.',
      });
    }
  };

  return (
    <CreamBlock>
      <SectionHeader title="SETTINGS" />
      <StampToggle
        label="WARM PAPER"
        checked={mode === 'warm'}
        onChange={toggleTheme}
        hint="Dark brown cards instead of cream"
      />
      <View style={styles.syncRow}>
        <StampBadge
          label={syncLabel(status)}
          tone={status === 'connected' ? 'olive' : 'neutral'}
          filled={status === 'connected'}
        />
        <View style={styles.spacer} />
        <StampButton label="CONNECT…" variant="tertiary" size="sm" onPress={() => setCloudOpen(true)} />
      </View>

      {configured && (
        <View style={styles.syncActions}>
          <StampButton
            label={isWorking ? 'SYNCING…' : 'PULL LATEST'}
            variant="tertiary"
            size="sm"
            disabled={isWorking}
            onPress={handlePullNow}
          />
          <StampButton
            label={isWorking ? 'ALIGNING…' : 'OVERRIDE REMOTE'}
            variant="alert"
            size="sm"
            disabled={isWorking || status !== 'connected'}
            accessibilityLabel="Override remote cloud data with this device as source of truth"
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              setConfirmOverrideOpen(true);
            }}
          />
        </View>
      )}

      {feedback && (
        <View style={styles.feedbackWrap}>
          <Callout
            tone={feedback.tone}
            title={feedback.title}
            body={feedback.body}
            actions={
              <StampButton
                label="DISMISS"
                variant="tertiary"
                size="sm"
                onPress={() => setFeedback(null)}
              />
            }
          />
        </View>
      )}

      <Text style={[typography.mono, styles.note, { color: colors.inkMuted }]}>
        {configured
          ? 'Supabase DB is the source of truth. While offline, the app is read-only and re-syncs from the DB automatically once back online.'
          : 'Connect your Supabase project above to enable editing and cross-device sync.'}
      </Text>

      <CloudModal visible={cloudOpen} onClose={() => setCloudOpen(false)} />

      <StampModal
        visible={confirmOverrideOpen}
        title="OVERRIDE REMOTE?"
        subtitle="Make this device the single source of truth for all connected devices and users."
        onClose={() => setConfirmOverrideOpen(false)}
        actions={
          <>
            <StampButton
              label="CANCEL"
              variant="tertiary"
              size="sm"
              onPress={() => setConfirmOverrideOpen(false)}
            />
            <StampButton
              label="OVERRIDE REMOTE"
              variant="secondary"
              size="sm"
              onPress={handleConfirmOverride}
            />
          </>
        }
      >
        <Callout
          tone="warn"
          title="REPLACES ALL CLOUD DATA"
          body={
            localCounts
              ? `Cloud tables will be overwritten with this device's exact data (${localCounts.exercises} exercises • ${localCounts.standards} known standards • ${localCounts.notes} codex notes • ${localCounts.logs} practice logs). Items not on this device will be removed across all synced devices.`
              : 'Cloud tables will be overwritten with this device’s exact data.'
          }
        />
      </StampModal>
    </CreamBlock>
  );
};

const styles = StyleSheet.create({
  syncRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 10,
  },
  syncActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 10,
  },
  feedbackWrap: {
    marginTop: 10,
  },
  spacer: {
    flex: 1,
  },
  note: {
    marginTop: 8,
  },
});
