import { describe, expect, it } from 'vitest';
import type { Bootstrap, Program, ProgramSummary, Template } from '../types';
import { acknowledgeProgram } from './programAcknowledgement';

const day = (id: string, position: number, rest = false) => ({ id, name: `Day ${id}`, focus: '', block: '', phase: '', week: 1, phaseWeek: 1,
  position, isRestDay: rest, exercises: [{}, {}] }) as unknown as Template;
const workouts = [day('a', 0), day('b', 1, true), day('c', 2)];
const saved = (over: Partial<Program> = {}): Program => ({
  id: 'p', name: 'Block', weeks: 1, active: true, revision: 5, sourceImportId: null, completedTemplateIds: ['a'], nextTemplateId: 'c', lifecycleStatus: 'active',
  progress: { runId: 'r', currentWeek: 1, currentAttempt: 1, passedDays: 1, totalDays: 3, days: [
    { templateId: 'a', status: 'completed', isRestDay: false, position: 0 }, { templateId: 'b', status: 'pending', isRestDay: true, position: 1 },
    { templateId: 'c', status: 'pending', isRestDay: false, position: 2 }] },
  workouts, ...over
}) as Program;
const other = { id: 'q', name: 'Other', active: false, revision: 1, days: [] } as unknown as ProgramSummary;
const data = (over: Partial<Bootstrap> = {}) => ({
  programs: [{ id: 'p', name: 'Old name', active: true, revision: 4, days: [], sourceImportId: null }, other],
  activeProgram: { id: 'p', name: 'Old name', active: true, revision: 4, days: [], completedTemplateIds: [], nextTemplateId: 'a' },
  nextWorkout: { id: 'a', name: 'Day a', focus: '', week: 1, position: 0, exerciseCount: 2 }, ...over
}) as unknown as Bootstrap;

describe('acknowledgeProgram', () => {
  it('shows the saved name, revision, days and next workout at once, and leaves other programs alone', () => {
    const shown = acknowledgeProgram(data(), saved());
    expect(shown.programs[0]).toMatchObject({ name: 'Block', revision: 5, nextTemplateId: 'c' });
    expect(shown.programs[0].days.map(item => [item.id, item.exerciseCount, item.progressStatus])).toEqual([['a', 2, 'completed'], ['b', 2, 'pending'], ['c', 2, 'pending']]);
    expect(shown.programs[1]).toBe(other);
    expect(shown.activeProgram).toMatchObject({ name: 'Block', revision: 5, days: [], progress: { passedDays: 1 } });
    expect(shown.nextWorkout).toEqual({ id: 'c', name: 'Day c', focus: '', week: 1, position: 2, exerciseCount: 2 });
  });
  it('offers nothing next once the program has no workout left', () => {
    expect(acknowledgeProgram(data(), saved({ nextTemplateId: null })).nextWorkout).toBeNull();
  });
  it('does not touch the next workout for a program that is not the active one', () => {
    const before = data({ activeProgram: null });
    const shown = acknowledgeProgram(before, saved({ active: false }));
    expect(shown.nextWorkout).toBe(before.nextWorkout);
    expect(shown.programs[0].name).toBe('Block');
  });
});
