'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { GameEditModal, CancelGameModal, StatCorrectionModal } from '@/components/games';
import type { EditableGame } from '@/components/games/game-edit-modal';
import type { Game } from '@/lib/actions/games';
import { Edit, XCircle, ClipboardEdit } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { startGameCompletion } from '@/components/games/game-completion';
import { getGameAdminActionAvailability } from '@/components/games/game-admin-actions';

interface GameDetailClientProps {
  game: Game;
  leagueId: string;
}

export function GameDetailClient({ game }: GameDetailClientProps) {
  const router = useRouter();
  const t = useTranslations('statCorrection');
  const schedule = useTranslations('schedule');
  const [checking, startTransition] = useTransition();
  const [editGame, setEditGame] = useState<EditableGame | null>(null);
  const [showCancelModal, setShowCancelModal] = useState(false);
  const [showStatCorrection, setShowStatCorrection] = useState(false);
  const [currentGame, setCurrentGame] = useState(game);

  const handleEditSuccess = (updatedGame: Game) => {
    setCurrentGame(updatedGame);
    setEditGame(null);
    router.refresh();
  };

  const handleCancelSuccess = (updatedGame: Game) => {
    setCurrentGame(updatedGame);
    setShowCancelModal(false);
    router.refresh();
  };

  const handleStatCorrectionSuccess = (result: { status: Game['status']; homeScore: number; awayScore: number }) => {
    setCurrentGame((current) => ({
      ...current,
      status: result.status,
      home_score: result.homeScore,
      away_score: result.awayScore,
    }));
    setShowStatCorrection(false);
    router.refresh();
  };

  const openStats = () => {
    if (currentGame.status === 'completed') {
      setShowStatCorrection(true);
      return;
    }
    startTransition(async () => {
      const result = await startGameCompletion(currentGame, schedule('completeGameConfirm'));
      if (result.action === 'goals') {
        setShowStatCorrection(true);
      } else if (result.action === 'error') {
        toast.error(result.error || schedule('completeGameFailed'));
      } else if (result.action === 'completed') {
        toast.success(schedule('completeGameSuccess'));
        setCurrentGame((current) => ({ ...current, status: 'completed' }));
        router.refresh();
      }
    });
  };

  const canModify = !['completed', 'cancelled'].includes(currentGame.status);
  const { canEditStats } = getGameAdminActionAvailability(currentGame.status);

  return (
    <>
      <div className="flex items-center gap-2">
        {canModify && (
          <>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setEditGame(currentGame)}
              className="gap-2 border-rink-500/30 text-rink-500 hover:bg-rink-500/10"
            >
              <Edit className="w-4 h-4" />
              Edit
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setShowCancelModal(true)}
              className="gap-2 border-red-500/30 text-red-500 hover:bg-red-500/10"
            >
              <XCircle className="w-4 h-4" />
              Cancel
            </Button>
          </>
        )}
        {canEditStats && (
          <Button
            variant="outline"
            size="sm"
            onClick={openStats}
            disabled={checking}
            className="gap-2 border-orange-500/30 text-orange-400 hover:bg-orange-500/10"
          >
            <ClipboardEdit className="w-4 h-4" />
            {t(currentGame.status === 'in_progress' ? 'enterGoals' : 'editStats')}
          </Button>
        )}
      </div>

      {/* Edit Modal */}
      {editGame && (
        <GameEditModal
          game={editGame}
          open
          onOpenChange={(open) => !open && setEditGame(null)}
          onSuccess={handleEditSuccess}
        />
      )}

      {/* Cancel Modal */}
      <CancelGameModal
        game={currentGame}
        open={showCancelModal}
        onOpenChange={setShowCancelModal}
        onSuccess={handleCancelSuccess}
      />

      {/* Stat Correction Modal */}
      {canEditStats && (
        <StatCorrectionModal
          game={currentGame}
          open={showStatCorrection}
          onOpenChange={setShowStatCorrection}
          onEditScore={(freshGame) => {
            setShowStatCorrection(false);
            setEditGame(freshGame);
          }}
          onSuccess={handleStatCorrectionSuccess}
        />
      )}
    </>
  );
}
