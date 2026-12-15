// SuperCode, 2026-12-14. Derive feedback from the session and turn markers
// already rendered by React. Do not inspect message text or infer a success.
const stopControl = '.stop-button';
const taskDetails = '[data-tool-kind],[data-test-status],[data-changed-file-count]';
const taskMarkers = taskDetails + ',[data-turn-transcript],[data-turn-status]';
function mountTaskSignals(rescan) {
  let previous, ended, timer;
  function destroy() {
    clearTimeout(timer);
    previous = ended = null;
  }
  function read(box, pane, cached) {
    if (!box || !pane) {
      destroy();
      return { phase: 'idle' };
    }
    const session = box.dataset.prismSession;
    const turn = cached || [...pane.querySelectorAll('[data-turn-transcript]')].at(-1);
    const status = box.dataset.turnStatus;
    if (previous && previous.session !== session) destroy();
    if (status === 'running') {
      clearTimeout(timer);
      ended = null;
      const files = Number(pane.querySelector('[data-changed-file-count]')?.dataset.changedFileCount);
      const test = turn?.dataset.testStatus;
      previous = { session, turn, files, test };
      const tool = turn?.dataset.toolKind;
      const activity = box.dataset.approvalPending === 'true' ? 'approval' :
        test === 'running' ? 'testing' : tool === 'fileChange' ? 'editing' : tool === 'commandExecution' ? 'running' : 'working';
      return { busy: true, phase: 'working', activity, turn, test, files };
    }
    if (previous && (!previous.turn || previous.turn === turn)) {
      const result = turn?.dataset.turnStatus;
      const phase = status === 'failed' || result === 'failed' ? 'error' :
        status === 'interrupted' || result === 'interrupted' ? 'stopped' :
        status === 'idle' && result === 'completed' ? 'done' : '';
      if (phase && !ended) {
        ended = {phase, turn, files: previous.files, test: turn?.dataset.testStatus};
        timer = setTimeout(() => { destroy(); rescan(); }, phase === 'stopped' ? 1100 : 2500);
      }
    }
    return ended || { phase: 'idle' };
  }
  return {read, destroy};
}
