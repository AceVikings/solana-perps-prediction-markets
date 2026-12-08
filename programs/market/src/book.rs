use std::cmp::Reverse;

use borsh::{BorshDeserialize, BorshSerialize};
use solana_program::pubkey::Pubkey;

pub const MAX_ORDERS: usize = 32;
pub const SERIES_SPACE: usize = 268 + 73 * MAX_ORDERS;
pub const FILL_SPACE: usize = 194;
pub const SERIES_TAG: [u8; 8] = *b"EVSER001";
pub const FILL_TAG: [u8; 8] = *b"EVFILL01";

#[derive(BorshSerialize, BorshDeserialize, Debug, Clone, Copy, PartialEq, Eq)]
pub enum Side {
    CutUp,
    CutDown,
}

#[derive(BorshSerialize, BorshDeserialize, Debug, Clone)]
pub struct Order {
    pub owner: Pubkey,
    pub side: Side,
    pub units: u64,
    pub limit: u64,
    pub expiry: i64,
    pub nonce: u64,
    pub sequence: u64,
}

#[derive(BorshSerialize, BorshDeserialize, Debug)]
pub struct Series {
    pub tag: [u8; 8],
    pub event: Pubkey,
    pub event_program: Pubkey,
    pub history: Pubkey,
    pub mark_program: Pubkey,
    pub mint: Pubkey,
    pub vault: Pubkey,
    pub announcement: i64,
    pub cutoff: i64,
    pub event_deadline: i64,
    pub mark_deadline: i64,
    pub next_order: u64,
    pub next_fill: u64,
    pub order_reserves: u64,
    pub fill_reserves: u64,
    pub orders: Vec<Order>,
}

#[derive(BorshSerialize, BorshDeserialize, Debug, Clone, Copy, PartialEq, Eq)]
pub enum Settlement {
    Pending,
    Cut,
    NoCut,
    SourceVoid,
    MissingProof,
}

#[derive(BorshSerialize, BorshDeserialize, Debug)]
pub struct Fill {
    pub tag: [u8; 8],
    pub series: Pubkey,
    pub number: u64,
    pub first: Pubkey,
    pub second: Pubkey,
    pub units: u64,
    pub first_deposit: u64,
    pub second_deposit: u64,
    pub settlement: Settlement,
    pub first_credit: u64,
    pub second_credit: u64,
    pub observations: [u32; 8],
    pub btc_direction: i8,
    pub settled_at: i64,
}

fn best(orders: &[Order], side: Side, now: i64, excluded: Option<&Pubkey>) -> Option<usize> {
    orders
        .iter()
        .enumerate()
        .filter(|(_, order)| {
            order.side == side
                && order.expiry > now
                && order.units > 0
                && Some(&order.owner) != excluded
        })
        .max_by_key(|(_, order)| (order.limit, Reverse(order.sequence)))
        .map(|(index, _)| index)
}

fn rank(orders: &[Order], (first, second): (usize, usize)) -> (u64, Reverse<u64>, Reverse<u64>) {
    let first = &orders[first];
    let second = &orders[second];
    (
        first.limit + second.limit,
        Reverse(first.sequence.max(second.sequence)),
        Reverse(first.sequence.min(second.sequence)),
    )
}

/// Read priority from the complete book so an instruction submitter cannot
/// choose a lower-priority pair with otherwise compatible limits.
pub fn best_pair(orders: &[Order], now: i64) -> Option<(usize, usize)> {
    let first = best(orders, Side::CutUp, now, None)?;
    let second = best(orders, Side::CutDown, now, None)?;
    let head_owner = orders[first].owner;
    if head_owner != orders[second].owner {
        return Some((first, second));
    }

    let first_alternative = best(orders, Side::CutUp, now, Some(&head_owner));
    let second_alternative = best(orders, Side::CutDown, now, Some(&head_owner));
    first_alternative
        .map(|index| (index, second))
        .into_iter()
        .chain(second_alternative.map(|index| (first, index)))
        .max_by_key(|pair| rank(orders, *pair))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn order(owner: u8, side: Side, limit: u64, sequence: u64) -> Order {
        Order {
            owner: Pubkey::new_from_array([owner; 32]),
            side,
            units: 1,
            limit,
            expiry: 100,
            nonce: sequence,
            sequence,
        }
    }

    #[test]
    fn price_then_publication_order_wins_independently_of_storage_order() {
        let orders = [
            order(1, Side::CutUp, 31, 0),
            order(2, Side::CutUp, 34, 2),
            order(3, Side::CutUp, 34, 1),
            order(4, Side::CutDown, 30, 3),
            order(5, Side::CutDown, 20, 4),
        ];
        assert_eq!(best_pair(&orders, 99), Some((2, 3)));
        assert_eq!(best_pair(&orders, 100), None);
    }

    #[test]
    fn self_trade_conflict_checks_both_eligible_alternatives() {
        let mut orders = [
            order(1, Side::CutUp, 35, 0),
            order(1, Side::CutDown, 40, 3),
            order(2, Side::CutUp, 33, 1),
            order(3, Side::CutDown, 39, 2),
        ];
        assert_eq!(best_pair(&orders[..2], 99), None);
        assert_eq!(best_pair(&orders, 99), Some((0, 3)));
        orders[3].limit = 38;
        assert_eq!(best_pair(&orders, 99), Some((0, 3)));
        orders[3].expiry = 99;
        assert_eq!(best_pair(&orders, 99), Some((2, 1)));
    }

    #[test]
    fn receipt_allocation_matches_wire_size() {
        let fill = Fill {
            tag: FILL_TAG,
            series: Pubkey::default(),
            number: 0,
            first: Pubkey::default(),
            second: Pubkey::default(),
            units: 1,
            first_deposit: 32_000_000,
            second_deposit: 28_000_000,
            settlement: Settlement::Pending,
            first_credit: 0,
            second_credit: 0,
            observations: [0; 8],
            btc_direction: 0,
            settled_at: 0,
        };
        assert_eq!(fill.try_to_vec().unwrap().len(), FILL_SPACE);
    }
}
