use anchor_lang::prelude::*;
use anchor_spl::token::{self, Token, TokenAccount, Transfer};

declare_id!("FsS7Rn814FJtAuhf5VAJkfYj6NUWAZ6uPAZcgBN6uriN");

// ── Constants ────────────────────────────────────────────────────────────────

// USDT mint is stored in config — set during initialize.
// Mainnet: Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB
// Localnet/devnet: whatever mock mint you create

// Minimum payment: $1 USDT (USDT has 6 decimals)
pub const MIN_PAYMENT_USDT: u64 = 1_000_000;

// Raydium AMM program ID (mainnet)
pub const RAYDIUM_AMM_PROGRAM: Pubkey = pubkey!("675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8");

// ── Program ──────────────────────────────────────────────────────────────────

#[program]
pub mod replydude_payments {
    use super::*;

    /// Initialize the payment config. Called once by admin.
    pub fn initialize(ctx: Context<Initialize>, usdt_mint: Pubkey) -> Result<()> {
        let config = &mut ctx.accounts.config;
        config.admin = ctx.accounts.admin.key();
        config.treasury = ctx.accounts.treasury.key();
        config.usdt_mint = usdt_mint;
        config.total_payments = 0;
        config.total_usdt_received = 0;
        config.paused = false;
        config.bump = ctx.bumps.config;

        emit!(ConfigInitialized {
            admin: config.admin,
            treasury: config.treasury,
        });

        Ok(())
    }

    /// Pay with USDT directly. Transfers USDT from user to treasury.
    pub fn pay_with_usdt(ctx: Context<PayWithUsdt>, user_id: String, amount: u64) -> Result<()> {
        let config = &ctx.accounts.config;
        require!(!config.paused, PaymentError::Paused);
        require!(amount >= MIN_PAYMENT_USDT, PaymentError::BelowMinimum);
        require!(user_id.len() <= 64, PaymentError::UserIdTooLong);
        require!(
            user_id.chars().all(|c| c.is_alphanumeric() || c == '_' || c == '-' || c == '.' || c == ':'),
            PaymentError::InvalidUserId
        );

        // Transfer USDT from payer to treasury
        let cpi_accounts = Transfer {
            from: ctx.accounts.payer_usdt_account.to_account_info(),
            to: ctx.accounts.treasury_usdt_account.to_account_info(),
            authority: ctx.accounts.payer.to_account_info(),
        };
        let cpi_ctx = CpiContext::new(ctx.accounts.token_program.to_account_info(), cpi_accounts);
        token::transfer(cpi_ctx, amount)?;

        // Update stats with checked arithmetic
        let config = &mut ctx.accounts.config;
        config.total_payments = config.total_payments.checked_add(1).ok_or(PaymentError::Overflow)?;
        config.total_usdt_received = config.total_usdt_received.checked_add(amount).ok_or(PaymentError::Overflow)?;

        emit!(PaymentReceived {
            user_id,
            payer: ctx.accounts.payer.key(),
            usdt_amount: amount,
            payment_method: PaymentMethod::Usdt,
            timestamp: Clock::get()?.unix_timestamp,
            payment_number: config.total_payments,
        });

        Ok(())
    }

    /// Pay with SOL. Swaps SOL → USDT via Raydium, then records USDT amount.
    pub fn pay_with_sol(ctx: Context<PayWithSol>, user_id: String, min_usdt_out: u64) -> Result<()> {
        let config = &ctx.accounts.config;
        require!(!config.paused, PaymentError::Paused);
        require!(min_usdt_out >= MIN_PAYMENT_USDT, PaymentError::BelowMinimum);
        require!(user_id.len() <= 64, PaymentError::UserIdTooLong);
        require!(
            user_id.chars().all(|c| c.is_alphanumeric() || c == '_' || c == '-' || c == '.' || c == ':'),
            PaymentError::InvalidUserId
        );

        // Verify Raydium AMM program ID to prevent CPI to malicious program
        require!(
            ctx.accounts.raydium_amm_program.key() == RAYDIUM_AMM_PROGRAM,
            PaymentError::InvalidProgram
        );

        // Verify payer has SOL to swap
        require!(ctx.accounts.payer_sol_wsol_account.amount > 0, PaymentError::BelowMinimum);

        // Snapshot treasury USDT balance before swap
        let usdt_before = ctx.accounts.treasury_usdt_account.amount;

        let swap_ix = raydium_swap_instruction(
            &ctx.accounts.raydium_amm_program.key(),
            &ctx.accounts.amm.key(),
            &ctx.accounts.amm_authority.key(),
            &ctx.accounts.amm_open_orders.key(),
            &ctx.accounts.amm_target_orders.key(),
            &ctx.accounts.pool_coin_token_account.key(),
            &ctx.accounts.pool_pc_token_account.key(),
            &ctx.accounts.serum_program.key(),
            &ctx.accounts.serum_market.key(),
            &ctx.accounts.serum_bids.key(),
            &ctx.accounts.serum_asks.key(),
            &ctx.accounts.serum_event_queue.key(),
            &ctx.accounts.serum_coin_vault.key(),
            &ctx.accounts.serum_pc_vault.key(),
            &ctx.accounts.serum_vault_signer.key(),
            &ctx.accounts.payer_sol_wsol_account.key(),
            &ctx.accounts.treasury_usdt_account.key(),
            &ctx.accounts.payer.key(),
            ctx.accounts.payer_sol_wsol_account.amount,
            min_usdt_out,
        );

        anchor_lang::solana_program::program::invoke(
            &swap_ix,
            &[
                ctx.accounts.raydium_amm_program.to_account_info(),
                ctx.accounts.amm.to_account_info(),
                ctx.accounts.amm_authority.to_account_info(),
                ctx.accounts.amm_open_orders.to_account_info(),
                ctx.accounts.amm_target_orders.to_account_info(),
                ctx.accounts.pool_coin_token_account.to_account_info(),
                ctx.accounts.pool_pc_token_account.to_account_info(),
                ctx.accounts.serum_program.to_account_info(),
                ctx.accounts.serum_market.to_account_info(),
                ctx.accounts.serum_bids.to_account_info(),
                ctx.accounts.serum_asks.to_account_info(),
                ctx.accounts.serum_event_queue.to_account_info(),
                ctx.accounts.serum_coin_vault.to_account_info(),
                ctx.accounts.serum_pc_vault.to_account_info(),
                ctx.accounts.serum_vault_signer.to_account_info(),
                ctx.accounts.payer_sol_wsol_account.to_account_info(),
                ctx.accounts.treasury_usdt_account.to_account_info(),
                ctx.accounts.payer.to_account_info(),
                ctx.accounts.token_program.to_account_info(),
            ],
        )?;

        // Reload treasury account to get updated balance
        ctx.accounts.treasury_usdt_account.reload()?;
        let usdt_after = ctx.accounts.treasury_usdt_account.amount;
        let usdt_received = usdt_after.checked_sub(usdt_before).ok_or(PaymentError::SwapFailed)?;

        require!(usdt_received >= min_usdt_out, PaymentError::SlippageExceeded);
        require!(usdt_received >= MIN_PAYMENT_USDT, PaymentError::BelowMinimum);

        // Update stats with checked arithmetic
        let config = &mut ctx.accounts.config;
        config.total_payments = config.total_payments.checked_add(1).ok_or(PaymentError::Overflow)?;
        config.total_usdt_received = config.total_usdt_received.checked_add(usdt_received).ok_or(PaymentError::Overflow)?;

        emit!(PaymentReceived {
            user_id,
            payer: ctx.accounts.payer.key(),
            usdt_amount: usdt_received,
            payment_method: PaymentMethod::Sol,
            timestamp: Clock::get()?.unix_timestamp,
            payment_number: config.total_payments,
        });

        Ok(())
    }

    /// Admin: withdraw USDT from treasury to admin wallet.
    pub fn withdraw_usdt(ctx: Context<AdminWithdraw>, amount: u64) -> Result<()> {
        let config = &ctx.accounts.config;
        require!(ctx.accounts.admin.key() == config.admin, PaymentError::Unauthorized);

        let seeds = &[b"config".as_ref(), &[config.bump]];
        let signer_seeds = &[&seeds[..]];

        let cpi_accounts = Transfer {
            from: ctx.accounts.treasury_usdt_account.to_account_info(),
            to: ctx.accounts.admin_usdt_account.to_account_info(),
            authority: ctx.accounts.config.to_account_info(),
        };
        let cpi_ctx = CpiContext::new_with_signer(
            ctx.accounts.token_program.to_account_info(),
            cpi_accounts,
            signer_seeds,
        );
        token::transfer(cpi_ctx, amount)?;

        emit!(Withdrawal {
            admin: ctx.accounts.admin.key(),
            amount,
            timestamp: Clock::get()?.unix_timestamp,
        });

        Ok(())
    }

    /// Admin: withdraw SOL from config PDA (leftover SOL from failed swaps etc).
    pub fn withdraw_sol(ctx: Context<AdminWithdrawSol>, amount: u64) -> Result<()> {
        let config = &ctx.accounts.config;
        require!(ctx.accounts.admin.key() == config.admin, PaymentError::Unauthorized);

        // Ensure we don't drain below rent exemption
        let rent = Rent::get()?;
        let min_balance = rent.minimum_balance(ctx.accounts.config.to_account_info().data_len());
        let current = ctx.accounts.config.to_account_info().lamports();
        require!(
            current.checked_sub(amount).ok_or(PaymentError::Overflow)? >= min_balance,
            PaymentError::BelowRentExemption
        );

        **ctx.accounts.config.to_account_info().try_borrow_mut_lamports()? -= amount;
        **ctx.accounts.admin.to_account_info().try_borrow_mut_lamports()? += amount;

        Ok(())
    }

    /// Admin: update treasury wallet.
    pub fn set_treasury(ctx: Context<AdminAction>, new_treasury: Pubkey) -> Result<()> {
        let config = &mut ctx.accounts.config;
        require!(ctx.accounts.admin.key() == config.admin, PaymentError::Unauthorized);
        require!(new_treasury != Pubkey::default(), PaymentError::InvalidAddress);

        let old = config.treasury;
        config.treasury = new_treasury;

        emit!(TreasuryUpdated {
            old_treasury: old,
            new_treasury,
        });

        Ok(())
    }

    /// Admin: transfer admin role to a new wallet.
    pub fn set_admin(ctx: Context<AdminAction>, new_admin: Pubkey) -> Result<()> {
        let config = &mut ctx.accounts.config;
        require!(ctx.accounts.admin.key() == config.admin, PaymentError::Unauthorized);
        require!(new_admin != Pubkey::default(), PaymentError::InvalidAddress);

        let old = config.admin;
        config.admin = new_admin;

        emit!(AdminTransferred {
            old_admin: old,
            new_admin,
        });

        Ok(())
    }

    /// Admin: pause/unpause payments.
    pub fn set_paused(ctx: Context<AdminAction>, paused: bool) -> Result<()> {
        let config = &mut ctx.accounts.config;
        require!(ctx.accounts.admin.key() == config.admin, PaymentError::Unauthorized);
        config.paused = paused;
        Ok(())
    }
}

// ── Raydium swap instruction builder ─────────────────────────────────────────

fn raydium_swap_instruction(
    program_id: &Pubkey,
    amm: &Pubkey,
    amm_authority: &Pubkey,
    amm_open_orders: &Pubkey,
    amm_target_orders: &Pubkey,
    pool_coin_token_account: &Pubkey,
    pool_pc_token_account: &Pubkey,
    serum_program: &Pubkey,
    serum_market: &Pubkey,
    serum_bids: &Pubkey,
    serum_asks: &Pubkey,
    serum_event_queue: &Pubkey,
    serum_coin_vault: &Pubkey,
    serum_pc_vault: &Pubkey,
    serum_vault_signer: &Pubkey,
    user_source: &Pubkey,
    user_destination: &Pubkey,
    user_owner: &Pubkey,
    amount_in: u64,
    minimum_amount_out: u64,
) -> anchor_lang::solana_program::instruction::Instruction {
    let mut data = vec![9u8]; // swap_base_in
    data.extend_from_slice(&amount_in.to_le_bytes());
    data.extend_from_slice(&minimum_amount_out.to_le_bytes());

    anchor_lang::solana_program::instruction::Instruction {
        program_id: *program_id,
        accounts: vec![
            // Raydium AMM v4 swap_base_in account layout:
            // https://github.com/raydium-io/raydium-amm
            AccountMeta::new_readonly(anchor_spl::token::ID, false),  // Token program (NOT AMM program)
            AccountMeta::new(*amm, false),
            AccountMeta::new_readonly(*amm_authority, false),
            AccountMeta::new(*amm_open_orders, false),
            AccountMeta::new(*amm_target_orders, false),
            AccountMeta::new(*pool_coin_token_account, false),
            AccountMeta::new(*pool_pc_token_account, false),
            AccountMeta::new_readonly(*serum_program, false),
            AccountMeta::new(*serum_market, false),
            AccountMeta::new(*serum_bids, false),
            AccountMeta::new(*serum_asks, false),
            AccountMeta::new(*serum_event_queue, false),
            AccountMeta::new(*serum_coin_vault, false),
            AccountMeta::new(*serum_pc_vault, false),
            AccountMeta::new_readonly(*serum_vault_signer, false),
            AccountMeta::new(*user_source, false),
            AccountMeta::new(*user_destination, false),
            AccountMeta::new_readonly(*user_owner, true),
        ],
        data,
    }
}

// ── Account structures ───────────────────────────────────────────────────────

#[account]
#[derive(Default)]
pub struct PaymentConfig {
    pub admin: Pubkey,              // 32
    pub treasury: Pubkey,           // 32
    pub usdt_mint: Pubkey,          // 32
    pub total_payments: u64,        // 8
    pub total_usdt_received: u64,   // 8
    pub paused: bool,               // 1
    pub bump: u8,                   // 1
}

impl PaymentConfig {
    pub const SIZE: usize = 8 + 32 + 32 + 32 + 8 + 8 + 1 + 1 + 64; // + padding
}

// ── Contexts ─────────────────────────────────────────────────────────────────

#[derive(Accounts)]
pub struct Initialize<'info> {
    #[account(
        init,
        payer = admin,
        space = PaymentConfig::SIZE,
        seeds = [b"config"],
        bump,
    )]
    pub config: Account<'info, PaymentConfig>,

    #[account(mut)]
    pub admin: Signer<'info>,

    /// CHECK: treasury wallet address, validated by admin
    pub treasury: UncheckedAccount<'info>,

    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct PayWithUsdt<'info> {
    #[account(
        mut,
        seeds = [b"config"],
        bump = config.bump,
    )]
    pub config: Account<'info, PaymentConfig>,

    #[account(mut)]
    pub payer: Signer<'info>,

    /// Payer's USDT token account — must be owned by payer and correct mint
    #[account(
        mut,
        constraint = payer_usdt_account.mint == config.usdt_mint,
        constraint = payer_usdt_account.owner == payer.key(),
    )]
    pub payer_usdt_account: Account<'info, TokenAccount>,

    /// Treasury USDT token account — must be correct mint and owned by config PDA
    #[account(
        mut,
        constraint = treasury_usdt_account.mint == config.usdt_mint,
        constraint = treasury_usdt_account.owner == config.key(),
    )]
    pub treasury_usdt_account: Account<'info, TokenAccount>,

    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct PayWithSol<'info> {
    #[account(
        mut,
        seeds = [b"config"],
        bump = config.bump,
    )]
    pub config: Account<'info, PaymentConfig>,

    #[account(mut)]
    pub payer: Signer<'info>,

    /// Payer's wrapped SOL account — must be owned by payer
    #[account(
        mut,
        constraint = payer_sol_wsol_account.owner == payer.key(),
    )]
    pub payer_sol_wsol_account: Account<'info, TokenAccount>,

    /// Treasury USDT account — must be correct mint and owned by config PDA
    #[account(
        mut,
        constraint = treasury_usdt_account.mint == config.usdt_mint,
        constraint = treasury_usdt_account.owner == config.key(),
    )]
    pub treasury_usdt_account: Account<'info, TokenAccount>,

    // ── Raydium AMM accounts ──
    /// CHECK: Raydium AMM program — verified in instruction handler
    pub raydium_amm_program: UncheckedAccount<'info>,
    /// CHECK: Raydium AMM state
    #[account(mut)]
    pub amm: UncheckedAccount<'info>,
    /// CHECK: Raydium AMM authority
    pub amm_authority: UncheckedAccount<'info>,
    /// CHECK: Raydium open orders
    #[account(mut)]
    pub amm_open_orders: UncheckedAccount<'info>,
    /// CHECK: Raydium target orders
    #[account(mut)]
    pub amm_target_orders: UncheckedAccount<'info>,
    /// CHECK: Pool coin token account
    #[account(mut)]
    pub pool_coin_token_account: UncheckedAccount<'info>,
    /// CHECK: Pool pc token account
    #[account(mut)]
    pub pool_pc_token_account: UncheckedAccount<'info>,
    /// CHECK: Serum DEX program
    pub serum_program: UncheckedAccount<'info>,
    /// CHECK: Serum market
    #[account(mut)]
    pub serum_market: UncheckedAccount<'info>,
    /// CHECK: Serum bids
    #[account(mut)]
    pub serum_bids: UncheckedAccount<'info>,
    /// CHECK: Serum asks
    #[account(mut)]
    pub serum_asks: UncheckedAccount<'info>,
    /// CHECK: Serum event queue
    #[account(mut)]
    pub serum_event_queue: UncheckedAccount<'info>,
    /// CHECK: Serum coin vault
    #[account(mut)]
    pub serum_coin_vault: UncheckedAccount<'info>,
    /// CHECK: Serum pc vault
    #[account(mut)]
    pub serum_pc_vault: UncheckedAccount<'info>,
    /// CHECK: Serum vault signer
    pub serum_vault_signer: UncheckedAccount<'info>,

    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct AdminWithdraw<'info> {
    #[account(
        seeds = [b"config"],
        bump = config.bump,
    )]
    pub config: Account<'info, PaymentConfig>,

    #[account(mut)]
    pub admin: Signer<'info>,

    /// Treasury USDT account — must be owned by config PDA
    #[account(
        mut,
        constraint = treasury_usdt_account.mint == config.usdt_mint,
        constraint = treasury_usdt_account.owner == config.key(),
    )]
    pub treasury_usdt_account: Account<'info, TokenAccount>,

    /// Admin's USDT account to receive withdrawal
    #[account(
        mut,
        constraint = admin_usdt_account.mint == config.usdt_mint,
        constraint = admin_usdt_account.owner == admin.key(),
    )]
    pub admin_usdt_account: Account<'info, TokenAccount>,

    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct AdminWithdrawSol<'info> {
    #[account(
        mut,
        seeds = [b"config"],
        bump = config.bump,
    )]
    pub config: Account<'info, PaymentConfig>,

    #[account(mut)]
    pub admin: Signer<'info>,

    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct AdminAction<'info> {
    #[account(
        mut,
        seeds = [b"config"],
        bump = config.bump,
    )]
    pub config: Account<'info, PaymentConfig>,

    pub admin: Signer<'info>,
}

// ── Events ───────────────────────────────────────────────────────────────────

#[event]
pub struct PaymentReceived {
    pub user_id: String,
    pub payer: Pubkey,
    pub usdt_amount: u64,
    pub payment_method: PaymentMethod,
    pub timestamp: i64,
    pub payment_number: u64,
}

#[event]
pub struct ConfigInitialized {
    pub admin: Pubkey,
    pub treasury: Pubkey,
}

#[event]
pub struct Withdrawal {
    pub admin: Pubkey,
    pub amount: u64,
    pub timestamp: i64,
}

#[event]
pub struct TreasuryUpdated {
    pub old_treasury: Pubkey,
    pub new_treasury: Pubkey,
}

#[event]
pub struct AdminTransferred {
    pub old_admin: Pubkey,
    pub new_admin: Pubkey,
}

// ── Enums ────────────────────────────────────────────────────────────────────

#[derive(AnchorSerialize, AnchorDeserialize, Clone, PartialEq, Eq)]
pub enum PaymentMethod {
    Usdt,
    Sol,
}

// ── Errors ───────────────────────────────────────────────────────────────────

#[error_code]
pub enum PaymentError {
    #[msg("Payment amount below minimum ($1 USDT)")]
    BelowMinimum,
    #[msg("User ID too long (max 64 chars)")]
    UserIdTooLong,
    #[msg("User ID contains invalid characters")]
    InvalidUserId,
    #[msg("Payments are paused")]
    Paused,
    #[msg("Unauthorized — admin only")]
    Unauthorized,
    #[msg("SOL to USDT swap failed")]
    SwapFailed,
    #[msg("Slippage exceeded — received less USDT than minimum")]
    SlippageExceeded,
    #[msg("Arithmetic overflow")]
    Overflow,
    #[msg("Would drain config account below rent exemption")]
    BelowRentExemption,
    #[msg("Invalid program ID for CPI")]
    InvalidProgram,
    #[msg("Cannot set to zero address")]
    InvalidAddress,
}
