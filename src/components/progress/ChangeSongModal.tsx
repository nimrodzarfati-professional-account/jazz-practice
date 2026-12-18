import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, Pressable, ScrollView, StyleSheet } from 'react-native';
import * as Haptics from 'expo-haptics';
import { useTheme } from '../../theme/ThemeContext';
import { useSession } from '../../session/SessionContext';
import { PitchKey } from '../../types/models';
import { RepertoireStandard } from '../../types/pokedex';
import { assertOnlineForMutation, rotateActiveStandard } from '../../db/repository';
import {
  getPokedexStandards,
  normalizeStandardTitle,
  toggleStandardCaught,
} from '../../db/pokedexRepository';
import { subscribeToRealtimeChanges } from '../../services/CloudSyncService';
import { StampModal } from '../StampModal';
import { StampInput } from '../StampInput';
import { SegmentedStamp } from '../SegmentedStamp';
import { KeyStampGrid } from '../KeyStampGrid';
import { StampButton } from '../StampButton';
import { StampBadge } from '../StampBadge';

const FALLBACK_SONGS: { title: string; defaultKey: PitchKey }[] = [
  { title: 'Autumn Leaves', defaultKey: 'Bb' },
  { title: 'All the Things You Are', defaultKey: 'Ab' },
  { title: 'There Will Never Be Another You', defaultKey: 'Eb' },
  { title: 'Stella by Starlight', defaultKey: 'Bb' },
  { title: 'Blue Bossa', defaultKey: 'C' },
  { title: 'Take the "A" Train', defaultKey: 'C' },
];

type CycleId = '7' | '10' | '14';

interface ChangeSongModalProps {
  visible: boolean;
  onClose: () => void;
}

export const ChangeSongModal: React.FC<ChangeSongModalProps> = ({ visible, onClose }) => {
  const { colors, typography } = useTheme();
  const { song, reloadFromDb } = useSession();
  const [title, setTitle] = useState('');
  const [songKey, setSongKey] = useState<PitchKey>(song.defaultKey);
  const [cycle, setCycle] = useState<CycleId>('14');
  const [repertoire, setRepertoire] = useState<RepertoireStandard[]>([]);

  useEffect(() => {
    if (!visible) return;
    setTitle('');
    setSongKey(song.defaultKey);
    setCycle(
      String(song.rotationCycleDays) === '7' || String(song.rotationCycleDays) === '10'
        ? (String(song.rotationCycleDays) as CycleId)
        : '14'
    );
    setRepertoire(getPokedexStandards());

    return subscribeToRealtimeChanges(() => {
      setRepertoire(getPokedexStandards());
    });
  }, [visible, song]);

  const knownStandards = useMemo(
    () => repertoire.filter((s) => s.isKnown),
    [repertoire]
  );

  // Live search matches from Standards Repertoire (Known tunes ranked first, then Catalog)
  const searchMatches = useMemo(() => {
    const q = title.trim().toLowerCase();
    const sorted = [...repertoire].sort((a, b) => {
      if (a.isKnown !== b.isKnown) return a.isKnown ? -1 : 1;
      return a.title.localeCompare(b.title);
    });
    if (!q) {
      return sorted.slice(0, 6);
    }
    return sorted
      .filter(
        (s) =>
          s.title.toLowerCase().includes(q) ||
          s.composer.toLowerCase().includes(q) ||
          s.style.toLowerCase().includes(q)
      )
      .slice(0, 8);
  }, [repertoire, title]);

  const quickPicks = useMemo(() => {
    if (knownStandards.length > 0) {
      return knownStandards.slice(0, 6).map((s) => ({
        title: s.title,
        defaultKey: s.defaultKey,
      }));
    }
    return FALLBACK_SONGS;
  }, [knownStandards]);

  const handlePickStandard = (pickedTitle: string, pickedKey: PitchKey) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setTitle(pickedTitle);
    setSongKey(pickedKey);
  };

  const handleRollKnown = () => {
    if (knownStandards.length === 0) return;
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    const currentNorm = normalizeStandardTitle(title || song.title);
    const pool =
      knownStandards.length > 1
        ? knownStandards.filter((s) => normalizeStandardTitle(s.title) !== currentNorm)
        : knownStandards;
    const pick = pool[Math.floor(Math.random() * pool.length)] ?? knownStandards[0];
    setTitle(pick.title);
    setSongKey(pick.defaultKey);
  };

  const handleSave = () => {
    const clean = title.trim();
    if (!clean) return;
    if (!assertOnlineForMutation()) return;
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);

    const matched = repertoire.find(
      (s) => normalizeStandardTitle(s.title) === normalizeStandardTitle(clean)
    );
    const canonicalTitle = matched ? matched.title : clean;
    rotateActiveStandard(canonicalTitle, songKey, Number(cycle) as 7 | 10 | 14);
    if (matched && !matched.isKnown) {
      toggleStandardCaught(matched.id, true);
    }
    reloadFromDb();
    onClose();
  };

  const presetId = quickPicks.find((p) => p.title === title)?.title ?? null;

  return (
    <StampModal
      visible={visible}
      title="CHANGE SONG"
      subtitle="Search your Standards Repertoire or enter any song for your maintenance exercises."
      onClose={onClose}
      actions={
        <>
          <StampButton label="CANCEL" variant="tertiary" onPress={onClose} />
          <StampButton label="SAVE SONG" variant="primary" disabled={!title.trim()} onPress={handleSave} />
        </>
      }
    >
      <View style={styles.searchHeaderRow}>
        <View style={styles.searchInputCol}>
          <StampInput
            label="SONG TITLE / SEARCH STANDARDS"
            value={title}
            onChangeText={setTitle}
            placeholder="Search repertoire or type any title..."
          />
        </View>
        {knownStandards.length > 0 && (
          <View style={styles.rollBtnCol}>
            <StampButton
              label="ROLL KNOWN"
              variant="secondary"
              size="sm"
              accessibilityLabel="Roll a random known standard from your repertoire"
              onPress={handleRollKnown}
            />
          </View>
        )}
      </View>

      {searchMatches.length > 0 && (
        <View>
          <Text style={[typography.stamp, styles.label, { color: colors.inkBlack }]}>
            {title.trim() ? 'STANDARDS MATCHES' : 'FROM STANDARDS CATALOG'}
          </Text>
          <ScrollView
            style={[
              styles.matchesBox,
              { borderColor: colors.inkBlack, backgroundColor: colors.recessedSurface },
            ]}
            nestedScrollEnabled
          >
            {searchMatches.map((std) => {
              const selected =
                normalizeStandardTitle(std.title) === normalizeStandardTitle(title);
              return (
                <Pressable
                  key={std.id}
                  accessibilityRole="button"
                  accessibilityLabel={`Select ${std.title} in ${std.defaultKey}`}
                  accessibilityState={{ selected }}
                  onPress={() => handlePickStandard(std.title, std.defaultKey)}
                  style={[
                    styles.matchRow,
                    {
                      borderBottomColor: colors.cardSurface,
                      backgroundColor: selected ? colors.primary : 'transparent',
                    },
                  ]}
                >
                  <View style={styles.matchInfo}>
                    <Text
                      style={[
                        typography.heading,
                        styles.matchTitle,
                        { color: selected ? colors.onAccent : colors.inkBlack },
                      ]}
                      numberOfLines={1}
                    >
                      {std.title}
                    </Text>
                    <Text
                      style={[
                        typography.mono,
                        styles.matchSub,
                        { color: selected ? colors.onAccent : colors.inkMuted },
                      ]}
                      numberOfLines={1}
                    >
                      {std.style}
                      {std.composer ? ` • ${std.composer}` : ''}
                    </Text>
                  </View>
                  <View style={styles.matchBadges}>
                    {std.isKnown && (
                      <StampBadge label="KNOWN" tone="olive" filled />
                    )}
                    <StampBadge
                      label={`KEY ${std.defaultKey}`}
                      tone={selected ? 'brass' : 'neutral'}
                      filled={selected}
                    />
                  </View>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      )}

      <View>
        <Text style={[typography.stamp, styles.label, { color: colors.inkBlack }]}>
          {knownStandards.length > 0 ? 'MY REPERTOIRE QUICK PICKS' : 'QUICK PICKS'}
        </Text>
        <SegmentedStamp<string>
          accessibilityLabel="Quick pick"
          options={quickPicks.map((p) => ({
            id: p.title,
            label: `${p.title} (${p.defaultKey})`,
          }))}
          value={presetId}
          onChange={(id) => {
            const preset = quickPicks.find((p) => p.title === id)!;
            handlePickStandard(preset.title, preset.defaultKey);
          }}
        />
      </View>

      <KeyStampGrid
        isKeyBased
        mode="single"
        masteredKeys={[songKey]}
        onToggleKey={setSongKey}
      />

      <View>
        <Text style={[typography.stamp, styles.label, { color: colors.inkBlack }]}>KEEP THIS SONG FOR</Text>
        <SegmentedStamp<CycleId>
          accessibilityLabel="Keep this song for"
          options={[
            { id: '7', label: '7 DAYS' },
            { id: '10', label: '10 DAYS' },
            { id: '14', label: '14 DAYS' },
          ]}
          value={cycle}
          onChange={setCycle}
          fill
        />
      </View>
    </StampModal>
  );
};

const styles = StyleSheet.create({
  label: {
    marginBottom: 4,
  },
  searchHeaderRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
  },
  searchInputCol: {
    flex: 1,
  },
  rollBtnCol: {
    paddingBottom: 2,
  },
  matchesBox: {
    maxHeight: 164,
    borderWidth: 1.5,
  },
  matchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    minHeight: 42,
    borderBottomWidth: 1,
  },
  matchInfo: {
    flex: 1,
  },
  matchTitle: {
    fontSize: 14,
  },
  matchSub: {
    fontSize: 10,
  },
  matchBadges: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
});
