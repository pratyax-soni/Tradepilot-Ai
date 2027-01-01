# Order block test on stocks: rules fixed before the first run

Written on 1 Jan 2027, before any of these results were seen. Paper research only; not a recommendation to trade.
The owner asked for stock options instead of Nifty options. The index test had already failed (`order-block-result.md`).

- **Setup:** exactly the one in `order-block-rules.md`, both versions (OB_DAY, OB_HOLD), nothing changed for stocks.
- **Stocks:** RELIANCE, HDFCBANK, ICICIBANK, the three already downloaded, 28 Oct 2024 to 24 Dec 2026.
- **Cost on the share price:** 0.08% per round trip (assumption).
- **Option estimate:** one lot at today's size (Reliance 500, HDFC Bank 750, ICICI Bank 700), at the money, strikes Rs 10 apart. Stock
  options have no weekly expiry, so 15 calendar days left for OB_DAY and 30 for OB_HOLD. Black-Scholes at 20-day realised
  volatility x 1.2, with 0.5% of premium slippage per side plus charges. Real stock options often have wider price gaps, so
  this is kind to the strategy. **Calculated prices, not market prices.**
- **Pass marks:** at least 100 trades; t at least 2.8; profit factor at least 1.2; a gain after costs in each stock and in both 2025
  and 2026; a positive option estimate for the three together.

If neither version passes, both are dropped for stocks, not adjusted. Three large stocks over 26 months is a small sample: a fail
here does not cover every stock, and a pass would only mean "worth paper trading".
