//! Timelock schedule at the largest supported delay (#376).
//!
//! Fixed local ledger times are used around `MAX_TIMELOCK_DELAY`: the schedule must be the exact
//! sum of the ledger time, the delay and the grace period (never a wrapped date), and a delay one
//! second past the ceiling must be refused with the documented error.
use super::setup::World;
use crate::{AdminAction, GRACE_PERIOD, MAX_TIMELOCK_DELAY};
use hyperion_core::HyperionError;
use soroban_sdk::testutils::Ledger;

/// Fixed local ledger time used instead of the wall clock.
const FIXED_NOW: u64 = 1_800_000_000;

#[test]
fn a_delay_one_second_past_the_ceiling_is_refused_and_the_ceiling_itself_is_accepted() {
    let w = World::bare();
    assert_eq!(
        w.router().try_queue_action(
            &w.admin,
            &AdminAction::SetTimelockDelay(MAX_TIMELOCK_DELAY + 1)
        ),
        Err(Ok(HyperionError::TimelockDelayOutOfRange))
    );
    assert!(w
        .router()
        .try_queue_action(&w.admin, &AdminAction::SetTimelockDelay(MAX_TIMELOCK_DELAY))
        .is_ok());
}

#[test]
fn schedule_at_the_largest_delay_is_exact_and_its_boundaries_hold() {
    let w = World::bare();
    w.run_action(AdminAction::SetTimelockDelay(MAX_TIMELOCK_DELAY));
    assert_eq!(w.router().get_config().timelock_delay, MAX_TIMELOCK_DELAY);

    w.env.ledger().set_timestamp(FIXED_NOW);
    let on_time = w
        .router()
        .queue_action(&w.admin, &AdminAction::SetFeeBps(25));
    let late = w
        .router()
        .queue_action(&w.admin, &AdminAction::SetFlowWindow(5_000));
    let queued = w.router().get_queued(&on_time);

    // The dates are the plain sums of the fixed inputs, not a wrapped or truncated value.
    assert_eq!(queued.queued_at, FIXED_NOW);
    assert_eq!(queued.eta, FIXED_NOW + MAX_TIMELOCK_DELAY);
    assert_eq!(
        queued.expires_at,
        FIXED_NOW + MAX_TIMELOCK_DELAY + GRACE_PERIOD
    );
    assert!(queued.eta > queued.queued_at && queued.expires_at > queued.eta);

    // One second before the eta nothing may run, whatever the delay was.
    w.env.ledger().set_timestamp(queued.eta - 1);
    assert_eq!(
        w.router().try_execute_action(&w.admin, &on_time),
        Err(Ok(HyperionError::TimelockNotReady))
    );

    // The last second of the grace period is still executable.
    w.env.ledger().set_timestamp(queued.expires_at);
    assert!(w.router().try_execute_action(&w.admin, &on_time).is_ok());

    // One second later the other action has expired and reports the documented error.
    w.env.ledger().set_timestamp(queued.expires_at + 1);
    assert_eq!(
        w.router().try_execute_action(&w.admin, &late),
        Err(Ok(HyperionError::TimelockExpired))
    );
}
