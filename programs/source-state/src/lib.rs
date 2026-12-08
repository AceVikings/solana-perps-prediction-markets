//! Wire layouts for the two external Devnet source substitutes.

use borsh::{BorshDeserialize, BorshSerialize};
use solana_program::{account_info::AccountInfo, program_error::ProgramError, pubkey::Pubkey};

pub const EVENT_TAG: [u8; 8] = *b"FEDCUT01";
pub const MARK_TAG: [u8; 8] = *b"BTCMARK1";
pub const ANCHORS: [i64; 8] = [-540, -480, -420, -360, 360, 420, 480, 540];
pub const MAX_MARKS: usize = 32;

#[derive(BorshSerialize, BorshDeserialize, Clone, Copy, Debug, PartialEq, Eq)]
pub enum Outcome {
    Open,
    Cut,
    NoCut,
    Void,
}

#[derive(BorshSerialize, BorshDeserialize, Clone, Debug)]
pub struct Event {
    pub tag: [u8; 8],
    pub publisher: Pubkey,
    pub announcement: i64,
    pub outcome: Outcome,
    pub finalized_at: i64,
}

impl Event {
    pub fn read(account: &AccountInfo, owner: &Pubkey) -> Result<Self, ProgramError> {
        let event: Self = read(account, owner)?;
        if event.tag != EVENT_TAG {
            return Err(ProgramError::InvalidAccountData);
        }
        Ok(event)
    }
}

#[derive(BorshSerialize, BorshDeserialize, Clone, Copy, Debug)]
pub struct Mark {
    pub timestamp: i64,
    pub price: u64,
}

/// One immutable market history for a replay. The vector index is the
/// canonical sequence and the program only writes the strictly ordered list once.
#[derive(BorshSerialize, BorshDeserialize, Clone, Debug)]
pub struct History {
    pub tag: [u8; 8],
    pub announcement: i64,
    pub marks: Vec<Mark>,
}

impl History {
    pub fn read(account: &AccountInfo, owner: &Pubkey) -> Result<Self, ProgramError> {
        let history: Self = read(account, owner)?;
        if history.tag != MARK_TAG {
            return Err(ProgramError::InvalidAccountData);
        }
        Ok(history)
    }

    pub fn validate(&self) -> Result<(), ProgramError> {
        if self.marks.len() > MAX_MARKS
            || self.marks.iter().any(|mark| mark.price == 0)
            || self
                .marks
                .windows(2)
                .any(|marks| marks[0].timestamp >= marks[1].timestamp)
        {
            return Err(ProgramError::InvalidAccountData);
        }
        Ok(())
    }

    /// All eight indices and prices, or no proof. The setting time must
    /// have passed for every observation to be eligible.
    pub fn proof(&self, now: i64, deadline: i64) -> Option<([u32; 8], [u64; 8])> {
        let mut indices = [0; 8];
        let mut prices = [0; 8];
        for (position, offset) in ANCHORS.into_iter().enumerate() {
            let anchor = self.announcement.checked_add(offset)?;
            let index = self.marks.partition_point(|mark| mark.timestamp < anchor);
            let mark = self.marks.get(index)?;
            if index == 0
                || mark.timestamp > now
                || mark.timestamp > deadline
                || mark.timestamp > anchor.checked_add(15)?
            {
                return None;
            }
            indices[position] = index as u32;
            prices[position] = mark.price;
        }
        Some((indices, prices))
    }
}

#[derive(BorshSerialize, BorshDeserialize, Debug)]
pub enum SourceInstruction {
    InitEvent { announcement: i64 },
    InitHistory { announcement: i64, marks: Vec<Mark> },
    Finalize { outcome: Outcome },
}

fn read<T: BorshDeserialize>(account: &AccountInfo, owner: &Pubkey) -> Result<T, ProgramError> {
    if account.owner != owner {
        return Err(ProgramError::IncorrectProgramId);
    }
    T::try_from_slice(&account.try_borrow_data()?).map_err(|_| ProgramError::InvalidAccountData)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn proof_uses_first_checkpoint_and_inclusive_fifteen_second_window() {
        let announcement = 1_000;
        let mut marks = vec![Mark {
            timestamp: announcement - 600,
            price: 10,
        }];
        for anchor in ANCHORS {
            marks.push(Mark {
                timestamp: announcement + anchor + 14,
                price: 200,
            });
            marks.push(Mark {
                timestamp: announcement + anchor + 15,
                price: 200_000,
            });
        }
        let mut history = History {
            tag: MARK_TAG,
            announcement,
            marks,
        };
        let last = announcement + 554;
        assert_eq!(history.proof(last - 1, last), None);
        assert_eq!(
            history.proof(last, last),
            Some(([1, 3, 5, 7, 9, 11, 13, 15], [200; 8]))
        );

        history.marks.remove(15);
        let next = announcement + 555;
        assert_eq!(history.proof(next, next).unwrap().0[7], 15);
        history.marks[15].timestamp += 1;
        assert_eq!(history.proof(next + 1, next + 1), None);
    }

    #[test]
    fn missing_predecessor_and_duplicate_timestamps_are_invalid() {
        let announcement = 1_000;
        let mut history = History {
            tag: MARK_TAG,
            announcement,
            marks: ANCHORS
                .map(|anchor| Mark {
                    timestamp: announcement + anchor,
                    price: 100,
                })
                .to_vec(),
        };
        assert_eq!(history.proof(2_000, 2_000), None);
        history.marks[1].timestamp = history.marks[0].timestamp;
        assert!(history.validate().is_err());
    }
}
