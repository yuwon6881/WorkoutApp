let generation = 0;
let pending = false;
let timer: ReturnType<typeof setTimeout> | undefined;

export function integrationGeneration() { return generation; }

export function resetIntegrationDispatch() {
  generation++;
  pending = false;
  clearTimeout(timer);
  timer = undefined;
}

export function signalIntegrationPending(epoch: number) {
  if (epoch !== generation) return;
  pending = true;
  schedule();
}

function schedule() {
  if (!pending || timer !== undefined || typeof window === 'undefined') return;
  timer = setTimeout(() => {
    timer = undefined;
    pending = false;
    window.dispatchEvent(new Event('fitness:integration-pending'));
  }, 250);
}
