// Pump Sprint — entrypoint. The grader runs `node /bot/main.ts`; all trading
// logic lives in strategy.ts, the wire in vendor/makefun-bot.ts.

import { runBot } from './vendor/makefun-bot.ts';
import { createBot, PARAMS } from './strategy.ts';

await runBot(createBot(PARAMS));
