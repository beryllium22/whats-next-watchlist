import { Check, Sparkles, Star, Trophy } from 'lucide-react';
import { ACHIEVEMENTS, getAchievementMetrics } from '../core/model';
import type { LibraryState } from '../core/types';

interface MilestonesViewProps {
  state: LibraryState;
  metrics: ReturnType<typeof getAchievementMetrics>;
}
export function MilestonesView({ state, metrics }: MilestonesViewProps) {
  return (
    <>
      <div className="page-title">
        <div>
          <span className="eyebrow">A LITTLE JOY ALONG THE WAY</span>
          <h1>Milestones</h1>
          <p>No streaks to keep. No rush to finish. Just a little celebration of what you love.</p>
        </div>
        <div className="milestone-count">
          <Trophy size={24} />
          <strong>
            {Object.keys(state.achievements).length}
            <span> / {ACHIEVEMENTS.length}</span>
          </strong>
          <small>milestones unlocked</small>
        </div>
      </div>
      <div className="achievement-grid">
        {ACHIEVEMENTS.map((badge, index) => {
          const unlocked = state.achievements[badge.id];
          const value = Math.min(badge.target, metrics[badge.metric]);
          return (
            <article key={badge.id} className={`achievement-card ${unlocked ? 'unlocked' : ''}`}>
              <span className={`achievement-emblem emblem-${index % 4}`}>
                {index % 3 === 0 ? (
                  <Sparkles size={30} />
                ) : index % 3 === 1 ? (
                  <Trophy size={30} />
                ) : (
                  <Star size={30} />
                )}
              </span>
              {unlocked && (
                <span className="unlocked-check">
                  <Check size={15} />
                </span>
              )}
              <h3>{badge.title}</h3>
              <p>{badge.description}</p>
              <div className="progress-track">
                <i style={{ width: `${unlocked ? 100 : (value / badge.target) * 100}%` }} />
              </div>
              <small>
                {unlocked
                  ? `Unlocked ${new Date(unlocked).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`
                  : `${value} / ${badge.target} ${badge.metric}`}
              </small>
            </article>
          );
        })}
      </div>
    </>
  );
}
