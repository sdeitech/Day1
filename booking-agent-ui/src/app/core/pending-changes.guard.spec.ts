import { HasPendingChanges, PendingChangesGuard } from './pending-changes.guard';

describe('PendingChangesGuard', () => {
  const guard = new PendingChangesGuard();
  const page = (pending: boolean): HasPendingChanges => ({ hasPendingChanges: () => pending });

  it('allows leaving when nothing is unsaved, without asking', () => {
    const confirm = spyOn(window, 'confirm');
    expect(guard.canDeactivate(page(false))).toBeTrue();
    expect(confirm).not.toHaveBeenCalled();
  });

  it('asks before discarding unsaved changes and obeys the answer', () => {
    const confirm = spyOn(window, 'confirm').and.returnValues(false, true);
    expect(guard.canDeactivate(page(true))).toBeFalse();
    expect(guard.canDeactivate(page(true))).toBeTrue();
    expect(confirm).toHaveBeenCalledTimes(2);
  });
});
