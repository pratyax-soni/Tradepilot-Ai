"""Round-trip Indian trading charges for one buy and one sell."""


def _brokerage(rate, value):
    flat = rate["brokerage_flat"]
    pct = rate.get("brokerage_pct")
    return flat if pct is None else min(flat, value * pct / 100)


def round_trip(segment, buy, sell, qty, charges):
    if segment not in ("option", "intraday", "delivery"):
        raise ValueError(f"Unsupported segment: {segment}")
    if qty <= 0 or buy < 0 or sell < 0:
        raise ValueError("Quantity must be positive and prices cannot be negative")
    rate = charges[segment]
    buy_value, sell_value = buy * qty, sell * qty
    turnover = buy_value + sell_value
    brokerage = _brokerage(rate, buy_value) + _brokerage(rate, sell_value)
    stt = buy_value * rate["stt_buy_pct"] / 100 + sell_value * rate["stt_sell_pct"] / 100
    txn = turnover * rate["txn_pct"] / 100
    sebi = turnover * charges["sebi_per_crore"] / 1e7
    stamp = buy_value * rate["stamp_buy_pct"] / 100
    dp = rate["dp_per_sell"]
    gst = (brokerage + txn + sebi + dp) * charges["gst_pct"] / 100
    total = brokerage + stt + txn + sebi + stamp + dp + gst
    return {k: round(v, 2) for k, v in {
        "brokerage": brokerage, "stt": stt, "txn": txn, "sebi": sebi,
        "stamp": stamp, "dp": dp, "gst": gst, "total": total}.items()}
