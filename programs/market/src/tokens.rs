use solana_program::{
    account_info::AccountInfo,
    entrypoint::ProgramResult,
    instruction::{AccountMeta, Instruction},
    program::invoke_signed,
    program_error::ProgramError,
    pubkey,
    pubkey::Pubkey,
};

const TOKEN_PROGRAM: Pubkey = pubkey!("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const MINT_LEN: usize = 82;
const ACCOUNT_LEN: usize = 165;
const USDC_DECIMALS: u8 = 6;

pub struct Usdc<'a, 'info> {
    pub mint: &'a AccountInfo<'info>,
    pub program: &'a AccountInfo<'info>,
}

impl<'a, 'info> Usdc<'a, 'info> {
    pub fn new(
        mint: &'a AccountInfo<'info>,
        program: &'a AccountInfo<'info>,
    ) -> Result<Self, ProgramError> {
        if program.key != &TOKEN_PROGRAM || mint.owner != &TOKEN_PROGRAM {
            return Err(ProgramError::IncorrectProgramId);
        }
        let data = mint.try_borrow_data()?;
        if data.len() != MINT_LEN || data[44] != USDC_DECIMALS || data[45] != 1 {
            return Err(ProgramError::InvalidAccountData);
        }
        Ok(Self { mint, program })
    }

    pub fn check(&self, account: &AccountInfo, owner: &Pubkey) -> ProgramResult {
        if account.owner != &TOKEN_PROGRAM {
            return Err(ProgramError::IncorrectProgramId);
        }
        let data = account.try_borrow_data()?;
        if data.len() != ACCOUNT_LEN
            || &data[0..32] != self.mint.key.as_ref()
            || &data[32..64] != owner.as_ref()
            || data[108] != 1
        {
            return Err(ProgramError::InvalidAccountData);
        }
        Ok(())
    }

    pub fn transfer(
        &self,
        from: &AccountInfo<'info>,
        to: &AccountInfo<'info>,
        authority: &AccountInfo<'info>,
        amount: u64,
        seeds: &[&[&[u8]]],
    ) -> ProgramResult {
        if amount == 0 {
            return Ok(());
        }
        // Legacy SPL Token TransferChecked (tag 12): u64 amount, u8 decimals.
        // Target the pinned SPL program and pass the mint for validation.
        let mut data = vec![12];
        data.extend_from_slice(&amount.to_le_bytes());
        data.push(USDC_DECIMALS);
        invoke_signed(
            &Instruction {
                program_id: TOKEN_PROGRAM,
                accounts: vec![
                    AccountMeta::new(*from.key, false),
                    AccountMeta::new_readonly(*self.mint.key, false),
                    AccountMeta::new(*to.key, false),
                    AccountMeta::new_readonly(*authority.key, true),
                ],
                data,
            },
            &[
                from.clone(),
                self.mint.clone(),
                to.clone(),
                authority.clone(),
                self.program.clone(),
            ],
            seeds,
        )
    }
}
