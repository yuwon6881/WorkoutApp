import { useContext, useMemo } from 'react';
import { Clock3 } from 'lucide-react';
import type { Bootstrap, Template } from '../types';
import { api } from '../lib/api';
import { templateToDraft } from '../lib/activeSlot';
import { GymAvailabilityContext } from '../lib/gymAvailability';
import { nextWorkoutPlan } from '../lib/nextWorkoutPlan';
import { dayPreviewLoads, type StartPreviewExercise } from '../lib/startPreviewLoads';
import { viewReadCache } from '../lib/viewReadCache';
import { useViewReadScope } from '../lib/viewReadScope';
import { Skeleton } from './ui/Skeleton';
import { useCachedViewRead } from './useCachedViewRead';
import './NextWorkoutPlan.css';

/// The next workout's length and opening exercises with today's planned sets, so the hero answers
/// "what am I doing today?" without opening the preview. The loads are the ones the preview shows and
/// Start pre-fills (`GET /api/templates/{id}/start-preview`), read for the active gym. Both reads reuse
/// the account-scoped read cache so cold starts and offline opens render immediately and refresh when connected.
export function NextWorkoutPlan({ data, templateId, unconfirmed = false }: {
  data: Bootstrap;
  templateId: string;
  unconfirmed?: boolean;
}) {
  const confirmed = !unconfirmed;
  const scope = useViewReadScope();
  const { gym } = useContext(GymAvailabilityContext);
  const loaded = data.templates?.find(template => template.id === templateId && template.exercises.length > 0);
  const templateKey = `template:${templateId}`;
  const previewKey = `start-preview:${templateId}:${gym?.active.id ?? ''}`;
  const templateRead = useCachedViewRead<Template>(
    templateKey,
    1,
    signal => api.getTemplate(templateId, signal),
    confirmed && !loaded
  );
  const previewRead = useCachedViewRead<StartPreviewExercise[]>(
    previewKey,
    1,
    signal => api.startPreview(templateId, signal),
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
  const templateUnavailable = confirmed && !template && !templateRead.loading;
  // A failed load read leaves the printed prescription, as the preview does; it never blocks the rows.
  const loadsSettled = previewValue !== undefined || Boolean(previewRead.error) || (confirmed && !previewRead.loading);
  const waiting = !templateUnavailable && (!template || (!loadsSettled && confirmed));

  const plan = useMemo(() => {
    if (!template || (!loadsSettled && confirmed)) return null;
    const loads = previewValue ? dayPreviewLoads(templateToDraft(template), previewValue, data.exercises, data.preferences.unit) : undefined;
    return nextWorkoutPlan(template, loads, data.preferences.restSeconds ?? 90, data.exercises);
  }, [template, loadsSettled, confirmed, previewValue, data.exercises, data.preferences.unit, data.preferences.restSeconds]);

  // Rows are reserved while the plan is read, so the hero does not grow under the reader.
  if (waiting) return (
    <div className="hero-plan" aria-hidden="true">
      <Skeleton className="hero-plan-skeleton-line" />
      {[0, 1, 2].map(row => <Skeleton key={row} className="hero-plan-skeleton-row" />)}
    </div>
  );
  if (!plan || plan.rows.length === 0) return null;
  return (
    <div className="hero-plan">
      {plan.minutes !== null && (
        <p className="hero-plan-estimate">
          <Clock3 size={14} aria-hidden="true" />About {plan.minutes} min at the planned rests
        </p>
      )}
      <ul className="hero-plan-list" aria-label="Exercises in this workout">
        {plan.rows.map(row => (
          <li key={row.key} className="hero-plan-row">
            <span className="hero-plan-name">{row.name}</span>
            {row.target && <span className="hero-plan-target"><span className="sr-only">Today </span>{row.target}</span>}
          </li>
        ))}
      </ul>
      {plan.more > 0 && <p className="hero-plan-more">+{plan.more} more</p>}
    </div>
  );
}
