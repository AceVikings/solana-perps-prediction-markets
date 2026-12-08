//! Arithmetic for the approved Event Sensitivity series.
//!
//! The caller verifies orders, authenticates source evidence, and moves funds.

#![forbid(unsafe_code)]

const MICRO_USDC: u64 = 1_000_000;
const ESCROW_PER_UNIT: u64 = 60 * MICRO_USDC;
const NEUTRAL_PAYOUT: u64 = ESCROW_PER_UNIT / 2;
const REFERENCE_EXPOSURE: u64 = 1_000 * MICRO_USDC;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum QuoteError {
    LossLimitOutOfRange,
    LimitsDoNotCross,
    InvalidMark,
    ZeroQuantity,
    AmountOverflow,
}

/// Amounts in micro-USDC, ordered Cut up / No Cut down first.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Amounts {
    pub first: u64,
    pub second: u64,
}

impl Amounts {
    /// Scale amounts that have already been rounded for one unit.
    pub fn for_units(self, units: u64) -> Result<Self, QuoteError> {
        if units == 0 {
            return Err(QuoteError::ZeroQuantity);
        }

        // Both credits share one USDC vault, whose balance is a u64.
        self.first
            .checked_add(self.second)
            .and_then(|total| total.checked_mul(units))
            .ok_or(QuoteError::AmountOverflow)?;

        Ok(Self {
            first: self.first * units,
            second: self.second * units,
        })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct UnitMatch {
    pub refunds: Amounts,
    /// Retained amounts to store on the fill and return if settlement is void.
    pub deposits: Amounts,
}

/// Calculate refunds and deposits for one unit from two reserved loss limits.
pub fn quote_match(first_limit: u64, second_limit: u64) -> Result<UnitMatch, QuoteError> {
    if first_limit > ESCROW_PER_UNIT || second_limit > ESCROW_PER_UNIT {
        return Err(QuoteError::LossLimitOutOfRange);
    }

    let surplus = (first_limit + second_limit)
        .checked_sub(ESCROW_PER_UNIT)
        .ok_or(QuoteError::LimitsDoNotCross)?;
    let first_refund = surplus / 2;
    let second_refund = surplus - first_refund;

    Ok(UnitMatch {
        refunds: Amounts {
            first: first_refund,
            second: second_refund,
        },
        deposits: Amounts {
            first: first_limit - first_refund,
            second: second_limit - second_refund,
        },
    })
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EventOutcome {
    Cut,
    NoCut,
}

/// Calculate valid settlement credits for one unit from eight verified marks.
///
/// Both windows must use the same price precision and contain positive prices.
/// The first credit is rounded down once. The second takes the remainder.
pub fn quote_payout(
    outcome: EventOutcome,
    pre_marks: [u64; 4],
    post_marks: [u64; 4],
) -> Result<Amounts, QuoteError> {
    if pre_marks.contains(&0) || post_marks.contains(&0) {
        return Err(QuoteError::InvalidMark);
    }

    // Both means have the same denominator. Even at u64::MAX, four marks
    // times the exposure fit in i128. Use the pre-sum as the denominator
    // all the way to the final division to retain fractional precision.
    let pre: i128 = pre_marks.into_iter().map(i128::from).sum();
    let post: i128 = post_marks.into_iter().map(i128::from).sum();
    let cap = pre * i128::from(NEUTRAL_PAYOUT);
    let clipped_gain = ((post - pre) * i128::from(REFERENCE_EXPOSURE)).clamp(-cap, cap);
    let signed_gain = match outcome {
        EventOutcome::Cut => clipped_gain,
        EventOutcome::NoCut => -clipped_gain,
    };

    // Adding neutral payout before division keeps the numerator nonnegative.
    // The cap bounds the quotient to 0..=ESCROW_PER_UNIT.
    let first = ((cap + signed_gain) / pre) as u64;
    Ok(Amounts {
        first,
        second: ESCROW_PER_UNIT - first,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn usdc(first: u64, second: u64) -> Amounts {
        Amounts {
            first: first * MICRO_USDC,
            second: second * MICRO_USDC,
        }
    }

    #[test]
    fn approved_orders_cross_only_at_sixty_or_more() {
        let limits = usdc(34, 25);
        assert_eq!(
            quote_match(limits.first, limits.second),
            Err(QuoteError::LimitsDoNotCross)
        );
        let limits = usdc(34, 30);
        let fill = quote_match(limits.first, limits.second).unwrap();
        assert_eq!(fill.refunds, usdc(2, 2));
        assert_eq!(fill.deposits, usdc(32, 28));
    }

    #[test]
    fn odd_surplus_is_split_before_scaling_whole_units() {
        let limits = usdc(34, 30);
        let fill = quote_match(limits.first + 1, limits.second).unwrap();
        assert_eq!(
            fill.refunds.for_units(3),
            Ok(Amounts {
                first: 6 * MICRO_USDC,
                second: 6 * MICRO_USDC + 3,
            })
        );
        assert_eq!(
            fill.deposits.for_units(3),
            Ok(Amounts {
                first: 96 * MICRO_USDC + 3,
                second: 84 * MICRO_USDC - 3,
            })
        );
    }

    #[test]
    fn matches_conserve_reserves_and_bound_deposits() {
        for first_limit in 0..=60 {
            for second_limit in 0..=60 {
                let limits = usdc(first_limit, second_limit);
                let result = quote_match(limits.first, limits.second);
                if first_limit + second_limit < 60 {
                    assert_eq!(result, Err(QuoteError::LimitsDoNotCross));
                } else {
                    let fill = result.unwrap();
                    assert_eq!(fill.refunds.first + fill.deposits.first, limits.first);
                    assert_eq!(fill.refunds.second + fill.deposits.second, limits.second);
                    assert_eq!(fill.deposits.first + fill.deposits.second, ESCROW_PER_UNIT);
                }
            }
        }
        assert_eq!(
            quote_match(0, ESCROW_PER_UNIT + 1),
            Err(QuoteError::LossLimitOutOfRange)
        );
        assert_eq!(
            quote_match(u64::MAX, ESCROW_PER_UNIT),
            Err(QuoteError::LossLimitOutOfRange)
        );
    }

    #[test]
    fn spec_example_flips_payoffs_on_the_same_tape() {
        let pre = [100, 200, 300, 400];
        let limits = usdc(34, 30);
        let fill = quote_match(limits.first, limits.second).unwrap();
        for (outcome, post, expected, net_first) in [
            (EventOutcome::Cut, [102, 204, 306, 408], usdc(50, 10), 18),
            (EventOutcome::NoCut, [102, 204, 306, 408], usdc(10, 50), -22),
            (EventOutcome::Cut, [98, 196, 294, 392], usdc(10, 50), -22),
            (EventOutcome::NoCut, [98, 196, 294, 392], usdc(50, 10), 18),
        ] {
            let payout = quote_payout(outcome, pre, post).unwrap();
            assert_eq!(payout, expected);
            assert_eq!(
                i128::from(payout.first) - i128::from(fill.deposits.first),
                net_first * i128::from(MICRO_USDC)
            );
        }
        assert_eq!(quote_payout(EventOutcome::Cut, pre, pre), Ok(usdc(30, 30)));
        assert_eq!(fill.deposits, usdc(32, 28));
    }

    #[test]
    fn payout_floors_the_first_credit_and_conserves_fractional_micro_usdc() {
        for (outcome, first) in [
            (EventOutcome::Cut, 33_333_333),
            (EventOutcome::NoCut, 26_666_666),
        ] {
            let payout = quote_payout(outcome, [300; 4], [301; 4]).unwrap();
            let second = ESCROW_PER_UNIT - first;
            assert_eq!(payout, Amounts { first, second });
            assert_eq!(
                payout.for_units(3),
                Ok(Amounts {
                    first: first * 3,
                    second: second * 3,
                })
            );
        }
    }

    #[test]
    fn extreme_prices_clip_to_both_caps_and_zero_is_rejected() {
        assert_eq!(
            quote_payout(EventOutcome::Cut, [1; 4], [u64::MAX; 4]),
            Ok(usdc(60, 0))
        );
        assert_eq!(
            quote_payout(EventOutcome::Cut, [u64::MAX; 4], [1; 4]),
            Ok(usdc(0, 60))
        );
        assert_eq!(
            quote_payout(EventOutcome::NoCut, [1; 4], [u64::MAX; 4]),
            Ok(usdc(0, 60))
        );
        assert_eq!(
            quote_payout(EventOutcome::NoCut, [u64::MAX; 4], [1; 4]),
            Ok(usdc(60, 0))
        );
        assert_eq!(
            quote_payout(EventOutcome::Cut, [100; 4], [0, 1, 2, 3]),
            Err(QuoteError::InvalidMark)
        );
        assert_eq!(
            quote_payout(EventOutcome::NoCut, [0; 4], [100; 4]),
            Err(QuoteError::InvalidMark)
        );
    }

    #[test]
    fn invalid_scaled_quantities_fail() {
        assert_eq!(usdc(32, 28).for_units(0), Err(QuoteError::ZeroQuantity));
        assert_eq!(
            usdc(32, 28).for_units(u64::MAX),
            Err(QuoteError::AmountOverflow)
        );
        let units = u64::MAX / ESCROW_PER_UNIT;
        assert!(usdc(32, 28).for_units(units).is_ok());
        assert_eq!(
            usdc(32, 28).for_units(units + 1),
            Err(QuoteError::AmountOverflow)
        );
    }
}
