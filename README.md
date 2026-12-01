# Pump Sprint — Six-Hour Pump.fun Paper Trading Bot

[![make.fun · u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05](https://make.fun/badge/u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05.svg)](https://make.fun/bounty/u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05?utm_source=github&utm_medium=readme&utm_campaign=u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05)
[![rank](https://make.fun/badge/u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05/vinstech62/u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05/rank.svg)](https://make.fun/bounty/u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05)
[![reward](https://make.fun/badge/u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05/vinstech62/u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05/reward.svg)](https://make.fun/bounty/u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05?utm_source=github&utm_medium=readme&utm_campaign=u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05)

**Pump Sprint** is an original paper-trading bot for pump.fun bonding curves,
built for the make.fun "Six-Hour Pump.fun Paper Trading Sprint" bounty. It replays
fresh chain data (CreateEvent / TradeEvent / CompleteEvent) and trades SOL-quoted
memecoins on a 10 SOL paper account.

## Strategy in one paragraph

The bot watches every new curve from its CreateEvent and only buys mature curves
showing accelerating buy pressure: several distinct buyers, net SOL flowing in
faster in the recent half of the window than in the older half, price rising but
not already run away, and sitting near its window high. The creator must not have
sold, and no single wallet may dominate the buys. First buys are small; the bot
adds only into strength, up to a modest stake per coin, and exits fast on a
stop-loss, a trailing stop, or a time limit. A guardrail pacer opens tiny
0.01 SOL probe round-trips only if fills or distinct coins lag the pace needed
for the 20-coin minimum. Everything is deterministic: no clock, no randomness,
no I/O, no network.

## Layout

- `main.ts` — entrypoint, run by the grader as `node /bot/main.ts`
- `strategy.ts` — the trading strategy (hand-written, original)
- `vendor/makefun-bot.ts` — the kit's replay shim, copied byte-identical

## Run it

```sh
node main.ts
```

The bot reads the replay stream on stdin and writes one reply per batch on stdout,
as the `agent-fun/replay/v2` protocol requires. See `strategy.ts` for the full
parameter list and the reasoning behind each one.
