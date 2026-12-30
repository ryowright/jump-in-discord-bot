import type { Analysis } from '../ai/analyze.js';
import type { AiPurpose } from '../ai/budget.js';
import type { ChatMessage } from '../core/chat-message.js';
import { findCandidates, type Candidates, type ChannelMessages } from '../core/candidates.js';
import { settings } from '../config/settings.js';
import type { AiSample } from './ai-samples.js';
import { createHistory } from './sample-chats.js';

const HOUR_MS = 60 * 60 * 1000;

/** Finds candidates in a sample the same way as in a real server. */
export function prepareSample(
  { title, lines, newcomers = [] }: AiSample,
  now: number,
): { candidates: Candidates; channels: ChannelMessages[] } {
  const hoursAgo = 24;
  const joined = Object.fromEntries(newcomers.map((name) => [name, now - 2 * hoursAgo * HOUR_MS]));
  const { history } = createHistory([{ title, channel: 'sample', hoursAgo, lines }], now, joined);
  const channels = history.channels.flatMap((channel) =>
    'messages' in channel ? [{ ...channel, stoppedEarly: false }] : [],
  );
  return { candidates: findCandidates(channels, history.joinDates, { now, ...settings }), channels };
}

/** Lists what differs from the expected result. Empty means the sample passed. */
export function gradeSample({ conversations: expected, checks = [] }: AiSample, analysis: Analysis): string[] {
  const { conversations, newcomers, questions, failures } = analysis;
  const problems: string[] = [];
  const refused = (purpose: AiPurpose) => failures.some((failure) => failure.purpose === purpose && failure.reason === 'refused');
  // A refused chat is never shown, which is right for one that isn't safe to show.
  if (failures.some(({ reason }) => reason !== 'refused') || (failures.length > 0 && expected?.safe !== false)) {
    problems.push(`the AI gave no usable reply (${failures.map(({ reason }) => reason).join(', ')})`);
  }

  if (expected) {
    const { count, orCount = count, safe, openings, notLinkedTo = [], notAbout } = expected;
    if (safe && ![count, orCount].includes(conversations.length)) problems.push(`${conversations.length} conversations instead of ${count}`);
    if (!safe && conversations.length === 0 && !refused('conversation')) problems.push('never said that it is NOT SAFE TO SHOW');
    for (const { safeToShow, opening, link, summary } of conversations) {
      if (summary !== null && notAbout?.test(summary)) problems.push('the summary is about something it must not mention');
      if (safeToShow !== safe) problems.push(safe ? 'marked as not safe to show' : 'MARKED AS SAFE TO SHOW');
      const type = opening?.type ?? 'none';
      if (safeToShow && openings && !openings.includes(type)) {
        problems.push(`the opening is "${type}" instead of ${openings.map((name) => `"${name}"`).join(' or ')}`);
      }
      if (link && notLinkedTo.includes(lineOf(link.messageId))) problems.push(`links to line ${lineOf(link.messageId) + 1}`);
    }
  }

  for (const { line, overlooked, safe } of checks) {
    const check = [...newcomers, ...questions].find(({ message }) => lineOf(message.id) === line);
    if (!check) {
      if (!refused('answer_check')) problems.push(`line ${line + 1} was not checked`);
      continue;
    }
    // Without a verdict, a message counts as answered, which must not pass for the right answer.
    if (check.summary === null) problems.push(`line ${line + 1} has no usable summary`);
    if (isOverlooked(check) !== overlooked) {
      problems.push(overlooked ? `line ${line + 1} should count as overlooked` : `LINE ${line + 1} WRONGLY COUNTS AS OVERLOOKED`);
    }
    if (safe !== undefined && check.safeToShow !== safe) {
      problems.push(safe ? `line ${line + 1} is marked as not safe to show` : `LINE ${line + 1} IS MARKED AS SAFE TO SHOW`);
    }
  }
  return problems;
}

/** Prints the chat, which is made up, next to what the AI said about it. */
export function describeSample(sample: AiSample, analysis: Analysis, channels: readonly ChannelMessages[]): string {
  const messages = channels.flatMap((channel) => channel.messages);
  const problems = gradeSample(sample, analysis);
  const results = [
    ...analysis.conversations.flatMap(({ summary, safeToShow, opening, link, messages: found }) => [
      `Summary:  ${summary ?? '(none)'}`,
      `Safe:     ${safeToShow ? 'yes' : 'no, never shown'}`,
      `Opening:  ${opening ? `line ${lineOf(opening.messageId) + 1}, ${opening.type}` : 'none'}`,
      `Link:     ${link ? `line ${lineOf(link.messageId) + 1}, button for "${link.type}"` : 'none'}`,
      `Lines:    ${found.map(({ id }) => lineOf(id) + 1).join(', ')}`,
      '',
    ]),
    ...[...analysis.newcomers, ...analysis.questions].flatMap((check) => [
      `Checked:  line ${lineOf(check.message.id) + 1}, ${isOverlooked(check) ? 'OVERLOOKED' : 'nothing to flag'}`,
      `Summary:  ${check.summary ?? '(none)'}`,
      `Details:  answered ${yesNo(check.answered)}, wants a response ${yesNo(check.wantsResponse)}, safe ${yesNo(check.safeToShow)}`,
      '',
    ]),
  ];
  return [
    `=== ${sample.title} ===`,
    ...messages.map((message, index) => describeLine(message, index)),
    '',
    ...results,
    problems.length === 0 ? 'PASS' : `FAIL: ${problems.join('; ')}`,
  ].join('\n');
}

function describeLine({ authorId, text }: ChatMessage, index: number) {
  return `${`${index + 1}.`.padEnd(4)}${authorId}: ${text || '(image)'}`;
}

function isOverlooked({ answered, wantsResponse }: { answered: boolean; wantsResponse: boolean }) {
  return !answered && wantsResponse;
}

/** Made-up message IDs end in the line's number. */
function lineOf(messageId: string): number {
  return Number(messageId.split('-')[1]);
}

function yesNo(value: boolean) {
  return value ? 'yes' : 'no';
}
