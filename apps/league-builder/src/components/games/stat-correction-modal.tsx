'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { Game } from '@/lib/actions/games';
import type { EditableGame } from './game-edit-modal';
import type { AddGameEventInput, GameEventForCorrection, GoalieAppearanceForCorrection, RosterPlayer, StatCorrectionBatchOperation } from '@/lib/actions/stat-corrections';
import { SPARE_PLAYER_OPTION_ID, normalizeGoalParticipantIds } from '@/lib/games/stat-entry-players';
import {
  addGameEvent,
  deleteGameEvent,
  finalizeAdminGameStats,
  correctGameEventsBatch,
  getGameEventsForCorrection,
} from '@/lib/actions/stat-corrections';
import { getPendingOperationsForGame, removePendingOperation, togglePendingDelete } from './stat-correction-queue';
import {
  Loader2,
  Trash2,
  Plus,
  RefreshCw,
  AlertTriangle,
  ClipboardEdit,
  Undo2,
} from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';

interface StatCorrectionModalProps {
  game: Game;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess?: (result: { status: 'completed'; homeScore: number; awayScore: number }) => void;
  onEditScore?: (game: EditableGame) => void;
}

type EventTypeFilter = 'all' | 'goal' | 'penalty' | 'save';
const MAX_PENDING_CORRECTIONS = 100;
const DEFAULT_PENALTY_MINUTES: Record<string, string> = { minor: '2', major: '5', misconduct: '10' };

export function StatCorrectionModal({
  game,
  open,
  onOpenChange,
  onSuccess,
  onEditScore,
}: StatCorrectionModalProps) {
  const t = useTranslations('statCorrection');
  const loadGeneration = useRef(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [goalCaptureComplete, setGoalCaptureComplete] = useState(false);
  const [storedScore, setStoredScore] = useState<{ home: number | null; away: number | null } | null>(null);
  const [events, setEvents] = useState<GameEventForCorrection[]>([]);
  const [rosters, setRosters] = useState<RosterPlayer[]>([]);
  const [goalieCaptureStatus, setGoalieCaptureStatus] = useState<string | null>(null);
  const [goalieAppearances, setGoalieAppearances] = useState<GoalieAppearanceForCorrection[]>([]);
  const [homeTeamId, setHomeTeamId] = useState('');
  const [awayTeamId, setAwayTeamId] = useState('');
  const [filterType, setFilterType] = useState<EventTypeFilter>('all');
  const [showDeleted, setShowDeleted] = useState(false);
  const [pendingOperations, setPendingOperations] = useState<StatCorrectionBatchOperation[]>([]);
  const [pendingGameId, setPendingGameId] = useState(game.id);
  const [pendingRequestId, setPendingRequestId] = useState<string | null>(null);
  const [batchUnknown, setBatchUnknown] = useState(false);
  const [showAddEvent, setShowAddEvent] = useState(false);
  const [saving, setSaving] = useState(false);

  // Add event form state
  const [newEventType, setNewEventType] = useState<'goal' | 'penalty' | 'save'>('goal');
  const [newTeamType, setNewTeamType] = useState<'home' | 'away'>('home');
  const [newPlayerId, setNewPlayerId] = useState('');
  const [newPeriod, setNewPeriod] = useState('1');
  const [newAssist1, setNewAssist1] = useState('');
  const [newAssist2, setNewAssist2] = useState('');
  const [newGoalieInNetId, setNewGoalieInNetId] = useState('');
  const [newPenaltyType, setNewPenaltyType] = useState('minor');
  const [newPenaltyMinutes, setNewPenaltyMinutes] = useState('2');
  const [newIsPowerPlay, setNewIsPowerPlay] = useState(false);
  const [newIsShortHanded, setNewIsShortHanded] = useState(false);
  const [newIsEmptyNet, setNewIsEmptyNet] = useState(false);

  const loadEvents = useCallback(async () => {
    const generation = ++loadGeneration.current;
    setLoading(true);
    setLoadError(null);
    setStoredScore(null);
    setGoalCaptureComplete(false);
    try {
      const result = await getGameEventsForCorrection(game.id);
      if (generation !== loadGeneration.current) return;
      if (!result.success || result.data.status !== game.status) {
        setLoadError(result.success ? 'Game status changed. Refresh the page.' : result.error);
        return;
      }
      setEvents(result.data.events);
      setRosters(result.data.rosters);
      setGoalieCaptureStatus(result.data.goalieCaptureStatus);
      setGoalieAppearances(result.data.goalieAppearances);
      setNewGoalieInNetId('');
      setHomeTeamId(result.data.homeTeamId);
      setAwayTeamId(result.data.awayTeamId);
      setStoredScore({ home: result.data.homeScore, away: result.data.awayScore });
    } catch {
      if (generation === loadGeneration.current) setLoadError('Failed to load game events');
    } finally {
      if (generation === loadGeneration.current) setLoading(false);
    }
  }, [game.id, game.status]);

  useEffect(() => {
    if (open) void loadEvents();
    return () => { loadGeneration.current += 1; };
  }, [open, loadEvents]);

  const pendingOperationsForGame = getPendingOperationsForGame(pendingGameId, game.id, pendingOperations);
  const replacePendingOperations = (operations: StatCorrectionBatchOperation[]) => {
    if (batchUnknown || saving) return;
    setPendingOperations(operations);
    setPendingGameId(game.id);
    setPendingRequestId(operations.length > 0 ? globalThis.crypto.randomUUID() : null);
  };
  const pendingDeleteIds = new Set(
    pendingOperationsForGame.flatMap((operation) => operation.operation === 'delete' ? [operation.eventId] : []),
  );
  const hasChanges = pendingOperationsForGame.length > 0;
  const activeEvents = events.filter((e) => !e.deleted_at);
  const goalLedger = activeEvents.reduce<{ home: number; away: number }>(
    (score, event) => {
      if (event.event_type === 'goal' && event.team_type === 'home' && event.team_id === homeTeamId) score.home += 1;
      if (event.event_type === 'goal' && event.team_type === 'away' && event.team_id === awayTeamId) score.away += 1;
      return score;
    },
    { home: 0, away: 0 },
  );
  const goalLedgerMatchesScore = storedScore !== null
    && goalLedger.home === storedScore.home
    && goalLedger.away === storedScore.away;
  const isInProgress = game.status === 'in_progress';
  const missingScore = storedScore?.home == null || storedScore?.away == null;
  const canConfirm = goalLedgerMatchesScore && !loading && !loadError && !saving && !showAddEvent;
  const filteredEvents = (showDeleted ? events : activeEvents).filter(
    (e) => (!isInProgress || e.event_type === 'goal' || e.event_type === 'penalty')
      && (filterType === 'all' || e.event_type === filterType)
  );

  const teamIdForType = newTeamType === 'home' ? homeTeamId : awayTeamId;
  const teamRoster = rosters.filter((r) => r.team_id === teamIdForType);
  const defendingTeamType = newTeamType === 'home' ? 'away' : 'home';
  const defendingTeamId = defendingTeamType === 'home' ? homeTeamId : awayTeamId;
  const availableGoalieAppearances = goalieAppearances.filter((appearance) => (
    appearance.teamType === defendingTeamType && appearance.teamId === defendingTeamId
  ));
  const selectedGoalieAppearance = availableGoalieAppearances.find(
    (appearance) => appearance.playerId === newGoalieInNetId,
  );
  const goalieAttributionRequired = game.status === 'completed'
    && goalieCaptureStatus === 'complete'
    && newEventType === 'goal'
    && !newIsEmptyNet;
  const shouldShowGoalieSelector = newEventType === 'goal'
    && !newIsEmptyNet
    && (goalieAttributionRequired || goalieAppearances.length > 0);

  const formatPlayerOptionLabel = (player: Pick<RosterPlayer, 'jersey_number' | 'full_name'>) => (
    player.jersey_number > 0 ? `#${player.jersey_number} ${player.full_name}` : player.full_name
  );

  const attendanceGroupLabels: Record<RosterPlayer['attendance_status'], string> = {
    checked_in: t('attendanceCheckedIn'),
    tentative: t('attendanceTentative'),
    no_response: t('attendanceNoResponse'),
    spare: t('attendanceAcceptedSpares'),
    out: t('attendanceOut'),
  };

  const renderPlayerGroup = (
    attendanceStatus: RosterPlayer['attendance_status'],
    excludedPlayerIds: Set<string>,
  ) => {
    const players = teamRoster.filter((player) => (
      player.attendance_status === attendanceStatus && !excludedPlayerIds.has(player.id)
    ));

    if (players.length === 0) return null;

    return (
      <SelectGroup>
        <SelectLabel className="text-xs text-neutral-500">
          {attendanceGroupLabels[attendanceStatus]}
        </SelectLabel>
        {players.map((player) => (
          <SelectItem key={player.id} value={player.id}>
            {formatPlayerOptionLabel(player)}
          </SelectItem>
        ))}
      </SelectGroup>
    );
  };

  const renderPlayerOptions = ({
    excludedPlayerIds = [],
    includeGenericSpare = false,
  }: {
    excludedPlayerIds?: string[];
    includeGenericSpare?: boolean;
  } = {}) => {
    const excluded = new Set(excludedPlayerIds);

    return (
      <>
        {renderPlayerGroup('checked_in', excluded)}
        {renderPlayerGroup('tentative', excluded)}
        {renderPlayerGroup('no_response', excluded)}
        {renderPlayerGroup('spare', excluded)}
        {includeGenericSpare && (
          <SelectItem value={SPARE_PLAYER_OPTION_ID}>
            {t('spare')}
          </SelectItem>
        )}
        {renderPlayerGroup('out', excluded)}
      </>
    );
  };

  const saveLiveEvent = async (change: { eventId: string; eventType: string } | { event: AddGameEventInput }) => {
    setSaving(true);
    setGoalCaptureComplete(false);
    try {
      const deleting = 'eventId' in change;
      const penalty = (deleting ? change.eventType : change.event.eventType) === 'penalty';
      const result = deleting
        ? await deleteGameEvent(change.eventId, 'Admin stat correction')
        : await addGameEvent(change.event);
      if (result.success) {
        toast.success(t(penalty
          ? deleting ? 'penaltyDeleted' : 'penaltySaved'
          : deleting ? 'goalDeleted' : 'goalSaved'));
      } else {
        toast.error(result.error);
      }
    } catch {
      toast.error(t('saveUnknown'));
    } finally {
      // A single write may have committed before its response was lost.
      setShowAddEvent(false);
      resetAddForm();
      await loadEvents();
      setSaving(false);
    }
  };

  const handleDeleteEvent = ({ id: eventId, event_type: eventType }: GameEventForCorrection) => {
    if (isInProgress) {
      void saveLiveEvent({ eventId, eventType });
    } else {
      replacePendingOperations(togglePendingDelete(pendingOperationsForGame, eventId));
    }
  };

  const handleAddEvent = () => {
    if (!newPlayerId) {
      toast.error(t('selectPlayer'));
      return;
    }

    const penaltyMinutes = Number(newPenaltyMinutes);
    if (newEventType === 'penalty' && (
      !Number.isInteger(penaltyMinutes) || penaltyMinutes < 1 || penaltyMinutes > 25
    )) {
      toast.error(t('invalidPenaltyMinutes'));
      return;
    }

    if (goalieAttributionRequired && !selectedGoalieAppearance) {
      toast.error(t('selectGoalie'));
      return;
    }

    if (pendingOperationsForGame.length >= MAX_PENDING_CORRECTIONS) {
      toast.error(t('correctionLimitReached'));
      return;
    }

    const normalizedParticipants = newEventType === 'goal'
      ? normalizeGoalParticipantIds({
          scorerId: newPlayerId,
          assist1Id: newAssist1,
          assist2Id: newAssist2,
        })
      : { playerId: newPlayerId, assist1PlayerId: undefined, assist2PlayerId: undefined };

    if (newEventType !== 'goal' && newPlayerId === SPARE_PLAYER_OPTION_ID) {
      toast.error(t('selectPlayer'));
      return;
    }

    const event: Omit<AddGameEventInput, 'gameId'> = {
      eventType: newEventType,
      period: parseInt(newPeriod),
      teamId: teamIdForType,
      teamType: newTeamType,
      playerId: normalizedParticipants.playerId,
      assist1PlayerId: normalizedParticipants.assist1PlayerId,
      assist2PlayerId: normalizedParticipants.assist2PlayerId,
      goalieInNetId: newEventType === 'goal' && !newIsEmptyNet
        ? selectedGoalieAppearance?.playerId
        : undefined,
      penaltyType: newEventType === 'penalty' ? newPenaltyType : undefined,
      penaltyMinutes: newEventType === 'penalty' ? penaltyMinutes : undefined,
      isPowerPlay: newEventType === 'goal' ? newIsPowerPlay : undefined,
      isShortHanded: newEventType === 'goal' ? newIsShortHanded : undefined,
      isEmptyNet: newEventType === 'goal' ? newIsEmptyNet : undefined,
    };
    if (isInProgress) {
      void saveLiveEvent({ event: { ...event, gameId: game.id } });
      return;
    }
    replacePendingOperations([...pendingOperationsForGame, { operation: 'add', event }]);
    toast.success(t('eventAdded'));
    setShowAddEvent(false);
    resetAddForm();
  };

  const handleFinish = async () => {
    if (loading || (loadError && !batchUnknown) || saving || showAddEvent) return;
    if (isInProgress && (!canConfirm || !goalCaptureComplete)) return;
    if (!isInProgress && (game.status !== 'completed' || !hasChanges || !pendingRequestId)) return;
    setSaving(true);
    try {
      const result = isInProgress
        ? await finalizeAdminGameStats(game.id, goalCaptureComplete)
        : await correctGameEventsBatch(game.id, pendingRequestId!, pendingOperationsForGame, 'Admin stat correction');
      if (!isInProgress && (result?.success === false
        ? result.code === 'unknown' || !result.error
        : result?.success !== true || !Number.isSafeInteger(result.data?.homeScore)
          || !Number.isSafeInteger(result.data?.awayScore) || result.data.homeScore < 0 || result.data.awayScore < 0)) {
        setBatchUnknown(true);
        return;
      }
      if (!result.success) {
        // Only a rejection after the RPC's receipt lookup rules out an earlier commit.
        // A failed preflight must leave an uncertain request frozen for exact retry.
        if (!isInProgress && result.code === 'playoff_winner') setBatchUnknown(false);
        toast.error(result.code === 'playoff_winner' ? t('playoffWinner') : result.error);
        return;
      }
      setBatchUnknown(false);
      setPendingOperations([]);
      setPendingRequestId(null);
      toast.success(t(isInProgress ? 'gameCompleted' : 'recalculated', {
        home: result.data.homeScore,
        away: result.data.awayScore,
      }));
      onSuccess?.({ status: 'completed', ...result.data });
      onOpenChange(false);
    } catch {
      if (isInProgress) toast.error(t('saveUnknown'));
      else setBatchUnknown(true);
    } finally {
      setSaving(false);
    }
  };

  const resetAddForm = () => {
    setNewPlayerId('');
    setNewAssist1('');
    setNewAssist2('');
    setNewGoalieInNetId('');
    setNewPenaltyType('minor');
    setNewPenaltyMinutes('2');
    setNewIsPowerPlay(false);
    setNewIsShortHanded(false);
    setNewIsEmptyNet(false);
  };

  const formatEventPlayerLabel = (playerName: string, playerNumber: number | null) => (
    playerNumber != null && playerNumber > 0 ? `#${playerNumber} ${playerName}` : playerName
  );

  const deleteLabel = (event: GameEventForCorrection) => isInProgress
    ? t(event.event_type === 'penalty' ? 'deletePenalty' : 'deleteGoal')
    : t(pendingDeleteIds.has(event.id) ? 'undoCorrection' : 'stageDelete');

  const formatEventLabel = (event: GameEventForCorrection) => {
    const parts: string[] = [];
    if (event.event_type === 'goal') {
      parts.push(`P${event.period}`);
      parts.push(formatEventPlayerLabel(event.player_name, event.player_number));
      if (event.assist1_name) parts.push(`(A: ${event.assist1_name}`);
      if (event.assist2_name) parts.push(`, ${event.assist2_name})`);
      else if (event.assist1_name) parts.push(')');
      if (event.is_power_play) parts.push('[PP]');
      if (event.is_short_handed) parts.push('[SH]');
      if (event.is_empty_net) parts.push('[EN]');
    } else if (event.event_type === 'penalty') {
      parts.push(`P${event.period}`);
      parts.push(formatEventPlayerLabel(event.player_name, event.player_number));
      parts.push(`- ${event.penalty_minutes}min ${event.penalty_type || ''}`);
    } else if (event.event_type === 'save') {
      parts.push(`P${event.period}`);
      parts.push(formatEventPlayerLabel(event.player_name, event.player_number));
    }
    return parts.join(' ');
  };

  const eventTypeColor = (type: string) => {
    switch (type) {
      case 'goal':
        return 'text-green-400';
      case 'penalty':
        return 'text-red-400';
      case 'save':
        return 'text-blue-400';
      default:
        return 'text-neutral-400';
    }
  };

  const teamTypeLabel = (teamType: 'home' | 'away') => {
    if (teamType === 'home') return game.home_team?.short_name || game.home_team?.name || 'Home';
    return game.away_team?.short_name || game.away_team?.name || 'Away';
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!saving) onOpenChange(next); }}>
      <DialogContent className="bg-neutral-800 border-white/10 max-w-2xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-white">
            <ClipboardEdit className="w-5 h-5 text-rink-500" />
            {t(isInProgress ? 'enterGoals' : 'title')}
          </DialogTitle>
          <DialogDescription className="text-neutral-400">
            {t(isInProgress ? 'goalEntryDescription' : 'description')}
          </DialogDescription>
        </DialogHeader>

        {/* Teams Display */}
        <div className="flex items-center justify-between p-3 rounded-xl bg-neutral-900/50 border border-white/[0.06]">
          <div className="flex items-center gap-2">
            <div
              className="w-6 h-6 rounded-md"
              style={{ backgroundColor: game.home_team?.primary_color || '#22D3EE' }}
            />
            <span className="font-medium text-white text-sm">
              {game.home_team?.name}
            </span>
          </div>
          <span className="text-neutral-500 font-medium text-sm">vs</span>
          <div className="flex items-center gap-2">
            <span className="font-medium text-white text-sm">
              {game.away_team?.name}
            </span>
            <div
              className="w-6 h-6 rounded-md"
              style={{ backgroundColor: game.away_team?.primary_color || '#3B82F6' }}
            />
          </div>
        </div>

        {loading ? (
          <div className="flex items-center justify-center py-12">
            <Loader2 className="w-6 h-6 animate-spin text-rink-500" />
          </div>
        ) : loadError ? (
          <p role="alert" className="text-sm text-amber-300">{loadError}</p>
        ) : (
          <div className="space-y-4">
            {/* Filters & Actions Bar */}
            <div className="flex flex-wrap items-center gap-2">
              <Select
                value={filterType}
                onValueChange={(v) => setFilterType(v as EventTypeFilter)}
              >
                <SelectTrigger className="w-[130px] bg-neutral-900 border-white/10 text-white text-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="bg-neutral-800 border-white/10">
                  <SelectItem value="all">{t('filterAll')}</SelectItem>
                  <SelectItem value="goal">{t('filterGoals')}</SelectItem>
                  <SelectItem value="penalty">{t('filterPenalties')}</SelectItem>
                  {!isInProgress && <SelectItem value="save">{t('filterSaves')}</SelectItem>}
                </SelectContent>
              </Select>

              <label className="flex items-center gap-2 text-sm text-neutral-400 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showDeleted}
                  onChange={(e) => setShowDeleted(e.target.checked)}
                  className="rounded border-white/20 bg-neutral-900"
                />
                {t('showDeleted')}
              </label>

              <div className="flex-1" />

              <Button
                variant="outline"
                size="sm"
                disabled={saving || batchUnknown}
                onClick={() => {
                  setShowAddEvent(!showAddEvent);
                  setGoalCaptureComplete(false);
                }}
                className="gap-1.5 border-green-500/30 text-green-400 hover:bg-green-500/10 text-sm"
              >
                <Plus className="w-3.5 h-3.5" />
                {t('addEvent')}
              </Button>
            </div>

            {/* Add Event Form */}
            {showAddEvent && (
              <div className="p-4 rounded-xl bg-neutral-900/80 border border-white/[0.08] space-y-3">
                <h4 className="text-sm font-medium text-white">{t('addNewEvent')}</h4>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label className="text-xs text-neutral-400">{t('eventType')}</Label>
                    <Select value={newEventType} onValueChange={(v) => {
                      const nextEventType = v as 'goal' | 'penalty' | 'save';
                      setNewEventType(nextEventType);
                      if (nextEventType !== 'goal') {
                        if (newPlayerId === SPARE_PLAYER_OPTION_ID) {
                          setNewPlayerId('');
                        }
                        setNewAssist1('');
                        setNewAssist2('');
                        setNewGoalieInNetId('');
                      }
                    }}>
                      <SelectTrigger className="bg-neutral-800 border-white/10 text-white text-sm">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent className="bg-neutral-800 border-white/10">
                        <SelectItem value="goal">{t('goal')}</SelectItem>
                        <SelectItem value="penalty">{t('penalty')}</SelectItem>
                        {!isInProgress && <SelectItem value="save">{t('save')}</SelectItem>}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1.5">
                    <Label className="text-xs text-neutral-400">{t('team')}</Label>
                    <Select value={newTeamType} onValueChange={(v) => {
                      setNewTeamType(v as 'home' | 'away');
                      setNewPlayerId('');
                      setNewAssist1('');
                      setNewAssist2('');
                      setNewGoalieInNetId('');
                    }}>
                      <SelectTrigger className="bg-neutral-800 border-white/10 text-white text-sm">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent className="bg-neutral-800 border-white/10">
                        <SelectItem value="home">{teamTypeLabel('home')}</SelectItem>
                        <SelectItem value="away">{teamTypeLabel('away')}</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label className="text-xs text-neutral-400">{t('player')}</Label>
                    <Select value={newPlayerId} onValueChange={setNewPlayerId}>
                      <SelectTrigger className="bg-neutral-800 border-white/10 text-white text-sm">
                        <SelectValue placeholder={t('selectPlayer')} />
                      </SelectTrigger>
                      <SelectContent className="bg-neutral-800 border-white/10 max-h-48">
                        {renderPlayerOptions({ includeGenericSpare: newEventType === 'goal' })}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1.5">
                    <Label className="text-xs text-neutral-400">{t('period')}</Label>
                    <Select value={newPeriod} onValueChange={setNewPeriod}>
                      <SelectTrigger className="bg-neutral-800 border-white/10 text-white text-sm">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent className="bg-neutral-800 border-white/10">
                        <SelectItem value="1">1</SelectItem>
                        <SelectItem value="2">2</SelectItem>
                        <SelectItem value="3">3</SelectItem>
                        <SelectItem value="4">OT</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                {/* Goal-specific fields */}
                {newEventType === 'goal' && (
                  <>
                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-1.5">
                        <Label className="text-xs text-neutral-400">{t('assist1')}</Label>
                        <Select value={newAssist1} onValueChange={setNewAssist1}>
                          <SelectTrigger className="bg-neutral-800 border-white/10 text-white text-sm">
                            <SelectValue placeholder={t('none')} />
                          </SelectTrigger>
                          <SelectContent className="bg-neutral-800 border-white/10 max-h-48">
                            <SelectItem value="none">{t('none')}</SelectItem>
                            {renderPlayerOptions({
                              excludedPlayerIds: [newPlayerId],
                              includeGenericSpare: true,
                            })}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-xs text-neutral-400">{t('assist2')}</Label>
                        <Select value={newAssist2} onValueChange={setNewAssist2}>
                          <SelectTrigger className="bg-neutral-800 border-white/10 text-white text-sm">
                            <SelectValue placeholder={t('none')} />
                          </SelectTrigger>
                          <SelectContent className="bg-neutral-800 border-white/10 max-h-48">
                            <SelectItem value="none">{t('none')}</SelectItem>
                            {renderPlayerOptions({
                              excludedPlayerIds: [newPlayerId, newAssist1],
                              includeGenericSpare: true,
                            })}
                          </SelectContent>
                        </Select>
                      </div>
                    </div>
                    {shouldShowGoalieSelector && (
                      <div className="space-y-1.5">
                        <Label className="text-xs text-neutral-400">{t('goalieInNet')}</Label>
                        <Select value={newGoalieInNetId} onValueChange={setNewGoalieInNetId}>
                          <SelectTrigger className="bg-neutral-800 border-white/10 text-white text-sm">
                            <SelectValue placeholder={t('selectGoalie')} />
                          </SelectTrigger>
                          <SelectContent className="bg-neutral-800 border-white/10 max-h-48">
                            {availableGoalieAppearances.map((appearance) => (
                              <SelectItem key={appearance.playerId} value={appearance.playerId}>
                                {appearance.fullName}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    )}
                    <div className="flex flex-wrap gap-4">
                      <label className="flex items-center gap-2 text-sm text-neutral-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={newIsPowerPlay}
                          onChange={(e) => {
                            setNewIsPowerPlay(e.target.checked);
                            if (e.target.checked) setNewIsShortHanded(false);
                          }}
                          className="rounded border-white/20 bg-neutral-900"
                        />
                        {t('powerPlay')}
                      </label>
                      <label className="flex items-center gap-2 text-sm text-neutral-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={newIsShortHanded}
                          onChange={(e) => {
                            setNewIsShortHanded(e.target.checked);
                            if (e.target.checked) setNewIsPowerPlay(false);
                          }}
                          className="rounded border-white/20 bg-neutral-900"
                        />
                        {t('shortHanded')}
                      </label>
                      <label className="flex items-center gap-2 text-sm text-neutral-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={newIsEmptyNet}
                          onChange={(e) => setNewIsEmptyNet(e.target.checked)}
                          className="rounded border-white/20 bg-neutral-900"
                        />
                        {t('emptyNet')}
                      </label>
                    </div>
                  </>
                )}

                {/* Penalty-specific fields */}
                {newEventType === 'penalty' && (
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <Label className="text-xs text-neutral-400">{t('penaltyType')}</Label>
                      <Select value={newPenaltyType} onValueChange={(type) => {
                        setNewPenaltyType(type);
                        setNewPenaltyMinutes(DEFAULT_PENALTY_MINUTES[type] ?? '');
                      }}>
                        <SelectTrigger className="bg-neutral-800 border-white/10 text-white text-sm">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent className="bg-neutral-800 border-white/10">
                          <SelectItem value="minor">{t('minor')}</SelectItem>
                          <SelectItem value="major">{t('major')}</SelectItem>
                          <SelectItem value="misconduct">{t('misconduct')}</SelectItem>
                          <SelectItem value="game_misconduct">{t('gameMisconduct')}</SelectItem>
                          <SelectItem value="match">{t('match')}</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs text-neutral-400">{t('minutes')}</Label>
                      <Input
                        type="number"
                        min="1"
                        step="1"
                        max="25"
                        value={newPenaltyMinutes}
                        onChange={(e) => setNewPenaltyMinutes(e.target.value)}
                        className="bg-neutral-800 border-white/10 text-white text-sm"
                      />
                    </div>
                  </div>
                )}

                <div className="flex justify-end gap-2 pt-1">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setShowAddEvent(false);
                      resetAddForm();
                    }}
                    className="border-neutral-600 text-neutral-300 hover:bg-neutral-700 text-sm"
                  >
                    {t('cancel')}
                  </Button>
                  <Button
                    size="sm"
                    onClick={handleAddEvent}
                    disabled={saving || pendingOperationsForGame.length >= MAX_PENDING_CORRECTIONS || !newPlayerId || (goalieAttributionRequired && !selectedGoalieAppearance)}
                    className="bg-green-600 hover:bg-green-700 text-white text-sm"
                  >
                    {t('addEvent')}
                  </Button>
                </div>
              </div>
            )}

            {pendingOperationsForGame.length > 0 && (
              <div className="p-3 rounded-lg bg-rink-500/10 border border-rink-500/20 space-y-2">
                <h4 className="text-sm font-medium text-white">
                  {t('pendingCorrections', { count: pendingOperationsForGame.length })}
                </h4>
                <ul className="space-y-1 text-sm text-neutral-300">
                  {pendingOperationsForGame.map((operation, index) => {
                    const description = operation.operation === 'delete'
                      ? t('pendingDelete', {
                          event: events.find((event) => event.id === operation.eventId)
                            ? formatEventLabel(events.find((event) => event.id === operation.eventId)!)
                            : operation.eventId,
                        })
                      : t('pendingAdd', {
                          eventType: t(operation.event.eventType),
                          playerName: operation.event.playerId
                            ? rosters.find((player) => player.id === operation.event.playerId)?.full_name || t('unknownPlayer')
                            : t('spare'),
                          team: teamTypeLabel(operation.event.teamType),
                        });

                    return (
                      <li key={`pending-${index}`} className="flex items-center justify-between gap-2">
                        <span>{description}</span>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => replacePendingOperations(removePendingOperation(
                            pendingOperationsForGame,
                            index,
                          ))}
                          disabled={saving || batchUnknown}
                          title={t('undoCorrection')}
                          aria-label={t('undoCorrection')}
                          className="text-neutral-400 hover:text-white h-8 w-8 p-0 shrink-0"
                        >
                          <Undo2 className="w-3.5 h-3.5" />
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}

            {/* Events List */}
            <div className="space-y-1.5 max-h-[350px] overflow-y-auto pr-1">
              {filteredEvents.length === 0 ? (
                <p className="text-neutral-500 text-center py-6 text-sm">{t('noEvents')}</p>
              ) : (
                filteredEvents.map((event) => (
                  <div
                    key={event.id}
                    className={`flex items-center gap-3 p-2.5 rounded-lg border transition-colors ${
                      event.deleted_at || pendingDeleteIds.has(event.id)
                        ? 'bg-red-500/5 border-red-500/10 opacity-60'
                        : 'bg-neutral-900/50 border-white/[0.06] hover:border-white/10'
                    }`}
                  >
                    {/* Event type indicator */}
                    <span
                      className={`text-xs font-bold uppercase w-14 text-center ${eventTypeColor(
                        event.event_type
                      )}`}
                    >
                      {event.event_type === 'penalty' ? t('penalty') : event.event_type}
                    </span>

                    {/* Team indicator */}
                    <div
                      className="w-2 h-8 rounded-full shrink-0"
                      style={{
                        backgroundColor:
                          event.team_type === 'home'
                            ? game.home_team?.primary_color || '#22D3EE'
                            : game.away_team?.primary_color || '#3B82F6',
                      }}
                    />

                    {/* Event details */}
                    <div className="flex-1 min-w-0">
                      <p className={`text-sm font-medium truncate ${event.deleted_at || pendingDeleteIds.has(event.id) ? 'line-through text-neutral-500' : 'text-white'}`}>
                        {formatEventLabel(event)}
                      </p>
                      <p className="text-xs text-neutral-500">
                        {teamTypeLabel(event.team_type)}
                        {event.deleted_at && ` - ${t('deleted')}`}
                        {!event.deleted_at && pendingDeleteIds.has(event.id) && ` - ${t('pendingDeletion')}`}
                      </p>
                    </div>

                    {/* Stage or undo the event deletion */}
                    {!event.deleted_at && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => handleDeleteEvent(event)}
                        disabled={saving || batchUnknown || (pendingOperationsForGame.length >= MAX_PENDING_CORRECTIONS && !pendingDeleteIds.has(event.id))}
                        title={deleteLabel(event)}
                        aria-label={deleteLabel(event)}
                        className="text-red-400 hover:text-red-300 hover:bg-red-500/10 h-8 w-8 p-0 shrink-0"
                      >
                        {pendingDeleteIds.has(event.id) ? (
                          <Undo2 className="w-3.5 h-3.5" />
                        ) : (
                          <Trash2 className="w-3.5 h-3.5" />
                        )}
                      </Button>
                    )}
                  </div>
                ))
              )}
            </div>

            {isInProgress && (
              <div className="space-y-3 rounded-lg border border-rink-500/20 bg-rink-500/5 p-3">
                <h4 className="text-sm font-semibold text-white">{t('goalCaptureTitle')}</h4>
                <div className="grid grid-cols-2 gap-2 text-sm">
                  <p className="text-neutral-300">
                    {t('storedScore', {
                      home: storedScore?.home ?? '—',
                      away: storedScore?.away ?? '—',
                    })}
                  </p>
                  <p className="text-neutral-300">
                    {t('goalLedgerScore', { home: goalLedger.home, away: goalLedger.away })}
                  </p>
                </div>
                {!goalLedgerMatchesScore && (
                  <p role="alert" className="text-sm text-amber-300">
                    {t(missingScore ? 'missingScore' : 'goalLedgerMismatch')}
                  </p>
                )}
                {!goalLedgerMatchesScore && storedScore && onEditScore && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={saving}
                    onClick={() => onEditScore({ ...game, home_score: storedScore.home, away_score: storedScore.away })}
                  >
                    {t('editScore')}
                  </Button>
                )}
                <label className="flex items-start gap-2 text-sm text-neutral-200">
                  <input
                    id="goal-capture-complete"
                    type="checkbox"
                    disabled={!canConfirm}
                    checked={goalCaptureComplete}
                    onChange={(event) => setGoalCaptureComplete(event.target.checked)}
                    className="mt-1 rounded border-white/20 bg-neutral-900"
                  />
                  <span>{t('confirmGoalCapture')}</span>
                </label>
              </div>
            )}

            {/* Pending batch */}
            {hasChanges && !batchUnknown && (
              <div className="flex items-start gap-2 p-3 rounded-lg bg-orange-500/10 border border-orange-500/20">
                <AlertTriangle className="w-4 h-4 text-orange-500 mt-0.5 shrink-0" />
                <p className="text-sm text-orange-300">{t('recalcWarning')}</p>
              </div>
            )}
          </div>
        )}

        {batchUnknown && (
          <p role="alert" className="text-sm text-amber-300">{t('batchUnknown')}</p>
        )}
        <DialogFooter className="gap-2 pt-2">
          <Button
            variant="outline"
            disabled={saving}
            onClick={() => onOpenChange(false)}
            className="border-neutral-600 text-neutral-300 hover:bg-neutral-700"
          >
            {t('close')}
          </Button>
          <Button
            onClick={handleFinish}
            disabled={saving || loading || (!!loadError && !batchUnknown) || showAddEvent || (isInProgress
              ? !canConfirm || !goalCaptureComplete
              : !hasChanges)}
            className="bg-gradient-to-r from-rink-500 to-arena-500 text-black hover:shadow-lg hover:shadow-rink-500/20 gap-2"
          >
            {saving ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <RefreshCw className="w-4 h-4" />
            )}
            {t(isInProgress ? 'completeGameFromGoals' : batchUnknown ? 'retryBatch' : 'applyCorrections')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
