import { useContext, useMemo, useState } from 'react';
import type { Bootstrap, Template } from '../types';
import { api } from '../lib/api';
import { templateToDraft } from '../lib/activeSlot';
import { GymAvailabilityContext } from '../lib/gymAvailability';
import { lineThumbMuscle } from '../lib/muscleThumbTarget';
import { nextWorkoutPlan } from '../lib/nextWorkoutPlan';
import { dayPreviewLoads, startPreviewKey, type StartPreviewExercise } from '../lib/startPreviewLoads';
import { useWindowTier } from '../lib/breakpoints';
import { viewReadCache } from '../lib/viewReadCache';
import { useServerOffline, useViewReadScope } from '../lib/viewReadScope';
import { MuscleThumb } from './MuscleThumb';
import { Skeleton } from './ui/Skeleton';
import { useCachedViewRead } from './useCachedViewRead';
import './NextWorkoutPlan.css';

const SHOWN = 5;
/** On a phone three leave Start on screen under them, and two on a short one; the page's placeholder
    (skeletons.css) draws the same. */
const SHOWN_COMPACT = 3;
const SHOWN_SHORT = 2;
const shortPhone = () => typeof window !== 'undefined' && Boolean(window.matchMedia?.('(max-height: 700px)').matches);

/// "87.5 kg" with the number set large and its unit small; a load in words ("75%") stays whole.
function PlanLoad({ load }: { load: string }) {
  const [, figure, unit] = /^([+\d.,–-]+)\s+(\S.*)$/.exec(load) ?? [];
  return <span className="hero-plan-load" aria-hidden="true">{figure ? <>{figure}<small>{unit}</small></> : load}</span>;
}

/// The next workout's length and opening exercises with today's planned sets, so the hero answers
/// "what am I doing today?" without opening the preview. The loads are the ones the preview shows and
/// Start pre-fills (`GET /api/templates/{id}/start-preview`), read for the active gym. Both reads reuse
/// the account-scoped read cache so cold starts and offline opens render immediately and refresh when connected.
export function NextWorkoutPlan({ data, templateId, expected = SHOWN, unconfirmed = false }: {
  data: Bootstrap;
  templateId: string;
  /** How many exercises the day is known to have, so the loading rows take the space the real ones will. */
  expected?: number;
  unconfirmed?: boolean;
}) {
  const confirmed = !unconfirmed;
  const [short] = useState(shortPhone);
  const shown = useWindowTier() !== 'compact' ? SHOWN : short ? SHOWN_SHORT : SHOWN_COMPACT;
  const offline = useServerOffline();
  const scope = useViewReadScope();
  const { gym } = useContext(GymAvailabilityContext);
  const loaded = data.templates?.find(template => template.id === templateId && template.exercises.length > 0);
  const templateKey = `template:${templateId}`;
  // Its own key: this quicker answer leaves Nutrition out, so the preview may show it but must still ask.
  const previewKey = `${startPreviewKey(templateId, gym?.active.id)}:glance`;
  const templateRead = useCachedViewRead<Template>(
    templateKey,
    1,
    signal => api.getTemplate(templateId, signal),
    confirmed && !loaded
  );
  const previewRead = useCachedViewRead<StartPreviewExercise[]>(
    previewKey,
    1,
    signal => api.startPreview(templateId, signal, true),
    confirmed
  );
  const cachedTemplate = unconfirmed && scope
    ? (viewReadCache.get<Template>(`${scope}:${templateKey}`, 1) ?? viewReadCache.getStale<Template>(`${scope}:${templateKey}`))
    : undefined;
  const cachedPreview = unconfirmed && scope
    ? (viewReadCache.get<StartPreviewExercise[]>(`${scope}:${previewKey}`, 1) ?? viewReadCache.getStale<StartPreviewExercise[]>(`${scope}:${previewKey}`))
    : undefined;
  const template = loaded ?? templateRead.value ?? cachedTemplate;
  const previewValue = previewRead.value ?? cachedPreview;
  const templateUnavailable = (confirmed || offline) && !template && !templateRead.loading;
  // A failed load read leaves the printed prescription, as the preview does; it never blocks the rows.
  const loadsSettled = previewValue !== undefined || Boolean(previewRead.error) || (confirmed && !previewRead.loading);
  const waiting = !templateUnavailable && (!template || (!loadsSettled && confirmed));

  const plan = useMemo(() => {
    if (!template || (!loadsSettled && confirmed)) return null;
    const loads = previewValue ? dayPreviewLoads(templateToDraft(template), previewValue, data.exercises, data.preferences.unit) : undefined;
    return nextWorkoutPlan(template, loads, data.preferences.restSeconds ?? 90, data.exercises, shown);
  }, [shown, template, loadsSettled, confirmed, previewValue, data.exercises, data.preferences.unit, data.preferences.restSeconds]);

  // Rows are reserved while the plan is read, so the hero does not grow under the reader. They follow
  // the page placeholder's own rows, so they stay put while the text around them fades in (motion.css).
  if (waiting) return (
    <div className="hero-plan is-placeholder" aria-hidden="true">
      <Skeleton className="hero-plan-skeleton-line" />
      <div className="hero-plan-list">
        {Array.from({ length: Math.min(shown, Math.max(1, expected)) }, (_, row) => (
          <div key={row} className="hero-plan-row"><Skeleton className="hero-plan-skeleton-thumb" /><Skeleton className="hero-plan-skeleton-row" /></div>
        ))}
      </div>
    </div>
  );
  if (!plan || plan.rows.length === 0) return null;
  return (
    <div className="hero-plan">
      {plan.minutes !== null && <p className="hero-plan-estimate">About {plan.minutes} min at the planned rests</p>}
      <ul className="hero-plan-list" aria-label="Exercises in this workout">
        {plan.rows.map(row => {
          const muscle = lineThumbMuscle(row.name, data.exercises.find(item => item.id === row.exerciseId));
          return (
            <li key={row.key} className="hero-plan-row">
              <MuscleThumb muscle={muscle ?? ''} shade={1} aspect={1} className="hero-plan-thumb" />
              <span className="hero-plan-text">
                <span className="hero-plan-name">{row.name}</span>
                {row.sets && <span className="hero-plan-sets" aria-hidden="true">{row.sets}</span>}
              </span>
              {row.load && <PlanLoad load={row.load} />}
              {row.target && <span className="sr-only">Today {row.target}</span>}
            </li>
          );
        })}
      </ul>
      {plan.more > 0 && <p className="hero-plan-more">+{plan.more} more</p>}
    </div>
  );
}
