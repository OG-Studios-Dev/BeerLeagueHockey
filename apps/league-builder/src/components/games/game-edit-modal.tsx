'use client';

import { useState } from 'react';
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
import type { Game } from '@/lib/actions/games';
import { updateGame, rescheduleGame } from '@/lib/actions/games';
import { MAX_SCORE_VALUE } from '@/lib/games/constants';
import { format } from 'date-fns';
import { Calendar, MapPin, Edit, AlertTriangle, Loader2 } from 'lucide-react';
import { toast } from 'sonner';

// The database can return a blank or partially recorded score.
export type EditableGame = Omit<Game, 'home_score' | 'away_score'> & {
  home_score: number | null;
  away_score: number | null;
};

interface GameEditModalProps {
  game: EditableGame;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess?: (game: Game) => void;
}

function parseScoreInput(value: string): number | undefined {
  const normalized = value.trim();
  if (!/^\d+$/.test(normalized)) return undefined;

  const score = Number(normalized);
  return Number.isSafeInteger(score) && score <= MAX_SCORE_VALUE
    ? score
    : undefined;
}

export function GameEditModal({
  game,
  open,
  onOpenChange,
  onSuccess,
}: GameEditModalProps) {
  const [loading, setLoading] = useState(false);
  const [scheduledAt, setScheduledAt] = useState(
    format(new Date(game.scheduled_at), "yyyy-MM-dd'T'HH:mm")
  );
  const [location, setLocation] = useState(game.location || '');
  const [homeScore, setHomeScore] = useState(game.home_score?.toString() ?? '');
  const [awayScore, setAwayScore] = useState(game.away_score?.toString() ?? '');
  const [homeScoreTouched, setHomeScoreTouched] = useState(false);
  const [awayScoreTouched, setAwayScoreTouched] = useState(false);

  const isScheduledDateChanged =
    format(new Date(game.scheduled_at), "yyyy-MM-dd'T'HH:mm") !== scheduledAt;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);

    try {
      const scoreFieldsAreBlank = homeScore.trim() === '' && awayScore.trim() === '';
      const persistedScoresAreUnset = game.home_score == null && game.away_score == null;
      const scoreEntryAttempted =
        homeScoreTouched || awayScoreTouched || !scoreFieldsAreBlank;
      let scoreUpdates: { home_score: number; away_score: number } | undefined;

      if (!persistedScoresAreUnset || scoreEntryAttempted) {
        const parsedHomeScore = parseScoreInput(homeScore);
        const parsedAwayScore = parseScoreInput(awayScore);
        if (parsedHomeScore === undefined || parsedAwayScore === undefined) {
          toast.error(`Enter both scores as whole numbers between 0 and ${MAX_SCORE_VALUE}`);
          return;
        }
        if (parsedHomeScore !== game.home_score || parsedAwayScore !== game.away_score) {
          scoreUpdates = { home_score: parsedHomeScore, away_score: parsedAwayScore };
        }
      }

      // If date changed, use reschedule action
      if (isScheduledDateChanged) {
        const result = await rescheduleGame(
          game.id,
          new Date(scheduledAt).toISOString(),
          location || undefined
        );

        if (!result.success) {
          toast.error(result.error);
          return;
        }

        let updatedGame = result.data;
        if (scoreUpdates) {
          const scoreResult = await updateGame(game.id, scoreUpdates);

          if (!scoreResult.success) {
            toast.error('Game rescheduled but score update failed');
            onSuccess?.(result.data);
            onOpenChange(false);
            return;
          }
          updatedGame = scoreResult.data;
        }

        toast.success('Game rescheduled successfully');
        onSuccess?.(updatedGame);
      } else {
        // Regular update
        const result = await updateGame(game.id, {
          location: location || undefined,
          ...(scoreUpdates ?? {}),
        });

        if (!result.success) {
          toast.error(result.error);
          return;
        }

        toast.success('Game updated successfully');
        onSuccess?.(result.data);
      }

      onOpenChange(false);
    } catch (error) {
      console.error('Error updating game:', error);
      toast.error('Failed to update game');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="bg-neutral-800 border-white/10 max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-white">
            <Edit className="w-5 h-5 text-rink-500" />
            Edit Game
          </DialogTitle>
          <DialogDescription className="text-neutral-400">
            Update game details, schedule, or scores.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-5 mt-4">
          {/* Teams Display */}
          <div className="flex items-center justify-between p-4 rounded-xl bg-neutral-900/50 border border-white/[0.06]">
            <div className="flex items-center gap-2">
              <div
                className="w-8 h-8 rounded-lg"
                style={{ backgroundColor: game.home_team?.primary_color || '#22D3EE' }}
              />
              <span className="font-medium text-white text-sm">
                {game.home_team?.name}
              </span>
            </div>
            <span className="text-neutral-500 font-medium">vs</span>
            <div className="flex items-center gap-2">
              <span className="font-medium text-white text-sm">
                {game.away_team?.name}
              </span>
              <div
                className="w-8 h-8 rounded-lg"
                style={{ backgroundColor: game.away_team?.primary_color || '#3B82F6' }}
              />
            </div>
          </div>

          {/* Schedule */}
          <div className="space-y-2">
            <Label htmlFor="scheduledAt" className="flex items-center gap-2 text-neutral-300">
              <Calendar className="w-4 h-4 text-rink-500" />
              Date & Time
            </Label>
            <Input
              id="scheduledAt"
              type="datetime-local"
              value={scheduledAt}
              onChange={(e) => setScheduledAt(e.target.value)}
              className="bg-neutral-900 border-white/10 text-white focus:ring-rink-500 focus:border-rink-500"
            />
            {isScheduledDateChanged && (
              <div className="flex items-center gap-2 p-2 rounded-lg bg-orange-500/10 border border-orange-500/20">
                <AlertTriangle className="w-4 h-4 text-orange-500" />
                <p className="text-xs text-orange-400">
                  Changing the date will mark this game as rescheduled
                </p>
              </div>
            )}
          </div>

          {/* Location */}
          <div className="space-y-2">
            <Label htmlFor="location" className="flex items-center gap-2 text-neutral-300">
              <MapPin className="w-4 h-4 text-rink-500" />
              Location
            </Label>
            <Input
              id="location"
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="Arena name or address"
              className="bg-neutral-900 border-white/10 text-white focus:ring-rink-500 focus:border-rink-500"
            />
          </div>

          {/* Scores */}
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="homeScore" className="text-neutral-300">
                {game.home_team?.short_name || 'Home'} Score
              </Label>
              <Input
                id="homeScore"
                type="number"
                min="0"
                value={homeScore}
                onChange={(e) => {
                  setHomeScore(e.target.value);
                  setHomeScoreTouched(true);
                }}
                className="bg-neutral-900 border-white/10 text-white text-center text-xl font-bold focus:ring-rink-500 focus:border-rink-500"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="awayScore" className="text-neutral-300">
                {game.away_team?.short_name || 'Away'} Score
              </Label>
              <Input
                id="awayScore"
                type="number"
                min="0"
                value={awayScore}
                onChange={(e) => {
                  setAwayScore(e.target.value);
                  setAwayScoreTouched(true);
                }}
                className="bg-neutral-900 border-white/10 text-white text-center text-xl font-bold focus:ring-rink-500 focus:border-rink-500"
              />
            </div>
          </div>

          <DialogFooter className="gap-2 pt-4">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={loading}
              className="border-neutral-600 text-neutral-300 hover:bg-neutral-700"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={loading}
              className="bg-gradient-to-r from-rink-500 to-arena-500 text-black hover:shadow-lg hover:shadow-rink-500/20"
            >
              {loading && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
              {isScheduledDateChanged ? 'Reschedule & Save' : 'Save Changes'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
