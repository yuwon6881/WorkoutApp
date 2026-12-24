import { useId } from 'react';
import { Plus, Unlink } from 'lucide-react';
import { Modal } from './ui/Modal';
import { Button } from './ui/Button';
import { getSupersetGroup } from '../lib/supersets';
import { MuscleThumb } from './MuscleThumb';
import { PickRow } from './PickRow';
import './Superset.css';

export interface SupersetCandidate {
  id: string;
  name: string;
  sequenceGroup?: string | null;
  /** The muscle drawn beside the name; absent until one is known. */
  muscle?: string | null;
}

export interface SupersetModalProps {
  open: boolean;
  onClose: () => void;
  currentExerciseId: string;
  currentExerciseName: string;
  currentSequenceGroup?: string | null;
  candidates: SupersetCandidate[];
  onPair: (targetExerciseId: string) => void;
  onUnlink: () => void;
}

export function SupersetModal({
  open,
  onClose,
  currentExerciseId,
  currentExerciseName,
  currentSequenceGroup,
  candidates,
  onPair,
  onUnlink
}: SupersetModalProps) {
  const currentHeading = useId();
  const pickerHeading = useId();
  if (!open) return null;

  const currentGroup = getSupersetGroup(currentSequenceGroup);
  const choices = candidates.filter(candidate => candidate.id !== currentExerciseId)
    .map(candidate => ({ ...candidate, group: getSupersetGroup(candidate.sequenceGroup) }));
  const partners = currentGroup ? choices.filter(candidate => candidate.group === currentGroup) : [];
  const available = choices.filter(candidate => !currentGroup || candidate.group !== currentGroup);
  const hasPartners = partners.length > 0;

  return (
    <Modal title={`Superset · ${currentExerciseName}`} onClose={onClose} className="superset-modal">
      <div className="modal-body superset-modal-body">
        {hasPartners && (
          <section className="superset-picker-section" aria-labelledby={currentHeading}>
            <h3 id={currentHeading}>Current partners</h3>
            <ul className="pick-list" role="list" aria-labelledby={currentHeading}>
              {partners.map(partner => <li key={partner.id} className="pick-row superset-partner-row">
                <span className="pick-row-thumb"><MuscleThumb muscle={partner.muscle ?? ''} shade={1} aspect={1} /></span>
                <span className="pick-row-name">{partner.name}</span>
              </li>)}
            </ul>
            <Button
              variant="destructive"
              className="superset-unlink-btn"
              onClick={() => {
                onUnlink();
                onClose();
              }}
            >
              <Unlink size={15} aria-hidden="true" />
              Unlink superset
            </Button>
          </section>
        )}

        {available.length > 0 ? (
          <section className="superset-picker-section" aria-labelledby={hasPartners ? pickerHeading : undefined}>
            {/* With nothing linked yet the list is the whole dialog, so it needs no heading of its own. */}
            {hasPartners && <h3 id={pickerHeading}>Add a partner</h3>}
            <ul className="pick-list" role="list" aria-label="Add a partner">
              {available.map(candidate => <li key={candidate.id}>
                <PickRow
                  label={`Link ${candidate.name}`}
                  name={candidate.name}
                  thumb={<MuscleThumb muscle={candidate.muscle ?? ''} shade={1} aspect={1} />}
                  mark={<Plus size={17} />}
                  onPick={() => {
                    onPair(candidate.id);
                    onClose();
                  }}
                >
                  {candidate.group ? `In superset ${candidate.group}` : undefined}
                </PickRow>
              </li>)}
            </ul>
          </section>
        ) : (
          <p>{hasPartners ? 'Every other exercise is already linked.' : 'Add another exercise to this workout to create a superset.'}</p>
        )}
      </div>
    </Modal>
  );
}
