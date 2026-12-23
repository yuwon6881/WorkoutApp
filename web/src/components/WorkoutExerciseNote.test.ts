import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { WorkoutExerciseNote } from './WorkoutExerciseNote';

function render(props: Partial<Parameters<typeof WorkoutExerciseNote>[0]>) {
  return renderToStaticMarkup(createElement(WorkoutExerciseNote, {
    id: 'bench',
    note: '',
    onSave: async () => true,
    ...props
  }));
}

describe('WorkoutExerciseNote', () => {
  it('renders the note card surface with an auto-growing textarea linked to its label', () => {
    const html = render({ note: 'Keep elbows tucked' });
    expect(html).toContain('field-note');
    expect(html).toContain('field-note-label');
    expect(html).toContain('Exercise notes');
    const labelFor = html.match(/<label[^>]*for="([^"]+)"/)?.[1];
    const textareaId = html.match(/<textarea[^>]*id="([^"]+)"/)?.[1];
    expect(labelFor).toBeTruthy();
    expect(textareaId).toBe(labelFor);
    expect(html).toContain('class="auto-grow-textarea"');
    expect(html).toContain('rows="1"');
    expect(html).toContain('Keep elbows tucked');
  });

  it('omits Reset when the note matches startNote and shows it in the header action when changed', () => {
    expect(render({ note: 'Original cue', startNote: 'Original cue' })).not.toContain('Reset');
    const changed = render({ note: 'Updated cue', startNote: 'Original cue' });
    expect(changed).toContain('field-note-head-action');
    expect(changed).toContain('workout-note-reset');
    expect(changed).toContain('Reset');
  });

  it('renders a validation error when the note exceeds 1,000 characters', () => {
    const html = render({ note: 'a'.repeat(1001) });
    expect(html).toContain('role="alert"');
    expect(html).toContain('has-error');
    expect(html).toContain('Exercise notes');
  });
});
