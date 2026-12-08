//! Test-cluster program for the Event Sensitivity book and escrow.
//! The embedded source program IDs accept only the external demo feeds.

mod book;
mod tokens;

use std::str::FromStr;

use book::{best_pair, Fill, Order, Series, Settlement, Side, FILL_SPACE, FILL_TAG, MAX_ORDERS};
use borsh::{BorshDeserialize, BorshSerialize};
use event_sensitivity_core::{quote_match, quote_payout, Amounts, EventOutcome};
use event_sensitivity_source_state::{Event, History, Outcome};
use solana_program::{
    account_info::{next_account_info, AccountInfo},
    clock::Clock,
    entrypoint,
    entrypoint::ProgramResult,
    program::{invoke, invoke_signed},
    program_error::ProgramError,
    pubkey::Pubkey,
    rent::Rent,
    system_instruction, system_program,
    sysvar::Sysvar,
};
use tokens::Usdc;

use crate::book::{SERIES_SPACE, SERIES_TAG};

const MAX_LOSS: u64 = 60_000_000;
const SERIES_SEED: &[u8] = b"series";
const NONCE_SEED: &[u8] = b"nonce";
const FILL_SEED: &[u8] = b"fill";

#[repr(u32)]
#[derive(Clone, Copy)]
enum Failure {
    Closed = 1,
    BookFull,
    OrderUnavailable,
    NoCross,
    AlreadyPaid,
    ProofPending,
    Overflow,
    InvalidSources,
}

impl From<Failure> for ProgramError {
    fn from(failure: Failure) -> Self {
        Self::Custom(failure as u32)
    }
}

#[derive(BorshDeserialize, BorshSerialize)]
pub enum MarketInstruction {
    Initialize {
        cutoff: i64,
        event_deadline: i64,
        mark_deadline: i64,
    },
    Place {
        side: Side,
        units: u64,
        limit: u64,
        expiry: i64,
        nonce: u64,
    },
    Release {
        nonce: u64,
    },
    Cross {
        first_sequence: u64,
        second_sequence: u64,
    },
    Settle,
}

entrypoint!(process_instruction);

fn process_instruction(
    program_id: &Pubkey,
    accounts: &[AccountInfo],
    input: &[u8],
) -> ProgramResult {
    let accounts = &mut accounts.iter();
    let now = Clock::get()?.unix_timestamp;
    match MarketInstruction::try_from_slice(input)? {
        MarketInstruction::Initialize {
            cutoff,
            event_deadline,
            mark_deadline,
        } => initialize(
            program_id,
            accounts,
            now,
            cutoff,
            event_deadline,
            mark_deadline,
        ),
        MarketInstruction::Place {
            side,
            units,
            limit,
            expiry,
            nonce,
        } => place(
            program_id,
            accounts,
            now,
            Order {
                owner: Pubkey::default(),
                side,
                units,
                limit,
                expiry,
                nonce,
                sequence: 0,
            },
        ),
        MarketInstruction::Release { nonce } => release(program_id, accounts, now, nonce),
        MarketInstruction::Cross {
            first_sequence,
            second_sequence,
        } => cross(program_id, accounts, now, first_sequence, second_sequence),
        MarketInstruction::Settle => settle(program_id, accounts, now),
    }
}

type Accounts<'a, 'info> = std::slice::Iter<'a, AccountInfo<'info>>;

fn initialize(
    program: &Pubkey,
    accounts: &mut Accounts,
    now: i64,
    cutoff: i64,
    event_deadline: i64,
    mark_deadline: i64,
) -> ProgramResult {
    let payer = next_account_info(accounts)?;
    let series_account = next_account_info(accounts)?;
    let event_account = next_account_info(accounts)?;
    let history_account = next_account_info(accounts)?;
    let vault = next_account_info(accounts)?;
    let mint = next_account_info(accounts)?;
    let token_program = next_account_info(accounts)?;
    let system = next_account_info(accounts)?;
    let (event_program, mark_program) = approved_sources()?;
    let event = Event::read(event_account, &event_program)?;
    let history = History::read(history_account, &mark_program)?;
    history.validate()?;
    if payer.key != &event.publisher {
        return Err(ProgramError::MissingRequiredSignature);
    }
    if history.announcement != event.announcement
        || event.outcome != Outcome::Open
        || now >= cutoff
        || cutoff > event.announcement
        || event_deadline < event.announcement
        || mark_deadline
            < event
                .announcement
                .checked_add(555)
                .ok_or(Failure::Overflow)?
    {
        return Err(Failure::InvalidSources.into());
    }
    Usdc::new(mint, token_program)?.check(vault, series_account.key)?;
    let series = Series {
        tag: SERIES_TAG,
        event: *event_account.key,
        event_program,
        history: *history_account.key,
        mark_program,
        mint: *mint.key,
        vault: *vault.key,
        announcement: event.announcement,
        cutoff,
        event_deadline,
        mark_deadline,
        next_order: 0,
        next_fill: 0,
        order_reserves: 0,
        fill_reserves: 0,
        orders: Vec::new(),
    };
    let seeds = series_seeds(&series);
    create_pda(program, payer, series_account, system, SERIES_SPACE, &seeds)?;
    write(series_account, &series)
}

fn place(program: &Pubkey, accounts: &mut Accounts, now: i64, mut order: Order) -> ProgramResult {
    let owner = next_account_info(accounts)?;
    let series_account = next_account_info(accounts)?;
    let event = next_account_info(accounts)?;
    let nonce_account = next_account_info(accounts)?;
    let wallet = next_account_info(accounts)?;
    let vault = next_account_info(accounts)?;
    let mint = next_account_info(accounts)?;
    let token_program = next_account_info(accounts)?;
    let system = next_account_info(accounts)?;
    let mut series = read_series(program, series_account)?;
    require_open(&series, event, now)?;
    if order.units == 0 || order.limit > MAX_LOSS || order.expiry <= now {
        return Err(ProgramError::InvalidArgument);
    }
    if series.orders.len() >= MAX_ORDERS {
        return Err(Failure::BookFull.into());
    }
    let usdc = series_token(&series, series_account, vault, mint, token_program)?;
    usdc.check(wallet, owner.key)?;
    create_pda(
        program,
        owner,
        nonce_account,
        system,
        1,
        &[
            NONCE_SEED,
            series_account.key.as_ref(),
            owner.key.as_ref(),
            &order.nonce.to_le_bytes(),
        ],
    )?;
    let amount = order
        .limit
        .checked_mul(order.units)
        .ok_or(Failure::Overflow)?;
    usdc.transfer(wallet, vault, owner, amount, &[])?;
    order.owner = *owner.key;
    order.sequence = series.next_order;
    series.next_order = series.next_order.checked_add(1).ok_or(Failure::Overflow)?;
    series.order_reserves = series
        .order_reserves
        .checked_add(amount)
        .ok_or(Failure::Overflow)?;
    series.orders.push(order);
    write(series_account, &series)
}

fn release(program: &Pubkey, accounts: &mut Accounts, now: i64, nonce: u64) -> ProgramResult {
    let actor = next_account_info(accounts)?;
    let owner = next_account_info(accounts)?;
    let series_account = next_account_info(accounts)?;
    let wallet = next_account_info(accounts)?;
    let vault = next_account_info(accounts)?;
    let mint = next_account_info(accounts)?;
    let token_program = next_account_info(accounts)?;
    let mut series = read_series(program, series_account)?;
    let index = series
        .orders
        .iter()
        .position(|order| order.owner == *owner.key && order.nonce == nonce)
        .ok_or(Failure::OrderUnavailable)?;
    let order = &series.orders[index];
    if now < order.expiry && (actor.key != owner.key || !actor.is_signer) {
        return Err(ProgramError::MissingRequiredSignature);
    }
    let usdc = series_token(&series, series_account, vault, mint, token_program)?;
    usdc.check(wallet, owner.key)?;
    let amount = order
        .limit
        .checked_mul(order.units)
        .ok_or(Failure::Overflow)?;
    let bump = [Pubkey::find_program_address(&series_seeds(&series), program).1];
    let seeds = vault_seeds(&series, &bump);
    usdc.transfer(vault, wallet, series_account, amount, &[&seeds])?;
    series.order_reserves = series
        .order_reserves
        .checked_sub(amount)
        .ok_or(Failure::Overflow)?;
    series.orders.swap_remove(index);
    write(series_account, &series)
}

fn cross(
    program: &Pubkey,
    accounts: &mut Accounts,
    now: i64,
    first_sequence: u64,
    second_sequence: u64,
) -> ProgramResult {
    let payer = next_account_info(accounts)?;
    let series_account = next_account_info(accounts)?;
    let event = next_account_info(accounts)?;
    let fill_account = next_account_info(accounts)?;
    let first_wallet = next_account_info(accounts)?;
    let second_wallet = next_account_info(accounts)?;
    let vault = next_account_info(accounts)?;
    let mint = next_account_info(accounts)?;
    let token_program = next_account_info(accounts)?;
    let system = next_account_info(accounts)?;
    let mut series = read_series(program, series_account)?;
    require_open(&series, event, now)?;
    let (left, right) = best_pair(&series.orders, now).ok_or(Failure::NoCross)?;
    let first = &series.orders[left];
    let second = &series.orders[right];
    if first.sequence != first_sequence || second.sequence != second_sequence {
        return Err(Failure::OrderUnavailable.into());
    }

    let quote = quote_match(first.limit, second.limit).map_err(|_| Failure::NoCross)?;
    let units = first.units.min(second.units);
    let refunds = quote
        .refunds
        .for_units(units)
        .map_err(|_| Failure::Overflow)?;
    let deposits = quote
        .deposits
        .for_units(units)
        .map_err(|_| Failure::Overflow)?;
    let escrow = deposits
        .first
        .checked_add(deposits.second)
        .ok_or(Failure::Overflow)?;
    let reserved = escrow
        .checked_add(refunds.first)
        .and_then(|total| total.checked_add(refunds.second))
        .ok_or(Failure::Overflow)?;

    let usdc = series_token(&series, series_account, vault, mint, token_program)?;
    usdc.check(first_wallet, &first.owner)?;
    usdc.check(second_wallet, &second.owner)?;
    create_pda(
        program,
        payer,
        fill_account,
        system,
        FILL_SPACE,
        &[
            FILL_SEED,
            series_account.key.as_ref(),
            &series.next_fill.to_le_bytes(),
        ],
    )?;
    let bump = [Pubkey::find_program_address(&series_seeds(&series), program).1];
    let seeds = vault_seeds(&series, &bump);
    usdc.transfer(
        vault,
        first_wallet,
        series_account,
        refunds.first,
        &[&seeds],
    )?;
    usdc.transfer(
        vault,
        second_wallet,
        series_account,
        refunds.second,
        &[&seeds],
    )?;
    write(
        fill_account,
        &Fill {
            tag: FILL_TAG,
            series: *series_account.key,
            number: series.next_fill,
            first: first.owner,
            second: second.owner,
            units,
            first_deposit: deposits.first,
            second_deposit: deposits.second,
            settlement: Settlement::Pending,
            first_credit: 0,
            second_credit: 0,
            observations: [0; 8],
            btc_direction: 0,
            settled_at: 0,
        },
    )?;
    series.orders[left].units -= units;
    series.orders[right].units -= units;
    series.orders.retain(|order| order.units != 0);
    series.next_fill = series.next_fill.checked_add(1).ok_or(Failure::Overflow)?;
    series.order_reserves = series
        .order_reserves
        .checked_sub(reserved)
        .ok_or(Failure::Overflow)?;
    series.fill_reserves = series
        .fill_reserves
        .checked_add(escrow)
        .ok_or(Failure::Overflow)?;
    write(series_account, &series)
}

fn settle(program: &Pubkey, accounts: &mut Accounts, now: i64) -> ProgramResult {
    let series_account = next_account_info(accounts)?;
    let fill_account = next_account_info(accounts)?;
    let event_account = next_account_info(accounts)?;
    let history_account = next_account_info(accounts)?;
    let first_wallet = next_account_info(accounts)?;
    let second_wallet = next_account_info(accounts)?;
    let vault = next_account_info(accounts)?;
    let mint = next_account_info(accounts)?;
    let token_program = next_account_info(accounts)?;
    let mut series = read_series(program, series_account)?;
    let mut fill: Fill = read_owned(program, fill_account)?;
    let fill_seeds = [
        FILL_SEED,
        series_account.key.as_ref(),
        &fill.number.to_le_bytes(),
    ];
    if fill.tag != FILL_TAG
        || fill.series != *series_account.key
        || Pubkey::find_program_address(&fill_seeds, program).0 != *fill_account.key
    {
        return Err(ProgramError::InvalidAccountData);
    }
    if fill.settlement != Settlement::Pending {
        return Err(Failure::AlreadyPaid.into());
    }
    let (status, indices, direction, credit) =
        resolution(&series, &fill, event_account, history_account, now)?;
    let usdc = series_token(&series, series_account, vault, mint, token_program)?;
    usdc.check(first_wallet, &fill.first)?;
    usdc.check(second_wallet, &fill.second)?;
    let bump = [Pubkey::find_program_address(&series_seeds(&series), program).1];
    let seeds = vault_seeds(&series, &bump);
    usdc.transfer(vault, first_wallet, series_account, credit.first, &[&seeds])?;
    usdc.transfer(
        vault,
        second_wallet,
        series_account,
        credit.second,
        &[&seeds],
    )?;
    fill.settlement = status;
    fill.first_credit = credit.first;
    fill.second_credit = credit.second;
    fill.observations = indices;
    fill.btc_direction = direction;
    fill.settled_at = now;
    let paid = credit
        .first
        .checked_add(credit.second)
        .ok_or(Failure::Overflow)?;
    series.fill_reserves = series
        .fill_reserves
        .checked_sub(paid)
        .ok_or(Failure::Overflow)?;
    write(fill_account, &fill)?;
    write(series_account, &series)
}

fn resolution(
    series: &Series,
    fill: &Fill,
    event_account: &AccountInfo,
    history_account: &AccountInfo,
    now: i64,
) -> Result<(Settlement, [u32; 8], i8, Amounts), ProgramError> {
    if event_account.key != &series.event || history_account.key != &series.history {
        return Err(Failure::InvalidSources.into());
    }
    let event = Event::read(event_account, &series.event_program)?;
    let history = History::read(history_account, &series.mark_program)?;
    history.validate()?;
    if event.announcement != series.announcement || history.announcement != series.announcement {
        return Err(Failure::InvalidSources.into());
    }

    let refund = Amounts {
        first: fill.first_deposit,
        second: fill.second_deposit,
    };
    if event.outcome == Outcome::Void && (series.announcement..=now).contains(&event.finalized_at) {
        return Ok((Settlement::SourceVoid, [0; 8], 0, refund));
    }
    let event_result = final_outcome(series, &event, now);
    let marks = history.proof(now, series.mark_deadline);
    if let (Some((status, outcome)), Some((indices, prices))) = (event_result, marks) {
        let pre = [prices[0], prices[1], prices[2], prices[3]];
        let post = [prices[4], prices[5], prices[6], prices[7]];
        let pre_sum = pre.into_iter().map(i128::from).sum::<i128>();
        let post_sum = post.into_iter().map(i128::from).sum::<i128>();
        let direction = (post_sum - pre_sum).signum() as i8;
        let credit = quote_payout(outcome, pre, post)
            .and_then(|payout| payout.for_units(fill.units))
            .map_err(|_| Failure::Overflow)?;
        return Ok((status, indices, direction, credit));
    }
    if (now > series.event_deadline && event_result.is_none())
        || (now > series.mark_deadline && marks.is_none())
    {
        return Ok((Settlement::MissingProof, [0; 8], 0, refund));
    }
    Err(Failure::ProofPending.into())
}

fn final_outcome(series: &Series, event: &Event, now: i64) -> Option<(Settlement, EventOutcome)> {
    let latest = now.min(series.event_deadline);
    if !(series.announcement..=latest).contains(&event.finalized_at) {
        return None;
    }
    match event.outcome {
        Outcome::Cut => Some((Settlement::Cut, EventOutcome::Cut)),
        Outcome::NoCut => Some((Settlement::NoCut, EventOutcome::NoCut)),
        _ => None,
    }
}

fn approved_sources() -> Result<(Pubkey, Pubkey), ProgramError> {
    let event = option_env!("EVENT_DEMO_PROGRAM").ok_or(Failure::InvalidSources)?;
    let mark = option_env!("MARK_DEMO_PROGRAM").ok_or(Failure::InvalidSources)?;
    let event = Pubkey::from_str(event).map_err(|_| Failure::InvalidSources)?;
    let mark = Pubkey::from_str(mark).map_err(|_| Failure::InvalidSources)?;
    if event == mark {
        return Err(Failure::InvalidSources.into());
    }
    Ok((event, mark))
}

fn require_open(series: &Series, event: &AccountInfo, now: i64) -> ProgramResult {
    if &series.event != event.key {
        return Err(Failure::InvalidSources.into());
    }
    if now >= series.cutoff || Event::read(event, &series.event_program)?.outcome != Outcome::Open {
        return Err(Failure::Closed.into());
    }
    Ok(())
}

fn series_token<'a, 'info>(
    series: &Series,
    series_account: &AccountInfo,
    vault: &'a AccountInfo<'info>,
    mint: &'a AccountInfo<'info>,
    token_program: &'a AccountInfo<'info>,
) -> Result<Usdc<'a, 'info>, ProgramError> {
    if &series.vault != vault.key || &series.mint != mint.key {
        return Err(ProgramError::InvalidArgument);
    }
    let usdc = Usdc::new(mint, token_program)?;
    usdc.check(vault, series_account.key)?;
    Ok(usdc)
}

fn read_series(program: &Pubkey, account: &AccountInfo) -> Result<Series, ProgramError> {
    let series: Series = read_owned(program, account)?;
    if series.tag != SERIES_TAG
        || Pubkey::find_program_address(&series_seeds(&series), program).0 != *account.key
    {
        return Err(ProgramError::InvalidAccountData);
    }
    Ok(series)
}

fn series_seeds(series: &Series) -> [&[u8]; 3] {
    [SERIES_SEED, series.event.as_ref(), series.history.as_ref()]
}

fn vault_seeds<'a>(series: &'a Series, bump: &'a [u8]) -> [&'a [u8]; 4] {
    [
        SERIES_SEED,
        series.event.as_ref(),
        series.history.as_ref(),
        bump,
    ]
}

fn read_owned<T: BorshDeserialize>(
    program: &Pubkey,
    account: &AccountInfo,
) -> Result<T, ProgramError> {
    if account.owner != program {
        return Err(ProgramError::IncorrectProgramId);
    }
    T::deserialize(&mut &account.try_borrow_data()?[..])
        .map_err(|_| ProgramError::InvalidAccountData)
}

fn write<T: BorshSerialize>(account: &AccountInfo, value: &T) -> ProgramResult {
    if !account.is_writable {
        return Err(ProgramError::InvalidArgument);
    }
    value
        .serialize(&mut &mut account.try_borrow_mut_data()?[..])
        .map_err(|_| ProgramError::AccountDataTooSmall)
}

fn create_pda<'info>(
    program: &Pubkey,
    payer: &AccountInfo<'info>,
    account: &AccountInfo<'info>,
    system: &AccountInfo<'info>,
    space: usize,
    seeds: &[&[u8]],
) -> ProgramResult {
    let (address, bump) = Pubkey::find_program_address(seeds, program);
    if !payer.is_signer {
        return Err(ProgramError::MissingRequiredSignature);
    }
    if account.key != &address || system.key != &system_program::ID {
        return Err(ProgramError::InvalidArgument);
    }
    if account.owner != &system_program::ID || account.data_len() != 0 {
        return Err(ProgramError::AccountAlreadyInitialized);
    }
    let bump = [bump];
    let signer = [&[seeds, &[&bump]].concat()[..]];
    let rent = Rent::get()?.minimum_balance(space);
    let extra = rent.saturating_sub(account.lamports());
    if extra > 0 {
        invoke(
            &system_instruction::transfer(payer.key, account.key, extra),
            &[payer.clone(), account.clone(), system.clone()],
        )?;
    }
    invoke_signed(
        &system_instruction::allocate(account.key, space as u64),
        &[account.clone(), system.clone()],
        &signer,
    )?;
    invoke_signed(
        &system_instruction::assign(account.key, program),
        &[account.clone(), system.clone()],
        &signer,
    )
}
