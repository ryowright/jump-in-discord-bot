import { setTimeout as sleep } from 'node:timers/promises';
import type { Guild } from 'discord.js';
import type { Logger } from 'pino';
import { analyzeCandidates, type Analysis, type AnalysisFailure, type AnalyzedMessage } from '../ai/analyze.js';
import type { AiClient } from '../ai/claude.js';
import { settings } from '../config/settings.js';
import { findCandidates, type Candidates } from '../core/candidates.js';
import type { JoinDate } from '../core/chat-message.js';
import { leaveOutChecked, pickPreviewItems } from '../core/preview.js';
import { createServerBudget, sumAiCosts } from '../db/ai-calls.js';
import type { Db } from '../db/client.js';
import { finishPreview, keepPreviewAlive, loadLatestPreview, startPreview, type PreviewResult } from '../db/previews.js';
import { loadSetup, type Setup } from '../db/setup.js';
import type { PreviewProblem } from '../generated/prisma/client.js';
import { MessageContentError } from './message-content.js';
import { loadHistory, type ChannelHistory } from './message-history.js';
import { busyScreen, progressScreen, stillWorkingScreen, stoppedScreen, type PreviewProgress } from './preview-messages.js';
import { canShow, createPreviewScreen } from './preview-screen.js';
import type { Screen } from './setup-messages.js';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Changes the message that one command or click belongs to */
export type Show = (screen: Screen) => Promise<unknown>;

export interface PreviewRuns {
  /**
   * Makes a preview and shows its progress and result. If the person already has one running, this
   * shows that one instead, so a double click never pays twice. Never throws.
   *
   * @param setup The channels and role that were just checked
   */
  start(guild: Guild, userId: string, setup: Setup, show: Show): void;
  /** Shows the person's running preview. Returns false if this copy of the bot isn't making one. */
  follow(serverId: string, userId: string, show: Show): boolean;
  /** Ends running previews and tells their owners, because the bot is about to stop. */
  shutDown(): Promise<void>;
}

interface Viewer {
  show: Show;
  failed: boolean;
  /** Finishes when the last update was sent, so updates can't overtake each other */
  lastUpdate: Promise<void>;
}

/** Everything about one running preview. Lives in memory only. */
interface Run {
  id: string | undefined;
  guild: Guild;
  userId: string;
  progress: PreviewProgress;
  /** Messages that show it, newest last. Only the newest shows progress. All of them get the result. */
  viewers: Viewer[];
  stop: AbortController;
}

/** @param ai Missing when there is no key, so no previews can be made */
export function createPreviewRuns(db: Db, logger: Logger, ai?: AiClient): PreviewRuns {
  /** At most one per server */
  const runs = new Map<string, Run>();
  let isShuttingDown = false;

  function show(viewer: Viewer, screen: Screen): Promise<void> {
    viewer.lastUpdate = viewer.lastUpdate.then(async () => {
      try {
        await viewer.show(screen);
      } catch (error) {
        // It's saved, so /setup brings it back. The owner may have closed the message.
        viewer.failed = true;
        logger.warn({ err: error }, 'Could not update a preview message');
      }
    });
    return viewer.lastUpdate;
  }

  function addViewer(run: Run, showScreen: Show) {
    const viewer = createViewer(showScreen);
    run.viewers.push(viewer);
    void show(viewer, progressScreen(run.progress));
  }

  /** Forgets the run first, so nobody can start following it after the result was sent. */
  async function end(run: Run, screen: Screen) {
    if (runs.get(run.guild.id) === run) runs.delete(run.guild.id);
    await Promise.all(run.viewers.map((viewer) => show(viewer, screen)));
  }

  async function execute(run: Run, setup: Setup, client: AiClient) {
    const { guild, userId } = run;
    let timers: NodeJS.Timeout[] = [];
    try {
      const started = await startPreview(
        db,
        {
          serverId: guild.id,
          userId,
          channelIds: setup.watchedChannelIds,
          audienceRoleId: setup.audienceRoleId,
          daysBack: settings.historyLookbackMs / DAY_MS,
        },
        settings,
      );
      if ('runningFor' in started) {
        await end(run, started.runningFor === userId ? stillWorkingScreen : busyScreen);
        return;
      }
      run.id = started.id;
      if (run.stop.signal.aborted) {
        // The bot began shutting down while this was being saved.
        await stopPreview(started.id);
        return;
      }
      timers = [startHeartbeat(run, started.id), startProgress(run)];

      const result = await makePreview(run, started.id, client);
      await keepTrying(() => finishPreview(db, started.id, result));
      if (isShuttingDown) return;
      const preview = await keepTrying(() => loadLatestPreview(db, { serverId: guild.id, userId }, settings));
      // Something else is newest if the server removed the bot, or another copy of the bot took over.
      const isMine = preview?.id === started.id && preview.status !== 'running';
      await end(run, isMine ? await createPreviewScreen(guild, db, preview) : stoppedScreen('interrupted'));
    } catch (error) {
      logger.error({ err: error, serverId: guild.id }, 'Preview failed');
      if (run.id) await stopPreview(run.id);
      await end(run, stoppedScreen('interrupted'));
    } finally {
      timers.forEach((timer) => clearInterval(timer));
      run.stop.abort();
    }
  }

  async function makePreview(run: Run, id: string, client: AiClient): Promise<PreviewResult> {
    const log = logger.child({ serverId: run.guild.id, previewId: id });
    const startedAt = new Date();
    const timings = { reading: 0, join_dates: 0, checking: 0 };
    const make = () =>
      findItems(run, { client, budget: createServerBudget(db, run.guild.id, settings), logger: log }, timings);
    const { result, unknownJoinDates } = await make().catch((error: unknown) => {
      log.error({ err: error }, error instanceof MessageContentError ? error.message : 'Could not make a preview');
      const { messages } = run.progress;
      const problem = run.progress.step === 'checking' ? 'interrupted' : 'discord_failed';
      return { result: { ...emptyResult(problem), messagesRead: messages }, unknownJoinDates: undefined };
    });

    const { picks, ...details } = result;
    const costs = await sumAiCosts(db, run.guild.id, startedAt).catch((error: unknown) => {
      log.warn({ err: error }, 'Could not add up what a preview cost');
    });
    log.info(
      {
        ...details,
        unreadChannelIds: undefined,
        channels: run.progress.channels,
        unreadChannels: details.unreadChannelIds.length,
        newcomers: picks.filter(({ kind }) => kind === 'newcomer').length,
        questions: picks.filter(({ kind }) => kind === 'question').length,
        conversations: picks.filter(({ kind }) => kind === 'conversation').length,
        unknownJoinDates,
        ...costs,
        readingMs: timings.reading,
        joinDatesMs: timings.join_dates,
        checkingMs: timings.checking,
        totalMs: Date.now() - startedAt.getTime(),
      },
      'Preview finished',
    );
    return result;
  }

  /** Looks at the last 7 days, and further back if that gives nothing. */
  async function findItems(run: Run, tools: Tools, timings: Timings) {
    const first = await lookBack(run, tools, timings, {
      lookbackMs: settings.historyLookbackMs,
      timeoutMs: settings.previewTimeoutMs,
    });
    // Reading further back can't help when nothing was left out for being too old.
    const couldFindMore = first.result.status === 'nothing_found' && first.reachedStart;
    if (!couldFindMore || run.stop.signal.aborted) return first;

    run.progress = { ...run.progress, step: 'reading', messages: 0, isFallback: true };
    return lookBack(run, tools, timings, {
      lookbackMs: settings.previewFallbackLookbackMs,
      timeoutMs: settings.previewFallbackTimeoutMs,
      checked: first.candidates,
      knownJoinDates: first.joinDates,
      unsafeIds: first.unsafeIds,
    });
  }

  async function lookBack(
    run: Run,
    tools: Tools,
    timings: Timings,
    options: {
      lookbackMs: number;
      timeoutMs: number;
      /** What an earlier look already sent to the AI */
      checked?: Candidates;
      knownJoinDates?: ReadonlyMap<string, JoinDate>;
      unsafeIds?: ReadonlySet<string>;
    },
  ) {
    const { guild } = run;
    const limit = new AbortController();
    const stop = () => limit.abort();
    const timer = setTimeout(stop, options.timeoutMs);
    if (run.stop.signal.aborted) stop();
    run.stop.signal.addEventListener('abort', stop, { once: true });
    let since = performance.now();
    const update = (progress: Partial<PreviewProgress>) => {
      const now = performance.now();
      timings[run.progress.step] += Math.round(now - since);
      since = now;
      run.progress = { ...run.progress, ...progress };
    };

    const { channels, joinDates } = await loadHistory(guild, db, tools.logger, {
      lookbackMs: options.lookbackMs,
      knownJoinDates: options.knownJoinDates,
      onProgress: update,
    });
    const readable = channels.flatMap((channel) =>
      'messages' in channel ? [{ ...channel, stoppedEarly: channel.stoppedBy !== undefined }] : [],
    );
    const details = {
      unreadChannelIds: channels.filter((channel) => 'problem' in channel).map(({ channelId }) => channelId),
      messagesRead: readable.reduce((sum, { messages }) => sum + messages.length, 0),
      daysBack: options.lookbackMs / DAY_MS,
    };
    update({ step: 'checking', messages: details.messagesRead, done: 0, total: 0 });

    const found = findCandidates(readable, joinDates, { now: Date.now(), ...settings });
    const candidates = options.checked ? leaveOutChecked(found, options.checked, settings) : found;
    const analysis = await analyzeCandidates(candidates, readable, { ...tools, signal: limit.signal }, settings, (done, total) =>
      update({ done, total }),
    );
    clearTimeout(timer);
    update({});

    // Checking takes a while, and a channel may have become private in the meantime.
    const unsafeIds = new Set([...analysis.unsafeIds, ...(options.unsafeIds ?? [])]);
    const setup = await keepTrying(() => loadSetup(db, guild.id));
    const picks = pickPreviewItems(keepShowable(analysis, unsafeIds, (id) => canShow(guild, id, setup)), settings);
    const problem = findAiProblem(analysis.failures) ?? findReadingProblem(channels, joinDates);
    const status = picks.length > 0 ? 'ready' : problem ? 'stopped' : 'nothing_found';
    return {
      result: { ...details, status, problem, picks } satisfies PreviewResult,
      candidates,
      joinDates,
      unsafeIds,
      unknownJoinDates: [...joinDates.values()].filter((date) => date === 'unknown').length,
      reachedStart: readable.some(({ stoppedBy }) => stoppedBy === undefined),
    };
  }

  function startHeartbeat(run: Run, id: string) {
    return setInterval(() => {
      keepPreviewAlive(db, id).then(
        // The server removed the bot, or another copy of the bot took over. Stop spending money on it.
        (isRunning) => !isRunning && run.stop.abort(),
        (error: unknown) => logger.warn({ err: error, previewId: id }, 'Could not save that a preview is running'),
      );
    }, settings.previewHeartbeatMs).unref();
  }

  function startProgress(run: Run) {
    let shown = run.progress;
    let isUpdating = false;
    return setInterval(() => {
      const viewer = run.viewers.at(-1);
      if (!viewer || viewer.failed || isUpdating || shown === run.progress || runs.get(run.guild.id) !== run) return;
      shown = run.progress;
      isUpdating = true;
      void show(viewer, progressScreen(shown)).finally(() => (isUpdating = false));
    }, settings.previewProgressMs).unref();
  }

  async function stopPreview(id: string) {
    try {
      await finishPreview(db, id, emptyResult('interrupted'));
    } catch (error) {
      // It counts as cut off once it's no longer kept alive.
      logger.warn({ err: error, previewId: id }, 'Could not save that a preview stopped');
    }
  }

  return {
    start(guild, userId, setup, showScreen) {
      const running = runs.get(guild.id);
      if (running?.userId === userId) {
        addViewer(running, showScreen);
        return;
      }
      const viewer = createViewer(showScreen);
      if (running) {
        void show(viewer, busyScreen);
        return;
      }
      if (!ai || isShuttingDown) {
        if (!ai) logger.error({ serverId: guild.id }, 'Can’t make a preview, because ANTHROPIC_API_KEY is missing');
        void show(viewer, stoppedScreen(ai ? 'interrupted' : 'ai_failed'));
        return;
      }
      const run: Run = {
        id: undefined,
        guild,
        userId,
        progress: { step: 'reading', channels: setup.watchedChannelIds.length, messages: 0, isFallback: false },
        viewers: [],
        stop: new AbortController(),
      };
      runs.set(guild.id, run);
      addViewer(run, showScreen);
      void execute(run, setup, ai);
    },
    follow(serverId, userId, showScreen) {
      const run = runs.get(serverId);
      if (run?.userId !== userId) return false;
      addViewer(run, showScreen);
      return true;
    },
    async shutDown() {
      isShuttingDown = true;
      await Promise.all(
        [...runs.values()].map(async (run) => {
          run.stop.abort();
          if (run.id) await stopPreview(run.id);
          await end(run, stoppedScreen('interrupted'));
        }),
      );
    },
  };
}

type Tools = Omit<Parameters<typeof analyzeCandidates>[2], 'signal'>;
type Timings = Record<PreviewProgress['step'], number>;

/** Gives the database a few chances, because the AI calls behind a result are already paid for. */
async function keepTrying<T>(query: () => Promise<T>): Promise<T> {
  for (let triesLeft = 2; ; triesLeft -= 1) {
    try {
      return await query();
    } catch (error) {
      if (triesLeft === 0) throw error;
      await sleep(settings.previewSaveRetryMs);
    }
  }
}

function createViewer(show: Show): Viewer {
  return { show, failed: false, lastUpdate: Promise.resolve() };
}

function emptyResult(problem: PreviewProblem): PreviewResult {
  return {
    status: 'stopped',
    problem,
    unreadChannelIds: [],
    messagesRead: 0,
    daysBack: settings.historyLookbackMs / DAY_MS,
    picks: [],
  };
}

function keepShowable(analysis: Analysis, unsafeIds: ReadonlySet<string>, isShown: (channelId: string) => boolean) {
  const canShowMessage = ({ message }: AnalyzedMessage) => isShown(message.channelId) && !unsafeIds.has(message.id);
  return {
    newcomers: analysis.newcomers.filter(canShowMessage),
    questions: analysis.questions.filter(canShowMessage),
    conversations: analysis.conversations.filter(
      ({ channelId, messages }) => isShown(channelId) && !messages.some(({ id }) => unsafeIds.has(id)),
    ),
  };
}

/** Why the AI didn't look at everything. A chat it refused doesn't count, because it wouldn't be shown anyway. */
function findAiProblem(failures: AnalysisFailure[]): PreviewProblem | null {
  const reasons = new Set(failures.map(({ reason }) => reason));
  if (reasons.has('limit_reached')) return 'limit_reached';
  if (reasons.has('unavailable')) return 'ai_failed';
  if (reasons.has('out_of_time')) return 'out_of_time';
  return reasons.has('broken_reply') || reasons.has('call_failed') ? 'ai_failed' : null;
}

/**
 * Why Discord didn't give everything. Without this, a hiccup would look like a server where nothing
 * was missed. A channel's message limit doesn't count, and neither does one the bot may not read,
 * because trying again wouldn't change that.
 */
function findReadingProblem(channels: ChannelHistory[], joinDates: ReadonlyMap<string, JoinDate>): PreviewProblem | null {
  const reasons = new Set(channels.map((channel) => ('problem' in channel ? channel.problem : channel.stoppedBy)));
  if (reasons.has('read_failed') || channels.every((channel) => 'problem' in channel)) return 'discord_failed';
  // Someone whose join date is unknown could be a newcomer who was missed.
  return reasons.has('time_limit') || [...joinDates.values()].includes('unknown') ? 'out_of_time' : null;
}
