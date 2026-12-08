//! Deploy under separate event and mark program IDs. These test feeds only
//! supply inputs to the real Devnet trade lifecycle.

use borsh::{BorshDeserialize, BorshSerialize};
use event_sensitivity_source_state::{
    Event, History, Outcome, SourceInstruction, EVENT_TAG, MARK_TAG,
};
use solana_program::{
    account_info::{next_account_info, AccountInfo},
    clock::Clock,
    entrypoint,
    entrypoint::ProgramResult,
    program_error::ProgramError,
    pubkey::Pubkey,
    sysvar::Sysvar,
};

entrypoint!(process_instruction);

fn process_instruction(
    program_id: &Pubkey,
    accounts: &[AccountInfo],
    input: &[u8],
) -> ProgramResult {
    let accounts = &mut accounts.iter();
    let publisher = next_account_info(accounts)?;
    let source = next_account_info(accounts)?;
    if !publisher.is_signer {
        return Err(ProgramError::MissingRequiredSignature);
    }
    if source.owner != program_id || !source.is_writable {
        return Err(ProgramError::InvalidAccountOwner);
    }

    match SourceInstruction::try_from_slice(input)? {
        SourceInstruction::InitEvent { announcement } => initialize(
            source,
            &Event {
                tag: EVENT_TAG,
                publisher: *publisher.key,
                announcement,
                outcome: Outcome::Open,
                finalized_at: 0,
            },
        ),
        SourceInstruction::InitHistory {
            announcement,
            marks,
        } => {
            let history = History {
                tag: MARK_TAG,
                announcement,
                marks,
            };
            history.validate()?;
            initialize(source, &history)
        }
        SourceInstruction::Finalize { outcome } => {
            let mut event = Event::read(source, program_id)?;
            let now = Clock::get()?.unix_timestamp;
            if event.publisher != *publisher.key
                || event.outcome != Outcome::Open
                || outcome == Outcome::Open
                || now < event.announcement
            {
                return Err(ProgramError::InvalidArgument);
            }
            event.outcome = outcome;
            event.finalized_at = now;
            write(source, &event)
        }
    }
}

fn initialize<T: BorshSerialize>(source: &AccountInfo, value: &T) -> ProgramResult {
    // Creating and initializing the source account occur in one signed transaction.
    if !source.is_signer {
        return Err(ProgramError::MissingRequiredSignature);
    }
    if source.try_borrow_data()?.iter().any(|byte| *byte != 0) {
        return Err(ProgramError::AccountAlreadyInitialized);
    }
    write(source, value)
}

fn write<T: BorshSerialize>(source: &AccountInfo, value: &T) -> ProgramResult {
    let bytes = value.try_to_vec()?;
    let mut data = source.try_borrow_mut_data()?;
    if bytes.len() != data.len() {
        return Err(ProgramError::InvalidAccountData);
    }
    data.copy_from_slice(&bytes);
    Ok(())
}
