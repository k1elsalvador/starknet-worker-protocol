//! Shared interface for contracts whose jobs `starknet-job-worker` schedules (ARCHITECTURE.md §5.3).
//!
//! `DcaRegistry` and future scheduled-job contracts implement `IScheduledJob` and emit `JobExecuted`
//! from their execute path, next to their own domain event. `RefillRegistry` is not changed: the
//! worker's refill adapter emulates this trait off-chain.
//!
//! Consumed with a scarb git dependency:
//!   job_interface = { git = "https://github.com/k1elsalvador/starknet-worker-protocol", tag = "v0.1.0" }

use starknet::ContractAddress;

#[starknet::interface]
pub trait IScheduledJob<T> {
    /// `(ready, next_at)`: `ready` is true when `execute` would pass every schedule and state check
    /// right now (balance, allowance and oracle checks may still fail). `next_at` is the unix time of
    /// the next slot, or 0 when the job will never run again (done, cancelled or revoked).
    fn is_ready(self: @T, job_id: felt252) -> (bool, u64);
    /// The account that owns the job and receives its output.
    fn job_owner(self: @T, job_id: felt252) -> ContractAddress;
}

/// Emitted once per successful execution. `job_id` and `executor` are keys so that a worker can scan
/// its own executions and a viewer can match a receipt to a job without decoding the domain event.
#[derive(Drop, Copy, PartialEq, Debug, starknet::Event)]
pub struct JobExecuted {
    #[key]
    pub job_id: felt252,
    #[key]
    pub executor: ContractAddress,
}
