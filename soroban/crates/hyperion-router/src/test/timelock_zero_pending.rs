//! Timelock output after zero pending actions (#368).
//!
//! `queue_count` is the historical high-water mark, not the number of pending actions. These
//! tests pin that an initialized router and a router whose actions were all cleared both expose an
//! empty pending queue without inventing placeholder IDs, and that terminal actions stay terminal.
use super::setup::World;
use crate::{
    timelock::{self, ActionState},
    AdminAction, GRACE_PERIOD, MIN_TIMELOCK_DELAY,
};
use hyperion_core::{HyperionError, DEFAULT_FLOW_WINDOW_LEDGERS};

#[test]
fn initialized_router_with_zero_pending_actions_has_no_placeholder_ids() {
    let w = World::bare();
    assert_eq!(w.router().queue_count(), 0);
    for id in [0u64, 1] {
        assert_eq!(
            w.router().try_get_queued(&id),
            Err(Ok(HyperionError::TimelockNotQueued))
        );
        assert_eq!(
            w.router().try_get_action_payload(&id),
            Err(Ok(HyperionError::TimelockNotQueued))
        );
        let state = w
            .env
            .as_contract(&w.router_id, || timelock::action_state(&w.env, id));
        assert_eq!(state, ActionState::Unknown);
    }
}

#[test]
fn cleared_queue_keeps_history_and_returns_no_pending_entries() {
    let w = World::bare();
    let fee = AdminAction::SetFeeBps(25);
    let window = AdminAction::SetFlowWindow(5_000);
    let fee_id = w.router().queue_action(&w.admin, &fee);
    let window_id = w.router().queue_action(&w.admin, &window);
    assert_eq!((fee_id, window_id), (1, 2));

    w.advance_time(MIN_TIMELOCK_DELAY + 1);
    w.router().execute_action(&w.admin, &fee_id);
    w.router().cancel_action(&w.guardian, &window_id);

    // Every id in the historical range is now resolved, so enumeration returns no pending
    // entries and never substitutes a placeholder id. The counter itself is retained.
    let count = w.router().queue_count();
    assert_eq!(count, 2);
    for id in 1..=count {
        assert_eq!(
            w.router().try_get_queued(&id),
            Err(Ok(HyperionError::TimelockNotQueued))
        );
        assert_eq!(
            w.router().try_execute_action(&w.admin, &id),
            Err(Ok(HyperionError::TimelockNotQueued))
        );
        let state = w
            .env
            .as_contract(&w.router_id, || timelock::action_state(&w.env, id));
        assert_eq!(state, ActionState::ResolvedOutcomeUnknown);
    }

    // The retained payloads still show what was queued, and the applied change is only the one
    // that was executed; the cancelled action never changes the flow window.
    assert_eq!(w.router().get_action_payload(&fee_id).action, fee);
    assert_eq!(w.router().get_action_payload(&window_id).action, window);
    let cfg = w.router().get_config();
    assert_eq!(cfg.fee_bps, 25);
    assert_eq!(cfg.flow_window_ledgers, DEFAULT_FLOW_WINDOW_LEDGERS);

    // The grace period is still part of the action schedule, independent of how many actions wait.
    let queued = w.router().get_action_payload(&fee_id);
    assert_eq!(queued.expires_at - queued.eta, GRACE_PERIOD);
}
